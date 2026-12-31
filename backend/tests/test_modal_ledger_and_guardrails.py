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
            json={"title": "Zombie Roll", "default_stock": "kodak_portra_400"},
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
    """Verify zero local spectral/TIFF rendering imports and isolated Path A rawpy subprocess only."""
    always_forbidden = {"tifffile", "spektrafilm"}
    for py_file in APP_DIR.rglob("*.py"):
        src = py_file.read_text(encoding="utf-8")
        assert "spektrafilm-rs" not in src, f"Forbidden engine reference in {py_file}"
        tree = ast.parse(src)
        is_linear_proxy = py_file.name == "linear_proxy.py" and py_file.parent.name == "services"
        forbidden = always_forbidden if is_linear_proxy else (always_forbidden | {"rawpy"})
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in forbidden
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in forbidden

        if is_linear_proxy:
            # ADR-049 Path A guardrail: rawpy must stay lazily imported inside nice(19) subprocess code.
            for top_node in tree.body:
                if isinstance(top_node, ast.Import):
                    assert all(a.name.split(".")[0] != "rawpy" for a in top_node.names)
                elif isinstance(top_node, ast.ImportFrom) and top_node.module:
                    assert top_node.module.split(".")[0] != "rawpy"
            assert "os.nice(19)" in src

        # Ensure background loop in main.py never calls probe_health or modal_endpoint
        if py_file.name == "main.py":
            assert "probe_health" not in src
            assert "modal_endpoint_url" not in src

    repo_root = APP_DIR.parents[1]
    dockerfile = (repo_root / "backend" / "Dockerfile").read_text(encoding="utf-8")
    compose_yml = (repo_root / "docker-compose.yml").read_text(encoding="utf-8")
    assert "--workers 1" in dockerfile
    assert "--workers 1" in compose_yml


def test_render_generation_optimistic_lock_discards_stale_output(
    client: TestClient,
    test_settings: Settings,
) -> None:
    """If a newer render_generation was enqueued, an earlier delayed callback must not overwrite it."""
    import asyncio

    from app.services.render_provider import RenderProvider, RenderResult

    class DelayedSwitchingProvider(RenderProvider):
        def __init__(self) -> None:
            self.first_started = asyncio.Event()
            self.release_first = asyncio.Event()
            self.calls = 0

        async def render(
            self, *, job_id, dng_path, params, output_mode, dng_sha256=None, hdr_config=None
        ) -> RenderResult:
            _ = dng_sha256, hdr_config
            self.calls += 1
            call_no = self.calls
            if call_no == 1:
                self.first_started.set()
                await self.release_first.wait()
            from app.services.render_provider import MockRenderProvider

            res = await MockRenderProvider(print_dimensions=(1600, 1068)).render(
                job_id=job_id, dng_path=dng_path, params=params, output_mode=output_mode
            )
            # Distinguish output bytes by call number
            return RenderResult(
                jpeg_bytes=res.jpeg_bytes + f"CALL_{call_no}".encode("ascii"),
                width=res.width,
                height=res.height,
                hardware_profile=res.hardware_profile,
                backend_used=res.backend_used,
                engine_version=res.engine_version,
                profile_hash=res.profile_hash,
                compute_seconds=res.compute_seconds,
                cold_start_seconds=res.cold_start_seconds,
                engine_commit="mock-commit",
            )

        async def probe_health(self):
            return True, 1.0, {"status": "ok"}

    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Race Guard Roll", "default_stock": "kodak_portra_400"},
    ).json()
    f = upload_dng_via_api(client, roll["id"], "RACE.DNG", build_synthetic_m10_dng())

    delayed = DelayedSwitchingProvider()
    queue = client.app.state.render_queue  # type: ignore[attr-defined]
    orig_provider = queue.provider
    queue.provider = delayed
    try:
        # Enqueue gen 2 (portra 400), then immediately supersede with gen 3 (ektar 100)
        r1 = client.post(
            f"/api/v1/frames/{f['id']}/preview",
            json={"stock": "kodak_portra_400"},
        )
        assert r1.status_code == 200
        assert r1.json()["render_generation"] == 2

        r2 = client.post(
            f"/api/v1/frames/{f['id']}/preview",
            json={"stock": "kodak_ektar_100"},
        )
        assert r2.status_code == 200
        assert r2.json()["render_generation"] == 3

        # Wait until gen 2's provider call finishes AFTER gen 3
        queue._loop.call_soon_threadsafe(delayed.release_first.set)
        queue.wait_idle_sync()

        final = client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]
        assert final["render_generation"] == 3
        assert final["params"]["stock"] == "kodak_ektar_100"
        contact_path = test_settings.rolls_dir / client.get(f"/api/v1/rolls/{roll['id']}").json()["slug"] / "contact" / "RACE.jpg"
        assert contact_path.read_bytes().endswith(b"CALL_2")
    finally:
        queue.provider = orig_provider


