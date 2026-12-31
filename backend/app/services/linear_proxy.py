"""Path A 1200px 16-bit Linear Proxy (`FLP1`/`FLP2`) codec, persistent worker, and priority queue.

Runs inside a low-priority `os.nice(19)` persistent subprocess (`max_concurrent=1`, recycled every
24 frames, auto-exits after 30s idle) so the 8GB `mac-server` control plane never suffers uvicorn
RSS bloat or per-frame Python/ORM cold-start overhead while extracting half-res linear sRGB proxies
for the iPhone/iPad Local-First `negs-wasm` darkroom engine (ADR-049 / ADR-054).

`FLP2` (64-byte header) embeds the exact camera-calibrated 3x3 `as_shot_to_daylight` linear sRGB
matrix so client-side `daylight`, `tungsten` (2850K), and `custom` Mired filter WB modes match
upstream `noahhaasis/negs` (`white_balance::prepare` + `white_balance::finish`) to float precision.
"""

from __future__ import annotations

import asyncio
import contextlib
import gzip
import hashlib
import importlib.util
import json
import logging
import math
import os
import struct
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING
from uuid import uuid4

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from app.config import Settings

logger = logging.getLogger(__name__)

FLP1_MAGIC = b"FLP1"
FLP1_HEADER_STRUCT = struct.Struct("<4sHHBBHf16s")
FLP1_HEADER_SIZE = FLP1_HEADER_STRUCT.size  # 32 bytes

FLP2_MAGIC = b"FLP2"
FLP2_HEADER_STRUCT = struct.Struct("<4sHHBBHf9f12s")
FLP2_HEADER_SIZE = FLP2_HEADER_STRUCT.size  # 64 bytes

FLP3_MAGIC = b"FLP3"
FLP3_HEADER_STRUCT = struct.Struct("<4sHHBBHf9f12s")
FLP3_HEADER_SIZE = FLP3_HEADER_STRUCT.size  # 64 bytes

FLP4_MAGIC = b"FLP4"
FLP4_HEADER_STRUCT = FLP3_HEADER_STRUCT
FLP4_HEADER_SIZE = FLP4_HEADER_STRUCT.size  # 64 bytes
FLP4_LOG_K = 1023.0

FLP1_FLAG_MONOCHROME = 0x0001
FLP2_FLAG_HAS_DAYLIGHT_MATRIX = 0x0002
FLP3_FLAG_REC2020 = 0x0004
FLP4_FLAG_LOG10_RCT = 0x0008

LINEAR_PROXY_EXT_V2 = ".flp2.gz"
LINEAR_PROXY_EXT_V3 = ".flp3.gz"
LINEAR_PROXY_EXT_V4 = ".flp4.gz"
DEFAULT_PROXY_MAX_LONG_EDGE = 1200
_GZIP_MAGIC = b"\x1f\x8b"

PRIORITY_INTERACTIVE = 0
PRIORITY_IMPORT = 1
PRIORITY_BACKFILL = 2
PRIORITY_INBOX_PREWARM = 3

VAULT_PROXIES_DIR_NAME = "vault_proxies"

WORKER_MAX_JOBS = 24
WORKER_IDLE_TIMEOUT_SECONDS = 30.0

_TAG_AS_SHOT_NEUTRAL = 0xC628
_TAG_AS_SHOT_WHITE_XY = 0xC629

# Exact linear sRGB -> XYZ (D65) matrix & CIE D-series 6504K whitepoint matching negs
_SRGB_TO_XYZ_D65 = (
    (0.4124564, 0.3575761, 0.1804375),
    (0.2126729, 0.7151522, 0.0721750),
    (0.0193339, 0.1191920, 0.9503041),
)
_WHITEPOINT_D65 = (0.95015469, 1.0, 1.08825907)


def is_current_linear_proxy_relpath(relpath: str | None) -> bool:
    """Return True when relpath points to a current FLP4 compact Log10 Rec.2020 proxy archive."""
    return bool(relpath and relpath.endswith(LINEAR_PROXY_EXT_V4))


def _estimate_as_shot_kelvin_from_file(dng_path: Path) -> float | None:
    """Stdlib-only TIFF IFD0 header reader for AsShotNeutral / AsShotWhiteXY (<= 64 KiB)."""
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
        tag_id, tag_type, count, val_off = struct.unpack(f"{endian}HHII", head[pos : pos + 12])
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


@dataclass(frozen=True)
class Flp1Image:
    width: int
    height: int
    channels: int
    bit_depth: int
    flags: int
    as_shot_kelvin: float
    pixels_u16_le: bytes
    as_shot_to_daylight: tuple[float, ...] | None = None
    format_version: int = 1

    @property
    def is_monochrome(self) -> bool:
        return bool(self.flags & FLP1_FLAG_MONOCHROME)

    @property
    def has_daylight_matrix(self) -> bool:
        return bool(
            (self.flags & FLP2_FLAG_HAS_DAYLIGHT_MATRIX)
            and self.as_shot_to_daylight is not None
            and len(self.as_shot_to_daylight) == 9
        )

    @property
    def is_rec2020(self) -> bool:
        return self.format_version in (3, 4) or bool(self.flags & FLP3_FLAG_REC2020)


