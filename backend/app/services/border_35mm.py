"""SSOT parametric 35mm film perforation & rebate compositor (ADR-047 v2).

Dual-layer architecture (`shared/film_rebate_specs.json` schema v2.0.0):
- Family `templates` encode real-photo & official-spec rules (perforations,
  typography weights/sizes, connected comb ISO 1007 DX barcodes, arrow geometry,
  top-text cycling/alternation, and 64-perf cinema Keykode timeline).
- Per-stock `stocks` entries reference a template with `calibration_tier`,
  `calibration_anchor`, and stock-specific `overrides`.

Pure Pillow (zero NumPy dependency), rendering directly at native 24MP resolution.
"""

from __future__ import annotations

import json
import math
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFilter, ImageFont

_MATCH_CHECK_SYMBOLS = ("▽", "#", "*", "$", "[", "↑")

_FONT_FILE_MAP: dict[tuple[str, int], str] = {
    ("kodak_still", 400): "LiberationSans-Regular.ttf",
    ("kodak_still", 500): "LiberationSans-Regular.ttf",
    ("kodak_still", 600): "LiberationSans-Bold.ttf",
    ("kodak_still", 700): "LiberationSans-Bold.ttf",
    ("ilford_grotesque", 400): "LiberationSans-Regular.ttf",
    ("ilford_grotesque", 500): "LiberationSans-Regular.ttf",
    ("ilford_grotesque", 600): "LiberationSans-Bold.ttf",
    ("ilford_grotesque", 700): "LiberationSans-Bold.ttf",
    ("cinestill_clean", 400): "LiberationSans-Regular.ttf",
    ("cinestill_clean", 500): "LiberationSans-Regular.ttf",
    ("cinestill_clean", 600): "LiberationSans-Bold.ttf",
    ("cinestill_clean", 700): "LiberationSans-Bold.ttf",
    ("cine_keykode", 400): "ChakraPetch-Medium.ttf",
    ("cine_keykode", 500): "ChakraPetch-Medium.ttf",
    ("cine_keykode", 600): "ChakraPetch-SemiBold.ttf",
    ("cine_keykode", 700): "ChakraPetch-SemiBold.ttf",
}


def _resolve_shared_dir() -> Path:
    resolved = Path(__file__).resolve()
    candidates = [
        Path("/app/shared"),
        *(parent / "shared" for parent in resolved.parents),
    ]
    for candidate in candidates:
        if (candidate / "film_rebate_specs.json").is_file():
            return candidate
    raise FileNotFoundError(
        f"shared/film_rebate_specs.json not found in {[str(p) for p in candidates]}"
    )


def get_rebate_specs_path() -> Path:
    """Return path to shared/film_rebate_specs.json."""
    return _resolve_shared_dir() / "film_rebate_specs.json"


def get_rebate_specs_mtime() -> float:
    """Return latest mtime of film_rebate_specs.json for automatic cache invalidation."""
    try:
        return get_rebate_specs_path().stat().st_mtime
    except OSError:
        return 0.0


@lru_cache(maxsize=4)
def _load_rebate_specs_cached(mtime: float) -> dict[str, Any]:
    spec_path = get_rebate_specs_path()
    return json.loads(spec_path.read_text(encoding="utf-8"))


def load_rebate_specs() -> dict[str, Any]:
    """Load shared/film_rebate_specs.json (auto-reloads when file mtime changes)."""
    return _load_rebate_specs_cached(get_rebate_specs_mtime())


def get_stock_rebate_spec(stock_id: str | None) -> dict[str, Any]:
    """Resolve dual-layer SSOT rebate spec (template + overrides) for a stock ID."""
    specs = load_rebate_specs()
    templates: dict[str, dict[str, Any]] = specs["templates"]
    stocks: dict[str, dict[str, Any]] = specs["stocks"]
    clean = (stock_id or "").strip()
    entry = stocks.get(clean) or stocks["unexposed_black"]
    template_id = str(entry["template"])
    template = templates[template_id]
    overrides = entry.get("overrides") or {}
    resolved = {
        **template,
        **overrides,
        "template": template_id,
        "family": template_id,
        "calibration_tier": str(entry.get("calibration_tier", "tier3_family_inferred")),
        "calibration_anchor": str(entry.get("calibration_anchor", "")),
    }
    return resolved


def _select_font_file(font_style: str, weight: int) -> str:
    return _FONT_FILE_MAP.get((font_style, weight)) or (
        "ChakraPetch-Medium.ttf"
        if font_style == "cine_keykode" and weight < 600
        else "ChakraPetch-SemiBold.ttf"
        if font_style == "cine_keykode"
        else "LiberationSans-Regular.ttf"
        if weight < 600
        else "LiberationSans-Bold.ttf"
    )


