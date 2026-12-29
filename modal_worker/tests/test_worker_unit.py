"""Offline unit tests and architectural guardrail audits for Stage 0 modal_worker (negs base)."""

from __future__ import annotations

import ast
import io
import json
import math
from pathlib import Path

import pytest
from PIL import Image, ImageCms
from pydantic import ValidationError

from modal_worker.benchmark import build_calibration_cases
from modal_worker.pipeline import (
    CONTACT_MAX_LONG_EDGE,
    LOCKED_FILM_FORMAT_MM,
    MAX_UPLOAD_BYTES,
    InvalidDngError,
    PayloadTooLargeError,
    apply_mired_shift,
    build_spektrafilm_runtime_params,
    encode_srgb_jpeg,
    estimate_as_shot_kelvin_from_dng,
    load_calibration,
    resolve_paper_name,
    validate_dng_bytes,
)
from modal_worker.schema import (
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


def test_locked_thirty_nine_stocks_and_physical_param_validation() -> None:
    assert len(STOCK_CATALOG) == 39
    for stock_id in STOCK_CATALOG:
        p = RenderParams(stock=stock_id)  # type: ignore[arg-type]
        assert p.exposure_rating == "box"
        assert p.process_mode == "normal"
        assert p.lens_filter.diffusion == "none"
        assert p.lens_filter.color_temp == "none"
        assert p.exposure_ev == 0.0

    assert STOCK_CATALOG["kodak_vision3_250d"].upstream_name == "kodak_vision3_250d"
    assert STOCK_CATALOG["kodak_vision3_200t"].upstream_name == "kodak_vision3_200t"
    assert STOCK_CATALOG["kodak_vision3_500t"].upstream_name == "kodak_vision3_500t"
    assert STOCK_CATALOG["kodak_vision3_50d"].upstream_name == "kodak_vision3_50d"
    assert STOCK_CATALOG["cinestill_50d"].upstream_name == "kodak_vision3_50d"
    assert STOCK_CATALOG["cinestill_400d"].upstream_name == "cinestill_400d"
    assert STOCK_CATALOG["cinestill_800t"].upstream_name == "kodak_vision3_500t"
    assert STOCK_CATALOG["kodak_aerocolor_iv_2460"].upstream_name == "kodak_aerocolor_2460"
    assert STOCK_CATALOG["fuji_superia_xtra_400"].upstream_name == "fujifilm_xtra_400"
    assert STOCK_CATALOG["harman_phoenix_200"].upstream_name == "harman_phoenix_200"
    assert STOCK_CATALOG["ilford_hp5_plus"].is_bw is True
    assert STOCK_CATALOG["kodak_trix_400"].upstream_name == "kodak_trix400_d76_8min"
    assert STOCK_CATALOG["kodak_trix_400"].is_bw is True
    assert STOCK_CATALOG["kodak_double_x_5222"].upstream_name == "kodak_doublex"
    assert STOCK_CATALOG["kodak_double_x_5222"].is_bw is True
    assert STOCK_CATALOG["fuji_acros_100_ii"].upstream_name == "fujifilm_acros_100_ii"
    assert STOCK_CATALOG["fuji_acros_100_ii"].is_bw is True
    assert STOCK_CATALOG["fuji_velvia_100"].upstream_name == "fujifilm_velvia_100"
    assert STOCK_CATALOG["fuji_velvia_100f"].upstream_name == "fujifilm_velvia_100f"
    assert STOCK_CATALOG["fuji_provia_400x"].upstream_name == "fujifilm_provia_400x"
    assert STOCK_CATALOG["fuji_astia_100f"].upstream_name == "fujifilm_astia_100f"
    assert STOCK_CATALOG["kodak_kodachrome_64"].upstream_name == "kodak_kodachrome_64"
    assert STOCK_CATALOG["kodak_kodachrome_64"].process_group == "K-14"
    assert STOCK_CATALOG["kodak_kodacolor_100"].upstream_name == "kodak_kodacolor_100"
    assert STOCK_CATALOG["kodak_portra_400nc"].upstream_name == "kodak_portra_400nc"
    assert STOCK_CATALOG["kodak_portra_400vc"].upstream_name == "kodak_portra_400vc"
    assert STOCK_CATALOG["fuji_reala_ace"].upstream_name == "fujifilm_reala_ace"
    assert STOCK_CATALOG["fuji_pro_160ns"].upstream_name == "fujifilm_pro_160ns"
    assert STOCK_CATALOG["fuji_superia_1600"].upstream_name == "fujifilm_superia_1600"

    # Reversal films are locked to box speed, normal E-6/K-14, and scan_film=True
    for slide in (
        "fuji_provia_100f",
        "fuji_provia_400x",
        "kodak_ektachrome_e100",
        "kodak_kodachrome_64",
        "fuji_velvia_50",
        "fuji_velvia_100",
        "fuji_velvia_100f",
        "fuji_astia_100f",
    ):
        p = RenderParams(
            stock=slide,  # type: ignore[arg-type]
            exposure_rating="over_1",
            process_mode="push_2",
        )
        assert p.effective_scan_film() is True
        assert p.effective_exposure_rating() == "box"
        assert p.effective_process_mode() == "normal"

    # Negative films always use print paper (never scan_film)
    neg = RenderParams(
        stock="kodak_portra_160",
        exposure_rating="over_2_3",
        process_mode="push_1",
        lens_filter=LensFilterParams(color_temp="80a"),
    )
    assert neg.effective_scan_film() is False
    assert neg.effective_exposure_rating() == "over_2_3"
    assert neg.effective_process_mode() == "push_1"
    assert neg.effective_color_temp_filter() == "80a"

    # B&W negatives support overexposure rating and push processing, but disable color_temp filters
    bw_stocks = (
        "ilford_fp4_plus",
        "ilford_hp5_plus",
        "ilford_delta_3200",
        "kodak_tmax_100",
        "kodak_trix_400",
        "kodak_double_x_5222",
        "fuji_acros_100_ii",
    )
    for bw_id in bw_stocks:
        bw_meta = STOCK_CATALOG[bw_id]
        assert bw_meta.is_bw is True
        assert bw_meta.supports_overexposure_rating is True
        assert bw_meta.supports_push_process is True
        assert bw_meta.supports_color_temp_filter is False
        bw = RenderParams(
            stock=bw_id,  # type: ignore[arg-type]
            exposure_rating="over_1",
            process_mode="push_2",
            lens_filter=LensFilterParams(color_temp="85b"),
        )
        assert bw.effective_exposure_rating() == "over_1"
        assert bw.effective_process_mode() == "push_2"
        assert bw.effective_color_temp_filter() == "none"

    # Removed digital controls and out-of-bounds EV must be rejected
    with pytest.raises(ValidationError):
        RenderParams(stock="kodak_portra_160", exposure_ev=2.5)
    with pytest.raises(ValidationError):
        RenderParams(stock="unknown_film_999")  # type: ignore[arg-type]
    for removed_field in ("grain", "halation", "paper", "temp_shift", "tint_shift", "vignette"):
        with pytest.raises(ValidationError):
            RenderParams(stock="kodak_portra_160", **{removed_field: "foo"})  # type: ignore[arg-type]


def test_authentic_velvia_50_profile_and_no_custom_builder() -> None:
    assert not (WORKER_DIR / "build_velvia50_profile.py").exists()

    velvia_path = WORKER_DIR / "profiles" / "fujifilm_velvia_50.json"
    assert velvia_path.exists()
    data = json.loads(velvia_path.read_text(encoding="utf-8"))

    assert data["info"]["stock"] == "fujifilm_velvia_50"
    assert data["info"]["type"] == "positive"
    assert data["info"]["target_print"] is None
    assert data["metadata"]["approximate"] is False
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


def test_house_calibration_negs_stage0_baseline() -> None:
    cal = load_calibration()
    assert cal["version"] == "0.20.0-upstream-weak-halation"
    assert cal["film_format_mm"] == 36.0
    assert cal["raw_decode"]["wb_mode"] == "as_shot"
    assert cal["raw_decode"]["lens_correction_enabled"] is False
    assert cal["default_negative_paper"] == "kodak_portra_endura"
    assert cal["brand_default_papers"]["fuji"] == "fujifilm_crystal_archive_typeii"
    assert cal["negative_defaults"]["prep_exposure_ev"] == 0.85
    assert cal["negative_defaults"]["ae_prep_exposure_ev"] == 0.45
    assert cal["stock_prep_exposure_offsets_ev"] == {
        "fuji_pro_160ns": 0.15,
        "fuji_pro_400h": 0.15,
        "fuji_reala_ace": 0.15,
        "fuji_superia_xtra_400": 0.15,
        "fuji_superia_1600": 0.15,
        "fuji_c200": 0.15,
        "kodak_vision3_500t": 0.25,
        "kodak_vision3_200t": 0.25,
        "cinestill_800t": 0.25,
    }
    assert cal["negative_defaults"]["print_render"] == {"glare": {"active": False}}
    assert cal["negative_defaults"]["halation"] == {
        "active": True,
        "scatter_amount": 0.30,
        "scatter_spatial_scale": 1.0,
        "halation_amount": 0.0,
    }
    assert cal["negative_defaults"]["grain"] == {
        "micro_structure": [8.0, 350.0],
        "mult_usm_amount": 1.5,
    }
    assert cal["negative_defaults"]["scanner"]["white_correction"] is True
    assert cal["negative_defaults"]["scanner"]["black_correction"] is False
    assert cal["negative_defaults"]["scanner"]["chroma_noise_reduction"] == 0.0
    assert cal["negative_defaults"]["scanner"]["unsharp_mask"] == [0.7, 0.45]
    assert cal["negative_defaults"]["auto_exposure"] is False
    assert cal["negative_defaults"]["auto_exposure_method"] == "matrix"
    assert cal["positive_defaults"]["prep_exposure_ev"] == 0.20
    assert cal["positive_defaults"]["ae_prep_exposure_ev"] == -0.05
    assert cal["positive_defaults"]["auto_exposure_method"] == "matrix"
    assert cal["positive_defaults"]["post"] == {
        "brightness": 24.0,
        "contrast": 10.0,
        "whites": 18.0,
        "blacks": -2.0,
        "saturation": 0.0,
    }
    assert cal["positive_defaults"]["grain"] == {
        "micro_structure": [8.0, 600.0],
        "mult_usm_amount": 1.5,
    }
    assert cal["exposure_rating_print_lift_ev"] == {
        "box": 0.0,
        "over_2_3": 0.0,
        "over_1": 0.0,
    }
    assert cal["positive_defaults"]["halation"] == {
        "active": True,
        "scatter_amount": 0.30,
        "scatter_spatial_scale": 1.0,
        "halation_amount": 0.0,
    }
    assert cal["positive_defaults"]["glare"]["active"] is False
    assert cal["positive_defaults"]["auto_exposure"] is False
    assert cal["positive_defaults"]["scanner"]["white_correction"] is True
    assert cal["positive_defaults"]["scanner"]["black_correction"] is False
    assert cal["positive_defaults"]["scanner"]["chroma_noise_reduction"] == 0.0
    assert cal["positive_defaults"]["scanner"]["unsharp_mask"] == [0.7, 0.45]
    assert cal["stock_rms_granularity"]["kodak_ektar_100"] == [4.0, 4.0, 4.0]
    assert cal["stock_rms_granularity"]["kodak_portra_160"] == [3.5, 3.5, 3.5]
    assert cal["stock_rms_granularity"]["kodak_portra_400"] == [4.5, 4.5, 4.5]
    assert cal["stock_rms_granularity"]["fuji_pro_400h"] == [4.0, 4.0, 4.0]
    assert cal["stock_rms_granularity"]["fuji_superia_xtra_400"] == [4.0, 4.0, 4.0]
    assert cal["stock_rms_granularity"]["fuji_c200"] == [4.0, 4.0, 4.0]
    assert cal["stock_rms_granularity"]["kodak_gold_200"] == [5.0, 5.0, 5.0]
    assert cal["stock_rms_granularity"]["kodak_portra_800"] == [6.0, 6.0, 6.0]
    assert cal["stock_rms_granularity"]["kodak_ultramax_400"] == [6.0, 6.0, 6.0]
    assert cal["stock_rms_granularity"]["kodak_aerocolor_iv_2460"] == [8.5, 8.5, 8.5]
    assert cal["stock_rms_granularity"]["harman_phoenix_200"] == [9.5, 9.5, 9.5]
    assert cal["stock_rms_granularity"]["cinestill_50d"] == [7.0, 7.0, 12.0]
    assert cal["stock_rms_granularity"]["cinestill_400d"] == [10.0, 11.0, 18.0]
    assert cal["stock_rms_granularity"]["fuji_velvia_100"] == [8.0, 8.0, 8.0]
    assert cal["stock_rms_granularity"]["fuji_velvia_100f"] == [8.0, 8.0, 8.0]
    assert cal["stock_rms_granularity"]["fuji_provia_400x"] == [11.0, 11.0, 11.0]
    assert cal["stock_rms_granularity"]["fuji_astia_100f"] == [7.0, 7.0, 7.0]
    assert cal["stock_rms_granularity"]["kodak_kodachrome_64"] == [10.0, 10.0, 10.0]
    assert cal["stock_rms_granularity"]["kodak_kodacolor_100"] == [5.0, 5.0, 5.0]
    assert cal["stock_rms_granularity"]["kodak_portra_400nc"] == [4.5, 4.5, 4.5]
    assert cal["stock_rms_granularity"]["kodak_portra_400vc"] == [4.5, 4.5, 4.5]
    assert cal["stock_rms_granularity"]["fuji_reala_ace"] == [4.0, 4.0, 4.0]
    assert cal["stock_rms_granularity"]["fuji_pro_160ns"] == [3.0, 3.0, 3.0]
    assert cal["stock_rms_granularity"]["fuji_superia_1600"] == [7.0, 7.0, 7.0]
    assert cal["process_mode_presets"]["push_2"]["gamma_factor"] == 1.30
    assert cal["process_mode_presets"]["push_2"]["rms_scale"] == 1.50
    assert set(cal["stock_film_render_overrides"].keys()) == {
        "cinestill_50d",
        "cinestill_400d",
        "cinestill_800t",
        "harman_phoenix_200",
        "kodak_aerocolor_iv_2460",
        "fuji_velvia_50",
        "fuji_astia_100f",
        "kodak_kodachrome_64",
        "kodak_kodacolor_100",
        "kodak_gold_200",
        "kodak_ultramax_400",
        "fuji_pro_160ns",
        "fuji_reala_ace",
        "fuji_superia_xtra_400",
        "fuji_superia_1600",
        "fuji_c200",
    }

    # Per-stock and brand-matched paper resolution
    assert resolve_paper_name(RenderParams(stock="fuji_velvia_50"), cal) is None
    assert resolve_paper_name(RenderParams(stock="kodak_kodachrome_64"), cal) is None
    assert resolve_paper_name(RenderParams(stock="fuji_reala_ace"), cal) == "fujifilm_crystal_archive_typeii"
    assert resolve_paper_name(RenderParams(stock="fuji_pro_160ns"), cal) == "fujifilm_crystal_archive_typeii"
    assert resolve_paper_name(RenderParams(stock="fuji_superia_1600"), cal) == "fujifilm_crystal_archive_typeii"
    assert resolve_paper_name(RenderParams(stock="kodak_kodacolor_100"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="kodak_portra_400nc"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="kodak_portra_400vc"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="kodak_portra_160"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="kodak_gold_200"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="kodak_portra_800"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="kodak_ultramax_400"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="kodak_aerocolor_iv_2460"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="fuji_pro_400h"), cal) == "fujifilm_crystal_archive_typeii"
    assert resolve_paper_name(RenderParams(stock="fuji_superia_xtra_400"), cal) == "fujifilm_crystal_archive_typeii"
    assert resolve_paper_name(RenderParams(stock="fuji_c200"), cal) == "fujifilm_crystal_archive_typeii"
    assert resolve_paper_name(RenderParams(stock="harman_phoenix_200"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="cinestill_50d"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="cinestill_400d"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="cinestill_800t"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="kodak_vision3_250d"), cal) == "kodak_2383"
    assert resolve_paper_name(RenderParams(stock="kodak_vision3_200t"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="kodak_vision3_500t"), cal) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="kodak_vision3_50d"), cal) == "kodak_2383"
    assert resolve_paper_name(RenderParams(stock="ilford_fp4_plus"), cal) == "ilford_mgrc_deluxe_grade2"
    assert resolve_paper_name(RenderParams(stock="ilford_hp5_plus"), cal) == "ilford_mgrc_deluxe_grade2"
    assert resolve_paper_name(RenderParams(stock="ilford_delta_3200"), cal) == "ilford_mgrc_deluxe_grade2"
    assert resolve_paper_name(RenderParams(stock="kodak_tmax_100"), cal) == "ilford_mgrc_deluxe_grade2"
    assert resolve_paper_name(RenderParams(stock="kodak_trix_400"), cal) == "ilford_mgrc_deluxe_grade2"
    assert resolve_paper_name(RenderParams(stock="kodak_double_x_5222"), cal) == "ilford_mgrc_deluxe_grade2"
    assert resolve_paper_name(RenderParams(stock="fuji_acros_100_ii"), cal) == "ilford_mgrc_deluxe_grade2"

    # Brand fallback when stock_default_papers entry is omitted
    assert cal["brand_default_papers"]["fuji"] == "fujifilm_crystal_archive_typeii"
    cal_no_stock_override = load_calibration()
    cal_no_stock_override["stock_default_papers"] = {}
    assert resolve_paper_name(RenderParams(stock="kodak_portra_160"), cal_no_stock_override) == "kodak_portra_endura"
    assert resolve_paper_name(RenderParams(stock="fuji_pro_400h"), cal_no_stock_override) == "fujifilm_crystal_archive_typeii"
    assert resolve_paper_name(RenderParams(stock="ilford_hp5_plus"), cal_no_stock_override) == "ilford_mgrc_deluxe_grade2"
    assert resolve_paper_name(RenderParams(stock="harman_phoenix_200"), cal_no_stock_override) == "kodak_portra_endura"

    merged = load_calibration(overrides={"raw_decode": {"wb_mode": "daylight"}})
    assert merged["raw_decode"]["wb_mode"] == "daylight"
    assert merged["raw_decode"]["color_temp_filter_wb"]["80a"]["temperature"] == 3200.0


