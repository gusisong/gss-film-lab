"""Chunked uploads, SHA-256 resume/dedupe, DNG validation, 36-frame auto-split, and GC."""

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


def test_chunked_upload_resume_dedupe_and_latent_generation(
    client: TestClient,
    test_settings: Settings,
) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Kyoto Day 1", "default_stock": "kodak_portra_160"},
    ).json()

    # Build a synthetic M10 DNG larger than 2 chunks (chunk_size=4096 in test_settings)
    dng = build_synthetic_m10_dng(min_bytes=9000)
    assert len(dng) > test_settings.upload_chunk_size_bytes
    digest = hashlib.sha256(dng).hexdigest()

    # Init upload, send only chunk 0, then re-init to verify resume
    init1 = client.post(
        "/api/v1/uploads/init",
        json={
            "roll_id": roll["id"],
            "filename": "L1001024.DNG",
            "total_size": len(dng),
            "sha256": digest,
        },
    ).json()
    assert init1["status"] == "created"
    sess_id = init1["session_id"]

    chunk0 = dng[: init1["chunk_size"]]
    r0 = client.put(
        f"/api/v1/uploads/{sess_id}/chunks/0",
        content=chunk0,
        headers={"Content-Type": "application/octet-stream"},
    )
    assert r0.status_code == 200

    resumed = client.post(
        "/api/v1/uploads/init",
        json={
            "roll_id": roll["id"],
            "filename": "L1001024.DNG",
            "total_size": len(dng),
            "sha256": digest,
        },
    ).json()
    assert resumed["status"] == "resumed"
    assert resumed["session_id"] == sess_id
    assert resumed["uploaded_chunks"] == [0]

    # Upload remaining chunks & complete
    for idx in range(1, resumed["total_chunks"]):
        part = dng[idx * resumed["chunk_size"] : (idx + 1) * resumed["chunk_size"]]
        r = client.put(
            f"/api/v1/uploads/{sess_id}/chunks/{idx}",
            content=part,
            headers={"Content-Type": "application/octet-stream"},
        )
        assert r.status_code == 200

    frame = client.post(f"/api/v1/uploads/{sess_id}/complete").json()
    assert frame["status"] == "latent_ready"
    assert frame["frame_number"] == "01A"
    assert frame["width"] == 5976
    assert frame["height"] == 3992
    assert frame["latent_url"] == f"/api/v1/frames/{frame['id']}/latent"

    # Latent JPEG is served and zero Modal cost was incurred
    latent_resp = client.get(frame["latent_url"])
    assert latent_resp.status_code == 200
    assert latent_resp.headers["content-type"] == "image/jpeg"
    with Image.open(io.BytesIO(latent_resp.content)) as lat_img:
        assert lat_img.width > 0 and lat_img.height > 0

    # Duplicate upload with identical SHA-256 skips re-upload
    dup = client.post(
        "/api/v1/uploads/init",
        json={
            "roll_id": roll["id"],
            "filename": "L1001024.DNG",
            "total_size": len(dng),
            "sha256": digest,
        },
    ).json()
    assert dup["status"] == "duplicate"
    assert dup["frame_id"] == frame["id"]


