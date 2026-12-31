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
from app.models import Frame, RawLibraryAsset, Roll
from app.services.linear_proxy import (
    FLP2_FLAG_HAS_DAYLIGHT_MATRIX,
    FLP3_FLAG_REC2020,
    PRIORITY_BACKFILL,
    PRIORITY_IMPORT,
    PRIORITY_INBOX_PREWARM,
    PRIORITY_INTERACTIVE,
    LinearProxyQueue,
    _downscale_rgb_u16,
    compute_as_shot_to_daylight_matrix,
    decode_flp1_gz,
    encode_flp1_gz,
    encode_flp3_gz,
    encode_flp4_gz,
    transcode_flp3_to_flp4,
)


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


def test_flp2_codec_round_trip_and_flp2_url(tmp_path: Path) -> None:
    mat = (1.12, -0.05, 0.01, -0.02, 1.0, 0.03, 0.01, -0.04, 0.88)
    pixels = struct.pack("<18H", *range(100, 1900, 100))
    encoded = encode_flp1_gz(
        3,
        2,
        pixels,
        as_shot_kelvin=3200.0,
        is_monochrome=False,
        as_shot_to_daylight=mat,
    )
    decoded = decode_flp1_gz(encoded)
    assert decoded.format_version == 2
    assert decoded.has_daylight_matrix is True
    assert decoded.flags & FLP2_FLAG_HAS_DAYLIGHT_MATRIX
    assert decoded.as_shot_to_daylight is not None
    assert decoded.pixels_u16_le == pixels
    for got, exp in zip(decoded.as_shot_to_daylight, mat, strict=True):
        assert got == pytest.approx(exp, abs=1e-6)

    # Reject wrong matrix length
    with pytest.raises(ValueError):
        encode_flp1_gz(3, 2, pixels, as_shot_to_daylight=(1.0, 0.0, 0.0))

    # Serializer emits ?v=1-flp2 for legacy .flp2.gz proxies
    with _authed_client(tmp_path) as (client, app, settings):
        roll_id, frame_id, _ = _seed_roll_with_frame(app, settings, with_proxy=False)
        proxy_file = settings.rolls_dir / "2026-12-27_proxy-roll" / "proxy" / "DSC_0001.flp2.gz"
        proxy_file.write_bytes(encoded)
        with app.state.session_factory() as db:
            frame = db.get(Frame, frame_id)
            assert frame is not None
            frame.linear_proxy_relpath = str(proxy_file.relative_to(settings.data_root))
            db.commit()
        manifest = client.get(f"/api/v1/rolls/{roll_id}/offline-manifest")
        assert manifest.status_code == 200
        assert (
            manifest.json()["frames"][0]["linear_proxy_url"]
            == f"/api/v1/frames/{frame_id}/linear-proxy?v=1-flp2"
        )


def test_flp3_rec2020_codec_round_trip_and_flp3_url(tmp_path: Path) -> None:
    mat = (1.05, -0.02, 0.0, -0.01, 1.0, 0.01, 0.0, -0.03, 0.96)
    pixels = struct.pack("<18H", *range(200, 2000, 100))
    encoded = encode_flp3_gz(
        3,
        2,
        pixels,
        as_shot_kelvin=5100.0,
        is_monochrome=False,
        as_shot_to_daylight=mat,
    )
    decoded = decode_flp1_gz(encoded)
    assert decoded.format_version == 3
    assert decoded.is_rec2020 is True
    assert decoded.flags & FLP3_FLAG_REC2020
    assert decoded.has_daylight_matrix is True
    assert decoded.as_shot_kelvin == pytest.approx(5100.0)
    assert decoded.pixels_u16_le == pixels
    for got, exp in zip(decoded.as_shot_to_daylight or (), mat, strict=True):
        assert got == pytest.approx(exp, abs=1e-6)

    # Serializer emits ?v=1-flp3 for legacy .flp3.gz proxies
    with _authed_client(tmp_path) as (client, app, settings):
        roll_id, frame_id, _ = _seed_roll_with_frame(app, settings, with_proxy=False)
        proxy_file = settings.rolls_dir / "2026-12-27_proxy-roll" / "proxy" / "DSC_0001.flp3.gz"
        proxy_file.write_bytes(encoded)
        with app.state.session_factory() as db:
            frame = db.get(Frame, frame_id)
            assert frame is not None
            frame.linear_proxy_relpath = str(proxy_file.relative_to(settings.data_root))
            db.commit()
        manifest = client.get(f"/api/v1/rolls/{roll_id}/offline-manifest")
        assert manifest.status_code == 200
        assert (
            manifest.json()["frames"][0]["linear_proxy_url"]
            == f"/api/v1/frames/{frame_id}/linear-proxy?v=1-flp3"
        )
        assert manifest.json()["has_linear_proxies"] is True


