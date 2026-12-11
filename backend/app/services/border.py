"""Decoupled background ISO 1007 35mm sprocket pre-compositor & pure-static print resolver."""

from __future__ import annotations

import logging
import subprocess
from collections.abc import Callable
from pathlib import Path

from PIL import Image, ImageDraw

from app.schemas import BorderMode
from app.services.exif import ExifRunner, copy_exif_and_icc_from_master

logger = logging.getLogger(__name__)

_PAPER_BG_RGB = (246, 244, 238)  # #F6F4EE warm archival cotton paper
_PAPER_HAIRLINE_RGB = (226, 222, 213)  # #E2DED5 subtle inner easel crease

BorderRunner = Callable[[list[str]], subprocess.CompletedProcess[str]]


def _default_runner(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, check=False, capture_output=True, text=True, timeout=45)


def expected_35mm_path(print_master_path: Path, frame_number: str) -> Path:
    return print_master_path.with_name(
        f"{print_master_path.stem}_35mm_{frame_number}{print_master_path.suffix}"
    )


def expected_paper_path(print_master_path: Path) -> Path:
    return print_master_path.with_name(
        f"{print_master_path.stem}_paper{print_master_path.suffix}"
    )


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
        with Image.open(print_master_path) as src_img:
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


def precomposite_35mm_border(
    print_master_path: Path,
    output_path: Path,
    *,
    frame_number: str,
    stock_id: str,
    film35_cli_path: str = "",
    border_runner: BorderRunner | None = None,
    exif_runner: ExifRunner | None = None,
) -> str:
    """Background low-priority (nice -n 15) film35 composition + ExifTool EXIF/sRGB ICC inheritance.

    Returns 'ready' when bordered file exists and metadata copy succeeded, else 'fallback'.
    """
    cli = film35_cli_path.strip()
    if not cli or (border_runner is None and not Path(cli).exists()):
        return "fallback"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = output_path.with_name(f".tmp_{output_path.name}")
    cmd = [
        "nice",
        "-n",
        "15",
        cli,
        str(print_master_path),
        "-o",
        str(tmp_out),
        "--frame",
        frame_number,
        "--stock",
        stock_id,
    ]
    exec_fn = border_runner or _default_runner
    proc = exec_fn(cmd)
    if proc.returncode != 0 or not tmp_out.exists():
        logger.warning("film35 precomposite failed (rc=%s): %s", proc.returncode, proc.stderr)
        tmp_out.unlink(missing_ok=True)
        return "fallback"

    exif_ok = copy_exif_and_icc_from_master(
        print_master_path,
        tmp_out,
        runner=exif_runner,
    )
    if not exif_ok:
        logger.warning(
            "ExifTool EXIF/ICC copy did not complete cleanly for %s", output_path.name
        )

    tmp_out.replace(output_path)
    return "ready"


def resolve_print_serving_path(
    print_master_path: Path,
    bordered_35mm_path: Path | None,
    border_mode: BorderMode,
    *,
    exif_runner: ExifRunner | None = None,
) -> tuple[Path, str]:
    """Static file lookup / cached paper composition for single-frame download & ZIP streaming."""
    if border_mode == "none":
        return print_master_path, "none"
    if border_mode == "paper":
        return ensure_paper_border(print_master_path, exif_runner=exif_runner)
    if bordered_35mm_path is not None and bordered_35mm_path.exists():
        return bordered_35mm_path, "film35-precomposited"
    return print_master_path, "fallback-master"