def test_pipeline_purity_ast_audit() -> None:
    """Verify zero custom pixel-math or duplicate RAW decoding remains in modal_worker/pipeline.py."""
    source = (WORKER_DIR / "pipeline.py").read_text(encoding="utf-8")
    tree = ast.parse(source)
    defined_names = {
        node.name
        for node in ast.walk(tree)
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
    }
    assert FORBIDDEN_CUSTOM_MATH_SYMBOLS.isdisjoint(defined_names)

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            assert all(alias.name not in ("rawpy", "tifffile", "numpy") for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            assert node.module not in ("rawpy", "tifffile", "numpy")


def test_build_spektrafilm_runtime_params_negs_mapping() -> None:
    cal = load_calibration()

    # Normal negative applies calibrated Stage 2G prep_exposure_ev, print_render.glare=False, white_correction=True, and contact CNR=0.0
    neg_norm = RenderParams(stock="kodak_portra_160", output_mode="contact")
    rt_norm = build_spektrafilm_runtime_params(neg_norm, cal)
    assert rt_norm["prep"] == {"exposure_ev": 0.85}
    assert rt_norm["camera"]["auto_exposure_method"] == "matrix"
    assert "post" not in rt_norm
    assert rt_norm["print_render"] == {"glare": {"active": False}}
    assert rt_norm["io"]["raw_white_balance"]["mode"] == "as_shot"
    assert rt_norm["io"]["lens_correction"]["enabled"] is False
    assert rt_norm["io"]["photo_long_side_px"] == CONTACT_MAX_LONG_EDGE
    assert rt_norm["io"]["scan_film"] is False
    assert rt_norm["film_render"]["grain"] == {
        "active": True,
        "micro_structure": [8.0, 350.0],
        "mult_usm_amount": 1.5,
        "rms_granularity": [3.5, 3.5, 3.5],
    }
    assert rt_norm["film_render"]["density_curves_morph"] == {"active": False}
    assert rt_norm["scanner"] == {
        "white_correction": True,
        "black_correction": False,
        "chroma_noise_reduction": 0.0,
        "chroma_noise_radius_um": 40.0,
        "unsharp_mask": [0.7, 0.45],
    }

    # Negative overexposed +1 stop (0.0 EV print lift — pure shadow/shoulder shaping), +1 EV frame brightness, push_2, BPM 1/8, 80A filter, 24MP print
    neg_push = RenderParams(
        stock="kodak_portra_400",
        exposure_rating="over_1",
        process_mode="push_2",
        lens_filter=LensFilterParams(diffusion="bpm_1_8", color_temp="80a"),
        exposure_ev=1.0,
        output_mode="print",
    )
    rt_push = build_spektrafilm_runtime_params(neg_push, cal)
    assert rt_push["prep"] == {"exposure_ev": 0.85}
    assert rt_push["print_render"] == {"glare": {"active": False}}
    assert rt_push["camera"]["film_format_mm"] == LOCKED_FILM_FORMAT_MM
    assert rt_push["camera"]["exposure_compensation_ev"] == 1.0
    assert rt_push["camera"]["auto_exposure"] is False
    assert rt_push["camera"]["diffusion_filter"] == {
        "active": True,
        "filter_family": "black_pro_mist",
        "strength": 0.25,
    }
    assert rt_push["enlarger"]["print_exposure"] == pytest.approx(round(2.0 ** (-1.0), 6))
    assert rt_push["enlarger"]["print_exposure_compensation"] is True
    assert rt_push["enlarger"]["normalize_print_exposure"] is True
    assert rt_push["film_render"]["density_curves_morph"] == {
        "active": True,
        "gamma_factor": 1.30,
    }
    assert rt_push["film_render"]["grain"] == {
        "active": True,
        "micro_structure": [8.0, 350.0],
        "mult_usm_amount": 1.5,
        "rms_granularity": [6.75, 6.75, 6.75],
    }
    assert rt_push["film_render"]["halation"] == {
        "active": True,
        "scatter_amount": 0.30,
        "scatter_spatial_scale": 1.0,
        "halation_amount": 0.0,
    }
    # Relative Mired shift from default 5500K as-shot: +131 mireds -> ~3197K (cooler)
    assert rt_push["io"]["raw_white_balance"]["mode"] == "custom"
    assert rt_push["io"]["raw_white_balance"]["temperature"] == pytest.approx(3196.7, abs=5.0)
    assert rt_push["io"]["raw_white_balance"]["tint"] == 1.0
    assert "photo_long_side_px" not in rt_push["io"]
    assert rt_push["scanner"] == {
        "white_correction": True,
        "black_correction": False,
        "chroma_noise_reduction": 0.0,
        "chroma_noise_radius_um": 40.0,
        "unsharp_mask": [0.7, 0.45],
    }

    # Positive film locks out negative rating/push and forces scan_film=True
    provia = RenderParams(
        stock="fuji_provia_100f",
        exposure_rating="over_1",
        process_mode="push_2",
        lens_filter=LensFilterParams(color_temp="85b"),
        exposure_ev=-0.5,
        output_mode="contact",
    )
    rt_provia = build_spektrafilm_runtime_params(provia, cal, as_shot_kelvin=3200.0)
    assert rt_provia["prep"] == {"exposure_ev": 0.2}
    assert rt_provia["camera"]["auto_exposure_method"] == "matrix"
    assert rt_provia["post"] == {
        "brightness": 24.0,
        "contrast": 10.0,
        "whites": 18.0,
        "blacks": -2.0,
        "saturation": 0.0,
    }
    assert rt_provia["print_render"] == {}
    assert rt_provia["io"]["scan_film"] is True
    # Relative Mired shift from 3200K tungsten: -131 mireds -> ~5509K (warmer than 3200K)
    assert rt_provia["io"]["raw_white_balance"]["mode"] == "custom"
    assert rt_provia["io"]["raw_white_balance"]["temperature"] > 5000.0
    assert rt_provia["io"]["raw_white_balance"]["tint"] == 1.0
    assert rt_provia["camera"]["exposure_compensation_ev"] == -0.5
    assert rt_provia["camera"]["auto_exposure"] is False
    assert rt_provia["enlarger"] == {}
    assert rt_provia["scanner"]["white_correction"] is True
    assert rt_provia["scanner"]["black_correction"] is False
    assert rt_provia["scanner"]["chroma_noise_reduction"] == 0.0
    assert rt_provia["scanner"]["unsharp_mask"] == [0.7, 0.45]
    assert rt_provia["film_render"]["density_curves_morph"] == {"active": False}
    assert rt_provia["film_render"]["grain"] == {
        "active": True,
        "micro_structure": [8.0, 600.0],
        "mult_usm_amount": 1.5,
        "rms_granularity": [8.0, 8.0, 8.0],
    }
    assert rt_provia["film_render"]["glare"]["active"] is False
    assert rt_provia["film_render"]["halation"] == {
        "active": True,
        "scatter_amount": 0.30,
        "scatter_spatial_scale": 1.0,
        "halation_amount": 0.0,
    }

    # Reject any non-36mm format override (ADR-006)
    bad_cal = load_calibration(overrides={"film_format_mm": 56.0})
    with pytest.raises(ValueError, match="36.0mm"):
        build_spektrafilm_runtime_params(neg_push, bad_cal)


def test_stage2f_all_27_stocks_push_granularity_and_halation_gatekeeping() -> None:
    cal = load_calibration()
    for stock_id, meta in STOCK_CATALOG.items():
        rms = cal["stock_rms_granularity"][stock_id]
        assert isinstance(rms, list) and len(rms) == 3
        assert all(float(v) > 0.0 for v in rms)
        rt_norm = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, process_mode="normal"),  # type: ignore[arg-type]
            cal,
        )
        g0 = rt_norm["film_render"]["grain"]["rms_granularity"]
        assert g0 == [round(float(v), 3) for v in rms]
        if not meta.is_positive:
            rt_p1 = build_spektrafilm_runtime_params(
                RenderParams(stock=stock_id, process_mode="push_1"),  # type: ignore[arg-type]
                cal,
            )
            rt_p2 = build_spektrafilm_runtime_params(
                RenderParams(stock=stock_id, process_mode="push_2"),  # type: ignore[arg-type]
                cal,
            )
            g1 = rt_p1["film_render"]["grain"]["rms_granularity"]
            g2 = rt_p2["film_render"]["grain"]["rms_granularity"]
            for base_v, v0, v1, v2 in zip(rms, g0, g1, g2):
                assert v0 == pytest.approx(base_v)
                assert v1 == pytest.approx(round(base_v * 1.25, 3))
                assert v2 == pytest.approx(round(base_v * 1.50, 3))
                assert v2 > v1 > v0

    # Strict datasheet grain ordering check (C-41 Kodak + Fuji + Harman)
    c41_ladder = [
        "kodak_portra_160",
        "kodak_ektar_100",
        "kodak_portra_400",
        "kodak_gold_200",
        "kodak_portra_800",
        "kodak_aerocolor_iv_2460",
        "harman_phoenix_200",
    ]
    ladder_vals = [cal["stock_rms_granularity"][s][0] for s in c41_ladder]
    assert ladder_vals == sorted(ladder_vals)
    assert len(set(ladder_vals)) == len(c41_ladder)

    # Fujifilm C-41 still negatives match official AF3-207U RMS = 4.0
    for fuji_neg in ("fuji_pro_400h", "fuji_superia_xtra_400", "fuji_c200"):
        assert cal["stock_rms_granularity"][fuji_neg] == [4.0, 4.0, 4.0]

    # Three-channel asymmetric cinema grain preserved under PUSH (incl. 400D aligned to 250D)
    v250_p1 = build_spektrafilm_runtime_params(
        RenderParams(stock="kodak_vision3_250d", process_mode="push_1"),
        cal,
    )
    assert v250_p1["film_render"]["grain"]["rms_granularity"] == [12.5, 13.75, 22.5]

    cs400_p1 = build_spektrafilm_runtime_params(
        RenderParams(stock="cinestill_400d", process_mode="push_1"),
        cal,
    )
    assert cs400_p1["film_render"]["grain"]["rms_granularity"] == [12.5, 13.75, 22.5]

    trix_p1 = build_spektrafilm_runtime_params(
        RenderParams(stock="kodak_trix_400", process_mode="push_1"),
        cal,
    )
    assert trix_p1["film_render"]["grain"]["rms_granularity"] == [21.25, 21.25, 21.25]

    # Stage 2N/2R/ADR-055/ADR-056 regression: all 39 stocks inherit scatter_amount=0.30 @ 1.0,
    # and back-reflection halation enables the 3 un-remjet CineStill + 13 upstream weak-AHU stocks at 1.0
    # while keeping all 23 strong-AHU stocks at 0.0
    expected_halation = {
        "cinestill_50d": 1.0,
        "cinestill_400d": 1.0,
        "cinestill_800t": 1.0,
        "harman_phoenix_200": 1.0,
        "kodak_aerocolor_iv_2460": 1.0,
        "fuji_velvia_50": 1.0,
        "fuji_astia_100f": 1.0,
        "kodak_kodachrome_64": 1.0,
        "kodak_kodacolor_100": 1.0,
        "kodak_gold_200": 1.0,
        "kodak_ultramax_400": 1.0,
        "fuji_pro_160ns": 1.0,
        "fuji_reala_ace": 1.0,
        "fuji_superia_xtra_400": 1.0,
        "fuji_superia_1600": 1.0,
        "fuji_c200": 1.0,
    }
    for stock_id in STOCK_CATALOG:
        rt = build_spektrafilm_runtime_params(RenderParams(stock=stock_id), cal)  # type: ignore[arg-type]
        hal = rt["film_render"]["halation"]
        assert hal["active"] is True
        assert hal["scatter_amount"] == 0.30, stock_id
        assert hal["scatter_spatial_scale"] == 1.0, stock_id
        assert hal["halation_amount"] == expected_halation.get(stock_id, 0.0), stock_id


