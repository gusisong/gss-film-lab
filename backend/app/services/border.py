"""Decoupled background SSOT 35mm sprocket compositor & archival print resolver (ADR-047)."""

from __future__ import annotations

import io
import logging
import re
from pathlib import Path

from PIL import Image, ImageDraw

from app.schemas import BorderMode
from app.services.border_35mm import (
    composite_35mm_strip,
    compute_35mm_gate_layout,
    get_rebate_specs_mtime,
)
from app.services.exif import ExifRunner, copy_exif_and_icc_from_master
from app.services.gainmap_jpeg import composite_gainmap_jpeg, extract_gainmap_bundle

logger = logging.getLogger(__name__)

_PAPER_BG_RGB = (246, 244, 238)  # #F6F4EE warm archival cotton paper
_PAPER_HAIRLINE_RGB = (226, 222, 213)  # #E2DED5 subtle inner easel crease


def _sanitize_token(raw: str | None, fallback: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9_-]+", "_", (raw or "").strip()).strip("_")
    return clean or fallback


def expected_35mm_path(
    print_master_path: Path,
    stock_id: str | None = None,
    frame_number: str | None = None,
) -> Path:
    safe_stock = _sanitize_token(stock_id, "generic")
    safe_frame = _sanitize_token(frame_number, "01A")
    return print_master_path.with_name(
        f"{print_master_path.stem}_35mm_{safe_stock}_{safe_frame}{print_master_path.suffix}"
    )


def expected_paper_path(print_master_path: Path) -> Path:
    return print_master_path.with_name(
        f"{print_master_path.stem}_paper{print_master_path.suffix}"
    )


def unlink_cached_borders(print_master_path: Path) -> None:
    """Remove cached *_paper and *_35mm_* derivatives belonging to a master print."""
    expected_paper_path(print_master_path).unlink(missing_ok=True)
    for cached in print_master_path.parent.glob(
        f"{print_master_path.stem}_35mm_*{print_master_path.suffix}"
    ):
        cached.unlink(missing_ok=True)


def ensure_paper_border(
    print_master_path: Path,
    *,
    exif_runner: ExifRunner | None = None,
) -> tuple[Path, str]:
    """Composite and cache full-res 24MP JPEG mounted on warm acid-free optical paper (6%/8% margins)."""
    paper_path = expected_paper_path(print_master_path)
    try:
        if (
            paper_path.exists()
            and paper_path.stat().st_mtime >= print_master_path.stat().st_mtime
        ):
            return paper_path, "paper-cached"
    except OSError:
        pass

    paper_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = paper_path.with_name(f".tmp_{paper_path.name}")
    try:
        raw_bytes = print_master_path.read_bytes()
        bundle = extract_gainmap_bundle(raw_bytes)
        with Image.open(io.BytesIO(raw_bytes)) as src_img:
            icc_profile = src_img.info.get("icc_profile")
            rgb_img = src_img.convert("RGB") if src_img.mode != "RGB" else src_img
            w, h = rgb_img.size
            short_side = min(w, h)
            margin_side = max(12, round(short_side * 0.06))
            margin_top = margin_side
            margin_bottom = max(16, round(short_side * 0.08))

            canvas_w = w + margin_side * 2
            canvas_h = h + margin_top + margin_bottom
            canvas = Image.new("RGB", (canvas_w, canvas_h), _PAPER_BG_RGB)

            draw = ImageDraw.Draw(canvas)
            draw.rectangle(
                [margin_side - 1, margin_top - 1, margin_side + w, margin_top + h],
                outline=_PAPER_HAIRLINE_RGB,
                width=1,
            )
            canvas.paste(rgb_img, (margin_side, margin_top))

            save_kwargs: dict[str, object] = {
                "format": "JPEG",
                "quality": 96,
                "subsampling": 0,
            }
            if icc_profile:
                save_kwargs["icc_profile"] = icc_profile
            if bundle is not None:
                buf = io.BytesIO()
                canvas.save(buf, **save_kwargs)
                wrapped = composite_gainmap_jpeg(
                    buf.getvalue(),
                    bundle,
                    src_w=w,
                    src_h=h,
                    canvas_w=canvas_w,
                    canvas_h=canvas_h,
                    paste_x=margin_side,
                    paste_y=margin_top,
                )
                tmp_out.write_bytes(wrapped)
            else:
                canvas.save(tmp_out, **save_kwargs)

        copy_exif_and_icc_from_master(
            print_master_path,
            tmp_out,
            runner=exif_runner,
        )
        tmp_out.replace(paper_path)
        return paper_path, "paper-composited"
    except Exception:
        logger.exception("Failed to composite white paper border for %s", print_master_path.name)
        tmp_out.unlink(missing_ok=True)
        return print_master_path, "fallback-master"


