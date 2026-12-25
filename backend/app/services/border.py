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
_BORDER_35MM_BG_RGB = (20, 16, 13)  # #14100d film strip base
_GATE_X = 0.026316
_GATE_Y = 0.157143
_GATE_W = 0.947368
_GATE_H = 0.685714

# Internal stock_id -> noahhaasis/negs film35 STOCKS identifier (when names differ).
STOCK_TO_UPSTREAM_FILM: dict[str, str] = {
    "fuji_provia_100f": "fujifilm_provia_100f",
    "kodak_ektachrome_e100": "kodak_ektachrome_100",
    "fuji_velvia_50": "fujifilm_velvia_50",
    "fuji_velvia_100": "fujifilm_velvia_100",
    "kodak_aerocolor_iv_2460": "kodak_aerocolor_2460",
    "fuji_pro_400h": "fujifilm_pro_400h",
    "fuji_superia_xtra_400": "fujifilm_xtra_400",
    "fuji_c200": "fujifilm_c200",
    "kodak_trix_400": "kodak_trix400_d76_8min",
    "kodak_double_x_5222": "kodak_doublex",
    "cinestill_50d": "kodak_vision3_50d",
    "fuji_acros_100_ii": "fujifilm_acros_100_ii",
}


def resolve_upstream_film_name(stock_id: str | None) -> str:
    """Translate internal StockId into upstream negs film35 stock identifier."""
    clean = (stock_id or "").strip()
    if not clean:
        return "generic"
    return STOCK_TO_UPSTREAM_FILM.get(clean, clean)

BorderRunner = Callable[[list[str]], subprocess.CompletedProcess[str]]


def _default_runner(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, check=False, capture_output=True, text=True, timeout=45)


def resolve_border_35mm_assets_dir(frontend_dist_dir: Path | None = None) -> Path | None:
    """Locate the bundled ISO 1007 35mm border WebP overlay directory."""
    candidates: list[Path] = []
    if frontend_dist_dir is not None:
        candidates.append(frontend_dist_dir / "borders" / "35mm")
    candidates.append(
        Path(__file__).resolve().parents[3] / "frontend" / "public" / "borders" / "35mm"
    )
    for candidate in candidates:
        if candidate.is_dir():
            return candidate
    return None


def expected_35mm_path(print_master_path: Path, frame_number: str) -> Path:
    return print_master_path.with_name(
        f"{print_master_path.stem}_35mm_{frame_number}{print_master_path.suffix}"
    )


def expected_pillow_35mm_path(print_master_path: Path, stock_id: str | None) -> Path:
    safe_stock = (stock_id or "generic").strip() or "generic"
    return print_master_path.with_name(
        f"{print_master_path.stem}_35mm_{safe_stock}{print_master_path.suffix}"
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

    upstream_stock = resolve_upstream_film_name(stock_id)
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
        upstream_stock,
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


def ensure_35mm_border(
    print_master_path: Path,
    *,
    stock_id: str | None = None,
    border_assets_dir: Path | None = None,
    exif_runner: ExifRunner | None = None,
) -> tuple[Path, str]:
    """Composite and cache full-res 24MP JPEG with ISO 1007 35mm sprocket strip overlay."""
    if border_assets_dir is None or not border_assets_dir.is_dir():
        return print_master_path, "fallback-master"

    safe_stock = (stock_id or "generic").strip() or "generic"
    overlay_path = border_assets_dir / f"{safe_stock}.webp"
    if not overlay_path.exists():
        overlay_path = border_assets_dir / "generic.webp"
    if not overlay_path.exists():
        return print_master_path, "fallback-master"

    out_path = expected_pillow_35mm_path(print_master_path, safe_stock)
    try:
        if (
            out_path.exists()
            and out_path.stat().st_mtime >= print_master_path.stat().st_mtime
        ):
            return out_path, "pillow-35mm-cached"
    except OSError:
        pass

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = out_path.with_name(f".tmp_{out_path.name}")
    try:
        with Image.open(print_master_path) as src_img, Image.open(overlay_path) as raw_overlay:
            icc_profile = src_img.info.get("icc_profile")
            rgb_img = src_img.convert("RGB") if src_img.mode != "RGB" else src_img
            w, h = rgb_img.size

            overlay_rgba = raw_overlay.convert("RGBA")
            if h > w:
                overlay_rgba = overlay_rgba.transpose(Image.Transpose.ROTATE_90)
                gx, gy, gw, gh = _GATE_Y, _GATE_X, _GATE_H, _GATE_W
            else:
                gx, gy, gw, gh = _GATE_X, _GATE_Y, _GATE_W, _GATE_H

            canvas_w = max(w + 2, round(w / gw))
            canvas_h = max(h + 2, round(h / gh))
            paste_x = round(canvas_w * gx)
            paste_y = round(canvas_h * gy)

            canvas = Image.new("RGB", (canvas_w, canvas_h), _BORDER_35MM_BG_RGB)
            canvas.paste(rgb_img, (paste_x, paste_y))

            resized_overlay = overlay_rgba.resize(
                (canvas_w, canvas_h), Image.Resampling.LANCZOS
            )
            overlay_rgb = resized_overlay.convert("RGB")
            overlay_alpha = resized_overlay.getchannel("A")
            canvas.paste(overlay_rgb, (0, 0), mask=overlay_alpha)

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
        tmp_out.replace(out_path)
        return out_path, "pillow-35mm-composited"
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
    film35_cli_path: str = "",
    border_assets_dir: Path | None = None,
    border_runner: BorderRunner | None = None,
    exif_runner: ExifRunner | None = None,
) -> tuple[Path, str]:
    """Static file lookup / cached border composition for single-frame download & ZIP streaming."""
    if border_mode == "none":
        return print_master_path, "none"
    if border_mode == "paper":
        return ensure_paper_border(print_master_path, exif_runner=exif_runner)
    if bordered_35mm_path is not None and bordered_35mm_path.exists():
        return bordered_35mm_path, "film35-precomposited"

    cli = film35_cli_path.strip()
    if (
        cli
        and frame_number
        and (border_runner is not None or Path(cli).exists())
    ):
        on_demand_path = expected_35mm_path(print_master_path, frame_number)
        try:
            if (
                on_demand_path.exists()
                and on_demand_path.stat().st_mtime >= print_master_path.stat().st_mtime
            ):
                return on_demand_path, "film35-cached"
        except OSError:
            pass
        status = precomposite_35mm_border(
            print_master_path,
            on_demand_path,
            frame_number=frame_number,
            stock_id=stock_id or "generic",
            film35_cli_path=cli,
            border_runner=border_runner,
            exif_runner=exif_runner,
        )
        if status == "ready" and on_demand_path.exists():
            return on_demand_path, "film35-ondemand"

    if border_assets_dir is not None:
        return ensure_35mm_border(
            print_master_path,
            stock_id=stock_id,
            border_assets_dir=border_assets_dir,
            exif_runner=exif_runner,
        )
    return print_master_path, "fallback-master"
