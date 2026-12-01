"""Stateless 16-bit linear DNG decode, spektrafilm-cli orchestration, and sRGB ICC encoding."""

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

from modal_worker import WORKER_VERSION
from modal_worker.schema import RenderParams

if TYPE_CHECKING:
    from PIL import Image

MAX_UPLOAD_BYTES = 62_914_560  # 60 MiB hard limit
CONTACT_MAX_LONG_EDGE = 1200
CONTACT_JPEG_QUALITY = 88
PRINT_JPEG_QUALITY = 95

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


def load_calibration(calibration_path: str | Path | None = None) -> dict[str, Any]:
    path = Path(calibration_path) if calibration_path else DEFAULT_CALIBRATION_PATH
    return json.loads(path.read_text(encoding="utf-8"))


def apply_optical_cc_filter_linear(
    rgb_f32: Any, temp_shift: float, tint_shift: float
) -> Any:
    """Apply luminance-preserving linear RGB CC filtration for direct-scan/slide films.

    Positive temp_shift warms the image (boost R, attenuate B).
    Positive tint_shift shifts toward magenta (boost R/B slightly, attenuate G).
    """
    import numpy as np

    if abs(temp_shift) < 1e-6 and abs(tint_shift) < 1e-6:
        return rgb_f32

    # Gentle physical optical filtration step (~1.2% per unit shift)
    temp_gain = float(np.exp(temp_shift * 0.012))
    tint_gain = float(np.exp(tint_shift * 0.010))

    r_scale = temp_gain * (tint_gain ** 0.35)
    g_scale = 1.0 / (tint_gain ** 0.65)
    b_scale = (1.0 / temp_gain) * (tint_gain ** 0.35)

    scales = np.array([r_scale, g_scale, b_scale], dtype=np.float32)
    # Normalize gain around Rec.709 luminance weights to preserve exposure EV
    luma_norm = float(0.2126 * scales[0] + 0.7152 * scales[1] + 0.0722 * scales[2])
    scales /= luma_norm

    return np.clip(rgb_f32 * scales[None, None, :], 0.0, 1.0)


def build_spektrafilm_runtime_params(
    params: RenderParams, calibration: dict[str, Any]
) -> dict[str, Any]:
    """Map the 5 darkroom controls + calibration to spektrafilm-core RuntimeParams."""
    stock_offsets = calibration.get("stock_exposure_offsets_ev", {})
    stock_offset = float(stock_offsets.get(params.stock, 0.0))

    halation_preset = calibration["halation_presets"][params.halation]

    film_format_mm = float(calibration.get("film_format_mm", 36.0))
    scan_film = params.effective_scan_film()

    camera_params: dict[str, Any] = {
        "exposure_compensation_ev": round(float(params.exposure_ev) + stock_offset, 4),
        "auto_exposure": bool(calibration.get("auto_exposure", True)),
        "auto_exposure_method": str(
            calibration.get("auto_exposure_method", "center_weighted")
        ),
        "film_format_mm": film_format_mm,
    }

    enlarger_params: dict[str, Any] = {}
    if not scan_film:
        # Enlarger subtractive Y/M filtration:
        # Less Y filter warms the print; less M filter shifts toward magenta.
        enlarger_params = {
            "y_filter_shift": round(-float(params.temp_shift), 4),
            "m_filter_shift": round(-float(params.tint_shift), 4),
        }

    # Disable spektrafilm-rs's 3-channel RGB rainbow grain & whole-image blur;
    # achromatic multi-scale organic grain is applied post-scan cleanly.
    film_render: dict[str, Any] = {
        "grain": {"active": False},
        "halation": halation_preset,
    }
    overrides = calibration.get("stock_film_render_overrides", {}).get(params.stock)
    if isinstance(overrides, dict):
        for key, value in overrides.items():
            if isinstance(value, dict):
                film_render[key] = dict(value)
            else:
                film_render[key] = value

    if scan_film:
        glare_cfg = calibration.get("scan_film_glare")
        if isinstance(glare_cfg, dict):
            film_render["glare"] = glare_cfg

    scanner_params: dict[str, Any] = {}
    if params.stock_meta().is_positive:
        pos_scanner = calibration.get("positive_scanner")
        if isinstance(pos_scanner, dict):
            scanner_params = dict(pos_scanner)

    runtime_params: dict[str, Any] = {
        "camera": camera_params,
        "enlarger": enlarger_params,
        "scanner": scanner_params,
        "film_render": film_render,
        "io": {
            "input_color_space": "ProPhoto RGB",
            "input_cctf_decoding": False,
            "output_color_space": "sRGB",
            "output_cctf_encoding": True,
            "scan_film": scan_film,
        },
        "settings": {
            "use_enlarger_lut": bool(params.use_luts),
            "use_scanner_lut": bool(params.use_luts),
        },
    }
    return runtime_params


