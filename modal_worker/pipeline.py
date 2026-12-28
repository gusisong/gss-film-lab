"""Stateless direct DNG -> noahhaasis/negs CLI orchestration and sRGB ICC verification."""

from __future__ import annotations

import functools
import io
import json
import struct
import subprocess
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from modal_worker import NEGS_COMMIT, WORKER_VERSION
from modal_worker.schema import RenderParams

if TYPE_CHECKING:
    from PIL import Image

MAX_UPLOAD_BYTES = 62_914_560  # 60 MiB hard limit
CONTACT_MAX_LONG_EDGE = 1200
CONTACT_JPEG_QUALITY = 88
PRINT_JPEG_QUALITY = 95
LOCKED_FILM_FORMAT_MM = 36.0

DEFAULT_CALIBRATION_PATH = (
    Path(__file__).resolve().parent / "profiles" / "house_calibration.json"
)


class PayloadTooLargeError(ValueError):
    """Raised when uploaded DNG exceeds 60 MiB."""


class InvalidDngError(ValueError):
    """Raised when uploaded bytes do not match a valid TIFF/DNG header."""


class RenderExecutionError(RuntimeError):
    """Raised when noahhaasis/negs spektrafilm-cli subprocess fails."""


@dataclass(frozen=True)
class RenderOutput:
    jpeg_bytes: bytes
    width: int
    height: int
    decode_seconds: float
    engine_seconds: float
    encode_seconds: float
    compute_seconds: float
    backend_used: str
    engine_version: str
    profile_hash: str
    engine_commit: str = NEGS_COMMIT


_TAG_AS_SHOT_NEUTRAL = 0xC628
_TAG_AS_SHOT_WHITE_XY = 0xC629


def estimate_as_shot_kelvin_from_dng(dng_bytes: bytes, fallback: float = 5500.0) -> float:
    """Estimate scene As-Shot Kelvin from TIFF IFD0 AsShotNeutral (0xC628) without heavy decoders."""
    if len(dng_bytes) < 16:
        return fallback
    magic = dng_bytes[:4]
    if magic == b"II\x2a\x00":
        endian = "<"
    elif magic == b"MM\x00\x2a":
        endian = ">"
    else:
        return fallback

    ifd0_off = struct.unpack(f"{endian}I", dng_bytes[4:8])[0]
    if ifd0_off <= 0 or ifd0_off + 2 > len(dng_bytes):
        return fallback
    num_entries = struct.unpack(f"{endian}H", dng_bytes[ifd0_off : ifd0_off + 2])[0]
    pos = ifd0_off + 2
    for _ in range(num_entries):
        if pos + 12 > len(dng_bytes):
            break
        tag_id, tag_type, count, val_off = struct.unpack(
            f"{endian}HHII", dng_bytes[pos : pos + 12]
        )
        pos += 12
        if (
            tag_id == _TAG_AS_SHOT_NEUTRAL
            and tag_type == 5
            and count == 3
            and val_off + 24 <= len(dng_bytes)
        ):
            vals = struct.unpack(f"{endian}6I", dng_bytes[val_off : val_off + 24])
            r_n = vals[0] / vals[1] if vals[1] else 0.0
            b_n = vals[4] / vals[5] if vals[5] else 0.0
            if r_n > 0.0 and b_n > 0.0:
                # AsShotNeutral is reciprocal camera neutral; warm scenes have higher R gain / lower B gain.
                rb_ratio = b_n / r_n
                est = 5500.0 * (rb_ratio**0.85)
                return round(max(2200.0, min(12000.0, est)), 1)
        elif (
            tag_id == _TAG_AS_SHOT_WHITE_XY
            and tag_type == 5
            and count == 2
            and val_off + 16 <= len(dng_bytes)
        ):
            vals = struct.unpack(f"{endian}4I", dng_bytes[val_off : val_off + 16])
            x = vals[0] / vals[1] if vals[1] else 0.0
            y = vals[2] / vals[3] if vals[3] else 0.0
            if 0.15 < x < 0.65 and 0.15 < y < 0.65:
                n = (x - 0.3320) / (0.1858 - y)
                cct = 449.0 * (n**3) + 3525.0 * (n**2) + 6823.3 * n + 5520.33
                return round(max(2200.0, min(12000.0, cct)), 1)
    return fallback


