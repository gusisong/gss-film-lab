"""Offline unit tests and architectural guardrail audits for Path C modal_worker (Vogel + llvmpipe)."""

from __future__ import annotations

import ast
import io
import json
from pathlib import Path

import pytest
from PIL import Image, ImageCms
from pydantic import ValidationError

from modal_worker import FOTUFILM_COMMIT, WORKER_VERSION
from modal_worker.pipeline import (
    LOCKED_FILM_FORMAT_MM,
    MAX_UPLOAD_BYTES,
    InvalidDngError,
    PayloadTooLargeError,
    build_vogel_runner_args,
    encode_srgb_jpeg,
    load_vogel_defaults,
    validate_dng_bytes,
)
from modal_worker.schema import (
    OPTICAL_FILTERS_CATALOG,
    OUTPUT_MEDIA_CATALOG,
    STOCK_CATALOG,
    LensFilterParams,
    RenderJobRequest,
    RenderParams,
    estimate_render_cost_usd,
)

WORKER_DIR = Path(__file__).resolve().parents[1]

FORBIDDEN_CUSTOM_MATH_SYMBOLS = {
    "apply_organic_film_grain",
    "apply_slide_shadow_tint",
    "apply_optical_cc_filter_linear",
    "compute_libraw_postprocess_kwargs",
    "_resize_linear_long_edge",
    "_srgb_to_linear",
    "_linear_to_srgb",
    "_norm_zero_mean_unit_std",
    "_gaussian_blur_f32",
}


def test_locked_29_native_fotufilm_stocks_and_catalogs() -> None:
    assert WORKER_VERSION == "1.0.0"
    assert len(FOTUFILM_COMMIT) == 40
    assert len(STOCK_CATALOG) == 29
    assert len(OUTPUT_MEDIA_CATALOG) == 10
    assert {e["id"] for e in OPTICAL_FILTERS_CATALOG["color_temp"]} == {
        "none", "80a", "80b", "85", "85b"
    }
    assert {e["id"] for e in OPTICAL_FILTERS_CATALOG["bw_contrast"]} == {
        "none", "y8", "g11", "o15", "o21", "r25", "r29"
    }
    assert {e["id"] for e in OPTICAL_FILTERS_CATALOG["diffusion"]} == {
        "none", "bpm_1_8", "bpm_1_4"
    }

    for stock_id, meta in STOCK_CATALOG.items():
        p = RenderParams(stock=stock_id)  # type: ignore[arg-type]
        assert p.exposure_rating == "box"
        assert p.process_mode == "normal"
        assert p.lens_filter.diffusion == "none"
        assert p.lens_filter.color_temp == "none"
        assert p.lens_filter.bw_contrast == "none"
        assert p.exposure_ev == 0.0
        eff_medium = p.effective_output_medium()
        assert eff_medium.medium_id == meta.default_output_medium
        assert meta.process_group in eff_medium.allowed_processes

    assert STOCK_CATALOG["kodak_verita_200d"].upstream_name == "verita200d"
    assert STOCK_CATALOG["kodak_vision3_250d"].process_group == "ECN-2"
    assert STOCK_CATALOG["kodak_vision3_500t"].process_group == "ECN-2"
    assert STOCK_CATALOG["kodak_kodachrome_64"].process_group == "K-14"
    assert STOCK_CATALOG["kodak_trix_400"].is_bw is True
    assert STOCK_CATALOG["kodak_double_x_5222"].is_bw is True
    assert STOCK_CATALOG["fuji_acros_100_ii"].is_bw is True

    # Retired negs stocks must be rejected by strict schema
    for retired in (
        "kodak_portra_160",
        "kodak_portra_800",
        "kodak_portra_400nc",
        "kodak_portra_400vc",
        "kodak_vision3_50d",
        "kodak_vision3_200t",
        "cinestill_50d",
        "fuji_velvia_100",
        "fuji_velvia_100f",
        "fuji_provia_400x",
        "fuji_superia_1600",
    ):
        with pytest.raises(ValidationError):
            RenderParams(stock=retired)  # type: ignore[arg-type]


