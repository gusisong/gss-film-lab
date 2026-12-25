"""Local Pillow PrintFile 35-6B contact sheet generator (zero GPU cost)."""

from __future__ import annotations

import functools
import hashlib
import io
import json
import logging
import math
import re
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path

from PIL import Image, ImageCms, ImageDraw, ImageEnhance, ImageFont, ImageOps

from app.models import Frame, Roll
from app.schemas import STOCK_CATALOG
from app.serializers import parse_exif_datetime
from app.services.exif import ExifRunner, stamp_contact_sheet_exif

logger = logging.getLogger(__name__)

SHEET_WIDTH = 3200
SHEET_HEIGHT = 4000  # 4:5 archival sheet proportion
_TEMPLATE_VERSION = "v3-printfile-exact"

_DESK_BG_RGB = (14, 13, 12)  # #0e0d0c darkroom tabletop
_PUNCH_HOLE_RGB = (14, 13, 12)
_PUNCH_RIM_RGB = (108, 105, 98)

_TEXT_LOGO_RGB = (224, 221, 214)
_TEXT_SUB_RGB = (166, 161, 150)
_TEXT_MUTED_RGB = (138, 134, 125)
_TEXT_LABEL_RGB = (128, 124, 115)
_STYLE_NO_RGB = (208, 204, 196)
_CHINA_RED_RGB = (201, 59, 43)
_CHINA_RED_HIGHLIGHT_RGB = (229, 106, 92)

_STRIP_BODY_RGB = (9, 9, 9)  # #090909 celluloid strip tray
_PERF_NEG_RGB = (62, 63, 66)  # rgba(235, 238, 245, 0.22) over #090909
_PERF_REV_RGB = (92, 94, 98)  # rgba(248, 250, 255, 0.34) over #090909
_EMPTY_BAY_RGB = (17, 16, 14)  # #11100e recessed empty aperture
_EMPTY_BAY_SHADOW_RGB = (6, 6, 5)
_EMPTY_BAY_BORDER_RGB = (38, 35, 30)
_CUT_APERTURE_RGB = (23, 21, 18)  # #171512 cutout gap
_CUT_BORDER_RGB = (44, 40, 34)

_FRAME_NUM_RE = re.compile(r"^0*(\d+)([A-Z]?)$")


@dataclass(frozen=True)
class _RebateSpec:
    family: str
    rgb: tuple[int, int, int]
    top_label: str
    arrow: str  # "hollow" | "solid" | ""
    show_half_frame: bool = False
    show_sparse_dx: bool = False
    show_keykode: bool = False
    keykode_prefix: str = ""
    use_sans: bool = False


_FUJI_BASE = dict(family="fuji", rgb=(216, 166, 72), arrow="hollow", show_half_frame=True, use_sans=True)
_KODAK_STILL_BASE = dict(
    family="kodak_still", rgb=(212, 136, 50), arrow="solid", show_sparse_dx=True, use_sans=False
)
_KODAK_CINE_BASE = dict(family="kodak_cine", rgb=(169, 164, 137), arrow="", show_keykode=True, use_sans=False)
_BW_BASE = dict(family="bw", rgb=(184, 180, 168), use_sans=True)