def test_upload_rejects_oversized_and_fake_jpg(client: TestClient) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Validation Roll", "default_stock": "fuji_velvia_50"},
    ).json()

    # > 60 MiB -> 413
    too_big = client.post(
        "/api/v1/uploads/init",
        json={
            "roll_id": roll["id"],
            "filename": "HUGE.DNG",
            "total_size": 65 * 1024 * 1024,
            "sha256": "a" * 64,
        },
    )
    assert too_big.status_code == 413

    # Fake JPG renamed as .DNG -> 422 on complete
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color=(200, 100, 50)).save(buf, format="JPEG")
    jpg_bytes = buf.getvalue()
    sha = hashlib.sha256(jpg_bytes).hexdigest()

    init = client.post(
        "/api/v1/uploads/init",
        json={
            "roll_id": roll["id"],
            "filename": "L1000999.DNG",
            "total_size": len(jpg_bytes),
            "sha256": sha,
        },
    ).json()
    client.put(
        f"/api/v1/uploads/{init['session_id']}/chunks/0",
        content=jpg_bytes,
        headers={"Content-Type": "application/octet-stream"},
    )
    comp = client.post(f"/api/v1/uploads/{init['session_id']}/complete")
    assert comp.status_code == 422

    # Wrong resolution DNG -> 422
    wrong_dim_dng = build_synthetic_m10_dng(width=1200, height=800)
    init2 = client.post(
        "/api/v1/uploads/init",
        json={
            "roll_id": roll["id"],
            "filename": "SMALL.DNG",
            "total_size": len(wrong_dim_dng),
            "sha256": hashlib.sha256(wrong_dim_dng).hexdigest(),
        },
    ).json()
    for idx in range(init2["total_chunks"]):
        part = wrong_dim_dng[idx * init2["chunk_size"] : (idx + 1) * init2["chunk_size"]]
        client.put(f"/api/v1/uploads/{init2['session_id']}/chunks/{idx}", content=part)
    assert client.post(f"/api/v1/uploads/{init2['session_id']}/complete").status_code == 422


def test_roll_36_frame_cap_and_auto_split(client: TestClient) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "Nara Trip", "default_stock": "kodak_vision3_250d"},
    ).json()

    # Upload 37 unique DNGs: 36 go to roll #1 (01A..36A), 37th auto-splits to "Nara Trip #2" (01A)
    roll2_id: str | None = None
    for i in range(1, 38):
        dng = build_synthetic_m10_dng(captured_at=f"2026:12:01 10:{i // 60:02d}:{i % 60:02d}")
        res = upload_dng_via_api(client, roll["id"], f"L100{i:04d}.DNG", dng)
        if i <= 36:
            assert res["roll_id"] == roll["id"]
            assert res["frame_number"] == f"{i:02d}A"
        else:
            assert res["roll_id"] != roll["id"]
            assert res["frame_number"] == "01A"
            roll2_id = res["roll_id"]

    assert roll2_id is not None
    r1 = client.get(f"/api/v1/rolls/{roll['id']}").json()
    r2 = client.get(f"/api/v1/rolls/{roll2_id}").json()
    assert r1["total_frames"] == 36
    assert r1["is_full"] is True
    assert r2["title"] == "Nara Trip #2"
    assert r2["default_stock"] == "kodak_vision3_250d"
    assert r2["total_frames"] == 1


def test_orphan_upload_gc_24h(client: TestClient, test_settings: Settings) -> None:
    roll = client.post(
        "/api/v1/rolls",
        json={"title": "GC Roll", "default_stock": "ilford_hp5_plus"},
    ).json()
    dng = build_synthetic_m10_dng()
    init = client.post(
        "/api/v1/uploads/init",
        json={
            "roll_id": roll["id"],
            "filename": "STALE.DNG",
            "total_size": len(dng),
            "sha256": hashlib.sha256(dng).hexdigest(),
        },
    ).json()
    sess_id = init["session_id"]
    chunk_dir = test_settings.tmp_uploads_dir / sess_id
    assert chunk_dir.exists()

    # Age session updated_at > 25h in DB + mtime on disk
    with client.app.state.session_factory() as db:  # type: ignore[attr-defined]
        sess = db.get(UploadSession, sess_id)
        assert sess is not None
        sess.updated_at = datetime.now(UTC) - timedelta(hours=25)
        db.commit()
        old_ts = time.time() - 25 * 3600
        os.utime(chunk_dir, (old_ts, old_ts))
        cleaned = cleanup_orphan_uploads(db, test_settings)

    assert cleaned >= 1
    assert not chunk_dir.exists()
