"""Pure-Python TIFF/DNG validator, metadata extractor, and Option B safelight latent generator.

Zero heavy local RAW decoding or film rendering runs on mac-server (Redline #1).
"""

from __future__ import annotations

import functools
import io
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Any, BinaryIO

from PIL import Image, ImageEnhance, ImageOps

SUPPORTED_RAW_EXTENSIONS: frozenset[str] = frozenset(
    {".dng", ".arw", ".raf", ".cr2", ".cr3", ".nef", ".orf", ".rw2", ".pef", ".srw"}
)
_MAX_EMBEDDED_PREVIEW_BYTES = 15 * 1024 * 1024
_MAX_TAG_READ_BYTES = 4096

# Camera validation rules extensible for future bodies (ADR-011).
CAMERA_DNG_RULES: dict[str, set[tuple[int, int]]] = {
    "LEICA M10": {(5984, 3992), (5976, 3992), (5952, 3968)},
    "LEICA_M10_DEFAULT": {(5984, 3992), (5976, 3992)},
}

# TIFF Tag IDs
_TAG_IMAGE_WIDTH = 0x0100
_TAG_IMAGE_LENGTH = 0x0101
_TAG_COMPRESSION = 0x0103
_TAG_PHOTOMETRIC = 0x0106
_TAG_MAKE = 0x010F
_TAG_MODEL = 0x0110
_TAG_STRIP_OFFSETS = 0x0111
_TAG_ORIENTATION = 0x0112
_TAG_STRIP_BYTE_COUNTS = 0x0117
_TAG_DATETIME = 0x0132
_TAG_SUB_IFDS = 0x014A
_TAG_JPEG_INTERCHANGE_FORMAT = 0x0201
_TAG_JPEG_INTERCHANGE_LENGTH = 0x0202
_TAG_EXIF_IFD_POINTER = 0x8769
_TAG_EXPOSURE_TIME = 0x829A
_TAG_FNUMBER = 0x829D
_TAG_ISO_SPEED = 0x8827
_TAG_DATETIME_ORIGINAL = 0x9003
_TAG_DATETIME_DIGITIZED = 0x9004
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
    orientation: int = 1


@dataclass(frozen=True)
class RawFileInspection:
    ext: str
    importable: bool
    unsupported_reason: str | None
    camera_model: str
    captured_at: str
    has_preview: bool
    orientation: int
    preview_offset: int
    preview_length: int


def _read_tag_value(
    data: bytes, endian: str, tag_type: int, count: int, value_offset_bytes: bytes
) -> Any:
    return _read_tag_value_fp(
        io.BytesIO(data), len(data), endian, tag_type, count, value_offset_bytes
    )


def _parse_ifd(data: bytes, endian: str, offset: int) -> tuple[dict[int, Any], int]:
    return _parse_ifd_fp(io.BytesIO(data), len(data), endian, offset, restrict_tags=False)


_TAG_AS_SHOT_NEUTRAL = 0xC628
_TAG_AS_SHOT_WHITE_XY = 0xC629