def test_flp4_log10_rct_codec_round_trip_and_ev_accuracy(tmp_path: Path) -> None:
    import math

    mat = (1.05, -0.02, 0.0, -0.01, 1.0, 0.01, 0.0, -0.03, 0.96)
    h, w = 16, 20
    orig_u16: list[int] = []
    for y in range(h):
        for x in range(w):
            r = 0.004 + 0.98 * (x / max(1, w - 1))
            g = 0.004 + 0.98 * (y / max(1, h - 1))
            b = 0.004 + 0.98 * (((x + y) % w) / max(1, w - 1))
            orig_u16.extend(
                [round(r * 65535), round(g * 65535), round(b * 65535)]
            )
    raw_u16 = struct.pack(f"<{len(orig_u16)}H", *orig_u16)

    encoded4 = encode_flp4_gz(
        w,
        h,
        raw_u16,
        as_shot_kelvin=5200.0,
        as_shot_to_daylight=mat,
    )
    dec4 = decode_flp1_gz(encoded4)
    assert dec4.format_version == 4
    assert dec4.is_rec2020 is True
    assert dec4.has_daylight_matrix is True
    assert dec4.as_shot_kelvin == pytest.approx(5200.0)
    for got, exp in zip(dec4.as_shot_to_daylight or (), mat, strict=True):
        assert got == pytest.approx(exp, abs=1e-6)

    rec_u16 = struct.unpack(f"<{len(orig_u16)}H", dec4.pixels_u16_le)
    max_ev = max(
        abs(math.log2(max(r / 65535.0, 1e-7) / (o / 65535.0)))
        for o, r in zip(orig_u16, rec_u16, strict=True)
        if o / 65535.0 >= 0.003
    )
    assert max_ev < 0.01, f"FLP4 max EV error too high: {max_ev}"

    # Transcode FLP3 -> FLP4
    p3 = tmp_path / "sample.flp3.gz"
    p4 = tmp_path / "sample.flp4.gz"
    p3.write_bytes(encode_flp3_gz(w, h, raw_u16, as_shot_kelvin=5200.0, as_shot_to_daylight=mat))
    assert transcode_flp3_to_flp4(p3, p4) is True
    assert p4.is_file()
    assert decode_flp1_gz(p4.read_bytes()).format_version == 4

    # Serializer emits ?v=1-flp4 for .flp4.gz proxies
    with _authed_client(tmp_path) as (client, app, settings):
        roll_id, frame_id, _ = _seed_roll_with_frame(app, settings, with_proxy=False)
        proxy_file = settings.rolls_dir / "2026-12-27_proxy-roll" / "proxy" / "DSC_0001.flp4.gz"
        proxy_file.write_bytes(encoded4)
        with app.state.session_factory() as db:
            frame = db.get(Frame, frame_id)
            assert frame is not None
            frame.linear_proxy_relpath = str(proxy_file.relative_to(settings.data_root))
            db.commit()
        manifest = client.get(f"/api/v1/rolls/{roll_id}/offline-manifest")
        assert manifest.status_code == 200
        assert (
            manifest.json()["frames"][0]["linear_proxy_url"]
            == f"/api/v1/frames/{frame_id}/linear-proxy?v=1-flp4"
        )
        assert manifest.json()["has_linear_proxies"] is True


