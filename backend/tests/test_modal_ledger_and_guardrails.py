"""Modal ledger 80%/90% circuit breaker, 401/402 halt, zombie recovery, and Redline AST audits."""

from __future__ import annotations

import ast
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.models import Frame, RenderJob
from app.services.render_provider import MockRenderProvider, RenderAuthError, RenderTransientError
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api

APP_DIR = Path(__file__).resolve().parents[1] / "app"


def test_ledger_80_warn_90_halt_calibrate_and_unlock(client: TestClient) -> None:
    # Probe works manually
    probe = client.post("/api/v1/modal/probe")
    assert probe.status_code == 200
    assert probe.json()["health_state"] == "ready"
    assert probe.json()["last_probe_at"] is not None

    # Calibrate to 82% of $30 ($24.60) -> warn_80_triggered=True, not halted
    warn = client.post("/api/v1/modal/ledger/calibrate", json={"official_used_usd": 24.60})
    assert warn.status_code == 200
    w_body = warn.json()
    assert w_body["warn_80_triggered"] is True
    assert w_body["halted_90_triggered"] is False
    assert w_body["queue_halted"] is False

    # Calibrate to 92% of $30 ($27.60) -> software circuit breaker halts dispatch
    halt = client.post("/api/v1/modal/ledger/calibrate", json={"official_used_usd": 27.60})
    assert halt.status_code == 200
    h_body = halt.json()
    assert h_body["halted_90_triggered"] is True
    assert h_body["queue_halted"] is True
    assert h_body["health_state"] == "halted"

    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Budget Lock Roll", "default_stock": "kodak_portra_400"},
    ).json()
    f = upload_dng_via_api(client, roll["id"], "L1003001.DNG", build_synthetic_m10_dng())

    blocked = client.post(
        f"/api/v1/frames/{f['id']}/preview",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": 0.0,
        },
    )
    assert blocked.status_code == 402

    # Unlock allows rendering again
    unlock = client.post("/api/v1/modal/circuit-breaker/unlock")
    assert unlock.status_code == 200
    assert unlock.json()["circuit_breaker_unlocked"] is True
    assert unlock.json()["queue_halted"] is False

    resumed = client.post(
        f"/api/v1/frames/{f['id']}/preview",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": 0.0,
        },
    )
    assert resumed.status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]


def test_401_auth_error_halts_queue_and_transient_retries(
    client: TestClient,
    mock_provider: MockRenderProvider,
) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Fault Roll", "default_stock": "kodak_ektar_100"},
    ).json()
    f1 = upload_dng_via_api(
        client, roll["id"], "L1004001.DNG", build_synthetic_m10_dng(captured_at="2026:12:02 10:00:00")
    )
    f2 = upload_dng_via_api(
        client, roll["id"], "L1004002.DNG", build_synthetic_m10_dng(captured_at="2026:12:02 10:01:00")
    )

    # Single transient failure recovers on retry
    mock_provider.next_error = RenderTransientError("503 upstream busy")
    r_ok = client.post(
        f"/api/v1/frames/{f1['id']}/preview",
        json={
            "stock": "kodak_ektar_100",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": 0.0,
        },
    )
    assert r_ok.status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    assert client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]["status"] == "contact_ready"

    # 401/402 immediately halts queue without retries
    mock_provider.next_error = RenderAuthError(401, "Invalid Modal-Secret")
    client.post(
        f"/api/v1/frames/{f2['id']}/preview",
        json={
            "stock": "kodak_ektar_100",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": 0.0,
        },
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    status_after = client.get("/api/v1/modal/status").json()
    assert status_after["health_state"] == "halted"
    assert status_after["queue_halted"] is True
    assert client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][1]["status"] == "halted"


def test_startup_resets_zombie_tasks(
    test_settings: Settings,
    mock_provider: MockRenderProvider,
) -> None:
    app1 = create_app(settings=test_settings, provider=mock_provider, init_schema=True)
    with TestClient(app1) as tc1:
        tc1.post("/api/v1/auth/login", json={"pin": "2468"})
        roll = tc1.post(
            "/api/v1/rolls",
            json={"title": "Zombie Roll", "default_stock": "kodak_portra_160"},
        ).json()
        f = upload_dng_via_api(tc1, roll["id"], "ZOMBIE.DNG", build_synthetic_m10_dng())

        with tc1.app.state.session_factory() as db:  # type: ignore[attr-defined]
            frame = db.get(Frame, f["id"])
            assert frame is not None
            frame.status = "contact_queued"
            db.add(
                RenderJob(
                    id="zombie-job-1",
                    frame_id=frame.id,
                    output_mode="contact",
                    params_json=frame.params_json,
                    status="running",
                )
            )
            db.commit()

    # Restart app -> zombie frame resets cleanly to latent_ready & job -> failed
    app2 = create_app(settings=test_settings, provider=mock_provider, init_schema=False)
    with TestClient(app2) as tc2:
        tc2.post("/api/v1/auth/login", json={"pin": "2468"})
        detail = tc2.get(f"/api/v1/rolls/{roll['id']}").json()
        assert detail["frames"][0]["status"] == "latent_ready"


def test_backend_redline_ast_audits() -> None:
    """Verify zero local RAW/spectral rendering imports and zero scheduled Modal probes."""
    forbidden_modules = {"rawpy", "tifffile", "spektrafilm"}
    for py_file in APP_DIR.rglob("*.py"):
        src = py_file.read_text(encoding="utf-8")
        assert "spektrafilm-rs" not in src, f"Forbidden engine reference in {py_file}"
        tree = ast.parse(src)
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in forbidden_modules
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in forbidden_modules

        # Ensure background loop in main.py never calls probe_health or modal_endpoint
        if py_file.name == "main.py":
            assert "probe_health" not in src
            assert "modal_endpoint_url" not in src