_REBATE_STYLES: dict[str, _RebateSpec] = {
    "fuji_provia_100f": _RebateSpec(top_label="FUJI  RDPIII", **_FUJI_BASE),
    "fuji_velvia_50": _RebateSpec(top_label="FUJI  RVP50", **_FUJI_BASE),
    "fuji_velvia_100": _RebateSpec(top_label="FUJI  RVP100", **_FUJI_BASE),
    "fuji_pro_400h": _RebateSpec(top_label="FUJI  PRO 400H", **_FUJI_BASE),
    "fuji_superia_xtra_400": _RebateSpec(top_label="FUJI  SUPERIA 400", **_FUJI_BASE),
    "fuji_c200": _RebateSpec(top_label="FUJI  C200", **_FUJI_BASE),
    "kodak_portra_160": _RebateSpec(top_label="KODAK PORTRA 160", **_KODAK_STILL_BASE),
    "kodak_portra_400": _RebateSpec(top_label="KODAK PORTRA 400", **_KODAK_STILL_BASE),
    "kodak_portra_800": _RebateSpec(top_label="KODAK PORTRA 800", **_KODAK_STILL_BASE),
    "kodak_ektar_100": _RebateSpec(top_label="KODAK EKTAR 100", **_KODAK_STILL_BASE),
    "kodak_ektachrome_e100": _RebateSpec(top_label="KODAK E100", **_KODAK_STILL_BASE),
    "kodak_gold_200": _RebateSpec(top_label="KODAK GOLD 200", **_KODAK_STILL_BASE),
    "kodak_ultramax_400": _RebateSpec(top_label="KODAK ULTRAMAX 400", **_KODAK_STILL_BASE),
    "kodak_aerocolor_iv_2460": _RebateSpec(top_label="KODAK 2460", **_KODAK_STILL_BASE),
    "kodak_vision3_50d": _RebateSpec(top_label="EASTMAN 5203", keykode_prefix="KJ 14", **_KODAK_CINE_BASE),
    "kodak_vision3_250d": _RebateSpec(top_label="EASTMAN 5207", keykode_prefix="KJ 27", **_KODAK_CINE_BASE),
    "kodak_vision3_200t": _RebateSpec(top_label="KODAK 5213", keykode_prefix="KJ 13", **_KODAK_CINE_BASE),
    "kodak_vision3_500t": _RebateSpec(top_label="KODAK 5219", keykode_prefix="KJ 19", **_KODAK_CINE_BASE),
    "ilford_hp5_plus": _RebateSpec(top_label="ILFORD HP5 PLUS", arrow="hollow", **_BW_BASE),
    "ilford_fp4_plus": _RebateSpec(top_label="ILFORD FP4 PLUS", arrow="hollow", **_BW_BASE),
    "ilford_delta_3200": _RebateSpec(top_label="ILFORD DELTA 3200", arrow="hollow", **_BW_BASE),
    "kodak_trix_400": _RebateSpec(top_label="KODAK 400TX", arrow="solid", **_BW_BASE),
    "kodak_tmax_100": _RebateSpec(top_label="KODAK 100TMX", arrow="solid", **_BW_BASE),
    "kodak_double_x_5222": _RebateSpec(top_label="EASTMAN 5222", arrow="solid", **_BW_BASE),
    "fuji_acros_100_ii": _RebateSpec(top_label="FUJI ACROS 100 II", arrow="hollow", **_BW_BASE),
    "cinestill_800t": _RebateSpec(
        family="cinestill", rgb=(214, 124, 62), top_label="CINESTILL 800T", arrow="solid", use_sans=False
    ),
    "cinestill_50d": _RebateSpec(
        family="cinestill", rgb=(214, 124, 62), top_label="CINESTILL 50D", arrow="solid", use_sans=False
    ),
    "cinestill_400d": _RebateSpec(
        family="cinestill", rgb=(214, 124, 62), top_label="CINESTILL 400D", arrow="solid", use_sans=False
    ),
    "harman_phoenix_200": _RebateSpec(
        family="harman", rgb=(200, 106, 66), top_label="HARMAN PHOENIX 200", arrow="hollow", use_sans=True
    ),
    "unexposed_black": _RebateSpec(
        family="unexposed", rgb=(110, 106, 99), top_label="SAFETY FILM", arrow="hollow", use_sans=False
    ),
}


@functools.lru_cache(maxsize=1)
def _srgb_icc_bytes() -> bytes:
    profile = ImageCms.createProfile("sRGB")
    return ImageCms.ImageCmsProfile(profile).tobytes()


def _load_font(
    size: int,
    *,
    cjk: bool = False,
    bold: bool = False,
    serif: bool = False,
    sans: bool = False,
) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates: list[str] = []
    if cjk:
        candidates.extend(
            [
                "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
                "/usr/share/fonts/wqy-microhei/wqy-microhei.ttc",
                "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
                "/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc",
                "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
            ]
        )
    if serif:
        candidates.extend(
            [
                "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
                "/usr/share/fonts/dejavu-serif-fonts/DejaVuSerif-Bold.ttf",
            ]
        )
    if sans:
        if bold:
            candidates.extend(
                [
                    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                    "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans-Bold.ttf",
                    "/usr/share/fonts/google-carlito-fonts/Carlito-Bold.ttf",
                    "/usr/share/fonts/abattis-cantarell-fonts/Cantarell-Bold.otf",
                    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
                    "/usr/share/fonts/dejavu-sans-mono-fonts/DejaVuSansMono-Bold.ttf",
                ]
            )
        else:
            candidates.extend(
                [
                    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
                    "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf",
                    "/usr/share/fonts/google-carlito-fonts/Carlito-Regular.ttf",
                    "/usr/share/fonts/abattis-cantarell-fonts/Cantarell-Regular.otf",
                ]
            )
    elif bold:
        candidates.extend(
            [
                "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
                "/usr/share/fonts/dejavu-sans-mono-fonts/DejaVuSansMono-Bold.ttf",
                "/usr/share/fonts/liberation-mono-fonts/LiberationMono-Bold.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans-Bold.ttf",
            ]
        )
    else:
        candidates.extend(
            [
                "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
                "/usr/share/fonts/dejavu-sans-mono-fonts/DejaVuSansMono.ttf",
                "/usr/share/fonts/liberation-mono-fonts/LiberationMono-Regular.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
                "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf",
                "/usr/share/fonts/abattis-cantarell-fonts/Cantarell-Regular.otf",
            ]
        )

    for candidate in candidates:
        if Path(candidate).is_file():
            try:
                return ImageFont.truetype(candidate, size)
            except OSError:
                continue
    return ImageFont.load_default()