@lru_cache(maxsize=48)
def _load_font(filename: str, size_px: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    font_path = _resolve_shared_dir() / "fonts" / "rebate" / filename
    try:
        return ImageFont.truetype(str(font_path), size=max(6, size_px))
    except OSError:
        return ImageFont.load_default()


def parse_authentic_frame_number(
    frame_number: str | None, fallback_index: int = 1
) -> tuple[str, str, int]:
    """Parse frame_number (e.g. '01A', '12', '7') into authentic unpadded (plain, half, numeric)."""
    raw = (frame_number or "").strip().upper()
    m = re.match(r"^0*(\d+)([A-Z]?)$", raw)
    if m:
        num = max(1, int(m.group(1)))
        suffix = m.group(2) or "A"
        return str(num), f"{num}{suffix}", num
    safe = max(1, fallback_index)
    return str(safe), f"{safe}A", safe


def resolve_top_text(
    spec: dict[str, Any],
    frame_num: int,
    *,
    stock_id: str | None = None,
    roll_seed: str | None = None,
) -> str:
    """Resolve authentic per-frame top edge text with periodic emulsion code or odd/even swap.

    For Fuji periodic batch codes ending in `-NNN` (e.g. `RDPIII-003`), providing `roll_seed`
    deterministically derives a per-roll 3-digit batch number (`001`..`099`). Without `roll_seed`,
    the SSOT anchor default is returned unchanged.
    """
    base_text = str(spec.get("top_text") or "")
    alt_text = str(spec.get("top_alt_text") or "")
    if not alt_text:
        return base_text

    period = int(spec.get("top_cycle_period") or 0)
    phase = int(spec.get("top_cycle_phase") or 0)
    use_alt = (period > 0 and (frame_num % period) == phase) or (
        bool(spec.get("top_alternating", False)) and (frame_num % 2 == 0)
    )
    if not use_alt:
        return base_text

    clean_seed = (roll_seed or "").strip()
    if clean_seed and re.search(r"-\d{3}$", alt_text):
        seed_key = f"FUJI_ROLL:{(stock_id or '').strip() or str(spec.get('template') or '')}:{clean_seed}"
        rng = _mulberry32(_fnv1a_32(seed_key))
        batch = 1 + int(rng() * 99)
        return re.sub(r"-\d{3}$", f"-{batch:03d}", alt_text)
    return alt_text


def parse_year_from_timestamp(raw: str | None) -> int | None:
    """Extract first valid 4-digit year (19xx/20xx) from EXIF/ISO timestamp string."""
    if not raw:
        return None
    m = re.search(r"\b((?:19|20)\d{2})\b", str(raw))
    return int(m.group(1)) if m else None


def resolve_cinema_roll_identity(
    spec: dict[str, Any],
    stock_id: str | None = None,
    *,
    roll_seed: str | None = None,
    captured_at: str | None = None,
) -> tuple[str, str, int]:
    """Deterministically derive per-roll cinema Keykode prefix, EASTMAN serial line & base foot.

    - Same `(stock_id, roll_seed)` yields identical identity across all 36 frames of a roll.
    - Different `roll_seed` values yield distinct batch/roll/emulsion/part/strip/printer IDs.
    - Manufacturing year follows the real shooting year from `captured_at` (clamped >= min_year).
    - Without `roll_seed`, falls back to the SSOT anchor defaults (still honoring `captured_at`).
    """
    default_prefix = str(spec.get("keykode_prefix") or "EJ  05  9548")
    default_emulsion = str(spec.get("keykode_emulsion") or "EASTMAN  5219 456  01801 28 177 2022")
    default_base_foot = int(spec.get("keykode_base_foot") or 4749)

    pref_tokens = default_prefix.split()
    film_code = pref_tokens[0] if pref_tokens else "EJ"
    em_tokens = default_emulsion.split()
    product_code = em_tokens[1] if len(em_tokens) >= 2 else "5219"
    default_year = int(em_tokens[-1]) if em_tokens and em_tokens[-1].isdigit() else 2024
    min_year = int(spec.get("keykode_min_year") or (1990 if product_code == "5222" else 2008))

    parsed_year = parse_year_from_timestamp(captured_at)
    year = max(min_year, min(2099, parsed_year)) if parsed_year is not None else default_year

    clean_seed = (roll_seed or "").strip()
    if not clean_seed:
        if parsed_year is not None and em_tokens and em_tokens[-1].isdigit():
            emulsion_out = re.sub(r"\d{4}$", f"{year:04d}", default_emulsion)
            return default_prefix, emulsion_out, default_base_foot
        return default_prefix, default_emulsion, default_base_foot

    seed_key = f"CINE_ROLL:{(stock_id or '').strip() or product_code}:{clean_seed}"
    rng = _mulberry32(_fnv1a_32(seed_key))
    batch_2 = 1 + int(rng() * 9)
    roll_4 = 1000 + int(rng() * 9000)
    base_foot = 1200 + int(rng() * 8200)
    emulsion_3 = 101 + int(rng() * 599)
    roll_part_5 = 1001 + int(rng() * 8999)
    strip_2 = 1 + int(rng() * 38)
    printer_3 = 101 + int(rng() * 199)

    prefix = f"{film_code}  {batch_2:02d}  {roll_4:04d}"
    emulsion = (
        f"EASTMAN  {product_code} {emulsion_3:03d}  "
        f"{roll_part_5:05d} {strip_2:02d} {printer_3:03d} {year:04d}"
    )
    return prefix, emulsion, base_foot


def format_keykode(
    spec: dict[str, Any],
    frame_num: int,
    *,
    stock_id: str | None = None,
    roll_seed: str | None = None,
    captured_at: str | None = None,
) -> tuple[str, str]:
    """Return (footage_line, emulsion_line) aligned to Kodak 64-perf (8-frame = 1 ft) rhythm."""
    prefix, emulsion, base_foot = resolve_cinema_roll_identity(
        spec, stock_id=stock_id, roll_seed=roll_seed, captured_at=captured_at
    )
    idx = max(0, frame_num - 1)
    foot_num = base_foot + (idx // 8)
    perf_offset = (idx % 8) * 8
    return f"{prefix}  {foot_num}+{perf_offset:02d}", emulsion


def _fnv1a_32(seed: str) -> int:
    h = 0x811C9DC5
    for byte in seed.encode("utf-8"):
        h ^= byte
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def _mulberry32(seed: int):
    state = seed & 0xFFFFFFFF

    def _next() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & 0xFFFFFFFF
        t = state
        t = ((t ^ (t >> 15)) * (t | 1)) & 0xFFFFFFFF
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & 0xFFFFFFFF)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return _next


def generate_dx_bits(dx_code: str, frame_num: int, half: int, count: int) -> list[int]:
    """Deterministic 1/0 ISO 1007 DX track bits encoded from real 6-digit DX code + frame + half."""
    seed = _fnv1a_32(f"DX:{dx_code}:{frame_num}:{half}")
    bits: list[int] = [1, 0, 1]
    digits = [int(ch) for ch in dx_code if ch.isdigit()] or [0, 1, 7, 5, 3, 4]
    payload_val = 0
    for d in digits:
        payload_val = (payload_val * 10 + d) & 0xFFFFFFFF
    payload_val ^= ((frame_num * 37 + half * 13) & 0xFF) << 12
    rng = _mulberry32(seed ^ payload_val)
    while len(bits) < count - 3:
        bit_idx = len(bits) - 3
        if bit_idx < 20:
            bits.append((payload_val >> (bit_idx % 20)) & 1)
        else:
            bits.append(1 if rng() > 0.44 else 0)
    bits.extend([1, 0, 1])
    return bits[:count]


def generate_keykode_bars(
    emulsion: str, footage_str: str, x_start_mm: float, width_mm: float = 50.5
) -> list[tuple[float, float]]:
    """Generate deterministic high-density vertical USS-128 optical Keykode barcode bars in mm."""
    rng = _mulberry32(_fnv1a_32(f"KK:{emulsion}:{footage_str}"))
    bars: list[tuple[float, float]] = []
    x = x_start_mm
    x_end = x_start_mm + width_mm
    # Start guard pattern
    pattern = [(0.24, 0.16), (0.14, 0.22), (0.32, 0.16), (0.14, 0.18)]
    i = 0
    while x < x_end - 0.35:
        if i < len(pattern):
            bw, gap = pattern[i]
        elif x > x_end - 1.4:
            # Stop guard pattern
            bw, gap = (0.28, 0.16) if i % 2 == 0 else (0.18, 0.16)
        else:
            bw = 0.14 + rng() * 0.26
            gap = 0.14 + rng() * 0.22
        if x + bw > x_end:
            break
        bars.append((round(x, 4), round(bw, 4)))
        x += bw + gap
        i += 1
    return bars


def build_cinema_slot_layout(
    spec: dict[str, Any],
    frame_num: int,
    *,
    stock_id: str | None = None,
    roll_seed: str | None = None,
    captured_at: str | None = None,
) -> dict[str, Any]:
    """Slice Kodak 64-perf (8 still frames = 304.0mm = 1 ft) Keykode timeline for a frame."""
    prefix, emulsion, base_foot = resolve_cinema_roll_identity(
        spec, stock_id=stock_id, roll_seed=roll_seed, captured_at=captured_at
    )
    idx = max(0, frame_num - 1)
    slot_idx = idx % 8
    foot_num = base_foot + (idx // 8)
    compact_prefix = re.sub(r"\s+", " ", prefix).strip()

    win_start = slot_idx * 38.0
    win_end = win_start + 38.0

    texts: list[dict[str, Any]] = []
    dots: list[dict[str, Any]] = []
    bars: list[dict[str, Any]] = []
    hyphens: list[float] = []
    symbols: list[dict[str, Any]] = []

    def _clip_bars(global_bars: list[tuple[float, float]]) -> None:
        for bx, bw in global_bars:
            if bx + bw <= win_start or bx >= win_end:
                continue
            clipped_x = max(bx, win_start)
            clipped_end = min(bx + bw, win_end)
            if clipped_end - clipped_x >= 0.05:
                bars.append(
                    {
                        "x": round(clipped_x - win_start, 4),
                        "w": round(clipped_end - clipped_x, 4),
                    }
                )

    # Full-foot Keykode + zero-frame dot + USS-128 spanning slots 0..1 (global 17.6..69.6mm)
    if slot_idx in (0, 1):
        full_bars = generate_keykode_bars(emulsion, f"{prefix} {foot_num}", 17.6, 52.0)
        _clip_bars(full_bars)
    # Mid-foot (+32 perfs) Keykode + dot + USS-128 spanning slots 4..5 (global 165.8..217.8mm)
    if slot_idx in (4, 5):
        mid_bars = generate_keykode_bars(emulsion, f"{prefix} {foot_num}+32", 165.8, 52.0)
        _clip_bars(mid_bars)

    def _sym_at(salt: int) -> str:
        return _MATCH_CHECK_SYMBOLS[(foot_num * 3 + salt) % len(_MATCH_CHECK_SYMBOLS)]

    if slot_idx == 0:
        texts.append(
            {
                "text": f"{prefix}  {foot_num}",
                "x": 1.2,
                "size_mm": float(spec.get("num_size_mm") or 1.36),
                "weight": int(spec.get("num_weight") or 600),
                "tracking_mm": 0.08,
                "render_mode": "font",
            }
        )
        dots.append({"cx": 16.0, "r": 0.24})
    elif slot_idx == 1:
        hyphens.append(36.0)
    elif slot_idx == 2:
        hyphens.extend([17.0, 36.0])
        symbols.append({"symbol": _sym_at(1), "x": 27.5})
    elif slot_idx == 3:
        texts.append(
            {
                "text": emulsion,
                "x": 2.5,
                "size_mm": float(spec.get("half_size_mm") or 0.76),
                "weight": 500,
                "tracking_mm": 0.0,
                "render_mode": "pixel_5x7",
            }
        )
    elif slot_idx == 4:
        texts.append(
            {
                "text": f"{compact_prefix} {foot_num}+32",
                "x": 1.2,
                "size_mm": float(spec.get("half_size_mm") or 0.76),
                "weight": 500,
                "tracking_mm": 0.0,
                "render_mode": "pixel_5x7",
            }
        )
        dots.append({"cx": 12.2, "r": 0.19})
    elif slot_idx == 5:
        hyphens.append(36.0)
    elif slot_idx == 6:
        hyphens.extend([17.0, 36.0])
        symbols.append({"symbol": _sym_at(2), "x": 26.0})
    elif slot_idx == 7:
        hyphens.extend([17.0, 36.0])
        symbols.append({"symbol": _sym_at(3), "x": 27.5})

    return {
        "slot_idx": slot_idx,
        "foot_num": foot_num,
        "prefix": prefix,
        "emulsion": emulsion,
        "texts": texts,
        "dots": dots,
        "bars": bars,
        "hyphens": hyphens,
        "symbols": symbols,
    }


def _is_inside_hole(x_mm: float, y_mm: float, geom: dict[str, Any]) -> bool:
    pitch = float(geom["perf_pitch_mm"])
    for idx in range(int(geom["perfs_per_slot"])):
        cx = (idx + 0.5) * pitch
        if abs(x_mm - cx) <= 1.25 and (1.75 <= y_mm <= 5.15 or 29.85 <= y_mm <= 33.25):
            return True
    return False


def generate_micro_dust(
    seed_str: str, intensity: float, geom: dict[str, Any]
) -> tuple[list[tuple[float, float, float, float]], list[tuple[float, float, float, float, float]]]:
    """Generate restrained per-frame deterministic specks & wisps strictly inside rebate margins."""
    if intensity <= 0.0:
        return [], []
    rng = _mulberry32(_fnv1a_32(f"DUST:{seed_str}"))
    speck_count = max(2, round(intensity * 36))
    specks: list[tuple[float, float, float, float]] = []
    attempts = 0
    while len(specks) < speck_count and attempts < speck_count * 6:
        attempts += 1
        x = rng() * 38.0
        y = (0.15 + rng() * 5.05) if rng() < 0.5 else (29.80 + rng() * 5.05)
        if _is_inside_hole(x, y, geom):
            continue
        r = 0.014 + (rng() ** 2.8) * 0.036
        alpha = (0.08 + rng() * 0.18) * min(1.0, intensity * 3.0)
        specks.append((round(x, 4), round(y, 4), round(r, 4), round(alpha, 4)))

    wisp_count = 1 if (intensity >= 0.12 and rng() < 0.45) else 0
    wisps: list[tuple[float, float, float, float, float]] = []
    for _ in range(wisp_count):
        x0 = 0.4 + rng() * 35.5
        y0 = (0.35 + rng() * 4.5) if rng() < 0.5 else (30.15 + rng() * 4.5)
        if _is_inside_hole(x0, y0, geom):
            continue
        length = 0.25 + rng() * 0.65
        angle = (rng() - 0.5) * 0.9
        x1 = min(37.7, max(0.3, x0 + math.cos(angle) * length))
        y1 = y0 + math.sin(angle) * length * 0.35
        if _is_inside_hole(x1, y1, geom):
            continue
        alpha = (0.07 + rng() * 0.11) * min(1.0, intensity * 3.0)
        wisps.append((round(x0, 4), round(y0, 4), round(x1, 4), round(y1, 4), round(alpha, 4)))
    return specks, wisps


def _bh_polygon_points(
    x: float, y: float, w: float, h: float, sagitta: float = 0.352, arc_steps: int = 22
) -> list[tuple[float, float]]:
    """Build exact SMPTE 93 BH perforation polygon for a horizontal 35mm strip."""
    cx = x + w / 2.0
    half_w = w / 2.0
    radius = (sagitta * sagitta + half_w * half_w) / (2.0 * sagitta)
    top_corner_y = y + sagitta
    bot_corner_y = y + h - sagitta
    top_center_y = y + radius
    bot_center_y = y + h - radius

    pts: list[tuple[float, float]] = []
    theta_max = math.asin(min(1.0, half_w / radius))
    for i in range(arc_steps + 1):
        t = -theta_max + (2.0 * theta_max * i) / arc_steps
        pts.append((cx + radius * math.sin(t), top_center_y - radius * math.cos(t)))
    pts.append((x + w, bot_corner_y))
    for i in range(arc_steps + 1):
        t = theta_max - (2.0 * theta_max * i) / arc_steps
        pts.append((cx + radius * math.sin(t), bot_center_y + radius * math.cos(t)))
    pts.append((x, top_corner_y))
    return pts


def _build_perforation_stamp(
    perf_type: str,
    hole_rgb: tuple[int, int, int],
    base_rgb: tuple[int, int, int],
    ppm: float,
    geom: dict[str, Any],
    is_unexposed: bool,
) -> tuple[Image.Image, int, int]:
    """Render a 2x-supersampled D50 backlit perforation stamp with authentic outward light scatter."""
    spec = geom["bh"] if perf_type == "bh" else geom["ks"]
    w_mm = float(spec["width_mm"])
    h_mm = float(spec["height_mm"])
    pad_mm = 0.68
    ss = 2
    sw = max(8, round((w_mm + pad_mm * 2) * ppm * ss))
    sh = max(8, round((h_mm + pad_mm * 2) * ppm * ss))
    ox = pad_mm * ppm * ss
    oy = pad_mm * ppm * ss
    pw = w_mm * ppm * ss
    ph = h_mm * ppm * ss

    def _draw_shape(draw: ImageDraw.ImageDraw, inset: float, fill: Any) -> None:
        ix = ox + inset
        iy = oy + inset
        iw = max(2.0, pw - inset * 2)
        ih = max(2.0, ph - inset * 2)
        if perf_type == "bh":
            sag = float(spec["arc_sagitta_mm"]) * ppm * ss
            sag = max(1.0, min(sag, ih * 0.22))
            pts = _bh_polygon_points(ix, iy, iw, ih, sagitta=sag, arc_steps=22)
            draw.polygon(pts, fill=fill)
        else:
            rad = max(1.0, float(spec["radius_mm"]) * ppm * ss - inset * 0.5)
            draw.rounded_rectangle([ix, iy, ix + iw, iy + ih], radius=rad, fill=fill)

    stamp = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))

    if is_unexposed:
        # Unexposed dark slot: subtle matte bevel shadow, no backlit scatter
        bevel_mask = Image.new("L", (sw, sh), 0)
        _draw_shape(ImageDraw.Draw(bevel_mask), inset=-0.04 * ppm * ss, fill=80)
        bevel_mask = bevel_mask.filter(ImageFilter.GaussianBlur(radius=max(1.0, 0.10 * ppm * ss)))
        bevel_layer = Image.new("RGBA", (sw, sh), (4, 3, 2, 0))
        bevel_layer.putalpha(bevel_mask)
        stamp = Image.alpha_composite(stamp, bevel_layer)
    else:
        # 1. Wide soft D50 outward light-scatter halo blooming onto dark celluloid edge
        wide_mask = Image.new("L", (sw, sh), 0)
        _draw_shape(ImageDraw.Draw(wide_mask), inset=-0.04 * ppm * ss, fill=72)
        wide_mask = wide_mask.filter(ImageFilter.GaussianBlur(radius=max(1.5, 0.25 * ppm * ss)))
        wide_layer = Image.new(
            "RGBA", (sw, sh), (hole_rgb[0], hole_rgb[1], max(0, hole_rgb[2] - 8), 0)
        )
        wide_layer.putalpha(wide_mask)
        stamp = Image.alpha_composite(stamp, wide_layer)

        # 2. Tight bright lip light-leak scatter right at the punched celluloid rim
        tight_mask = Image.new("L", (sw, sh), 0)
        _draw_shape(ImageDraw.Draw(tight_mask), inset=-0.02 * ppm * ss, fill=128)
        tight_mask = tight_mask.filter(ImageFilter.GaussianBlur(radius=max(1.0, 0.09 * ppm * ss)))
        tight_layer = Image.new(
            "RGBA",
            (sw, sh),
            (min(255, hole_rgb[0] + 8), min(255, hole_rgb[1] + 8), min(255, hole_rgb[2] + 6), 0),
        )
        tight_layer.putalpha(tight_mask)
        stamp = Image.alpha_composite(stamp, tight_layer)

    # 3. Inner hole cutout mask with micro-softened optical edge
    inner_mask = Image.new("L", (sw, sh), 0)
    _draw_shape(ImageDraw.Draw(inner_mask), inset=0.0, fill=255)
    edge_soft = inner_mask.filter(ImageFilter.GaussianBlur(radius=max(0.4, 0.016 * ppm * ss)))

    # 4. Gentle translucent inner rim blend (0.90/0.10)
    rim_rgb = (
        max(0, min(255, int(hole_rgb[0] * 0.90 + base_rgb[0] * 0.10))),
        max(0, min(255, int(hole_rgb[1] * 0.90 + base_rgb[1] * 0.10))),
        max(0, min(255, int(hole_rgb[2] * 0.90 + base_rgb[2] * 0.10))),
    )
    core_mask = Image.new("L", (sw, sh), 0)
    inset_px = max(1.0, 0.06 * ppm * ss)
    _draw_shape(ImageDraw.Draw(core_mask), inset=inset_px, fill=255)
    core_mask = core_mask.filter(ImageFilter.GaussianBlur(radius=max(1.0, 0.05 * ppm * ss)))

    hole_fill = Image.new("RGBA", (sw, sh), (*rim_rgb, 255))
    bright_layer = Image.new("RGBA", (sw, sh), (*hole_rgb, 255))
    hole_fill = Image.composite(bright_layer, hole_fill, core_mask)
    hole_fill.putalpha(edge_soft)
    stamp = Image.alpha_composite(stamp, hole_fill)

    out_w = max(4, round(sw / ss))
    out_h = max(4, round(sh / ss))
    stamp = stamp.resize((out_w, out_h), Image.Resampling.LANCZOS)
    return stamp, round(pad_mm * ppm), round(pad_mm * ppm)