def test_stage2o_dye_cloud_clumping_usm_and_e6_lightbox_baseline() -> None:
    cal = load_calibration()
    pos_stocks = {
        "fuji_provia_100f",
        "fuji_provia_400x",
        "kodak_ektachrome_e100",
        "kodak_kodachrome_64",
        "fuji_velvia_50",
        "fuji_velvia_100",
        "fuji_velvia_100f",
        "fuji_astia_100f",
    }
    assert len(STOCK_CATALOG) == 39
    for stock_id, meta in STOCK_CATALOG.items():
        rt = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, output_mode="print"),  # type: ignore[arg-type]
            cal,
        )
        gr = rt["film_render"]["grain"]
        sc = rt["scanner"]
        assert gr["mult_usm_amount"] == 1.5, stock_id
        assert sc["unsharp_mask"] == [0.7, 0.45], stock_id
        assert sc["white_correction"] is True, stock_id
        if stock_id in pos_stocks:
            assert meta.is_positive is True, stock_id
            assert rt["prep"]["exposure_ev"] == 0.2, stock_id
            assert rt["camera"]["auto_exposure_method"] == "matrix", stock_id
            assert rt["post"]["brightness"] == 24.0, stock_id
            assert gr["micro_structure"] == [8.0, 600.0], stock_id
        else:
            assert meta.is_positive is False, stock_id
            assert rt["camera"]["auto_exposure_method"] == "matrix", stock_id
            assert "post" not in rt, stock_id
            assert gr["micro_structure"] == [8.0, 350.0], stock_id