def _lerp_stop(
    d: float,
    s0: tuple[tuple[float, float, float], float],
    s1: tuple[tuple[float, float, float], float],
    s2: tuple[tuple[float, float, float], float],
) -> tuple[tuple[float, float, float], float]:
    if d <= 0.58:
        t = d / 0.58
        c0, a0 = s0
        c1, a1 = s1
    else:
        t = min(1.0, (d - 0.58) / 0.42)
        c0, a0 = s1
        c1, a1 = s2
    return (
        (
            c0[0] + (c1[0] - c0[0]) * t,
            c0[1] + (c1[1] - c0[1]) * t,
            c0[2] + (c1[2] - c0[2]) * t,
        ),
        a0 + (a1 - a0) * t,
    )


@functools.lru_cache(maxsize=2)
def _build_d50_sleeve_plate(width: int, height: int, *, is_reversal: bool) -> Image.Image:
    """Build PrintFile 35-6B translucent acrylic backlit plate matching .lightbox-plate CSS."""
    gw, gh = 160, 200
    low_res = Image.new("RGB", (gw, gh))
    px = low_res.load()
    assert px is not None

    if is_reversal:
        base_rgb = (37.0, 36.0, 34.0)
        stops = (
            ((244.0, 245.0, 242.0), 0.28),
            ((210.0, 212.0, 208.0), 0.18),
            ((168.0, 170.0, 166.0), 0.12),
        )
        rx = 0.88 * gw
        ry = 0.80 * gh
        glow_rgb = (248.0, 250.0, 245.0)
        glow_max_a = 0.11
    else:
        base_rgb = (30.0, 29.0, 27.0)
        stops = (
            ((232.0, 230.0, 224.0), 0.22),
            ((196.0, 194.0, 188.0), 0.14),
            ((152.0, 150.0, 145.0), 0.09),
        )
        rx = 0.86 * gw
        ry = 0.78 * gh
        glow_rgb = (244.0, 242.0, 236.0)
        glow_max_a = 0.08

    cx = 0.54 * gw
    cy = 0.48 * gh

    for y in range(gh):
        dy = (y - cy) / ry
        edge_y = min(y / 5.0, (gh - 1 - y) / 5.0)
        for x in range(gw):
            dx = (x - cx) / rx
            d = min(1.0, math.hypot(dx, dy))
            over_c, alpha = _lerp_stop(d, *stops)
            r = base_rgb[0] * (1.0 - alpha) + over_c[0] * alpha
            g = base_rgb[1] * (1.0 - alpha) + over_c[1] * alpha
            b = base_rgb[2] * (1.0 - alpha) + over_c[2] * alpha

            edge_dist = min(min(x / 5.0, (gw - 1 - x) / 5.0), edge_y)
            if edge_dist < 1.0:
                ga = glow_max_a * ((1.0 - edge_dist) ** 1.6)
                r = r * (1.0 - ga) + glow_rgb[0] * ga
                g = g * (1.0 - ga) + glow_rgb[1] * ga
                b = b * (1.0 - ga) + glow_rgb[2] * ga

            px[x, y] = (int(r), int(g), int(b))

    return low_res.resize((width, height), Image.Resampling.BICUBIC)


def _process_label(stock_id: str) -> str:
    meta = STOCK_CATALOG.get(stock_id)
    if meta is None:
        return "C-41"
    if meta.category == "positive":
        return "E-6"
    if meta.is_bw:
        return "B&W"
    if stock_id.startswith("kodak_vision3_"):
        return "ECN-2"
    return "C-41"


def _get_rebate_spec(stock_id: str | None) -> _RebateSpec:
    if not stock_id:
        return _REBATE_STYLES["unexposed_black"]
    return _REBATE_STYLES.get(stock_id, _REBATE_STYLES["unexposed_black"])


def _frame_stock_id(frame: Frame, roll: Roll) -> str | None:
    if not roll.stock_locked:
        return None
    try:
        parsed = json.loads(frame.params_json)
        if isinstance(parsed, dict) and isinstance(parsed.get("stock"), str) and parsed["stock"]:
            return parsed["stock"]
    except (ValueError, TypeError):
        pass
    return roll.default_stock


def _parse_frame_number_parts(
    frame_number: str | None, fallback_index: int
) -> tuple[str, str, str, int]:
    """Mirror frontend parseFrameNumberParts -> (plain, half, main, numeric)."""
    raw = (frame_number or "").strip().upper()
    m = _FRAME_NUM_RE.match(raw)
    if m:
        num = max(0, int(m.group(1)))
        padded = f"{num:02d}"
        suffix = m.group(2) or "A"
        return padded, f"{padded}{suffix}", f"{padded}{suffix}", num
    safe_num = max(1, fallback_index)
    padded = f"{safe_num:02d}"
    label = raw or f"{padded}A"
    return padded, label, label, safe_num


def _format_recipe_short(roll: Roll) -> str:
    if not roll.stock_locked:
        return "UNEXPOSED"
    meta = STOCK_CATALOG.get(roll.default_stock)
    name = meta.short_name.upper() if meta else roll.default_stock.upper()
    proc = _process_label(roll.default_stock)
    if meta and not meta.supports_overexposure_rating and not meta.supports_push_process:
        return f"{name} · {proc}"
    rating = (
        "+2/3 EI"
        if roll.exposure_rating == "over_2_3"
        else "+1 EI"
        if roll.exposure_rating == "over_1"
        else "BOX"
    )
    push = (
        " · PUSH +1"
        if roll.process_mode == "push_1"
        else " · PUSH +2"
        if roll.process_mode == "push_2"
        else ""
    )
    return f"{name} · {proc} · {rating}{push}"