def _create_base_canvas(
    width: int, height: int, base_rgb: tuple[int, int, int]
) -> Image.Image:
    """Create dark celluloid film base canvas with subtle tiled emulsion substrate grain."""
    tile = 256
    noise = Image.effect_noise((tile, tile), 20.0)
    r_tile = noise.point(lambda p: max(0, min(255, int(base_rgb[0] + (p - 128) * 0.07))))
    g_tile = noise.point(lambda p: max(0, min(255, int(base_rgb[1] + (p - 128) * 0.07))))
    b_tile = noise.point(lambda p: max(0, min(255, int(base_rgb[2] + (p - 128) * 0.065))))
    grain_tile = Image.merge("RGB", (r_tile, g_tile, b_tile))

    canvas = Image.new("RGB", (width, height), base_rgb)
    for ty in range(0, height, tile):
        for tx in range(0, width, tile):
            canvas.paste(grain_tile, (tx, ty))
    return canvas


def _draw_kodak_under_arrow(
    draw: ImageDraw.ImageDraw,
    x_start_mm: float,
    y_mm: float,
    ppm: float,
    color: tuple[int, int, int, int],
) -> None:
    """Draw modern Kodak's thin horizontal pointing arrow directly underneath half-frame number."""
    x0 = x_start_mm * ppm
    x1 = (x_start_mm + 2.90) * ppm
    y = y_mm * ppm
    barb_x = (x_start_mm + 2.52) * ppm
    barb_h = 0.22 * ppm
    sw = max(1, round(0.085 * ppm))
    draw.line([(x0, y), (x1, y)], fill=color, width=sw)
    draw.line([(barb_x, y - barb_h), (x1, y), (barb_x, y + barb_h)], fill=color, width=sw)


