"""Unit tests for Stage 3 iOS PWA Web Push notifications, batch aggregation, and async jobs."""

from __future__ import annotations

import json
import os
from collections.abc import Iterator
from pathlib import Path
from unittest.mock import patch

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient

from alembic import command
from app.auth import hash_pin
from app.config import Settings
from app.main import create_app
from app.models import BackgroundJob, Frame, ModalUsageLedger, Roll
from app.schemas import AiRollRecommendation, AiStockRecommendationItem
from app.services.ledger import current_billing_month
from app.services.push import MockPushSender
from app.services.render_provider import MockRenderProvider, RenderAuthError
from app.services.render_queue import reset_zombie_tasks_on_startup
from tests.conftest import BACKEND_DIR, build_synthetic_m10_dng, upload_dng_via_api


@pytest.fixture()
def push_sender() -> MockPushSender:
    return MockPushSender()


@pytest.fixture()
def push_client(
    tmp_path: Path,
    push_sender: MockPushSender,
) -> Iterator[tuple[TestClient, MockRenderProvider, Settings]]:
    data_root = tmp_path / "film-lab-data"
    raw_lib = tmp_path / "raw_library"
    raw_lib.mkdir(parents=True, exist_ok=True)
    settings = Settings(
        app_env="test",
        app_port=8090,
        data_root=data_root,
        disk_min_free_gb=0.01,
        upload_chunk_size_bytes=4096,
        max_dng_bytes=60 * 1024 * 1024,
        upload_session_ttl_hours=24,
        lab_pin_hash=hash_pin("2468"),
        session_secret="test-session-secret-0123456789abcdef",
        session_ttl_days=90,
        cookie_secure=False,
        render_provider="mock",
        modal_endpoint_url="",
        modal_health_url="",
        modal_proxy_key="",
        modal_proxy_secret="",
        modal_staging_volume="gss-film-lab-staging",
        modal_max_concurrency=4,
        modal_timeout_seconds=120,
        modal_scaledown_window_seconds=20,
        modal_monthly_budget_usd=30.0,
        modal_warn_ratio=0.80,
        modal_halt_ratio=0.90,
        modal_billing_dashboard_url="https://modal.com/settings/usage",
        film35_cli_path="",
        retry_backoff_seconds=(0.01, 0.02),
        raw_library_dir=raw_lib,
    )
    settings.db_dir.mkdir(parents=True, exist_ok=True)
    alembic_cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", f"sqlite:///{settings.db_path}")
    prev_data_root = os.environ.get("DATA_ROOT")
    os.environ["DATA_ROOT"] = str(settings.data_root)
    try:
        command.upgrade(alembic_cfg, "head")
    finally:
        if prev_data_root is None:
            os.environ.pop("DATA_ROOT", None)
        else:
            os.environ["DATA_ROOT"] = prev_data_root

    provider = MockRenderProvider(print_dimensions=(2400, 1600), simulated_compute_seconds=0.05)
    app = create_app(
        settings=settings,
        provider=provider,
        push_sender=push_sender,
        exif_runner=lambda cmd: __import__("subprocess").CompletedProcess(cmd, 0, "", ""),
        init_schema=False,
    )
    with TestClient(app) as tc:
        assert tc.post("/api/v1/auth/login", json={"pin": "2468"}).status_code == 200
        yield tc, provider, settings