def test_effective_params_and_medium_constraints() -> None:
    # Reversal films lock out rating/push and default to direct_view (supports HDR)
    provia = RenderParams(
        stock="fuji_provia_100f",
        exposure_rating="over_1",
        process_mode="push_2",
        output_medium="endura_premier",  # invalid for E-6 -> falls back to direct_view
        hdr_enabled=True,
    )
    assert provia.effective_exposure_rating() == "box"
    assert provia.effective_process_mode() == "normal"
    assert provia.effective_output_medium().medium_id == "direct_view"
    assert provia.effective_output_medium().supports_hdr is True

    # B&W disables color_temp filter, allows bw_contrast filter, falls back to vc_bw_multigrade
    trix = RenderParams(
        stock="kodak_trix_400",
        exposure_rating="over_2_3",
        process_mode="push_1",
        lens_filter=LensFilterParams(color_temp="85b", bw_contrast="r25"),
        output_medium="vision_2383",
    )
    assert trix.effective_exposure_rating() == "over_2_3"
    assert trix.effective_process_mode() == "push_1"
    assert trix.effective_color_temp_filter() == "none"
    assert trix.effective_bw_contrast_filter() == "r25"
    assert trix.effective_output_medium().medium_id == "vc_bw_multigrade"

    # CINE stock accepts vision_2383 explicitly
    v500 = RenderParams(stock="kodak_vision3_500t", output_medium="vision_2383")
    assert v500.effective_output_medium().medium_id == "vision_2383"
    assert v500.effective_output_medium().vogel_medium == "print"
    assert v500.effective_output_medium().print_or_paper_id == "vision-2383"

    # Removed digital sliders must remain rejected
    with pytest.raises(ValidationError):
        RenderParams(stock="kodak_portra_400", exposure_ev=2.5)
    for removed_field in ("grain", "halation", "paper", "temp_shift", "tint_shift", "vignette"):
        with pytest.raises(ValidationError):
            RenderParams(stock="kodak_portra_400", **{removed_field: "foo"})  # type: ignore[arg-type]


def test_vogel_defaults_and_runner_args_builder(tmp_path: Path) -> None:
    defaults = load_vogel_defaults()
    assert defaults["film_format_mm"] == LOCKED_FILM_FORMAT_MM
    assert defaults["hdr_specular_expand"] == 0.8
    assert defaults["hdr_headroom_stops"] == 1.75
    assert defaults["sdr_shoulder_knee"] == 0.85

    in_rf32 = tmp_path / "in.rf32"
    out_ppm = tmp_path / "out.ppm"
    out_rgba = tmp_path / "out.rgba"
    out_f16 = tmp_path / "out.f16"

    # Slide with HDR Gain Map enabled
    provia = RenderParams(
        stock="fuji_provia_100f",
        exposure_ev=0.25,
        hdr_enabled=True,
        hdr_specular_expand=0.8,
        hdr_headroom_stops=1.75,
        lens_filter=LensFilterParams(diffusion="bpm_1_8"),
    )
    args = build_vogel_runner_args(
        provia,
        defaults,
        input_rf32=in_rf32,
        out_sdr_ppm=out_ppm,
        out_sdr_rgba=out_rgba,
        out_hdr_f16=out_f16,
    )
    assert "--medium" in args and args[args.index("--medium") + 1] == "direct"
    assert "--gamut" in args and args[args.index("--gamut") + 1] == "p3"
    assert "--adapt-midgrey" in args and args[args.index("--adapt-midgrey") + 1] == "1"
    assert "--normalize-clear-base" in args and args[args.index("--normalize-clear-base") + 1] == "0"
    assert "--out-hdr-f16" in args
    assert args[args.index("--hdr-specular-expand") + 1] == "0.8"
    assert args[args.index("--hdr-headroom") + 1] == "1.75"
    assert "--bloom-sigma" in args
    assert float(args[args.index("--bloom") + 1]) > 0.0

    # B&W VC print with red 25 contrast filter
    hp5 = RenderParams(
        stock="ilford_hp5_plus",
        output_medium="vc_bw_multigrade",
        process_mode="push_2",
        lens_filter=LensFilterParams(bw_contrast="r25"),
        hdr_enabled=True,  # VC does not support HDR -> disabled
    )
    bw_args = build_vogel_runner_args(
        hp5,
        defaults,
        input_rf32=in_rf32,
        out_sdr_ppm=out_ppm,
        out_sdr_rgba=out_rgba,
        out_hdr_f16=out_f16,
    )
    assert bw_args[bw_args.index("--medium") + 1] == "vc"
    assert bw_args[bw_args.index("--gamut") + 1] == "srgb"
    assert bw_args[bw_args.index("--filter") + 1] == "r25"
    assert "--vc-magenta" in bw_args and "--vc-yellow" in bw_args
    assert "--out-hdr-f16" not in bw_args

    # Reject non-36mm format override
    bad_defaults = dict(defaults, film_format_mm=56.0)
    with pytest.raises(ValueError, match="36.0mm"):
        build_vogel_runner_args(provia, bad_defaults, input_rf32=in_rf32, out_sdr_ppm=out_ppm)