def _srgb_to_linear(c: Any) -> Any:
    import numpy as np

    return np.where(
        c <= 0.04045,
        c / 12.92,
        ((np.maximum(c, 0.0) + 0.055) / 1.055) ** 2.4,
    )


def _linear_to_srgb(c: Any) -> Any:
    import numpy as np

    c = np.clip(c, 0.0, 1.0)
    return np.where(
        c <= 0.0031308,
        12.92 * c,
        1.055 * (np.maximum(c, 0.0) ** (1.0 / 2.4)) - 0.055,
    )


def apply_slide_shadow_tint(rgb_srgb_f32: Any, strength: float) -> Any:
    """Apply subtle E-6 cool blue-violet optical transmission tint to reversal shadows."""
    import numpy as np

    if strength <= 0.0:
        return rgb_srgb_f32

    lin = _srgb_to_linear(np.clip(rgb_srgb_f32, 0.0, 1.0))
    r = lin[:, :, 0]
    g = lin[:, :, 1]
    b = lin[:, :, 2]

    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    t = np.clip((0.26 - y) / 0.26, 0.0, 1.0)
    w = (t * t * (3.0 - 2.0 * t)) * np.clip((y + 0.003) / 0.015, 0.0, 1.0)

    r_out = r * (1.0 + 0.01 * strength * w) + 0.0010 * strength * w
    g_out = g * (1.0 - 0.03 * strength * w) - 0.0012 * strength * w
    b_out = b * (1.0 + 0.16 * strength * w) + 0.0090 * strength * w

    lin_out = np.clip(np.stack([r_out, g_out, b_out], axis=-1), 0.0, 1.0)
    return np.clip(_linear_to_srgb(lin_out), 0.0, 1.0).astype(np.float32)


def _norm_zero_mean_unit_std(arr: Any) -> Any:
    import numpy as np

    arr = arr - float(np.mean(arr))
    std = float(np.std(arr))
    if std > 1e-6:
        arr = arr / std
    return arr.astype(np.float32)


def _gaussian_blur_f32(arr: Any, sigma: float) -> Any:
    """Fast C-accelerated 2D Gaussian blur for zero-mean unit-std noise fields."""
    import numpy as np
    from PIL import Image, ImageFilter

    if sigma <= 0.05:
        return arr
    u8 = np.clip(np.rint(arr * 36.0 + 127.5), 0, 255).astype(np.uint8)
    blurred = Image.fromarray(u8, mode="L").filter(
        ImageFilter.GaussianBlur(radius=float(sigma))
    )
    return (np.asarray(blurred, dtype=np.float32) - 127.5) / 36.0