def estimate_as_shot_kelvin_from_file(dng_path: Path) -> float | None:
    """Estimate scene As-Shot Kelvin from TIFF IFD0 header tags (<= 64 KiB, zero RAW decode)."""
    try:
        with dng_path.open("rb") as fh:
            head = fh.read(65536)
    except OSError:
        return None
    if len(head) < 16:
        return None
    magic = head[:4]
    if magic == b"II\x2a\x00":
        endian = "<"
    elif magic == b"MM\x00\x2a":
        endian = ">"
    else:
        return None

    ifd0_off = struct.unpack(f"{endian}I", head[4:8])[0]
    if ifd0_off <= 0 or ifd0_off + 2 > len(head):
        return None
    num_entries = struct.unpack(f"{endian}H", head[ifd0_off : ifd0_off + 2])[0]
    pos = ifd0_off + 2
    for _ in range(num_entries):
        if pos + 12 > len(head):
            break
        tag_id, tag_type, count, val_off = struct.unpack(
            f"{endian}HHII", head[pos : pos + 12]
        )
        pos += 12
        if (
            tag_id == _TAG_AS_SHOT_NEUTRAL
            and tag_type == 5
            and count == 3
            and val_off + 24 <= len(head)
        ):
            vals = struct.unpack(f"{endian}6I", head[val_off : val_off + 24])
            r_n = vals[0] / vals[1] if vals[1] else 0.0
            b_n = vals[4] / vals[5] if vals[5] else 0.0
            if r_n > 0.0 and b_n > 0.0:
                rb_ratio = b_n / r_n
                est = 5500.0 * (rb_ratio**0.85)
                return round(max(2200.0, min(12000.0, est)), 0)
        elif (
            tag_id == _TAG_AS_SHOT_WHITE_XY
            and tag_type == 5
            and count == 2
            and val_off + 16 <= len(head)
        ):
            vals = struct.unpack(f"{endian}4I", head[val_off : val_off + 16])
            x = vals[0] / vals[1] if vals[1] else 0.0
            y = vals[2] / vals[3] if vals[3] else 0.0
            if 0.15 < x < 0.65 and 0.15 < y < 0.65:
                n = (x - 0.3320) / (0.1858 - y)
                cct = 449.0 * (n**3) + 3525.0 * (n**2) + 6823.3 * n + 5520.33
                return round(max(2200.0, min(12000.0, cct)), 0)
    return None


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
    candidates: list[tuple[int, bytes]] = []
    for tags in ifd_list:
        w = tags.get(_TAG_IMAGE_WIDTH)
        width = int(w) if isinstance(w, int) and w > 0 else 0

        off = tags.get(_TAG_JPEG_INTERCHANGE_FORMAT)
        length = tags.get(_TAG_JPEG_INTERCHANGE_LENGTH)
        if isinstance(off, int) and isinstance(length, int) and off > 0 and length > 100 and off + length <= len(data):
            candidate = data[off : off + length]
            if candidate[:2] == b"\xff\xd8":
                candidates.append((width, candidate))

        # Leica M10 / TIFF-EP DNGs store embedded RGB JPEG previews in SubIFDs via StripOffsets/StripByteCounts
        strip_off = tags.get(_TAG_STRIP_OFFSETS)
        strip_len = tags.get(_TAG_STRIP_BYTE_COUNTS)
        compression = tags.get(_TAG_COMPRESSION)
        photometric = tags.get(_TAG_PHOTOMETRIC)
        if (
            isinstance(strip_off, int)
            and isinstance(strip_len, int)
            and strip_off > 0
            and strip_len > 100
            and strip_off + strip_len <= len(data)
            and photometric != 32803
            and compression in (6, 7)
        ):
            candidate = data[strip_off : strip_off + strip_len]
            if candidate[:2] == b"\xff\xd8":
                candidates.append((width, candidate))

    if not candidates:
        return None
    mid_res = [c for c in candidates if 800 <= c[0] <= 2500]
    pool = mid_res if mid_res else candidates
    return max(pool, key=lambda item: len(item[1]))[1]


def _read_tag_value_fp(
    fp: BinaryIO, file_size: int, endian: str, tag_type: int, count: int, value_offset_bytes: bytes
) -> Any:
    unit_size = _TYPE_SIZES.get(tag_type, 1)
    total_bytes = unit_size * count
    if total_bytes <= 0:
        return None
    if total_bytes <= 4:
        raw = value_offset_bytes[:total_bytes]
    else:
        if total_bytes > _MAX_TAG_READ_BYTES:
            return None
        offset = struct.unpack(f"{endian}I", value_offset_bytes)[0]
        if offset <= 0 or offset + total_bytes > file_size:
            return None
        cur = fp.tell()
        fp.seek(offset)
        raw = fp.read(total_bytes)
        fp.seek(cur)
        if len(raw) < total_bytes:
            return None

    if tag_type == 2:  # ASCII
        return raw.split(b"\x00", 1)[0].decode("utf-8", errors="replace").strip()
    if tag_type == 1:  # BYTE
        return list(raw)
    if tag_type == 3:  # SHORT
        vals = struct.unpack(f"{endian}{count}H", raw)
        return vals[0] if count == 1 else list(vals)
    if tag_type == 4:  # LONG
        vals = struct.unpack(f"{endian}{count}I", raw)
        return vals[0] if count == 1 else list(vals)
    if tag_type == 5 and len(raw) >= 8:  # RATIONAL
        num, den = struct.unpack(f"{endian}2I", raw[:8])
        return (num, den)
    return raw


