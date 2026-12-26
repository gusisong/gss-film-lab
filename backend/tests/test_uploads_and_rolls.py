"""Retired upload/ZIP/contact-sheet endpoints return 404, vault import validation, 36-frame cap, and GC."""

from __future__ import annotations

import hashlib
import io
import os
import time
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings
from app.models import UploadSession
from app.services.storage import cleanup_orphan_uploads
from tests.conftest import build_synthetic_m10_dng, upload_dng_via_api


def test_retired_upload_zip_and_contact_sheet_endpoints_removed(client: TestClient) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Retired Surface Check", "default_stock": "kodak_portra_160"},
    ).json()

    assert (
        client.post(
            "/api/v1/uploads/init",
            json={"roll_id": roll["id"], "filename": "L1000001.DNG", "total_size": 1024},
        ).status_code
        in (404, 405)
    )
    assert client.get(f"/api/v1/rolls/{roll['id']}/raw.zip").status_code == 404
    assert client.get(f"/api/v1/rolls/{roll['id']}/contact-sheet").status_code == 404
    assert client.post(f"/api/v1/rolls/{roll['id']}/contact-sheet/immich").status_code == 404


def test_vault_import_dedupe_and_portrait_latent(
    client: TestClient,
    test_settings: Settings,
) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Kyoto Day 1", "default_stock": "kodak_portra_160"},
    ).json()

    # Portrait Leica M10 DNG (orientation=6, embedded landscape preview -> must transpose physically!)
    dng = build_synthetic_m10_dng(min_bytes=9000, orientation=6, preview_size=(160, 106))
    frame = upload_dng_via_api(client, roll["id"], "L1001024.DNG", dng)
    assert frame["status"] == "latent_ready"
    assert frame["frame_number"] == "01A"
    assert frame["width"] == 3992
    assert frame["height"] == 5976
    assert frame["latent_url"] == f"/api/v1/frames/{frame['id']}/latent?v=1"
    assert frame["latent_thumb_url"] == f"/api/v1/frames/{frame['id']}/latent?size=thumb&v=1"

    # Latent JPEG is physically transposed to portrait (534x800) with Orientation=1 and immutable headers
    latent_resp = client.get(frame["latent_url"])
    assert latent_resp.status_code == 200
    assert "immutable" in latent_resp.headers["cache-control"]
    with Image.open(io.BytesIO(latent_resp.content)) as lat_img:
        assert lat_img.height > lat_img.width
        assert lat_img.size == (534, 800)
        assert lat_img.getexif().get(0x0112, 1) == 1

    # 320px lightweight thumb
    thumb_resp = client.get(frame["latent_thumb_url"])
    assert thumb_resp.status_code == 200
    with Image.open(io.BytesIO(thumb_resp.content)) as t_img:
        assert max(t_img.size) <= 320
        assert t_img.height > t_img.width

    # Renamed identical file in raw library is caught by SHA-256 dedupe inside the same roll
    dup_renamed = upload_dng_via_api(client, roll["id"], "L1001024_COPY.DNG", dng)
    assert dup_renamed["id"] == frame["id"]
    assert dup_renamed["frame_number"] == "01A"
    assert client.get(f"/api/v1/rolls/{roll['id']}").json()["total_frames"] == 1


def test_vault_import_rejects_fake_jpg_and_wrong_resolution(
    client: TestClient,
    test_settings: Settings,
) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Validation Roll", "default_stock": "fuji_velvia_50"},
    ).json()

    lib_dir = test_settings.effective_raw_library_dir / "Image" / "2026" / "2026-12-01"
    lib_dir.mkdir(parents=True, exist_ok=True)

    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color=(200, 100, 50)).save(buf, format="JPEG")
    (lib_dir / "L1000999.DNG").write_bytes(buf.getvalue())

    wrong_dim_dng = build_synthetic_m10_dng(width=1200, height=800)
    (lib_dir / "SMALL.DNG").write_bytes(wrong_dim_dng)

    resp = client.post(
        "/api/v1/vault/import",
        json={
            "roll_id": roll["id"],
            "root_id": "raw_library",
            "paths": [
                "Image/2026/2026-12-01/L1000999.DNG",
                "Image/2026/2026-12-01/SMALL.DNG",
            ],
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["imported"] == 0
    assert body["rejected"] == 2


def test_roll_36_frame_cap_frame_number_freeze_and_auto_split(client: TestClient) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Nara Trip", "default_stock": "kodak_vision3_250d"},
    ).json()

    # Import 35 frames, cull frame 2, verify frame numbers stay frozen and 37th overflows to #2
    first_35 = []
    for i in range(1, 36):
        dng = build_synthetic_m10_dng(captured_at=f"2026:12:01 10:{i // 60:02d}:{i % 60:02d}")
        res = upload_dng_via_api(client, roll["id"], f"L100{i:04d}.DNG", dng)
        assert res["roll_id"] == roll["id"]
        assert res["frame_number"] == f"{i:02d}A"
        first_35.append(res)

    # Red grease-pencil cull on 02A does NOT free a slot
    client.patch(f"/api/v1/frames/{first_35[1]['id']}/selection", json={"selected_for_print": False})

    f36 = upload_dng_via_api(
        client,
        roll["id"],
        "L1000036.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:01 10:00:36"),
    )
    assert f36["roll_id"] == roll["id"]
    assert f36["frame_number"] == "36A"

    f37 = upload_dng_via_api(
        client,
        roll["id"],
        "L1000037.DNG",
        build_synthetic_m10_dng(captured_at="2026:12:01 10:00:37"),
    )
    assert f37["roll_id"] != roll["id"]
    assert f37["frame_number"] == "01A"
    roll2_id = f37["roll_id"]

    r1 = client.get(f"/api/v1/rolls/{roll['id']}").json()
    r2 = client.get(f"/api/v1/rolls/{roll2_id}").json()
    assert r1["total_frames"] == 36
    assert r1["is_full"] is True
    assert r1["frames"][1]["frame_number"] == "02A"
    assert r1["frames"][1]["selected_for_print"] is False
    assert r2["title"] == "Nara Trip #2"
    assert r2["default_stock"] == "kodak_vision3_250d"
    assert r2["total_frames"] == 1


def test_orphan_upload_gc_24h(client: TestClient, test_settings: Settings) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "GC Roll", "default_stock": "ilford_hp5_plus"},
    ).json()
    dng = build_synthetic_m10_dng()
    sess_id = "stale-session-001"
    chunk_dir = test_settings.tmp_uploads_dir / sess_id
    chunk_dir.mkdir(parents=True, exist_ok=True)
    (chunk_dir / "0.part").write_bytes(dng)

    with client.app.state.session_factory() as db:  # type: ignore[attr-defined]
        sess = UploadSession(
            id=sess_id,
            roll_id=roll["id"],
            target_roll_id=roll["id"],
            filename="STALE.DNG",
            total_size=len(dng),
            chunk_size=4096,
            total_chunks=1,
            sha256=hashlib.sha256(dng).hexdigest(),
            status="uploading",
            updated_at=datetime.now(UTC) - timedelta(hours=25),
        )
        db.add(sess)
        db.commit()
        old_ts = time.time() - 25 * 3600
        os.utime(chunk_dir, (old_ts, old_ts))
        cleaned = cleanup_orphan_uploads(db, test_settings)

    assert cleaned >= 1
    assert not chunk_dir.exists()
