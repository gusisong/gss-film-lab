"""Tests for unified RawFiles library: _Inbox auto-archive, SHA-256 1:1 dedup, timeline API, and read-only enforcement."""

from __future__ import annotations

import hashlib
import io
import os
import struct
import time
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import inspect

from app.config import Settings
from app.db import create_sqlite_engine
from app.services.dng_validator import inspect_raw_file_fast
from app.services.raw_library import sweep_inbox, sync_raw_library_index
from tests.conftest import build_synthetic_m10_dng


def _build_synthetic_jpeg(
    size: tuple[int, int] = (240, 160), color: tuple[int, int, int] = (180, 95, 60)
) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color=color).save(buf, format="JPEG", quality=80)
    return buf.getvalue()


def _build_synthetic_sony_arw(captured_at: str = "2024:03:07 15:20:10") -> bytes:
    """Minimal TIFF-based ARW (no DNGVersion) with embedded JPEG preview."""
    preview = _build_synthetic_jpeg((200, 133), (60, 120, 180))
    make_b = b"SONY\x00"
    model_b = b"ILCE-7RM3A\x00"
    dt_b = captured_at.encode("ascii") + b"\x00"
    ifd0_off = 8
    exif_off = 104
    cursor = 140
    make_off = cursor
    cursor += len(make_b)
    model_off = cursor
    cursor += len(model_b)
    dt_off = cursor
    cursor += len(dt_b)
    prev_off = cursor

    def entry(tag: int, typ: int, count: int, val: int) -> bytes:
        return struct.pack("<HHII", tag, typ, count, val)

    ifd0_entries = sorted(
        [
            entry(0x0100, 4, 1, 7008),
            entry(0x0101, 4, 1, 4672),
            entry(0x010F, 2, len(make_b), make_off),
            entry(0x0110, 2, len(model_b), model_off),
            entry(0x0201, 4, 1, prev_off),
            entry(0x0202, 4, 1, len(preview)),
            entry(0x8769, 4, 1, exif_off),
        ],
        key=lambda b: struct.unpack("<H", b[:2])[0],
    )
    exif_entries = [entry(0x9003, 2, len(dt_b), dt_off)]
    ifd0 = struct.pack("<H", len(ifd0_entries)) + b"".join(ifd0_entries) + struct.pack("<I", 0)
    ifd0 = ifd0.ljust(exif_off - ifd0_off, b"\x00")
    exif = struct.pack("<H", len(exif_entries)) + b"".join(exif_entries) + struct.pack("<I", 0)
    exif = exif.ljust(make_off - exif_off, b"\x00")
    return b"II\x2a\x00" + struct.pack("<I", ifd0_off) + ifd0 + exif + make_b + model_b + dt_b + preview


def _build_exif_app1_segment(
    make: str = "FUJIFILM",
    model: str = "X100V",
    captured_at: str = "2021:11:02 20:43:23",
    orientation: int = 6,
) -> bytes:
    make_b = make.encode("ascii") + b"\x00"
    model_b = model.encode("ascii") + b"\x00"
    dt_b = captured_at.encode("ascii") + b"\x00"
    ifd0_off = 8
    exif_off = 80
    cursor = 112
    make_off = cursor
    cursor += len(make_b)
    model_off = cursor
    cursor += len(model_b)
    dt_off = cursor

    def entry(tag: int, typ: int, count: int, val: int) -> bytes:
        return struct.pack("<HHII", tag, typ, count, val)

    ifd0_entries = sorted(
        [
            entry(0x010F, 2, len(make_b), make_off),
            entry(0x0110, 2, len(model_b), model_off),
            entry(0x0112, 3, 1, orientation),
            entry(0x8769, 4, 1, exif_off),
        ],
        key=lambda b: struct.unpack("<H", b[:2])[0],
    )
    exif_entries = [entry(0x9003, 2, len(dt_b), dt_off)]
    ifd0 = struct.pack("<H", len(ifd0_entries)) + b"".join(ifd0_entries) + struct.pack("<I", 0)
    ifd0 = ifd0.ljust(exif_off - ifd0_off, b"\x00")
    exif = struct.pack("<H", len(exif_entries)) + b"".join(exif_entries) + struct.pack("<I", 0)
    exif = exif.ljust(make_off - exif_off, b"\x00")
    tiff = b"II\x2a\x00" + struct.pack("<I", ifd0_off) + ifd0 + exif + make_b + model_b + dt_b
    payload = b"Exif\x00\x00" + tiff
    return b"\xff\xe1" + struct.pack(">H", len(payload) + 2) + payload