def test_pipeline_purity_ast_audit() -> None:
    """Verify zero custom pixel-math and lazy rawpy/numpy imports in modal_worker/pipeline.py."""
    source = (WORKER_DIR / "pipeline.py").read_text(encoding="utf-8")
    tree = ast.parse(source)
    defined_names = {
        node.name
        for node in ast.walk(tree)
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
    }
    assert FORBIDDEN_CUSTOM_MATH_SYMBOLS.isdisjoint(defined_names)

    # Top-level module imports must NOT pull in heavy rawpy/numpy/tifffile
    for node in tree.body:
        if isinstance(node, ast.Import):
            assert all(alias.name not in ("rawpy", "tifffile", "numpy") for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            assert node.module not in ("rawpy", "tifffile", "numpy")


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
        validate_dng_bytes(b"\xff\xd8\xff\xe0" + b"\x00" * 16)
    with pytest.raises(PayloadTooLargeError):
        validate_dng_bytes(b"II\x2a\x00" + b"\x00" * MAX_UPLOAD_BYTES)
    validate_dng_bytes(b"II\x2a\x00\x08\x00\x00\x00")
    validate_dng_bytes(b"MM\x00\x2a\x00\x00\x00\x08")


def test_cost_estimator_path_c_sanity() -> None:
    c_single = estimate_render_cost_usd(
        "cpu_16vcpu_vogel",
        compute_seconds=4.5,
        cold_start_seconds=3.0,
        scaledown_seconds=20.0,
        batch_size=1,
    )
    c_batch = estimate_render_cost_usd(
        "cpu_16vcpu_vogel",
        compute_seconds=4.5,
        cold_start_seconds=3.0,
        scaledown_seconds=20.0,
        batch_size=20,
    )
    assert 0.0 < c_batch < c_single < 0.01


def test_modal_app_guardrails_ast_audit() -> None:
    """Enforce Path C, agent.md §3 & ADR-057 hard constraints via AST inspection."""
    app_path = WORKER_DIR / "app.py"
    source = app_path.read_text(encoding="utf-8")
    tree = ast.parse(source)

    fastapi_endpoints = 0
    render_cpu_vals: list[float] = []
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
                assert "gpu" not in kw
                assert "region" not in kw
                assert "non_preemptible" not in kw
                assert "schedule" not in kw
                if "cpu" in kw and isinstance(kw["cpu"], ast.Constant):
                    render_cpu_vals.append(float(kw["cpu"].value))

    assert fastapi_endpoints == 2
    assert 8.0 in render_cpu_vals

    from modal_worker import app as modal_app_mod

    assert 15 <= modal_app_mod.SCALEDOWN_WINDOW_SECONDS <= 30
    assert 3 <= modal_app_mod.MAX_CONTAINERS <= 5
    assert modal_app_mod.TIMEOUT_SECONDS <= 120
    assert "version=2" in source
    assert "DUHDR_WRITE_XMP=ON" in source
    assert "DUHDR_WRITE_ISO=ON" in source


def test_render_job_request_validation() -> None:
    req = RenderJobRequest(
        job_id="job-abc123",
        staging_key="jobs/job-abc123/input.DNG",
        output_key="jobs/job-abc123/output.jpg",
        params=RenderParams(stock="kodak_portra_400"),
    )
    assert req.staging_key == "jobs/job-abc123/input.DNG"
    assert req.output_key == "jobs/job-abc123/output.jpg"
    assert req.keep_staged is False
    assert req.return_inline is False

    for bad_key in ("../etc/passwd.DNG", "sub/frame.DNG", "jobs/a/b/frame.DNG", "photo.jpg", ""):
        with pytest.raises(ValidationError):
            RenderJobRequest(
                job_id="job-abc123",
                staging_key=bad_key,
                output_key="job-abc123.jpg",
                params=RenderParams(stock="kodak_portra_400"),
            )

    for bad_out in ("../out.jpg", "sub/out.jpg", "jobs/a/b/out.jpg", "out.png", ""):
        with pytest.raises(ValidationError):
            RenderJobRequest(
                job_id="job-abc123",
                staging_key="job-abc123.DNG",
                output_key=bad_out,
                params=RenderParams(stock="kodak_portra_400"),
            )


def test_profile_hash_changes_with_medium_hdr_and_bw_filter() -> None:
    base = RenderParams(stock="fuji_provia_100f").profile_hash()
    hdr = RenderParams(stock="fuji_provia_100f", hdr_enabled=True).profile_hash()
    hdr_1p0 = RenderParams(
        stock="fuji_provia_100f", hdr_enabled=True, hdr_specular_expand=1.0
    ).profile_hash()
    assert len({base, hdr, hdr_1p0}) == 3

    p400_scan = RenderParams(stock="kodak_portra_400", output_medium="lab_scan").profile_hash()
    p400_endura = RenderParams(stock="kodak_portra_400", output_medium="endura_premier").profile_hash()
    assert p400_scan != p400_endura

    bw_none = RenderParams(stock="ilford_hp5_plus").profile_hash()
    bw_r25 = RenderParams(
        stock="ilford_hp5_plus", lens_filter=LensFilterParams(bw_contrast="r25")
    ).profile_hash()
    assert bw_none != bw_r25
