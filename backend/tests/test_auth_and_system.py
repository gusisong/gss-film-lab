"""Authentication, session cookie, storage health, and 507 low-disk breaker tests."""

from __future__ import annotations

import hashlib
from dataclasses import replace
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def test_auth_login_logout_and_protected_routes(
    test_settings: Settings,
    mock_provider,
) -> None:
    app = create_app(settings=test_settings, provider=mock_provider, init_schema=True)
    with TestClient(app) as anon:
        # Unauthenticated ping is public
        ping = anon.get("/api/v1/system/ping")
        assert ping.status_code == 200
        assert ping.json()["status"] == "ok"

        # Protected endpoints reject without cookie
        assert anon.get("/api/v1/rolls").status_code == 401
        assert anon.get("/api/v1/modal/status").status_code == 401
        assert anon.get("/api/v1/auth/session").json() == {"authenticated": False}

        # Wrong PIN -> 401
        bad = anon.post("/api/v1/auth/login", json={"pin": "0000"})
        assert bad.status_code == 401

        # Valid PIN -> 200 + HttpOnly cookie
        ok = anon.post("/api/v1/auth/login", json={"pin": "2468"})
        assert ok.status_code == 200
        assert ok.json() == {"authenticated": True}
        assert "film_lab_session" in ok.cookies
        assert anon.get("/api/v1/auth/session").json() == {"authenticated": True}
        assert anon.get("/api/v1/rolls").status_code == 200

        # Logout clears access
        out = anon.post("/api/v1/auth/logout")
        assert out.status_code == 200
        assert anon.get("/api/v1/auth/session").json() == {"authenticated": False}
        assert anon.get("/api/v1/rolls").status_code == 401


def test_storage_status_and_507_low_disk_circuit_breaker(
    client: TestClient,
    test_settings: Settings,
) -> None:
    storage_resp = client.get("/api/v1/system/storage")
    assert storage_resp.status_code == 200
    body = storage_resp.json()
    assert body["free_gb"] > 0
    assert body["low_disk_halted"] is False

    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Disk Check Roll", "default_stock": "kodak_portra_160"},
    ).json()

    # Simulate < threshold free disk -> HTTP 507 on upload init
    test_settings.disk_min_free_gb = body["free_gb"] + 50.0
    storage_low = client.get("/api/v1/system/storage").json()
    assert storage_low["low_disk_halted"] is True

    init_resp = client.post(
        "/api/v1/uploads/init",
        json={
            "roll_id": roll["id"],
            "filename": "L1000001.DNG",
            "total_size": 1024,
            "sha256": hashlib.sha256(b"dummy").hexdigest(),
        },
    )
    assert init_resp.status_code == 507


def test_spa_static_serving_and_api_precedence(
    test_settings: Settings,
    mock_provider,
    tmp_path: Path,
) -> None:
    dist_dir = tmp_path / "frontend_dist"
    (dist_dir / "assets").mkdir(parents=True)
    (dist_dir / "canisters").mkdir(parents=True)
    (dist_dir / "index.html").write_text("<html><body>Film Lab SPA</body></html>", encoding="utf-8")
    (dist_dir / "manifest.webmanifest").write_text('{"short_name":"Film Lab"}', encoding="utf-8")
    (dist_dir / "assets" / "app-abc123.js").write_text("console.log('ok');", encoding="utf-8")
    (dist_dir / "canisters" / "portra.webp").write_bytes(b"RIFF\x00\x00\x00\x00WEBP")

    spa_settings = replace(test_settings, frontend_dist_dir=dist_dir)
    app = create_app(settings=spa_settings, provider=mock_provider, init_schema=True)
    with TestClient(app) as tc:
        root_resp = tc.get("/")
        assert root_resp.status_code == 200
        assert "Film Lab SPA" in root_resp.text
        assert root_resp.headers["cache-control"] == "no-cache"

        head_resp = tc.head("/")
        assert head_resp.status_code == 200
        assert head_resp.headers["cache-control"] == "no-cache"

        route_resp = tc.get("/rolls/123")
        assert route_resp.status_code == 200
        assert "Film Lab SPA" in route_resp.text

        asset_resp = tc.get("/assets/app-abc123.js")
        assert asset_resp.status_code == 200
        assert asset_resp.headers["cache-control"] == "public, max-age=31536000, immutable"

        manifest_resp = tc.get("/manifest.webmanifest")
        assert manifest_resp.status_code == 200
        assert manifest_resp.headers["cache-control"] == "no-cache"

        webp_resp = tc.head("/canisters/portra.webp")
        assert webp_resp.status_code == 200
        assert webp_resp.headers["content-type"] == "image/webp"

        api_missing = tc.get("/api/v1/nonexistent")
        assert api_missing.status_code == 404
        assert api_missing.json() == {"detail": "Not Found"}

        traversal_resp = tc.get("/..%2F..%2Fetc/passwd")
        assert traversal_resp.status_code in (200, 404)
        assert "root:" not in traversal_resp.text