_FAST_PARSE_TAGS: frozenset[int] = frozenset(
    {
        _TAG_IMAGE_WIDTH,
        _TAG_IMAGE_LENGTH,
        _TAG_COMPRESSION,
        _TAG_PHOTOMETRIC,
        _TAG_MAKE,
        _TAG_MODEL,
        _TAG_STRIP_OFFSETS,
        _TAG_ORIENTATION,
        _TAG_STRIP_BYTE_COUNTS,
        _TAG_DATETIME,
        _TAG_SUB_IFDS,
        _TAG_JPEG_INTERCHANGE_FORMAT,
        _TAG_JPEG_INTERCHANGE_LENGTH,
        _TAG_EXIF_IFD_POINTER,
        _TAG_DATETIME_ORIGINAL,
        _TAG_DATETIME_DIGITIZED,
        _TAG_DNG_VERSION,
    }
)


def _parse_ifd_fp(
    fp: BinaryIO,
    file_size: int,
    endian: str,
    offset: int,
    *,
    restrict_tags: bool = True,
) -> tuple[dict[int, Any], int]:
    if offset <= 0 or offset + 2 > file_size:
        return {}, 0
    fp.seek(offset)
    count_raw = fp.read(2)
    if len(count_raw) < 2:
        return {}, 0
    num_entries = struct.unpack(f"{endian}H", count_raw)[0]
    if num_entries <= 0 or num_entries > 4096:
        return {}, 0
    entries_bytes = fp.read(num_entries * 12)
    if len(entries_bytes) < num_entries * 12:
        num_entries = len(entries_bytes) // 12
    next_ifd_raw = fp.read(4)
    next_ifd = struct.unpack(f"{endian}I", next_ifd_raw)[0] if len(next_ifd_raw) == 4 else 0

    tags: dict[int, Any] = {}
    for i in range(num_entries):
        entry = entries_bytes[i * 12 : (i + 1) * 12]
        tag_id, tag_type, count = struct.unpack(f"{endian}HHI", entry[:8])
        if restrict_tags and tag_id not in _FAST_PARSE_TAGS:
            continue
        tags[tag_id] = _read_tag_value_fp(fp, file_size, endian, tag_type, count, entry[8:12])
    return tags, next_ifd


def _is_jpeg_soi_at(fp: BinaryIO, file_size: int, offset: int, length: int) -> bool:
    if offset <= 0 or length <= 100 or length > _MAX_EMBEDDED_PREVIEW_BYTES:
        return False
    if offset + length > file_size:
        return False
    fp.seek(offset)
    return fp.read(2) == b"\xff\xd8"


def _find_preview_span_fp(
    fp: BinaryIO, file_size: int, ifd_list: list[dict[int, Any]]
) -> tuple[int, int]:
    candidates: list[tuple[int, int, int]] = []  # (width, offset, length)
    for tags in ifd_list:
        w = tags.get(_TAG_IMAGE_WIDTH)
        width = int(w) if isinstance(w, int) and w > 0 else 0

        off = tags.get(_TAG_JPEG_INTERCHANGE_FORMAT)
        length = tags.get(_TAG_JPEG_INTERCHANGE_LENGTH)
        if isinstance(off, int) and isinstance(length, int) and _is_jpeg_soi_at(fp, file_size, off, length):
            candidates.append((width, off, length))

        strip_off = tags.get(_TAG_STRIP_OFFSETS)
        strip_len = tags.get(_TAG_STRIP_BYTE_COUNTS)
        compression = tags.get(_TAG_COMPRESSION)
        photometric = tags.get(_TAG_PHOTOMETRIC)
        if (
            isinstance(strip_off, int)
            and isinstance(strip_len, int)
            and photometric != 32803
            and compression in (6, 7)
            and _is_jpeg_soi_at(fp, file_size, strip_off, strip_len)
        ):
            candidates.append((width, strip_off, strip_len))

    if not candidates:
        return 0, 0
    mid_res = [c for c in candidates if 800 <= c[0] <= 2500]
    pool = mid_res if mid_res else candidates
    _, best_off, best_len = max(pool, key=lambda item: item[2])
    return best_off, best_len


