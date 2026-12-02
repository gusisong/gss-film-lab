"""Stateless direct DNG -> noahhaasis/negs CLI orchestration and sRGB ICC verification."""

from __future__ import annotations

import functools
import io
import json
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
    params: RenderParams, calibration: dict[str, Any]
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
    filter_wb_map = raw_decode.get("color_temp_filter_wb", {})
    selected_filter_wb = filter_wb_map.get(params.lens_filter.color_temp)
    if isinstance(selected_filter_wb, dict):
        raw_wb = dict(selected_filter_wb)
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
        process_cfg = calibration["process_mode_presets"][params.effective_process_mode()]

        camera_params: dict[str, Any] = {
            "exposure_compensation_ev": round(rating_ev + stock_offset, 4),
            "auto_exposure": bool(neg_defaults.get("auto_exposure", False)),
            "film_format_mm": LOCKED_FILM_FORMAT_MM,
            "diffusion_filter": diffusion_cfg,
        }
        enlarger_params: dict[str, Any] = {
            "print_exposure": round(2.0 ** (-float(params.exposure_ev)), 6),
            "print_exposure_compensation": bool(
                neg_defaults.get("print_exposure_compensation", True)
            ),
            "normalize_print_exposure": bool(
                neg_defaults.get("normalize_print_exposure", True)
            ),
        }

        grain_cfg: dict[str, Any] = {"active": True}
        if bool(process_cfg.get("morph_active", False)):
            base_rms = float(
                calibration.get("stock_rms_granularity", {}).get(params.stock, 4.5)
            )
            scaled_rms = round(base_rms * float(process_cfg.get("rms_scale", 1.0)), 3)
            grain_cfg["rms_granularity"] = [scaled_rms, scaled_rms, scaled_rms]

        morph_cfg: dict[str, Any] = (
            {
                "active": True,
                "gamma_factor": float(process_cfg["gamma_factor"]),
            }
            if bool(process_cfg.get("morph_active", False))
            else {"active": False}
        )

        film_render: dict[str, Any] = {
            "grain": grain_cfg,
            "density_curves_morph": morph_cfg,
            "halation": dict(neg_defaults.get("halation", {"active": False})),
        }
        scanner_params: dict[str, Any] = {}
    else:
        pos_defaults = calibration["positive_defaults"]
        camera_params = {
            "exposure_compensation_ev": round(
                float(params.exposure_ev) + stock_offset, 4
            ),
            "auto_exposure": bool(pos_defaults.get("auto_exposure", False)),
            "film_format_mm": LOCKED_FILM_FORMAT_MM,
            "diffusion_filter": diffusion_cfg,
        }
        enlarger_params = {}
        film_render = {
            "grain": {"active": True},
            "density_curves_morph": {"active": False},
            "halation": dict(pos_defaults.get("halation", {"active": False})),
            "glare": dict(pos_defaults.get("glare", {"active": False})),
        }
        scanner_params = dict(pos_defaults.get("scanner", {}))

    overrides = calibration.get("stock_film_render_overrides", {}).get(params.stock)
    if isinstance(overrides, dict):
        for key, value in overrides.items():
            if isinstance(value, dict) and isinstance(film_render.get(key), dict):
                film_render[key] = _deep_merge(film_render[key], value)
            elif isinstance(value, dict):
                film_render[key] = dict(value)
            else:
                film_render[key] = value

    io_params: dict[str, Any] = {
        "raw_white_balance": raw_wb,
        "lens_correction": lens_correction,
        "output_color_space": "sRGB",
        "output_cctf_encoding": True,
        "scan_film": is_positive,
    }
    if params.output_mode == "contact":
        io_params["photo_long_side_px"] = CONTACT_MAX_LONG_EDGE

    return {
        "camera": camera_params,
        "enlarger": enlarger_params,
        "scanner": scanner_params,
        "film_render": film_render,
        "io": io_params,
        "settings": {
            "use_enlarger_lut": bool(params.use_luts),
            "use_scanner_lut": bool(params.use_luts),
        },
    }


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
    runtime_params = build_spektrafilm_runtime_params(params, calibration)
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
    )