def _measure_scaled_text_width_px(
    band: Image.Image,
    text: str,
    font_file: str,
    size_px: int,
    scale_x: float,
    tracking_px: float = 0.0,
) -> float:
    """Measure tracked, horizontally scaled text width in pixels for exact centering."""
    if not text:
        return 0.0
    font = _load_font(font_file, size_px)
    tmp_draw = ImageDraw.Draw(band)
    char_widths: list[float] = []
    for ch in text:
        bb = tmp_draw.textbbox((0, 0), ch, font=font)
        adv = tmp_draw.textlength(ch, font=font)
        char_widths.append(adv if adv > 0 else float(bb[2] - bb[0]))
    total_w = sum(char_widths) + tracking_px * max(0, len(text) - 1)
    return total_w * scale_x


def _draw_scaled_text(
    band: Image.Image,
    text: str,
    x_px: float,
    y_center_px: float,
    font_file: str,
    size_px: int,
    scale_x: float,
    color: tuple[int, int, int, int],
    tracking_px: float = 0.0,
) -> float:
    """Draw tracked, optionally horizontally scaled text centered vertically on y_center_px."""
    if not text:
        return 0.0
    font = _load_font(font_file, size_px)
    tmp_draw = ImageDraw.Draw(band)
    char_widths: list[float] = []
    for ch in text:
        bb = tmp_draw.textbbox((0, 0), ch, font=font)
        adv = tmp_draw.textlength(ch, font=font)
        char_widths.append(adv if adv > 0 else float(bb[2] - bb[0]))
    total_w = sum(char_widths) + tracking_px * max(0, len(text) - 1)
    pad = max(6, round(size_px * 0.45))
    tw = max(4, round(total_w + pad * 2))
    th = max(4, round(size_px * 2.2))
    tmp = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    td = ImageDraw.Draw(tmp)
    cx = float(pad)
    for ch, cw in zip(text, char_widths, strict=False):
        td.text((cx, th / 2.0), ch, font=font, fill=color, anchor="lm")
        cx += cw + tracking_px

    if abs(scale_x - 1.0) > 0.01:
        new_w = max(2, round(tw * scale_x))
        tmp = tmp.resize((new_w, th), Image.Resampling.LANCZOS)
        pad_scaled = round(pad * scale_x)
        drawn_w = total_w * scale_x
    else:
        pad_scaled = pad
        drawn_w = total_w

    px = round(x_px - pad_scaled)
    py = round(y_center_px - th / 2.0)
    band.alpha_composite(tmp, dest=(px, py))
    return drawn_w