def encode_flp1_gz(
    width: int,
    height: int,
    rgb_u16_le_bytes: bytes,
    *,
    as_shot_kelvin: float = 5500.0,
    is_monochrome: bool = False,
    channels: int = 3,
    compresslevel: int = 1,
    as_shot_to_daylight: Sequence[float] | None = None,
) -> bytes:
    """Encode packed little-endian uint16 linear sRGB pixels into gzipped `FLP1`/`FLP2` payload."""
    if width <= 0 or height <= 0 or width > 65535 or height > 65535:
        raise ValueError(f"Invalid FLP dimensions: {width}x{height}")
    if channels not in (1, 3):
        raise ValueError(f"Unsupported FLP channel count: {channels}")
    expected_len = width * height * channels * 2
    if len(rgb_u16_le_bytes) != expected_len:
        raise ValueError(
            f"FLP pixel byte count mismatch: got {len(rgb_u16_le_bytes)}, expected {expected_len}"
        )
    flags = FLP1_FLAG_MONOCHROME if is_monochrome else 0
    if as_shot_to_daylight is not None:
        if len(as_shot_to_daylight) != 9:
            raise ValueError(
                f"FLP2 daylight matrix must contain 9 floats, got {len(as_shot_to_daylight)}"
            )
        mat9 = tuple(float(v) for v in as_shot_to_daylight)
        if not all(math.isfinite(v) for v in mat9):
            raise ValueError("FLP2 daylight matrix contains non-finite values.")
        flags |= FLP2_FLAG_HAS_DAYLIGHT_MATRIX
        header = FLP2_HEADER_STRUCT.pack(
            FLP2_MAGIC,
            width,
            height,
            channels,
            16,
            flags,
            float(as_shot_kelvin),
            *mat9,
            b"\x00" * 12,
        )
    else:
        header = FLP1_HEADER_STRUCT.pack(
            FLP1_MAGIC,
            width,
            height,
            channels,
            16,
            flags,
            float(as_shot_kelvin),
            b"\x00" * 16,
        )
    return gzip.compress(header + rgb_u16_le_bytes, compresslevel=compresslevel, mtime=0)


def encode_flp3_gz(
    width: int,
    height: int,
    rgb_u16_le_bytes: bytes,
    *,
    as_shot_kelvin: float = 5500.0,
    is_monochrome: bool = False,
    channels: int = 3,
    compresslevel: int = 1,
    as_shot_to_daylight: Sequence[float] | None = None,
) -> bytes:
    """Encode packed little-endian uint16 linear Rec.2020 pixels into gzipped `FLP3` payload."""
    if width <= 0 or height <= 0 or width > 65535 or height > 65535:
        raise ValueError(f"Invalid FLP3 dimensions: {width}x{height}")
    if channels not in (1, 3):
        raise ValueError(f"Unsupported FLP3 channel count: {channels}")
    expected_len = width * height * channels * 2
    if len(rgb_u16_le_bytes) != expected_len:
        raise ValueError(
            f"FLP3 pixel byte count mismatch: got {len(rgb_u16_le_bytes)}, expected {expected_len}"
        )
    flags = FLP3_FLAG_REC2020 | (FLP1_FLAG_MONOCHROME if is_monochrome else 0)
    if as_shot_to_daylight is not None:
        if len(as_shot_to_daylight) != 9:
            raise ValueError(
                f"FLP3 daylight matrix must contain 9 floats, got {len(as_shot_to_daylight)}"
            )
        mat9 = tuple(float(v) for v in as_shot_to_daylight)
        if not all(math.isfinite(v) for v in mat9):
            raise ValueError("FLP3 daylight matrix contains non-finite values.")
        flags |= FLP2_FLAG_HAS_DAYLIGHT_MATRIX
    else:
        mat9 = (0.0,) * 9
    header = FLP3_HEADER_STRUCT.pack(
        FLP3_MAGIC,
        width,
        height,
        channels,
        16,
        flags,
        float(as_shot_kelvin),
        *mat9,
        b"\x00" * 12,
    )
    return gzip.compress(header + rgb_u16_le_bytes, compresslevel=compresslevel, mtime=0)


def _flp4_encode_plane(plane) -> bytes:  # type: ignore[no-untyped-def]
    import numpy as np

    h, w = plane.shape
    a = np.zeros_like(plane)
    a[:, 1:] = plane[:, :-1]
    b = np.zeros_like(plane)
    b[1:, :] = plane[:-1, :]
    c = np.zeros_like(plane)
    c[1:, 1:] = plane[:-1, :-1]
    mn = np.minimum(a, b)
    mx = np.maximum(a, b)
    pred = np.where(c >= mx, mn, np.where(c <= mn, mx, a + b - c))
    d = (plane - pred).ravel()
    small = (d >= -127) & (d <= 127)
    esc_cnt = int((~small).sum())
    main_b = np.where(small, d + 128, 0).astype(np.uint8)
    esc_b = d[~small].astype("<i2").tobytes() if esc_cnt > 0 else b""
    return struct.pack("<I", esc_cnt) + main_b.tobytes() + esc_b


def _flp4_encode_plane_py(vals: list[int], w: int, h: int) -> bytes:
    n = w * h
    main_b = bytearray(n)
    esc: list[int] = []
    for y in range(h):
        row = y * w
        up = row - w
        for x in range(w):
            i = row + x
            a = vals[i - 1] if x > 0 else 0
            b = vals[up + x] if y > 0 else 0
            c = vals[up + x - 1] if (x > 0 and y > 0) else 0
            mn = a if a < b else b
            mx = b if a < b else a
            pred = mn if c >= mx else (mx if c <= mn else a + b - c)
            d = vals[i] - pred
            if -127 <= d <= 127:
                main_b[i] = d + 128
            else:
                main_b[i] = 0
                esc.append(d)
    esc_b = struct.pack(f"<{len(esc)}h", *esc) if esc else b""
    return struct.pack("<I", len(esc)) + bytes(main_b) + esc_b


def _flp4_decode_plane(buf: bytes, offset: int, width: int, height: int) -> tuple[list[int], int]:
    n = width * height
    (esc_cnt,) = struct.unpack_from("<I", buf, offset)
    pos = offset + 4
    main_end = pos + n
    esc_end = main_end + esc_cnt * 2
    if esc_end > len(buf):
        raise ValueError("FLP4 plane truncated.")
    m_bytes = buf[pos:main_end]
    e_list = list(struct.unpack_from(f"<{esc_cnt}h", buf, main_end)) if esc_cnt > 0 else []
    esc_idx = 0
    o_list = [0] * n
    for y in range(height):
        row = y * width
        up_row = row - width
        for x in range(width):
            idx = row + x
            mv = m_bytes[idx]
            if mv == 0:
                d = e_list[esc_idx]
                esc_idx += 1
            else:
                d = mv - 128
            a = o_list[idx - 1] if x > 0 else 0
            b = o_list[up_row + x] if y > 0 else 0
            c = o_list[up_row + x - 1] if (x > 0 and y > 0) else 0
            mn = a if a < b else b
            mx = b if a < b else a
            if c >= mx:
                pred = mn
            elif c <= mn:
                pred = mx
            else:
                pred = a + b - c
            o_list[idx] = pred + d
    return o_list, esc_end