def test_inbox_sweep_prewarms_and_vault_import_hardlinks_flp3_without_requeue(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio
    import os

    from app.services.raw_library import sweep_inbox
    from tests.conftest import build_synthetic_m10_dng

    with _authed_client(tmp_path) as (client, app, settings):
        inbox_dir = settings.raw_library_dir / "_Inbox"
        inbox_dir.mkdir(parents=True, exist_ok=True)
        dng_bytes = build_synthetic_m10_dng(captured_at="2026:12:30 14:20:00")
        inbox_file = inbox_dir / "L1009001.DNG"
        inbox_file.write_bytes(dng_bytes)

        with app.state.session_factory() as db:
            summary = sweep_inbox(db, settings, settle_seconds=0)
            assert summary.archived == 1
            assert len(summary.archived_relpaths) == 1
            archived_rel = summary.archived_relpaths[0]
            assert archived_rel.startswith("Image/2026/2026-12-30/")

        # Verify inbox prewarm priority is strictly lower than frame backfill/import/interactive
        assert PRIORITY_INBOX_PREWARM > PRIORITY_BACKFILL > PRIORITY_IMPORT > PRIORITY_INTERACTIVE

        # Exercise LinearProxyQueue._process_library_asset via fake worker to persist vault_proxies/*.flp4.gz
        pixels = struct.pack("<12H", 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200)
        flp4_bytes = encode_flp4_gz(2, 2, pixels, as_shot_kelvin=5300.0)

        async def _fake_run_in_worker(_src: Path, out_path: Path, _max_edge: int = 1200):
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(flp4_bytes)
            return {"ok": True, "as_shot_kelvin": 5300.0}

        queue = app.state.linear_proxy_queue
        monkeypatch.setattr(queue, "_run_in_worker", _fake_run_in_worker)
        asyncio.run(queue._process_library_asset(archived_rel))

        with app.state.session_factory() as db:
            asset = db.get(RawLibraryAsset, archived_rel)
            assert asset is not None
            assert asset.linear_proxy_relpath is not None
            assert asset.linear_proxy_relpath.startswith("vault_proxies/")
            assert asset.linear_proxy_relpath.endswith(".flp4.gz")
            prewarmed_file = settings.data_root / asset.linear_proxy_relpath
            assert prewarmed_file.is_file()
            prewarmed_ino = os.stat(prewarmed_file).st_ino

        # Spy on queue.enqueue to confirm vault import does NOT requeue when FLP4 is already hardlinked
        requeued: list[str] = []
        monkeypatch.setattr(
            queue,
            "enqueue",
            lambda frame_id, *, priority=PRIORITY_IMPORT: requeued.append(frame_id) or True,
        )

        roll_resp = client.post("/api/v1/rolls", json={"title": "Prewarm Import Roll"})
        assert roll_resp.status_code in (200, 201)
        roll_id = roll_resp.json()["id"]

        imp_resp = client.post(
            "/api/v1/vault/import",
            json={"roll_id": roll_id, "root_id": "raw_library", "paths": [archived_rel]},
        )
        assert imp_resp.status_code == 200
        assert imp_resp.json()["imported"] == 1
        assert requeued == []

        detail = client.get(f"/api/v1/rolls/{roll_id}").json()
        frame_data = detail["frames"][0]
        assert "-flp4" in (frame_data["linear_proxy_url"] or "")

        with app.state.session_factory() as db:
            fr = db.get(Frame, frame_data["id"])
            assert fr is not None and fr.linear_proxy_relpath is not None
            roll_proxy_file = settings.data_root / fr.linear_proxy_relpath
            assert roll_proxy_file.is_file()
            assert os.stat(roll_proxy_file).st_ino == prewarmed_ino
            assert decode_flp1_gz(roll_proxy_file.read_bytes()).is_rec2020 is True


def test_as_shot_to_daylight_matrix_matches_negs_truth() -> None:
    np = pytest.importorskip("numpy")

    srgb_to_xyz = np.array(
        [
            [0.4124, 0.3576, 0.1805],
            [0.2126, 0.7152, 0.0722],
            [0.0193, 0.1192, 0.9505],
        ],
        dtype=np.float64,
    )
    cat02 = np.array(
        [
            [0.7328, 0.4296, -0.1624],
            [-0.7036, 1.6975, 0.0061],
            [0.0030, 0.0136, 0.9834],
        ],
        dtype=np.float64,
    )
    aces_to_xyz = np.array(
        [
            [0.9525523959, 0.0, 0.0000936786],
            [0.3439664498, 0.7281660966, -0.0721325464],
            [0.0, 0.0, 1.0088251844],
        ],
        dtype=np.float64,
    )

    def whitepoint(t: float) -> np.ndarray:
        if t >= 4000.0:
            if t <= 7000.0:
                x = -4.607e9 / t**3 + 2.9678e6 / t**2 + 99.11 / t + 0.244063
            else:
                x = -2.0064e9 / t**3 + 1.9018e6 / t**2 + 247.48 / t + 0.237040
            y = -3.0 * x * x + 2.87 * x - 0.275
        else:
            x = -0.2661239e9 / t**3 - 0.2343589e6 / t**2 + 0.8776956e3 / t + 0.179910
            y = -0.9549476 * x**3 - 1.37418593 * x**2 + 2.09137015 * x - 0.16748867
        return np.array([x / y, 1.0, (1.0 - x - y) / y], dtype=np.float64)

    def adapt(src: np.ndarray, dst: np.ndarray) -> np.ndarray:
        return np.linalg.inv(cat02) @ np.diag((cat02 @ dst) / (cat02 @ src)) @ cat02

    def adj_mat(temp: float, tint: float = 1.0) -> np.ndarray:
        d65 = np.array([0.3127 / 0.3290, 1.0, (1.0 - 0.3127 - 0.3290) / 0.3290])
        d60 = np.array([0.32168 / 0.33767, 1.0, (1.0 - 0.32168 - 0.33767) / 0.33767])
        to_aces = adapt(d65, d60)
        tint_xyz = aces_to_xyz @ np.diag([1.0, tint, 1.0]) @ np.linalg.inv(aces_to_xyz)
        return (
            np.linalg.inv(srgb_to_xyz)
            @ np.linalg.inv(to_aces)
            @ tint_xyz
            @ adapt(whitepoint(temp), whitepoint(6504.0))
            @ to_aces
            @ srgb_to_xyz
        )

    xyz2cam = np.array(
        [
            [0.6591, -0.1753, -0.0563],
            [-0.3698, 1.1869, 0.2089],
            [-0.0434, 0.1456, 0.6184],
        ],
        dtype=np.float64,
    )
    # Use the exact sRGB matrix from linear_proxy.py for camera space parity check
    srgb_lp = np.array(
        [
            [0.4124564, 0.3575761, 0.1804375],
            [0.2126729, 0.7151522, 0.0721750],
            [0.0193339, 0.1191920, 0.9503041],
        ],
        dtype=np.float64,
    )
    rgb2cam = xyz2cam @ srgb_lp
    rgb2cam = rgb2cam / rgb2cam.sum(axis=1, keepdims=True)
    cam2rgb = np.linalg.inv(rgb2cam)
    resp_day = xyz2cam @ whitepoint(6504.0)
    w_day = resp_day[1] / resp_day

    for scene_k in (2850.0, 3500.0, 4500.0, 5500.0, 6504.0):
        sensor_white = xyz2cam @ whitepoint(scene_k)
        w_cam = sensor_white[1] / sensor_white
        w_cam_applied = w_cam / np.min(w_cam)

        rgb_as_shot = cam2rgb @ (w_cam_applied * sensor_white)
        rgb_day_truth = cam2rgb @ ((w_day / w_day[1]) * sensor_white)
        rgb_tung_truth = adj_mat(2850.0, 1.0) @ rgb_day_truth

        mat9 = compute_as_shot_to_daylight_matrix(xyz2cam, w_cam_applied)
        assert mat9 is not None
        # Round-trip through float32 header storage
        m_f32 = np.asarray(mat9, dtype=np.float32).astype(np.float64).reshape(3, 3)
        rgb_tung_flp2 = adj_mat(2850.0, 1.0) @ (m_f32 @ rgb_as_shot)
        assert np.max(np.abs(rgb_tung_flp2 - rgb_tung_truth)) < 1e-5, scene_k

    # Verify LibRaw cmatrix override basis and all-zero fallback
    cmat = np.array(
        [
            [1.6078, -0.2468, -0.3610],
            [-0.1675, 1.2399, -0.0724],
            [-0.0285, -0.5077, 1.5362],
        ],
        dtype=np.float64,
    )
    sw = xyz2cam @ whitepoint(3200.0)
    wc = sw[1] / sw
    wc_app = wc / np.min(wc)
    rgb_as_cmat = cmat @ (wc_app * sw)
    rgb_day_cmat = cmat @ ((w_day / w_day[1]) * sw)
    mat9_cmat = compute_as_shot_to_daylight_matrix(xyz2cam, wc_app, cam2rgb_override=cmat)
    assert mat9_cmat is not None
    m_cmat_f32 = np.asarray(mat9_cmat, dtype=np.float32).astype(np.float64).reshape(3, 3)
    assert np.max(np.abs(m_cmat_f32 @ rgb_as_cmat - rgb_day_cmat)) < 1e-5

    # All-zero cmatrix falls back cleanly to xyz2cam-derived matrix
    mat9_zero = compute_as_shot_to_daylight_matrix(
        xyz2cam, wc_app, cam2rgb_override=np.zeros((3, 3))
    )
    mat9_default = compute_as_shot_to_daylight_matrix(xyz2cam, wc_app)
    assert mat9_zero == mat9_default


def test_downscale_rgb_u16_matches_box_bilinear() -> None:
    np = pytest.importorskip("numpy")

    rng = np.random.default_rng(7)
    img = rng.integers(0, 65536, size=(200, 300, 3), dtype=np.uint16)
    got = _downscale_rgb_u16(img, 120, 80)
    assert got.shape == (80, 120, 3)
    assert got.dtype == np.dtype("<u2")

    # Compare against reference float32 2x2 box average + 2D bilinear
    arr = img.astype(np.float32).reshape(100, 2, 150, 2, 3).mean(axis=(1, 3))
    xs = np.clip((np.arange(120, dtype=np.float32) + 0.5) * (150 / 120) - 0.5, 0.0, 149.0)
    ys = np.clip((np.arange(80, dtype=np.float32) + 0.5) * (100 / 80) - 0.5, 0.0, 99.0)
    x0, y0 = np.floor(xs).astype(np.int32), np.floor(ys).astype(np.int32)
    x1, y1 = np.minimum(x0 + 1, 149), np.minimum(y0 + 1, 99)
    wx, wy = (xs - x0).reshape(1, 120, 1), (ys - y0).reshape(80, 1, 1)
    top = arr[y0[:, None], x0[None, :]] * (1 - wx) + arr[y0[:, None], x1[None, :]] * wx
    bot = arr[y1[:, None], x0[None, :]] * (1 - wx) + arr[y1[:, None], x1[None, :]] * wx
    ref = np.clip(np.rint(top * (1 - wy) + bot * wy), 0, 65535).astype("<u2")
    assert int(np.max(np.abs(got.astype(int) - ref.astype(int)))) <= 1


def test_linear_proxy_priority_queue_preemption_and_promotion(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio

    settings = _make_settings(tmp_path)
    monkeypatch.setattr("app.services.linear_proxy.has_rawpy_runtime", lambda: True)

    async def _run() -> list[str]:
        processed: list[str] = []
        queue = LinearProxyQueue(settings=settings, session_factory=None)  # type: ignore[arg-type]
        queue.bind_loop(asyncio.get_running_loop())

        async def fake_process(fid: str) -> None:
            processed.append(fid)

        monkeypatch.setattr(queue, "_process_frame", fake_process)
        # Enqueue backfill first, then interactive, and promote one backfill item
        queue.enqueue("backfill-1", priority=PRIORITY_BACKFILL)
        queue.enqueue("backfill-2", priority=PRIORITY_BACKFILL)
        queue.enqueue("import-1", priority=PRIORITY_IMPORT)
        queue.enqueue("interactive-1", priority=PRIORITY_INTERACTIVE)
        # Promote backfill-2 to interactive!
        assert queue.enqueue("backfill-2", priority=PRIORITY_INTERACTIVE) is True
        # Re-enqueuing at same or lower priority is ignored
        assert queue.enqueue("backfill-2", priority=PRIORITY_BACKFILL) is False

        # Allow call_soon_threadsafe callbacks to enqueue all items before join()
        await asyncio.sleep(0)
        await queue._queue.join()
        await queue.shutdown()
        return processed

    order = asyncio.run(_run())
    assert order == ["interactive-1", "backfill-2", "import-1", "backfill-1"]


def test_vault_import_async_enqueues_linear_proxy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from types import SimpleNamespace

    from app.services.dng_validator import RawFileInspection

    with _authed_client(tmp_path) as (client, app, settings):
        dng_path = settings.raw_library_dir / "L1000001.DNG"
        dng_path.write_bytes(b"II\x2a\x00\x08\x00\x00\x00" + b"\x00" * 64)

        roll_resp = client.post("/api/v1/rolls", json={"title": "Async Proxy Test"})
        assert roll_resp.status_code in (200, 201)
        roll_id = roll_resp.json()["id"]

        enqueued: list[tuple[str, int]] = []
        monkeypatch.setattr(
            app.state.linear_proxy_queue,
            "enqueue",
            lambda frame_id, *, priority=PRIORITY_IMPORT: enqueued.append((frame_id, priority)) or True,
        )
        monkeypatch.setattr(
            "app.services.background_jobs.inspect_raw_file_fast",
            lambda _p: RawFileInspection(
                ext="DNG",
                importable=True,
                unsupported_reason=None,
                camera_model="LEICA M10",
                captured_at="2026:12:29 10:00:00",
                has_preview=False,
                orientation=1,
                preview_offset=0,
                preview_length=0,
            ),
        )

        def fake_ingest(db, _settings, origin_roll, _src, name, **_kwargs):
            frame = Frame(
                roll_id=origin_roll.id,
                frame_index=1,
                frame_number="01A",
                original_filename=name,
                sha256="b" * 64,
                file_size_bytes=72,
                params_json='{"stock":"kodak_portra_400","exposure_rating":"box","process_mode":"normal","lens_filter":{"diffusion":"none","color_temp":"none"},"exposure_ev":0.0,"auto_exposure":true}',
                status="latent_ready",
            )
            db.add(frame)
            db.commit()
            db.refresh(frame)
            return SimpleNamespace(duplicate=False, hardlinked=True, frame=frame, target_roll=origin_roll)

        monkeypatch.setattr("app.services.background_jobs.ingest_dng_file_to_roll", fake_ingest)

        job_resp = client.post(
            "/api/v1/vault/import/async",
            json={"roll_id": roll_id, "root_id": "raw_library", "paths": ["L1000001.DNG"]},
        )
        assert job_resp.status_code == 200
        app.state.job_manager.wait_idle_sync(timeout=10.0)
        assert len(enqueued) == 1
        assert enqueued[0][1] == PRIORITY_IMPORT