def _extract_jpeg_app1_exif(
    fp: BinaryIO, file_size: int, jpeg_off: int, jpeg_len: int
) -> tuple[str, str, int]:
    """Seek into an embedded JPEG and parse its APP1 Exif TIFF block without full decoding."""
    if jpeg_off <= 0 or jpeg_len < 4 or jpeg_off >= file_size:
        return "", "", 1
    fp.seek(jpeg_off)
    buf = fp.read(min(jpeg_len, 65536))
    if len(buf) < 4 or buf[:2] != b"\xff\xd8":
        return "", "", 1

    pos = 2
    buf_len = len(buf)
    while pos < buf_len:
        if buf[pos] != 0xFF:
            pos += 1
            continue
        while pos < buf_len and buf[pos] == 0xFF:
            pos += 1
        if pos >= buf_len:
            break
        marker = buf[pos]
        pos += 1
        if marker in (0xD9, 0xDA):  # EOI or SOS
            break
        if marker == 0x01 or 0xD0 <= marker <= 0xD8:
            continue
        if pos + 2 > buf_len:
            break
        seg_len = struct.unpack(">H", buf[pos : pos + 2])[0]
        if seg_len < 2 or pos + seg_len > buf_len:
            break
        payload = buf[pos + 2 : pos + seg_len]
        pos += seg_len

        if marker == 0xE1 and payload.startswith(b"Exif\x00\x00"):
            tiff_bytes = payload[6:]
            if len(tiff_bytes) < 8:
                continue
            magic = tiff_bytes[:4]
            if magic == b"II\x2a\x00":
                endian = "<"
            elif magic == b"MM\x00\x2a":
                endian = ">"
            else:
                continue
            ifd0_offset = struct.unpack(f"{endian}I", tiff_bytes[4:8])[0]
            tfp = io.BytesIO(tiff_bytes)
            ifd0, _ = _parse_ifd_fp(tfp, len(tiff_bytes), endian, ifd0_offset)
            if not ifd0:
                continue
            exif_tags: dict[int, Any] = {}
            exif_off = ifd0.get(_TAG_EXIF_IFD_POINTER)
            if isinstance(exif_off, int) and 0 < exif_off < len(tiff_bytes):
                exif_tags, _ = _parse_ifd_fp(tfp, len(tiff_bytes), endian, exif_off)

            make = str(ifd0.get(_TAG_MAKE, "") or "").strip()
            model = str(ifd0.get(_TAG_MODEL, "") or "").strip()
            camera_model = (
                f"{make} {model}".strip()
                if make and not model.upper().startswith(make.upper())
                else (model or make)
            )
            captured_at = str(
                exif_tags.get(_TAG_DATETIME_ORIGINAL)
                or exif_tags.get(_TAG_DATETIME_DIGITIZED)
                or ifd0.get(_TAG_DATETIME)
                or ""
            ).strip()
            raw_orientation = ifd0.get(_TAG_ORIENTATION, 1)
            orientation = (
                int(raw_orientation)
                if isinstance(raw_orientation, int) and 1 <= raw_orientation <= 8
                else 1
            )
            return camera_model, captured_at, orientation
    return "", "", 1