def _format_date_span(roll: Roll) -> str:
    dts = sorted(
        dt
        for dt in (parse_exif_datetime(f.captured_at) for f in roll.frames)
        if dt is not None
    )
    if not dts:
        return roll.created_at.strftime("%Y.%m.%d")
    first = dts[0]
    last = dts[-1]
    if first.date() == last.date():
        return first.strftime("%Y.%m.%d")
    if first.year == last.year:
        return f"{first.strftime('%Y.%m.%d')}–{last.strftime('%m.%d')}"
    return f"{first.strftime('%Y.%m.%d')}–{last.strftime('%Y.%m.%d')}"


def _draw_rebate_arrow(
    draw: ImageDraw.ImageDraw,
    x: int,
    cy: int,
    size: int,
    color: tuple[int, int, int],
    *,
    filled: bool,
) -> None:
    """Draw a crisp right-pointing 35mm rebate arrow glyph without relying on font coverage."""
    half_h = size * 0.44
    pts = [(x, cy - half_h), (x + size, float(cy)), (x, cy + half_h)]
    if filled:
        draw.polygon(pts, fill=color)
    else:
        draw.polygon(pts, outline=color, width=2)


def _draw_frame_rebates(
    draw: ImageDraw.ImageDraw,
    spec: _RebateSpec,
    *,
    sx: int,
    sy: int,
    gx0: int,
    gx1: int,
    gate_w: int,
    strip_h: int,
    frame_number: str | None,
    slot_num: int,
    f_sans_top: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    f_mono_top: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    f_sans_num: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    f_mono_num: ImageFont.FreeTypeFont | ImageFont.ImageFont,
) -> None:
    """Render stock-authentic 35mm top/bottom film rebate edge markings."""
    plain, half, main, numeric = _parse_frame_number_parts(frame_number, slot_num)
    f_top = f_sans_top if spec.use_sans else f_mono_top
    f_num = f_sans_num if spec.use_sans else f_mono_num
    col = spec.rgb

    # Top rebate row (above top sprockets)
    top_y = sy + 9
    draw.text((gx0 + 4, top_y), spec.top_label, fill=col, font=f_top)
    if spec.family == "kodak_still":
        mb = draw.textbbox((0, 0), main, font=f_top)
        draw.text((gx1 - 4 - (mb[2] - mb[0]), top_y), main, fill=col, font=f_top)
    elif spec.show_keykode:
        kk = f"{spec.keykode_prefix} {1000 + numeric * 15:04d}+00"
        kb = draw.textbbox((0, 0), kk, font=f_top)
        draw.text((gx1 - 4 - (kb[2] - kb[0]), top_y), kk, fill=col, font=f_top)

    # Bottom rebate row (below bottom sprockets)
    bot_y = sy + strip_h - 35
    ref_box = draw.textbbox((0, 0), "01A", font=f_num)
    num_cy = round(bot_y + (ref_box[1] + ref_box[3]) / 2.0)
    arrow_w = 13
    arrow_gap = 6

    if spec.family == "fuji" and spec.show_half_frame:
        pb = draw.textbbox((0, 0), plain, font=f_num)
        px = round(gx0 + gate_w * 0.28 - (pb[2] - pb[0]) / 2.0)
        draw.text((px, bot_y), plain, fill=col, font=f_num)

        hb = draw.textbbox((0, 0), half, font=f_num)
        hw = arrow_w + arrow_gap + (hb[2] - hb[0])
        hx = round(gx0 + gate_w * 0.72 - hw / 2.0)
        _draw_rebate_arrow(draw, hx, num_cy, arrow_w, col, filled=False)
        draw.text((hx + arrow_w + arrow_gap, bot_y), half, fill=col, font=f_num)
        return

    if spec.family == "kodak_cine":
        mb = draw.textbbox((0, 0), main, font=f_num)
        mx = sx + (gx0 - sx) + (gate_w - (mb[2] - mb[0])) // 2
        draw.text((mx, bot_y), main, fill=col, font=f_num)
        dot_x = mx + (mb[2] - mb[0]) + 10
        draw.rectangle([dot_x, num_cy - 3, dot_x + 6, num_cy + 3], fill=col)
        return

    has_arrow = spec.arrow in {"solid", "hollow"}
    mb = draw.textbbox((0, 0), main, font=f_num)
    total_w = (arrow_w + arrow_gap if has_arrow else 0) + (mb[2] - mb[0])
    mx = gx0 + (gate_w - total_w) // 2
    if has_arrow:
        _draw_rebate_arrow(draw, mx, num_cy, arrow_w, col, filled=(spec.arrow == "solid"))
        mx += arrow_w + arrow_gap
    draw.text((mx, bot_y), main, fill=col, font=f_num)

    if spec.show_sparse_dx:
        tick_x0 = gx1 - 54
        for idx, th in enumerate((10, 6, 10, 6)):
            tx = tick_x0 + idx * 10
            draw.rectangle([tx, bot_y + 14 - th, tx + 3, bot_y + 14], fill=col)


