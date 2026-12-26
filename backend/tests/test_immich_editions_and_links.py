"""Tests for on-demand coexisting Immich specialty editions (PAPER / 35MM) and deep links."""

from __future__ import annotations

import os

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.services.immich_client import ImmichLinkResolver
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api


def test_coexisting_immich_editions_lifecycle(
    client: TestClient,
    test_settings: Settings,
    border_calls: list[list[str]],
) -> None:
    test_settings.film35_cli_path = "/fake/film35"
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Editions Roll", "default_stock": "kodak_portra_400"},
    ).json()
    f1 = upload_dng_via_api(client, roll["id"], "L1005001.DNG", build_synthetic_m10_dng())

    client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_400"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # Before 24MP print, enabling editions returns 409 Conflict
    assert (
        client.put(
            f"/api/v1/frames/{f1['id']}/immich-editions",
            json={"edition": "paper", "enabled": True},
        ).status_code
        == 409
    )

    # 24MP enlarge creates ONLY master hardlink and skips automatic 35mm precomposite
    assert client.post(f"/api/v1/frames/{f1['id']}/print").status_code == 200
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    assert len(border_calls) == 0

    slug = client.get(f"/api/v1/rolls/{roll['id']}").json()["slug"]
    immich_dir = test_settings.immich_prints_dir / slug
    master_links = [p.name for p in immich_dir.iterdir() if p.is_file()]
    assert master_links == ["01A_L1005001_kodak_portra_400.jpg"]

    # Toggle PAPER ON -> coexists alongside master as POSIX hardlink
    r_paper_on = client.put(
        f"/api/v1/frames/{f1['id']}/immich-editions",
        json={"edition": "paper", "enabled": True},
    )
    assert r_paper_on.status_code == 200
    assert r_paper_on.json()["immich_paper_enabled"] is True
    assert r_paper_on.json()["immich_35mm_enabled"] is False

    # Toggle 35MM ON -> all three coexist alongside master
    r_35_on = client.put(
        f"/api/v1/frames/{f1['id']}/immich-editions",
        json={"edition": "35mm", "enabled": True},
    )
    assert r_35_on.status_code == 200
    assert r_35_on.json()["immich_35mm_enabled"] is True
    assert len(border_calls) == 1

    names = sorted(p.name for p in immich_dir.iterdir() if p.is_file())
    assert names == [
        "01A_L1005001_kodak_portra_400.jpg",
        "01A_L1005001_kodak_portra_400_35mm.jpg",
        "01A_L1005001_kodak_portra_400_paper.jpg",
    ]
    # Verify hardlink inode matches source print master
    master_src = test_settings.rolls_dir / slug / "prints" / "L1005001_kodak_portra_400.jpg"
    assert os.stat(master_src).st_ino == os.stat(immich_dir / names[0]).st_ino

    # Toggle PAPER OFF -> removes only _paper, keeps master and _35mm
    r_paper_off = client.put(
        f"/api/v1/frames/{f1['id']}/immich-editions",
        json={"edition": "paper", "enabled": False},
    )
    assert r_paper_off.status_code == 200
    assert r_paper_off.json()["immich_paper_enabled"] is False
    names_after = sorted(p.name for p in immich_dir.iterdir() if p.is_file())
    assert names_after == [
        "01A_L1005001_kodak_portra_400.jpg",
        "01A_L1005001_kodak_portra_400_35mm.jpg",
    ]

    # Re-proof marks dirty_print_count=1; re-print clears it and refreshes _35mm
    client.post(
        f"/api/v1/frames/{f1['id']}/preview",
        json={
            "stock": "kodak_portra_400",
            "exposure_rating": "box",
            "process_mode": "normal",
            "lens_filter": {"diffusion": "none", "color_temp": "none"},
            "exposure_ev": 0.3,
        },
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    assert client.get(f"/api/v1/rolls/{roll['id']}").json()["dirty_print_count"] == 1

    client.post(f"/api/v1/frames/{f1['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    assert client.get(f"/api/v1/rolls/{roll['id']}").json()["dirty_print_count"] == 0
    assert len(border_calls) == 2

    # RE-ROLL wipes all hardlinks and resets edition flags
    client.post(
        f"/api/v1/rolls/{roll['id']}/apply-stock",
        json={"stock": "kodak_ektar_100", "scope": "all"},
    )
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    rerolled_frame = client.get(f"/api/v1/rolls/{roll['id']}").json()["frames"][0]
    assert rerolled_frame["immich_paper_enabled"] is False
    assert rerolled_frame["immich_35mm_enabled"] is False
    assert not immich_dir.exists()


def test_immich_deep_link_resolution_and_graceful_fallback(
    client: TestClient,
    test_settings: Settings,
) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Deep Link Roll", "default_stock": "kodak_portra_400"},
    ).json()
    f1 = upload_dng_via_api(client, roll["id"], "L1006001.DNG", build_synthetic_m10_dng())
    client.post(f"/api/v1/rolls/{roll['id']}/develop", json={"stock": "kodak_portra_400"})
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]
    client.post(f"/api/v1/frames/{f1['id']}/print")
    client.app.state.render_queue.wait_idle_sync()  # type: ignore[attr-defined]

    # 1) Unconfigured
    unconf = client.get(f"/api/v1/frames/{f1['id']}/immich-link?edition=none").json()
    assert unconf["configured"] is False
    assert unconf["status"] == "unconfigured"
    assert unconf["album_url"] is None
    assert unconf["asset_url"] is None

    # 2) Tier 1 only (album ID, no API credentials)
    test_settings.immich_album_id = "album-uuid-123"
    tier1 = client.get(f"/api/v1/frames/{f1['id']}/immich-link?edition=none").json()
    assert tier1["configured"] is True
    assert tier1["status"] == "pending"
    assert tier1["album_url"] == "immich://album?id=album-uuid-123"
    assert tier1["asset_url"] is None

    # 3) Tier 2 indexed match via read-only MockTransport
    test_settings.immich_api_url = "http://immich.local:2283"
    test_settings.immich_api_key = "ro-key-test"
    seen_paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("x-api-key") == "ro-key-test"
        body = request.read().decode("utf-8")
        seen_paths.append(body)
        return httpx.Response(
            200,
            json={"assets": {"items": [{"id": "asset-uuid-999"}]}},
        )

    client.app.state.immich_resolver = ImmichLinkResolver(  # type: ignore[attr-defined]
        transport=httpx.MockTransport(handler)
    )
    tier2 = client.get(f"/api/v1/frames/{f1['id']}/immich-link?edition=none").json()
    assert tier2["status"] == "indexed"
    assert tier2["asset_url"] == "immich://asset?id=asset-uuid-999"
    assert tier2["album_url"] == "immich://album?id=album-uuid-123"
    assert len(seen_paths) == 1
    assert "01A_L1006001_kodak_portra_400.jpg" in seen_paths[0]

    # Second hit uses in-memory TTL cache (no extra HTTP request)
    tier2_cached = client.get(f"/api/v1/frames/{f1['id']}/immich-link?edition=none").json()
    assert tier2_cached["asset_url"] == "immich://asset?id=asset-uuid-999"
    assert len(seen_paths) == 1

    # 4) Timeout/error degrades cleanly to pending + album_url
    def failing_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timeout")

    client.app.state.immich_resolver = ImmichLinkResolver(  # type: ignore[attr-defined]
        transport=httpx.MockTransport(failing_handler)
    )
    fallback = client.get(f"/api/v1/frames/{f1['id']}/immich-link?edition=none").json()
    assert fallback["configured"] is True
    assert fallback["status"] == "pending"
    assert fallback["album_url"] == "immich://album?id=album-uuid-123"
    assert fallback["asset_url"] is None
