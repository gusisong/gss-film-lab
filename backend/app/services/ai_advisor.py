"""Stage 2E AI Darkroom Printer's Note service.

Builds full-roll 3x3 color contact sheets (up to 4 x 1800x1200 JPEGs for 36 frames)
from local embedded DNG previews (zero Modal GPU cost, never exposed to frontend),
aggregates EXIF shooting telemetry, and routes vision inference through Gemini AI Studio
with model-chain + DeepSeek OpenAI-compatible automatic failover.
"""

from __future__ import annotations

import base64
import io
import json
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
            "   - Leica M10 RAW alignment & glare-free paper calibration: negative prep.exposure_ev (+0.85 EV), "
            "E-6 slide prep.exposure_ev (+0.65 EV), Fuji C-41 & Vision3 Tungsten (500T/200T) prep offset (+0.15 EV), negative viewing glare disabled, scanner white_correction enabled.\n"
            "   - Print papers & E-6 scanning: Kodak/CineStill/Harman C-41 negatives print on Kodak Portra Endura (`kodak_portra_endura`); "
            "Fujifilm C-41 negatives (fuji_pro_400h, fuji_superia_xtra_400, fuji_c200) print on Fujifilm Crystal Archive Type II (`fujifilm_crystal_archive_typeii`); "
            "Kodak Vision3 ECN-2 stocks print on Kodak 2383 (`kodak_2383`); all 7 B&W stocks print on Ilford Multigrade RC Deluxe Grade 2 (`ilford_mgrc_deluxe_grade2`); E-6 slides use SCAN_FILM.\n"
            "   - Emulsion scatter is active on all 27 stocks; back-reflection red halation is enabled exclusively on un-remjet / weak-AHU stocks "
            "(cinestill_400d, cinestill_800t, harman_phoenix_200, kodak_aerocolor_iv_2460).\n"
            "   - Overexposure rating & print lift: over_2_3 / over_1 retain gentle Frontier/Noritsu-like print lift (+0.15 EV / +0.25 EV).\n"
            "   - 35mm silver-halide grain follows the lab's calibrated per-stock 35mm ladder; push_1 (~1.25x) and push_2 (~1.50x) scale grain and contrast.\n"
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
    pos_prep = float(pos_defaults.get("prep_exposure_ev", 0.65))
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
            paper_clauses.append(
                f"{', '.join(stocks_for_paper)} print on {label} (`{paper_id}`)"
            )
    for paper_id, stocks_for_paper in by_paper.items():
        if paper_id not in paper_display_names and stocks_for_paper:
            paper_clauses.append(f"{', '.join(stocks_for_paper)} print on `{paper_id}`")

    film_render_overrides = cal.get("stock_film_render_overrides") or {}
    halation_stocks: list[str] = []
    for sid, ov in film_render_overrides.items():
        if isinstance(ov, dict):
            hal = ov.get("halation") or {}
            if isinstance(hal, dict) and float(hal.get("halation_amount", 0.0) or 0.0) > 0:
                amt = float(hal["halation_amount"])
                halation_stocks.append(f"{sid} ({amt:g})")

    lift_map = cal.get("exposure_rating_print_lift_ev") or {}
    lift_2_3 = _format_signed_ev(float(lift_map.get("over_2_3", 0.15)))
    lift_1 = _format_signed_ev(float(lift_map.get("over_1", 0.25)))

    proc_presets = cal.get("process_mode_presets") or {}
    push1_rms = float((proc_presets.get("push_1") or {}).get("rms_scale", 1.25))
    push2_rms = float((proc_presets.get("push_2") or {}).get("rms_scale", 1.50))

    rms_map = cal.get("stock_rms_granularity") or {}
    c41_samples = [
        f"{sid}: {rms_map[sid][0]:g}"
        for sid in ("kodak_ektar_100", "kodak_portra_160", "fuji_pro_400h", "kodak_portra_400", "kodak_portra_800", "harman_phoenix_200")
        if isinstance(rms_map.get(sid), list) and rms_map[sid]
    ]

    return (
        f"3. House Lab Physical Print & Film Calibration Baseline (`{version}`):\n"
        f"   - {camera_baseline} RAW alignment & glare-free calibration: linear RAW input is pre-aligned via prep.exposure_ev "
        f"({_format_signed_ev(neg_prep)} for negatives, {_format_signed_ev(pos_prep)} for E-6 slides; per-stock prep offsets: {prep_offset_desc}) "
        "with negative print viewing glare disabled and scanner white_correction enabled, ensuring clean paper whites and open slide shadows.\n"
        f"   - Print papers & E-6 scanning: {'; '.join(paper_clauses)}; E-6 slides (fuji_provia_100f, kodak_ektachrome_e100, fuji_velvia_50) use direct SCAN_FILM for D50 lightbox fidelity.\n"
        f"   - Emulsion scatter & halation: emulsion scatter is active across all 27 stocks; back-reflection red halation is enabled exclusively on {', '.join(halation_stocks) or 'none'}.\n"
        f"   - Overexposure rating & print lift: over_2_3 / over_1 push negatives into their overexposure sweet spot while retaining gentle Frontier/Noritsu-like print lift ({lift_2_3} / {lift_1}); per-frame brightness rescues still use exposure_ev.\n"
        f"   - 35mm silver-halide grain & CNR: 24MP prints apply calibrated 35mm RMS grain ({', '.join(c41_samples)}) with luminance-preserving chroma noise reduction "
        f"(C-41 base {neg_cnr:g}, E-6 {pos_cnr:g}, B&W 0); push_1 ({push1_rms:.2f}x) and push_2 ({push2_rms:.2f}x) scale grain and contrast.\n"
    )


