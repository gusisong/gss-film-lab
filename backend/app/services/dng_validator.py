"""Pure-Python TIFF/DNG validator, metadata extractor, and Option B safelight latent generator.

Zero heavy local RAW decoding or film rendering runs on mac-server (Redline #1).
"""

from __future__ import annotations

import io
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from PIL import Image, ImageEnhance, ImageOps

# Camera validation rules extensible for future bodies (ADR-011).
CAMERA_DNG_RULES: dict[str, set[tuple[int, int]]] = {
    "LEICA M10": {(5984, 3992), (5976, 3992), (5952, 3968)},
    "LEICA_M10_DEFAULT": {(5984, 3992), (5976, 3992)},
}

# TIFF Tag IDs
_TAG_IMAGE_WIDTH = 0x0100
_TAG_IMAGE_LENGTH = 0x0101
_TAG_MAKE = 0x010F
_TAG_MODEL = 0x0110
_TAG_SUB_IFDS = 0x014A
_TAG_JPEG_INTERCHANGE_FORMAT = 0x0201
_TAG_JPEG_INTERCHANGE_LENGTH = 0x0202
_TAG_EXIF_IFD_POINTER = 0x8769
_TAG_EXPOSURE_TIME = 0x829A
_TAG_FNUMBER = 0x829D
_TAG_ISO_SPEED = 0x8827
_TAG_DATETIME_ORIGINAL = 0x9003
_TAG_LENS_MODEL = 0xA434
_TAG_DNG_VERSION = 0xC612

_TYPE_SIZES: dict[int, int] = {
    1: 1,  # BYTE
    2: 1,  # ASCII
    3: 2,  # SHORT
    4: 4,  # LONG
    5: 8,  # RATIONAL
    7: 1,  # UNDEFINED
    9: 4,  # SLONG
    10: 8,  # SRATIONAL
}


class InvalidDngValidationError(ValueError):
    """Raised when uploaded bytes are not a valid Leica M10 DNG."""


@dataclass(frozen=True)
class DngMetadata:
    width: int
    height: int
    camera_model: str
    lens_model: str
    lens_code_6bit: str
    shutter_speed: str
    aperture: str
    iso: int
    captured_at: str
    embedded_preview_jpeg: bytes | None


def _read_tag_value(
    data: bytes, endian: str, tag_type: int, count: int, value_offset_bytes: bytes
) -> Any:
    unit_size = _TYPE_SIZES.get(tag_type, 1)
    total_bytes = unit_size * count
    if total_bytes <= 4:
        raw = value_offset_bytes[:total_bytes]
    else:
        offset = struct.unpack(f"{endian}I", value_offset_bytes)[0]
        if offset + total_bytes > len(data):
            return None
        raw = data[offset : offset + total_bytes]

    if tag_type == 2:  # ASCII
        return raw.split(b"\x00", 1)[0].decode("utf-8", errors="replace").strip()
    if tag_type == 1:  # BYTE
        return list(raw)
    if tag_type == 3:  # SHORT
        fmt = f"{endian}{count}H"
        vals = struct.unpack(fmt, raw)
        return vals[0] if count == 1 else list(vals)
    if tag_type == 4:  # LONG
        fmt = f"{endian}{count}I"
        vals = struct.unpack(fmt, raw)
        return vals[0] if count == 1 else list(vals)
    if tag_type == 5 and len(raw) >= 8:  # RATIONAL
        num, den = struct.unpack(f"{endian}2I", raw[:8])
        return (num, den)
    return raw


def _parse_ifd(data: bytes, endian: str, offset: int) -> tuple[dict[int, Any], int]:
    if offset <= 0 or offset + 2 > len(data):
        return {}, 0
    num_entries = struct.unpack(f"{endian}H", data[offset : offset + 2])[0]
    tags: dict[int, Any] = {}
    pos = offset + 2
    for _ in range(num_entries):
        if pos + 12 > len(data):
            break
        entry = data[pos : pos + 12]
        tag_id, tag_type, count = struct.unpack(f"{endian}HHI", entry[:8])
        tags[tag_id] = _read_tag_value(data, endian, tag_type, count, entry[8:12])
        pos += 12
    next_ifd = 0
    if pos + 4 <= len(data):
        next_ifd = struct.unpack(f"{endian}I", data[pos : pos + 4])[0]
    return tags, next_ifd


def _format_shutter(val: Any) -> str:
    if isinstance(val, tuple) and len(val) == 2 and val[1]:
        num, den = val
        if num == 0:
            return ""
        if num >= den:
            sec = num / den
            return f"{sec:.1f}s" if sec % 1 else f"{int(sec)}s"
        return f"1/{round(den / num)}s"
    return ""


def _format_aperture(val: Any) -> str:
    if isinstance(val, tuple) and len(val) == 2 and val[1]:
        f_val = val[0] / val[1]
        return f"f/{f_val:.1f}".rstrip("0").rstrip(".")
    return ""


def _extract_jpeg_from_ifds(data: bytes, ifd_list: list[dict[int, Any]]) -> bytes | None:
    best_jpeg: bytes | None = None
    for tags in ifd_list:
        off = tags.get(_TAG_JPEG_INTERCHANGE_FORMAT)
        length = tags.get(_TAG_JPEG_INTERCHANGE_LENGTH)
        if isinstance(off, int) and isinstance(length, int) and off > 0 and length > 100 and off + length <= len(data):
            candidate = data[off : off + length]
            if candidate[:2] == b"\xff\xd8" and (best_jpeg is None or len(candidate) > len(best_jpeg)):
                best_jpeg = candidate
    return best_jpeg