def encode_flp4_gz(
    width: int,
    height: int,
    rgb_u16_le_bytes: bytes,
    *,
    as_shot_kelvin: float = 5500.0,
    is_monochrome: bool = False,
    channels: int = 3,
    compresslevel: int = 3,
    as_shot_to_daylight: Sequence[float] | None = None,
    log_k: float = FLP4_LOG_K,
) -> bytes:
    """Encode packed little-endian uint16 linear Rec.2020 pixels into compact gzipped `FLP4`."""
    if width <= 0 or height <= 0 or width > 65535 or height > 65535:
        raise ValueError(f"Invalid FLP4 dimensions: {width}x{height}")
    if channels not in (1, 3):
        raise ValueError(f"Unsupported FLP4 channel count: {channels}")
    expected_len = width * height * channels * 2
    if len(rgb_u16_le_bytes) != expected_len:
        raise ValueError(
            f"FLP4 pixel byte count mismatch: got {len(rgb_u16_le_bytes)}, expected {expected_len}"
        )
    k = float(log_k) if math.isfinite(log_k) and log_k > 0.0 else FLP4_LOG_K
    flags = FLP3_FLAG_REC2020 | FLP4_FLAG_LOG10_RCT | (FLP1_FLAG_MONOCHROME if is_monochrome else 0)
    if as_shot_to_daylight is not None:
        if len(as_shot_to_daylight) != 9:
            raise ValueError(
                f"FLP4 daylight matrix must contain 9 floats, got {len(as_shot_to_daylight)}"
            )
        mat9 = tuple(float(v) for v in as_shot_to_daylight)
        if not all(math.isfinite(v) for v in mat9):
            raise ValueError("FLP4 daylight matrix contains non-finite values.")
        flags |= FLP2_FLAG_HAS_DAYLIGHT_MATRIX
    else:
        mat9 = (0.0,) * 9

    reserved = struct.pack("<f", k) + b"\x00" * 8
    header = FLP4_HEADER_STRUCT.pack(
        FLP4_MAGIC,
        width,
        height,
        channels,
        10,
        flags,
        float(as_shot_kelvin),
        *mat9,
        reserved,
    )

    inv_log = 1023.0 / math.log2(1.0 + k)
    try:
        import numpy as np

        lin = (
            np.frombuffer(rgb_u16_le_bytes, dtype="<u2")
            .reshape(height, width, channels)
            .astype(np.float32)
            * (1.0 / 65535.0)
        )
        lin = np.clip(lin, 0.0, 1.0)
        q = np.clip(np.rint(np.log2(1.0 + k * lin) * inv_log), 0, 1023).astype(np.int32)
        if channels == 3:
            r = q[:, :, 0]
            g = q[:, :, 1]
            b = q[:, :, 2]
            y_p = (r + 2 * g + b) >> 2
            u_p = b - g
            v_p = r - g
            body = _flp4_encode_plane(y_p) + _flp4_encode_plane(u_p) + _flp4_encode_plane(v_p)
        else:
            body = _flp4_encode_plane(q[:, :, 0])
    except ImportError:
        n = width * height
        vals = struct.unpack(f"<{n * channels}H", rgb_u16_le_bytes)
        q_list = [max(0, min(1023, round(math.log2(1.0 + k * (v / 65535.0)) * inv_log))) for v in vals]
        if channels == 3:
            ys = [0] * n
            us = [0] * n
            vs = [0] * n
            for i in range(n):
                r, g, b = q_list[i * 3], q_list[i * 3 + 1], q_list[i * 3 + 2]
                ys[i] = (r + 2 * g + b) >> 2
                us[i] = b - g
                vs[i] = r - g
            body = (
                _flp4_encode_plane_py(ys, width, height)
                + _flp4_encode_plane_py(us, width, height)
                + _flp4_encode_plane_py(vs, width, height)
            )
        else:
            body = _flp4_encode_plane_py(q_list, width, height)

    return gzip.compress(header + body, compresslevel=compresslevel, mtime=0)


def transcode_flp3_to_flp4(flp3_path: Path, flp4_path: Path, *, compresslevel: int = 3) -> bool:
    """Fast lossless-pipeline transcode from `.flp3.gz` to compact `.flp4.gz` without rawpy."""
    if not flp3_path.is_file():
        return False
    decoded = decode_flp1_gz(flp3_path.read_bytes())
    if not decoded.is_rec2020:
        return False
    payload = encode_flp4_gz(
        decoded.width,
        decoded.height,
        decoded.pixels_u16_le,
        as_shot_kelvin=decoded.as_shot_kelvin,
        is_monochrome=decoded.is_monochrome,
        channels=decoded.channels,
        compresslevel=compresslevel,
        as_shot_to_daylight=decoded.as_shot_to_daylight,
    )
    flp4_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = flp4_path.with_name(f".tmp_{uuid4().hex[:8]}_{flp4_path.name}")
    tmp_path.write_bytes(payload)
    tmp_path.replace(flp4_path)
    return True


