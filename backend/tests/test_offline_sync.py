"""Tests for ADR-049 offline manifest, batch sync, FileResponse serving, and static cache headers."""

from __future__ import annotations

import base64
import contextlib
import io
import json
from collections.abc import Iterator
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy.orm import sessionmaker

from app.auth import hash_pin
from app.config import Settings
from app.main import create_app
from app.models import Frame, Roll
from app.schemas import DarkroomParams
from app.services.render_provider import MockRenderProvider
from app.services.storage import create_roll_dirs


def _make_jpeg_bytes(color: tuple[int, int, int] = (120, 140, 160), size: tuple[int, int] = (120, 80)) -> bytes:
    img = Image.new("RGB", size, color=color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return buf.getvalue()


@contextlib.contextmanager
def _seed_roll_with_frame(tmp_path: Path, *, with_print: bool = False) -> Iterator[tuple[Settings, TestClient, str, str]]:
    dist_dir = tmp_path / "dist"
    (dist_dir / "assets").mkdir(parents=True)
    (dist_dir / "canisters").mkdir(parents=True)
    (dist_dir / "fonts").mkdir(parents=True)
    (dist_dir / "engine").mkdir(parents=True)
    (dist_dir / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")
    (dist_dir / "sw.js").write_text("// sw", encoding="utf-8")
    (dist_dir / "assets" / "app.js").write_text("console.log(1);", encoding="utf-8")
    (dist_dir / "canisters" / "test.webp").write_bytes(b"RIFF")
    (dist_dir / "fonts" / "test.woff2").write_bytes(b"wOF2")
    (dist_dir / "engine" / "test.wasm").write_bytes(b"\x00asm")

    data_root = tmp_path / "data"
    raw_root = tmp_path / "raw_library"
    settings = Settings(
        app_env="test",
        app_port=8090,
        data_root=data_root,
        raw_library_dir=raw_root,
        frontend_dist_dir=dist_dir,
        disk_min_free_gb=0.01,
        upload_chunk_size_bytes=4096,
        max_dng_bytes=60 * 1024 * 1024,
        upload_session_ttl_hours=24,
        lab_pin_hash=hash_pin("1234"),
        session_secret="test-secret-offline-sync-0123456789abcdef",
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
        retry_backoff_seconds=(0.01, 0.02, 0.03),
    )
    app = create_app(settings=settings, provider=MockRenderProvider(), init_schema=True)
    with TestClient(app) as client:
        login_resp = client.post("/api/v1/auth/login", json={"pin": "1234"})
        assert login_resp.status_code == 200

        slug = "offline-test-roll"
        roll_dir = create_roll_dirs(settings, slug)
        raw_file = roll_dir / "raw" / "L1000001.DNG"
        raw_file.write_bytes(b"II\x2a\x00dummy-dng")
        latent_file = roll_dir / "latent" / "L1000001.jpg"
        latent_file.write_bytes(_make_jpeg_bytes((40, 40, 40)))
        contact_file = roll_dir / "contact" / "L1000001.jpg"
        contact_file.write_bytes(_make_jpeg_bytes((110, 120, 130)))
        contact_thumb = roll_dir / "contact" / "L1000001_thumb.jpg"
        contact_thumb.write_bytes(_make_jpeg_bytes((110, 120, 130), (32, 21)))
        print_file = roll_dir / "prints" / "L1000001_kodak_portra_400.jpg"
        if with_print:
            print_file.write_bytes(_make_jpeg_bytes((180, 170, 160), (240, 160)))

        sf: sessionmaker = app.state.session_factory
        with sf() as db:
            roll = Roll(
                slug=slug,
                title="KYOTO OFFLINE",
                default_stock="kodak_portra_400",
                stock_locked=True,
                exposure_rating="box",
                process_mode="normal",
                auto_exposure=True,
            )
            db.add(roll)
            db.flush()
            frame = Frame(
                roll_id=roll.id,
                frame_index=1,
                frame_number="01A",
                original_filename="L1000001.DNG",
                sha256="a" * 64,
                file_size_bytes=raw_file.stat().st_size,
                selected_for_print=True,
                params_json=DarkroomParams(stock="kodak_portra_400").normalized().model_dump_json(),
                status="print_ready" if with_print else "contact_ready",
                render_generation=2,
                raw_relpath=str(raw_file.relative_to(data_root)),
                latent_relpath=str(latent_file.relative_to(data_root)),
                contact_relpath=str(contact_file.relative_to(data_root)),
                contact_thumb_relpath=str(contact_thumb.relative_to(data_root)),
                print_relpath=str(print_file.relative_to(data_root)) if with_print else None,
            )
            db.add(frame)
            db.commit()
            roll_id, frame_id = roll.id, frame.id
        yield settings, client, roll_id, frame_id


def test_static_immutable_headers_and_sw_no_cache(tmp_path: Path) -> None:
    with _seed_roll_with_frame(tmp_path) as (_, client, _, _):
        for path in ("/assets/app.js", "/canisters/test.webp", "/fonts/test.woff2", "/engine/test.wasm"):
            resp = client.get(path)
            assert resp.status_code == 200
            assert resp.headers.get("cache-control") == "public, max-age=31536000, immutable"

        for path in ("/sw.js", "/index.html"):
            resp = client.get(path)
            assert resp.status_code == 200
            assert resp.headers.get("cache-control") == "no-cache"


def test_file_response_headers_for_frames(tmp_path: Path) -> None:
    with _seed_roll_with_frame(tmp_path, with_print=True) as (_, client, _, frame_id):
        r_lat = client.get(f"/api/v1/frames/{frame_id}/latent?v=2")
        assert r_lat.status_code == 200
        assert r_lat.headers["content-type"] == "image/jpeg"
        assert r_lat.headers["cache-control"] == "private, max-age=31536000, immutable"

        r_con = client.get(f"/api/v1/frames/{frame_id}/contact?v=2")
        assert r_con.status_code == 200
        assert r_con.headers["content-type"] == "image/jpeg"
        assert r_con.headers["cache-control"] == "private, max-age=31536000, immutable"

        r_prt = client.get(f"/api/v1/frames/{frame_id}/print?border=none&v=2")
        assert r_prt.status_code == 200
        assert r_prt.headers["x-border-applied"] == "none"
        assert r_prt.headers["cache-control"] == "private, max-age=31536000, immutable"

        # Queued state must still return no-store to prevent dirty cache reads
        sf = client.app.state.session_factory  # type: ignore[attr-defined]
        with sf() as db:
            fr = db.get(Frame, frame_id)
            fr.status = "contact_queued"
            db.commit()
        r_q = client.get(f"/api/v1/frames/{frame_id}/contact?v=2")
        assert r_q.status_code == 200
        assert r_q.headers["cache-control"] == "private, no-store"


def test_offline_manifest_and_batch_sync_writeback(tmp_path: Path) -> None:
    with _seed_roll_with_frame(tmp_path, with_print=True) as (settings, client, roll_id, frame_id):
        m_resp = client.get(f"/api/v1/rolls/{roll_id}/offline-manifest")
        assert m_resp.status_code == 200
        manifest = m_resp.json()
        assert manifest["roll_id"] == roll_id
        assert manifest["total_frames"] == 1
        assert manifest["estimated_total_bytes"] > 0
        assert manifest["frames"][0]["contact_url"].endswith("v=2")

        assert client.get("/api/v1/rolls/nonexistent/offline-manifest").status_code == 404

        # Invalid JPEG payload is rejected cleanly without breaking other batch items
        bad_sync = client.post(
            "/api/v1/sync/batch",
            json={
                "roll_renames": [{"roll_id": roll_id, "title": "KYOTO SYNCED"}],
                "frame_selections": [{"frame_id": frame_id, "selected_for_print": False}],
                "frame_proofs": [
                    {
                        "frame_id": frame_id,
                        "params": {"stock": "kodak_portra_400", "exposure_ev": 0.7},
                        "contact_jpeg_base64": base64.b64encode(b"not-a-jpeg").decode("ascii"),
                    }
                ],
            },
        )
        assert bad_sync.status_code == 200
        body = bad_sync.json()
        assert body["applied_renames"] == 1
        assert body["applied_selections"] == 1
        assert body["applied_proofs"] == 0
        assert len(body["errors"]) == 1

        # Valid local 1200px JPEG write-back preserves baseline, bumps generation & marks print_dirty
        new_jpeg = _make_jpeg_bytes((200, 150, 100), (600, 400))
        ok_sync = client.post(
            "/api/v1/sync/batch",
            json={
                "frame_proofs": [
                    {
                        "frame_id": frame_id,
                        "params": {"stock": "kodak_portra_400", "exposure_ev": 0.7},
                        "contact_jpeg_base64": base64.b64encode(new_jpeg).decode("ascii"),
                        "engine_commit": "91bf26d8420ce77f8a6cd957af82519fdc088b91",
                        "calibration_version": "0.19.0-800t-5219-crisp-halation",
                    }
                ],
            },
        )
        assert ok_sync.status_code == 200
        ok_body = ok_sync.json()
        assert ok_body["applied_proofs"] == 1
        assert ok_body["errors"] == []

        sf = client.app.state.session_factory  # type: ignore[attr-defined]
        with sf() as db:
            roll = db.get(Roll, roll_id)
            fr = db.get(Frame, frame_id)
            assert roll.title == "KYOTO SYNCED"
            assert fr.selected_for_print is False
            assert fr.status == "print_dirty"
            assert fr.print_dirty is True
            assert fr.render_generation == 3
            assert fr.baseline_contact_relpath is not None
            assert (settings.data_root / fr.baseline_contact_relpath).is_file()
            assert (settings.data_root / fr.contact_relpath).read_bytes() == new_jpeg
            assert (settings.data_root / fr.contact_thumb_relpath).is_file()
            assert json.loads(fr.params_json)["exposure_ev"] == 0.7


def test_batch_sync_explicit_24mp_dispatch(tmp_path: Path) -> None:
    with _seed_roll_with_frame(tmp_path, with_print=False) as (_, client, roll_id, frame_id):
        resp = client.post(
            "/api/v1/sync/batch",
            json={"queue_24mp_frame_ids": [frame_id]},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["queued_24mp_jobs"]) == 1
        assert roll_id in body["updated_roll_ids"]
        assert body["errors"] == []


def test_offline_sync_batch_roll_recipe_and_proofs_zero_modal(tmp_path: Path) -> None:
    with _seed_roll_with_frame(tmp_path, with_print=True) as (settings, client, roll_id, frame_id):
        sf = client.app.state.session_factory  # type: ignore[attr-defined]
        with sf() as db:
            roll = db.get(Roll, roll_id)
            fr1 = db.get(Frame, frame_id)
            old_print_path = settings.data_root / fr1.print_relpath
            assert old_print_path.is_file()
            raw2 = settings.rolls_dir / roll.slug / "raw" / "L1000002.DNG"
            raw2.write_bytes(b"II\x2a\x00dummy-dng-2")
            fr2 = Frame(
                roll_id=roll_id,
                frame_index=2,
                frame_number="02A",
                original_filename="L1000002.DNG",
                sha256="b" * 64,
                file_size_bytes=raw2.stat().st_size,
                selected_for_print=True,
                params_json=DarkroomParams(stock="kodak_portra_400").normalized().model_dump_json(),
                status="latent_ready",
                render_generation=1,
                raw_relpath=str(raw2.relative_to(settings.data_root)),
            )
            db.add(fr2)
            db.commit()
            frame_id_2 = fr2.id

        jpg1 = _make_jpeg_bytes((220, 120, 80), (480, 320))
        jpg2 = _make_jpeg_bytes((80, 140, 220), (480, 320))

        resp = client.post(
            "/api/v1/sync/batch",
            json={
                "roll_recipes": [
                    {
                        "roll_id": roll_id,
                        "stock": "kodak_gold_200",
                        "exposure_rating": "over_2_3",
                        "process_mode": "normal",
                        "auto_exposure": False,
                    }
                ],
                "frame_proofs": [
                    {
                        "frame_id": frame_id,
                        "params": {
                            "stock": "kodak_gold_200",
                            "exposure_rating": "over_2_3",
                            "process_mode": "normal",
                            "exposure_ev": 0.0,
                            "auto_exposure": False,
                        },
                        "contact_jpeg_base64": base64.b64encode(jpg1).decode("ascii"),
                    },
                    {
                        "frame_id": frame_id_2,
                        "params": {
                            "stock": "kodak_gold_200",
                            "exposure_rating": "over_2_3",
                            "process_mode": "normal",
                            "exposure_ev": 0.3,
                            "auto_exposure": False,
                        },
                        "contact_jpeg_base64": base64.b64encode(jpg2).decode("ascii"),
                    },
                ],
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["applied_roll_recipes"] == 1
        assert body["applied_proofs"] == 2
        assert body["queued_24mp_jobs"] == []
        assert body["errors"] == []
        assert roll_id in body["updated_roll_ids"]

        with sf() as db:
            roll = db.get(Roll, roll_id)
            assert roll.default_stock == "kodak_gold_200"
            assert roll.stock_locked is True
            assert roll.exposure_rating == "over_2_3"
            assert roll.process_mode == "normal"
            assert roll.auto_exposure is False

            f1 = db.get(Frame, frame_id)
            f2 = db.get(Frame, frame_id_2)
            assert f1.print_relpath is None
            assert f1.print_dirty is False
            assert f1.baseline_contact_relpath is None
            assert f1.status == "contact_ready"
            assert not old_print_path.exists()
            assert (settings.data_root / f1.contact_relpath).read_bytes() == jpg1
            assert (settings.data_root / f1.contact_thumb_relpath).is_file()

            assert f2.status == "contact_ready"
            assert f2.baseline_contact_relpath is None
            assert (settings.data_root / f2.contact_relpath).read_bytes() == jpg2
            assert (settings.data_root / f2.contact_thumb_relpath).is_file()
            assert json.loads(f2.params_json)["exposure_ev"] == 0.3


def test_concurrent_media_fetches_no_queuepool_deadlock(tmp_path: Path) -> None:
    """25 concurrent media & roll requests must all return 200 without QueuePool timeout."""
    from concurrent.futures import ThreadPoolExecutor

    with _seed_roll_with_frame(tmp_path) as (settings, client, _roll_id, frame_id):
        manifest_file = settings.frontend_dist_dir / "engine" / "engine-manifest.json"
        manifest_file.write_text('{"negs_commit":"test"}', encoding="utf-8")
        manifest_resp = client.get("/engine/engine-manifest.json")
        assert manifest_resp.status_code == 200
        assert manifest_resp.headers["cache-control"] == "no-cache"

        cal_file = settings.frontend_dist_dir / "engine" / "house_calibration.json"
        cal_file.write_text('{"version":"0.19.0-800t-5219-crisp-halation"}', encoding="utf-8")
        cal_resp = client.get("/engine/house_calibration.json")
        assert cal_resp.status_code == 200
        assert cal_resp.headers["cache-control"] == "no-cache"

        urls = [
            f"/api/v1/frames/{frame_id}/contact?size=thumb&v=1"
            if i % 3 == 0
            else f"/api/v1/frames/{frame_id}/latent?v=1"
            if i % 3 == 1
            else "/api/v1/rolls"
            for i in range(25)
        ]

        def _fetch(url: str) -> int:
            return client.get(url).status_code

        with ThreadPoolExecutor(max_workers=25) as ex:
            codes = list(ex.map(_fetch, urls))

        assert codes == [200] * 25


def test_chunked_roll_recipe_reset_baseline(tmp_path: Path) -> None:
    """Subsequent micro-batch chunks with reset_baseline=True must not capture stale baselines."""
    with _seed_roll_with_frame(tmp_path, with_print=True) as (settings, client, roll_id, frame_id_1):
        sf = client.app.state.session_factory  # type: ignore[attr-defined]
        extra_ids: list[str] = []
        with sf() as db:
            roll = db.get(Roll, roll_id)
            for idx in (2, 3, 4):
                raw_path = settings.rolls_dir / roll.slug / "raw" / f"L100000{idx}.DNG"
                raw_path.write_bytes(b"II\x2a\x00dummy-dng")
                contact_path = settings.rolls_dir / roll.slug / "contact" / f"L100000{idx}.jpg"
                contact_path.write_bytes(_make_jpeg_bytes((90, 95, 100)))
                fr = Frame(
                    roll_id=roll_id,
                    frame_index=idx,
                    frame_number=f"0{idx}A",
                    original_filename=f"L100000{idx}.DNG",
                    sha256=str(idx) * 64,
                    file_size_bytes=raw_path.stat().st_size,
                    selected_for_print=True,
                    params_json=DarkroomParams(stock="kodak_portra_400").normalized().model_dump_json(),
                    status="contact_ready",
                    render_generation=2,
                    raw_relpath=str(raw_path.relative_to(settings.data_root)),
                    contact_relpath=str(contact_path.relative_to(settings.data_root)),
                )
                db.add(fr)
                db.flush()
                extra_ids.append(fr.id)
            db.commit()

        f2, f3, f4 = extra_ids
        jpg = base64.b64encode(_make_jpeg_bytes((180, 120, 70), (320, 214))).decode("ascii")
        recipe = {
            "roll_id": roll_id,
            "stock": "kodak_gold_200",
            "exposure_rating": "box",
            "process_mode": "normal",
            "auto_exposure": False,
        }
        base_params = {
            "stock": "kodak_gold_200",
            "exposure_rating": "box",
            "process_mode": "normal",
            "exposure_ev": 0.0,
            "auto_exposure": False,
        }

        # Chunk 1: roll_recipes + frames 1..2 with reset_baseline=True
        r1 = client.post(
            "/api/v1/sync/batch",
            json={
                "roll_recipes": [recipe],
                "frame_proofs": [
                    {"frame_id": frame_id_1, "params": base_params, "contact_jpeg_base64": jpg, "reset_baseline": True},
                    {"frame_id": f2, "params": base_params, "contact_jpeg_base64": jpg, "reset_baseline": True},
                ],
            },
        )
        assert r1.status_code == 200
        assert r1.json()["errors"] == []

        # Chunk 2: frames 3..4 with reset_baseline=True (no roll_recipes)
        r2 = client.post(
            "/api/v1/sync/batch",
            json={
                "frame_proofs": [
                    {"frame_id": f3, "params": base_params, "contact_jpeg_base64": jpg, "reset_baseline": True},
                    {"frame_id": f4, "params": base_params, "contact_jpeg_base64": jpg, "reset_baseline": True},
                ],
            },
        )
        assert r2.status_code == 200
        assert r2.json()["errors"] == []

        with sf() as db:
            for fid in (frame_id_1, f2, f3, f4):
                fr = db.get(Frame, fid)
                assert fr.baseline_contact_relpath is None, f"Frame {fid} unexpectedly saved stale baseline"

        # Single-frame EV tweak with reset_baseline=False must still capture baseline
        jpg_ev = base64.b64encode(_make_jpeg_bytes((220, 180, 130), (320, 214))).decode("ascii")
        r3 = client.post(
            "/api/v1/sync/batch",
            json={
                "frame_proofs": [
                    {
                        "frame_id": f3,
                        "params": {**base_params, "exposure_ev": 0.7},
                        "contact_jpeg_base64": jpg_ev,
                        "reset_baseline": False,
                    }
                ],
            },
        )
        assert r3.status_code == 200
        assert r3.json()["errors"] == []
        with sf() as db:
            fr3 = db.get(Frame, f3)
            assert fr3.baseline_contact_relpath is not None
            assert (settings.data_root / fr3.baseline_contact_relpath).is_file()


def test_sync_batch_roll_recipe_persists_and_validates_output_medium(tmp_path: Path) -> None:
    with _seed_roll_with_frame(tmp_path) as (_settings, client, roll_id, frame_id):
        sf: sessionmaker = client.app.state.session_factory  # type: ignore[attr-defined]
        # Compatible medium for C-41 stock persists on roll & frame params
        r_ok = client.post(
            "/api/v1/sync/batch",
            json={
                "roll_recipes": [
                    {
                        "roll_id": roll_id,
                        "stock": "kodak_portra_400",
                        "output_medium": "endura_premier",
                        "exposure_rating": "box",
                        "process_mode": "normal",
                        "auto_exposure": False,
                    }
                ],
            },
        )
        assert r_ok.status_code == 200
        assert r_ok.json()["errors"] == []
        with sf() as db:
            roll = db.get(Roll, roll_id)
            fr = db.get(Frame, frame_id)
            assert roll is not None and roll.output_medium == "endura_premier"
            assert fr is not None and json.loads(fr.params_json)["output_medium"] == "endura_premier"

        # Incompatible medium for E-6 stock falls back to stock default (direct_view)
        r_fb = client.post(
            "/api/v1/sync/batch",
            json={
                "roll_recipes": [
                    {
                        "roll_id": roll_id,
                        "stock": "fuji_provia_100f",
                        "output_medium": "endura_premier",
                        "exposure_rating": "box",
                        "process_mode": "normal",
                        "auto_exposure": False,
                    }
                ],
            },
        )
        assert r_fb.status_code == 200
        assert r_fb.json()["errors"] == []
        with sf() as db:
            roll = db.get(Roll, roll_id)
            fr = db.get(Frame, frame_id)
            assert roll is not None and roll.output_medium == "direct_view"
            assert fr is not None and json.loads(fr.params_json)["output_medium"] == "direct_view"