def _build_synthetic_fuji_raf(
    *,
    with_app1_exif: bool = False,
    captured_at: str = "2021:11:02 20:43:23",
    orientation: int = 6,
) -> bytes:
    """Minimal Fujifilm RAF header with embedded JPEG at bytes 84..92."""
    preview = _build_synthetic_jpeg((200, 133), (40, 160, 110))
    if with_app1_exif:
        app1 = _build_exif_app1_segment(captured_at=captured_at, orientation=orientation)
        preview = preview[:2] + app1 + preview[2:]
    jpeg_off = 160
    header = bytearray(160)
    header[0:16] = b"FUJIFILMCCD-RAW "
    if with_app1_exif:
        header[28:33] = b"X100V"
    struct.pack_into(">II", header, 84, jpeg_off, len(preview))
    return bytes(header) + preview


def _set_old_mtime(path: Path, seconds_ago: int = 120) -> None:
    ts = time.time() - seconds_ago
    os.utime(path, (ts, ts))


def _create_roll(client: TestClient, title: str = "Library Roll") -> dict:
    resp = client.post("/api/v1/rolls", json={"title": title})
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_raw_library_migration_table_and_readonly_routes(
    client: TestClient, test_settings: Settings, tmp_path: Path
) -> None:
    engine = create_sqlite_engine(test_settings.db_path)
    try:
        tables = set(inspect(engine).get_table_names())
        assert "raw_library_assets" in tables
    finally:
        engine.dispose()

    roots = client.get("/api/v1/vault/roots")
    assert roots.status_code == 200
    assert len(roots.json()) == 1
    assert roots.json()[0]["id"] == "raw_library"
    assert roots.json()[0]["writable"] is False

    # Write/delete routes must NOT exist in the strictly read-only library API
    assert client.post("/api/v1/vault/mkdir", json={"name": "x"}).status_code in (404, 405)
    assert client.post("/api/v1/vault/delete", json={"paths": ["x"]}).status_code in (404, 405)
    assert client.post("/api/v1/vault/uploads/init", json={}).status_code in (404, 405)

    # Traversal and symlink escape blocked
    for bad in ("../outside", "foo/../../bar", "/etc/passwd"):
        resp = client.get("/api/v1/vault/browse", params={"root": "raw_library", "path": bad})
        assert resp.status_code in (400, 403)

    outside_file = tmp_path / "secret.DNG"
    outside_file.write_bytes(build_synthetic_m10_dng())
    esc_link = test_settings.effective_raw_library_dir / "escape.DNG"
    esc_link.symlink_to(outside_file)
    thumb_resp = client.get(
        "/api/v1/vault/thumb", params={"root": "raw_library", "path": "escape.DNG", "size": 320}
    )
    assert thumb_resp.status_code == 403


