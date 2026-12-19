"""Tests for Server Vault: path sandboxing, fast seek RAW preview, upload, and zero-traffic import."""

from __future__ import annotations

import io
import os
import struct
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings
from tests.conftest import build_synthetic_m10_dng


def _build_synthetic_jpeg(size: tuple[int, int] = (240, 160), color: tuple[int, int, int] = (180, 95, 60)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color=color).save(buf, format="JPEG", quality=80)
    return buf.getvalue()


def _build_synthetic_sony_arw() -> bytes:
    """Minimal TIFF-based ARW (no DNGVersion) with embedded JPEG preview."""
    preview = _build_synthetic_jpeg((200, 133), (60, 120, 180))
    make_b = b"SONY\x00"
    model_b = b"ILCE-7M4\x00"
    ifd0_off = 8
    cursor = 128
    make_off = cursor
    cursor += len(make_b)
    model_off = cursor
    cursor += len(model_b)
    prev_off = cursor

    def entry(tag: int, typ: int, count: int, val: int) -> bytes:
        return struct.pack("<HHII", tag, typ, count, val)

    entries = sorted(
        [
            entry(0x0100, 4, 1, 7008),
            entry(0x0101, 4, 1, 4672),
            entry(0x010F, 2, len(make_b), make_off),
            entry(0x0110, 2, len(model_b), model_off),
            entry(0x0201, 4, 1, prev_off),
            entry(0x0202, 4, 1, len(preview)),
        ],
        key=lambda b: struct.unpack("<H", b[:2])[0],
    )
    ifd0 = struct.pack("<H", len(entries)) + b"".join(entries) + struct.pack("<I", 0)
    ifd0 = ifd0.ljust(make_off - ifd0_off, b"\x00")
    return b"II\x2a\x00" + struct.pack("<I", ifd0_off) + ifd0 + make_b + model_b + preview


def _build_synthetic_fuji_raf() -> bytes:
    """Minimal Fujifilm RAF header with embedded JPEG at bytes 84..92."""
    preview = _build_synthetic_jpeg((200, 133), (40, 160, 110))
    jpeg_off = 160
    header = bytearray(160)
    header[0:16] = b"FUJIFILMCCD-RAW "
    struct.pack_into(">II", header, 84, jpeg_off, len(preview))
    return bytes(header) + preview


def _create_roll(client: TestClient, title: str = "Vault Roll") -> dict:
    resp = client.post("/api/v1/rolls", json={"title": title})
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_vault_roots_and_browse_security(client: TestClient, test_settings: Settings, tmp_path: Path) -> None:
    archive_dir = tmp_path / "raw_archive"
    archive_dir.mkdir()
    test_settings.raw_archive_dir = archive_dir

    roots = client.get("/api/v1/vault/roots")
    assert roots.status_code == 200
    data = roots.json()
    assert {r["id"] for r in data} == {"vault", "raw_files"}
    assert next(r for r in data if r["id"] == "vault")["writable"] is True
    assert next(r for r in data if r["id"] == "raw_files")["writable"] is False

    # Traversal and absolute paths must be blocked
    for bad in ("../outside", "foo/../../bar", "/etc/passwd"):
        resp = client.get("/api/v1/vault/browse", params={"root": "vault", "path": bad})
        assert resp.status_code in (400, 403), (bad, resp.status_code, resp.text)

    # Symlink escape outside root must be blocked
    outside_file = tmp_path / "secret.DNG"
    outside_file.write_bytes(build_synthetic_m10_dng())
    esc_link = test_settings.vault_dir / "escape.DNG"
    esc_link.symlink_to(outside_file)
    thumb_resp = client.get(
        "/api/v1/vault/thumb", params={"root": "vault", "path": "escape.DNG", "size": 320}
    )
    assert thumb_resp.status_code == 403