def test_scanner_chroma_noise_reduction_defaults_and_stock_overrides() -> None:
    cal = load_calibration()
    # Contact previews ALWAYS force chroma_noise_reduction = 0.0 across all stocks
    for stock_id in STOCK_CATALOG:
        rt_contact = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, output_mode="contact"),  # type: ignore[arg-type]
            cal,
        )
        assert rt_contact["scanner"]["chroma_noise_reduction"] == 0.0

    # 24MP Print: ONLY the 7 asymmetric cinema stocks keep CNR = 65.0; all other 22 stocks use native CNR = 0.0
    cinema_cnr_stocks = {
        "cinestill_50d",
        "cinestill_400d",
        "cinestill_800t",
        "kodak_vision3_50d",
        "kodak_vision3_200t",
        "kodak_vision3_250d",
        "kodak_vision3_500t",
    }
    for stock_id in STOCK_CATALOG:
        rt_print = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, output_mode="print"),  # type: ignore[arg-type]
            cal,
        )
        expected_cnr = 65.0 if stock_id in cinema_cnr_stocks else 0.0
        assert rt_print["scanner"]["chroma_noise_reduction"] == expected_cnr, stock_id
        assert rt_print["scanner"]["chroma_noise_radius_um"] == 40.0


def test_calibration_suites_construct_cleanly() -> None:
    cases = build_calibration_cases("all")
    suites = {c.suite for c in cases}
    assert suites == {"wb", "slide", "paper", "process"}
    assert len(cases) >= 20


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