def decode_flp1_gz(data: bytes) -> Flp1Image:
    """Decode raw or gzipped `FLP1` (32B), `FLP2` (64B sRGB), `FLP3` (64B Rec.2020), or `FLP4`."""
    raw = gzip.decompress(data) if data[:2] == _GZIP_MAGIC else data
    if len(raw) < FLP1_HEADER_SIZE:
        raise ValueError("FLP payload shorter than 32-byte header.")
    magic = raw[:4]
    if magic == FLP4_MAGIC:
        if len(raw) < FLP4_HEADER_SIZE:
            raise ValueError("FLP4 payload shorter than 64-byte header.")
        unpacked = FLP4_HEADER_STRUCT.unpack_from(raw, 0)
        width, height, channels, bit_depth, flags, as_shot_kelvin = unpacked[1:7]
        mat9 = tuple(float(v) for v in unpacked[7:16])
        reserved = unpacked[16]
        (log_k,) = struct.unpack_from("<f", reserved, 0)
        if not math.isfinite(log_k) or log_k <= 0.0:
            log_k = FLP4_LOG_K
        if flags & FLP2_FLAG_HAS_DAYLIGHT_MATRIX:
            if not all(math.isfinite(v) for v in mat9):
                raise ValueError("FLP4 daylight matrix contains non-finite values.")
            as_shot_to_daylight = mat9
        else:
            as_shot_to_daylight = None
        if bit_depth != 10:
            raise ValueError(f"Unsupported FLP4 bit depth: {bit_depth}")
        if channels not in (1, 3):
            raise ValueError(f"Unsupported FLP4 channel count: {channels}")
        log_scale = math.log2(1.0 + log_k)
        lut_u16 = [
            0 if i == 0 else (65535 if i == 1023 else max(0, min(65535, round(((2.0 ** ((i / 1023.0) * log_scale)) - 1.0) / log_k * 65535.0))))
            for i in range(1024)
        ]
        n = width * height
        pos = FLP4_HEADER_SIZE
        if channels == 3:
            y_p, pos = _flp4_decode_plane(raw, pos, width, height)
            u_p, pos = _flp4_decode_plane(raw, pos, width, height)
            v_p, pos = _flp4_decode_plane(raw, pos, width, height)
            out_u16 = [0] * (n * 3)
            for i in range(n):
                y = y_p[i]
                u = u_p[i]
                v = v_p[i]
                g = y - ((u + v) >> 2)
                r = v + g
                b = u + g
                out_u16[i * 3] = lut_u16[0 if r < 0 else (1023 if r > 1023 else r)]
                out_u16[i * 3 + 1] = lut_u16[0 if g < 0 else (1023 if g > 1023 else g)]
                out_u16[i * 3 + 2] = lut_u16[0 if b < 0 else (1023 if b > 1023 else b)]
        else:
            y_p, pos = _flp4_decode_plane(raw, pos, width, height)
            out_u16 = [lut_u16[0 if y < 0 else (1023 if y > 1023 else y)] for y in y_p]
        return Flp1Image(
            width=width,
            height=height,
            channels=channels,
            bit_depth=10,
            flags=flags,
            as_shot_kelvin=float(as_shot_kelvin),
            pixels_u16_le=struct.pack(f"<{len(out_u16)}H", *out_u16),
            as_shot_to_daylight=as_shot_to_daylight,
            format_version=4,
        )
    if magic == FLP1_MAGIC:
        header_size = FLP1_HEADER_SIZE
        _, width, height, channels, bit_depth, flags, as_shot_kelvin, _reserved = (
            FLP1_HEADER_STRUCT.unpack_from(raw, 0)
        )
        as_shot_to_daylight: tuple[float, ...] | None = None
        format_version = 1
    elif magic in (FLP2_MAGIC, FLP3_MAGIC):
        if len(raw) < FLP2_HEADER_SIZE:
            raise ValueError(f"{magic.decode('ascii')} payload shorter than 64-byte header.")
        header_size = FLP2_HEADER_SIZE
        unpacked = FLP2_HEADER_STRUCT.unpack_from(raw, 0)
        width, height, channels, bit_depth, flags, as_shot_kelvin = unpacked[1:7]
        mat9 = tuple(float(v) for v in unpacked[7:16])
        if flags & FLP2_FLAG_HAS_DAYLIGHT_MATRIX:
            if not all(math.isfinite(v) for v in mat9):
                raise ValueError(f"{magic.decode('ascii')} daylight matrix contains non-finite values.")
            as_shot_to_daylight = mat9
        else:
            as_shot_to_daylight = None
        format_version = 3 if magic == FLP3_MAGIC else 2
    else:
        raise ValueError(f"Invalid FLP magic header: {magic!r}")

    if bit_depth != 16:
        raise ValueError(f"Unsupported FLP bit depth: {bit_depth}")
    if channels not in (1, 3):
        raise ValueError(f"Unsupported FLP channel count: {channels}")
    expected_len = width * height * channels * 2
    pixels = raw[header_size:]
    if len(pixels) != expected_len:
        raise ValueError(f"FLP pixel size mismatch: got {len(pixels)}, expected {expected_len}")
    return Flp1Image(
        width=width,
        height=height,
        channels=channels,
        bit_depth=bit_depth,
        flags=flags,
        as_shot_kelvin=float(as_shot_kelvin),
        pixels_u16_le=pixels,
        as_shot_to_daylight=as_shot_to_daylight,
        format_version=format_version,
    )