def _draw_dx_barcode(
    draw: ImageDraw.ImageDraw,
    x_start_mm: float,
    width_mm: float,
    band_h_mm: float,
    ppm: float,
    color: tuple[int, int, int, int],
    barcode_type: str,
    dx_code: str,
    frame_num: int,
    half: int,
    count: int,
) -> None:
    """Draw authentic ISO 1007 connected comb / castellated DX barcode flush near bottom edge."""
    y_top_mm = min(0.36, band_h_mm * 0.175)
    y_bot_mm = band_h_mm - 0.17
    total_h_mm = max(0.8, y_bot_mm - y_top_mm)
    spine_h_mm = total_h_mm * 0.24
    half_tooth_h_mm = total_h_mm * 0.56

    step_mm = width_mm / count
    tooth_w_mm = step_mm * (0.58 if barcode_type == "fuji_dx" else 0.62)

    bits = generate_dx_bits(dx_code, frame_num, half, count)
    x_start_px = x_start_mm * ppm
    x_end_px = (x_start_mm + width_mm - step_mm + tooth_w_mm) * ppm
    y_top_px = y_top_mm * ppm
    y_spine_px = (y_top_mm + spine_h_mm) * ppm
    y_half_px = (y_top_mm + half_tooth_h_mm) * ppm
    y_bot_px = y_bot_mm * ppm

    # Continuous solid top clock spine joining all downward teeth
    draw.rectangle([x_start_px, y_top_px, x_end_px, y_spine_px], fill=color)
    for i, bit in enumerate(bits):
        x0 = (x_start_mm + i * step_mm) * ppm
        x1 = x0 + max(1.0, tooth_w_mm * ppm)
        y1 = y_bot_px if bit else y_half_px
        draw.rectangle([x0, y_spine_px - 0.5, x1, y1], fill=color)


def _apply_optical_latent_glow(
    band: Image.Image, glow_alpha: float, ppm: float
) -> Image.Image:
    """Apply subtle emulsion latent-image softness and halation glow onto a narrow RGBA band."""
    if band.getbbox() is None:
        return band
    soft_r = max(0.32, 0.020 * ppm)
    soft_core = band.filter(ImageFilter.GaussianBlur(radius=soft_r))
    if glow_alpha <= 0.01:
        return soft_core

    glow_r = max(1.1, 0.078 * ppm)
    glow = band.filter(ImageFilter.GaussianBlur(radius=glow_r))
    r, g, b, a = glow.split()
    scaled_a = a.point(lambda p: max(0, min(255, int(p * glow_alpha))))
    glow = Image.merge("RGBA", (r, g, b, scaled_a))
    return Image.alpha_composite(glow, soft_core)


def _composite_top_band(
    spec: dict[str, Any],
    plain_num: str,
    frame_num: int,
    canvas_w: int,
    band_h: int,
    ppm: float,
    *,
    stock_id: str | None = None,
    roll_seed: str | None = None,
) -> Image.Image:
    band = Image.new("RGBA", (canvas_w, band_h), (0, 0, 0, 0))
    top_text = resolve_top_text(spec, frame_num, stock_id=stock_id, roll_seed=roll_seed)
    show_top_num = bool(spec.get("show_top_frame_number", True))
    frame_style = str(spec.get("frame_number_style") or "none")
    if not top_text and (not show_top_num or frame_style in ("none", "keykode")):
        return band

    text_rgb = tuple(int(c) for c in spec["text_rgb"])
    color = (*text_rgb, 244)
    font_style = str(spec.get("font_style") or "kodak_still")

    # Branch A: Fujifilm Pixel-LED dot-matrix engine (ADR-047 v2.2)
    if font_style == "fuji_pixel_led":
        specs = load_rebate_specs()
        fuji_thin: dict[str, list[str]] = specs.get("fuji_led_thin_7r", {})
        fuji_bold: dict[str, list[str]] = specs.get("fuji_led_bold_10r", {})
        draw = ImageDraw.Draw(band)
        if show_top_num and frame_style not in ("none", "keykode"):
            num_h = float(spec.get("num_size_mm") or 1.62)
            num_w = _measure_solid_pixel_width_mm(
                fuji_bold, plain_num, num_h, aspect_x=1.06, char_gap_cells=1.15
            )
            _draw_solid_pixel_text(
                draw,
                fuji_bold,
                plain_num,
                x_mm=8.0 - num_w / 2.0,
                y_center_mm=1.00,
                height_mm=num_h,
                ppm=ppm,
                color=color,
                aspect_x=1.06,
                char_gap_cells=1.15,
                overlap=1.02,
            )
        if top_text:
            top_h = float(spec.get("top_size_mm") or 0.94)
            top_w = _measure_solid_pixel_width_mm(
                fuji_thin,
                top_text,
                top_h,
                aspect_x=1.00,
                char_gap_cells=1.65,
                tokenize_roman_iii=True,
            )
            top_x_mm = max(11.5, 27.0 - top_w / 2.0)
            _draw_solid_pixel_text(
                draw,
                fuji_thin,
                top_text,
                x_mm=top_x_mm,
                y_center_mm=1.15,
                height_mm=top_h,
                ppm=ppm,
                color=color,
                aspect_x=1.00,
                char_gap_cells=1.65,
                overlap=0.98,
                tokenize_roman_iii=True,
            )
        return _apply_optical_latent_glow(band, float(spec.get("glow_alpha", 0.20)), ppm)

    top_weight = int(spec.get("top_weight") or 400)
    num_weight = int(spec.get("num_weight") or 400)
    top_font = _select_font_file(font_style, top_weight)
    num_font = _select_font_file(font_style, num_weight)
    top_size = max(8, round(float(spec.get("top_size_mm") or 1.05) * ppm))
    num_size = max(9, round(float(spec.get("num_size_mm") or 1.18) * ppm))
    top_scale_x = float(spec.get("top_scale_x") or 1.0)
    tracking = 0.025 * ppm
    y_center = band_h * 0.52
    emulsion_code = spec.get("top_emulsion_code")
    frame_num_align = str(spec.get("frame_num_align") or "right")

    # Branch B: ISO 1007 left-aligned whole frame number (Kodak still & CineStill)
    if frame_num_align == "left":
        if show_top_num and frame_style not in ("none", "keykode"):
            num_w_px = _measure_scaled_text_width_px(
                band, plain_num, num_font, num_size, 1.0, tracking * 0.35
            )
            _draw_scaled_text(
                band,
                plain_num,
                x_px=7.5 * ppm - num_w_px / 2.0,
                y_center_px=y_center,
                font_file=num_font,
                size_px=num_size,
                scale_x=1.0,
                color=color,
                tracking_px=tracking * 0.35,
            )
        if top_text:
            top_center_mm = 21.5 if emulsion_code else 26.5
            top_w_px = _measure_scaled_text_width_px(
                band, top_text, top_font, top_size, top_scale_x, tracking
            )
            _draw_scaled_text(
                band,
                top_text,
                x_px=top_center_mm * ppm - top_w_px / 2.0,
                y_center_px=y_center,
                font_file=top_font,
                size_px=top_size,
                scale_x=top_scale_x,
                color=color,
                tracking_px=tracking,
            )
        if emulsion_code:
            emu_size = max(8, round(top_size * 0.94))
            emu_w_px = _measure_scaled_text_width_px(
                band, str(emulsion_code), top_font, emu_size, top_scale_x, tracking
            )
            _draw_scaled_text(
                band,
                str(emulsion_code),
                x_px=32.5 * ppm - emu_w_px / 2.0,
                y_center_px=y_center,
                font_file=top_font,
                size_px=emu_size,
                scale_x=top_scale_x,
                color=(*text_rgb, 228),
                tracking_px=tracking,
            )
        return _apply_optical_latent_glow(band, float(spec.get("glow_alpha", 0.24)), ppm)

    # Branch C: Ilford / Harman / fallback (right-aligned or no top frame number)
    if top_text:
        top_x = 5.5 * ppm if font_style == "ilford_grotesque" else 8.4 * ppm
        _draw_scaled_text(
            band,
            top_text,
            x_px=top_x,
            y_center_px=y_center,
            font_file=top_font,
            size_px=top_size,
            scale_x=top_scale_x,
            color=color,
            tracking_px=tracking,
        )

    if emulsion_code:
        emu_x = 24.8 * ppm if font_style == "ilford_grotesque" else 24.2 * ppm
        _draw_scaled_text(
            band,
            str(emulsion_code),
            x_px=emu_x,
            y_center_px=y_center,
            font_file=top_font,
            size_px=max(8, round(top_size * 0.94)),
            scale_x=top_scale_x,
            color=(*text_rgb, 228),
            tracking_px=tracking,
        )

    if show_top_num and frame_style not in ("none", "keykode"):
        _draw_scaled_text(
            band,
            plain_num,
            x_px=30.8 * ppm,
            y_center_px=y_center,
            font_file=num_font,
            size_px=num_size,
            scale_x=1.0,
            color=color,
            tracking_px=tracking * 0.35,
        )

    return _apply_optical_latent_glow(band, float(spec.get("glow_alpha", 0.24)), ppm)


