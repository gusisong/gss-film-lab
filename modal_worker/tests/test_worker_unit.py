"""Offline unit tests and architectural guardrail audits for Stage 0 modal_worker."""

from __future__ import annotations

import ast
import io
import json
import math
from pathlib import Path

import pytest
from PIL import Image, ImageCms
from pydantic import ValidationError

from modal_worker.pipeline import (
    MAX_UPLOAD_BYTES,
    InvalidDngError,
    PayloadTooLargeError,
    build_spektrafilm_runtime_params,
    encode_srgb_jpeg,
    load_calibration,
    validate_dng_bytes,
)
from modal_worker.schema import (
    STOCK_CATALOG,
    RenderJobRequest,
    RenderParams,
    estimate_render_cost_usd,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
WORKER_DIR = REPO_ROOT / "modal_worker"


def test_locked_six_stocks_and_param_validation() -> None:
    assert len(STOCK_CATALOG) == 6
    for stock_id in STOCK_CATALOG:
        p = RenderParams(stock=stock_id)  # type: ignore[arg-type]
        assert p.halation == "off"
        assert p.grain == "fine"

    # Reversal films force scan_film=True and ignore paper
    for slide in ("fuji_provia_100f", "kodak_ektachrome_e100", "fuji_velvia_50"):
        p = RenderParams(stock=slide, paper="kodak_endura")  # type: ignore[arg-type]
        assert p.effective_scan_film() is True
        assert p.upstream_paper_name() is None
        assert p.effective_paper() is None

    # Negative film with paper uses enlarger, direct_scan uses scan_film
    neg = RenderParams(stock="kodak_portra_160", paper="kodak_endura")
    assert neg.effective_scan_film() is False
    assert neg.upstream_paper_name() == "kodak_portra_endura"

    direct = RenderParams(stock="kodak_portra_160", paper="direct_scan")
    assert direct.effective_scan_film() is True
    assert direct.upstream_paper_name() is None

    # Out-of-bounds EV and extra fields rejected (anti scope-creep)
    with pytest.raises(ValidationError):
        RenderParams(stock="kodak_portra_160", exposure_ev=2.5)
    with pytest.raises(ValidationError):
        RenderParams(stock="kodak_gold_200")  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        RenderParams(stock="kodak_portra_160", vignette=0.5)  # type: ignore[call-arg]


def test_velvia_50_profile_schema_and_finiteness() -> None:
    velvia_path = WORKER_DIR / "profiles" / "fujifilm_velvia_50.json"
    assert velvia_path.exists()
    data = json.loads(velvia_path.read_text(encoding="utf-8"))

    assert data["info"]["stock"] == "fujifilm_velvia_50"
    assert data["info"]["type"] == "positive"
    assert data["info"]["target_print"] is None
    assert "CC BY-SA 4.0" in data["metadata"]["license"]

    d = data["data"]
    assert len(d["wavelengths"]) == 81
    assert len(d["log_sensitivity"]) == 81
    assert len(d["log_exposure"]) == 256
    assert len(d["density_curves"]) == 256
    assert len(d["density_curves_layers"]) == 256

    for row in d["density_curves"]:
        assert len(row) == 3
        assert all(math.isfinite(v) and v >= 0.0 for v in row)


def test_house_calibration_defaults() -> None:
    cal = load_calibration()
    assert cal["film_format_mm"] == 36.0
    assert cal["default_halation"] == "off"
    assert cal["default_grain"] == "fine"
    assert cal["grain_presets"]["off"]["active"] is False
    assert cal["grain_presets"]["fine"]["active"] is True
    assert cal["grain_presets"]["fine"]["strength"] == 0.013
    assert cal["grain_presets"]["standard"]["strength"] == 0.024
    assert cal["positive_scanner"]["white_correction"] is True
    assert cal["positive_scanner"]["black_correction"] is False
    assert cal["scan_film_glare"]["active"] is False
    assert cal["stock_film_render_overrides"]["fuji_provia_100f"]["density_curve_gamma"] == 1.22
    assert cal["slide_shadow_tint"]["fuji_provia_100f"] > 0.0
    assert cal["halation_presets"]["off"]["active"] is False


def test_build_spektrafilm_runtime_params_mapping() -> None:
    cal = load_calibration()
    neg = RenderParams(
        stock="kodak_portra_160",
        exposure_ev=0.3,
        temp_shift=5.0,
        tint_shift=-3.0,
        halation="off",
        grain="fine",
        paper="fuji_crystal_archive",
    )
    rt_neg = build_spektrafilm_runtime_params(neg, cal)
    assert rt_neg["camera"]["film_format_mm"] == 36.0
    assert rt_neg["camera"]["exposure_compensation_ev"] == 0.3
    assert rt_neg["enlarger"]["y_filter_shift"] == -5.0
    assert rt_neg["enlarger"]["m_filter_shift"] == 3.0
    assert rt_neg["io"]["input_color_space"] == "ProPhoto RGB"
    assert rt_neg["io"]["input_cctf_decoding"] is False
    assert rt_neg["io"]["output_color_space"] == "sRGB"
    assert rt_neg["io"]["scan_film"] is False
    assert rt_neg["film_render"]["halation"]["active"] is False
    assert rt_neg["film_render"]["grain"]["active"] is False
    assert "glare" not in rt_neg["film_render"]
    assert rt_neg.get("scanner", {}) == {}

    provia = RenderParams(stock="fuji_provia_100f", paper="kodak_endura")
    rt_provia = build_spektrafilm_runtime_params(provia, cal)
    assert rt_provia["io"]["scan_film"] is True
    assert rt_provia["enlarger"] == {}
    assert rt_provia["scanner"]["white_correction"] is True
    assert rt_provia["scanner"]["black_correction"] is False
    assert rt_provia["film_render"]["glare"]["active"] is False
    assert rt_provia["film_render"]["density_curve_gamma"] == 1.22
    assert rt_provia["film_render"]["dir_couplers"]["amount"] == 1.35

    pos = RenderParams(stock="fuji_velvia_50", paper="kodak_endura")
    rt_pos = build_spektrafilm_runtime_params(pos, cal)
    assert rt_pos["io"]["scan_film"] is True
    assert rt_pos["enlarger"] == {}
    assert rt_pos["scanner"]["white_correction"] is True
    assert rt_pos["scanner"]["black_correction"] is False
    assert rt_pos["film_render"]["glare"]["active"] is False

    direct = RenderParams(stock="kodak_portra_160", paper="direct_scan")
    rt_direct = build_spektrafilm_runtime_params(direct, cal)
    assert rt_direct["io"]["scan_film"] is True
    assert rt_direct["film_render"]["glare"]["active"] is False
    assert rt_direct.get("scanner", {}) == {}


def test_srgb_icc_jpeg_encoding() -> None:
    img = Image.new("RGB", (64, 48), color=(180, 120, 75))
    jpeg_bytes = encode_srgb_jpeg(img, quality=90)
    assert jpeg_bytes[:2] == b"\xff\xd8"
    with Image.open(io.BytesIO(jpeg_bytes)) as out:
        assert out.size == (64, 48)
        icc = out.info.get("icc_profile", b"")
        assert len(icc) > 100
        desc = ImageCms.getProfileDescription(ImageCms.ImageCmsProfile(io.BytesIO(icc)))
        assert "srgb" in desc.lower() or "iec" in desc.lower()


def test_validate_dng_bytes() -> None:
    with pytest.raises(InvalidDngError):
        validate_dng_bytes(b"")
    with pytest.raises(InvalidDngError):
        validate_dng_bytes(b"\xff\xd8\xff\xe0" + b"\x00" * 16)  # JPEG rejected
    with pytest.raises(PayloadTooLargeError):
        validate_dng_bytes(b"II\x2a\x00" + b"\x00" * MAX_UPLOAD_BYTES)
    validate_dng_bytes(b"II\x2a\x00\x08\x00\x00\x00")
    validate_dng_bytes(b"MM\x00\x2a\x00\x00\x00\x08")


def test_cost_estimator_sanity() -> None:
    c_single = estimate_render_cost_usd("gpu_t4_cuda", compute_seconds=4.0, cold_start_seconds=3.0, scaledown_seconds=20.0, batch_size=1)
    c_batch = estimate_render_cost_usd("gpu_t4_cuda", compute_seconds=4.0, cold_start_seconds=3.0, scaledown_seconds=20.0, batch_size=20)
    assert 0.0 < c_batch < c_single < 0.02


def test_modal_app_guardrails_ast_audit() -> None:
    """Enforce agent.md §3 & ADR-002/008 hard constraints via AST inspection."""
    app_path = WORKER_DIR / "app.py"
    source = app_path.read_text(encoding="utf-8")
    tree = ast.parse(source)

    fastapi_endpoints = 0
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            assert all(alias.name != "base64" for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            assert node.module != "base64"
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if node.func.attr == "fastapi_endpoint":
                fastapi_endpoints += 1
                kw = {k.arg: k.value for k in node.keywords}
                assert "requires_proxy_auth" in kw
                assert isinstance(kw["requires_proxy_auth"], ast.Constant)
                assert kw["requires_proxy_auth"].value is True
            elif node.func.attr == "function":
                kw = {k.arg: k.value for k in node.keywords}
                assert "region" not in kw
                assert "non_preemptible" not in kw
                assert "schedule" not in kw

    assert fastapi_endpoints == 4

    from modal_worker import app as modal_app_mod

    assert 15 <= modal_app_mod.SCALEDOWN_WINDOW_SECONDS <= 30
    assert 3 <= modal_app_mod.MAX_CONTAINERS <= 5
    assert modal_app_mod.TIMEOUT_SECONDS <= 120


def test_render_job_request_validation() -> None:
    req = RenderJobRequest(
        job_id="bench-abc123",
        staging_key="bench-abc123.DNG",
        output_key="bench-abc123.jpg",
        params=RenderParams(stock="kodak_portra_160"),
    )
    assert req.staging_key == "bench-abc123.DNG"
    assert req.output_key == "bench-abc123.jpg"
    assert req.keep_staged is False

    for bad_key in ("../etc/passwd.DNG", "sub/frame.DNG", "photo.jpg", ""):
        with pytest.raises(ValidationError):
            RenderJobRequest(
                job_id="bench-abc123",
                staging_key=bad_key,
                output_key="bench-abc123.jpg",
                params=RenderParams(stock="kodak_portra_160"),
            )

    for bad_out in ("../out.jpg", "sub/out.jpg", "out.png", ""):
        with pytest.raises(ValidationError):
            RenderJobRequest(
                job_id="bench-abc123",
                staging_key="bench-abc123.DNG",
                output_key=bad_out,
                params=RenderParams(stock="kodak_portra_160"),
            )