def test_cost_estimator_sanity() -> None:
    c_single = estimate_render_cost_usd(
        "gpu_t4_cuda", compute_seconds=4.0, cold_start_seconds=3.0, scaledown_seconds=20.0, batch_size=1
    )
    c_batch = estimate_render_cost_usd(
        "gpu_t4_cuda", compute_seconds=4.0, cold_start_seconds=3.0, scaledown_seconds=20.0, batch_size=20
    )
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
    assert "version=2" in source


def test_color_temp_mired_direction_consistency() -> None:
    """80A/80B must always cool and 85/85B must always warm relative to any as_shot Kelvin."""
    cal = load_calibration()
    for base_k in (3200.0, 5500.0, 8000.0):
        temps = {}
        for filt in ("80a", "80b", "85", "85b"):
            rt = build_spektrafilm_runtime_params(
                RenderParams(
                    stock="kodak_portra_400",
                    lens_filter=LensFilterParams(color_temp=filt),  # type: ignore[arg-type]
                ),
                cal,
                as_shot_kelvin=base_k,
            )
            temps[filt] = rt["io"]["raw_white_balance"]["temperature"]
        assert temps["80a"] < temps["80b"] < base_k < temps["85"]
        if base_k <= 5500.0:
            assert temps["85"] < temps["85b"]
        else:
            assert temps["85"] <= temps["85b"]

    assert apply_mired_shift(5500.0, 0.0) == 5500.0
    import struct

    def _dng_with_neutral(
        r_num: int, r_den: int, g_num: int, g_den: int, b_num: int, b_den: int
    ) -> bytes:
        ifd0_off = 8
        val_off = 8 + 2 + 12 + 4
        ifd0 = (
            struct.pack("<HHHI", 1, 0xC628, 5, 3)
            + struct.pack("<I", val_off)
            + struct.pack("<I", 0)
        )
        vals = struct.pack("<6I", r_num, r_den, g_num, g_den, b_num, b_den)
        return b"II\x2a\x00" + struct.pack("<I", ifd0_off) + ifd0 + vals

    warm_k = estimate_as_shot_kelvin_from_dng(_dng_with_neutral(900, 1000, 1000, 1000, 450, 1000))
    cool_k = estimate_as_shot_kelvin_from_dng(_dng_with_neutral(450, 1000, 1000, 1000, 900, 1000))
    assert warm_k < 5500.0 < cool_k