def apply_organic_film_grain(
    rgb_srgb_f32: Any,
    grain_cfg: dict[str, Any],
    output_mode: str,
    seed: int = 42,
) -> Any:
    """Apply zero-chroma-noise irregular multi-scale organic silver/dye grain."""
    import numpy as np

    if not grain_cfg.get("active", False):
        return rgb_srgb_f32

    strength = float(grain_cfg.get("strength", 0.0))
    if strength <= 0.0:
        return rgb_srgb_f32

    h, w, _ = rgb_srgb_f32.shape
    res_scale = 1.0 if output_mode == "print" else 0.55
    rng = np.random.default_rng(seed)

    sigmas = [
        float(grain_cfg.get("fine_sigma", 0.45)),
        float(grain_cfg.get("medium_sigma", 1.1)),
        float(grain_cfg.get("coarse_sigma", 2.1)),
    ]
    weights = [float(x) for x in grain_cfg.get("weights", [0.42, 0.40, 0.18])]
    skew = float(grain_cfg.get("positive_skew", 0.18))

    octaves = []
    for idx, sigma in enumerate(sigmas):
        field = rng.standard_normal((h, w), dtype=np.float32)
        radius = sigma * res_scale
        if radius > 0.05:
            field = _gaussian_blur_f32(field, radius)
        field = _norm_zero_mean_unit_std(field)
        if idx == 2:
            # Irregular organic clumping for coarse grain clusters
            field = np.sign(field) * (np.abs(field) ** 1.35)
            field = _norm_zero_mean_unit_std(field)
        octaves.append(field)

    blended = (
        weights[0] * octaves[0] + weights[1] * octaves[1] + weights[2] * octaves[2]
    )
    blended = _norm_zero_mean_unit_std(blended)

    if skew > 0.0:
        blended = blended + skew * (np.maximum(blended, 0.0) ** 1.4 - 0.45)
        blended = blended - float(np.mean(blended))

    luma = (
        0.2126 * rgb_srgb_f32[:, :, 0]
        + 0.7152 * rgb_srgb_f32[:, :, 1]
        + 0.0722 * rgb_srgb_f32[:, :, 2]
    )
    env = np.power(np.clip(4.0 * luma * (1.0 - luma), 0.0, 1.0), 0.60) * (
        1.0 - 0.30 * luma
    ) + 0.12 * np.clip(luma / 0.15, 0.0, 1.0) * (1.0 - luma)

    eff_strength = strength if output_mode == "print" else strength * 0.72
    delta = (eff_strength * env * blended)[:, :, None]
    return np.clip(rgb_srgb_f32 + delta, 0.0, 1.0).astype(np.float32)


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
) -> RenderOutput:
    """Decode DNG bytes in linear ProPhoto RGB, run spektrafilm-cli, and emit sRGB ICC JPEG."""
    import os

    import numpy as np
    import rawpy
    import tifffile
    from PIL import Image

    validate_dng_bytes(dng_bytes)
    calibration = load_calibration(calibration_path)
    runtime_params = build_spektrafilm_runtime_params(params, calibration)

    t_total_start = time.perf_counter()

    with tempfile.TemporaryDirectory(prefix="filmlab_") as tmp_dir:
        tmp = Path(tmp_dir)
        dng_path = tmp / "input.DNG"
        tiff_path = tmp / "linear.tiff"
        params_path = tmp / "params.json"
        png_path = tmp / "output.png"

        dng_path.write_bytes(dng_bytes)
        params_path.write_text(json.dumps(runtime_params), encoding="utf-8")

        # 1. 16-bit strict linear ProPhoto RGB decode (no camera curve, auto-oriented)
        t_dec0 = time.perf_counter()
        try:
            with rawpy.imread(str(dng_path)) as raw:
                rgb_u16 = raw.postprocess(
                    use_camera_wb=True,
                    half_size=False,
                    no_auto_bright=True,
                    output_bps=16,
                    gamma=(1, 1),
                    output_color=rawpy.ColorSpace.ProPhoto,
                    demosaic_algorithm=rawpy.DemosaicAlgorithm.AHD,
                )
        except Exception as exc:
            raise InvalidDngError(f"Failed to decode DNG via LibRaw: {exc}") from exc

        rgb_f32 = rgb_u16.astype(np.float32) / 65535.0
        if params.output_mode == "contact":
            rgb_f32 = _resize_linear_long_edge(rgb_f32, CONTACT_MAX_LONG_EDGE)

        if params.effective_scan_film():
            rgb_f32 = apply_optical_cc_filter_linear(
                rgb_f32, params.temp_shift, params.tint_shift
            )

        out_u16 = np.clip(np.rint(rgb_f32 * 65535.0), 0, 65535).astype(np.uint16)
        tifffile.imwrite(str(tiff_path), out_u16, photometric="rgb")
        decode_seconds = time.perf_counter() - t_dec0

        # 2. Invoke spektrafilm-cli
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
        paper_name = params.upstream_paper_name()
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

        # 3. Optional E-6 shadow transmission tint + achromatic organic grain,
        # then encode sRGB JPEG with embedded ICC profile (ADR-004)
        t_enc0 = time.perf_counter()
        quality = (
            CONTACT_JPEG_QUALITY
            if params.output_mode == "contact"
            else PRINT_JPEG_QUALITY
        )
        slide_tint_strength = (
            float(calibration.get("slide_shadow_tint", {}).get(params.stock, 0.0))
            if params.stock_meta().is_positive
            else 0.0
        )
        grain_preset = calibration["grain_presets"][params.grain]
        with Image.open(png_path) as rendered_img:
            width, height = rendered_img.size
            final_img: Image.Image = rendered_img
            if slide_tint_strength > 0.0 or grain_preset.get("active", False):
                rgb_srgb = (
                    np.asarray(rendered_img.convert("RGB"), dtype=np.float32) / 255.0
                )
                if slide_tint_strength > 0.0:
                    rgb_srgb = apply_slide_shadow_tint(rgb_srgb, slide_tint_strength)
                if grain_preset.get("active", False):
                    rgb_srgb = apply_organic_film_grain(
                        rgb_srgb,
                        grain_preset,
                        params.output_mode,
                    )
                final_u8 = np.clip(np.rint(rgb_srgb * 255.0), 0, 255).astype(np.uint8)
                final_img = Image.fromarray(final_u8, mode="RGB")
            jpeg_bytes = encode_srgb_jpeg(final_img, quality=quality)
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
        profile_hash=params.profile_hash(),
    )