def validate_and_inspect_dng(dng_path: Path) -> DngMetadata:
    """Validate TIFF/DNG magic, DNGVersion, and Leica M10 sensor dimensions."""
    data = dng_path.read_bytes()
    if len(data) < 16:
        raise InvalidDngValidationError("File too small to be a valid DNG.")

    magic = data[:4]
    if magic == b"II\x2a\x00":
        endian = "<"
    elif magic == b"MM\x00\x2a":
        endian = ">"
    else:
        raise InvalidDngValidationError(
            "Invalid file header: expected raw TIFF/DNG, rejected JPEG or unsupported format."
        )

    ifd0_offset = struct.unpack(f"{endian}I", data[4:8])[0]
    ifd0, ifd1_offset = _parse_ifd(data, endian, ifd0_offset)
    if not ifd0:
        raise InvalidDngValidationError("Corrupted DNG: missing IFD0.")

    if _TAG_DNG_VERSION not in ifd0:
        raise InvalidDngValidationError("Missing DNGVersion (0xC612) tag; not a valid DNG.")

    all_ifds: list[dict[int, Any]] = [ifd0]
    if ifd1_offset:
        ifd1, _ = _parse_ifd(data, endian, ifd1_offset)
        if ifd1:
            all_ifds.append(ifd1)

    sub_ifds = ifd0.get(_TAG_SUB_IFDS)
    sub_offsets = sub_ifds if isinstance(sub_ifds, list) else ([sub_ifds] if isinstance(sub_ifds, int) else [])
    for sub_off in sub_offsets:
        if isinstance(sub_off, int) and sub_off > 0:
            sub_tags, _ = _parse_ifd(data, endian, sub_off)
            if sub_tags:
                all_ifds.append(sub_tags)

    exif_tags: dict[int, Any] = {}
    exif_off = ifd0.get(_TAG_EXIF_IFD_POINTER)
    if isinstance(exif_off, int) and exif_off > 0:
        exif_tags, _ = _parse_ifd(data, endian, exif_off)

    # Collect (width, height) candidates across IFD0 + SubIFDs
    dims: list[tuple[int, int]] = []
    for tags in all_ifds:
        w = tags.get(_TAG_IMAGE_WIDTH)
        h = tags.get(_TAG_IMAGE_LENGTH)
        if isinstance(w, int) and isinstance(h, int) and w > 0 and h > 0:
            dims.append((w, h))

    make = str(ifd0.get(_TAG_MAKE, "") or "").strip()
    model = str(ifd0.get(_TAG_MODEL, "") or "").strip()
    camera_model = f"{make} {model}".strip() if make and not model.upper().startswith(make.upper()) else (model or make or "Leica M10")

    allowed_dims = CAMERA_DNG_RULES.get(
        camera_model.upper(), CAMERA_DNG_RULES["LEICA_M10_DEFAULT"]
    )
    matched_dim: tuple[int, int] | None = None
    for w, h in dims:
        if (w, h) in allowed_dims or (h, w) in allowed_dims:
            matched_dim = (w, h)
            break

    if matched_dim is None:
        raise InvalidDngValidationError(
            f"Unsupported DNG dimensions {dims} for camera '{camera_model}'. Expected Leica M10 24MP DNG (5976x3992 / 5984x3992)."
        )

    lens_model = str(exif_tags.get(_TAG_LENS_MODEL, "") or "").strip()
    shutter_speed = _format_shutter(exif_tags.get(_TAG_EXPOSURE_TIME))
    aperture = _format_aperture(exif_tags.get(_TAG_FNUMBER))
    raw_iso = exif_tags.get(_TAG_ISO_SPEED)
    iso = int(raw_iso) if isinstance(raw_iso, int) and raw_iso > 0 else 100
    captured_at = str(exif_tags.get(_TAG_DATETIME_ORIGINAL, "") or "").strip()
    preview_jpeg = _extract_jpeg_from_ifds(data, all_ifds)

    return DngMetadata(
        width=matched_dim[0],
        height=matched_dim[1],
        camera_model=camera_model,
        lens_model=lens_model,
        lens_code_6bit="",
        shutter_speed=shutter_speed,
        aperture=aperture,
        iso=iso,
        captured_at=captured_at,
        embedded_preview_jpeg=preview_jpeg,
    )


def generate_safelight_latent_jpeg(
    preview_jpeg: bytes | None,
    *,
    width: int = 800,
    height: int = 534,
) -> bytes:
    """Create Option B low-contrast monochrome safelight latent image (zero Modal cost)."""
    if preview_jpeg:
        try:
            with Image.open(io.BytesIO(preview_jpeg)) as src:
                img = ImageOps.exif_transpose(src).convert("L")
                img.thumbnail((800, 800), Image.Resampling.BILINEAR)
        except Exception:
            img = Image.new("L", (width, height), color=28)
    else:
        img = Image.new("L", (width, height), color=28)

    # Low-contrast darkroom safelight tone (dark matte monochrome with warm amber hint)
    soft = ImageEnhance.Contrast(img).enhance(0.55)
    soft = ImageEnhance.Brightness(soft).enhance(0.45)
    tinted = ImageOps.colorize(soft, black="#0D0B09", white="#7A5629")
    buf = io.BytesIO()
    tinted.save(buf, format="JPEG", quality=82, optimize=True)
    return buf.getvalue()
