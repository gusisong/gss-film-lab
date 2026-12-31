"""Stateless DNG -> Vogel (Mesa llvmpipe Vulkan) -> sRGB / ISO 21496-1 Gain Map HDR pipeline."""

from __future__ import annotations

import ctypes
import functools
import io
import json
import os
import struct
import subprocess
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from modal_worker import FOTUFILM_COMMIT, WORKER_VERSION
from modal_worker.schema import OPTICAL_FILTERS_CATALOG, RenderParams

if TYPE_CHECKING:
    from PIL import Image

MAX_UPLOAD_BYTES = 62_914_560  # 60 MiB hard limit
CONTACT_MAX_LONG_EDGE = 1200
CONTACT_JPEG_QUALITY = 88
PRINT_JPEG_QUALITY = 92
GAINMAP_SCALE_FACTOR = 4
GAINMAP_QUALITY = 85
LOCKED_FILM_FORMAT_MM = 36.0

DEFAULT_VOGEL_DEFAULTS_PATH = (
    Path(__file__).resolve().parent / "profiles" / "vogel_defaults.json"
)
_DEFAULT_PACK_PATH = "/opt/vogel/assets/full_catalog.ffpack"
_DEFAULT_SHADER_DIR = "/opt/vogel/shaders/spirv"
_DEFAULT_PRIOR_PATH = "/opt/vogel/assets/rec2020-reflectance-prior.coeff"


class PayloadTooLargeError(ValueError):
    """Raised when uploaded DNG exceeds 60 MiB."""


class InvalidDngError(ValueError):
    """Raised when uploaded bytes do not match a valid TIFF/DNG header."""


class RenderExecutionError(RuntimeError):
    """Raised when vogel_runner or libultrahdr encoding fails."""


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
    engine_commit: str = FOTUFILM_COMMIT
    hdr_enabled: bool = False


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
    """Return standard sRGB ICC profile bytes for embedding in SDR JPEGs."""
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


def load_vogel_defaults(path: str | Path | None = None) -> dict[str, Any]:
    target = Path(path) if path else DEFAULT_VOGEL_DEFAULTS_PATH
    return json.loads(target.read_text(encoding="utf-8"))


def _resolve_filter_spec(params: RenderParams) -> tuple[str, float, float]:
    diff_id = params.lens_filter.diffusion
    diff_map = {e["id"]: e for e in OPTICAL_FILTERS_CATALOG.get("diffusion", [])}
    diff_entry = diff_map.get(diff_id, {})
    bloom = float(diff_entry.get("bloom_strength", 0.0))
    bloom_sigma = float(diff_entry.get("bloom_sigma_px", 10.0))

    bw_c = params.effective_bw_contrast_filter()
    if bw_c != "none":
        return bw_c, bloom, bloom_sigma
    ct = params.effective_color_temp_filter()
    if ct != "none":
        return ct, bloom, bloom_sigma
    return "none", bloom, bloom_sigma