def test_inbox_auto_archive_dedup_collision_and_settling(
    client: TestClient, test_settings: Settings
) -> None:
    lib_root = test_settings.effective_raw_library_dir
    inbox = lib_root / "_Inbox"
    inbox.mkdir(parents=True, exist_ok=True)
    test_settings.raw_library_inbox_settle_seconds = 30

    dng_bytes = build_synthetic_m10_dng(captured_at="2026:07:26 10:40:00", preview_size=(240, 160))
    dng_other = build_synthetic_m10_dng(captured_at="2026:07:26 10:45:00", preview_size=(240, 160))
    arw_bytes = _build_synthetic_sony_arw("2024:03:07 15:20:10")
    raf_bytes = _build_synthetic_fuji_raf()

    f_m10 = inbox / "L1000072.DNG"
    f_m10.write_bytes(dng_bytes)
    _set_old_mtime(f_m10)

    # Same content renamed must be dropped as duplicate
    f_dup = inbox / "renamed_copy.DNG"
    f_dup.write_bytes(dng_bytes)
    _set_old_mtime(f_dup)

    f_arw = inbox / "DSC0001.ARW"
    f_arw.write_bytes(arw_bytes)
    _set_old_mtime(f_arw)

    f_raf = inbox / "DSCF0001.RAF"
    f_raf.write_bytes(raf_bytes)
    _set_old_mtime(f_raf)

    # Freshly written file must stay settling in _Inbox
    f_settling = inbox / "L1000099.DNG"
    f_settling.write_bytes(build_synthetic_m10_dng(captured_at="2026:07:26 12:00:00"))

    with client.app.state.session_factory() as db:
        summary = sweep_inbox(db, test_settings)
    assert summary.archived == 3
    assert summary.duplicates_dropped == 1
    assert summary.pending_settling == 1

    assert (lib_root / "Image" / "2026" / "2026-07-26" / "L1000072.DNG").is_file()
    assert not (lib_root / "Image" / "2026" / "2026-07-26" / "renamed_copy.DNG").exists()
    assert (lib_root / "Image" / "2024" / "2024-03-07" / "DSC0001.ARW").is_file()
    assert f_settling.is_file()

    # Different content with same filename must be disambiguated via _<sha8> without overwriting
    f_collide = inbox / "L1000072.DNG"
    f_collide.write_bytes(dng_other)
    _set_old_mtime(f_collide)
    sha8 = hashlib.sha256(dng_other).hexdigest()[:8]

    with client.app.state.session_factory() as db:
        res2 = sweep_inbox(db, test_settings)
    assert res2.archived == 1
    assert (lib_root / "Image" / "2026" / "2026-07-26" / f"L1000072_{sha8}.DNG").is_file()
    assert (lib_root / "Image" / "2026" / "2026-07-26" / "L1000072.DNG").read_bytes() == dng_bytes

    # Thumbnails work via seek extraction on archived DNG, ARW, and RAF
    tl = client.get("/api/v1/vault/timeline", params={"sync": "true"}).json()
    assert tl["inbox_pending_count"] == 1
    # Verify normalized multi-camera options (importable camera sorted first)
    cam_labels = [(c["label"], c["importable"]) for c in tl["cameras"]]
    assert cam_labels[0] == ("LEICA M10", True)
    assert ("SONY A7R3A", False) in cam_labels
    assert ("FUJIFILM", False) in cam_labels

    # Filter timeline by camera
    tl_sony = client.get(
        "/api/v1/vault/timeline", params={"sync": "false", "camera": "SONY ILCE-7RM3A"}
    ).json()
    assert tl_sony["total_files"] == 1
    assert tl_sony["days"][0]["files"][0]["name"] == "DSC0001.ARW"

    # Filter browse by camera
    b_sony = client.get(
        "/api/v1/vault/browse",
        params={"root": "raw_library", "path": "Image/2024/2024-03-07", "camera": "SONY ILCE-7RM3A"},
    ).json()
    assert len(b_sony["files"]) == 1
    assert b_sony["cameras"][0]["label"] == "SONY A7R3A"

    all_files = [f for d in tl["days"] for f in d["files"]]
    for f in all_files:
        assert f["has_preview"] is True
        r320 = client.get(f["thumb_url"])
        assert r320.status_code == 200
        assert "immutable" in r320.headers["cache-control"]