def _inspect_raw_file_cached(path_str: str, mtime_ns: int, file_size: int) -> RawFileInspection:
    del mtime_ns  # part of LRU cache key
    path = Path(path_str)
    ext = path.suffix.lstrip(".").upper()
    is_dng = ext == "DNG"

    try:
        with path.open("rb") as fp:
            # Fujifilm RAF header: magic "FUJIFILMCCD-RAW ", model at 28..60, JPEG offset/len at 84..92
            if ext == "RAF":
                header = fp.read(160)
                if len(header) >= 92 and header[:16] == b"FUJIFILMCCD-RAW ":
                    jpeg_off, jpeg_len = struct.unpack(">II", header[84:92])
                    has_prev = _is_jpeg_soi_at(fp, file_size, jpeg_off, jpeg_len)
                    camera_model = ""
                    captured_at = ""
                    orientation = 1
                    if has_prev:
                        camera_model, captured_at, orientation = _extract_jpeg_app1_exif(
                            fp, file_size, jpeg_off, jpeg_len
                        )
                    if not camera_model:
                        hdr_model = (
                            header[28:60].split(b"\x00", 1)[0].decode("ascii", errors="ignore").strip()
                        )
                        if hdr_model:
                            camera_model = (
                                hdr_model
                                if hdr_model.upper().startswith("FUJI")
                                else f"FUJIFILM {hdr_model}"
                            )
                        else:
                            camera_model = "FUJIFILM"
                    return RawFileInspection(
                        ext=ext,
                        importable=False,
                        unsupported_reason="UNSUPPORTED_FORMAT",
                        camera_model=camera_model,
                        captured_at=captured_at,
                        has_preview=has_prev,
                        orientation=orientation,
                        preview_offset=jpeg_off if has_prev else 0,
                        preview_length=jpeg_len if has_prev else 0,
                    )
                return RawFileInspection(
                    ext=ext,
                    importable=False,
                    unsupported_reason="UNSUPPORTED_FORMAT",
                    camera_model="FUJIFILM",
                    captured_at="",
                    has_preview=False,
                    orientation=1,
                    preview_offset=0,
                    preview_length=0,
                )

            if file_size < 16:
                return RawFileInspection(
                    ext=ext,
                    importable=False,
                    unsupported_reason="CORRUPTED" if is_dng else "UNSUPPORTED_FORMAT",
                    camera_model="",
                    captured_at="",
                    has_preview=False,
                    orientation=1,
                    preview_offset=0,
                    preview_length=0,
                )

            magic = fp.read(4)
            if magic == b"II\x2a\x00":
                endian = "<"
            elif magic == b"MM\x00\x2a":
                endian = ">"
            else:
                return RawFileInspection(
                    ext=ext,
                    importable=False,
                    unsupported_reason="NOT_VALID_DNG" if is_dng else "UNSUPPORTED_FORMAT",
                    camera_model="",
                    captured_at="",
                    has_preview=False,
                    orientation=1,
                    preview_offset=0,
                    preview_length=0,
                )

            ifd0_off_raw = fp.read(4)
            if len(ifd0_off_raw) < 4:
                return RawFileInspection(
                    ext=ext,
                    importable=False,
                    unsupported_reason="CORRUPTED" if is_dng else "UNSUPPORTED_FORMAT",
                    camera_model="",
                    captured_at="",
                    has_preview=False,
                    orientation=1,
                    preview_offset=0,
                    preview_length=0,
                )
            ifd0_offset = struct.unpack(f"{endian}I", ifd0_off_raw)[0]
            ifd0, ifd1_offset = _parse_ifd_fp(fp, file_size, endian, ifd0_offset)
            if not ifd0:
                return RawFileInspection(
                    ext=ext,
                    importable=False,
                    unsupported_reason="CORRUPTED" if is_dng else "UNSUPPORTED_FORMAT",
                    camera_model="",
                    captured_at="",
                    has_preview=False,
                    orientation=1,
                    preview_offset=0,
                    preview_length=0,
                )

            all_ifds: list[dict[int, Any]] = [ifd0]
            visited: set[int] = {ifd0_offset}
            next_off = ifd1_offset
            # Follow IFD chain safely (bounded to avoid malformed cycles)
            for _ in range(8):
                if not next_off or next_off in visited or next_off >= file_size:
                    break
                visited.add(next_off)
                ifd_n, next_off = _parse_ifd_fp(fp, file_size, endian, next_off)
                if not ifd_n:
                    break
                all_ifds.append(ifd_n)

            # Follow SubIFDs
            sub_queue: list[int] = []
            sub_ifds = ifd0.get(_TAG_SUB_IFDS)
            if isinstance(sub_ifds, list):
                sub_queue.extend(x for x in sub_ifds if isinstance(x, int) and x > 0)
            elif isinstance(sub_ifds, int) and sub_ifds > 0:
                sub_queue.append(sub_ifds)

            for sub_off in sub_queue[:16]:
                if sub_off in visited or sub_off >= file_size:
                    continue
                visited.add(sub_off)
                sub_tags, _ = _parse_ifd_fp(fp, file_size, endian, sub_off)
                if sub_tags:
                    all_ifds.append(sub_tags)

            exif_tags: dict[int, Any] = {}
            exif_off = ifd0.get(_TAG_EXIF_IFD_POINTER)
            if isinstance(exif_off, int) and 0 < exif_off < file_size:
                exif_tags, _ = _parse_ifd_fp(fp, file_size, endian, exif_off)

            make = str(ifd0.get(_TAG_MAKE, "") or "").strip()
            model = str(ifd0.get(_TAG_MODEL, "") or "").strip()
            camera_model = (
                f"{make} {model}".strip()
                if make and not model.upper().startswith(make.upper())
                else (model or make)
            )
            captured_at = str(
                exif_tags.get(_TAG_DATETIME_ORIGINAL)
                or exif_tags.get(_TAG_DATETIME_DIGITIZED)
                or ifd0.get(_TAG_DATETIME)
                or ""
            ).strip()
            raw_orientation = ifd0.get(_TAG_ORIENTATION, 1)
            orientation = (
                int(raw_orientation)
                if isinstance(raw_orientation, int) and 1 <= raw_orientation <= 8
                else 1
            )
            prev_off, prev_len = _find_preview_span_fp(fp, file_size, all_ifds)
            has_preview = prev_len > 0

            if not is_dng:
                return RawFileInspection(
                    ext=ext,
                    importable=False,
                    unsupported_reason="UNSUPPORTED_FORMAT",
                    camera_model=camera_model,
                    captured_at=captured_at,
                    has_preview=has_preview,
                    orientation=orientation,
                    preview_offset=prev_off,
                    preview_length=prev_len,
                )

            if _TAG_DNG_VERSION not in ifd0:
                return RawFileInspection(
                    ext=ext,
                    importable=False,
                    unsupported_reason="NOT_VALID_DNG",
                    camera_model=camera_model,
                    captured_at=captured_at,
                    has_preview=has_preview,
                    orientation=orientation,
                    preview_offset=prev_off,
                    preview_length=prev_len,
                )

            upper_cam = camera_model.upper()
            is_known_m10 = upper_cam in CAMERA_DNG_RULES or "LEICA M10" in upper_cam
            if not is_known_m10:
                return RawFileInspection(
                    ext=ext,
                    importable=False,
                    unsupported_reason="UNSUPPORTED_CAMERA",
                    camera_model=camera_model,
                    captured_at=captured_at,
                    has_preview=has_preview,
                    orientation=orientation,
                    preview_offset=prev_off,
                    preview_length=prev_len,
                )

            dims: list[tuple[int, int]] = []
            for tags in all_ifds:
                w = tags.get(_TAG_IMAGE_WIDTH)
                h = tags.get(_TAG_IMAGE_LENGTH)
                if isinstance(w, int) and isinstance(h, int) and w > 0 and h > 0:
                    dims.append((w, h))

            allowed_dims = CAMERA_DNG_RULES.get(upper_cam, CAMERA_DNG_RULES["LEICA_M10_DEFAULT"])
            matched = any((w, h) in allowed_dims or (h, w) in allowed_dims for w, h in dims)
            return RawFileInspection(
                ext=ext,
                importable=matched,
                unsupported_reason=None if matched else "UNSUPPORTED_DIMENSIONS",
                camera_model=camera_model or "Leica M10",
                captured_at=captured_at,
                has_preview=has_preview,
                orientation=orientation,
                preview_offset=prev_off,
                preview_length=prev_len,
            )
    except OSError:
        return RawFileInspection(
            ext=ext,
            importable=False,
            unsupported_reason="CORRUPTED",
            camera_model="",
            captured_at="",
            has_preview=False,
            orientation=1,
            preview_offset=0,
            preview_length=0,
        )


