"""Stateless 16-bit linear DNG decode, spektrafilm-cli orchestration, and sRGB ICC encoding."""

from __future__ import annotations

import functools
import io
import json
import subprocess
import tempfile
import time
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from modal_worker import WORKER_VERSION
from modal_worker.schema import ColorTempFilterId, RenderParams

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
    """Raised when rawpy decode or spektrafilm-cli subprocess fails."""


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
    """Return standard sRGB ICC profile bytes for embedding in all JPEGs (ADR-004)."""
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


def compute_libraw_postprocess_kwargs(
    color_temp: ColorTempFilterId,
    calibration: dict[str, Any],
    daylight_wb: Sequence[float] | None,
    *,
    output_color: Any = None,
    demosaic_algorithm: Any = None,
) -> dict[str, Any]:
    """Build native rawpy.postprocess kwargs using LibRaw daylight WB or user_wb scales."""
    if output_color is None or demosaic_algorithm is None:
        import rawpy

        if output_color is None:
            output_color = rawpy.ColorSpace.ProPhoto
        if demosaic_algorithm is None:
            demosaic_algorithm = rawpy.DemosaicAlgorithm.AHD

    libraw_cfg = calibration.get("libraw", {})
    wb_mode = str(libraw_cfg.get("wb_mode", "daylight"))

    kwargs: dict[str, Any] = {
        "half_size": False,
        "no_auto_bright": True,
        "output_bps": 16,
        "gamma": (1, 1),
        "output_color": output_color,
        "demosaic_algorithm": demosaic_algorithm,
    }

    if wb_mode == "camera_wb" and color_temp == "none":
        kwargs["use_camera_wb"] = True
        kwargs["use_auto_wb"] = False
        return kwargs

    kwargs["use_camera_wb"] = False
    kwargs["use_auto_wb"] = False

    if color_temp != "none":
        if daylight_wb is None or len(daylight_wb) < 3:
            raise InvalidDngError(
                "DNG missing daylight_whitebalance coefficients for color-conversion filter."
            )
        scales = libraw_cfg["color_filter_wb_scales"][color_temp]
        base_wb = list(daylight_wb)
        if len(base_wb) == 3:
            base_wb.append(base_wb[1])
        kwargs["user_wb"] = [
            round(float(base_wb[i]) * float(scales[i]), 6) for i in range(4)
        ]

    return kwargs


