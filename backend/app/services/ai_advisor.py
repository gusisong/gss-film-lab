"""Stage 2E AI Darkroom Printer's Note service.

Builds full-roll 3x3 color contact sheets (up to 4 x 1260x840 JPEGs for 36 frames)
from local embedded DNG previews (zero Modal GPU cost, never exposed to frontend),
aggregates EXIF shooting telemetry, and routes vision inference through Gemini AI Studio
with fast model-chain failover (gemini-4-hydrogen -> gemini-4-helium -> gemini-3.8-flash -> gemini-3-flash-preview).
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import statistics
import struct
import time
from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from PIL import Image, ImageDraw, ImageFont, ImageOps

from app.config import Settings
from app.models import Frame
from app.schemas import (
    STOCK_CATALOG,
    AiMasterJournal,
    AiRollRecommendation,
    AiStockRecommendationItem,
    ExposureRating,
    ProcessMode,
    StockId,
)
from app.serializers import parse_exif_datetime
from app.services.dng_validator import extract_color_preview_image

logger = logging.getLogger("app.ai_advisor")

_TRANSIENT_RETRY_BACKOFF_SECONDS = 1.0
_TRANSIENT_RETRY_MAX_ELAPSED_SECONDS = 15.0

_VALID_RATINGS: set[str] = {"box", "over_2_3", "over_1"}
_RATING_ALIASES: dict[str, str] = {
    "plus_two_thirds": "over_2_3",
    "plus_2_3": "over_2_3",
    "+2/3": "over_2_3",
    "plus_one": "over_1",
    "plus_1": "over_1",
    "+1": "over_1",
}
_VALID_PROCESS: set[str] = {"normal", "push_1", "push_2"}
_VALID_DIFFUSION: set[str] = {"none", "bpm_1_8", "bpm_1_4"}
_VALID_COLOR_TEMP: set[str] = {"none", "80a", "80b", "85", "85b"}


class AiAdvisorError(RuntimeError):
    """Raised when all configured AI advisor routes fail."""


def _load_tile_font(size: int = 18) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in (
        "/usr/share/fonts/liberation-mono-fonts/LiberationMono-Bold.ttf",
        "/usr/share/fonts/dejavu-sans-mono-fonts/DejaVuSansMono-Bold.ttf",
        "/usr/share/fonts/liberation-sans-fonts/LiberationSans-Bold.ttf",
    ):
        if Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size)
            except OSError:
                continue
    return ImageFont.load_default()


def build_roll_color_contact_sheets(
    frames: list[Frame],
    data_root: Path,
    *,
    tile_w: int = 420,
    tile_h: int = 280,
    jpeg_quality: int = 82,
) -> list[bytes]:
    """Render up to 4 clear 1260x840 (3x3) dated color contact sheets covering all frames."""
    ordered = sorted(frames, key=lambda f: f.frame_index)[:36]
    if not ordered:
        return []

    font = _load_tile_font(13)
    sheets: list[bytes] = []
    cols, rows = 3, 3
    sheet_w, sheet_h = tile_w * cols, tile_h * rows
    pad = 4

    for start in range(0, len(ordered), 9):
        chunk = ordered[start : start + 9]
        canvas = Image.new("RGB", (sheet_w, sheet_h), (18, 17, 15))
        draw = ImageDraw.Draw(canvas)

        for idx, frame in enumerate(chunk):
            col = idx % cols
            row = idx // cols
            cell_x = col * tile_w
            cell_y = row * tile_h

            img: Image.Image | None = None
            if frame.raw_relpath:
                img = extract_color_preview_image(data_root / frame.raw_relpath)
            if img is None and frame.latent_relpath:
                latent_path = data_root / frame.latent_relpath
                if latent_path.exists():
                    try:
                        with Image.open(latent_path) as src:
                            img = ImageOps.exif_transpose(src).convert("RGB")
                    except Exception:
                        img = None

            if img is not None:
                fitted = ImageOps.contain(
                    img, (tile_w - pad * 2, tile_h - pad * 2), Image.Resampling.LANCZOS
                )
                paste_x = cell_x + (tile_w - fitted.width) // 2
                paste_y = cell_y + (tile_h - fitted.height) // 2
                canvas.paste(fitted, (paste_x, paste_y))
                img.close()
            else:
                draw.rectangle(
                    [cell_x + pad, cell_y + pad, cell_x + tile_w - pad, cell_y + tile_h - pad],
                    fill=(30, 28, 25),
                    outline=(58, 52, 44),
                )

            # Frame index + capture date/time stamp in dark pill at top-left of cell
            num = frame.frame_number or f"{frame.frame_index:02d}A"
            dt = parse_exif_datetime(frame.captured_at)
            label = f"{num} · {dt.strftime('%m-%d %H:%M')}" if dt else num
            bbox = draw.textbbox((0, 0), label, font=font)
            text_w = bbox[2] - bbox[0]
            text_h = bbox[3] - bbox[1]
            pill_x0, pill_y0 = cell_x + 6, cell_y + 6
            pill_x1 = min(cell_x + tile_w - 6, pill_x0 + text_w + 10)
            pill_y1 = pill_y0 + text_h + 8
            draw.rectangle([pill_x0, pill_y0, pill_x1, pill_y1], fill=(18, 17, 15))
            draw.text((pill_x0 + 5, pill_y0 + 3), label, fill=(224, 192, 138), font=font)

        buf = io.BytesIO()
        canvas.save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
        sheets.append(buf.getvalue())

    return sheets


def _parse_shutter_seconds(raw: str) -> float | None:
    s = raw.strip().lower().rstrip("s").strip()
    if not s:
        return None
    try:
        if "/" in s:
            num, _, den = s.partition("/")
            d = float(den)
            return float(num) / d if d > 0 else None
        return float(s)
    except ValueError:
        return None


_TAG_AS_SHOT_NEUTRAL = 0xC628
_TAG_AS_SHOT_WHITE_XY = 0xC629


def _estimate_as_shot_kelvin_from_file(dng_path: Path) -> float | None:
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


def collect_roll_scene_telemetry(frames: list[Frame], data_root: Path) -> dict[str, Any]:
    """Collect lightweight luminance and As-Shot WB telemetry from local embedded DNG previews."""
    ordered = sorted(frames, key=lambda f: f.frame_index)[:36]
    mean_ls: list[float] = []
    kelvins: list[float] = []

    for frame in ordered:
        if not frame.raw_relpath:
            continue
        raw_path = data_root / frame.raw_relpath
        if not raw_path.is_file():
            continue
        kelvin = _estimate_as_shot_kelvin_from_file(raw_path)
        if kelvin is not None:
            kelvins.append(kelvin)
        img = extract_color_preview_image(raw_path)
        if img is not None:
            try:
                hist = img.convert("L").histogram()
                tot = sum(hist)
                if tot > 0:
                    mean_l = sum(i * c for i, c in enumerate(hist)) / tot
                    mean_ls.append(mean_l)
            finally:
                img.close()

    return {
        "measured_frames": len(mean_ls),
        "median_mean_l": round(statistics.median(mean_ls), 1) if mean_ls else None,
        "dark_frames": sum(1 for v in mean_ls if v < 45.0),
        "very_dark_frames": sum(1 for v in mean_ls if v < 25.0),
        "daylight_frames": sum(1 for v in mean_ls if v >= 90.0),
        "kelvin_frames": len(kelvins),
        "kelvin_min": int(min(kelvins)) if kelvins else None,
        "kelvin_median": int(round(statistics.median(kelvins))) if kelvins else None,
        "kelvin_max": int(max(kelvins)) if kelvins else None,
        "warm_artificial_frames": sum(1 for k in kelvins if k <= 4300.0),
    }


def build_roll_exif_summary(
    roll_title: str,
    frames: list[Frame],
    *,
    scene_telemetry: dict[str, Any] | None = None,
) -> str:
    """Aggregate camera, lens, time-of-day, ISO, aperture, shutter, and scene telemetry."""
    ordered = sorted(frames, key=lambda f: f.frame_index)
    cameras = Counter(f.camera_model for f in ordered if f.camera_model)
    lenses = Counter(
        f.lens_model or f.lens_code_6bit for f in ordered if (f.lens_model or f.lens_code_6bit)
    )
    isos = [int(f.iso) for f in ordered if f.iso and f.iso > 0]
    apertures = Counter(f.aperture for f in ordered if f.aperture)
    shutters = Counter(f.shutter_speed for f in ordered if f.shutter_speed)
    shutter_secs = [
        sec for sec in (_parse_shutter_seconds(f.shutter_speed) for f in ordered) if sec is not None
    ]

    dts = [parse_exif_datetime(f.captured_at) for f in ordered]
    valid_dts = sorted(dt for dt in dts if dt is not None)

    by_day: dict[str, list[tuple[str, str]]] = defaultdict(list)
    for f in ordered:
        dt = parse_exif_datetime(f.captured_at)
        if dt is not None:
            by_day[dt.strftime("%Y-%m-%d")].append((f.frame_number, dt.strftime("%H:%M")))

    buckets: Counter[str] = Counter()
    for dt in valid_dts:
        h = dt.hour
        if 5 <= h < 8:
            buckets["Dawn (05-08)"] += 1
        elif 8 <= h < 11:
            buckets["Morning (08-11)"] += 1
        elif 11 <= h < 16:
            buckets["Midday (11-16)"] += 1
        elif 16 <= h < 18:
            buckets["Late Afternoon / Golden Hour (16-18)"] += 1
        elif 18 <= h < 20:
            buckets["Evening / Dusk-to-Night (18-20)"] += 1
        else:
            buckets["Night (20-05)"] += 1

    lines = [
        f"Roll Title: {roll_title}",
        f"Total Frames: {len(ordered)}",
        f"Cameras: {', '.join(f'{k} ({v})' for k, v in cameras.most_common()) or 'Unknown'}",
        f"Lenses: {', '.join(f'{k} ({v})' for k, v in lenses.most_common()) or 'Unknown'}",
    ]
    if by_day:
        lines.append("Per-Day Shooting Timeline:")
        for day in sorted(by_day.keys()):
            items = by_day[day]
            lines.append(
                f"  - {day}: {len(items)} frames ({items[0][0]} @ {items[0][1]} -> {items[-1][0]} @ {items[-1][1]})"
            )
    if valid_dts:
        lines.append(
            "Time-of-Day Distribution: "
            + ", ".join(f"{k}: {v}" for k, v in buckets.most_common())
        )
    if isos:
        base_iso = sum(1 for v in isos if v <= 200)
        mid_iso = sum(1 for v in isos if 200 < v < 1600)
        high_iso = sum(1 for v in isos if v >= 1600)
        lines.append(
            f"ISO Telemetry: min {min(isos)}, median {int(statistics.median(isos))}, max {max(isos)} "
            f"(base <=200: {base_iso}, mid 250-1250: {mid_iso}, high >=1600: {high_iso})"
        )
    if apertures:
        lines.append(
            "Top Apertures: " + ", ".join(f"{k} ({v})" for k, v in apertures.most_common(5))
        )
    if shutters:
        slow_count = sum(1 for s in shutter_secs if s >= (1.0 / 60.0) - 1e-6)
        fast_count = sum(1 for s in shutter_secs if s <= 0.001 + 1e-9)
        lines.append(
            "Shutter Telemetry: "
            + ", ".join(f"{k} ({v})" for k, v in shutters.most_common(5))
            + f" | slow <=1/60s: {slow_count}, fast >=1/1000s: {fast_count}"
        )
    if scene_telemetry:
        n_lum = int(scene_telemetry.get("measured_frames") or 0)
        if n_lum > 0 and scene_telemetry.get("median_mean_l") is not None:
            lines.append(
                f"Measured Luminance Telemetry (DNG previews): median meanL {scene_telemetry['median_mean_l']:.1f}/255, "
                f"dark/night frames (<45): {scene_telemetry.get('dark_frames', 0)}/{n_lum}, "
                f"very dark (<25): {scene_telemetry.get('very_dark_frames', 0)}/{n_lum}, "
                f"bright daylight (>=90): {scene_telemetry.get('daylight_frames', 0)}/{n_lum}"
            )
        n_wb = int(scene_telemetry.get("kelvin_frames") or 0)
        if n_wb > 0 and scene_telemetry.get("kelvin_median") is not None:
            lines.append(
                f"As-Shot White Balance Telemetry: min {scene_telemetry['kelvin_min']}K, "
                f"median {scene_telemetry['kelvin_median']}K, max {scene_telemetry['kelvin_max']}K "
                f"(warm artificial <=4300K: {scene_telemetry.get('warm_artificial_frames', 0)}/{n_wb})"
            )
    return "\n".join(lines)


def _process_label(stock_id: str) -> str:
    meta = STOCK_CATALOG[stock_id]
    if meta.category == "positive":
        return "E-6 Slide"
    if meta.is_bw:
        return "B&W Silver Negative"
    if stock_id.startswith("kodak_vision3_") or stock_id.startswith("cinestill_"):
        return "ECN-2 / Cine Color Negative"
    return "C-41 Color Negative"


def _resolve_house_calibration_path(configured: Path | None = None) -> Path | None:
    """Locate house_calibration.json from explicit config, container /app, or repo modal_worker."""
    candidates: list[Path] = []
    if configured is not None:
        candidates.append(configured)
    candidates.append(Path("/app/house_calibration.json"))
    candidates.append(
        Path(__file__).resolve().parents[3] / "modal_worker" / "profiles" / "house_calibration.json"
    )
    for path in candidates:
        if path.is_file():
            return path
    return None


def _format_signed_ev(val: float) -> str:
    return f"+{val:.2f} EV" if val >= 0 else f"{val:.2f} EV"


def build_calibration_prompt_summary(calibration_path: Path | None = None) -> str:
    """Build Section 3 calibration summary directly from house_calibration.json (single source of truth)."""
    resolved = _resolve_house_calibration_path(calibration_path)
    if resolved is None:
        return (
            "3. House Lab Physical Print & Film Calibration Baseline:\n"
            "   - Leica M10 RAW alignment & glare-free paper calibration: manual AE=OFF uses prep.exposure_ev (+0.85 EV neg, +0.95 EV E-6; Fuji C-41 +0.15 EV & Vision3 500T/200T +0.25 EV); "
            f"AUTO METER AE=ON uses unified +0.45 EV across all {len(STOCK_CATALOG)} stocks (zero per-stock prep offsets); negative viewing glare disabled, scanner white_correction enabled.\n"
            "   - Print papers & E-6 scanning: Kodak/CineStill/Harman C-41 & Vision3 500T/200T print on Kodak Portra Endura (`kodak_portra_endura`); "
            "Fujifilm C-41 negatives (fuji_pro_400h, fuji_superia_xtra_400, fuji_c200) print on Fujifilm Crystal Archive Type II (`fujifilm_crystal_archive_typeii`); "
            "Vision3 50D/250D print on Kodak 2383 (`kodak_2383`); all 7 B&W stocks print on Ilford Multigrade RC Deluxe Grade 2 (`ilford_mgrc_deluxe_grade2`); E-6 slides use SCAN_FILM.\n"
            f"   - Emulsion scatter is active on all {len(STOCK_CATALOG)} stocks; back-reflection red halation is enabled exclusively on un-remjet / weak-AHU stocks "
            "(cinestill_50d, cinestill_400d, cinestill_800t, harman_phoenix_200, kodak_aerocolor_iv_2460).\n"
            "   - Overexposure rating & print lift: over_2_3 / over_1 keep +0.00 EV print lift (pure shadow toe lift & highlight shoulder compression, unchanged exposure level).\n"
            "   - 35mm silver-halide grain follows the lab's calibrated per-stock 35mm ladder; push_1 (~1.25x) and push_2 (~1.50x) scale grain and contrast.\n"
            "   - Tungsten WB (2850K): cinestill_800t, kodak_vision3_500t, kodak_vision3_200t (night/indoor only; avoid rolls with multiple dusk/daylight frames).\n"
        )

    try:
        cal = json.loads(resolved.read_text(encoding="utf-8"))
    except Exception:
        return build_calibration_prompt_summary(None) if calibration_path is not None else ""

    version = str(cal.get("version", "unknown"))
    camera_baseline = str(cal.get("camera_baseline", "Leica M10"))
    neg_defaults = cal.get("negative_defaults") or {}
    pos_defaults = cal.get("positive_defaults") or {}
    neg_prep = float(neg_defaults.get("prep_exposure_ev", 0.85))
    pos_prep = float(pos_defaults.get("prep_exposure_ev", 0.95))
    neg_ae_prep = float(neg_defaults.get("ae_prep_exposure_ev", 0.45))
    pos_ae_prep = float(pos_defaults.get("ae_prep_exposure_ev", 0.45))
    ae_prep_desc = (
        f"{_format_signed_ev(neg_ae_prep)}"
        if abs(neg_ae_prep - pos_ae_prep) < 1e-6
        else f"{_format_signed_ev(neg_ae_prep)} neg, {_format_signed_ev(pos_ae_prep)} E-6"
    )
    prep_offsets = cal.get("stock_prep_exposure_offsets_ev") or {}
    prep_offset_desc = (
        ", ".join(f"{sid} ({_format_signed_ev(float(ev))})" for sid, ev in prep_offsets.items())
        if isinstance(prep_offsets, dict) and prep_offsets
        else "none"
    )

    neg_scanner = neg_defaults.get("scanner") or {}
    pos_scanner = pos_defaults.get("scanner") or {}
    neg_cnr = float(neg_scanner.get("chroma_noise_reduction", 50.0))
    pos_cnr = float(pos_scanner.get("chroma_noise_reduction", 40.0))

    stock_papers = cal.get("stock_default_papers") or {}
    by_paper: dict[str, list[str]] = defaultdict(list)
    for sid, paper in stock_papers.items():
        by_paper[str(paper)].append(str(sid))

    paper_display_names = {
        "kodak_portra_endura": "Kodak Portra Endura",
        "fujifilm_crystal_archive_typeii": "Fujifilm Crystal Archive Type II",
        "kodak_2383": "Kodak 2383",
        "ilford_mgrc_deluxe_grade2": "Ilford Multigrade RC Deluxe Grade 2",
    }
    paper_family_labels = {
        "kodak_portra_endura": "Kodak/CineStill/Harman C-41",
        "fujifilm_crystal_archive_typeii": "Fuji C-41",
        "kodak_2383": "Vision3 ECN-2",
        "ilford_mgrc_deluxe_grade2": "all 7 B&W stocks",
    }
    paper_clauses: list[str] = []
    for paper_id in (
        "kodak_portra_endura",
        "fujifilm_crystal_archive_typeii",
        "kodak_2383",
        "ilford_mgrc_deluxe_grade2",
    ):
        stocks_for_paper = by_paper.get(paper_id, [])
        if stocks_for_paper:
            label = paper_display_names.get(paper_id, paper_id)
            subj = (
                paper_family_labels[paper_id]
                if len(stocks_for_paper) >= 3
                else ", ".join(stocks_for_paper)
            )
            paper_clauses.append(f"{subj} -> {label} (`{paper_id}`)")
    for paper_id, stocks_for_paper in by_paper.items():
        if paper_id not in paper_display_names and stocks_for_paper:
            paper_clauses.append(f"{', '.join(stocks_for_paper)} -> `{paper_id}`")

    film_render_overrides = cal.get("stock_film_render_overrides") or {}
    halation_stocks: list[str] = []
    for sid, ov in film_render_overrides.items():
        if isinstance(ov, dict):
            hal = ov.get("halation") or {}
            if isinstance(hal, dict) and float(hal.get("halation_amount", 0.0) or 0.0) > 0:
                amt = float(hal["halation_amount"])
                halation_stocks.append(f"{sid} ({amt:g})")

    lift_map = cal.get("exposure_rating_print_lift_ev") or {}
    lift_2_3 = _format_signed_ev(float(lift_map.get("over_2_3", 0.0)))
    lift_1 = _format_signed_ev(float(lift_map.get("over_1", 0.0)))

    proc_presets = cal.get("process_mode_presets") or {}
    push1_rms = float((proc_presets.get("push_1") or {}).get("rms_scale", 1.25))
    push2_rms = float((proc_presets.get("push_2") or {}).get("rms_scale", 1.50))

    rms_map = cal.get("stock_rms_granularity") or {}
    c41_samples = [
        f"{sid}: {rms_map[sid][0]:g}"
        for sid in ("kodak_ektar_100", "kodak_portra_160", "fuji_pro_400h", "kodak_portra_400", "kodak_portra_800", "harman_phoenix_200")
        if isinstance(rms_map.get(sid), list) and rms_map[sid]
    ]

    wb_overrides = cal.get("stock_raw_wb_overrides") or {}
    tungsten_stocks = [
        sid
        for sid, cfg in wb_overrides.items()
        if isinstance(cfg, dict) and str(cfg.get("mode", "")).lower() == "tungsten"
    ]
    wb_line = (
        f"   - Tungsten WB (2850K): {', '.join(tungsten_stocks)} "
        "(night/indoor only; avoid rolls with multiple dusk/daylight frames).\n"
        if tungsten_stocks
        else ""
    )

    return (
        f"3. House Lab Calibration (`{version}`):\n"
        f"   - {camera_baseline} RAW alignment: manual prep.exposure_ev ({_format_signed_ev(neg_prep)} neg, {_format_signed_ev(pos_prep)} E-6; "
        f"offsets: {prep_offset_desc}); AE unified ({ae_prep_desc}, zero offsets), glare off, white_correction on.\n"
        f"   - Papers & scanning: {'; '.join(paper_clauses)}; E-6 slides use direct SCAN_FILM (D50 lightbox).\n"
        f"   - Scatter on all {len(STOCK_CATALOG)} stocks; red halation ONLY on {', '.join(halation_stocks) or 'none'}.\n"
        f"   - EI print lift: over_2_3 ({lift_2_3}), over_1 ({lift_1}); 35mm grain ({', '.join(c41_samples)}); "
        f"CNR (C-41 {neg_cnr:g}, E-6 {pos_cnr:g}, B&W 0); push_1 ({push1_rms:.2f}x), push_2 ({push2_rms:.2f}x).\n"
        f"{wb_line}"
    )


def _build_system_and_user_prompts(
    roll_title: str,
    frames: list[Frame],
    sheet_count: int,
    *,
    calibration_path: Path | None = None,
    scene_telemetry: dict[str, Any] | None = None,
    auto_exposure: bool = False,
) -> tuple[str, str]:
    stock_count = len(STOCK_CATALOG)
    locked_slide_ids = ", ".join(
        sid
        for sid, meta in STOCK_CATALOG.items()
        if not meta.supports_overexposure_rating and not meta.supports_push_process
    )
    catalog_lines = [
        f"- {sid} | {STOCK_CATALOG[sid].display_name} | {_process_label(sid)}"
        for sid in STOCK_CATALOG
    ]
    system_prompt = (
        "You are a master analog darkroom printer & film archivist at a Leica lab. "
        "Each contact-sheet tile is stamped with frame number + MM-DD HH:MM. "
        "Reconstruct the chronological multi-day itinerary, evaluate overall lighting/exposure/color/subject, "
        "and recommend 3 distinct film stocks + whole-roll EI/PUSH relying SOLELY on your own photographic knowledge "
        "(zero bias for or against any classic or niche stock).\n\n"
        "=== DARKROOM CONTROLS ===\n"
        "1. Roll-Level EI & Push:\n"
        "   - exposure_rating: box (native contrast/blacks), over_2_3 (+2/3 EI, lifts shadows/softens highlights), over_1 (+1 EI, creamy mids/open shadows).\n"
        "   - process_mode: normal, push_1 (steeper contrast, ~1.25x grain), push_2 (bold contrast, ~1.50x grain).\n"
        f"   - E-6 Lock: {locked_slide_ids} MUST use box + normal.\n"
        "2. Whole-Roll Exposure Discipline (NO per-frame EV/filters):\n"
        "   - Judge ambient light from actual frames, Measured Luminance Telemetry, and ISO/shutter distribution rather than clock hours alone.\n"
        "   - over_2_3 / over_1 suit well-lit or moderate-ISO rolls with headroom; for dark/night high-ISO (>=1600, meanL < 45) rolls, weigh box/normal or push_1/push_2 instead of defaulting to overexposure.\n"
        + build_calibration_prompt_summary(calibration_path)
        + "\n=== OUTPUT JSON ONLY ===\n"
        "{\n"
        '  "master_journal": {\n'
        '    "itinerary_and_light": "中文（约100-140字）：按日期时间轴还原跨日行程与场景转场，分析各时段光线性质与光比变化。",\n'
        '    "exposure_assessment": "中文（约120-160字）：结合整卷 EXIF（ISO/快门/光圈）与亮度遥测，评价测光准度、高光/暗部余量，论证 BOX/+2/3/+1 及常冲/迫冲依据。",\n'
        '    "visual_notes": "中文（约100-140字）：解析画面主体、色彩分布、镜头微反差与整卷叙事情绪。",\n'
        '    "selection_logic": "中文（约120-170字）：阐明三款推荐卷的互补逻辑及 EI/PUSH 对色彩/反差/暗部/颗粒的实际作用（胶卷名用**双星号**包裹）。"\n'
        "  },\n"
        '  "recommendations": [\n'
        '    {"tier": "primary", "stock_id": "...", "exposure_rating": "box|over_2_3|over_1", "process_mode": "normal|push_1|push_2", "note_en": "340-390 characters (including spaces & punctuation): 3 vivid darkroom sentences on highlight rolloff, shadow mood, color/grain character, and why this EI/PUSH fits; wrap stock name in **double asterisks**.", "note_zh": "145-170字（含标点符号）：3句充实凝练的中文暗房点评，说明高光滚落、暗部层次、色彩颗粒气质与 EI/PUSH 贴合本卷光线的依据；胶卷名用**双星号**包裹。"},\n'
        '    {"tier": "character", ...},\n'
        '    {"tier": "alternate", ...}\n'
        "  ]\n"
        "}"
    )
    exif_summary = build_roll_exif_summary(
        roll_title, frames, scene_telemetry=scene_telemetry
    )
    ae_note = (
        f"\n   - AUTO METER is ACTIVE for this roll (camera.auto_exposure=true + unified +0.45 EV AE prep across all {stock_count} stocks, zero per-stock prep offsets); EI +2/3 / +1 purely shape shadow toe & highlight shoulder with 0.0 EV brightness lift.\n"
        if auto_exposure
        else "\n"
    )
    user_prompt = (
        f"Attached are {sheet_count} sequential 3x3 color contact sheet(s) covering all {len(frames)} frames (each tile stamped with frame number + MM-DD HH:MM).\n\n"
        f"=== EXIF ITINERARY & TELEMETRY ===\n{exif_summary}{ae_note}\n"
        f"=== VALID {stock_count}-STOCK IDs (NAMES & PROCESS ONLY — NO PRESET TRAIT HINTS) ===\n"
        + "\n".join(catalog_lines)
    )
    return system_prompt, user_prompt


def _gemini_thinking_config(model: str, thinking_level: str) -> dict[str, Any] | None:
    lvl = (thinking_level or "medium").strip().lower()
    m = model.strip().lower()
    if m.startswith("gemini-2.5") or m.startswith("gemini-2.0"):
        budget_map = {"off": 0, "minimal": 512, "low": 1024, "medium": 4096, "high": 8192}
        if lvl == "off":
            return {"thinkingBudget": 0}
        return {"thinkingBudget": budget_map.get(lvl, 4096), "includeThoughts": False}
    if lvl == "off":
        return None
    if lvl not in {"minimal", "low", "medium", "high"}:
        lvl = "medium"
    return {"thinkingLevel": lvl, "includeThoughts": False}


def _build_gemini_payload(
    sheets: list[bytes],
    system_prompt: str,
    user_prompt: str,
    model: str,
    thinking_level: str,
) -> dict[str, Any]:
    parts: list[dict[str, Any]] = [
        {
            "inlineData": {
                "mimeType": "image/jpeg",
                "data": base64.b64encode(sheet).decode("ascii"),
            }
        }
        for sheet in sheets
    ]
    parts.append({"text": user_prompt})

    gen_config: dict[str, Any] = {
        "temperature": 0.7,
        "responseMimeType": "application/json",
    }
    thinking_cfg = _gemini_thinking_config(model, thinking_level)
    if thinking_cfg is not None:
        gen_config["thinkingConfig"] = thinking_cfg

    return {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": gen_config,
    }


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip().startswith("```"):
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]
    parsed = json.loads(text, strict=False)
    if not isinstance(parsed, dict):
        raise ValueError("AI output JSON must be an object.")
    return parsed


def _ensure_stock_highlight(note: str, stock_id: StockId) -> str:
    if "**" in note:
        return note
    meta = STOCK_CATALOG[stock_id]
    for needle in (meta.display_name, meta.short_name):
        idx = note.lower().find(needle.lower())
        if idx != -1:
            matched = note[idx : idx + len(needle)]
            return note[:idx] + f"**{matched}**" + note[idx + len(needle) :]
    return f"**{meta.display_name}** — {note}"


def _normalize_master_journal(raw_journal: Any) -> AiMasterJournal | None:
    if not isinstance(raw_journal, dict):
        return None
    itinerary = str(raw_journal.get("itinerary_and_light", "")).strip()
    exposure_assessment = str(raw_journal.get("exposure_assessment", "")).strip()
    visual = str(raw_journal.get("visual_notes", "")).strip()
    logic = str(raw_journal.get("selection_logic", "")).strip()
    if not (itinerary and visual and logic):
        return None

    return AiMasterJournal(
        itinerary_and_light=itinerary,
        exposure_assessment=exposure_assessment,
        visual_notes=visual,
        selection_logic=logic,
        frame_notes=[],
    )


def _normalize_recommendations(
    raw_obj: dict[str, Any],
    *,
    provider_used: str,
    model_used: str,
    fallback_used: bool,
    sheet_count: int,
    frame_count: int,
) -> AiRollRecommendation:
    raw_items = raw_obj.get("recommendations")
    if not isinstance(raw_items, list) or len(raw_items) < 3:
        raise ValueError("Expected at least 3 recommendation items.")

    tiers_order: tuple[str, ...] = ("primary", "character", "alternate")
    by_tier: dict[str, dict[str, Any]] = {}
    for item in raw_items:
        if isinstance(item, dict):
            t = str(item.get("tier", "")).strip().lower()
            if t in tiers_order and t not in by_tier:
                by_tier[t] = item

    ordered_raw: list[tuple[str, dict[str, Any]]] = []
    if len(by_tier) == 3:
        ordered_raw = [(t, by_tier[t]) for t in tiers_order]
    else:
        for idx, tier in enumerate(tiers_order):
            item = raw_items[idx]
            if not isinstance(item, dict):
                raise ValueError("Invalid recommendation entry.")
            ordered_raw.append((tier, item))

    seen_stocks: set[str] = set()
    items: list[AiStockRecommendationItem] = []
    for tier, entry in ordered_raw:
        sid_raw = str(entry.get("stock_id", "")).strip()
        if sid_raw not in STOCK_CATALOG:
            raise ValueError(f"Unsupported stock_id '{sid_raw}'.")
        if sid_raw in seen_stocks:
            raise ValueError(f"Duplicate stock_id '{sid_raw}' in recommendations.")
        seen_stocks.add(sid_raw)
        sid: StockId = sid_raw  # type: ignore[assignment]
        meta = STOCK_CATALOG[sid]

        rating_raw = str(entry.get("exposure_rating", "box")).strip()
        rating_norm = _RATING_ALIASES.get(rating_raw, rating_raw)
        rating: ExposureRating = (
            rating_norm if rating_norm in _VALID_RATINGS else "box"  # type: ignore[assignment]
        )
        process_raw = str(entry.get("process_mode", "normal")).strip()
        process: ProcessMode = (
            process_raw if process_raw in _VALID_PROCESS else "normal"  # type: ignore[assignment]
        )
        if not meta.supports_overexposure_rating:
            rating = "box"
        if not meta.supports_push_process:
            process = "normal"

        note_en = str(entry.get("note_en", "")).strip()
        note_zh = str(entry.get("note_zh", "")).strip()
        if not note_en or not note_zh:
            raise ValueError(f"Empty bilingual note for stock '{sid}'.")

        items.append(
            AiStockRecommendationItem(
                tier=tier,  # type: ignore[arg-type]
                stock_id=sid,
                exposure_rating=rating,
                process_mode=process,
                note_en=_ensure_stock_highlight(note_en, sid),
                note_zh=_ensure_stock_highlight(note_zh, sid),
            )
        )

    master_journal = _normalize_master_journal(raw_obj.get("master_journal"))

    return AiRollRecommendation(
        generated_at=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        provider_used=provider_used,
        model_used=model_used,
        fallback_used=fallback_used,
        sheet_count=sheet_count,
        frame_count=frame_count,
        master_journal=master_journal,
        recommendations=items,
    )


async def list_gemini_models(settings: Settings) -> list[dict[str, Any]]:
    """Query Google AI Studio /models endpoint for available generateContent models."""
    if not settings.gemini_api_key:
        raise AiAdvisorError("GEMINI_API_KEY is not configured.")
    url = f"{settings.gemini_api_base}/models?pageSize=100"
    client_kwargs: dict[str, Any] = {"timeout": settings.ai_advisor_timeout_seconds}
    if settings.gemini_http_proxy:
        client_kwargs["proxy"] = settings.gemini_http_proxy

    async with httpx.AsyncClient(**client_kwargs) as client:
        resp = await client.get(url, headers={"x-goog-api-key": settings.gemini_api_key})
        resp.raise_for_status()
        payload = resp.json()

    models: list[dict[str, Any]] = []
    for raw in payload.get("models", []):
        methods = raw.get("supportedGenerationMethods") or []
        if "generateContent" not in methods:
            continue
        name = str(raw.get("name", ""))
        short_id = name.removeprefix("models/")
        models.append(
            {
                "id": short_id,
                "display_name": str(raw.get("displayName", short_id)),
                "description": str(raw.get("description", "")),
                "input_token_limit": raw.get("inputTokenLimit"),
                "output_token_limit": raw.get("outputTokenLimit"),
            }
        )
    return models


async def _call_gemini(
    settings: Settings,
    model: str,
    thinking_level: str,
    sheets: list[bytes],
    system_prompt: str,
    user_prompt: str,
) -> tuple[dict[str, Any], dict[str, Any]]:
    url = f"{settings.gemini_api_base}/models/{model}:generateContent"
    body = _build_gemini_payload(sheets, system_prompt, user_prompt, model, thinking_level)
    timeout = httpx.Timeout(
        connect=15.0,
        write=30.0,
        read=float(settings.ai_advisor_timeout_seconds),
        pool=15.0,
    )
    client_kwargs: dict[str, Any] = {
        "timeout": timeout,
        "limits": httpx.Limits(max_keepalive_connections=0),
    }
    if settings.gemini_http_proxy:
        client_kwargs["proxy"] = settings.gemini_http_proxy

    async with httpx.AsyncClient(**client_kwargs) as client:
        resp = await client.post(
            url,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": settings.gemini_api_key,
            },
            json=body,
        )
        resp.raise_for_status()
        data = resp.json()

    candidates = data.get("candidates") or []
    if not candidates:
        raise ValueError(f"Gemini returned no candidates: {data}")
    parts = (candidates[0].get("content") or {}).get("parts") or []
    text_chunks = [
        str(p.get("text", ""))
        for p in parts
        if isinstance(p, dict) and p.get("text") and not p.get("thought")
    ]
    if not text_chunks:
        raise ValueError("Gemini candidate had no non-thought text content.")
    raw_text = "\n".join(text_chunks)
    parsed = _extract_json_object(raw_text)
    usage = data.get("usageMetadata") or {}
    return parsed, {"usage_metadata": usage, "raw_response_text": raw_text}


def _is_retryable_gemini_error(exc: Exception) -> bool:
    """Retry only fast pure-network disconnects; 429/503/ReadTimeout fail over immediately."""
    return isinstance(exc, (httpx.RemoteProtocolError, httpx.ConnectError, httpx.ConnectTimeout))


def _format_attempt_error(exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        snippet = ""
        try:
            payload = exc.response.json()
            err_msg = (payload.get("error") or {}).get("message")
            if err_msg:
                snippet = str(err_msg)
        except Exception:
            snippet = exc.response.text
        snippet = " ".join(snippet.split())[:200]
        return f"HTTP {exc.response.status_code}: {snippet}" if snippet else f"HTTP {exc.response.status_code}"
    return f"{type(exc).__name__}: {exc}"


def _mock_recommendation(sheet_count: int, frame_count: int) -> AiRollRecommendation:
    return AiRollRecommendation(
        generated_at=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        provider_used="mock",
        model_used="darkroom-mock-v2",
        fallback_used=False,
        sheet_count=sheet_count,
        frame_count=frame_count,
        master_journal=AiMasterJournal(
            itinerary_and_light=(
                "全卷跨越两个主要拍摄时段：前半段（01A–09A）在晴朗午后日光下推进，"
                "高光反差明快而树荫暗部略沉；后半段逐步过渡至斜射黄金光线与室内柔光，"
                "色温由中性日光缓步转向暖调。"
            ),
            exposure_assessment=(
                "整卷以 ISO 100–200 基础感光度与 1/250s–1/1000s 快门为主，高感帧极少，说明手持稳态与曝光余量充足；"
                "M10 线性文件保留了干净的高光余地，正午大光比场景整体推荐定调 **+⅔ EI**，"
                "让暗部越过乳剂趾部并柔化亮部肩区。"
            ),
            visual_notes=(
                "Summicron 35/2 ASPH 带来清晰的边缘微反差与通透立体感。"
                "画面以行旅街景与人物自然神态为主轴，高光建筑立面与暗部阴影交替出现，"
                "既有纪实秩序感，也留出了温润的生活叙事呼吸。"
            ),
            selection_logic=(
                "主推 **Kodak Vision3 50D** 过曝 +2/3 档常冲，在线性区充分抬起暗部细节并柔化日光肩部；"
                "破圈推荐 **Kodak Aerocolor 100** 原速常冲，激活干净白平衡与明快原色；"
                "反差路线配 **Fujifilm Acros 100 II**，保留极细银盐阶调。"
            ),
            frame_notes=[],
        ),
        recommendations=[
            AiStockRecommendationItem(
                tier="primary",
                stock_id="kodak_vision3_50d",
                exposure_rating="over_2_3",
                process_mode="normal",
                note_en=(
                    "Rated two-thirds over, **Kodak Vision3 50D** eases harsh daylight skies "
                    "while keeping shaded arcades open with fine grain and warm skin tones. "
                    "Its smooth cinema shoulder preserves crisp limestone highlights effortlessly "
                    "across Summicron frames without flattening midday contrast, delivering balanced "
                    "midtones and delicate color separation throughout the entire travel roll."
                ),
                note_zh=(
                    "整卷日照通透、墙面高光与骑楼阴影反差较大，推荐以 **Kodak Vision3 50D** "
                    "过曝两档分之二常冲定调。先在线性阶段把暗部细节稳稳抬离乳剂趾部，再借由柔和舒展的"
                    "电影肩部滚落护住晴空与白墙高光，细腻如丝的银盐颗粒配合温润自然的肤色过渡，"
                    "恰好承接 Summicron 35mm 镜头的通透立体质感与丰富层次。"
                ),
            ),
            AiStockRecommendationItem(
                tier="character",
                stock_id="kodak_aerocolor_iv_2460",
                exposure_rating="box",
                process_mode="normal",
                note_en=(
                    "Mask-free **Kodak Aerocolor 2460** at box speed delivers crisp neutral whites, "
                    "clean aerial blues, and lively primary accents across sunlit streets. "
                    "Keeping native contrast lets signage, foliage, and warm brickwork stand out "
                    "with an unmistakably modern cinematic clarity, bringing fresh vibrancy and "
                    "decisive micro-contrast outside familiar everyday portrait stocks."
                ),
                note_zh=(
                    "如果想跳出常规人像负片去尝试更明快的色彩语言，无橙色色罩的 **Kodak Aerocolor 2460** "
                    "原速常冲自带清澈纯净的白平衡与锐利色彩分离。它能稳稳守住晴日蓝天与街道招牌轮廓，"
                    "让画面里的朱红暖砖与翠绿树影显得格外干净立体，为日常行旅街拍注入罕见的冷静、"
                    "通透且极具现代感的电影气息。"
                ),
            ),
            AiStockRecommendationItem(
                tier="alternate",
                stock_id="fuji_acros_100_ii",
                exposure_rating="box",
                process_mode="normal",
                note_en=(
                    "Stripping color away highlights the strong geometric light across this roll; "
                    "**Fujifilm Acros 100 II** at box speed yields velvety deep blacks, sculpted "
                    "midtones, and nearly grainless silver separation that turns busy noon streets "
                    "into calm, timeless monochrome prints, revealing crisp shadow cadence across "
                    "weathered stone, bridges, and sunlit asphalt alike."
                ),
                note_zh=(
                    "抽离色彩后，这卷画面里的桥洞斜影、斑马线与街头几何线条其实格外耐看。选用 "
                    "**Fujifilm Acros 100 II** 原速常冲并配 2 号 RC 相纸显影，能完整保留如丝绒般"
                    "深邃稳重的黑位与近乎无颗粒的细腻银盐阶调，将复杂的午后强光与阴影反差，"
                    "稳稳收拢为安静、克制且极富雕塑感的黑白纪实作品。"
                ),
            ),
        ],
    )


async def recommend_roll_stocks(
    settings: Settings,
    roll_title: str,
    frames: list[Frame],
    sheets: list[bytes],
    *,
    provider_override: str | None = None,
    model_override: str | None = None,
    thinking_level_override: str | None = None,
    scene_telemetry: dict[str, Any] | None = None,
    auto_exposure: bool = False,
) -> tuple[AiRollRecommendation, dict[str, Any]]:
    """Run vision + EXIF recommendation across configured provider failover chain."""
    if not frames or not sheets:
        raise AiAdvisorError("Roll contains no frames or contact sheets to analyze.")

    if (provider_override == "mock") or (
        provider_override is None and settings.ai_advisor_primary == "mock" and not model_override
    ):
        t0 = time.monotonic()
        rec = _mock_recommendation(len(sheets), len(frames))
        return rec, {"elapsed_seconds": round(time.monotonic() - t0, 3), "attempts": []}

    system_prompt, user_prompt = _build_system_and_user_prompts(
        roll_title,
        frames,
        len(sheets),
        calibration_path=settings.house_calibration_path,
        scene_telemetry=scene_telemetry,
        auto_exposure=auto_exposure,
    )
    thinking_level = thinking_level_override or settings.gemini_thinking_level

    routes: list[str] = []
    if provider_override == "gemini":
        if not settings.gemini_api_key:
            raise AiAdvisorError("GEMINI_API_KEY is not configured.")
        routes.append(model_override or settings.gemini_models[0])
    elif model_override:
        if not settings.gemini_api_key:
            raise AiAdvisorError("GEMINI_API_KEY is not configured.")
        routes.append(model_override)
    else:
        if settings.gemini_api_key:
            routes.extend(settings.gemini_models)

    if not routes:
        raise AiAdvisorError("GEMINI_API_KEY is not configured.")

    payload_kb = round(sum(len(s) for s in sheets) / 1024.0, 1)
    logger.info(
        "AI advisor request start: roll=%r frames=%d sheets=%d payload_kb=%.1f "
        "thinking_level=%s proxy=%s routes=%s",
        roll_title,
        len(frames),
        len(sheets),
        payload_kb,
        thinking_level,
        bool(settings.gemini_http_proxy),
        routes,
    )

    attempts: list[dict[str, Any]] = []
    t_start = time.monotonic()
    for model_idx, model in enumerate(routes):
        for try_idx in range(2):
            t_call = time.monotonic()
            try:
                raw_obj, meta = await _call_gemini(
                    settings, model, thinking_level, sheets, system_prompt, user_prompt
                )
                rec = _normalize_recommendations(
                    raw_obj,
                    provider_used="gemini",
                    model_used=model,
                    fallback_used=model_idx > 0,
                    sheet_count=len(sheets),
                    frame_count=len(frames),
                )
                elapsed_s = round(time.monotonic() - t_call, 3)
                attempts.append(
                    {
                        "provider": "gemini",
                        "model": model,
                        "try": try_idx + 1,
                        "ok": True,
                        "elapsed_s": elapsed_s,
                    }
                )
                logger.info(
                    "AI advisor succeeded: roll=%r model=%s fallback=%s try=%d "
                    "elapsed_s=%.2f total_s=%.2f usage=%s",
                    roll_title,
                    model,
                    model_idx > 0,
                    try_idx + 1,
                    elapsed_s,
                    round(time.monotonic() - t_start, 2),
                    meta.get("usage_metadata"),
                )
                return rec, {
                    "elapsed_seconds": round(time.monotonic() - t_start, 3),
                    "attempts": attempts,
                    "system_prompt": system_prompt,
                    "user_prompt": user_prompt,
                    **meta,
                }
            except Exception as exc:
                elapsed_s = round(time.monotonic() - t_call, 3)
                err_msg = _format_attempt_error(exc)
                will_retry = (
                    try_idx == 0
                    and _is_retryable_gemini_error(exc)
                    and elapsed_s < _TRANSIENT_RETRY_MAX_ELAPSED_SECONDS
                )
                attempts.append(
                    {
                        "provider": "gemini",
                        "model": model,
                        "try": try_idx + 1,
                        "ok": False,
                        "error": err_msg,
                        "elapsed_s": elapsed_s,
                    }
                )
                logger.warning(
                    "AI advisor attempt failed: roll=%r model=%s try=%d elapsed_s=%.2f "
                    "will_retry=%s error=%s",
                    roll_title,
                    model,
                    try_idx + 1,
                    elapsed_s,
                    will_retry,
                    err_msg,
                )
                if will_retry:
                    if _TRANSIENT_RETRY_BACKOFF_SECONDS > 0:
                        await asyncio.sleep(_TRANSIENT_RETRY_BACKOFF_SECONDS)
                    continue
                break

    summary = "; ".join(
        f"{a['provider']}/{a['model']}#{a.get('try', 1)}: {a.get('error')}" for a in attempts
    )
    raise AiAdvisorError(f"All AI advisor routes failed ({summary})")
