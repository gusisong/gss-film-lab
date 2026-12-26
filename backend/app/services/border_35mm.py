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

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

_MATCH_CHECK_SYMBOLS = ("▽", "#", "*", "$", "[", "↑")

_FONT_FILE_MAP: dict[tuple[str, int], str] = {
    ("fuji_wide", 400): "Montserrat-Medium.otf",
    ("fuji_wide", 500): "Montserrat-Medium.otf",
    ("fuji_wide", 600): "Montserrat-SemiBold.otf",
    ("fuji_wide", 700): "Montserrat-SemiBold.otf",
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
    ("cine_keykode", 400): "SourceCodePro-Regular.otf",
    ("cine_keykode", 500): "SourceCodePro-Medium.otf",
    ("cine_keykode", 600): "SourceCodePro-Semibold.otf",
    ("cine_keykode", 700): "SourceCodePro-Semibold.otf",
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
        "Montserrat-Medium.otf"
        if font_style == "fuji_wide" and weight < 600
        else "Montserrat-SemiBold.otf"
        if font_style == "fuji_wide"
        else "SourceCodePro-Regular.otf"
        if font_style == "cine_keykode" and weight < 500
        else "SourceCodePro-Medium.otf"
        if font_style == "cine_keykode" and weight < 600
        else "SourceCodePro-Semibold.otf"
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


def resolve_top_text(spec: dict[str, Any], frame_num: int) -> str:
    """Resolve authentic per-frame top edge text with periodic emulsion code or odd/even swap."""
    base_text = str(spec.get("top_text") or "")
    alt_text = str(spec.get("top_alt_text") or "")
    if not alt_text:
        return base_text

    period = int(spec.get("top_cycle_period") or 0)
    phase = int(spec.get("top_cycle_phase") or 0)
    if period > 0 and (frame_num % period) == phase:
        return alt_text
    if bool(spec.get("top_alternating", False)) and (frame_num % 2 == 0):
        return alt_text
    return base_text


def format_keykode(spec: dict[str, Any], frame_num: int) -> tuple[str, str]:
    """Return (footage_line, emulsion_line) aligned to Kodak 64-perf (8-frame = 1 ft) rhythm."""
    prefix = str(spec.get("keykode_prefix") or "EJ  05  9548")
    emulsion = str(spec.get("keykode_emulsion") or "EASTMAN  5219 456  01801 28 177 2022")
    base_foot = int(spec.get("keykode_base_foot") or 4749)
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


def build_cinema_slot_layout(spec: dict[str, Any], frame_num: int) -> dict[str, Any]:
    """Slice Kodak 64-perf (8 still frames = 304.0mm = 1 ft) Keykode timeline for a frame."""
    prefix = str(spec.get("keykode_prefix") or "EJ  05  9548")
    emulsion = str(spec.get("keykode_emulsion") or "EASTMAN  5219 456  01801 28 177 2022")
    base_foot = int(spec.get("keykode_base_foot") or 4749)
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

    # Full-foot Keykode + zero-frame dot + USS-128 spanning slots 0..1 (global 21.0..71.5mm)
    if slot_idx in (0, 1):
        full_bars = generate_keykode_bars(emulsion, f"{prefix} {foot_num}", 21.0, 50.5)
        _clip_bars(full_bars)
    # Mid-foot (+32 perfs) Keykode + dot + USS-128 spanning slots 4..5 (global 172.6..223.1mm)
    if slot_idx in (4, 5):
        mid_bars = generate_keykode_bars(emulsion, f"{prefix} {foot_num}+32", 172.6, 50.5)
        _clip_bars(mid_bars)

    def _sym_at(salt: int) -> str:
        return _MATCH_CHECK_SYMBOLS[(foot_num * 3 + salt) % len(_MATCH_CHECK_SYMBOLS)]

    if slot_idx == 0:
        texts.append(
            {
                "text": f"{prefix}  {foot_num}",
                "x": 1.2,
                "size_mm": float(spec.get("num_size_mm") or 1.24),
                "weight": int(spec.get("num_weight") or 500),
            }
        )
        dots.append({"cx": 19.6, "r": 0.23})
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
                "size_mm": float(spec.get("half_size_mm") or 0.74),
                "weight": 400,
            }
        )
    elif slot_idx == 4:
        texts.append(
            {
                "text": f"{compact_prefix} {foot_num}+32",
                "x": 1.2,
                "size_mm": float(spec.get("half_size_mm") or 0.74),
                "weight": 400,
            }
        )
        dots.append({"cx": 19.2, "r": 0.19})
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
    x: float, y: float, w: float, h: float, sagitta: float = 0.28, arc_steps: int = 16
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
    """Render a 2x-supersampled softly beveled D50 backlit perforation stamp (RGBA)."""
    spec = geom["bh"] if perf_type == "bh" else geom["ks"]
    w_mm = float(spec["width_mm"])
    h_mm = float(spec["height_mm"])
    pad_mm = 0.36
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
            pts = _bh_polygon_points(ix, iy, iw, ih, sagitta=sag, arc_steps=18)
            draw.polygon(pts, fill=fill)
        else:
            rad = max(1.0, float(spec["radius_mm"]) * ppm * ss - inset * 0.5)
            draw.rounded_rectangle([ix, iy, ix + iw, iy + ih], radius=rad, fill=fill)

    stamp = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))

    # 1. Soft film-thickness outer bevel shadow (lighter than v1 to eliminate heavy dark ring)
    bevel_mask = Image.new("L", (sw, sh), 0)
    _draw_shape(ImageDraw.Draw(bevel_mask), inset=-0.045 * ppm * ss, fill=95)
    bevel_mask = bevel_mask.filter(ImageFilter.GaussianBlur(radius=max(1.0, 0.10 * ppm * ss)))
    bevel_layer = Image.new("RGBA", (sw, sh), (4, 3, 2, 0))
    bevel_layer.putalpha(bevel_mask)
    stamp = Image.alpha_composite(stamp, bevel_layer)

    # 2. Inner hole cutout mask
    inner_mask = Image.new("L", (sw, sh), 0)
    _draw_shape(ImageDraw.Draw(inner_mask), inset=0.0, fill=255)

    # 3. Gentle inner rim falloff (0.82/0.18 mix for clean D50 appearance)
    rim_rgb = (
        max(0, min(255, int(hole_rgb[0] * 0.82 + base_rgb[0] * 0.18))),
        max(0, min(255, int(hole_rgb[1] * 0.82 + base_rgb[1] * 0.18))),
        max(0, min(255, int(hole_rgb[2] * 0.82 + base_rgb[2] * 0.18))),
    )
    core_mask = Image.new("L", (sw, sh), 0)
    inset_px = max(1.0, 0.07 * ppm * ss)
    _draw_shape(ImageDraw.Draw(core_mask), inset=inset_px, fill=255)
    core_mask = core_mask.filter(ImageFilter.GaussianBlur(radius=max(1.0, 0.055 * ppm * ss)))

    hole_fill = Image.new("RGBA", (sw, sh), (*rim_rgb, 255))
    bright_layer = Image.new("RGBA", (sw, sh), (*hole_rgb, 255))
    hole_fill = Image.composite(bright_layer, hole_fill, core_mask)

    if not is_unexposed:
        edge_hi = Image.new("L", (sw, sh), 0)
        _draw_shape(ImageDraw.Draw(edge_hi), inset=-0.015 * ppm * ss, fill=40)
        edge_hi = ImageChops.subtract(edge_hi, inner_mask)
        edge_hi = edge_hi.filter(ImageFilter.GaussianBlur(radius=max(0.5, 0.03 * ppm * ss)))
        hi_layer = Image.new("RGBA", (sw, sh), (244, 238, 224, 0))
        hi_layer.putalpha(edge_hi)
        stamp = Image.alpha_composite(stamp, hi_layer)

    hole_fill.putalpha(inner_mask)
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