def build_spektrafilm_runtime_params(
    params: RenderParams, calibration: dict[str, Any]
) -> dict[str, Any]:
    """Map the 5 physical darkroom controls + calibration to native spektrafilm-rs RuntimeParams."""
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

    if not is_positive:
        neg_defaults = calibration["negative_defaults"]
        rating_ev = float(
            calibration["exposure_rating_ev"][params.effective_exposure_rating()]
        )
        process_cfg = calibration["process_mode_presets"][params.effective_process_mode()]
        grain_base = float(calibration.get("grain_base_area_um2", 0.2))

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
        film_render: dict[str, Any] = {
            "density_curve_gamma": float(process_cfg["density_curve_gamma"]),
            "grain": {
                "active": True,
                "agx_particle_area_um2": round(
                    grain_base * float(process_cfg["grain_area_scale"]), 6
                ),
            },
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
            "density_curve_gamma": 1.0,
            "grain": {"active": True},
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

    return {
        "camera": camera_params,
        "enlarger": enlarger_params,
        "scanner": scanner_params,
        "film_render": film_render,
        "io": {
            "input_color_space": "ProPhoto RGB",
            "input_cctf_decoding": False,
            "output_color_space": "sRGB",
            "output_cctf_encoding": True,
            "scan_film": is_positive,
        },
        "settings": {
            "use_enlarger_lut": bool(params.use_luts),
            "use_scanner_lut": bool(params.use_luts),
        },
    }


def _resize_linear_long_edge(rgb_f32: Any, max_long_edge: int) -> Any:
    """Resize float32 linear RGB image in [0, 1] preserving aspect ratio."""
    import numpy as np
    from PIL import Image

    h, w, _ = rgb_f32.shape
    long_edge = max(w, h)
    if long_edge <= max_long_edge:
        return rgb_f32

    scale = max_long_edge / float(long_edge)
    new_w = max(1, round(w * scale))
    new_h = max(1, round(h * scale))

    # Resize each channel in 32-bit float mode ('F') to keep linear precision
    channels = []
    for c in range(3):
        ch_img = Image.fromarray(rgb_f32[:, :, c], mode="F")
        ch_resized = ch_img.resize((new_w, new_h), resample=Image.Resampling.LANCZOS)
        channels.append(np.asarray(ch_resized, dtype=np.float32))
    return np.clip(np.stack(channels, axis=-1), 0.0, 1.0)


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
    """Decode DNG bytes in linear ProPhoto RGB, run spektrafilm-cli, and emit sRGB ICC JPEG."""
    import os

    import numpy as np
    import rawpy
    import tifffile
    from PIL import Image

    validate_dng_bytes(dng_bytes)
    calibration = load_calibration(calibration_path, overrides=calibration_overrides)
    runtime_params = build_spektrafilm_runtime_params(params, calibration)
    paper_name = (
        None
        if params.effective_scan_film()
        else str(calibration["default_negative_paper"])
    )

    t_total_start = time.perf_counter()

    with tempfile.TemporaryDirectory(prefix="filmlab_") as tmp_dir:
        tmp = Path(tmp_dir)
        dng_path = tmp / "input.DNG"
        tiff_path = tmp / "linear.tiff"
        params_path = tmp / "params.json"
        png_path = tmp / "output.png"

        dng_path.write_bytes(dng_bytes)
        params_path.write_text(json.dumps(runtime_params), encoding="utf-8")

        # 1. 16-bit strict linear ProPhoto RGB decode via native LibRaw WB (bypassing AWB)
        t_dec0 = time.perf_counter()
        try:
            with rawpy.imread(str(dng_path)) as raw:
                postprocess_kwargs = compute_libraw_postprocess_kwargs(
                    params.lens_filter.color_temp,
                    calibration,
                    getattr(raw, "daylight_whitebalance", None),
                )
                rgb_u16 = raw.postprocess(**postprocess_kwargs)
        except InvalidDngError:
            raise
        except Exception as exc:
            raise InvalidDngError(f"Failed to decode DNG via LibRaw: {exc}") from exc

        if params.output_mode == "contact":
            rgb_f32 = rgb_u16.astype(np.float32) / 65535.0
            rgb_f32 = _resize_linear_long_edge(rgb_f32, CONTACT_MAX_LONG_EDGE)
            out_u16 = np.clip(np.rint(rgb_f32 * 65535.0), 0, 65535).astype(np.uint16)
        else:
            out_u16 = rgb_u16

        tifffile.imwrite(str(tiff_path), out_u16, photometric="rgb")
        decode_seconds = time.perf_counter() - t_dec0

        # 2. Invoke spektrafilm-cli (100% pure engine output)
        cmd = [
            binary_path,
            "process",
            str(tiff_path),
            "-o",
            str(png_path),
            "--film",
            params.upstream_film_name(),
            "--params",
            str(params_path),
            "--data-dir",
            data_dir,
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

        if proc.returncode != 0 or not png_path.exists():
            raise RenderExecutionError(
                f"spektrafilm failed (rc={proc.returncode}): {proc.stderr[-800:]}"
            )

        backend_used = backend
        for line in proc.stderr.splitlines():
            if line.startswith("Backend:"):
                backend_used = line.split(":", 1)[1].strip()
                break

        # 3. Direct sRGB JPEG encode with embedded ICC profile (ADR-004); zero post-processing
        t_enc0 = time.perf_counter()
        quality = (
            CONTACT_JPEG_QUALITY
            if params.output_mode == "contact"
            else PRINT_JPEG_QUALITY
        )
        with Image.open(png_path) as rendered_img:
            width, height = rendered_img.size
            jpeg_bytes = encode_srgb_jpeg(rendered_img, quality=quality)
        encode_seconds = time.perf_counter() - t_enc0

    compute_seconds = time.perf_counter() - t_total_start
    return RenderOutput(
        jpeg_bytes=jpeg_bytes,
        width=width,
        height=height,
        decode_seconds=decode_seconds,
        engine_seconds=engine_seconds,
        encode_seconds=encode_seconds,
        compute_seconds=compute_seconds,
        backend_used=backend_used,
        engine_version=f"spektrafilm-rs:{WORKER_VERSION}",
        profile_hash=params.profile_hash(paper_name=paper_name),
    )