def apply_mired_shift(
    base_kelvin: float,
    mired_delta: float,
    *,
    min_k: float = 1800.0,
    max_k: float = 25000.0,
) -> float:
    """Shift WB Kelvin by relative Mired delta: +mired (80A/80B) cools, -mired (85/85B) warms."""
    clamped_base = max(min_k, min(max_k, float(base_kelvin)))
    if abs(mired_delta) < 1e-6:
        return round(clamped_base, 1)
    base_mired = 1_000_000.0 / clamped_base
    target_mired = max(1_000_000.0 / max_k, min(1_000_000.0 / min_k, base_mired + mired_delta))
    return round(1_000_000.0 / target_mired, 1)


def validate_dng_bytes(data: bytes, max_bytes: int = MAX_UPLOAD_BYTES) -> None:
    """Verify payload size <= 60 MiB and valid TIFF/DNG magic bytes."""
    if not data or len(data) < 8:
        raise InvalidDngError("Empty or truncated file; expected Leica M10 DNG.")
    if len(data) > max_bytes:
        raise PayloadTooLargeError(
            f"Upload size {len(data)} bytes exceeds {max_bytes} byte limit."
        )
    magic = data[:4]
    if magic not in (b"II\x2a\x00", b"MM\x00\x2a"):
        raise InvalidDngError(
            f"Invalid TIFF/DNG magic header {magic!r}; expected raw DNG."
        )


@functools.lru_cache(maxsize=1)
def get_srgb_icc_bytes() -> bytes:
    """Return standard sRGB ICC profile bytes for embedding in JPEGs (ADR-004)."""
    from PIL import ImageCms

    profile = ImageCms.createProfile("sRGB")
    return ImageCms.ImageCmsProfile(profile).tobytes()


def encode_srgb_jpeg(pil_image: Image.Image, quality: int = PRINT_JPEG_QUALITY) -> bytes:
    """Encode a PIL Image as sRGB JPEG with embedded ICC profile and 4:4:4 chroma."""
    rgb_img = pil_image.convert("RGB") if pil_image.mode != "RGB" else pil_image
    buf = io.BytesIO()
    rgb_img.save(
        buf,
        format="JPEG",
        quality=quality,
        subsampling=0,
        optimize=True,
        icc_profile=get_srgb_icc_bytes(),
    )
    return buf.getvalue()