def _tokenize_pixel_text(
    text: str,
    glyphs: dict[str, list[str]],
    tokenize_roman_iii: bool = False,
) -> list[str]:
    """Tokenize uppercase text into glyph keys, optionally folding 'III' into 'Ⅲ'."""
    upper = text.upper()
    if not tokenize_roman_iii or "Ⅲ" not in glyphs:
        return list(upper)
    tokens: list[str] = []
    i = 0
    while i < len(upper):
        if upper[i : i + 3] == "III":
            tokens.append("Ⅲ")
            i += 3
        else:
            tokens.append(upper[i])
            i += 1
    return tokens


def _measure_solid_pixel_width_mm(
    glyphs: dict[str, list[str]],
    text: str,
    height_mm: float,
    *,
    aspect_x: float = 0.88,
    char_gap_cells: float = 1.25,
    tokenize_roman_iii: bool = False,
) -> float:
    """Measure exact width in mm for a solid-pixel string (supports variable glyph widths)."""
    if not text or not glyphs:
        return 0.0
    first_grid = next(iter(glyphs.values()))
    rows = len(first_grid)
    cell_h = height_mm / rows
    cell_w = cell_h * aspect_x
    space_grid = glyphs.get(" ", ["..."] * rows)
    tokens = _tokenize_pixel_text(text, glyphs, tokenize_roman_iii=tokenize_roman_iii)
    total_cells = 0.0
    for tok in tokens:
        grid = glyphs.get(tok, space_grid)
        cols = len(grid[0]) if grid else 3
        total_cells += cols + char_gap_cells
    if tokens:
        total_cells -= char_gap_cells
    return total_cells * cell_w


def _draw_solid_pixel_text(
    draw: ImageDraw.ImageDraw,
    glyphs: dict[str, list[str]],
    text: str,
    x_mm: float,
    y_center_mm: float,
    height_mm: float,
    ppm: float,
    color: tuple[int, int, int, int],
    *,
    aspect_x: float = 0.88,
    char_gap_cells: float = 1.25,
    overlap: float = 1.06,
    tokenize_roman_iii: bool = False,
) -> float:
    """Draw solid-pixel LED-array text (5x7, 7r, 10r, etc.) by merging horizontal runs."""
    if not text or not glyphs:
        return x_mm
    first_grid = next(iter(glyphs.values()))
    rows = len(first_grid)
    cell_h = height_mm / rows
    cell_w = cell_h * aspect_x
    y0_mm = y_center_mm - height_mm / 2.0
    pad_x = cell_w * (overlap - 1.0) * 0.5
    pad_y = cell_h * (overlap - 1.0) * 0.5
    cx = x_mm
    space_grid = glyphs.get(" ", ["..."] * rows)
    for tok in _tokenize_pixel_text(text, glyphs, tokenize_roman_iii=tokenize_roman_iii):
        grid = glyphs.get(tok, space_grid)
        cols = len(grid[0]) if grid else 3
        for r, row in enumerate(grid):
            c = 0
            while c < cols:
                if row[c] == "#":
                    c0 = c
                    while c < cols and row[c] == "#":
                        c += 1
                    rx0 = (cx + c0 * cell_w - pad_x) * ppm
                    rx1 = (cx + c * cell_w + pad_x) * ppm
                    ry0 = (y0_mm + r * cell_h - pad_y) * ppm
                    ry1 = (y0_mm + (r + 1) * cell_h + pad_y) * ppm
                    draw.rectangle([rx0, ry0, rx1, ry1], fill=color)
                else:
                    c += 1
        cx += (cols + char_gap_cells) * cell_w
    return cx


def _draw_solid_pixel_bitmap(
    draw: ImageDraw.ImageDraw,
    grid: list[str],
    x_mm: float,
    y_center_mm: float,
    w_mm: float,
    h_mm: float,
    ppm: float,
    color: tuple[int, int, int, int],
    *,
    overlap: float = 1.04,
) -> None:
    """Draw a 2D pixel-LED bitmap (e.g. Fuji stepped pentagon arrow) by merging row runs."""
    if not grid:
        return
    rows = len(grid)
    cols = len(grid[0]) if grid[0] else 0
    if rows == 0 or cols == 0:
        return
    cell_w = w_mm / cols
    cell_h = h_mm / rows
    y0_mm = y_center_mm - h_mm / 2.0
    pad_x = cell_w * (overlap - 1.0) * 0.5
    pad_y = cell_h * (overlap - 1.0) * 0.5
    for r, row in enumerate(grid):
        c = 0
        while c < cols:
            if row[c] == "#":
                c0 = c
                while c < cols and row[c] == "#":
                    c += 1
                rx0 = (x_mm + c0 * cell_w - pad_x) * ppm
                rx1 = (x_mm + c * cell_w + pad_x) * ppm
                ry0 = (y0_mm + r * cell_h - pad_y) * ppm
                ry1 = (y0_mm + (r + 1) * cell_h + pad_y) * ppm
                draw.rectangle([rx0, ry0, rx1, ry1], fill=color)
            else:
                c += 1