def _sample_cubic_bezier(
    p0: tuple[float, float],
    p1: tuple[float, float],
    p2: tuple[float, float],
    p3: tuple[float, float],
    steps: int = 24,
) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    for i in range(steps + 1):
        t = i / steps
        u = 1.0 - t
        x = (u**3) * p0[0] + 3 * (u**2) * t * p1[0] + 3 * u * (t**2) * p2[0] + (t**3) * p3[0]
        y = (u**3) * p0[1] + 3 * (u**2) * t * p1[1] + 3 * u * (t**2) * p2[1] + (t**3) * p3[1]
        pts.append((x, y))
    return pts


def _draw_china_red_crayon_slash(
    overlay_draw: ImageDraw.ImageDraw, gx0: int, gy0: int, gate_w: int, gate_h: int
) -> None:
    """Draw curved wax-crayon China Red slash mapped from ChinaRedSlash.tsx (viewBox 240x160)."""
    sx = gate_w / 240.0
    sy = gate_h / 160.0

    def map_pt(vx: float, vy: float) -> tuple[float, float]:
        return (gx0 + vx * sx, gy0 + vy * sy)

    main_pts = _sample_cubic_bezier(
        map_pt(28, 136), map_pt(72, 104), map_pt(150, 52), map_pt(214, 22)
    )
    overlay_draw.line(main_pts, fill=(*_CHINA_RED_RGB, 240), width=18, joint="curve")
    for pt in (main_pts[0], main_pts[-1]):
        overlay_draw.ellipse([pt[0] - 9, pt[1] - 9, pt[0] + 9, pt[1] + 9], fill=(*_CHINA_RED_RGB, 240))

    hi_pts = _sample_cubic_bezier(
        map_pt(34, 132), map_pt(84, 96), map_pt(152, 54), map_pt(208, 28)
    )
    overlay_draw.line(hi_pts, fill=(*_CHINA_RED_HIGHLIGHT_RGB, 132), width=5, joint="curve")


def _contact_sheet_fingerprint(roll: Roll, *, marks: bool) -> str:
    payload_parts = [
        _TEMPLATE_VERSION,
        roll.title,
        roll.default_stock,
        "1" if roll.stock_locked else "0",
        roll.exposure_rating,
        roll.process_mode,
        "m1" if marks else "m0",
    ]
    for f in sorted(roll.frames, key=lambda x: x.frame_index):
        payload_parts.append(
            f"{f.frame_index}:{f.frame_number}:{f.render_generation}:{int(f.selected_for_print)}:"
            f"{_frame_stock_id(f, roll) or ''}:{f.contact_relpath or ''}:{f.latent_relpath or ''}"
        )
    digest = hashlib.sha256("|".join(payload_parts).encode("utf-8")).hexdigest()
    return digest[:12]