def _build_system_and_user_prompts(
    roll_title: str,
    frames: list[Frame],
    sheet_count: int,
    *,
    calibration_path: Path | None = None,
    scene_telemetry: dict[str, Any] | None = None,
) -> tuple[str, str]:
    catalog_lines = [
        f"- {sid} | {STOCK_CATALOG[sid].display_name} | {_process_label(sid)}"
        for sid in STOCK_CATALOG
    ]
    system_prompt = (
        "You are a seasoned master analog darkroom printer & film archivist at a Leica-focused lab. "
        "Every frame in the contact sheets carries its own frame number and capture date/time stamp (e.g., 01A · 07-26 10:40). "
        "Reconstruct the multi-day shooting itinerary chronologically across days and times of day, inspect every frame's exposure, light, color, and subject, "
        "and recommend 3 film stocks + developing/printing parameters relying SOLELY on your own photographic & film-emulsion knowledge.\n\n"
        "=== FILM LAB PHYSICAL DARKROOM CONTROLS ===\n"
        "(IMPORTANT: Keep synchronized with modal_worker/pipeline.py whenever roll parameter ranges change.)\n"
        "1. Roll-Level Chemical & EI Controls (applied across the whole roll before printing):\n"
        "   - exposure_rating (EI overexposure compensation before film curve):\n"
        "     * \"box\": Rated at box ISO (faithful native contrast & shadow density).\n"
        "     * \"over_2_3\": +2/3 stop overexposure rating (pushes shadow info above curve toe for richer shadow detail, softer highlights, gentler contrast).\n"
        "     * \"over_1\": +1 stop overexposure rating (stronger highlight rolloff, luminous open shadows, lower contrast, creamier skin & mids).\n"
        "   - process_mode (Chemical development push):\n"
        "     * \"normal\": Standard development.\n"
        "     * \"push_1\": Push +1 stop (steeper gamma, punchier blacks, higher saturation/contrast, ~1.25x grain).\n"
        "     * \"push_2\": Push +2 stops (dramatic high contrast, bold gritty grain ~1.5x).\n"
        "   - Physical lock: E-6 Slide stocks (fuji_provia_100f, fuji_velvia_50, kodak_ektachrome_e100) MUST use exposure_rating=\"box\" and process_mode=\"normal\".\n"
        "2. Whole-Roll Exposure Evaluation Focus (DO NOT output per-frame EV/filter recipes):\n"
        "   - Evaluate the roll's overall metering discipline, ISO / shutter / aperture distribution, highlight headroom, and shadow SNR across the roll as a whole.\n"
        "   - Judge ambient lighting from the actual contact-sheet frames, Measured Luminance Telemetry, and ISO/shutter distribution rather than clock-hour labels alone (sunset time varies by latitude and season).\n"
        "   - Physical rating discipline: over_2_3 / over_1 overexposure ratings suit well-lit or moderate-ISO rolls with ample highlight/metering headroom; for genuine low-light / night rolls dominated by high ISO (>=1600) and dark frames (meanL < 45), carefully weigh box speed (box/normal to preserve deep night blacks and highlight control) or chemical push (push_1 / push_2 for contrast and gritty night separation) instead of defaulting to +2/3 or +1 overexposure.\n"
        + build_calibration_prompt_summary(calibration_path)
        + "\n=== OUTPUT JSON SCHEMA ===\n"
        "Return ONLY a single valid JSON object:\n"
        "{\n"
        '  "master_journal": {\n'
        '    "itinerary_and_light": "中文（约100-140字）：严格按每帧日期与时间轴还原整卷跨日行程与场景转场，分析各天不同时段的光线性质与光比变化。",\n'
        '    "exposure_assessment": "中文（约120-160字）：严格结合整卷 EXIF 曝光数值（ISO 分布、快门速度区间、光圈习惯）与画面明暗反差，客观评价整卷测光准度、高光保留与暗部信噪比余量，并论证整卷适合 BOX / +2/3 EI / +1 EI 及常冲或迫冲的原因。",\n'
        '    "visual_notes": "中文（约100-140字）：深入解析画面主体、色彩分布、徕卡镜头微反差与成片气质，提炼整卷摄影叙事主题与情绪基调。",\n'
        '    "selection_logic": "中文（约120-170字）：横向阐明三款推荐卷（首选/次选/备选）的选型与互补逻辑，以及对应 EI/PUSH 显影参数如何实际改变色彩/反差/暗部细节与颗粒（胶卷名用**双星号**包裹）。"\n'
        "  },\n"
        '  "recommendations": [\n'
        '    {"tier": "primary", "stock_id": "...", "exposure_rating": "box|over_2_3|over_1", "process_mode": "normal|push_1|push_2", "note_en": "2-3 rich darkroom sentences (45-65 words) detailing highlight rolloff, shadow mood, color/grain character, and why this EI/PUSH fits the roll; wrap stock name in **double asterisks**.", "note_zh": "3-4句充实的中文暗房点评（90-135字），具体说明该卷高光滚落、暗部层次、色域/肤色与颗粒氛围，以及对应 EI/PUSH 配方贴合本卷光线的依据；胶卷名用**双星号**包裹。"},\n'
        '    {"tier": "character", ...},\n'
        '    {"tier": "alternate", ...}\n'
        "  ]\n"
        "}\n"
        "Pick 3 DISTINCT stock_id values (primary = best overall fit, character = second distinct aesthetic direction, alternate = third contrasting aesthetic direction — judge purely from your own photographic knowledge and the roll's light/subject, with zero bias for or against any classic or niche stock)."
    )
    exif_summary = build_roll_exif_summary(
        roll_title, frames, scene_telemetry=scene_telemetry
    )
    user_prompt = (
        f"Attached are {sheet_count} sequential 3x3 color contact sheet(s) covering all {len(frames)} frames (each tile stamped with frame number + MM-DD HH:MM).\n\n"
        f"=== EXIF ITINERARY & TELEMETRY ===\n{exif_summary}\n\n"
        f"=== VALID 27-STOCK IDs (NAMES & PROCESS ONLY — NO PRESET TRAIT HINTS) ===\n"
        + "\n".join(catalog_lines)
    )
    return system_prompt, user_prompt