def test_render_job_request_validation() -> None:
    req = RenderJobRequest(
        job_id="bench-abc123",
        staging_key="jobs/bench-abc123/input.DNG",
        output_key="jobs/bench-abc123/output.jpg",
        params=RenderParams(stock="kodak_portra_160"),
    )
    assert req.staging_key == "jobs/bench-abc123/input.DNG"
    assert req.output_key == "jobs/bench-abc123/output.jpg"
    assert req.keep_staged is False
    assert req.return_inline is False

    req_inline = RenderJobRequest(
        job_id="bench-abc124",
        staging_key="jobs/bench-abc124/input.DNG",
        output_key="jobs/bench-abc124/output.jpg",
        params=RenderParams(stock="kodak_portra_160"),
        return_inline=True,
    )
    assert req_inline.return_inline is True

    for bad_key in ("../etc/passwd.DNG", "sub/frame.DNG", "jobs/a/b/frame.DNG", "photo.jpg", ""):
        with pytest.raises(ValidationError):
            RenderJobRequest(
                job_id="bench-abc123",
                staging_key=bad_key,
                output_key="bench-abc123.jpg",
                params=RenderParams(stock="kodak_portra_160"),
            )

    for bad_out in ("../out.jpg", "sub/out.jpg", "jobs/a/b/out.jpg", "out.png", ""):
        with pytest.raises(ValidationError):
            RenderJobRequest(
                job_id="bench-abc123",
                staging_key="bench-abc123.DNG",
                output_key=bad_out,
                params=RenderParams(stock="kodak_portra_160"),
            )


