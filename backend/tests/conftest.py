"""Shared pytest fixtures and synthetic Leica M10 DNG builder."""

from __future__ import annotations

import hashlib
import io
import os
import struct
import subprocess
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from PIL import Image

from alembic import command
from app.auth import hash_pin
from app.config import Settings
from app.main import create_app
from app.services.render_provider import MockRenderProvider

BACKEND_DIR = Path(__file__).resolve().parents[1]


def build_synthetic_m10_dng(
    *,
    width: int = 5976,
    height: int = 3992,
    make: str = "Leica Camera AG",
    model: str = "LEICA M10",
    lens_model: str = "Summicron-M 1:2/35 ASPH.",
    captured_at: str = "2026:12:01 14:22:05",
    include_preview: bool = True,
    preview_size: tuple[int, int] = (160, 106),
    orientation: int = 1,
    min_bytes: int = 0,
) -> bytes:
    """Construct a minimal valid little-endian TIFF/DNG matching Leica M10 IFD tags."""
    preview_bytes = b""
    if include_preview:
        img = Image.new("RGB", preview_size, color=(110, 140, 175))
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=80)
        preview_bytes = buf.getvalue()

    make_bytes = make.encode("ascii") + b"\x00"
    model_bytes = model.encode("ascii") + b"\x00"
    lens_bytes = lens_model.encode("ascii") + b"\x00"
    dt_bytes = captured_at.encode("ascii") + b"\x00"

    # Layout:
    # [0..8): TIFF Header (II*\x00 + ifd0_offset=8)
    # IFD0: 9 entries -> 2 + 9*12 + 4 = 114 bytes -> ends at 122
    # ExifIFD at 122: 3 entries -> 2 + 3*12 + 4 = 42 bytes -> ends at 164
    ifd0_offset = 8
    exif_ifd_offset = 122
    cursor = 176

    make_off = cursor
    cursor += len(make_bytes)
    model_off = cursor
    cursor += len(model_bytes)
    lens_off = cursor
    cursor += len(lens_bytes)
    dt_off = cursor
    cursor += len(dt_bytes)
    preview_off = cursor
    cursor += len(preview_bytes)

    def entry(tag: int, typ: int, count: int, val_or_off: int | bytes) -> bytes:
        if isinstance(val_or_off, bytes):
            padded = val_or_off.ljust(4, b"\x00")[:4]
            return struct.pack("<HHI4s", tag, typ, count, padded)
        return struct.pack("<HHII", tag, typ, count, val_or_off)

    ifd0_entries = [
        entry(0x0100, 4, 1, width),
        entry(0x0101, 4, 1, height),
        entry(0x010F, 2, len(make_bytes), make_off),
        entry(0x0110, 2, len(model_bytes), model_off),
        entry(0x0112, 3, 1, orientation),
        entry(0x0201, 4, 1, preview_off if preview_bytes else 0),
        entry(0x0202, 4, 1, len(preview_bytes)),
        entry(0x8769, 4, 1, exif_ifd_offset),
        entry(0xC612, 1, 4, bytes([1, 4, 0, 0])),
    ]
    ifd0_entries.sort(key=lambda b: struct.unpack("<H", b[:2])[0])

    exif_entries = [
        entry(0x8827, 3, 1, 200),
        entry(0x9003, 2, len(dt_bytes), dt_off),
        entry(0xA434, 2, len(lens_bytes), lens_off),
    ]
    exif_entries.sort(key=lambda b: struct.unpack("<H", b[:2])[0])

    # Pad IFD0 to match exif_ifd_offset=122
    ifd0_blob = struct.pack("<H", len(ifd0_entries)) + b"".join(ifd0_entries) + struct.pack("<I", 0)
    ifd0_blob = ifd0_blob.ljust(exif_ifd_offset - ifd0_offset, b"\x00")

    exif_blob = struct.pack("<H", len(exif_entries)) + b"".join(exif_entries) + struct.pack("<I", 0)
    exif_blob = exif_blob.ljust(make_off - exif_ifd_offset, b"\x00")

    header = b"II\x2a\x00" + struct.pack("<I", ifd0_offset)
    blob = (
        header
        + ifd0_blob
        + exif_blob
        + make_bytes
        + model_bytes
        + lens_bytes
        + dt_bytes
        + preview_bytes
    )
    if min_bytes > len(blob):
        blob += b"\x00" * (min_bytes - len(blob))
    return blob