def compute_as_shot_to_daylight_matrix(
    xyz2cam: Sequence[Sequence[float]],
    w_cam: Sequence[float],
    w_day: Sequence[float] | None = None,
    *,
    cam2rgb_override: Sequence[Sequence[float]] | None = None,
) -> tuple[float, ...] | None:
    """Compute exact linear sRGB 3x3 matrix mapping As-Shot WB pixels to D65 Daylight WB pixels.

    Uses LibRaw's active `color_matrix` (`cmatrix`) when available so the transform matches
    `raw.postprocess(output_color=sRGB)` to machine precision; otherwise falls back to deriving
    `rgb2cam = normalize_rows(xyz2cam @ SRGB_TO_XYZ_D65)` matching `noahhaasis/negs`:
        M = cam2rgb @ diag(w_day_target / w_cam_applied) @ rgb2cam
    where `w_cam_applied` is min-normalized to match LibRaw `scale_colors` and `w_day_target`
    defaults to `xyz2cam @ whitepoint(6504K)` (green = 1.0) for exact Modal 24MP parity.
    """
    import numpy as np

    try:
        mat_xyz2cam = np.asarray(xyz2cam, dtype=np.float64)
        has_valid_xyz2cam = (
            mat_xyz2cam.shape == (3, 3)
            and bool(np.all(np.isfinite(mat_xyz2cam)))
            and abs(float(np.linalg.det(mat_xyz2cam))) > 1e-9
        )

        cam2rgb = None
        rgb2cam = None
        if cam2rgb_override is not None:
            cand_cmat = np.asarray(cam2rgb_override, dtype=np.float64)
            if (
                cand_cmat.shape == (3, 3)
                and np.all(np.isfinite(cand_cmat))
                and np.any(cand_cmat != 0.0)
                and abs(float(np.linalg.det(cand_cmat))) > 1e-9
            ):
                cam2rgb = cand_cmat
                rgb2cam = np.linalg.inv(cam2rgb)

        if cam2rgb is None or rgb2cam is None:
            if not has_valid_xyz2cam:
                return None
            srgb_to_xyz = np.asarray(_SRGB_TO_XYZ_D65, dtype=np.float64)
            rgb2cam_cand = mat_xyz2cam @ srgb_to_xyz
            row_sums = rgb2cam_cand.sum(axis=1, keepdims=True)
            if not np.all(np.isfinite(row_sums)) or np.any(np.abs(row_sums) <= 1e-9):
                return None
            rgb2cam_cand = rgb2cam_cand / row_sums
            if abs(float(np.linalg.det(rgb2cam_cand))) <= 1e-9:
                return None
            rgb2cam = rgb2cam_cand
            cam2rgb = np.linalg.inv(rgb2cam)

        cam_arr = np.asarray(w_cam[:3], dtype=np.float64)
        if cam_arr.shape != (3,) or not np.all(np.isfinite(cam_arr)) or np.any(cam_arr <= 0.0):
            return None
        w_cam_applied = cam_arr / float(np.min(cam_arr))

        day_raw: object | None = None
        if w_day is not None and len(w_day) >= 3:
            cand = np.asarray(w_day[:3], dtype=np.float64)
            if cand.shape == (3,) and np.all(np.isfinite(cand)) and np.all(cand > 0.0):
                day_raw = cand
        if day_raw is None:
            if not has_valid_xyz2cam:
                return None
            resp = mat_xyz2cam @ np.asarray(_WHITEPOINT_D65, dtype=np.float64)
            if not np.all(np.isfinite(resp)) or np.any(resp <= 0.0):
                return None
            day_raw = resp[1] / resp
        w_day_target = day_raw / day_raw[1]  # type: ignore[index]

        ratio = w_day_target / w_cam_applied
        if not np.all(np.isfinite(ratio)):
            return None
        m = cam2rgb @ np.diag(ratio) @ rgb2cam
        if not np.all(np.isfinite(m)):
            return None
        return tuple(float(v) for v in m.reshape(-1))
    except (ValueError, TypeError, np.linalg.LinAlgError):
        return None


def _compute_as_shot_to_daylight_matrix(raw) -> tuple[float, ...] | None:  # type: ignore[no-untyped-def]
    """Extract camera calibration & WB multipliers from an opened `rawpy` object."""
    try:
        xyz2cam = raw.rgb_xyz_matrix[:3, :3]
        raw_cmat = getattr(raw, "color_matrix", None)
        cmat = raw_cmat[:3, :3] if raw_cmat is not None else None
        auto_wb = getattr(raw, "auto_whitebalance", None)
        w_cam = auto_wb if auto_wb is not None and len(auto_wb) >= 3 else raw.camera_whitebalance
        # Compute D65 daylight WB from xyz2cam @ whitepoint(6504K) directly (matching negs),
        # while transforming in LibRaw's active color_matrix (cmatrix) sRGB basis.
        mat = compute_as_shot_to_daylight_matrix(
            xyz2cam,
            w_cam,
            w_day=None,
            cam2rgb_override=cmat,
        )
        if mat is not None:
            return mat
        return compute_as_shot_to_daylight_matrix(
            xyz2cam,
            w_cam,
            w_day=getattr(raw, "daylight_whitebalance", None),
            cam2rgb_override=cmat,
        )
    except Exception:
        return None