def test_stage2g_prep_print_render_and_rating_lift_hooks() -> None:
    cal_default = load_calibration()
    rt_def = build_spektrafilm_runtime_params(
        RenderParams(stock="kodak_portra_400", exposure_rating="over_2_3"),
        cal_default,
    )
    assert rt_def["prep"] == {"exposure_ev": 0.85}
    assert rt_def["print_render"] == {"glare": {"active": False}}
    assert rt_def["scanner"]["white_correction"] is True
    assert rt_def["scanner"]["black_correction"] is False
    assert rt_def["enlarger"]["print_exposure"] == pytest.approx(1.0)

    rt_pos_def = build_spektrafilm_runtime_params(RenderParams(stock="fuji_provia_100f"), cal_default)
    assert rt_pos_def["prep"] == {"exposure_ev": 0.2}
    assert rt_pos_def["print_render"] == {}

    cal_over = load_calibration(
        overrides={
            "negative_defaults": {
                "prep_exposure_ev": 1.05,
                "grain_blur": 0.55,
                "print_render": {"glare": {"active": True}},
                "scanner": {"white_correction": False},
            },
            "positive_defaults": {
                "prep_exposure_ev": 0.45,
            },
            "exposure_rating_print_lift_ev": {"over_2_3": 0.30},
        }
    )
    rt_neg = build_spektrafilm_runtime_params(
        RenderParams(
            stock="kodak_portra_400",
            exposure_rating="over_2_3",
            output_mode="print",
        ),
        cal_over,
    )
    assert rt_neg["prep"] == {"exposure_ev": 1.05}
    assert rt_neg["print_render"] == {"glare": {"active": True}}
    assert rt_neg["scanner"]["white_correction"] is False
    assert rt_neg["film_render"]["grain"]["blur"] == 0.55
    assert rt_neg["enlarger"]["print_exposure"] == pytest.approx(round(2.0 ** (-0.30), 6))

    rt_pos = build_spektrafilm_runtime_params(
        RenderParams(stock="fuji_provia_100f", output_mode="contact"),
        cal_over,
    )
    assert rt_pos["prep"] == {"exposure_ev": 0.45}
    assert rt_pos["print_render"] == {}

    for fuji_stock in ("fuji_pro_400h", "fuji_superia_xtra_400", "fuji_c200"):
        rt_fuji = build_spektrafilm_runtime_params(
            RenderParams(stock=fuji_stock, output_mode="print"),  # type: ignore[arg-type]
            cal_default,
        )
        assert rt_fuji["prep"] == {"exposure_ev": 1.0}

    for cine_t_stock in ("kodak_vision3_500t", "kodak_vision3_200t", "cinestill_800t"):
        rt_cine_t = build_spektrafilm_runtime_params(
            RenderParams(stock=cine_t_stock, output_mode="print"),  # type: ignore[arg-type]
            cal_default,
        )
        assert rt_cine_t["prep"] == {"exposure_ev": 1.1}

    for unchanged_stock in ("kodak_vision3_50d", "kodak_vision3_250d"):
        rt_base = build_spektrafilm_runtime_params(
            RenderParams(stock=unchanged_stock, output_mode="print"),  # type: ignore[arg-type]
            cal_default,
        )
        assert rt_base["prep"] == {"exposure_ev": 0.85}