_inspect_raw_file_lru = functools.lru_cache(maxsize=2048)(_inspect_raw_file_cached)


def inspect_raw_file_fast(path: Path) -> RawFileInspection:
    """Inspect a RAW/DNG file via seek-only header reads with bounded in-memory LRU caching."""
    try:
        st = path.stat()
    except OSError:
        return RawFileInspection(
            ext=path.suffix.lstrip(".").upper(),
            importable=False,
            unsupported_reason="CORRUPTED",
            camera_model="",
            captured_at="",
            has_preview=False,
            orientation=1,
            preview_offset=0,
            preview_length=0,
        )
    return _inspect_raw_file_lru(str(path), st.st_mtime_ns, st.st_size)


def render_raw_preview_jpeg_fast(
    path: Path,
    *,
    long_edge: int = 320,
    quality: int = 80,
) -> bytes | None:
    """Seek-extract embedded JPEG preview from DNG/ARW/RAF/etc. and resize without full RAW decode."""
    info = inspect_raw_file_fast(path)
    if not info.has_preview or info.preview_length <= 0:
        return None
    try:
        with path.open("rb") as fp:
            fp.seek(info.preview_offset)
            preview_bytes = fp.read(info.preview_length)
        if len(preview_bytes) < 100 or preview_bytes[:2] != b"\xff\xd8":
            return None
        with Image.open(io.BytesIO(preview_bytes)) as src:
            icc = src.info.get("icc_profile")
            exif_obj = src.getexif()
            had_exif_orient = 0x0112 in exif_obj and exif_obj[0x0112] != 1
            transposed = ImageOps.exif_transpose(src)
            oriented = _apply_ifd_orientation_if_needed(
                transposed, info.orientation, had_exif_orient
            )
            if oriented.mode != "RGB":
                oriented = oriented.convert("RGB")
            oriented.thumbnail((long_edge, long_edge), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            save_kwargs: dict[str, Any] = {
                "format": "JPEG",
                "quality": quality,
                "optimize": True,
            }
            if icc:
                save_kwargs["icc_profile"] = icc
            oriented.save(buf, **save_kwargs)
            return buf.getvalue()
    except Exception:
        return None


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
    raw_orientation = ifd0.get(_TAG_ORIENTATION, 1)
    orientation = int(raw_orientation) if isinstance(raw_orientation, int) and 1 <= raw_orientation <= 8 else 1

    eff_w, eff_h = matched_dim
    if orientation in (5, 6, 7, 8) and eff_w > eff_h:
        eff_w, eff_h = eff_h, eff_w

    return DngMetadata(
        width=eff_w,
        height=eff_h,
        camera_model=camera_model,
        lens_model=lens_model,
        lens_code_6bit="",
        shutter_speed=shutter_speed,
        aperture=aperture,
        iso=iso,
        captured_at=captured_at,
        embedded_preview_jpeg=preview_jpeg,
        orientation=orientation,
    )


def _align_to_3_2(img: Image.Image) -> Image.Image:
    """Center-crop slightly to exact 3:2 (or 2:3 portrait) to match rendered contact ratio."""
    w, h = img.size
    if w <= 0 or h <= 0:
        return img
    target_ratio = 1.5 if w >= h else (2.0 / 3.0)
    cur_ratio = w / h
    if abs(cur_ratio - target_ratio) <= 0.015:
        return img
    if cur_ratio > target_ratio:
        new_w = max(1, round(h * target_ratio))
        left = (w - new_w) // 2
        return img.crop((left, 0, left + new_w, h))
    new_h = max(1, round(w / target_ratio))
    top = (h - new_h) // 2
    return img.crop((0, top, w, top + new_h))


def _apply_ifd_orientation_if_needed(img: Image.Image, orientation: int, preview_had_exif_orient: bool) -> Image.Image:
    if preview_had_exif_orient or orientation == 1:
        return img
    if orientation == 3:
        return img.rotate(180, expand=True)
    if orientation == 6 and img.width >= img.height:
        return img.rotate(-90, expand=True)
    if orientation == 8 and img.width >= img.height:
        return img.rotate(90, expand=True)
    return img


def generate_safelight_latent_jpeg(
    preview_jpeg: bytes | None,
    *,
    width: int = 800,
    height: int = 534,
    orientation: int = 1,
) -> bytes:
    """Create physically oriented, 3:2-aligned 800px monochrome safelight latent JPEG (Orientation=1)."""
    if preview_jpeg:
        try:
            with Image.open(io.BytesIO(preview_jpeg)) as src:
                exif_obj = src.getexif()
                had_exif_orient = 0x0112 in exif_obj and exif_obj[0x0112] != 1
                transposed = ImageOps.exif_transpose(src)
                oriented = _apply_ifd_orientation_if_needed(transposed, orientation, had_exif_orient)
                img = _align_to_3_2(oriented.convert("L"))
                target_size = (800, 534) if img.width >= img.height else (534, 800)
                img = img.resize(target_size, Image.Resampling.BILINEAR)
        except Exception:
            base_size = (height, width) if orientation in (5, 6, 7, 8) else (width, height)
            img = Image.new("L", base_size, color=28)
    else:
        base_size = (height, width) if orientation in (5, 6, 7, 8) else (width, height)
        img = Image.new("L", base_size, color=28)

    # Low-contrast darkroom safelight tone (dark matte monochrome with warm amber hint, readable silhouettes)
    soft = ImageEnhance.Contrast(img).enhance(0.70)
    soft = ImageEnhance.Brightness(soft).enhance(0.64)
    tinted = ImageOps.colorize(soft, black="#0D0B09", white="#9E723C")
    buf = io.BytesIO()
    # Save with no EXIF Orientation tag (implicitly Orientation = 1)
    tinted.save(buf, format="JPEG", quality=82, optimize=True)
    return buf.getvalue()


def extract_color_preview_image(dng_path: Path) -> Image.Image | None:
    """Extract physically oriented full-color embedded preview from a DNG without Modal."""
    try:
        meta = validate_and_inspect_dng(dng_path)
    except Exception:
        return None
    if not meta.embedded_preview_jpeg:
        return None
    try:
        with Image.open(io.BytesIO(meta.embedded_preview_jpeg)) as src:
            exif_obj = src.getexif()
            had_exif_orient = 0x0112 in exif_obj and exif_obj[0x0112] != 1
            transposed = ImageOps.exif_transpose(src)
            oriented = _apply_ifd_orientation_if_needed(
                transposed, meta.orientation, had_exif_orient
            )
            return oriented.convert("RGB")
    except Exception:
        return None


def generate_thumb_jpeg(
    source_jpeg_bytes: bytes,
    *,
    long_edge: int = 320,
    quality: int = 80,
) -> bytes:
    """Generate lightweight 320px-long-edge thumbnail JPEG for 6x6 sleeve Level 1 overview."""
    with Image.open(io.BytesIO(source_jpeg_bytes)) as src:
        icc = src.info.get("icc_profile")
        img = ImageOps.exif_transpose(src)
        if img.mode != "RGB":
            img = img.convert("RGB")
        img.thumbnail((long_edge, long_edge), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        save_kwargs: dict[str, Any] = {
            "format": "JPEG",
            "quality": quality,
            "optimize": True,
        }
        if icc:
            save_kwargs["icc_profile"] = icc
        img.save(buf, **save_kwargs)
        return buf.getvalue()