def _subscribe(tc: TestClient, endpoint: str, prefs: dict[str, bool] | None = None) -> dict:
    payload: dict[str, object] = {
        "endpoint": endpoint,
        "keys": {
            "p256dh": "B" + "A" * 86,
            "auth": "C" * 22,
        },
        "device_label": "iPhone · PWA",
        "enabled": True,
    }
    if prefs is not None:
        payload["preferences"] = prefs
    resp = tc.post("/api/v1/push/subscriptions", json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _wait_all(tc: TestClient) -> None:
    tc.app.state.job_manager.wait_idle_sync()  # type: ignore[union-attr]
    tc.app.state.render_queue.wait_idle_sync()  # type: ignore[union-attr]
    tc.app.state.push_service.wait_idle_sync()  # type: ignore[union-attr]


def test_vapid_autopromote_subscription_prefs_test_and_410_cleanup(
    push_client: tuple[TestClient, MockRenderProvider, Settings],
    push_sender: MockPushSender,
) -> None:
    tc, _provider, _settings = push_client

    # Auto-generated VAPID keypair is stable across repeated calls
    cfg1 = tc.get("/api/v1/push/config")
    assert cfg1.status_code == 200
    pub1 = cfg1.json()["vapid_public_key"]
    assert len(pub1) >= 60
    cfg2 = tc.get("/api/v1/push/config")
    assert cfg2.json()["vapid_public_key"] == pub1

    # Subscribe two devices: one valid, one marked expired (HTTP 410)
    ep_live = "https://web.push.apple.com/live-device-1"
    ep_gone = "https://web.push.apple.com/gone-device-2"
    _subscribe(tc, ep_live)
    _subscribe(tc, ep_gone)
    push_sender.expired_endpoints.add(ep_gone)

    # Persist custom per-event preference toggle
    patch_resp = tc.patch(
        "/api/v1/push/subscriptions/preferences",
        json={
            "endpoint": ep_live,
            "preferences": {
                "roll_develop": True,
                "roll_print": True,
                "frame_print": False,
                "ai_note": True,
                "test_strip": True,
                "system_alert": True,
            },
        },
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["preferences"]["frame_print"] is False

    status_resp = tc.get("/api/v1/push/subscriptions/status", params={"endpoint": ep_live})
    assert status_resp.status_code == 200
    assert status_resp.json()["subscribed"] is True
    assert status_resp.json()["preferences"]["frame_print"] is False
    assert status_resp.json()["subscription_count"] == 2

    # Diagnostic test push delivers to live & prunes 410 Gone endpoint
    test_resp = tc.post("/api/v1/push/test")
    assert test_resp.status_code == 200
    data = test_resp.json()
    assert data["attempted"] == 2
    assert data["delivered"] == 1
    assert data["expired_removed"] == 1
    assert push_sender.sent[-1][0] == ep_live
    assert push_sender.sent[-1][1].title == "Push Channel Ready"
    assert "\n" in push_sender.sent[-1][1].body

    after_status = tc.get("/api/v1/push/subscriptions/status", params={"endpoint": ep_gone})
    assert after_status.json()["subscribed"] is False
    assert after_status.json()["subscription_count"] == 1


def test_batch_aggregation_single_push_reproof_silent_and_pref_filter(
    push_client: tuple[TestClient, MockRenderProvider, Settings],
    push_sender: MockPushSender,
) -> None:
    tc, _provider, _settings = push_client
    ep = "https://web.push.apple.com/iphone-main"
    _subscribe(tc, ep)

    roll = tc.post("/api/v1/rolls", json={"title": "Kyoto Day 1"}).json()
    roll_id = roll["id"]
    frames = []
    for i in range(3):
        f = upload_dng_via_api(
            tc,
            roll_id,
            f"L100100{i}.DNG",
            build_synthetic_m10_dng(captured_at=f"2026:12:01 14:2{i}:00"),
        )
        frames.append(f)

    # 3-frame whole-roll DEV must emit EXACTLY 1 summary push
    dev_resp = tc.post(
        f"/api/v1/rolls/{roll_id}/develop",
        json={"stock": "kodak_portra_400", "exposure_rating": "over_2_3", "process_mode": "normal"},
    )
    assert dev_resp.status_code == 200
    _wait_all(tc)

    assert len(push_sender.sent) == 1
    _, dev_msg = push_sender.sent[0]
    assert dev_msg.title == "Roll Developed"
    assert "Kyoto Day 1" in dev_msg.body
    assert "Portra 400 (+⅔ EI) · 3/3 frames" in dev_msg.body
    assert "\n" in dev_msg.body
    assert dev_msg.url == f"/?roll={roll_id}&tab=contact"

    # Single-frame PROOF must NOT push
    push_sender.sent.clear()
    reproof_resp = tc.post(
        f"/api/v1/frames/{frames[0]['id']}/preview",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "over_2_3",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": 0.3,
        },
    )
    assert reproof_resp.status_code == 200
    _wait_all(tc)
    assert push_sender.sent == []

    # 3-frame whole-roll PRINT must emit EXACTLY 1 summary push
    print_resp = tc.post(f"/api/v1/rolls/{roll_id}/print")
    assert print_resp.status_code == 200
    _wait_all(tc)
    assert len(push_sender.sent) == 1
    _, print_msg = push_sender.sent[0]
    assert print_msg.title == "24MP Prints Ready"
    assert "3/3 prints · Synced to Immich" in print_msg.body
    assert print_msg.url == f"/?roll={roll_id}"

    # Single-frame 24M pushes when frame_print=True (deep links into 24M optical inspect)
    push_sender.sent.clear()
    tc.post(f"/api/v1/frames/{frames[0]['id']}/print")
    _wait_all(tc)
    assert len(push_sender.sent) == 1
    assert push_sender.sent[0][1].title.startswith("24MP Ready · #")
    assert push_sender.sent[0][1].url == f"/?roll={roll_id}&frame={frames[0]['id']}&inspect=24m"

    # Disable frame_print preference -> subsequent single-frame 24M stays silent
    push_sender.sent.clear()
    tc.patch(
        "/api/v1/push/subscriptions/preferences",
        json={
            "endpoint": ep,
            "preferences": {
                "roll_develop": True,
                "roll_print": True,
                "frame_print": False,
                "ai_note": True,
                "test_strip": True,
                "system_alert": True,
            },
        },
    )
    tc.post(f"/api/v1/frames/{frames[1]['id']}/print")
    _wait_all(tc)
    assert push_sender.sent == []

    # Whole-roll RE-ROLL still pushes because roll_develop=True
    tc.post(
        f"/api/v1/rolls/{roll_id}/apply-stock",
        json={"stock": "fuji_provia_100f", "scope": "all"},
    )
    _wait_all(tc)
    assert len(push_sender.sent) == 1
    assert push_sender.sent[0][1].title == "Re-Roll Complete"


def test_budget_and_queue_halt_alerts_are_deduplicated(
    push_client: tuple[TestClient, MockRenderProvider, Settings],
    push_sender: MockPushSender,
) -> None:
    tc, provider, _settings = push_client
    _subscribe(tc, "https://web.push.apple.com/iphone-alerts")

    roll = tc.post("/api/v1/rolls", json={"title": "Alert Roll"}).json()
    f = upload_dng_via_api(tc, roll["id"], "L1002001.DNG", build_synthetic_m10_dng())

    # Seed ledger to 82% of $30 ($24.60)
    with tc.app.state.session_factory() as db:  # type: ignore[union-attr]
        db.add(
            ModalUsageLedger(
                billing_month=current_billing_month(),
                job_id="seed-82",
                frame_id=f["id"],
                output_mode="print",
                hardware_profile="gpu_t4_cuda",
                compute_seconds=10.0,
                cold_start_seconds=0.0,
                estimated_cost_usd=24.6,
            )
        )
        db.commit()

    tc.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_400"})
    _wait_all(tc)
    budget_titles = [p.title for _, p in push_sender.sent if "Budget" in p.title]
    assert budget_titles == ["Modal Budget at 80%"]

    # Second render at same 82% level must NOT re-alert
    push_sender.sent.clear()
    tc.post(f"/api/v1/frames/{f['id']}/print")
    _wait_all(tc)
    assert [p.title for _, p in push_sender.sent if "Budget" in p.title] == []

    # Simulate HTTP 402 queue halt -> alerts once, unlock clears dedup
    push_sender.sent.clear()
    orig_render = provider.render

    async def _raise_402(*args: object, **kwargs: object) -> object:
        raise RenderAuthError(402, "Quota exhausted")

    provider.render = _raise_402  # type: ignore[method-assign]
    tc.post(f"/api/v1/frames/{f['id']}/print")
    _wait_all(tc)
    halt_msgs = [p for _, p in push_sender.sent if p.title == "Render Queue Halted"]
    assert len(halt_msgs) == 1
    assert "HTTP 402" in halt_msgs[0].body

    provider.render = orig_render  # type: ignore[method-assign]
    assert tc.post("/api/v1/modal/circuit-breaker/unlock").status_code == 200
    with tc.app.state.session_factory() as db:  # type: ignore[union-attr]
        tc.app.state.push_service.maybe_notify_queue_halt(db, 401, "Bad key")  # type: ignore[union-attr]
    tc.app.state.push_service.wait_idle_sync()  # type: ignore[union-attr]
    assert any(
        p.title == "Render Queue Halted" and "HTTP 401" in p.body for _, p in push_sender.sent
    )


def test_async_ai_note_test_strip_vault_import_and_delete_guard(
    push_client: tuple[TestClient, MockRenderProvider, Settings],
    push_sender: MockPushSender,
) -> None:
    tc, _provider, settings = push_client
    _subscribe(tc, "https://web.push.apple.com/iphone-async")

    roll = tc.post("/api/v1/rolls", json={"title": "Async Lab"}).json()
    roll_id = roll["id"]

    # Prepare a RAW Library DNG for silent async import
    raw_dir = settings.effective_raw_library_dir / "Image" / "2026" / "2026-12-10"
    raw_dir.mkdir(parents=True, exist_ok=True)
    dng_path = raw_dir / "L1003001.DNG"
    dng_path.write_bytes(build_synthetic_m10_dng(captured_at="2026:12:10 10:15:00"))

    imp_job_resp = tc.post(
        "/api/v1/vault/import/async",
        json={
            "roll_id": roll_id,
            "root_id": "raw_library",
            "paths": ["Image/2026/2026-12-10/L1003001.DNG"],
        },
    )
    assert imp_job_resp.status_code == 200, imp_job_resp.text
    imp_job_id = imp_job_resp.json()["id"]
    _wait_all(tc)

    imp_done = tc.get(f"/api/v1/jobs/{imp_job_id}").json()
    assert imp_done["status"] == "succeeded"
    assert imp_done["result"]["imported"] == 1
    assert push_sender.sent == []  # Tier 3 vault import MUST stay silent

    roll_detail = tc.get(f"/api/v1/rolls/{roll_id}").json()
    frame_id = roll_detail["frames"][0]["id"]

    # Async AI Printer's Note with mock recommendation
    fake_rec = AiRollRecommendation(
        generated_at="2026-12-20T00:00:00Z",
        provider_used="gemini",
        model_used="gemini-4-hydrogen",
        fallback_used=False,
        sheet_count=1,
        frame_count=1,
        recommendations=[
            AiStockRecommendationItem(
                tier="primary",
                stock_id="kodak_portra_400",
                exposure_rating="over_2_3",
                process_mode="normal",
                note_en="Smooth highlights and gentle pastel latitude.",
                note_zh="高光滚落柔顺，暗部通透。",
            ),
            AiStockRecommendationItem(
                tier="character",
                stock_id="fuji_provia_100f",
                exposure_rating="box",
                process_mode="normal",
                note_en="Neutral slide clarity for coastal steel.",
                note_zh="中性反转片呈现海岸金属质感。",
            ),
            AiStockRecommendationItem(
                tier="alternate",
                stock_id="ilford_hp5_plus",
                exposure_rating="box",
                process_mode="push_1",
                note_en="Expressive monochrome grain and midtone bite.",
                note_zh="经典黑白层次与颗粒张力。",
            ),
        ],
    )

    with patch(
        "app.services.background_jobs.recommend_roll_stocks",
        return_value=(fake_rec, {"model": "mock"}),
    ):
        ai_job = tc.post(f"/api/v1/rolls/{roll_id}/ai-recommend/async").json()
        assert ai_job["kind"] == "ai_recommend"
        _wait_all(tc)

    ai_done = tc.get(f"/api/v1/jobs/{ai_job['id']}").json()
    assert ai_done["status"] == "succeeded"
    assert ai_done["result"]["recommendations"][0]["stock_id"] == "kodak_portra_400"
    assert any(
        p.title == "Printer's Note Ready"
        and "★ Portra 400 (+⅔ EI)" in p.body
        and "Alt: Provia 100F · HP5 Plus" in p.body
        and f"/?roll={roll_id}&drawer=note" == p.url
        for _, p in push_sender.sent
    )

    # Cached AI recommend returns immediately WITHOUT pushing again
    push_sender.sent.clear()
    ai_cached = tc.post(f"/api/v1/rolls/{roll_id}/ai-recommend/async").json()
    assert ai_cached["status"] == "succeeded"
    _wait_all(tc)
    assert push_sender.sent == []

    # Async 3-stock TEST STRIP
    strip_items = [
        {"tier": "character", "stock": "fuji_provia_100f", "exposure_rating": "box", "process_mode": "normal"},
        {"tier": "primary", "stock": "kodak_portra_400", "exposure_rating": "over_2_3", "process_mode": "normal"},
        {"tier": "alternate", "stock": "ilford_hp5_plus", "exposure_rating": "box", "process_mode": "push_1"},
    ]
    strip_job = tc.post(
        f"/api/v1/frames/{frame_id}/test-strip/async",
        json={"items": strip_items},
    ).json()
    _wait_all(tc)
    strip_done = tc.get(f"/api/v1/jobs/{strip_job['id']}").json()
    assert strip_done["status"] == "succeeded"
    assert len(strip_done["result"]["variants"]) == 3
    assert any(
        p.title.startswith("Test Strip #")
        and p.title.endswith("Ready")
        and "Provia 100F · Portra 400 · HP5 Plus" in p.body
        and f"&frame={frame_id}" in p.url
        for _, p in push_sender.sent
    )

    # Cached TEST STRIP returns immediately without pushing
    push_sender.sent.clear()
    strip_cached = tc.post(
        f"/api/v1/frames/{frame_id}/test-strip/async",
        json={"items": strip_items},
    ).json()
    assert strip_cached["status"] == "succeeded"
    _wait_all(tc)
    assert push_sender.sent == []

    # Active background job blocks DELETE ROLL (409 ACTIVE_JOBS_RUNNING) & resets on restart
    with tc.app.state.session_factory() as db:  # type: ignore[union-attr]
        db.add(
            BackgroundJob(
                id="bg-stuck-1",
                kind="ai_recommend",
                roll_id=roll_id,
                dedup_key=f"ai_recommend:{roll_id}",
                status="running",
            )
        )
        db.commit()

    del_resp = tc.request(
        "DELETE",
        f"/api/v1/rolls/{roll_id}",
        content=json.dumps({"confirm_title": "Async Lab"}),
        headers={"Content-Type": "application/json"},
    )
    assert del_resp.status_code == 409
    assert del_resp.json()["detail"] == "ACTIVE_JOBS_RUNNING"

    with tc.app.state.session_factory() as db:  # type: ignore[union-attr]
        summary = reset_zombie_tasks_on_startup(db)
        assert summary["reset_background_jobs"] == 1
        assert db.get(BackgroundJob, "bg-stuck-1").status == "failed"  # type: ignore[union-attr]
        assert db.get(Roll, roll_id) is not None
        assert db.get(Frame, frame_id) is not None


def test_webpush_sender_uses_requests_session_for_proxy() -> None:
    from types import SimpleNamespace

    from py_vapid import Vapid  # type: ignore[import-untyped]

    from app.services.push import PushPayload, WebPushSender, generate_vapid_keypair

    _pub, priv_pem = generate_vapid_keypair()
    captured: dict[str, object] = {}

    def _fake_webpush(**kwargs: object) -> object:
        captured.update(kwargs)
        return SimpleNamespace(status_code=201)

    sender = WebPushSender()
    with patch("pywebpush.webpush", side_effect=_fake_webpush):
        result = sender.send(
            endpoint="https://web.push.apple.com/test",
            p256dh="B" + "A" * 86,
            auth="C" * 22,
            payload=PushPayload(
                title="FILM LAB · SIGNAL OK",
                body="LINE 1\nLINE 2",
                tag="test",
                url="/?drawer=status",
            ),
            vapid_private_pem=priv_pem,
            vapid_subject="mailto:gss-film-lab@users.noreply.github.com",
            proxy_url="http://127.0.0.1:7897",
        )
    assert result.ok is True
    assert isinstance(captured.get("vapid_private_key"), Vapid)
    assert "proxies" not in captured
    sess = captured.get("requests_session")
    assert sess is not None
    assert sess.proxies["https"] == "http://127.0.0.1:7897"  # type: ignore[attr-defined]
    assert sess.proxies["http"] == "http://127.0.0.1:7897"  # type: ignore[attr-defined]


def test_webpush_sender_end_to_end_vapid_signing_and_encryption() -> None:
    import base64
    from types import SimpleNamespace

    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    from app.services.push import PushPayload, WebPushSender, generate_vapid_keypair

    vapid_pub, vapid_pem = generate_vapid_keypair()
    client_key = ec.generate_private_key(ec.SECP256R1())
    client_pub = client_key.public_key().public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )
    p256dh = base64.urlsafe_b64encode(client_pub).rstrip(b"=").decode("ascii")
    auth = base64.urlsafe_b64encode(os.urandom(16)).rstrip(b"=").decode("ascii")

    captured: dict[str, object] = {}

    def _fake_post(endpoint: str, **kwargs: object) -> object:
        captured["endpoint"] = endpoint
        captured.update(kwargs)
        return SimpleNamespace(status_code=201, text="", headers={})

    sender = WebPushSender()
    with patch("requests.post", side_effect=_fake_post):
        result = sender.send(
            endpoint="https://web.push.apple.com/fake-e2e",
            p256dh=p256dh,
            auth=auth,
            payload=PushPayload(
                title="FILM LAB · SIGNAL OK",
                body="PUSH CHANNEL VERIFIED\nLOCK-SCREEN ALERTS ACTIVE",
                tag="filmlab-test",
                url="/?drawer=status",
            ),
            vapid_private_pem=vapid_pem,
            vapid_subject="mailto:gss-film-lab@users.noreply.github.com",
        )
    assert result.ok is True, result.error
    headers = captured.get("headers")
    assert isinstance(headers, dict)
    auth_header = str(headers.get("Authorization") or "")
    assert auth_header.startswith("vapid t=")
    assert f"k={vapid_pub}" in auth_header
    assert headers.get("Content-Encoding") == "aes128gcm"
    data = captured.get("data")
    assert isinstance(data, (bytes, bytearray)) and len(data) > 0