def test_vault_browse_fast_previews_and_raw_types(client: TestClient, test_settings: Settings) -> None:
    trip_dir = test_settings.vault_dir / "2026-kyoto"
    trip_dir.mkdir(parents=True)
    (trip_dir / "L1000001.DNG").write_bytes(build_synthetic_m10_dng(preview_size=(240, 160)))
    (trip_dir / "Q2_0001.DNG").write_bytes(
        build_synthetic_m10_dng(model="LEICA Q2", width=8368, height=5584, preview_size=(240, 160))
    )
    (trip_dir / "DSC0001.ARW").write_bytes(_build_synthetic_sony_arw())
    (trip_dir / "DSCF0001.RAF").write_bytes(_build_synthetic_fuji_raf())
    # Ignored AppleDouble and non-RAW files
    (trip_dir / "._L1000001.DNG").write_bytes(b"junk")
    (trip_dir / "notes.txt").write_text("hello", encoding="utf-8")

    resp = client.get("/api/v1/vault/browse", params={"root": "vault", "path": "2026-kyoto"})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["total_importable"] == 1
    assert body["total_unsupported"] == 3

    by_name = {f["name"]: f for f in body["files"]}
    assert set(by_name.keys()) == {"L1000001.DNG", "Q2_0001.DNG", "DSC0001.ARW", "DSCF0001.RAF"}
    assert by_name["L1000001.DNG"]["importable"] is True
    assert by_name["L1000001.DNG"]["unsupported_reason"] is None
    assert by_name["Q2_0001.DNG"]["importable"] is False
    assert by_name["Q2_0001.DNG"]["unsupported_reason"] == "UNSUPPORTED_CAMERA"
    assert by_name["DSC0001.ARW"]["importable"] is False
    assert by_name["DSC0001.ARW"]["unsupported_reason"] == "UNSUPPORTED_FORMAT"
    assert by_name["DSCF0001.RAF"]["importable"] is False
    assert by_name["DSCF0001.RAF"]["unsupported_reason"] == "UNSUPPORTED_FORMAT"

    # Verify both 320px and 1200px previews work & cache on disk with immutable header
    for name in ("L1000001.DNG", "Q2_0001.DNG", "DSC0001.ARW", "DSCF0001.RAF"):
        f = by_name[name]
        assert f["has_preview"] is True
        r320 = client.get(f["thumb_url"])
        assert r320.status_code == 200
        assert r320.headers["content-type"] == "image/jpeg"
        assert "immutable" in r320.headers["cache-control"]
        with Image.open(io.BytesIO(r320.content)) as im:
            assert max(im.size) <= 320

    r1200 = client.get(by_name["L1000001.DNG"]["preview_url"])
    assert r1200.status_code == 200
    assert any(test_settings.vault_cache_dir.glob("*_1200.jpg"))


def test_vault_mkdir_delete_and_readonly_protection(
    client: TestClient, test_settings: Settings, tmp_path: Path
) -> None:
    archive_dir = tmp_path / "raw_archive"
    archive_dir.mkdir()
    test_settings.raw_archive_dir = archive_dir

    # Read-only root blocks mkdir/delete/upload
    assert (
        client.post(
            "/api/v1/vault/mkdir", json={"root_id": "raw_files", "parent_path": "", "name": "x"}
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/vault/delete", json={"root_id": "raw_files", "paths": ["x"]}
        ).status_code
        == 403
    )

    mk = client.post(
        "/api/v1/vault/mkdir", json={"root_id": "vault", "parent_path": "", "name": "Trip Day 1"}
    )
    assert mk.status_code == 200, mk.text
    rel = mk.json()["relpath"]
    sample = test_settings.vault_dir / rel / "a.DNG"
    sample.write_bytes(build_synthetic_m10_dng())

    # Cannot delete non-empty directory
    del_nonempty = client.post(
        "/api/v1/vault/delete", json={"root_id": "vault", "paths": [rel]}
    )
    assert del_nonempty.status_code == 200
    assert del_nonempty.json()["deleted"] == []
    assert len(del_nonempty.json()["errors"]) == 1

    # Delete file then empty dir succeeds
    del_file = client.post(
        "/api/v1/vault/delete", json={"root_id": "vault", "paths": [f"{rel}/a.DNG"]}
    )
    assert del_file.json()["deleted"] == [f"{rel}/a.DNG"]

    del_empty = client.post(
        "/api/v1/vault/delete", json={"root_id": "vault", "paths": [rel]}
    )
    assert del_empty.json()["deleted"] == [rel]


def test_vault_chunked_upload_resume_and_exists(client: TestClient, test_settings: Settings) -> None:
    dng = build_synthetic_m10_dng(min_bytes=12000)
    test_settings.upload_chunk_size_bytes = 5000

    init = client.post(
        "/api/v1/vault/uploads/init",
        json={"root_id": "vault", "target_dir": "", "filename": "L1009999.DNG", "total_size": len(dng)},
    )
    assert init.status_code == 200, init.text
    sid = init.json()["session_id"]
    assert init.json()["status"] == "created"
    assert init.json()["total_chunks"] == 3

    # Upload chunk 0, then verify resume returns [0]
    c0 = client.put(
        f"/api/v1/vault/uploads/{sid}/chunks/0",
        content=dng[:5000],
        headers={"Content-Type": "application/octet-stream"},
    )
    assert c0.status_code == 200

    resumed = client.post(
        "/api/v1/vault/uploads/init",
        json={"root_id": "vault", "target_dir": "", "filename": "L1009999.DNG", "total_size": len(dng)},
    )
    assert resumed.json()["status"] == "resumed"
    assert resumed.json()["session_id"] == sid
    assert resumed.json()["uploaded_chunks"] == [0]

    for idx in (1, 2):
        start = idx * 5000
        end = min(len(dng), start + 5000)
        resp = client.put(
            f"/api/v1/vault/uploads/{sid}/chunks/{idx}",
            content=dng[start:end],
            headers={"Content-Type": "application/octet-stream"},
        )
        assert resp.status_code == 200

    done = client.post(f"/api/v1/vault/uploads/{sid}/complete")
    assert done.status_code == 200, done.text
    assert (test_settings.vault_dir / "L1009999.DNG").read_bytes() == dng

    # Re-init with same name & size returns "exists"
    dup = client.post(
        "/api/v1/vault/uploads/init",
        json={"root_id": "vault", "target_dir": "", "filename": "L1009999.DNG", "total_size": len(dng)},
    )
    assert dup.json()["status"] == "exists"