def _draw_fuji_pentagon_arrow(
    draw: ImageDraw.ImageDraw,
    x_mm: float,
    y_center_mm: float,
    ppm: float,
    color: tuple[int, int, int, int],
) -> None:
    """Draw Fuji's signature elongated hollow pentagon arrow (flat left, pointed right)."""
    w = 2.10 * ppm
    h = 0.80 * ppm
    body_w = w * 0.60
    x0 = x_mm * ppm
    yc = y_center_mm * ppm
    pts = [
        (x0, yc - h / 2.0),
        (x0 + body_w, yc - h / 2.0),
        (x0 + w, yc),
        (x0 + body_w, yc + h / 2.0),
        (x0, yc + h / 2.0),
    ]
    sw = max(1, round(0.10 * ppm))
    draw.polygon(pts, outline=color, width=sw)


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
) -> Image.Image:
    band = Image.new("RGBA", (canvas_w, band_h), (0, 0, 0, 0))
    top_text = resolve_top_text(spec, frame_num)
    show_top_num = bool(spec.get("show_top_frame_number", True))
    frame_style = str(spec.get("frame_number_style") or "none")
    if not top_text and (not show_top_num or frame_style in ("none", "keykode")):
        return band

    text_rgb = tuple(int(c) for c in spec["text_rgb"])
    color = (*text_rgb, 244)
    font_style = str(spec.get("font_style") or "kodak_still")
    top_weight = int(spec.get("top_weight") or 400)
    num_weight = int(spec.get("num_weight") or 400)
    top_font = _select_font_file(font_style, top_weight)
    num_font = _select_font_file(font_style, num_weight)
    top_size = max(8, round(float(spec.get("top_size_mm") or 1.05) * ppm))
    num_size = max(9, round(float(spec.get("num_size_mm") or 1.18) * ppm))
    top_scale_x = float(spec.get("top_scale_x") or 1.0)
    tracking = (
        0.065 * ppm
        if font_style == "fuji_wide"
        else 0.025 * ppm
    )
    y_center = band_h * 0.52

    if top_text:
        if font_style == "fuji_wide":
            top_x = 11.4 * ppm
        elif font_style == "ilford_grotesque":
            top_x = 5.5 * ppm
        else:
            top_x = 8.4 * ppm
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
        # Draw authentic barred Roman numeral III serif caps on Fuji RDPIII
        if font_style == "fuji_wide" and "RDPIII" in top_text:
            iii_idx = top_text.index("III")
            font = _load_font(top_font, top_size)
            td = ImageDraw.Draw(band)
            prefix_w = sum(
                (td.textlength(ch, font=font) + tracking) for ch in top_text[:iii_idx]
            )
            iii_w = sum(
                td.textlength(ch, font=font) for ch in "III"
            ) + tracking * 2.0
            bar_x0 = top_x + prefix_w * top_scale_x - 0.04 * ppm
            bar_x1 = bar_x0 + iii_w * top_scale_x + 0.08 * ppm
            cap_h = top_size * 0.72
            bar_h = max(1.0, 0.08 * ppm)
            td.rectangle(
                [bar_x0, y_center - cap_h / 2.0 - bar_h * 0.4, bar_x1, y_center - cap_h / 2.0 + bar_h * 0.6],
                fill=color,
            )
            td.rectangle(
                [bar_x0, y_center + cap_h / 2.0 - bar_h * 0.6, bar_x1, y_center + cap_h / 2.0 + bar_h * 0.4],
                fill=color,
            )

    emulsion_code = spec.get("top_emulsion_code")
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