def render_contact_sheet_bytes(
    roll: Roll,
    data_root: Path,
    *,
    marks: bool = True,
) -> bytes:
    """Render a 3200x4000 (4:5) PrintFile 35-6B contact sheet JPEG matching the UI sleeve."""
    meta = STOCK_CATALOG.get(roll.default_stock)
    is_reversal = bool(roll.stock_locked and meta and meta.category == "positive")

    canvas = Image.new("RGB", (SHEET_WIDTH, SHEET_HEIGHT), _DESK_BG_RGB)

    sheet_x0, sheet_y0 = 42, 42
    sheet_x1, sheet_y1 = SHEET_WIDTH - 42, SHEET_HEIGHT - 42
    sheet_w = sheet_x1 - sheet_x0
    sheet_h = sheet_y1 - sheet_y0

    # D50 backlit PrintFile sleeve plate matching .lightbox-plate CSS
    plate = _build_d50_sleeve_plate(sheet_w, sheet_h, is_reversal=is_reversal).convert("RGBA")
    overlay = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
    odraw = ImageDraw.Draw(overlay)

    margin_w = 132
    odraw.rectangle([0, 0, margin_w, sheet_h], fill=(238, 236, 230, 16))
    odraw.line([(margin_w, 0), (margin_w, sheet_h)], fill=(234, 227, 210, 42), width=2)
    odraw.rectangle([0, 0, sheet_w - 1, sheet_h - 1], outline=(238, 236, 228, 68), width=3)

    plate = Image.alpha_composite(plate, overlay).convert("RGB")
    canvas.paste(plate, (sheet_x0, sheet_y0))
    plate.close()
    overlay.close()

    draw = ImageDraw.Draw(canvas)

    # 7 binder punch holes (2 + 3 + 2 grouping) matching .printfile-punch-margin
    hole_ys = (
        sheet_y0 + 105,
        sheet_y0 + 215,
        sheet_y0 + 1050,
        sheet_y0 + 1958,
        sheet_y0 + 2866,
        sheet_y1 - 215,
        sheet_y1 - 105,
    )
    hole_cx = sheet_x0 + margin_w // 2
    hole_r = 22
    for hy in hole_ys:
        draw.ellipse(
            [hole_cx - hole_r, hy - hole_r, hole_cx + hole_r, hy + hole_r],
            fill=_PUNCH_HOLE_RGB,
            outline=_PUNCH_RIM_RGB,
            width=2,
        )

    body_x0 = sheet_x0 + margin_w + 34  # 208
    body_x1 = sheet_x1 - 34  # 3124
    body_w = body_x1 - body_x0  # 2916

    # Compact 2-row authentic PrintFile 35-6B silkscreen header (matches 05_contact_sheet.png)
    f_logo = _load_font(44, serif=True, bold=True)
    f_logo_sub = _load_font(18, bold=True, sans=True)
    f_note = _load_font(21, bold=False)
    f_style = _load_font(26, bold=True)
    has_non_ascii = any(ord(ch) > 127 for ch in roll.title)
    f_assign = _load_font(23, cjk=has_non_ascii, bold=True)
    f_meta = _load_font(22, bold=False)

    draw.text((body_x0, sheet_y0 + 30), "Print File®", fill=_TEXT_LOGO_RGB, font=f_logo)
    draw.text((body_x0, sheet_y0 + 82), "ARCHIVAL PRESERVERS", fill=_TEXT_SUB_RGB, font=f_logo_sub)

    emulsion_note = "INSERT EMULSION SIDE DOWN"
    eb = draw.textbbox((0, 0), emulsion_note, font=f_note)
    draw.text(
        (body_x0 + (body_w - (eb[2] - eb[0])) // 2, sheet_y0 + 44),
        emulsion_note,
        fill=_TEXT_MUTED_RGB,
        font=f_note,
    )

    style_note = "STYLE NO. 35-6B"
    sb = draw.textbbox((0, 0), style_note, font=f_style)
    draw.text(
        (body_x1 - (sb[2] - sb[0]), sheet_y0 + 40),
        style_note,
        fill=_STYLE_NO_RGB,
        font=f_style,
    )

    # Row 2: DATE · ASSIGNMENT · FILE NO
    row2_y = sheet_y0 + 124
    date_lbl = "DATE: "
    date_val = _format_date_span(roll)
    dlb = draw.textbbox((0, 0), date_lbl, font=f_meta)
    draw.text((body_x0, row2_y), date_lbl, fill=_TEXT_LABEL_RGB, font=f_meta)
    draw.text((body_x0 + (dlb[2] - dlb[0]), row2_y), date_val, fill=_TEXT_SUB_RGB, font=f_meta)

    assign_lbl = "ASSIGNMENT: "
    assign_val = f"{roll.title}  ·  {_format_recipe_short(roll)}"
    alb = draw.textbbox((0, 0), assign_lbl, font=f_meta)
    avb = draw.textbbox((0, 0), assign_val, font=f_assign)
    total_aw = (alb[2] - alb[0]) + (avb[2] - avb[0])
    ax = body_x0 + (body_w - total_aw) // 2
    draw.text((ax, row2_y), assign_lbl, fill=_TEXT_LABEL_RGB, font=f_meta)
    draw.text((ax + (alb[2] - alb[0]), row2_y - 1), assign_val, fill=_TEXT_LOGO_RGB, font=f_assign)

    file_lbl = "FILE NO: "
    file_val = f"{len(roll.frames)}/36"
    flb = draw.textbbox((0, 0), file_lbl, font=f_meta)
    fvb = draw.textbbox((0, 0), file_val, font=f_meta)
    total_fw = (flb[2] - flb[0]) + (fvb[2] - fvb[0])
    fx = body_x1 - total_fw
    draw.text((fx, row2_y), file_lbl, fill=_TEXT_LABEL_RGB, font=f_meta)
    draw.text((fx + (flb[2] - flb[0]), row2_y), file_val, fill=_TEXT_SUB_RGB, font=f_meta)

    header_div_y = sheet_y0 + 178
    draw.line([(body_x0, header_div_y), (body_x1, header_div_y)], fill=(94, 91, 84), width=2)

    # Preload crisp legible rebate fonts
    f_sans_top = _load_font(22, bold=True, sans=True)
    f_mono_top = _load_font(22, bold=True, sans=False)
    f_sans_num = _load_font(24, bold=True, sans=True)
    f_mono_num = _load_font(24, bold=True, sans=False)

    # 6 horizontal pocket trays (all 6 trays drawn, empty slots as recessed #11100e bays)
    by_index: dict[int, Frame] = {f.frame_index: f for f in roll.frames}
    max_idx = max(by_index.keys(), default=0)
    perf_rgb = _PERF_REV_RGB if is_reversal else _PERF_NEG_RGB

    strip_pad_x = 12
    slot_w = (body_w - 2 * strip_pad_x) // 6  # 482
    track_w = 6 * slot_w + 2 * strip_pad_x  # 2916
    strip_h = 472
    row_pitch = 594
    start_y = header_div_y + 72  # 292; row 5 bottom = 3734

    gate_w = 456
    gate_h = 304  # exact 3:2
    gate_dx = (slot_w - gate_w) // 2  # 13
    gate_dy = (strip_h - gate_h) // 2  # 84

    perf_w = 22
    perf_h = 28
    perf_pitch = slot_w / 8.0
    perf_top_y = 40
    perf_bot_y = strip_h - perf_top_y - perf_h  # 404

    rgba_canvas = canvas.convert("RGBA")
    od = ImageDraw.Draw(rgba_canvas)

    # Pass 1: heat-seal double seams + tray shadows in RGBA
    for row in range(6):
        sy = start_y + row * row_pitch
        if row > 0:
            seam_y = sy - (row_pitch - strip_h) // 2
            od.line([(body_x0 - 24, seam_y - 2), (body_x1 + 24, seam_y - 2)], fill=(0, 0, 0, 145), width=3)
            od.line([(body_x0 - 24, seam_y + 1), (body_x1 + 24, seam_y + 1)], fill=(234, 227, 210, 22), width=2)
            od.line([(body_x0 - 24, seam_y + 4), (body_x1 + 24, seam_y + 4)], fill=(0, 0, 0, 130), width=3)

        od.rounded_rectangle(
            [body_x0 - 4, sy + 8, body_x0 + track_w + 4, sy + strip_h + 18],
            radius=10,
            fill=(0, 0, 0, 110),
        )
        od.rounded_rectangle(
            [body_x0 - 1, sy + 4, body_x0 + track_w + 1, sy + strip_h + 12],
            radius=9,
            fill=(0, 0, 0, 165),
        )

    canvas = rgba_canvas.convert("RGB")
    rgba_canvas.close()
    draw = ImageDraw.Draw(canvas)

    # Pass 2: render all 6 #090909 pocket trays, empty/cutout bays, sprockets, rebates & frames
    culled_slash_boxes: list[tuple[int, int, int, int]] = []
    populated_rows_y: list[int] = []

    for row in range(6):
        sy = start_y + row * row_pitch
        draw.rounded_rectangle(
            [body_x0, sy, body_x0 + track_w, sy + strip_h],
            radius=8,
            fill=_STRIP_BODY_RGB,
        )
        row_populated = any((row * 6 + col + 1) <= max_idx for col in range(6))
        if row_populated:
            populated_rows_y.append(sy)

        for col in range(6):
            slot_num = row * 6 + col + 1
            sx = body_x0 + strip_pad_x + col * slot_w
            gx0 = sx + gate_dx
            gy0 = sy + gate_dy
            gx1 = gx0 + gate_w
            gy1 = gy0 + gate_h

            frame = by_index.get(slot_num)
            is_cutout = frame is None and slot_num < max_idx

            if frame is None and not is_cutout:
                # Recessed empty bay inside the dark pocket tray (no sprockets, no labels)
                draw.rectangle(
                    [gx0, gy0, gx1, gy1],
                    fill=_EMPTY_BAY_RGB,
                    outline=_EMPTY_BAY_BORDER_RGB,
                    width=2,
                )
                draw.line([(gx0 + 2, gy0 + 2), (gx1 - 2, gy0 + 2)], fill=_EMPTY_BAY_SHADOW_RGB, width=3)
                draw.line([(gx0 + 2, gy0 + 2), (gx0 + 2, gy1 - 2)], fill=_EMPTY_BAY_SHADOW_RGB, width=3)
                continue

            # Backlit translucent ISO 1007 KS sprockets (8 per exposed/cutout slot, top & bottom)
            for p_idx in range(8):
                px_hole = round(sx + (p_idx + 0.5) * perf_pitch - perf_w / 2.0)
                draw.rounded_rectangle(
                    [px_hole, sy + perf_top_y, px_hole + perf_w, sy + perf_top_y + perf_h],
                    radius=5,
                    fill=perf_rgb,
                )
                draw.rounded_rectangle(
                    [px_hole, sy + perf_bot_y, px_hole + perf_w, sy + perf_bot_y + perf_h],
                    radius=5,
                    fill=perf_rgb,
                )

            if is_cutout or frame is None:
                draw.rectangle(
                    [gx0, gy0, gx1, gy1],
                    fill=_CUT_APERTURE_RGB,
                    outline=_CUT_BORDER_RGB,
                    width=2,
                )
                continue

            # Authentic stock-specific rebate edge marks & mobile-legible frame numbers
            spec = _get_rebate_spec(_frame_stock_id(frame, roll))
            _draw_frame_rebates(
                draw,
                spec,
                sx=sx,
                sy=sy,
                gx0=gx0,
                gx1=gx1,
                gate_w=gate_w,
                strip_h=strip_h,
                frame_number=frame.frame_number,
                slot_num=slot_num,
                f_sans_top=f_sans_top,
                f_mono_top=f_mono_top,
                f_sans_num=f_sans_num,
                f_mono_num=f_mono_num,
            )

            # Load contact (preferred) or latent image at full brightness
            rel = frame.contact_relpath or frame.latent_relpath
            src_path = (data_root / rel) if rel else None
            fitted: Image.Image | None = None
            if src_path is not None and src_path.is_file():
                try:
                    with Image.open(src_path) as raw_img:
                        oriented = ImageOps.exif_transpose(raw_img).convert("RGB")
                        if oriented.height > oriented.width:
                            oriented = oriented.transpose(Image.Transpose.ROTATE_90)
                        fitted = ImageOps.fit(
                            oriented,
                            (gate_w, gate_h),
                            method=Image.Resampling.LANCZOS,
                        )
                except Exception as exc:
                    logger.warning("Contact sheet failed reading frame %s: %s", frame.id, exc)
                    fitted = None

            if fitted is not None:
                if marks and not frame.selected_for_print:
                    fitted = ImageEnhance.Color(fitted).enhance(0.20)
                    fitted = ImageEnhance.Brightness(fitted).enhance(0.35)
                canvas.paste(fitted, (gx0, gy0))
                fitted.close()
            else:
                draw.rectangle([gx0, gy0, gx1, gy1], fill=(24, 22, 20))

            # Defer CRAYON slash stroke to RGBA overlay pass for clean anti-aliased Bezier stroke
            if marks and not frame.selected_for_print:
                culled_slash_boxes.append((gx0, gy0, gate_w, gate_h))

    # Pass 3: composite translucent polypropylene pocket sheen + China Red wax-crayon slashes
    if populated_rows_y or culled_slash_boxes:
        overlay_full = Image.new("RGBA", (SHEET_WIDTH, SHEET_HEIGHT), (0, 0, 0, 0))
        od_full = ImageDraw.Draw(overlay_full)

        # Build reusable 1px-wide pocket gloss sheen strip once per render
        sheen_strip = Image.new("RGBA", (1, strip_h), (0, 0, 0, 0))
        spx = sheen_strip.load()
        assert spx is not None
        for dy in range(strip_h):
            t = dy / float(strip_h)
            if t < 0.14:
                a = int(5 + (14 - 5) * (t / 0.14))
                spx[0, dy] = (255, 252, 245, a)
            elif t < 0.32:
                a = int(14 * (1.0 - (t - 0.14) / 0.18))
                spx[0, dy] = (255, 252, 245, a)
            elif t > 0.90:
                a = int(56 * ((t - 0.90) / 0.10))
                spx[0, dy] = (0, 0, 0, a)
        sheen_band = sheen_strip.resize((track_w, strip_h), Image.Resampling.BILINEAR)
        sheen_strip.close()

        for sy in populated_rows_y:
            overlay_full.paste(sheen_band, (body_x0, sy))
        sheen_band.close()

        for gx0, gy0, gw_box, gh_box in culled_slash_boxes:
            _draw_china_red_crayon_slash(od_full, gx0, gy0, gw_box, gh_box)

        composited = Image.alpha_composite(canvas.convert("RGBA"), overlay_full)
        overlay_full.close()
        canvas.close()
        canvas = composited.convert("RGB")
        composited.close()

    buf = io.BytesIO()
    canvas.save(
        buf,
        format="JPEG",
        quality=93,
        subsampling=0,
        optimize=True,
        icc_profile=_srgb_icc_bytes(),
    )
    return buf.getvalue()


def _earliest_exif_timestamp_minus_1s(roll: Roll) -> str | None:
    dts = [
        dt
        for dt in (parse_exif_datetime(f.captured_at) for f in roll.frames)
        if dt is not None
    ]
    base_dt = min(dts) if dts else roll.created_at
    if base_dt is None:
        return None
    return (base_dt - timedelta(seconds=1)).strftime("%Y:%m:%d %H:%M:%S")


def ensure_roll_contact_sheet(
    roll: Roll,
    data_root: Path,
    *,
    marks: bool = True,
    exif_runner: ExifRunner | None = None,
) -> tuple[Path, bool]:
    """Generate or serve disk-cached PrintFile 35-6B contact sheet JPEG."""
    fp = _contact_sheet_fingerprint(roll, marks=marks)
    mark_tag = "m1" if marks else "m0"
    contact_dir = data_root / "rolls" / roll.slug / "contact"
    contact_dir.mkdir(parents=True, exist_ok=True)
    target = contact_dir / f"_contact_sheet_{mark_tag}_{fp}.jpg"
    if target.is_file() and target.stat().st_size > 0:
        return target, True

    jpg_bytes = render_contact_sheet_bytes(roll, data_root, marks=marks)
    tmp = contact_dir / f".tmp_{target.name}"
    tmp.write_bytes(jpg_bytes)
    stamp_contact_sheet_exif(
        tmp,
        _earliest_exif_timestamp_minus_1s(roll),
        roll.title,
        _format_recipe_short(roll),
        runner=exif_runner,
    )
    for stale in contact_dir.glob(f"_contact_sheet_{mark_tag}_*.jpg"):
        if stale != target:
            stale.unlink(missing_ok=True)
    tmp.replace(target)
    return target, False