def test_vault_import_hardlink_fallback_dedup_and_autosplit(
    client: TestClient, test_settings: Settings, monkeypatch
) -> None:
    roll = _create_roll(client, "Kyoto Vault")
    folder = test_settings.vault_dir / "day1"
    folder.mkdir(parents=True)

    src1 = folder / "L1000010.DNG"
    src1.write_bytes(build_synthetic_m10_dng(captured_at="2026:12:19 10:00:01"))
    src2 = folder / "L1000011.DNG"
    src2.write_bytes(build_synthetic_m10_dng(captured_at="2026:12:19 10:00:02"))
    src_arw = folder / "DSC0001.ARW"
    src_arw.write_bytes(_build_synthetic_sony_arw())

    imp = client.post(
        "/api/v1/vault/import",
        json={
            "roll_id": roll["id"],
            "root_id": "vault",
            "paths": ["day1/L1000011.DNG", "day1/DSC0001.ARW", "day1/L1000010.DNG"],
        },
    )
    assert imp.status_code == 200, imp.text
    res = imp.json()
    assert res["imported"] == 2
    assert res["rejected"] == 1
    assert res["hardlinked_count"] == 2
    assert res["overflow_created"] is False

    # Same-filesystem hardlink inode verification
    detail = client.get(f"/api/v1/rolls/{roll['id']}").json()
    assert len(detail["frames"]) == 2
    # Natural sort: L1000010 is 01A, L1000011 is 02A
    assert detail["frames"][0]["original_filename"] == "L1000010.DNG"
    assert detail["frames"][1]["original_filename"] == "L1000011.DNG"
    dest1 = test_settings.rolls_dir / detail["slug"] / "raw" / "L1000010.DNG"
    assert dest1.stat().st_ino == src1.stat().st_ino

    # Browse marks imported_in_roll = True
    b = client.get(
        "/api/v1/vault/browse", params={"root": "vault", "path": "day1", "roll_id": roll["id"]}
    ).json()
    by_name = {f["name"]: f for f in b["files"]}
    assert by_name["L1000010.DNG"]["imported_in_roll"] is True

    # Re-importing same file skips as duplicate
    dup_imp = client.post(
        "/api/v1/vault/import",
        json={"roll_id": roll["id"], "root_id": "vault", "paths": ["day1/L1000010.DNG"]},
    )
    assert dup_imp.json()["skipped_duplicates"] == 1
    assert dup_imp.json()["imported"] == 0

    # Simulate EXDEV cross-device fallback copy
    src3 = folder / "L1000012.DNG"
    src3.write_bytes(build_synthetic_m10_dng(captured_at="2026:12:19 10:00:03"))
    real_link = os.link

    def _fail_exdev(src, dst):
        raise OSError(18, "Invalid cross-device link")

    monkeypatch.setattr(os, "link", _fail_exdev)
    copy_imp = client.post(
        "/api/v1/vault/import",
        json={"roll_id": roll["id"], "root_id": "vault", "paths": ["day1/L1000012.DNG"]},
    )
    assert copy_imp.json()["imported"] == 1
    assert copy_imp.json()["hardlinked_count"] == 0
    dest3 = test_settings.rolls_dir / detail["slug"] / "raw" / "L1000012.DNG"
    assert dest3.read_bytes() == src3.read_bytes()
    assert dest3.stat().st_ino != src3.stat().st_ino
    monkeypatch.setattr(os, "link", real_link)

    # Auto-split into `#2` after 36 frames
    roll_split = _create_roll(client, "Split Test")
    split_paths = []
    for i in range(1, 38):
        p = folder / f"S{i:03d}.DNG"
        p.write_bytes(build_synthetic_m10_dng(captured_at=f"2026:12:19 11:00:{i:02d}"))
        split_paths.append(f"day1/S{i:03d}.DNG")

    split_imp = client.post(
        "/api/v1/vault/import",
        json={"roll_id": roll_split["id"], "root_id": "vault", "paths": split_paths},
    )
    assert split_imp.status_code == 200, split_imp.text
    sres = split_imp.json()
    assert sres["imported"] == 37
    assert sres["overflow_created"] is True
    assert len(sres["target_roll_ids"]) == 2
