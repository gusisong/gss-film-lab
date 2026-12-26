"""Path A 1200px 16-bit Linear Proxy (`FLP1`) codec, subprocess extractor, and background queue.

Runs inside a low-priority `os.nice(19)` subprocess with `max_concurrent=1` so the 8GB `mac-server`
control plane never suffers uvicorn RSS bloat while extracting half-res linear sRGB proxies for
the iPhone/iPad Local-First `negs-wasm` darkroom engine (ADR-049).
"""

from __future__ import annotations

import asyncio
import contextlib
import gzip
import importlib.util
import json
import logging
import os
import struct
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.models import Frame, Roll
from app.services.dng_validator import estimate_as_shot_kelvin_from_file

if TYPE_CHECKING:
    pass

logger = logging.getLogger(__name__)

FLP1_MAGIC = b"FLP1"
FLP1_HEADER_STRUCT = struct.Struct("<4sHHBBHf16s")
FLP1_HEADER_SIZE = FLP1_HEADER_STRUCT.size  # 32 bytes
FLP1_FLAG_MONOCHROME = 0x0001
DEFAULT_PROXY_MAX_LONG_EDGE = 1200
_GZIP_MAGIC = b"\x1f\x8b"


@dataclass(frozen=True)
class Flp1Image:
    width: int
    height: int
    channels: int
    bit_depth: int
    flags: int
    as_shot_kelvin: float
    pixels_u16_le: bytes

    @property
    def is_monochrome(self) -> bool:
        return bool(self.flags & FLP1_FLAG_MONOCHROME)


def encode_flp1_gz(
    width: int,
    height: int,
    rgb_u16_le_bytes: bytes,
    *,
    as_shot_kelvin: float = 5500.0,
    is_monochrome: bool = False,
    channels: int = 3,
    compresslevel: int = 4,
) -> bytes:
    """Encode packed little-endian uint16 linear sRGB pixels into gzipped `FLP1` payload."""
    if width <= 0 or height <= 0 or width > 65535 or height > 65535:
        raise ValueError(f"Invalid FLP1 dimensions: {width}x{height}")
    if channels not in (1, 3):
        raise ValueError(f"Unsupported FLP1 channel count: {channels}")
    expected_len = width * height * channels * 2
    if len(rgb_u16_le_bytes) != expected_len:
        raise ValueError(
            f"FLP1 pixel byte count mismatch: got {len(rgb_u16_le_bytes)}, expected {expected_len}"
        )
    flags = FLP1_FLAG_MONOCHROME if is_monochrome else 0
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


def decode_flp1_gz(data: bytes) -> Flp1Image:
    """Decode raw or gzipped `FLP1` payload back into structured header + uint16 LE pixels."""
    raw = gzip.decompress(data) if data[:2] == _GZIP_MAGIC else data
    if len(raw) < FLP1_HEADER_SIZE:
        raise ValueError("FLP1 payload shorter than 32-byte header.")
    magic, width, height, channels, bit_depth, flags, as_shot_kelvin, _reserved = (
        FLP1_HEADER_STRUCT.unpack_from(raw, 0)
    )
    if magic != FLP1_MAGIC:
        raise ValueError(f"Invalid FLP1 magic header: {magic!r}")
    if bit_depth != 16:
        raise ValueError(f"Unsupported FLP1 bit depth: {bit_depth}")
    if channels not in (1, 3):
        raise ValueError(f"Unsupported FLP1 channel count: {channels}")
    expected_len = width * height * channels * 2
    pixels = raw[FLP1_HEADER_SIZE:]
    if len(pixels) != expected_len:
        raise ValueError(f"FLP1 pixel size mismatch: got {len(pixels)}, expected {expected_len}")
    return Flp1Image(
        width=width,
        height=height,
        channels=channels,
        bit_depth=bit_depth,
        flags=flags,
        as_shot_kelvin=float(as_shot_kelvin),
        pixels_u16_le=pixels,
    )