def _composite_bottom_band(
    spec: dict[str, Any],
    plain_num: str,
    half_num: str,
    frame_num: int,
    canvas_w: int,
    band_h: int,
    ppm: float,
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
        layout = build_cinema_slot_layout(spec, frame_num)
        for item in layout["texts"]:
            ff = _select_font_file("cine_keykode", int(item["weight"]))
            fsize = max(8, round(float(item["size_mm"]) * ppm))
            _draw_scaled_text(
                band,
                str(item["text"]),
                x_px=float(item["x"]) * ppm,
                y_center_px=y_center_px,
                font_file=ff,
                size_px=fsize,
                scale_x=1.0,
                color=color,
                tracking_px=0.02 * ppm,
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
        sym_font = _select_font_file("cine_keykode", 400)
        sym_size = max(8, round(1.06 * ppm))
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
    num_weight = int(spec.get("num_weight") or 400)
    top_weight = int(spec.get("top_weight") or 400)
    num_font = _select_font_file(font_style, num_weight)
    sub_font = _select_font_file(font_style, top_weight)
    num_size = max(9, round(float(spec.get("num_size_mm") or 1.18) * ppm))
    half_size = max(8, round(float(spec.get("half_size_mm") or 1.00) * ppm))
    tracking = 0.03 * ppm if font_style == "fuji_wide" else 0.015 * ppm

    # 1. Connected comb ISO 1007 DX barcode tracks (only for stocks with real DX barcodes)
    dx_code = str(spec.get("dx_code") or "017534")
    if barcode_type == "kodak_dx":
        _draw_dx_barcode(draw, 1.4, 13.2, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 0, 24)
        _draw_dx_barcode(draw, 22.0, 8.6, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 1, 16)
    elif barcode_type == "fuji_dx":
        _draw_dx_barcode(draw, 1.4, 8.4, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 0, 18)
        _draw_dx_barcode(draw, 20.6, 10.0, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 1, 20)
    elif barcode_type == "ilford_dx":
        _draw_dx_barcode(draw, 1.8, 12.6, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 0, 20)
        _draw_dx_barcode(draw, 21.8, 8.4, band_h_mm, ppm, color, barcode_type, dx_code, frame_num, 1, 14)

    # 2. Half-frame number + authentic brand-specific arrow geometry
    arrow_style = str(spec.get("arrow_style") or "none")
    if arrow_style == "fuji_pentagon":
        if bool(spec.get("show_roll_subscript", True)):
            sub_text = str(spec.get("roll_subscript") or "36")
            _draw_scaled_text(
                band,
                sub_text,
                x_px=11.7 * ppm,
                y_center_px=(y_center_mm + 0.16) * ppm,
                font_file=sub_font,
                size_px=max(7, round(0.68 * ppm)),
                scale_x=1.0,
                color=color,
                tracking_px=0.01 * ppm,
            )
        _draw_fuji_pentagon_arrow(draw, 13.0, y_center_mm + 0.04, ppm, color)
        _draw_scaled_text(
            band,
            half_num,
            x_px=15.70 * ppm,
            y_center_px=y_center_px,
            font_file=num_font,
            size_px=half_size,
            scale_x=1.0,
            color=color,
            tracking_px=tracking,
        )
    elif arrow_style == "kodak_under_arrow":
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

    # 3. Right-aligned whole frame number (aligned vertically with top frame number near hole #7)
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


def composite_35mm_strip(
    src_img: Image.Image,
    *,
    stock_id: str | None = None,
    frame_number: str | None = None,
    frame_seed: str | None = None,
) -> Image.Image:
    """Composite an upright RGB photo into an authentic ISO 1007 / SMPTE 93 35mm film strip."""
    specs = load_rebate_specs()
    geom = specs["geometry"]
    stock_spec = get_stock_rebate_spec(stock_id)

    rgb_img = src_img.convert("RGB") if src_img.mode != "RGB" else src_img
    is_portrait = rgb_img.height > rgb_img.width
    if is_portrait:
        rgb_img = rgb_img.transpose(Image.Transpose.ROTATE_270)

    w, h = rgb_img.size
    slot_w_mm = float(geom["slot_width_mm"])
    strip_h_mm = float(geom["strip_height_mm"])
    gate_x_mm = float(geom["gate_x_mm"])
    gate_y_mm = float(geom["gate_y_mm"])
    gate_w_mm = float(geom["gate_w_mm"])
    gate_h_mm = float(geom["gate_h_mm"])
    gate_r_mm = float(geom["gate_corner_radius_mm"])

    canvas_w = max(w + 2, round(w / (gate_w_mm / slot_w_mm)))
    canvas_h = max(h + 2, round(h / (gate_h_mm / strip_h_mm)))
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
    gate_x = round(canvas_w * (gate_x_mm / slot_w_mm))
    gate_y = round(canvas_h * (gate_y_mm / strip_h_mm))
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
    top_band = _composite_top_band(stock_spec, plain_num, frame_num, canvas_w, band_h, ppm)
    if top_band.getbbox() is not None:
        canvas.paste(top_band.convert("RGB"), (0, 0), mask=top_band.getchannel("A"))

    bot_band = _composite_bottom_band(
        stock_spec, plain_num, half_num, frame_num, canvas_w, band_h, ppm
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