def _composite_bottom_band(
    spec: dict[str, Any],
    plain_num: str,
    half_num: str,
    frame_num: int,
    canvas_w: int,
    band_h: int,
    ppm: float,
    *,
    stock_id: str | None = None,
    roll_seed: str | None = None,
    captured_at: str | None = None,
) -> Image.Image:
    band = Image.new("RGBA", (canvas_w, band_h), (0, 0, 0, 0))
    frame_style = str(spec.get("frame_number_style") or "none")
    barcode_type = str(spec.get("barcode_type") or "none")
    if frame_style == "none" and barcode_type == "none":
        return band

    text_rgb = tuple(int(c) for c in spec["text_rgb"])
    color = (*text_rgb, 244)
    draw = ImageDraw.Draw(band)
    band_h_mm = band_h / ppm
    y_center_mm = band_h_mm * 0.50
    y_center_px = y_center_mm * ppm

    if barcode_type == "keykode":
        layout = build_cinema_slot_layout(
            spec,
            frame_num,
            stock_id=stock_id,
            roll_seed=roll_seed,
            captured_at=captured_at,
        )
        pixel_glyphs: dict[str, list[str]] = load_rebate_specs().get("keykode_pixel_glyphs_5x7", {})
        for item in layout["texts"]:
            if item.get("render_mode") == "pixel_5x7":
                _draw_solid_pixel_text(
                    draw,
                    pixel_glyphs,
                    str(item["text"]),
                    x_mm=float(item["x"]),
                    y_center_mm=y_center_mm,
                    height_mm=float(item["size_mm"]),
                    ppm=ppm,
                    color=color,
                )
            else:
                ff = _select_font_file("cine_keykode", int(item["weight"]))
                fsize = max(8, round(float(item["size_mm"]) * ppm))
                tracking_mm = float(item.get("tracking_mm", 0.08))
                _draw_scaled_text(
                    band,
                    str(item["text"]),
                    x_px=float(item["x"]) * ppm,
                    y_center_px=y_center_px,
                    font_file=ff,
                    size_px=fsize,
                    scale_x=1.0,
                    color=color,
                    tracking_px=tracking_mm * ppm,
                )
        for dot in layout["dots"]:
            cx = float(dot["cx"]) * ppm
            r = max(1.2, float(dot["r"]) * ppm)
            draw.ellipse([cx - r, y_center_px - r, cx + r, y_center_px + r], fill=color)
        bar_y0 = 0.36 * ppm
        bar_y1 = 1.68 * ppm
        for b in layout["bars"]:
            bx0 = float(b["x"]) * ppm
            bx1 = bx0 + max(1.0, float(b["w"]) * ppm)
            draw.rectangle([bx0, bar_y0, bx1, bar_y1], fill=color)
        hy_h = max(1.0, 0.13 * ppm)
        hy_w = 1.50 * ppm
        for hx_mm in layout["hyphens"]:
            hx0 = (hx_mm - 0.75) * ppm
            draw.rectangle(
                [hx0, y_center_px - hy_h / 2.0, hx0 + hy_w, y_center_px + hy_h / 2.0],
                fill=color,
            )
        sym_font = _select_font_file("cine_keykode", 500)
        sym_size = max(8, round(1.08 * ppm))
        for sym in layout["symbols"]:
            _draw_scaled_text(
                band,
                str(sym["symbol"]),
                x_px=float(sym["x"]) * ppm,
                y_center_px=y_center_px,
                font_file=sym_font,
                size_px=sym_size,
                scale_x=1.0,
                color=color,
            )
        return _apply_optical_latent_glow(band, float(spec.get("glow_alpha", 0.28)), ppm)

    font_style = str(spec.get("font_style") or "kodak_still")
    dx_code = str(spec.get("dx_code") or "017534")
    arrow_style = str(spec.get("arrow_style") or "none")
    frame_num_align = str(spec.get("frame_num_align") or "right")

    # Fujifilm Pixel-LED dot-matrix bottom band (ADR-047 v2.2: ISO 1007 N -> 36 ▷ NA)
    if font_style == "fuji_pixel_led":
        specs = load_rebate_specs()
        fuji_thin: dict[str, list[str]] = specs.get("fuji_led_thin_7r", {})
        fuji_bold: dict[str, list[str]] = specs.get("fuji_led_bold_10r", {})
        fuji_arrow: list[str] = specs.get("fuji_led_arrow_22x11", [])

        if barcode_type == "fuji_dx":
            _draw_dx_barcode(draw, 11.2, 9.6, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 0, 18)
            _draw_dx_barcode(draw, 31.4, 6.2, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 1, 12)
            _draw_dx_barcode(draw, 0.4, 4.4, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 2, 8)

        if frame_style not in ("none", "keykode"):
            num_h = float(spec.get("num_size_mm") or 1.62)
            num_w = _measure_solid_pixel_width_mm(
                fuji_bold, plain_num, num_h, aspect_x=1.06, char_gap_cells=1.15
            )
            _draw_solid_pixel_text(
                draw,
                fuji_bold,
                plain_num,
                x_mm=8.0 - num_w / 2.0,
                y_center_mm=1.04,
                height_mm=num_h,
                ppm=ppm,
                color=color,
                aspect_x=1.06,
                char_gap_cells=1.15,
                overlap=1.02,
            )

        if arrow_style == "fuji_pentagon":
            if bool(spec.get("show_roll_subscript", True)):
                sub_text = str(spec.get("roll_subscript") or "36")
                _draw_solid_pixel_text(
                    draw,
                    fuji_thin,
                    sub_text,
                    x_mm=22.30,
                    y_center_mm=1.44,
                    height_mm=0.56,
                    ppm=ppm,
                    color=color,
                    aspect_x=1.02,
                    char_gap_cells=1.20,
                    overlap=1.06,
                )
            _draw_solid_pixel_bitmap(
                draw, fuji_arrow, 23.65, 1.15, 2.52, 1.14, ppm, color, overlap=1.04
            )
            half_h = float(spec.get("half_size_mm") or 1.26)
            _draw_solid_pixel_text(
                draw,
                fuji_bold,
                half_num,
                x_mm=26.52,
                y_center_mm=1.12,
                height_mm=half_h,
                ppm=ppm,
                color=color,
                aspect_x=0.96,
                char_gap_cells=1.15,
                overlap=1.02,
            )

        return _apply_optical_latent_glow(band, float(spec.get("glow_alpha", 0.20)), ppm)

    num_weight = int(spec.get("num_weight") or 400)
    num_font = _select_font_file(font_style, num_weight)
    num_size = max(9, round(float(spec.get("num_size_mm") or 1.18) * ppm))
    half_size = max(8, round(float(spec.get("half_size_mm") or 1.00) * ppm))
    tracking = 0.015 * ppm

    # ISO 1007 left-aligned whole frame number (Kodak still & CineStill: N -> NA)
    if frame_num_align == "left":
        if barcode_type == "kodak_dx":
            _draw_dx_barcode(draw, 10.6, 13.2, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 0, 24)
            _draw_dx_barcode(draw, 29.4, 8.2, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 1, 16)
            _draw_dx_barcode(draw, 0.4, 4.4, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 2, 9)

        if frame_style not in ("none", "keykode"):
            num_w_px = _measure_scaled_text_width_px(
                band, plain_num, num_font, num_size, 1.0, tracking * 0.5
            )
            _draw_scaled_text(
                band,
                plain_num,
                x_px=7.5 * ppm - num_w_px / 2.0,
                y_center_px=y_center_px,
                font_file=num_font,
                size_px=num_size,
                scale_x=1.0,
                color=color,
                tracking_px=tracking * 0.5,
            )

        if arrow_style == "kodak_under_arrow":
            half_w_px = _measure_scaled_text_width_px(
                band, half_num, num_font, half_size, 1.0, tracking
            )
            _draw_scaled_text(
                band,
                half_num,
                x_px=26.5 * ppm - half_w_px / 2.0,
                y_center_px=0.78 * ppm,
                font_file=num_font,
                size_px=half_size,
                scale_x=1.0,
                color=color,
                tracking_px=tracking,
            )
            _draw_kodak_under_arrow(draw, 25.05, 1.56, ppm, color)
        elif frame_style not in ("none", "keykode"):
            half_w_px = _measure_scaled_text_width_px(
                band, half_num, num_font, half_size, 1.0, tracking
            )
            _draw_scaled_text(
                band,
                half_num,
                x_px=26.5 * ppm - half_w_px / 2.0,
                y_center_px=y_center_px,
                font_file=num_font,
                size_px=half_size,
                scale_x=1.0,
                color=color,
                tracking_px=tracking,
            )

        return _apply_optical_latent_glow(band, float(spec.get("glow_alpha", 0.24)), ppm)

    # Ilford / Harman / fallback (right-aligned whole frame number)
    if barcode_type == "kodak_dx":
        _draw_dx_barcode(draw, 1.4, 13.2, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 0, 24)
        _draw_dx_barcode(draw, 22.0, 8.6, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 1, 16)
    elif barcode_type == "fuji_dx":
        _draw_dx_barcode(draw, 1.4, 8.4, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 0, 18)
        _draw_dx_barcode(draw, 20.6, 10.0, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 1, 20)
    elif barcode_type == "ilford_dx":
        _draw_dx_barcode(draw, 1.8, 12.6, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 0, 20)
        _draw_dx_barcode(draw, 21.8, 8.4, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 1, 14)

    if arrow_style == "kodak_under_arrow":
        _draw_scaled_text(
            band,
            half_num,
            x_px=16.60 * ppm,
            y_center_px=0.78 * ppm,
            font_file=num_font,
            size_px=half_size,
            scale_x=1.0,
            color=color,
            tracking_px=tracking,
        )
        _draw_kodak_under_arrow(draw, 16.40, 1.56, ppm, color)
    elif frame_style not in ("none", "keykode"):
        _draw_scaled_text(
            band,
            half_num,
            x_px=17.00 * ppm,
            y_center_px=y_center_px,
            font_file=num_font,
            size_px=half_size,
            scale_x=1.0,
            color=color,
            tracking_px=tracking,
        )

    if frame_style not in ("none", "keykode"):
        _draw_scaled_text(
            band,
            plain_num,
            x_px=30.8 * ppm,
            y_center_px=y_center_px,
            font_file=num_font,
            size_px=num_size,
            scale_x=1.0,
            color=color,
            tracking_px=tracking * 0.5,
        )

    return _apply_optical_latent_glow(band, float(spec.get("glow_alpha", 0.24)), ppm)