def test_stage2r_tungsten_wb_halation_bc_gamma_and_ae_compat() -> None:
    from modal_worker import WORKER_VERSION

    assert WORKER_VERSION == "0.16.0"
    cal = load_calibration()
    cal_ae = load_calibration(
        overrides={
            "negative_defaults": {"auto_exposure": True},
            "positive_defaults": {"auto_exposure": True},
        }
    )
    tungsten_stocks = {"cinestill_800t", "kodak_vision3_500t", "kodak_vision3_200t"}

    for stock_id in STOCK_CATALOG:
        rt_contact = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, output_mode="contact"),  # type: ignore[arg-type]
            cal,
        )
        rt_print = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, output_mode="print"),  # type: ignore[arg-type]
            cal,
        )
        if stock_id in tungsten_stocks:
            assert rt_print["io"]["raw_white_balance"]["mode"] == "tungsten", stock_id
            assert rt_contact["io"]["raw_white_balance"]["mode"] == "tungsten", stock_id
            assert rt_contact["scanner"]["black_correction"] is True, stock_id
            assert rt_contact["scanner"]["black_level"] == 0.01, stock_id
            assert rt_contact["scanner"]["chroma_noise_reduction"] == 0.0, stock_id
            assert rt_print["scanner"]["black_correction"] is True, stock_id
            assert rt_print["scanner"]["black_level"] == 0.01, stock_id
            assert rt_print["scanner"]["chroma_noise_reduction"] == 65.0, stock_id
        else:
            assert rt_print["io"]["raw_white_balance"]["mode"] == "as_shot", stock_id
            assert rt_print["scanner"]["black_correction"] is False, stock_id

    # Explicit color_temp filter still overrides stock tungsten WB via mired shift
    rt_filtered = build_spektrafilm_runtime_params(
        RenderParams(
            stock="kodak_vision3_500t",
            lens_filter=LensFilterParams(color_temp="85b"),
            output_mode="print",
        ),
        cal,
        as_shot_kelvin=5500.0,
    )
    assert rt_filtered["io"]["raw_white_balance"]["mode"] == "custom"

    # CineStill 50D uses explicit negs native still_no preset (overrides Vision3 50D strong AHU)
    rt_50d = build_spektrafilm_runtime_params(
        RenderParams(stock="cinestill_50d", output_mode="print"), cal
    )
    assert rt_50d["film_render"]["halation"] == {
        "active": True,
        "scatter_amount": 0.30,
        "scatter_spatial_scale": 1.0,
        "halation_amount": 1.0,
        "halation_strength": [0.3, 0.1, 0.015],
        "halation_first_sigma_um": [65.0, 65.0, 65.0],
    }

    # CineStill 800T (ADR-055 Option C3): 5219 base + crisp highlight-driven red halation; Vision3 500T/200T stay remjet-protected (0.0)
    rt_800t = build_spektrafilm_runtime_params(
        RenderParams(stock="cinestill_800t", output_mode="print"), cal
    )
    assert rt_800t["film_render"]["halation"] == {
        "active": True,
        "scatter_amount": 0.30,
        "scatter_spatial_scale": 1.0,
        "halation_amount": 1.0,
        "halation_strength": [0.22, 0.015, 0.0],
        "halation_first_sigma_um": [115.0, 75.0, 65.0],
        "halation_renormalize": True,
        "boost_ev": 2.6,
        "boost_range": 0.35,
        "protect_ev": 2.5,
    }
    assert rt_800t["film_render"]["density_curves_morph"] == {
        "active": True,
        "gamma_factor": 1.15,
    }
    rt_800t_p1 = build_spektrafilm_runtime_params(
        RenderParams(stock="cinestill_800t", process_mode="push_1", output_mode="print"),
        cal,
    )
    assert rt_800t_p1["film_render"]["density_curves_morph"] == {
        "active": True,
        "gamma_factor": 1.3225,
    }

    # Multiplicative base_gamma stacking & AE=ON compatibility (ADR-037: unified +0.45 EV, zero offset)
    for stock_id in ("kodak_vision3_500t", "kodak_vision3_200t"):
        rt_n = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, process_mode="normal", output_mode="print"),  # type: ignore[arg-type]
            cal,
        )
        rt_p1 = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, process_mode="push_1", output_mode="print"),  # type: ignore[arg-type]
            cal,
        )
        rt_p2 = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, process_mode="push_2", output_mode="print"),  # type: ignore[arg-type]
            cal,
        )
        rt_ae = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, process_mode="normal", output_mode="print"),  # type: ignore[arg-type]
            cal_ae,
        )
        assert rt_n["film_render"]["halation"]["halation_amount"] == 0.0, stock_id
        assert rt_n["film_render"]["density_curves_morph"] == {
            "active": True,
            "gamma_factor": 1.15,
        }
        assert rt_p1["film_render"]["density_curves_morph"] == {
            "active": True,
            "gamma_factor": 1.3225,
        }
        assert rt_p2["film_render"]["density_curves_morph"] == {
            "active": True,
            "gamma_factor": 1.495,
        }
        assert rt_ae["camera"]["auto_exposure"] is True, stock_id
        assert rt_ae["prep"] == {"exposure_ev": 0.45}, stock_id
        assert rt_ae["io"]["raw_white_balance"]["mode"] == "tungsten", stock_id
        assert rt_ae["scanner"]["black_correction"] is True, stock_id
        assert rt_ae["film_render"]["density_curves_morph"] == {
            "active": True,
            "gamma_factor": 1.15,
        }


def test_stage2q_ae_unified_prep_and_zero_print_lift() -> None:
    cal = load_calibration()
    cal_ae = load_calibration(
        overrides={
            "negative_defaults": {"auto_exposure": True},
            "positive_defaults": {"auto_exposure": True},
        }
    )

    # Under AE=True, all stocks use matrix metering (neg: +0.45 EV, pos: -0.05 EV + D50 lightbox post, zero per-stock offsets)
    for stock_id in (
        "kodak_portra_160",
        "fuji_pro_400h",
        "kodak_vision3_500t",
        "fuji_provia_100f",
    ):
        rt_ae = build_spektrafilm_runtime_params(
            RenderParams(stock=stock_id, output_mode="contact"),  # type: ignore[arg-type]
            cal_ae,
        )
        assert rt_ae["camera"]["auto_exposure"] is True
        assert rt_ae["camera"]["auto_exposure_method"] == "matrix"
        if stock_id == "fuji_provia_100f":
            assert rt_ae["prep"] == {"exposure_ev": -0.05}, stock_id
            assert rt_ae["post"] == {
                "brightness": 24.0,
                "contrast": 10.0,
                "whites": 18.0,
                "blacks": -2.0,
                "saturation": 0.0,
            }
        else:
            assert rt_ae["prep"] == {"exposure_ev": 0.45}, stock_id
            assert "post" not in rt_ae

    # Pure negative overexposure rating changes camera exposure compensation only (print_exposure stays 1.0)
    for rating, expected_ev in (("box", 0.0), ("over_2_3", 0.67), ("over_1", 1.0)):
        rt_rating_ae = build_spektrafilm_runtime_params(
            RenderParams(stock="kodak_portra_160", exposure_rating=rating),  # type: ignore[arg-type]
            cal_ae,
        )
        assert rt_rating_ae["camera"]["exposure_compensation_ev"] == expected_ev
        assert rt_rating_ae["enlarger"]["print_exposure"] == pytest.approx(1.0)

        rt_rating_man = build_spektrafilm_runtime_params(
            RenderParams(stock="kodak_portra_160", exposure_rating=rating),  # type: ignore[arg-type]
            cal,
        )
        assert rt_rating_man["camera"]["auto_exposure"] is False
        assert rt_rating_man["camera"]["exposure_compensation_ev"] == expected_ev
        assert rt_rating_man["enlarger"]["print_exposure"] == pytest.approx(1.0)

    # Under AE=False, negative Stage 2O prep baselines (0.85 / 1.0 / 1.1) stay intact; E-6 uses ADR-053 0.20 EV
    assert build_spektrafilm_runtime_params(RenderParams(stock="kodak_portra_160"), cal)["prep"] == {"exposure_ev": 0.85}
    assert build_spektrafilm_runtime_params(RenderParams(stock="fuji_pro_400h"), cal)["prep"] == {"exposure_ev": 1.0}
    assert build_spektrafilm_runtime_params(RenderParams(stock="kodak_vision3_500t"), cal)["prep"] == {"exposure_ev": 1.1}
    assert build_spektrafilm_runtime_params(RenderParams(stock="fuji_provia_100f"), cal)["prep"] == {"exposure_ev": 0.2}
