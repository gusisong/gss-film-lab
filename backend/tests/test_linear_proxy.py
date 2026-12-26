"""Tests for Path A 1200px 16-bit Linear Proxy (`FLP1`) codec, endpoints, cleanup, and migration."""

from __future__ import annotations

import contextlib
import struct
from pathlib import Path

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect

from alembic import command
from app.auth import hash_pin
from app.config import Settings
from app.main import create_app
from app.models import Frame, Roll
from app.services.linear_proxy import decode_flp1_gz, encode_flp1_gz


def _make_settings(tmp_path: Path) -> Settings:
    data_root = tmp_path / "data"
    raw_lib = tmp_path / "RawFiles"
    data_root.mkdir(parents=True, exist_ok=True)
    raw_lib.mkdir(parents=True, exist_ok=True)
    return Settings(
        app_env="test",
        app_port=8090,
        data_root=data_root,
        raw_library_dir=raw_lib,
        frontend_dist_dir=None,
        disk_min_free_gb=0.0,
        upload_chunk_size_bytes=4096,
        max_dng_bytes=60 * 1024 * 1024,
        upload_session_ttl_hours=24,
        lab_pin_hash=hash_pin("1234"),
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
        retry_backoff_seconds=(0.01, 0.02, 0.03),
    )


@contextlib.contextmanager
def _authed_client(tmp_path: Path):
    settings = _make_settings(tmp_path)
    app = create_app(settings=settings, init_schema=True)
    with TestClient(app) as client:
        login = client.post("/api/v1/auth/login", json={"pin": "1234"})
        assert login.status_code == 200
        yield client, app, settings


def _seed_roll_with_frame(app, settings: Settings, *, with_proxy: bool = True) -> tuple[str, str, Path]:
    raw_dir = settings.rolls_dir / "2026-12-27_proxy-roll" / "raw"
    proxy_dir = settings.rolls_dir / "2026-12-27_proxy-roll" / "proxy"
    raw_dir.mkdir(parents=True, exist_ok=True)
    proxy_dir.mkdir(parents=True, exist_ok=True)

    raw_file = raw_dir / "DSC_0001.DNG"
    raw_file.write_bytes(b"II\x2a\x00\x08\x00\x00\x00" + b"\x00" * 64)

    proxy_file = proxy_dir / "DSC_0001.flp.gz"
    proxy_rel: str | None = None
    if with_proxy:
        rgb_u16 = struct.pack("<12H", 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000)
        proxy_bytes = encode_flp1_gz(2, 2, rgb_u16, as_shot_kelvin=4850.0, is_monochrome=False)
        proxy_file.write_bytes(proxy_bytes)
        proxy_rel = str(proxy_file.relative_to(settings.data_root))

    with app.state.session_factory() as db:
        roll = Roll(
            slug="2026-12-27_proxy-roll",
            title="Proxy Roll",
            default_stock="kodak_portra_400",
            stock_locked=True,
        )
        db.add(roll)
        db.flush()
        frame = Frame(
            roll_id=roll.id,
            frame_index=1,
            frame_number="01A",
            original_filename="DSC_0001.DNG",
            sha256="a" * 64,
            file_size_bytes=raw_file.stat().st_size,
            params_json='{"stock":"kodak_portra_400","exposure_rating":"box","process_mode":"normal","lens_filter":{"diffusion":"none","color_temp":"none"},"exposure_ev":0.0,"auto_exposure":true}',
            status="contact_ready",
            raw_relpath=str(raw_file.relative_to(settings.data_root)),
            linear_proxy_relpath=proxy_rel,
            as_shot_kelvin=4850.0 if with_proxy else None,
        )
        db.add(frame)
        db.commit()
        return roll.id, frame.id, proxy_file


def test_flp1_codec_round_trip() -> None:
    pixels = struct.pack("<18H", *range(100, 1900, 100))
    encoded = encode_flp1_gz(3, 2, pixels, as_shot_kelvin=3200.0, is_monochrome=True)
    decoded = decode_flp1_gz(encoded)
    assert decoded.width == 3
    assert decoded.height == 2
    assert decoded.channels == 3
    assert decoded.bit_depth == 16
    assert decoded.is_monochrome is True
    assert decoded.as_shot_kelvin == pytest.approx(3200.0)
    assert decoded.pixels_u16_le == pixels

    with pytest.raises(ValueError):
        decode_flp1_gz(b"BAD!" + b"\x00" * 40)


def test_linear_proxy_endpoint_manifest_and_cleanup(tmp_path: Path) -> None:
    with _authed_client(tmp_path) as (client, app, settings):
        roll_id, frame_id, proxy_file = _seed_roll_with_frame(app, settings, with_proxy=True)

        # Serve versioned linear proxy with immutable cache header
        resp = client.get(f"/api/v1/frames/{frame_id}/linear-proxy?v=1")
        assert resp.status_code == 200
        assert resp.headers["cache-control"] == "private, max-age=31536000, immutable"
        decoded = decode_flp1_gz(resp.content)
        assert (decoded.width, decoded.height) == (2, 2)
        assert decoded.as_shot_kelvin == pytest.approx(4850.0)

        # Offline manifest exposes linear_proxy_url, has_linear_proxies=True, and includes proxy bytes
        manifest = client.get(f"/api/v1/rolls/{roll_id}/offline-manifest")
        assert manifest.status_code == 200
        data = manifest.json()
        assert data["has_linear_proxies"] is True
        assert data["estimated_total_bytes"] >= proxy_file.stat().st_size
        assert data["frames"][0]["linear_proxy_url"] == f"/api/v1/frames/{frame_id}/linear-proxy?v=1"

        # prepare-offline-proxies reports frame already ready
        prep = client.post(f"/api/v1/rolls/{roll_id}/prepare-offline-proxies")
        assert prep.status_code == 200
        assert prep.json() == {"roll_id": roll_id, "total": 1, "ready": 1, "queued": 0}

        # Deleting the frame removes linear_proxy_relpath from disk
        assert proxy_file.is_file()
        deleted = client.delete(f"/api/v1/frames/{frame_id}")
        assert deleted.status_code == 200
        assert not proxy_file.exists()


def test_linear_proxy_missing_returns_404(tmp_path: Path) -> None:
    with _authed_client(tmp_path) as (client, app, settings):
        roll_id, frame_id, _ = _seed_roll_with_frame(app, settings, with_proxy=False)

        resp = client.get(f"/api/v1/frames/{frame_id}/linear-proxy")
        assert resp.status_code == 404

        manifest = client.get(f"/api/v1/rolls/{roll_id}/offline-manifest")
        assert manifest.status_code == 200
        assert manifest.json()["has_linear_proxies"] is False
        assert manifest.json()["frames"][0]["linear_proxy_url"] is None


def test_alembic_upgrade_head_includes_0011_linear_proxy(tmp_path: Path) -> None:
    db_path = tmp_path / "alembic_test.sqlite"
    backend_dir = Path(__file__).resolve().parent.parent
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")
    command.upgrade(cfg, "head")

    engine = create_engine(f"sqlite:///{db_path}")
    try:
        cols = {col["name"] for col in inspect(engine).get_columns("frames")}
        assert "linear_proxy_relpath" in cols
        assert "as_shot_kelvin" in cols
    finally:
        engine.dispose()