def _gemini_thinking_config(model: str, thinking_level: str) -> dict[str, Any] | None:
    lvl = (thinking_level or "low").strip().lower()
    m = model.strip().lower()
    if m.startswith("gemini-2.5") or m.startswith("gemini-2.0"):
        budget_map = {"off": 0, "minimal": 512, "low": 1024, "medium": 4096, "high": 8192}
        return {"thinkingBudget": budget_map.get(lvl, 1024)}
    if lvl == "off":
        return None
    if lvl not in {"minimal", "low", "medium", "high"}:
        lvl = "low"
    return {"thinkingLevel": lvl}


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
    client_kwargs: dict[str, Any] = {"timeout": settings.ai_advisor_timeout_seconds}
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
    text_chunks = [str(p.get("text", "")) for p in parts if isinstance(p, dict) and p.get("text")]
    if not text_chunks:
        raise ValueError("Gemini candidate had no text content.")
    raw_text = "\n".join(text_chunks)
    parsed = _extract_json_object(raw_text)
    usage = data.get("usageMetadata") or {}
    return parsed, {"usage_metadata": usage, "raw_response_text": raw_text}


async def _call_deepseek(
    settings: Settings,
    model: str,
    thinking_level: str,
    sheets: list[bytes],
    system_prompt: str,
    user_prompt: str,
) -> tuple[dict[str, Any], dict[str, Any]]:
    url = f"{settings.deepseek_api_base}/chat/completions"
    user_content: list[dict[str, Any]] = [
        {
            "type": "image_url",
            "image_url": {
                "url": "data:image/jpeg;base64," + base64.b64encode(sheet).decode("ascii")
            },
        }
        for sheet in sheets
    ]
    user_content.append({"type": "text", "text": user_prompt})

    body: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_content},
        ],
        "response_format": {"type": "json_object"},
        "temperature": 0.7,
        "stream": False,
    }
    lvl = (thinking_level or "low").strip().lower()
    if lvl != "off":
        body["thinking"] = {"type": "enabled"}
        body["reasoning_effort"] = "low" if lvl == "minimal" else lvl

    async with httpx.AsyncClient(timeout=settings.ai_advisor_timeout_seconds) as client:
        resp = await client.post(
            url,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {settings.deepseek_api_key}",
            },
            json=body,
        )
        resp.raise_for_status()
        data = resp.json()

    choices = data.get("choices") or []
    if not choices:
        raise ValueError(f"DeepSeek returned no choices: {data}")
    raw_content = str((choices[0].get("message") or {}).get("content", ""))
    parsed = _extract_json_object(raw_content)
    return parsed, {
        "usage_metadata": data.get("usage") or {},
        "raw_response_text": raw_content,
    }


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
                    "Clean daylight highlights and subtle warm skin tones across these frames call for "
                    "**Kodak Vision3 50D** rated two-thirds over. Its gentle film shoulder holds bright "
                    "sky and white plaster wall detail without clipping, while subtle fine-grain midtones "
                    "and low-contrast shadow lift suit Summicron 35mm micro-contrast effortlessly."
                ),
                note_zh=(
                    "整卷日照通透、墙面高光与暗部建筑阴影反差较大，最适合以 **Kodak Vision3 50D** 过曝两档分之二常冲定调。"
                    "先在线性阶段把阴影稳稳抬离趾部，再依靠 2383 电影印片温和舒展的亮部肩区滚落护住晴空细节，"
                    "细腻的 50D 银盐颗粒与干净肤色能完美承接 35mm 镜头的通透质感。"
                ),
            ),
            AiStockRecommendationItem(
                tier="character",
                stock_id="kodak_aerocolor_iv_2460",
                exposure_rating="box",
                process_mode="normal",
                note_en=(
                    "If you want to step outside familiar emulsions, **Kodak Aerocolor 2460** brings crisp "
                    "aerial clarity and neutral whites that make reds and foliage pop with architectural poise. "
                    "Keeping it at box speed preserves decisive street contrast, clean blue skies, and punchy signage."
                ),
                note_zh=(
                    "若想跳出常规人像负片的安全区，不妨试试 **Kodak Aerocolor 2460**——无橙色色罩的航空负片自带清澈纯净的白平衡与明快色彩分离，"
                    "原速常冲即可让街景里的朱红鸟居、交通标识与翠绿树影显得格外精神，为日常旅拍注入罕见的冷静现代电影气息。"
                ),
            ),
            AiStockRecommendationItem(
                tier="alternate",
                stock_id="fuji_acros_100_ii",
                exposure_rating="box",
                process_mode="normal",
                note_en=(
                    "Stripping color away reveals strong geometric light and shadow cadence across the sheet; "
                    "**Fujifilm Acros 100 II** delivers deep velvety blacks, sculptural silver separation, "
                    "and nearly grainless micro-tonality in shaded stone and sunlit asphalt alike."
                ),
                note_zh=(
                    "抽离色彩后，这组底片袋上的桥洞斜影、斑马线线条与明暗几何非常耐看；用 **Fujifilm Acros 100 II** 原速常冲、"
                    "配 Ilford 2 号 RC 纸显影，能完整保留如丝绒般深邃的黑位与极细银盐过渡，把复杂光比收拢为沉静克制的黑白小品。"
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
    )
    thinking_level = thinking_level_override or settings.gemini_thinking_level

    routes: list[tuple[str, str]] = []
    if provider_override == "deepseek":
        if not settings.deepseek_api_key:
            raise AiAdvisorError("DEEPSEEK_API_KEY is not configured.")
        routes.append(("deepseek", model_override or settings.deepseek_model))
    elif provider_override == "gemini":
        if not settings.gemini_api_key:
            raise AiAdvisorError("GEMINI_API_KEY is not configured.")
        routes.append(("gemini", model_override or settings.gemini_models[0]))
    elif model_override:
        if model_override.lower().startswith("deepseek"):
            routes.append(("deepseek", model_override))
        else:
            routes.append(("gemini", model_override))
    else:
        gemini_routes = [
            ("gemini", m) for m in settings.gemini_models if settings.gemini_api_key
        ]
        deepseek_routes = (
            [("deepseek", settings.deepseek_model)] if settings.deepseek_api_key else []
        )
        if settings.ai_advisor_primary == "deepseek":
            routes.extend(deepseek_routes)
            routes.extend(gemini_routes)
        else:
            routes.extend(gemini_routes)
            routes.extend(deepseek_routes)

    if not routes:
        raise AiAdvisorError(
            "No AI advisor API keys configured (set GEMINI_API_KEY or DEEPSEEK_API_KEY)."
        )

    attempts: list[dict[str, Any]] = []
    t_start = time.monotonic()
    for idx, (provider, model) in enumerate(routes):
        t_call = time.monotonic()
        try:
            if provider == "gemini":
                raw_obj, meta = await _call_gemini(
                    settings, model, thinking_level, sheets, system_prompt, user_prompt
                )
            else:
                raw_obj, meta = await _call_deepseek(
                    settings, model, thinking_level, sheets, system_prompt, user_prompt
                )

            rec = _normalize_recommendations(
                raw_obj,
                provider_used=provider,
                model_used=model,
                fallback_used=idx > 0,
                sheet_count=len(sheets),
                frame_count=len(frames),
            )
            attempts.append(
                {
                    "provider": provider,
                    "model": model,
                    "ok": True,
                    "elapsed_s": round(time.monotonic() - t_call, 3),
                }
            )
            return rec, {
                "elapsed_seconds": round(time.monotonic() - t_start, 3),
                "attempts": attempts,
                "system_prompt": system_prompt,
                "user_prompt": user_prompt,
                **meta,
            }
        except Exception as exc:
            attempts.append(
                {
                    "provider": provider,
                    "model": model,
                    "ok": False,
                    "error": f"{type(exc).__name__}: {exc}",
                    "elapsed_s": round(time.monotonic() - t_call, 3),
                }
            )
            continue

    summary = "; ".join(f"{a['provider']}/{a['model']}: {a.get('error')}" for a in attempts)
    raise AiAdvisorError(f"All AI advisor routes failed ({summary})")