def build_vogel_runner_args(
    params: RenderParams,
    defaults: dict[str, Any],
    *,
    input_rf32: Path,
    out_sdr_ppm: Path,
    out_sdr_rgba: Path | None = None,
    out_hdr_f16: Path | None = None,
    pack_path: str = _DEFAULT_PACK_PATH,
    shader_dir: str = _DEFAULT_SHADER_DIR,
    prior_path: str = _DEFAULT_PRIOR_PATH,
) -> list[str]:
    """Build deterministic CLI arguments for modal_worker/vogel_runner.cpp."""
    configured_format = float(defaults.get("film_format_mm", LOCKED_FILM_FORMAT_MM))
    if abs(configured_format - LOCKED_FILM_FORMAT_MM) > 1e-6:
        raise ValueError(
            f"film_format_mm must be locked to {LOCKED_FILM_FORMAT_MM}mm, got {configured_format}"
        )

    medium = params.effective_output_medium()
    is_direct = medium.vogel_medium == "direct"
    hdr_active = bool(params.hdr_enabled and medium.supports_hdr and out_hdr_f16 is not None)
    rating_ev = float(
        defaults.get("exposure_rating_ev", {}).get(params.effective_exposure_rating(), 0.0)
    )
    push_stops = float(
        defaults.get("push_pull_stops", {}).get(params.effective_process_mode(), 0.0)
    )
    base_exp_ev = (
        float(defaults.get("direct_view_exposure_ev", 0.2)) if is_direct else 0.0
    )
    total_exp_ev = round(base_exp_ev + rating_ev + float(params.exposure_ev), 4)
    filt, bloom, bloom_sigma = _resolve_filter_spec(params)

    args = [
        "--pack",
        pack_path,
        "--shaders",
        shader_dir,
        "--prior",
        prior_path,
        "--input-rf32",
        str(input_rf32),
        "--stock",
        params.upstream_film_name(),
        "--medium",
        medium.vogel_medium,
        "--gamut",
        "p3" if hdr_active else "srgb",
        "--exposure",
        str(total_exp_ev),
        "--push",
        str(push_stops),
        "--filter",
        filt,
        "--bloom",
        str(bloom),
        "--bloom-sigma",
        str(bloom_sigma),
        "--auto-expose",
        "1" if (params.auto_exposure and not is_direct) else "0",
        "--sdr-shoulder-knee",
        str(float(defaults.get("sdr_shoulder_knee", 0.85))),
        "--out-sdr-ppm",
        str(out_sdr_ppm),
    ]
    if medium.print_or_paper_id:
        args.extend(["--print", medium.print_or_paper_id])
    if is_direct:
        args.extend(["--adapt-midgrey", "1", "--normalize-clear-base", "0", "--print-tone", "0"])
    if medium.vogel_medium == "vc":
        args.extend(
            [
                "--vc-magenta",
                str(float(defaults.get("vc_default_grade_magenta", 0.25))),
                "--vc-yellow",
                str(float(defaults.get("vc_default_grade_yellow", 0.25))),
            ]
        )
    if out_sdr_rgba is not None:
        args.extend(["--out-sdr-rgba", str(out_sdr_rgba)])
    if hdr_active and out_hdr_f16 is not None:
        args.extend(
            [
                "--out-hdr-f16",
                str(out_hdr_f16),
                "--hdr-headroom",
                str(float(params.hdr_headroom_stops)),
                "--hdr-specular-expand",
                str(float(params.hdr_specular_expand)),
                "--hdr-shoulder",
                str(float(defaults.get("hdr_shoulder", 0.5))),
            ]
        )
    return args


def decode_dng_to_rf32(
    dng_path: Path,
    out_rf32: Path,
    *,
    max_long_edge: int = 0,
) -> tuple[int, int, float]:
    """Decode DNG to linear Rec.2020 RGBA32F binary (`RF32`) via lazy rawpy import."""
    import numpy as np
    import rawpy
    from PIL import Image

    t0 = time.perf_counter()
    with rawpy.imread(str(dng_path)) as raw:
        rgb16 = raw.postprocess(
            use_camera_wb=True,
            no_auto_bright=True,
            output_color=rawpy.ColorSpace.Rec2020,
            output_bps=16,
            gamma=(1.0, 1.0),
            user_flip=None,
        )
    rgb = rgb16.astype(np.float32) * (1.0 / 65535.0)
    h, w, _ = rgb.shape
    if max_long_edge > 0 and max(w, h) > max_long_edge:
        if w >= h:
            nw = max_long_edge
            nh = max(1, round(h * max_long_edge / w))
        else:
            nh = max_long_edge
            nw = max(1, round(w * max_long_edge / h))
        chans = [
            np.asarray(Image.fromarray(rgb[..., c], mode="F").resize((nw, nh), Image.Resampling.BOX), dtype=np.float32)
            for c in range(3)
        ]
        rgb = np.stack(chans, axis=-1)
        w, h = nw, nh

    rgba = np.empty((h, w, 4), dtype=np.float32)
    rgba[..., :3] = rgb
    rgba[..., 3] = 1.0
    with out_rf32.open("wb") as fh:
        fh.write(struct.pack("<4I", 0x32334652, w, h, 4))
        fh.write(rgba.tobytes())
    return w, h, time.perf_counter() - t0