def _resize_rgb_f32_bilinear(arr, target_w: int, target_h: int):  # type: ignore[no-untyped-def]
    """Vectorized float32 area/bilinear downscale in pure NumPy (no OpenCV dependency)."""
    import numpy as np

    src_h, src_w, channels = arr.shape
    if src_w == target_w and src_h == target_h:
        return arr

    # Box-average integer blocks first when shrinking heavily to prevent aliasing
    scale_x = src_w / target_w
    scale_y = src_h / target_h
    if scale_x >= 2.0 and scale_y >= 2.0:
        step = max(2, int(min(scale_x, scale_y)))
        trim_h = (src_h // step) * step
        trim_w = (src_w // step) * step
        arr = (
            arr[:trim_h, :trim_w, :]
            .reshape(trim_h // step, step, trim_w // step, step, channels)
            .mean(axis=(1, 3), dtype=np.float32)
        )
        src_h, src_w, _ = arr.shape
        if src_w == target_w and src_h == target_h:
            return arr

    xs = (np.arange(target_w, dtype=np.float32) + 0.5) * (src_w / target_w) - 0.5
    ys = (np.arange(target_h, dtype=np.float32) + 0.5) * (src_h / target_h) - 0.5
    xs = np.clip(xs, 0.0, max(0.0, float(src_w - 1)))
    ys = np.clip(ys, 0.0, max(0.0, float(src_h - 1)))

    x0 = np.floor(xs).astype(np.int32)
    y0 = np.floor(ys).astype(np.int32)
    x1 = np.minimum(x0 + 1, src_w - 1)
    y1 = np.minimum(y0 + 1, src_h - 1)

    wx = (xs - x0).reshape(1, target_w, 1)
    wy = (ys - y0).reshape(target_h, 1, 1)

    top = arr[y0[:, None], x0[None, :]] * (1.0 - wx) + arr[y0[:, None], x1[None, :]] * wx
    bot = arr[y1[:, None], x0[None, :]] * (1.0 - wx) + arr[y1[:, None], x1[None, :]] * wx
    return top * (1.0 - wy) + bot * wy


def extract_linear_proxy_file(
    dng_path: Path,
    out_path: Path,
    max_long_edge: int = DEFAULT_PROXY_MAX_LONG_EDGE,
) -> float | None:
    """Decode DNG at half resolution into 1200px 16-bit linear sRGB `FLP1` gzipped file."""
    import numpy as np
    import rawpy

    kelvin = estimate_as_shot_kelvin_from_file(dng_path)
    as_shot_k = float(kelvin) if kelvin is not None else 5500.0

    with rawpy.imread(str(dng_path)) as raw:
        is_mono = bool(getattr(raw, "num_colors", 3) == 1)
        rgb16 = raw.postprocess(
            half_size=True,
            use_camera_wb=True,
            no_auto_bright=True,
            output_bps=16,
            gamma=(1, 1),
            output_color=rawpy.ColorSpace.sRGB,
        )

    arr_f32 = rgb16.astype(np.float32)
    src_h, src_w = arr_f32.shape[:2]
    long_edge = max(src_w, src_h)
    if long_edge > max_long_edge:
        ratio = max_long_edge / float(long_edge)
        dst_w = max(1, round(src_w * ratio))
        dst_h = max(1, round(src_h * ratio))
        arr_f32 = _resize_rgb_f32_bilinear(arr_f32, dst_w, dst_h)
    else:
        dst_w, dst_h = src_w, src_h

    arr_u16 = np.clip(np.rint(arr_f32), 0, 65535).astype("<u2")
    payload = encode_flp1_gz(
        dst_w,
        dst_h,
        arr_u16.tobytes(),
        as_shot_kelvin=as_shot_k,
        is_monochrome=is_mono,
        channels=3,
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
    """Single-worker background asyncio queue invoking low-priority subprocess extraction."""

    def __init__(
        self,
        *,
        settings: Settings,
        session_factory: sessionmaker[Session],
        max_concurrent: int = 1,
    ) -> None:
        self._settings = settings
        self._session_factory = session_factory
        self._queue: asyncio.Queue[str] = asyncio.Queue()
        self._enqueued: set[str] = set()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._worker_tasks: list[asyncio.Task[None]] = []
        self._max_concurrent = max(1, max_concurrent)
        self._warned_missing_rawpy = False

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def _ensure_workers_started(self) -> None:
        if self._loop is None or self._worker_tasks:
            return
        for _ in range(self._max_concurrent):
            self._worker_tasks.append(self._loop.create_task(self._worker_loop()))

    def enqueue(self, frame_id: str) -> bool:
        """Schedule a single frame for proxy extraction without blocking the request path."""
        if not frame_id or frame_id in self._enqueued:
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
        self._enqueued.add(frame_id)
        self._loop.call_soon_threadsafe(self._enqueue_on_loop, frame_id)
        return True

    def _enqueue_on_loop(self, frame_id: str) -> None:
        self._ensure_workers_started()
        self._queue.put_nowait(frame_id)

    def enqueue_roll_missing(self, db: Session, roll_id: str) -> dict[str, int]:
        """Enqueue all frames in a roll that have RAW DNGs on disk but lack linear proxies."""
        frames = list(db.scalars(select(Frame).where(Frame.roll_id == roll_id)))
        total = len(frames)
        ready = 0
        queued = 0
        for frame in frames:
            if frame.linear_proxy_relpath and (
                self._settings.data_root / frame.linear_proxy_relpath
            ).is_file():
                ready += 1
                continue
            if (
                frame.raw_relpath
                and (self._settings.data_root / frame.raw_relpath).is_file()
                and self.enqueue(frame.id)
            ):
                queued += 1
        return {"total": total, "ready": ready, "queued": queued}

    def start_backfill(self) -> int:
        """Scan for existing frames lacking linear proxies and queue them gently."""
        if not has_rawpy_runtime():
            if not self._warned_missing_rawpy:
                self._warned_missing_rawpy = True
                logger.info(
                    "Path A linear proxy backfill skipped (rawpy/numpy not installed in runtime)."
                )
            return 0
        queued = 0
        with self._session_factory() as db:
            candidates = list(
                db.scalars(
                    select(Frame)
                    .join(Roll, Frame.roll_id == Roll.id)
                    .where(
                        Roll.raw_purged.is_(False),
                        Frame.raw_relpath.is_not(None),
                        Frame.linear_proxy_relpath.is_(None),
                    )
                )
            )
            for frame in candidates:
                if self.enqueue(frame.id):
                    queued += 1
        if queued:
            logger.info("Path A linear proxy backfill queued %d frame(s).", queued)
        return queued

    async def shutdown(self) -> None:
        for task in self._worker_tasks:
            task.cancel()
        for task in self._worker_tasks:
            with contextlib.suppress(asyncio.CancelledError):
                await task
        self._worker_tasks.clear()

    async def _worker_loop(self) -> None:
        while True:
            frame_id = await self._queue.get()
            try:
                await self._process_frame(frame_id)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Linear proxy extraction failed for %s: %s", frame_id, exc)
            finally:
                self._enqueued.discard(frame_id)
                self._queue.task_done()

    async def _process_frame(self, frame_id: str) -> None:
        with self._session_factory() as db:
            frame = db.get(Frame, frame_id)
            if frame is None or not frame.raw_relpath:
                return
            roll = db.get(Roll, frame.roll_id)
            if roll is None or roll.raw_purged:
                return
            if frame.linear_proxy_relpath and (
                self._settings.data_root / frame.linear_proxy_relpath
            ).is_file():
                return
            raw_path = self._settings.data_root / frame.raw_relpath
            if not raw_path.is_file():
                return
            orig_stem = Path(frame.original_filename).stem
            out_path = self._settings.rolls_dir / roll.slug / "proxy" / f"{orig_stem}.flp.gz"

        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            "-m",
            "app.services.linear_proxy",
            str(raw_path),
            str(out_path),
            str(DEFAULT_PROXY_MAX_LONG_EDGE),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await proc.communicate()
        if proc.returncode != 0:
            err_text = stderr.decode("utf-8", errors="replace").strip()[:400]
            logger.warning(
                "Linear proxy subprocess exited %s for %s: %s",
                proc.returncode,
                frame_id,
                err_text,
            )
            return

        kelvin: float | None = None
        with contextlib.suppress(ValueError, TypeError, json.JSONDecodeError):
            meta = json.loads(stdout.decode("utf-8", errors="replace").strip() or "{}")
            raw_k = meta.get("as_shot_kelvin")
            if raw_k is not None:
                kelvin = float(raw_k)

        if not out_path.is_file():
            return

        relpath = str(out_path.relative_to(self._settings.data_root))
        with self._session_factory() as db:
            frame = db.get(Frame, frame_id)
            if frame is None:
                with contextlib.suppress(OSError):
                    out_path.unlink()
                return
            frame.linear_proxy_relpath = relpath
            if kelvin is not None:
                frame.as_shot_kelvin = kelvin
            db.commit()


def _cli_main() -> int:
    if len(sys.argv) < 3:
        sys.stderr.write("Usage: python -m app.services.linear_proxy <dng_path> <out_path> [max_edge]\n")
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