def _draw_micro_dust(
    canvas: Image.Image,
    seed_str: str,
    intensity: float,
    ppm: float,
    geom: dict[str, Any],
) -> None:
    specks, wisps = generate_micro_dust(seed_str, intensity, geom)
    if not specks and not wisps:
        return
    overlay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    for x_mm, y_mm, r_mm, alpha in specks:
        px = x_mm * ppm
        py = y_mm * ppm
        pr = max(0.6, r_mm * ppm)
        a_byte = max(0, min(255, int(alpha * 255)))
        draw.ellipse([px - pr, py - pr, px + pr, py + pr], fill=(238, 232, 218, a_byte))
    for x0_mm, y0_mm, x1_mm, y1_mm, alpha in wisps:
        a_byte = max(0, min(255, int(alpha * 255)))
        draw.line(
            [(x0_mm * ppm, y0_mm * ppm), (x1_mm * ppm, y1_mm * ppm)],
            fill=(232, 226, 212, a_byte),
            width=max(1, round(0.022 * ppm)),
        )
    canvas.paste(overlay.convert("RGB"), (0, 0), mask=overlay.getchannel("A"))


def compute_35mm_gate_layout(src_w: int, src_h: int) -> dict[str, int | bool]:
    """Compute exact pixel geometry for the 35mm film gate & canvas (shared with Gain Map compositor)."""
    specs = load_rebate_specs()
    geom = specs["geometry"]
    is_portrait = src_h > src_w
    work_w, work_h = (src_h, src_w) if is_portrait else (src_w, src_h)

    slot_w_mm = float(geom["slot_width_mm"])
    strip_h_mm = float(geom["strip_height_mm"])
    gate_x_mm = float(geom["gate_x_mm"])
    gate_y_mm = float(geom["gate_y_mm"])
    gate_w_mm = float(geom["gate_w_mm"])
    gate_h_mm = float(geom["gate_h_mm"])

    canvas_w = max(work_w + 2, round(work_w / (gate_w_mm / slot_w_mm)))
    canvas_h = max(work_h + 2, round(work_h / (gate_h_mm / strip_h_mm)))
    gate_x = round(canvas_w * (gate_x_mm / slot_w_mm))
    gate_y = round(canvas_h * (gate_y_mm / strip_h_mm))
    return {
        "is_portrait": is_portrait,
        "work_w": work_w,
        "work_h": work_h,
        "canvas_w": canvas_w,
        "canvas_h": canvas_h,
        "gate_x": gate_x,
        "gate_y": gate_y,
    }


def composite_35mm_strip(
    src_img: Image.Image,
    *,
    stock_id: str | None = None,
    frame_number: str | None = None,
    frame_seed: str | None = None,
    roll_seed: str | None = None,
    captured_at: str | None = None,
) -> Image.Image:
    """Composite an upright RGB photo into an authentic ISO 1007 / SMPTE 93 35mm film strip."""
    specs = load_rebate_specs()
    geom = specs["geometry"]
    stock_spec = get_stock_rebate_spec(stock_id)

    rgb_img = src_img.convert("RGB") if src_img.mode != "RGB" else src_img
    layout = compute_35mm_gate_layout(rgb_img.width, rgb_img.height)
    is_portrait = bool(layout["is_portrait"])
    if is_portrait:
        rgb_img = rgb_img.transpose(Image.Transpose.ROTATE_270)

    w = int(layout["work_w"])
    h = int(layout["work_h"])
    slot_w_mm = float(geom["slot_width_mm"])
    gate_r_mm = float(geom["gate_corner_radius_mm"])
    canvas_w = int(layout["canvas_w"])
    canvas_h = int(layout["canvas_h"])
    ppm = canvas_w / slot_w_mm

    base_rgb = tuple(int(c) for c in stock_spec["base_rgb"])
    is_positive = bool(stock_spec.get("is_positive", False))
    is_unexposed = stock_spec.get("template") == "unexposed"
    if is_unexposed:
        hole_rgb = tuple(int(c) for c in geom["hole_d50_unexposed_rgb"])
    elif is_positive:
        hole_rgb = tuple(int(c) for c in geom["hole_d50_slide_rgb"])
    else:
        hole_rgb = tuple(int(c) for c in geom["hole_d50_neg_rgb"])

    canvas = _create_base_canvas(canvas_w, canvas_h, base_rgb)

    # 1. Paste photograph through machined film-gate mask
    gate_x = int(layout["gate_x"])
    gate_y = int(layout["gate_y"])
    gate_mask = Image.new("L", (w, h), 0)
    gate_r = max(2, round(gate_r_mm * ppm))
    ImageDraw.Draw(gate_mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=gate_r, fill=255)
    gate_mask = gate_mask.filter(ImageFilter.GaussianBlur(radius=0.75))
    canvas.paste(rgb_img, (gate_x, gate_y), mask=gate_mask)

    # 2. Paste 8 top + 8 bottom 2x-supersampled KS/BH D50 backlit perforations
    perf_type = str(stock_spec.get("perf_type") or "ks")
    perf_geom = geom["bh"] if perf_type == "bh" else geom["ks"]
    stamp, pad_x, pad_y = _build_perforation_stamp(
        perf_type, hole_rgb, base_rgb, ppm, geom, is_unexposed=is_unexposed
    )
    stamp_rgb = stamp.convert("RGB")
    stamp_alpha = stamp.getchannel("A")
    pitch_mm = float(geom["perf_pitch_mm"])
    perf_w_mm = float(perf_geom["width_mm"])
    top_y_px = round(float(perf_geom["top_y_mm"]) * ppm) - pad_y
    bot_y_px = round(float(perf_geom["bottom_y_mm"]) * ppm) - pad_y
    for i in range(int(geom["perfs_per_slot"])):
        px = round(((i + 0.5) * pitch_mm - perf_w_mm / 2.0) * ppm) - pad_x
        canvas.paste(stamp_rgb, (px, top_y_px), mask=stamp_alpha)
        canvas.paste(stamp_rgb, (px, bot_y_px), mask=stamp_alpha)

    # 3. Composite top & bottom narrow rebate text/barcode bands with optical halation
    plain_num, half_num, frame_num = parse_authentic_frame_number(frame_number)
    band_h = max(16, round(2.05 * ppm))
    top_band = _composite_top_band(
        stock_spec,
        plain_num,
        frame_num,
        canvas_w,
        band_h,
        ppm,
        stock_id=stock_id,
        roll_seed=roll_seed,
    )
    if top_band.getbbox() is not None:
        canvas.paste(top_band.convert("RGB"), (0, 0), mask=top_band.getchannel("A"))

    bot_band = _composite_bottom_band(
        stock_spec,
        plain_num,
        half_num,
        frame_num,
        canvas_w,
        band_h,
        ppm,
        stock_id=stock_id,
        roll_seed=roll_seed,
        captured_at=captured_at,
    )
    if bot_band.getbbox() is not None:
        bot_y = canvas_h - band_h
        canvas.paste(bot_band.convert("RGB"), (0, bot_y), mask=bot_band.getchannel("A"))

    # 4. Deterministic per-frame restrained micro-dust strictly inside rebate margins
    dust_seed = frame_seed or f"{stock_id or 'generic'}:{half_num}"
    _draw_micro_dust(canvas, dust_seed, float(stock_spec.get("dust_intensity", 0.0)), ppm, geom)

    # 5. Rotate portrait strip 90 deg CCW so photo is upright & matches frontend CSS rotate(-90deg)
    if is_portrait:
        canvas = canvas.transpose(Image.Transpose.ROTATE_90)
    return canvas