def test_modal_staging_cache_reuses_sha256_and_recovers_on_404(
    tmp_path: Path, monkeypatch
) -> None:
    import asyncio
    import json
    from dataclasses import replace

    import httpx

    from app.schemas import DarkroomParams
    from app.services.render_provider import ModalRenderProvider

    dng_path = tmp_path / "CACHE.DNG"
    dng_path.write_bytes(b"II*\x00" + b"\x00" * 512)
    sha = "a1b2c3d4e5f60718293a4b5c6d7e8f90" * 2

    settings = replace(
        Settings.from_env(),
        data_root=tmp_path,
        modal_endpoint_url="https://modal.example.invalid/render",
        modal_proxy_key="wk-test-key",
        modal_proxy_secret="ws-test-secret",
        modal_staging_cache_ttl_seconds=2700,
    )
    provider = ModalRenderProvider(settings)

    upload_keys: list[str] = []
    monkeypatch.setattr(
        provider,
        "_upload_sync",
        lambda _p, key: (upload_keys.append(key) or (0.0, 0.2)),
    )
    fake_jpeg = b"\xff\xd8\xff\xe0CACHED\xff\xd9"
    cleaned_jobs: list[str] = []
    monkeypatch.setattr(
        provider,
        "_download_and_cleanup_sync",
        lambda jid, _out: (cleaned_jobs.append(jid) or (fake_jpeg, 0.1, 0.05)),
    )
    monkeypatch.setattr(
        provider,
        "_cleanup_job_sync",
        lambda jid: cleaned_jobs.append(f"err:{jid}"),
    )

    payloads: list[dict[str, object]] = []
    return_404_once = {"flag": False}
    orig_async_client = httpx.AsyncClient

    class _PatchedClient(orig_async_client):
        def __init__(self, *args, **kwargs):
            def _handler(request: httpx.Request) -> httpx.Response:
                body = json.loads(request.content.decode("utf-8"))
                payloads.append(body)
                if return_404_once["flag"]:
                    return_404_once["flag"] = False
                    return httpx.Response(404, json={"detail": "staged missing"})
                return httpx.Response(
                    200,
                    json={"width": 1200, "height": 800, "compute_seconds": 1.2},
                    headers={"X-Compute-Seconds": "1.2", "X-Engine-Commit": "91bf26d842"},
                )

            kwargs["transport"] = httpx.MockTransport(_handler)
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", _PatchedClient)

    async def _run_concurrent_and_404() -> None:
        r1, r2 = await asyncio.gather(
            provider.render(
                job_id="job-c1",
                dng_path=dng_path,
                params=DarkroomParams(stock="kodak_portra_400"),
                output_mode="contact",
                dng_sha256=sha,
            ),
            provider.render(
                job_id="job-c2",
                dng_path=dng_path,
                params=DarkroomParams(stock="kodak_ektar_100"),
                output_mode="contact",
                dng_sha256=sha,
            ),
        )
        assert r1.jpeg_bytes == fake_jpeg
        assert r2.jpeg_bytes == fake_jpeg
        assert len(upload_keys) == 1
        assert upload_keys[0] == f"jobs/dng-{sha[:24]}/input.DNG"
        assert payloads[0]["keep_staged"] is True
        assert payloads[0]["output_key"] != payloads[1]["output_key"]
        assert sorted([r1.stage_timings["cache_hit"], r2.stage_timings["cache_hit"]]) == [0.0, 1.0]

        # Simulate remote cache miss -> 404 triggers invalidation + single re-upload + retry
        return_404_once["flag"] = True
        r3 = await provider.render(
            job_id="job-c3",
            dng_path=dng_path,
            params=DarkroomParams(stock="kodak_portra_400"),
            output_mode="contact",
            dng_sha256=sha,
        )
        assert r3.jpeg_bytes == fake_jpeg
        assert r3.stage_timings["cache_hit"] == 0.0
        assert len(upload_keys) == 2
        assert "err:job-c3" in cleaned_jobs

    asyncio.run(_run_concurrent_and_404())