def ensure_35mm_border(
    print_master_path: Path,
    *,
    stock_id: str | None = None,
    frame_number: str | None = None,
    frame_seed: str | None = None,
    roll_seed: str | None = None,
    captured_at: str | None = None,
    exif_runner: ExifRunner | None = None,
) -> tuple[Path, str]:
    """Composite and cache native 24MP JPEG with SSOT ISO 1007 / SMPTE 93 35mm strip border."""
    out_path = expected_35mm_path(print_master_path, stock_id=stock_id, frame_number=frame_number)
    try:
        required_mtime = max(print_master_path.stat().st_mtime, get_rebate_specs_mtime())
        if out_path.exists() and out_path.stat().st_mtime >= required_mtime:
            return out_path, "ssot-35mm-cached"
    except OSError:
        pass

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = out_path.with_name(f".tmp_{out_path.name}")
    try:
        raw_bytes = print_master_path.read_bytes()
        bundle = extract_gainmap_bundle(raw_bytes)
        with Image.open(io.BytesIO(raw_bytes)) as src_img:
            icc_profile = src_img.info.get("icc_profile")
            layout = compute_35mm_gate_layout(src_img.width, src_img.height)
            canvas = composite_35mm_strip(
                src_img,
                stock_id=stock_id,
                frame_number=frame_number,
                frame_seed=frame_seed,
                roll_seed=roll_seed,
                captured_at=captured_at,
            )
            save_kwargs: dict[str, object] = {
                "format": "JPEG",
                "quality": 96,
                "subsampling": 0,
            }
            if icc_profile:
                save_kwargs["icc_profile"] = icc_profile
            if bundle is not None:
                buf = io.BytesIO()
                canvas.save(buf, **save_kwargs)
                wrapped = composite_gainmap_jpeg(
                    buf.getvalue(),
                    bundle,
                    src_w=int(layout["work_w"]),
                    src_h=int(layout["work_h"]),
                    canvas_w=int(layout["canvas_w"]),
                    canvas_h=int(layout["canvas_h"]),
                    paste_x=int(layout["gate_x"]),
                    paste_y=int(layout["gate_y"]),
                    rotate_src_270_then_canvas_90=bool(layout["is_portrait"]),
                )
                tmp_out.write_bytes(wrapped)
            else:
                canvas.save(tmp_out, **save_kwargs)

        copy_exif_and_icc_from_master(
            print_master_path,
            tmp_out,
            runner=exif_runner,
        )
        tmp_out.replace(out_path)
        return out_path, "ssot-35mm-composited"
    except Exception:
        logger.exception("Failed to composite 35mm border for %s", print_master_path.name)
        tmp_out.unlink(missing_ok=True)
        return print_master_path, "fallback-master"


def resolve_print_serving_path(
    print_master_path: Path,
    bordered_35mm_path: Path | None,
    border_mode: BorderMode,
    *,
    stock_id: str | None = None,
    frame_number: str | None = None,
    frame_seed: str | None = None,
    roll_seed: str | None = None,
    captured_at: str | None = None,
    exif_runner: ExifRunner | None = None,
) -> tuple[Path, str]:
    """Static file lookup / cached border composition for single-frame download & edition sync."""
    if border_mode == "none":
        return print_master_path, "none"
    if border_mode == "paper":
        return ensure_paper_border(print_master_path, exif_runner=exif_runner)
    if bordered_35mm_path is not None and bordered_35mm_path.exists():
        try:
            if bordered_35mm_path.stat().st_mtime >= get_rebate_specs_mtime():
                return bordered_35mm_path, "ssot-35mm-precomposited"
        except OSError:
            pass

    return ensure_35mm_border(
        print_master_path,
        stock_id=stock_id,
        frame_number=frame_number,
        frame_seed=frame_seed,
        roll_seed=roll_seed,
        captured_at=captured_at,
        exif_runner=exif_runner,
    )