def test_phone_upload_auto_archives_and_sha256_matches_timeline(
    client: TestClient, test_settings: Settings
) -> None:
    lib_root = test_settings.effective_raw_library_dir
    roll1 = _create_roll(client, "Field Roll 1")
    roll2 = _create_roll(client, "Field Roll 2")

    dng_phone = build_synthetic_m10_dng(captured_at="2026:08:15 09:30:00", preview_size=(240, 160))
    dng_second = build_synthetic_m10_dng(captured_at="2026:08:14 18:00:00", preview_size=(240, 160))

    # First file arrives via SFTP _Inbox and is imported into roll1
    inbox = lib_root / "_Inbox"
    inbox.mkdir(parents=True, exist_ok=True)
    first_sftp = inbox / "PHONE_EXPORT_01.DNG"
    first_sftp.write_bytes(dng_phone)
    _set_old_mtime(first_sftp)
    with client.app.state.session_factory() as db:
        sweep_inbox(db, test_settings)

    archived_path = lib_root / "Image" / "2026" / "2026-08-15" / "PHONE_EXPORT_01.DNG"
    assert archived_path.is_file()
    assert archived_path.read_bytes() == dng_phone

    imp1 = client.post(
        "/api/v1/vault/import",
        json={
            "roll_id": roll1["id"],
            "root_id": "raw_library",
            "paths": ["Image/2026/2026-08-15/PHONE_EXPORT_01.DNG"],
        },
    )
    assert imp1.status_code == 200
    assert imp1.json()["imported"] == 1

    # Later SFTP drops the exact same binary under original camera filename -> deduped cleanly
    dup_sftp = inbox / "L1009001.DNG"
    dup_sftp.write_bytes(dng_phone)
    _set_old_mtime(dup_sftp)
    new_sftp = inbox / "L1009002.DNG"
    new_sftp.write_bytes(dng_second)
    _set_old_mtime(new_sftp)

    # Timeline for roll1: 2026-08-15 first (descending), PHONE_EXPORT_01 is IN ROLL
    tl1 = client.get(
        "/api/v1/vault/timeline", params={"roll_id": roll1["id"], "filter": "all", "sync": "true"}
    ).json()
    assert tl1["archived_on_sync"] == 1
    assert tl1["duplicates_dropped_on_sync"] == 1
    assert [d["date_key"] for d in tl1["days"]] == ["2026-08-15", "2026-08-14"]
    assert tl1["days"][0]["files"][0]["imported_in_roll"] is True

    # Timeline for roll2 with filter=all shows LOADED; filter=new hides it
    tl2_all = client.get(
        "/api/v1/vault/timeline", params={"roll_id": roll2["id"], "filter": "all", "sync": "false"}
    ).json()
    assert tl2_all["days"][0]["files"][0]["imported_in_other_roll"] is True
    assert tl2_all["days"][0]["files"][0]["imported_in_roll"] is False

    tl2_new = client.get(
        "/api/v1/vault/timeline", params={"roll_id": roll2["id"], "filter": "new", "sync": "false"}
    ).json()
    assert [d["date_key"] for d in tl2_new["days"]] == ["2026-08-14"]

    # Policy A3: user may intentionally import LOADED photo into a different roll
    imp = client.post(
        "/api/v1/vault/import",
        json={
            "roll_id": roll2["id"],
            "root_id": "raw_library",
            "paths": ["Image/2026/2026-08-15/PHONE_EXPORT_01.DNG"],
        },
    )
    assert imp.status_code == 200
    assert imp.json()["imported"] == 1

    # Re-importing into roll2 is strictly blocked as duplicate
    imp_dup = client.post(
        "/api/v1/vault/import",
        json={
            "roll_id": roll2["id"],
            "root_id": "raw_library",
            "paths": ["Image/2026/2026-08-15/PHONE_EXPORT_01.DNG"],
        },
    )
    assert imp_dup.json()["skipped_duplicates"] == 1
    assert imp_dup.json()["imported"] == 0


def test_sync_prunes_deleted_files_and_supports_browse(
    client: TestClient, test_settings: Settings
) -> None:
    lib_root = test_settings.effective_raw_library_dir
    day_dir = lib_root / "Image" / "2026" / "2026-09-01"
    day_dir.mkdir(parents=True, exist_ok=True)
    f = day_dir / "L1001111.DNG"
    f.write_bytes(build_synthetic_m10_dng(captured_at="2026:09:01 11:11:11"))

    with client.app.state.session_factory() as db:
        s1 = sync_raw_library_index(db, test_settings, sweep_first=False)
    assert s1.indexed_added_or_updated == 1

    b = client.get(
        "/api/v1/vault/browse",
        params={"root": "raw_library", "path": "Image/2026/2026-09-01"},
    )
    assert b.status_code == 200
    assert b.json()["writable"] is False
    assert [x["name"] for x in b.json()["files"]] == ["L1001111.DNG"]

    f.unlink()
    with client.app.state.session_factory() as db:
        s2 = sync_raw_library_index(db, test_settings, sweep_first=False)
    assert s2.pruned == 1


def test_fujifilm_raf_app1_exif_extraction(
    client: TestClient, test_settings: Settings
) -> None:
    lib_root = test_settings.effective_raw_library_dir
    day_dir = lib_root / "Image" / "2021" / "2021-11-02"
    day_dir.mkdir(parents=True, exist_ok=True)
    raf_path = day_dir / "DSCF0005.RAF"
    raf_path.write_bytes(
        _build_synthetic_fuji_raf(
            with_app1_exif=True,
            captured_at="2021:11:02 20:43:23",
            orientation=6,
        )
    )

    info = inspect_raw_file_fast(raf_path)
    assert info.camera_model == "FUJIFILM X100V"
    assert info.captured_at == "2021:11:02 20:43:23"
    assert info.orientation == 6
    assert info.has_preview is True
    assert info.importable is False

    tl = client.get("/api/v1/vault/timeline", params={"sync": "true"}).json()
    assert tl["total_files"] == 1
    assert tl["cameras"][0]["label"] == "FUJIFILM X100V"
    entry = tl["days"][0]["files"][0]
    assert entry["camera_model"] == "FUJIFILM X100V"
    assert entry["camera_label"] == "FUJIFILM X100V"
    assert entry["capture_date"] == "2021-11-02"
    assert entry["captured_at"] == "2021:11:02 20:43:23"