def _downscale_rgb_u16(rgb16, target_w: int, target_h: int):  # type: ignore[no-untyped-def]
    """Fast uint32 box-average + separable in-place 1D bilinear downscale in pure NumPy."""
    import numpy as np

    src_h, src_w, channels = rgb16.shape
    if src_w == target_w and src_h == target_h:
        return np.ascontiguousarray(rgb16, dtype="<u2")

    scale_x = src_w / target_w
    scale_y = src_h / target_h
    if scale_x >= 2.0 and scale_y >= 2.0:
        step = max(2, int(min(scale_x, scale_y)))
        trim_h = (src_h // step) * step
        trim_w = (src_w // step) * step
        if step == 2:
            # Direct uint32 slice summation avoids allocating a full-res float32 copy & 5D reshape.
            acc = (
                rgb16[0:trim_h:2, 0:trim_w:2].astype(np.uint32)
                + rgb16[0:trim_h:2, 1:trim_w:2]
                + rgb16[1:trim_h:2, 0:trim_w:2]
                + rgb16[1:trim_h:2, 1:trim_w:2]
            )
            arr = acc.astype(np.float32)
            arr *= 0.25
        else:
            acc = (
                rgb16[:trim_h, :trim_w, :]
                .reshape(trim_h // step, step, trim_w // step, step, channels)
                .sum(axis=(1, 3), dtype=np.uint32)
            )
            arr = acc.astype(np.float32)
            arr *= 1.0 / float(step * step)
        src_h, src_w, _ = arr.shape
    else:
        arr = rgb16.astype(np.float32)

    if src_w != target_w:
        xs = (np.arange(target_w, dtype=np.float32) + 0.5) * (src_w / target_w) - 0.5
        xs = np.clip(xs, 0.0, max(0.0, float(src_w - 1)))
        x0 = np.floor(xs).astype(np.int32)
        x1 = np.minimum(x0 + 1, src_w - 1)
        wx = (xs - x0).reshape(1, target_w, 1)
        tmp = arr[:, x0, :]
        tmp *= 1.0 - wx
        tmp += arr[:, x1, :] * wx
        arr = tmp
        src_w = target_w

    if src_h != target_h:
        ys = (np.arange(target_h, dtype=np.float32) + 0.5) * (src_h / target_h) - 0.5
        ys = np.clip(ys, 0.0, max(0.0, float(src_h - 1)))
        y0 = np.floor(ys).astype(np.int32)
        y1 = np.minimum(y0 + 1, src_h - 1)
        wy = (ys - y0).reshape(target_h, 1, 1)
        out = arr[y0, :, :]
        out *= 1.0 - wy
        out += arr[y1, :, :] * wy
        arr = out

    return np.clip(np.rint(arr), 0, 65535).astype("<u2")


def extract_linear_proxy_file(
    dng_path: Path,
    out_path: Path,
    max_long_edge: int = DEFAULT_PROXY_MAX_LONG_EDGE,
) -> float | None:
    """Decode DNG at half resolution into 1200px 16-bit linear Rec.2020 `FLP3` gzipped file."""
    import numpy as np
    import rawpy

    kelvin = _estimate_as_shot_kelvin_from_file(dng_path)
    as_shot_k = float(kelvin) if kelvin is not None else 5500.0

    with rawpy.imread(str(dng_path)) as raw:
        is_mono = bool(getattr(raw, "num_colors", 3) == 1)
        rgb16 = raw.postprocess(
            half_size=True,
            use_camera_wb=True,
            no_auto_bright=True,
            output_bps=16,
            gamma=(1, 1),
            output_color=rawpy.ColorSpace.Rec2020,
        )
        as_shot_to_daylight = None if is_mono else _compute_as_shot_to_daylight_matrix(raw)

    src_h, src_w = rgb16.shape[:2]
    long_edge = max(src_w, src_h)
    if long_edge > max_long_edge:
        ratio = max_long_edge / float(long_edge)
        dst_w = max(1, round(src_w * ratio))
        dst_h = max(1, round(src_h * ratio))
        arr_u16 = _downscale_rgb_u16(rgb16, dst_w, dst_h)
    else:
        dst_w, dst_h = src_w, src_h
        arr_u16 = np.ascontiguousarray(rgb16, dtype="<u2")

    payload = encode_flp4_gz(
        dst_w,
        dst_h,
        arr_u16.tobytes(),
        as_shot_kelvin=as_shot_k,
        is_monochrome=is_mono,
        channels=3,
        compresslevel=3,
        as_shot_to_daylight=as_shot_to_daylight,
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_name(f".tmp_{uuid4().hex[:8]}_{out_path.name}")
    tmp_path.write_bytes(payload)
    tmp_path.replace(out_path)
    return kelvin


def has_rawpy_runtime() -> bool:
    """Return True only when both rawpy and numpy are importable in this runtime."""
    return (
        importlib.util.find_spec("rawpy") is not None
        and importlib.util.find_spec("numpy") is not None
    )


class LinearProxyQueue:
    """Single-worker priority asyncio queue backed by a persistent idle-expiring subprocess."""

    def __init__(
        self,
        *,
        settings: Settings,
        session_factory: sessionmaker[Session],
        max_concurrent: int = 1,
    ) -> None:
        self._settings = settings
        self._session_factory = session_factory
        self._queue: asyncio.PriorityQueue[tuple[int, int, str]] = asyncio.PriorityQueue()
        self._seq = 0
        self._enqueued_priority: dict[str, int] = {}
        self._loop: asyncio.AbstractEventLoop | None = None
        self._worker_tasks: list[asyncio.Task[None]] = []
        self._max_concurrent = max(1, max_concurrent)
        self._warned_missing_rawpy = False
        self._worker_proc: asyncio.subprocess.Process | None = None
        self._worker_jobs = 0

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def _ensure_workers_started(self) -> None:
        if self._loop is None or self._worker_tasks:
            return
        for _ in range(self._max_concurrent):
            self._worker_tasks.append(self._loop.create_task(self._worker_loop()))

    def _enqueue_key(self, key: str, *, priority: int) -> bool:
        existing_prio = self._enqueued_priority.get(key)
        if existing_prio is not None and existing_prio <= priority:
            return False
        if not has_rawpy_runtime():
            if not self._warned_missing_rawpy:
                self._warned_missing_rawpy = True
                logger.info(
                    "Path A linear proxy extraction disabled (rawpy/numpy not installed in runtime)."
                )
            return False
        if self._loop is None:
            return False
        self._enqueued_priority[key] = priority
        self._loop.call_soon_threadsafe(self._enqueue_on_loop, priority, key)
        return True

    def enqueue(self, frame_id: str, *, priority: int = PRIORITY_IMPORT) -> bool:
        """Schedule (or promote) a single frame for FLP3 proxy extraction without blocking requests."""
        if not frame_id:
            return False
        return self._enqueue_key(f"frame:{frame_id}", priority=priority)

    def enqueue_library_asset(
        self,
        relpath: str,
        *,
        priority: int = PRIORITY_INBOX_PREWARM,
    ) -> bool:
        """Schedule low-priority FLP3 proxy prewarming for an archived RawFiles DNG."""
        norm = (relpath or "").strip().replace("\\", "/").lstrip("/")
        if not norm:
            return False
        return self._enqueue_key(f"asset:{norm}", priority=priority)

    def enqueue_library_assets(
        self,
        relpaths: Sequence[str],
        *,
        priority: int = PRIORITY_INBOX_PREWARM,
    ) -> int:
        queued = 0
        for rel in relpaths:
            if self.enqueue_library_asset(rel, priority=priority):
                queued += 1
        return queued

    def _enqueue_on_loop(self, priority: int, key: str) -> None:
        self._ensure_workers_started()
        self._seq += 1
        self._queue.put_nowait((priority, self._seq, key))

    def enqueue_roll_missing(
        self,
        db: Session,
        roll_id: str,
        *,
        priority: int = PRIORITY_INTERACTIVE,
    ) -> dict[str, int]:
        """Enqueue/promote all frames in a roll lacking a current FLP3 linear proxy."""
        from sqlalchemy import select

        from app.models import Frame

        frames = list(
            db.scalars(
                select(Frame).where(Frame.roll_id == roll_id).order_by(Frame.frame_index.asc())
            )
        )
        rawpy_available = has_rawpy_runtime()
        total = len(frames)
        ready = 0
        queued = 0
        for frame in frames:
            has_file = bool(
                frame.linear_proxy_relpath
                and (self._settings.data_root / frame.linear_proxy_relpath).is_file()
            )
            if has_file and (
                not rawpy_available or is_current_linear_proxy_relpath(frame.linear_proxy_relpath)
            ):
                ready += 1
                continue
            if (
                frame.raw_relpath
                and (self._settings.data_root / frame.raw_relpath).is_file()
                and self.enqueue(frame.id, priority=priority)
            ):
                queued += 1
        return {"total": total, "ready": ready, "queued": queued}

    def start_backfill(self) -> int:
        """Scan for missing or legacy FLP1/FLP2 frames (newest roll first) and queue at low priority."""
        if not has_rawpy_runtime():
            if not self._warned_missing_rawpy:
                self._warned_missing_rawpy = True
                logger.info(
                    "Path A linear proxy backfill skipped (rawpy/numpy not installed in runtime)."
                )
            return 0
        from sqlalchemy import or_, select

        from app.models import Frame, Roll

        queued = 0
        with self._session_factory() as db:
            candidates = list(
                db.scalars(
                    select(Frame)
                    .join(Roll, Frame.roll_id == Roll.id)
                    .where(
                        Roll.raw_purged.is_(False),
                        Frame.raw_relpath.is_not(None),
                        or_(
                            Frame.linear_proxy_relpath.is_(None),
                            ~Frame.linear_proxy_relpath.like(f"%{LINEAR_PROXY_EXT_V4}"),
                        ),
                    )
                    .order_by(Roll.created_at.desc(), Frame.frame_index.asc())
                )
            )
            for frame in candidates:
                if self.enqueue(frame.id, priority=PRIORITY_BACKFILL):
                    queued += 1
        if queued:
            logger.info("Path A FLP3 linear proxy backfill queued %d frame(s).", queued)
        return queued

    async def shutdown(self) -> None:
        for task in self._worker_tasks:
            task.cancel()
        for task in self._worker_tasks:
            with contextlib.suppress(asyncio.CancelledError):
                await task
        self._worker_tasks.clear()
        await self._close_worker_proc()

    async def _ensure_worker_proc(self) -> asyncio.subprocess.Process:
        proc = self._worker_proc
        if proc is not None and proc.returncode is None and self._worker_jobs < WORKER_MAX_JOBS:
            return proc
        await self._close_worker_proc()
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            "-m",
            "app.services.linear_proxy",
            "--worker",
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        self._worker_proc = proc
        self._worker_jobs = 0
        return proc

    async def _close_worker_proc(self) -> None:
        proc = self._worker_proc
        self._worker_proc = None
        self._worker_jobs = 0
        if proc is None:
            return
        with contextlib.suppress(Exception):
            if proc.stdin is not None and not proc.stdin.is_closing():
                proc.stdin.close()
        if proc.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=3.0)
            except TimeoutError:
                with contextlib.suppress(ProcessLookupError):
                    proc.kill()
                with contextlib.suppress(Exception):
                    await proc.wait()

    async def _run_in_worker(
        self,
        raw_path: Path,
        out_path: Path,
        max_edge: int = DEFAULT_PROXY_MAX_LONG_EDGE,
    ) -> dict[str, object] | None:
        payload = (
            json.dumps({"dng": str(raw_path), "out": str(out_path), "max_edge": max_edge}) + "\n"
        ).encode("utf-8")

        for attempt in range(2):
            proc = await self._ensure_worker_proc()
            if proc.stdin is None or proc.stdout is None:
                await self._close_worker_proc()
                continue
            try:
                proc.stdin.write(payload)
                await proc.stdin.drain()
                line = await proc.stdout.readline()
            except (BrokenPipeError, ConnectionResetError, OSError) as exc:
                logger.warning("Linear proxy worker pipe error (attempt %d): %s", attempt + 1, exc)
                await self._close_worker_proc()
                continue

            if not line:
                err_text = ""
                if proc.stderr is not None:
                    with contextlib.suppress(Exception):
                        err_raw = await asyncio.wait_for(proc.stderr.read(), timeout=1.0)
                        err_text = err_raw.decode("utf-8", errors="replace").strip()[:400]
                logger.warning(
                    "Linear proxy worker exited unexpectedly (rc=%s, attempt %d): %s",
                    proc.returncode,
                    attempt + 1,
                    err_text,
                )
                await self._close_worker_proc()
                continue

            self._worker_jobs += 1
            if self._worker_jobs >= WORKER_MAX_JOBS:
                await self._close_worker_proc()

            try:
                meta = json.loads(line.decode("utf-8", errors="replace").strip() or "{}")
            except (ValueError, TypeError, json.JSONDecodeError) as exc:
                logger.warning("Linear proxy worker invalid JSON reply: %s", exc)
                await self._close_worker_proc()
                return None

            if not isinstance(meta, dict) or not meta.get("ok"):
                logger.warning(
                    "Linear proxy extraction failed for %s: %s",
                    raw_path.name,
                    meta.get("error") if isinstance(meta, dict) else meta,
                )
                return None
            return meta
        return None

    async def _worker_loop(self) -> None:
        while True:
            try:
                priority, _seq, task_key = await asyncio.wait_for(
                    self._queue.get(),
                    timeout=WORKER_IDLE_TIMEOUT_SECONDS,
                )
            except TimeoutError:
                await self._close_worker_proc()
                continue

            try:
                # Skip duplicate queue entries left over from priority promotion.
                cur_prio = self._enqueued_priority.get(task_key)
                if cur_prio is None or priority > cur_prio:
                    continue
                if task_key.startswith("asset:"):
                    await self._process_library_asset(task_key[len("asset:") :])
                elif task_key.startswith("frame:"):
                    await self._process_frame(task_key[len("frame:") :])
                else:
                    await self._process_frame(task_key)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Linear proxy extraction failed for %s: %s", task_key, exc)
            finally:
                cur_prio = self._enqueued_priority.get(task_key)
                if cur_prio is not None and priority <= cur_prio:
                    self._enqueued_priority.pop(task_key, None)
                self._queue.task_done()

    async def _process_library_asset(self, relpath: str) -> None:
        from app.models import RawLibraryAsset

        with self._session_factory() as db:
            asset = db.get(RawLibraryAsset, relpath)
            if asset is None or not asset.importable or asset.ext.upper() != "DNG":
                return
            old_rel = asset.linear_proxy_relpath
            if is_current_linear_proxy_relpath(old_rel) and (
                self._settings.data_root / str(old_rel)
            ).is_file():
                return
            src_path = self._settings.effective_raw_library_dir / relpath
            if not src_path.is_file():
                return
            cache_key = (
                asset.sha256[:24]
                if asset.sha256
                else hashlib.sha256(relpath.encode("utf-8")).hexdigest()[:24]
            )
            out_path = (
                self._settings.data_root
                / VAULT_PROXIES_DIR_NAME
                / f"{cache_key}{LINEAR_PROXY_EXT_V4}"
            )
            old_proxy_path = (
                self._settings.data_root / str(old_rel)
                if old_rel and old_rel.endswith(LINEAR_PROXY_EXT_V3)
                else None
            )

        if not out_path.is_file():
            transcoded = False
            if old_proxy_path is not None and old_proxy_path.is_file():
                with contextlib.suppress(Exception):
                    transcoded = await asyncio.to_thread(
                        transcode_flp3_to_flp4, old_proxy_path, out_path
                    )
            if not transcoded:
                meta = await self._run_in_worker(src_path, out_path, DEFAULT_PROXY_MAX_LONG_EDGE)
                if meta is None or not out_path.is_file():
                    return

        new_rel = str(out_path.relative_to(self._settings.data_root)).replace("\\", "/")
        superseded: Path | None = None
        with self._session_factory() as db:
            asset = db.get(RawLibraryAsset, relpath)
            if asset is None:
                return
            prev_rel = asset.linear_proxy_relpath
            asset.linear_proxy_relpath = new_rel
            db.commit()
            if prev_rel and prev_rel != new_rel and prev_rel.startswith(f"{VAULT_PROXIES_DIR_NAME}/"):
                superseded = self._settings.data_root / prev_rel

        if superseded is not None:
            with contextlib.suppress(OSError):
                if superseded.is_file():
                    superseded.unlink()

    async def _process_frame(self, frame_id: str) -> None:
        from app.models import Frame, Roll

        with self._session_factory() as db:
            frame = db.get(Frame, frame_id)
            if frame is None or not frame.raw_relpath:
                return
            roll = db.get(Roll, frame.roll_id)
            if roll is None or roll.raw_purged:
                return
            old_relpath = frame.linear_proxy_relpath
            if is_current_linear_proxy_relpath(old_relpath) and (
                self._settings.data_root / str(old_relpath)
            ).is_file():
                return
            raw_path = self._settings.data_root / frame.raw_relpath
            if not raw_path.is_file():
                return
            orig_stem = Path(frame.original_filename).stem
            out_path = (
                self._settings.rolls_dir / roll.slug / "proxy" / f"{orig_stem}{LINEAR_PROXY_EXT_V4}"
            )
            old_proxy_path = (
                self._settings.data_root / str(old_relpath)
                if old_relpath and old_relpath.endswith(LINEAR_PROXY_EXT_V3)
                else None
            )

        meta: dict[str, object] | None = None
        transcoded = False
        if old_proxy_path is not None and old_proxy_path.is_file():
            with contextlib.suppress(Exception):
                transcoded = await asyncio.to_thread(
                    transcode_flp3_to_flp4, old_proxy_path, out_path
                )
        if not transcoded:
            meta = await self._run_in_worker(raw_path, out_path, DEFAULT_PROXY_MAX_LONG_EDGE)
            if meta is None or not out_path.is_file():
                return

        kelvin: float | None = None
        raw_k = meta.get("as_shot_kelvin") if meta else None
        if raw_k is not None:
            with contextlib.suppress(ValueError, TypeError):
                kelvin = float(raw_k)  # type: ignore[arg-type]

        relpath = str(out_path.relative_to(self._settings.data_root))
        superseded_path: Path | None = None
        with self._session_factory() as db:
            frame = db.get(Frame, frame_id)
            if frame is None:
                with contextlib.suppress(OSError):
                    out_path.unlink()
                return
            prev_rel = frame.linear_proxy_relpath
            frame.linear_proxy_relpath = relpath
            if kelvin is not None:
                frame.as_shot_kelvin = kelvin
            db.commit()
            if prev_rel and prev_rel != relpath:
                superseded_path = self._settings.data_root / prev_rel

        if superseded_path is not None:
            with contextlib.suppress(OSError):
                if superseded_path.is_file():
                    superseded_path.unlink()


def _worker_main() -> int:
    with contextlib.suppress(OSError, AttributeError):
        os.nice(19)
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            dng_path = Path(req["dng"])
            out_path = Path(req["out"])
            max_edge = int(req.get("max_edge", DEFAULT_PROXY_MAX_LONG_EDGE))
            kelvin = extract_linear_proxy_file(dng_path, out_path, max_long_edge=max_edge)
            reply = {"ok": True, "as_shot_kelvin": kelvin}
        except Exception as exc:
            reply = {"ok": False, "error": str(exc)[:400]}
        sys.stdout.write(json.dumps(reply) + "\n")
        sys.stdout.flush()
    return 0


def _cli_main() -> int:
    if len(sys.argv) >= 2 and sys.argv[1] == "--worker":
        return _worker_main()
    if len(sys.argv) < 3:
        sys.stderr.write(
            "Usage: python -m app.services.linear_proxy --worker | <dng_path> <out_path> [max_edge]\n"
        )
        return 2
    with contextlib.suppress(OSError, AttributeError):
        os.nice(19)
    dng_path = Path(sys.argv[1])
    out_path = Path(sys.argv[2])
    max_edge = int(sys.argv[3]) if len(sys.argv) >= 4 else DEFAULT_PROXY_MAX_LONG_EDGE
    kelvin = extract_linear_proxy_file(dng_path, out_path, max_long_edge=max_edge)
    sys.stdout.write(json.dumps({"ok": True, "as_shot_kelvin": kelvin}) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(_cli_main())