def test_modal_upload_timeout_releases_staging_lock_and_retries(
    tmp_path: Path, monkeypatch
) -> None:
    import asyncio
    import time
    from dataclasses import replace

    from app.services.render_provider import ModalRenderProvider, RenderTransientError

    dng_path = tmp_path / "HUNG.DNG"
    dng_path.write_bytes(b"II*\x00" + b"\x00" * 256)
    settings = replace(
        Settings.from_env(),
        data_root=tmp_path,
        modal_staging_cache_ttl_seconds=2700,
    )
    provider = ModalRenderProvider(settings)
    monkeypatch.setattr(provider, "_UPLOAD_TIMEOUT_SECONDS", 0.05)
    monkeypatch.setattr(provider, "_LOCK_WAIT_TIMEOUT_SECONDS", 0.2)

    attempts = {"count": 0}

    def _flaky_upload(_p: Path, _k: str) -> tuple[float, float]:
        attempts["count"] += 1
        if attempts["count"] == 1:
            time.sleep(0.25)
        return 0.0, 0.01

    monkeypatch.setattr(provider, "_upload_sync", _flaky_upload)

    async def _run() -> None:
        try:
            await provider._ensure_staged(
                dng_path, "jobs/dng-deadbeef/input.DNG", use_cache=True, ttl_seconds=60
            )
            raise AssertionError("Expected RenderTransientError on hung upload")
        except RenderTransientError as exc:
            assert "timed out" in str(exc).lower()

        # Lock must be released so the retry succeeds immediately without deadlocking.
        gc_s, up_s, hit = await provider._ensure_staged(
            dng_path, "jobs/dng-deadbeef/input.DNG", use_cache=True, ttl_seconds=60
        )
        assert (gc_s, up_s, hit) == (0.0, 0.01, False)
        assert attempts["count"] == 2

    asyncio.run(_run())


def test_render_queue_outer_watchdog_recovers_hung_provider(
    client: TestClient,
    monkeypatch,
) -> None:
    import asyncio

    from app.services.render_provider import MockRenderProvider, RenderProvider, RenderResult

    class HungOnceProvider(RenderProvider):
        def __init__(self) -> None:
            self.calls = 0

        async def render(
            self, *, job_id, dng_path, params, output_mode, dng_sha256=None, hdr_config=None
        ) -> RenderResult:
            _ = dng_sha256, hdr_config
            self.calls += 1
            if self.calls == 1:
                await asyncio.sleep(5.0)
            return await MockRenderProvider().render(
                job_id=job_id, dng_path=dng_path, params=params, output_mode=output_mode
            )

        async def probe_health(self):
            return True, 1.0, {"status": "ok"}

    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Watchdog Roll", "default_stock": "kodak_portra_400"},
    ).json()
    f = upload_dng_via_api(client, roll["id"], "HANG.DNG", build_synthetic_m10_dng())

    queue = client.app.state.render_queue  # type: ignore[attr-defined]
    orig_provider = queue.provider
    orig_backoff = queue.settings.retry_backoff_seconds
    queue.provider = HungOnceProvider()
    queue.settings.retry_backoff_seconds = (0.05,)
    monkeypatch.setattr(queue, "_outer_render_timeout_seconds", lambda: 0.08)
    try:
        r = client.post(f"/api/v1/frames/{f['id']}/preview", json={"stock": "kodak_portra_400"})
        assert r.status_code == 200
        queue.wait_idle_sync(timeout=10.0)
        final = client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]
        assert final["status"] == "contact_ready"
        assert queue.provider.calls == 2
        assert queue.active_containers == 0
    finally:
        queue.provider = orig_provider
        queue.settings.retry_backoff_seconds = orig_backoff