def encode_gainmap_dual_jpeg(
    sdr_rgba: bytes,
    hdr_f16: bytes,
    w: int,
    h: int,
    *,
    peak_nits: float,
    base_quality: int = PRINT_JPEG_QUALITY,
    gm_quality: int = GAINMAP_QUALITY,
    scale_factor: int = GAINMAP_SCALE_FACTOR,
    multi_channel: int = 0,
    lib_path: str = "/usr/local/lib/libuhdr.so",
) -> bytes:
    """Encode dual ISO 21496-1 + Ultra HDR XMP Gain Map JPEG via libultrahdr v2.0.2 C API."""
    lib = ctypes.CDLL(lib_path)

    class UhdrRawImage(ctypes.Structure):
        _fields_ = [
            ("fmt", ctypes.c_int),
            ("cg", ctypes.c_int),
            ("ct", ctypes.c_int),
            ("range", ctypes.c_int),
            ("w", ctypes.c_uint),
            ("h", ctypes.c_uint),
            ("planes", ctypes.c_void_p * 3),
            ("stride", ctypes.c_uint * 3),
        ]

    class UhdrErrorInfo(ctypes.Structure):
        _fields_ = [
            ("error_code", ctypes.c_int),
            ("has_detail", ctypes.c_int),
            ("detail", ctypes.c_char * 256),
        ]

    class UhdrCompressedImage(ctypes.Structure):
        _fields_ = [
            ("data", ctypes.c_void_p),
            ("data_sz", ctypes.c_size_t),
            ("capacity", ctypes.c_size_t),
            ("cg", ctypes.c_int),
            ("ct", ctypes.c_int),
            ("range", ctypes.c_int),
        ]

    lib.uhdr_create_encoder.restype = ctypes.c_void_p
    lib.uhdr_release_encoder.argtypes = [ctypes.c_void_p]
    lib.uhdr_enc_set_raw_image.argtypes = [ctypes.c_void_p, ctypes.POINTER(UhdrRawImage), ctypes.c_int]
    lib.uhdr_enc_set_raw_image.restype = UhdrErrorInfo
    lib.uhdr_enc_set_quality.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
    lib.uhdr_enc_set_quality.restype = UhdrErrorInfo
    lib.uhdr_enc_set_gainmap_scale_factor.argtypes = [ctypes.c_void_p, ctypes.c_int]
    lib.uhdr_enc_set_gainmap_scale_factor.restype = UhdrErrorInfo
    lib.uhdr_enc_set_using_multi_channel_gainmap.argtypes = [ctypes.c_void_p, ctypes.c_int]
    lib.uhdr_enc_set_using_multi_channel_gainmap.restype = UhdrErrorInfo
    lib.uhdr_enc_set_target_display_peak_brightness.argtypes = [ctypes.c_void_p, ctypes.c_float]
    lib.uhdr_enc_set_target_display_peak_brightness.restype = UhdrErrorInfo
    lib.uhdr_enc_set_output_format.argtypes = [ctypes.c_void_p, ctypes.c_int]
    lib.uhdr_enc_set_output_format.restype = UhdrErrorInfo
    lib.uhdr_encode.argtypes = [ctypes.c_void_p]
    lib.uhdr_encode.restype = UhdrErrorInfo
    lib.uhdr_get_encoded_stream.argtypes = [ctypes.c_void_p]
    lib.uhdr_get_encoded_stream.restype = ctypes.POINTER(UhdrCompressedImage)

    enc = lib.uhdr_create_encoder()
    if not enc:
        raise RenderExecutionError("uhdr_create_encoder returned NULL")
    try:
        hdr_buf = ctypes.create_string_buffer(hdr_f16)
        sdr_buf = ctypes.create_string_buffer(sdr_rgba)
        hdr_img = UhdrRawImage(
            fmt=4, cg=1, ct=0, range=1, w=w, h=h,
            planes=(ctypes.cast(hdr_buf, ctypes.c_void_p), None, None),
            stride=(w, 0, 0),
        )
        sdr_img = UhdrRawImage(
            fmt=3, cg=1, ct=3, range=1, w=w, h=h,
            planes=(ctypes.cast(sdr_buf, ctypes.c_void_p), None, None),
            stride=(w, 0, 0),
        )
        for label, err in [
            ("set_hdr", lib.uhdr_enc_set_raw_image(enc, ctypes.byref(hdr_img), 0)),
            ("set_sdr", lib.uhdr_enc_set_raw_image(enc, ctypes.byref(sdr_img), 1)),
            ("set_q_base", lib.uhdr_enc_set_quality(enc, base_quality, 0)),
            ("set_q_gm", lib.uhdr_enc_set_quality(enc, gm_quality, 1)),
            ("set_scale", lib.uhdr_enc_set_gainmap_scale_factor(enc, scale_factor)),
            ("set_multichan", lib.uhdr_enc_set_using_multi_channel_gainmap(enc, multi_channel)),
            ("set_peak", lib.uhdr_enc_set_target_display_peak_brightness(enc, ctypes.c_float(peak_nits))),
            ("set_fmt", lib.uhdr_enc_set_output_format(enc, 0)),
            ("encode", lib.uhdr_encode(enc)),
        ]:
            if err.error_code != 0:
                detail = err.detail.decode("utf-8", "replace") if err.has_detail else ""
                raise RenderExecutionError(f"libuhdr {label} failed (code={err.error_code}): {detail}")

        stream = lib.uhdr_get_encoded_stream(enc)
        return ctypes.string_at(stream.contents.data, stream.contents.data_sz)
    finally:
        lib.uhdr_release_encoder(enc)