def _deep_merge(base: dict[str, Any], overrides: dict[str, Any]) -> dict[str, Any]:
    """Recursively merge dict overrides into a copy of base for Stage 0 calibration."""
    merged: dict[str, Any] = {}
    for key, val in base.items():
        merged[key] = dict(val) if isinstance(val, dict) else val
    for key, val in overrides.items():
        if isinstance(val, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge(merged[key], val)
        else:
            merged[key] = val
    return merged


def load_calibration(
    calibration_path: str | Path | None = None,
    overrides: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Load house_calibration.json with optional Stage 0 runtime overrides."""
    path = Path(calibration_path) if calibration_path else DEFAULT_CALIBRATION_PATH
    cal = json.loads(path.read_text(encoding="utf-8"))
    if overrides:
        cal = _deep_merge(cal, overrides)
    return cal


def build_spektrafilm_runtime_params(
    params: RenderParams,
    calibration: dict[str, Any],
    *,
    as_shot_kelvin: float | None = None,
) -> dict[str, Any]:
    """Map the 5 physical darkroom controls + calibration to native noahhaasis/negs RuntimeParams."""
    configured_format = float(calibration.get("film_format_mm", LOCKED_FILM_FORMAT_MM))
    if abs(configured_format - LOCKED_FILM_FORMAT_MM) > 1e-6:
        raise ValueError(
            f"film_format_mm must be locked to {LOCKED_FILM_FORMAT_MM}mm (ADR-006), got {configured_format}"
        )

    is_positive = params.stock_meta().is_positive
    stock_offsets = calibration.get("stock_exposure_offsets_ev", {})
    stock_offset = float(stock_offsets.get(params.stock, 0.0))
    diffusion_cfg = dict(
        calibration["diffusion_filter_presets"][params.lens_filter.diffusion]
    )

    raw_decode = calibration.get("raw_decode", {})
    eff_color_temp = params.effective_color_temp_filter()
    mired_shifts = raw_decode.get("color_temp_filter_mired_shifts", {})
    filter_wb_map = raw_decode.get("color_temp_filter_wb", {})
    if eff_color_temp != "none" and eff_color_temp in mired_shifts:
        base_k = float(
            as_shot_kelvin
            if as_shot_kelvin is not None
            else raw_decode.get("as_shot_fallback_kelvin", 5500.0)
        )
        shifted_k = apply_mired_shift(
            base_k,
            float(mired_shifts[eff_color_temp]),
            min_k=float(raw_decode.get("wb_kelvin_min", 1800.0)),
            max_k=float(raw_decode.get("wb_kelvin_max", 25000.0)),
        )
        raw_wb: dict[str, Any] = {
            "mode": "custom",
            "temperature": shifted_k,
            "tint": 1.0,
        }
    elif eff_color_temp != "none" and isinstance(filter_wb_map.get(eff_color_temp), dict):
        raw_wb = dict(filter_wb_map[eff_color_temp])
    else:
        stock_wb = calibration.get("stock_raw_wb_overrides", {}).get(params.stock)
        if isinstance(stock_wb, dict) and stock_wb.get("mode"):
            raw_wb = {
                "mode": str(stock_wb["mode"]),
                "temperature": float(stock_wb.get("temperature", 5500.0)),
                "tint": float(stock_wb.get("tint", 1.0)),
            }
        else:
            raw_wb = {
                "mode": str(raw_decode.get("wb_mode", "as_shot")),
                "temperature": 5500.0,
                "tint": 1.0,
            }
    lens_correction = {
        "enabled": bool(raw_decode.get("lens_correction_enabled", False))
    }

    if not is_positive:
        neg_defaults = calibration["negative_defaults"]
        rating_ev = float(
            calibration["exposure_rating_ev"][params.effective_exposure_rating()]
        )
        rating_print_lift = float(
            calibration.get("exposure_rating_print_lift_ev", {}).get(
                params.effective_exposure_rating(), 0.0
            )
        )
        effective_print_ev = float(params.exposure_ev) + rating_print_lift
        auto_exposure = bool(neg_defaults.get("auto_exposure", False))
        if auto_exposure:
            prep_ev = float(
                neg_defaults.get(
                    "ae_prep_exposure_ev",
                    neg_defaults.get("prep_exposure_ev", 0.0),
                )
            )
        else:
            prep_ev = float(neg_defaults.get("prep_exposure_ev", 0.0)) + float(
                calibration.get("stock_prep_exposure_offsets_ev", {}).get(params.stock, 0.0)
            )
        process_cfg = calibration["process_mode_presets"][params.effective_process_mode()]

        camera_params: dict[str, Any] = {
            "exposure_compensation_ev": round(rating_ev + stock_offset, 4),
            "auto_exposure": auto_exposure,
            "auto_exposure_method": str(
                neg_defaults.get("auto_exposure_method", "center_weighted")
            ),
            "film_format_mm": LOCKED_FILM_FORMAT_MM,
            "diffusion_filter": diffusion_cfg,
        }
        enlarger_params: dict[str, Any] = {
            "print_exposure": round(2.0 ** (-effective_print_ev), 6),
            "print_exposure_compensation": bool(
                neg_defaults.get("print_exposure_compensation", True)
            ),
            "normalize_print_exposure": bool(
                neg_defaults.get("normalize_print_exposure", True)
            ),
        }

        enlarger_overrides = calibration.get("stock_enlarger_overrides", {}).get(params.stock)
        if isinstance(enlarger_overrides, dict):
            enlarger_params = _deep_merge(enlarger_params, enlarger_overrides)

        grain_cfg: dict[str, Any] = {"active": True}
        raw_default_grain = neg_defaults.get("grain")
        if isinstance(raw_default_grain, dict):
            grain_cfg = _deep_merge(grain_cfg, raw_default_grain)
        grain_blur = neg_defaults.get("grain_blur")
        if grain_blur is not None:
            grain_cfg["blur"] = float(grain_blur)
        raw_rms = calibration.get("stock_rms_granularity", {}).get(params.stock)
        rms_scale = float(process_cfg.get("rms_scale", 1.0))
        if raw_rms is not None:
            base_rms_rgb = (
                [float(v) for v in raw_rms]
                if isinstance(raw_rms, list) and len(raw_rms) == 3
                else [float(raw_rms)] * 3
            )
            grain_cfg["rms_granularity"] = [
                round(v * rms_scale, 3) for v in base_rms_rgb
            ]
        elif bool(process_cfg.get("morph_active", False)):
            grain_cfg["rms_granularity"] = [round(4.5 * rms_scale, 3)] * 3

        base_gamma = float(
            calibration.get("stock_base_gamma_factors", {}).get(params.stock, 1.0)
        )
        proc_gamma = float(process_cfg.get("gamma_factor", 1.0))
        effective_gamma = round(base_gamma * proc_gamma, 4)
        morph_active = (
            bool(process_cfg.get("morph_active", False))
            or abs(base_gamma - 1.0) > 1e-6
        )
        morph_cfg: dict[str, Any] = (
            {"active": True, "gamma_factor": effective_gamma}
            if morph_active
            else {"active": False}
        )

        film_render: dict[str, Any] = {
            "grain": grain_cfg,
            "density_curves_morph": morph_cfg,
            "halation": dict(neg_defaults.get("halation", {"active": False})),
        }
        raw_print_render = neg_defaults.get("print_render")
        print_render: dict[str, Any] = (
            _deep_merge({}, raw_print_render)
            if isinstance(raw_print_render, dict)
            else {}
        )
        print_render_overrides = calibration.get("stock_print_render_overrides", {}).get(
            params.stock
        )
        if isinstance(print_render_overrides, dict):
            print_render = _deep_merge(print_render, print_render_overrides)
        scanner_params: dict[str, Any] = dict(neg_defaults.get("scanner", {}))
        raw_default_post = neg_defaults.get("post")
    else:
        pos_defaults = calibration["positive_defaults"]
        auto_exposure = bool(pos_defaults.get("auto_exposure", False))
        if auto_exposure:
            prep_ev = float(
                pos_defaults.get(
                    "ae_prep_exposure_ev",
                    pos_defaults.get("prep_exposure_ev", 0.0),
                )
            )
        else:
            prep_ev = float(pos_defaults.get("prep_exposure_ev", 0.0)) + float(
                calibration.get("stock_prep_exposure_offsets_ev", {}).get(params.stock, 0.0)
            )
        camera_params = {
            "exposure_compensation_ev": round(
                float(params.exposure_ev) + stock_offset, 4
            ),
            "auto_exposure": auto_exposure,
            "auto_exposure_method": str(
                pos_defaults.get("auto_exposure_method", "center_weighted")
            ),
            "film_format_mm": LOCKED_FILM_FORMAT_MM,
            "diffusion_filter": diffusion_cfg,
        }
        enlarger_params = {}
        pos_grain_cfg: dict[str, Any] = {"active": True}
        raw_pos_default_grain = pos_defaults.get("grain")
        if isinstance(raw_pos_default_grain, dict):
            pos_grain_cfg = _deep_merge(pos_grain_cfg, raw_pos_default_grain)
        grain_blur = pos_defaults.get("grain_blur")
        if grain_blur is not None:
            pos_grain_cfg["blur"] = float(grain_blur)
        raw_rms = calibration.get("stock_rms_granularity", {}).get(params.stock)
        if raw_rms is not None:
            base_rms_rgb = (
                [float(v) for v in raw_rms]
                if isinstance(raw_rms, list) and len(raw_rms) == 3
                else [float(raw_rms)] * 3
            )
            pos_grain_cfg["rms_granularity"] = [round(v, 3) for v in base_rms_rgb]
        film_render = {
            "grain": pos_grain_cfg,
            "density_curves_morph": {"active": False},
            "halation": dict(pos_defaults.get("halation", {"active": False})),
            "glare": dict(pos_defaults.get("glare", {"active": False})),
        }
        print_render = {}
        scanner_params = dict(pos_defaults.get("scanner", {}))
        raw_default_post = pos_defaults.get("post")

    overrides = calibration.get("stock_film_render_overrides", {}).get(params.stock)
    if isinstance(overrides, dict):
        for key, value in overrides.items():
            if isinstance(value, dict) and isinstance(film_render.get(key), dict):
                film_render[key] = _deep_merge(film_render[key], value)
            elif isinstance(value, dict):
                film_render[key] = dict(value)
            else:
                film_render[key] = value

    scanner_overrides = calibration.get("stock_scanner_overrides", {}).get(params.stock)
    if isinstance(scanner_overrides, dict):
        scanner_params = _deep_merge(scanner_params, scanner_overrides)

    if params.output_mode == "contact":
        scanner_params["chroma_noise_reduction"] = 0.0

    io_params: dict[str, Any] = {
        "raw_white_balance": raw_wb,
        "lens_correction": lens_correction,
        "output_color_space": "sRGB",
        "output_cctf_encoding": True,
        "scan_film": is_positive,
    }
    if params.output_mode == "contact":
        io_params["photo_long_side_px"] = CONTACT_MAX_LONG_EDGE

    post_params: dict[str, Any] = (
        _deep_merge({}, raw_default_post) if isinstance(raw_default_post, dict) else {}
    )
    post_overrides = calibration.get("stock_post_overrides", {}).get(params.stock)
    if isinstance(post_overrides, dict):
        post_params = _deep_merge(post_params, post_overrides)

    runtime: dict[str, Any] = {
        "prep": {"exposure_ev": round(prep_ev, 4)},
        "camera": camera_params,
        "enlarger": enlarger_params,
        "scanner": scanner_params,
        "film_render": film_render,
        "print_render": print_render,
        "io": io_params,
        "settings": {
            "use_enlarger_lut": bool(params.use_luts),
            "use_scanner_lut": bool(params.use_luts),
        },
    }
    if post_params:
        runtime["post"] = post_params
    return runtime


def resolve_paper_name(
    params: RenderParams, calibration: dict[str, Any]
) -> str | None:
    """Resolve print paper per stock/brand; reversal stocks return None (--scan-film)."""
    if params.effective_scan_film():
        return None
    stock_papers = calibration.get("stock_default_papers", {})
    if isinstance(stock_papers, dict) and params.stock in stock_papers:
        return str(stock_papers[params.stock])
    brand_papers = calibration.get("brand_default_papers", {})
    brand = params.stock_meta().brand
    if isinstance(brand_papers, dict) and brand in brand_papers:
        return str(brand_papers[brand])
    return str(calibration["default_negative_paper"])


def render_dng_bytes(
    dng_bytes: bytes,
    params: RenderParams,
    *,
    binary_path: str = "/usr/local/bin/spektrafilm",
    backend: str = "cuda",
    data_dir: str = "/opt/spektrafilm/data",
    calibration_path: str | Path | None = None,
    calibration_overrides: dict[str, Any] | None = None,
) -> RenderOutput:
    """Pass raw DNG directly to noahhaasis/negs spektrafilm-cli and return sRGB ICC JPEG."""
    import os

    from PIL import Image

    validate_dng_bytes(dng_bytes)
    calibration = load_calibration(calibration_path, overrides=calibration_overrides)
    fallback_k = float(calibration.get("raw_decode", {}).get("as_shot_fallback_kelvin", 5500.0))
    as_shot_kelvin = estimate_as_shot_kelvin_from_dng(dng_bytes, fallback=fallback_k)
    runtime_params = build_spektrafilm_runtime_params(
        params,
        calibration,
        as_shot_kelvin=as_shot_kelvin,
    )
    paper_name = resolve_paper_name(params, calibration)
    quality = (
        CONTACT_JPEG_QUALITY
        if params.output_mode == "contact"
        else PRINT_JPEG_QUALITY
    )

    t_total_start = time.perf_counter()

    with tempfile.TemporaryDirectory(prefix="filmlab_") as tmp_dir:
        tmp = Path(tmp_dir)
        dng_path = tmp / "input.DNG"
        params_path = tmp / "params.json"
        out_jpg_path = tmp / "output.jpg"

        dng_path.write_bytes(dng_bytes)
        params_path.write_text(json.dumps(runtime_params), encoding="utf-8")

        cmd = [
            binary_path,
            "process",
            str(dng_path),
            "-o",
            str(out_jpg_path),
            "--film",
            params.upstream_film_name(),
            "--params",
            str(params_path),
            "--data-dir",
            data_dir,
            "--color-space",
            "sRGB",
            "--jpeg-quality",
            str(quality),
            "--no-metadata",
            "--timings",
        ]
        if params.effective_scan_film() or paper_name is None:
            cmd.append("--scan-film")
        else:
            cmd.extend(["--paper", paper_name])

        env = os.environ.copy()
        env["SPEKTRAFILM_BACKEND"] = backend

        t_eng0 = time.perf_counter()
        proc = subprocess.run(
            cmd,
            env=env,
            check=False,
            capture_output=True,
            text=True,
            timeout=105,
        )
        engine_seconds = time.perf_counter() - t_eng0

        if proc.returncode != 0 or not out_jpg_path.exists():
            raise RenderExecutionError(
                f"negs spektrafilm failed (rc={proc.returncode}): {proc.stderr[-800:]}"
            )

        backend_used = backend
        for line in proc.stderr.splitlines():
            if line.startswith("Backend:"):
                backend_used = line.split(":", 1)[1].strip()
                break

        t_ver0 = time.perf_counter()
        raw_jpg_bytes = out_jpg_path.read_bytes()
        with Image.open(io.BytesIO(raw_jpg_bytes)) as rendered_img:
            width, height = rendered_img.size
            icc = rendered_img.info.get("icc_profile", b"")
            if icc:
                jpeg_bytes = raw_jpg_bytes
            else:
                jpeg_bytes = encode_srgb_jpeg(rendered_img, quality=quality)
        encode_seconds = time.perf_counter() - t_ver0

    compute_seconds = time.perf_counter() - t_total_start
    return RenderOutput(
        jpeg_bytes=jpeg_bytes,
        width=width,
        height=height,
        decode_seconds=0.0,
        engine_seconds=engine_seconds,
        encode_seconds=encode_seconds,
        compute_seconds=compute_seconds,
        backend_used=backend_used,
        engine_version=f"negs:{NEGS_COMMIT[:10]}/{WORKER_VERSION}",
        profile_hash=params.profile_hash(paper_name=paper_name),
        engine_commit=NEGS_COMMIT,
    )