def upload_dng_via_api(
    client: TestClient,
    roll_id: str,
    filename: str,
    dng_bytes: bytes,
    *,
    chunk_size: int | None = None,
    send_sha256: bool = False,
) -> dict:
    """Ingest a synthetic DNG through the authoritative raw_library + /api/v1/vault/import pipeline."""
    del chunk_size, send_sha256
    settings: Settings = client.app.state.settings  # type: ignore[attr-defined]
    relpath = f"Image/2026/2026-12-01/{filename}"
    dest = settings.effective_raw_library_dir / relpath
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(dng_bytes)

    resp = client.post(
        "/api/v1/vault/import",
        json={"roll_id": roll_id, "root_id": "raw_library", "paths": [relpath]},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    item = data["items"][0]
    if item["status"] == "rejected":
        raise AssertionError(f"Vault import rejected {filename}: {item.get('reason')}")
    if item["status"] == "duplicate":
        target_id = item.get("target_roll_id") or roll_id
        roll_data = client.get(f"/api/v1/rolls/{target_id}").json()
        digest = hashlib.sha256(dng_bytes).hexdigest()
        existing = next(
            (
                f
                for f in roll_data["frames"]
                if f["original_filename"] == filename
                or f["frame_number"] == item.get("frame_number")
            ),
            None,
        )
        if existing is not None:
            return existing
        return {
            "status": "duplicate",
            "frame_id": item.get("frame_id"),
            "roll_id": target_id,
            "frame_number": item.get("frame_number"),
            "sha256": digest,
        }

    target_id = item["target_roll_id"]
    roll_data = client.get(f"/api/v1/rolls/{target_id}").json()
    frame = next(
        f for f in roll_data["frames"] if f["frame_number"] == item["frame_number"]
    )
    return frame


@pytest.fixture()
def test_settings(tmp_path: Path) -> Settings:
    data_root = tmp_path / "film-lab-data"
    pin_hash = hash_pin("2468")
    return Settings(
        app_env="test",
        app_port=8090,
        data_root=data_root,
        disk_min_free_gb=0.01,
        upload_chunk_size_bytes=4096,
        max_dng_bytes=60 * 1024 * 1024,
        upload_session_ttl_hours=24,
        lab_pin_hash=pin_hash,
        session_secret="test-session-secret-0123456789abcdef",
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
        film35_cli_path="",
        retry_backoff_seconds=(0.01, 0.02, 0.03),
    )


@pytest.fixture()
def mock_provider() -> MockRenderProvider:
    return MockRenderProvider(print_dimensions=(2400, 1600), simulated_compute_seconds=0.05)


@pytest.fixture()
def exif_calls() -> list[list[str]]:
    return []


@pytest.fixture()
def border_calls() -> list[list[str]]:
    return []


@pytest.fixture()
def client(
    test_settings: Settings,
    mock_provider: MockRenderProvider,
    exif_calls: list[list[str]],
    border_calls: list[list[str]],
) -> Iterator[TestClient]:
    test_settings.db_dir.mkdir(parents=True, exist_ok=True)
    alembic_cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", f"sqlite:///{test_settings.db_path}")
    prev_data_root = os.environ.get("DATA_ROOT")
    os.environ["DATA_ROOT"] = str(test_settings.data_root)
    try:
        command.upgrade(alembic_cfg, "head")
    finally:
        if prev_data_root is None:
            os.environ.pop("DATA_ROOT", None)
        else:
            os.environ["DATA_ROOT"] = prev_data_root

    def fake_exif_runner(cmd: list[str]) -> subprocess.CompletedProcess[str]:
        exif_calls.append(cmd)
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    def fake_border_runner(cmd: list[str]) -> subprocess.CompletedProcess[str]:
        border_calls.append(cmd)
        if "-o" in cmd:
            out_path = Path(cmd[cmd.index("-o") + 1])
            out_path.parent.mkdir(parents=True, exist_ok=True)
            img = Image.new("RGB", (2480, 1680), color=(30, 26, 22))
            img.save(out_path, format="JPEG", quality=92)
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    app = create_app(
        settings=test_settings,
        provider=mock_provider,
        exif_runner=fake_exif_runner,
        border_runner=fake_border_runner,
        init_schema=False,
    )
    with TestClient(app) as tc:
        login_resp = tc.post("/api/v1/auth/login", json={"pin": "2468"})
        assert login_resp.status_code == 200
        yield tc