def render_dng_bytes(
    dng_bytes: bytes,
    params: RenderParams,
    *,
    binary_path: str = "/usr/local/bin/vogel_runner",
    backend: str = "vulkan-llvmpipe",
    defaults_path: str | Path | None = None,
    pack_path: str = _DEFAULT_PACK_PATH,
    shader_dir: str = _DEFAULT_SHADER_DIR,
    prior_path: str = _DEFAULT_PRIOR_PATH,
) -> RenderOutput:
    """Run full Path C spectral render: DNG -> RF32 -> vogel_runner -> SDR or Gain Map HDR JPEG."""
    from PIL import Image

    validate_dng_bytes(dng_bytes)
    defaults = load_vogel_defaults(defaults_path)
    medium = params.effective_output_medium()
    use_hdr = bool(params.hdr_enabled and medium.supports_hdr)
    max_long_edge = CONTACT_MAX_LONG_EDGE if params.output_mode == "contact" else 0
    quality = CONTACT_JPEG_QUALITY if params.output_mode == "contact" else PRINT_JPEG_QUALITY

    t_total0 = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="vogel_job_") as tmpdir:
        work = Path(tmpdir)
        dng_path = work / "input.dng"
        rf32_path = work / "input.rf32"
        sdr_ppm = work / "out_sdr.ppm"
        sdr_rgba = work / "out_sdr.rgba" if use_hdr else None
        hdr_f16 = work / "out_hdr.f16" if use_hdr else None
        dng_path.write_bytes(dng_bytes)

        w, h, decode_s = decode_dng_to_rf32(dng_path, rf32_path, max_long_edge=max_long_edge)
        args = build_vogel_runner_args(
            params,
            defaults,
            input_rf32=rf32_path,
            out_sdr_ppm=sdr_ppm,
            out_sdr_rgba=sdr_rgba,
            out_hdr_f16=hdr_f16,
            pack_path=pack_path,
            shader_dir=shader_dir,
            prior_path=prior_path,
        )
        env = dict(os.environ, FILM_VULKAN_ALLOW_SOFTWARE="1")
        t_eng0 = time.perf_counter()
        proc = subprocess.run(
            [binary_path, *args],
            check=False,
            capture_output=True,
            text=True,
            env=env,
            timeout=100,
        )
        engine_s = time.perf_counter() - t_eng0
        if proc.returncode != 0:
            raise RenderExecutionError(
                f"vogel_runner failed (rc={proc.returncode}): {proc.stderr[-600:]}"
            )

        t_enc0 = time.perf_counter()
        if use_hdr and sdr_rgba is not None and hdr_f16 is not None:
            peak_nits = 203.0 * (2.0 ** float(params.hdr_headroom_stops))
            jpeg_bytes = encode_gainmap_dual_jpeg(
                sdr_rgba.read_bytes(),
                hdr_f16.read_bytes(),
                w,
                h,
                peak_nits=peak_nits,
                base_quality=quality,
            )
        else:
            with Image.open(sdr_ppm) as img:
                jpeg_bytes = encode_srgb_jpeg(img, quality=quality)
        encode_s = time.perf_counter() - t_enc0

    compute_s = time.perf_counter() - t_total0
    return RenderOutput(
        jpeg_bytes=jpeg_bytes,
        width=w,
        height=h,
        decode_seconds=decode_s,
        engine_seconds=engine_s,
        encode_seconds=encode_s,
        compute_seconds=compute_s,
        backend_used=backend,
        engine_version=f"vogel/{WORKER_VERSION}",
        profile_hash=params.profile_hash(),
        engine_commit=FOTUFILM_COMMIT,
        hdr_enabled=use_hdr,
    )
