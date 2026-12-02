"""Authentication, session cookie, storage health, and 507 low-disk breaker tests."""

from __future__ import annotations

import hashlib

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
