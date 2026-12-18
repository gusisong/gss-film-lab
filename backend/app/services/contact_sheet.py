"""Local Pillow PrintFile 35-6B D50-backlit contact sheet generator (zero GPU cost)."""

from __future__ import annotations

import functools
import hashlib
import io
import logging
import math
from collections import Counter
from pathlib import Path

from PIL import Image, ImageCms, ImageDraw, ImageEnhance, ImageFont, ImageOps

from app.models import Frame, Roll
from app.schemas import STOCK_CATALOG
from app.serializers import parse_exif_datetime

logger = logging.getLogger(__name__)

SHEET_WIDTH = 3200
SHEET_HEIGHT = 4000  # 4:5 archival sheet proportion
_TEMPLATE_VERSION = "v2-d50-crayon"

_DESK_BG_RGB = (18, 17, 15)  # #12110F darkroom tabletop
_PUNCH_HOLE_RGB = (18, 17, 15)
_PUNCH_RIM_RGB = (108, 105, 98)
_SLEEVE_BORDER_RGB = (96, 94, 88)
_MARGIN_DIVIDER_RGB = (82, 79, 72)

_TEXT_IVORY_RGB = (224, 219, 208)
_TEXT_SUB_RGB = (184, 178, 166)
_TEXT_MUTED_RGB = (156, 150, 140)
_ACCENT_CHAMPAGNE_RGB = (214, 194, 158)
_CHINA_RED_RGB = (201, 59, 43)

_STRIP_BODY_RGB = (9, 9, 9)
_PERF_NEG_RGB = (84, 86, 90)
_PERF_REV_RGB = (114, 117, 122)
_EMPTY_BAY_RGB = (24, 23, 21)
_EMPTY_BAY_BORDER_RGB = (46, 44, 40)
_CUT_APERTURE_RGB = (23, 21, 18)
_CUT_BORDER_RGB = (52, 48, 43)


@functools.lru_cache(maxsize=1)
def _srgb_icc_bytes() -> bytes:
    profile = ImageCms.createProfile("sRGB")
    return ImageCms.ImageCmsProfile(profile).tobytes()


def _load_font(
    size: int, *, cjk: bool = False, bold: bool = False, serif: bool = False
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
    if bold:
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


@functools.lru_cache(maxsize=2)
def _build_d50_sleeve_plate(width: int, height: int, *, is_reversal: bool) -> Image.Image:
    """Build elliptical D50 warm-white backlit sleeve plate matching PrintFile 35-6B CSS."""
    gw, gh = 160, 200
    low_res = Image.new("RGB", (gw, gh))
    px = low_res.load()
    assert px is not None

    if is_reversal:
        base_rgb = (37.0, 36.0, 34.0)
        center_rgb = (92.0, 93.0, 91.0)
        edge_rgb = (54.0, 54.0, 52.0)
    else:
        base_rgb = (30.0, 29.0, 27.0)
        center_rgb = (78.0, 76.0, 72.0)
        edge_rgb = (44.0, 43.0, 40.0)

    cx = 0.54 * gw
    cy = 0.48 * gh
    rx = 0.62 * gw
    ry = 0.58 * gh

    for y in range(gh):
        dy = (y - cy) / ry
        for x in range(gw):
            dx = (x - cx) / rx
            d = min(1.0, math.hypot(dx, dy))
            t = (1.0 - d) ** 1.45
            r = base_rgb[0] * 0.25 + (edge_rgb[0] + (center_rgb[0] - edge_rgb[0]) * t) * 0.75
            g = base_rgb[1] * 0.25 + (edge_rgb[1] + (center_rgb[1] - edge_rgb[1]) * t) * 0.75
            b = base_rgb[2] * 0.25 + (edge_rgb[2] + (center_rgb[2] - edge_rgb[2]) * t) * 0.75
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


def _rebate_rgb(roll: Roll) -> tuple[int, int, int]:
    if not roll.stock_locked:
        return (160, 152, 138)
    meta = STOCK_CATALOG.get(roll.default_stock)
    if meta is None:
        return (208, 148, 78)
    if meta.is_bw:
        return (188, 184, 174)
    if meta.brand == "fuji":
        return (214, 172, 84)
    if roll.default_stock.startswith("kodak_vision3_"):
        return (182, 162, 124)
    return (218, 148, 74)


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


def _format_optics(roll: Roll) -> str:
    cams = Counter(f.camera_model.strip() for f in roll.frames if f.camera_model.strip())
    lenses = Counter(
        (f.lens_model or f.lens_code_6bit).strip()
        for f in roll.frames
        if (f.lens_model or f.lens_code_6bit).strip()
    )
    cam = cams.most_common(1)[0][0] if cams else "LEICA M10"
    lens = lenses.most_common(1)[0][0] if lenses else ""
    return f"{cam} · {lens}" if lens else cam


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
            f"{f.frame_index}:{f.render_generation}:{int(f.selected_for_print)}:"
            f"{f.contact_relpath or ''}:{f.latent_relpath or ''}"
        )
    digest = hashlib.sha256("|".join(payload_parts).encode("utf-8")).hexdigest()
    return digest[:12]


def render_contact_sheet_bytes(
    roll: Roll,
    data_root: Path,
    *,
    marks: bool = True,
) -> bytes:
    """Render a 3200x4000 (4:5) D50-backlit PrintFile 35-6B contact sheet JPEG with sRGB ICC."""
    meta = STOCK_CATALOG.get(roll.default_stock)
    is_reversal = bool(roll.stock_locked and meta and meta.category == "positive")

    canvas = Image.new("RGB", (SHEET_WIDTH, SHEET_HEIGHT), _DESK_BG_RGB)

    sheet_x0, sheet_y0 = 42, 42
    sheet_x1, sheet_y1 = SHEET_WIDTH - 42, SHEET_HEIGHT - 42
    sheet_w = sheet_x1 - sheet_x0
    sheet_h = sheet_y1 - sheet_y0

    # D50 warm-white backlit PrintFile sleeve surface
    plate = _build_d50_sleeve_plate(sheet_w, sheet_h, is_reversal=is_reversal).convert("RGBA")
    overlay = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
    odraw = ImageDraw.Draw(overlay)

    # Frosted left 7-hole binder punch strip
    margin_w = 136
    odraw.rectangle([0, 0, margin_w, sheet_h], fill=(238, 236, 230, 14))
    odraw.line([(margin_w, 0), (margin_w, sheet_h)], fill=(234, 227, 210, 40), width=2)

    # Polypropylene outer border
    odraw.rectangle([0, 0, sheet_w - 1, sheet_h - 1], outline=(238, 236, 228, 72), width=3)

    plate = Image.alpha_composite(plate, overlay).convert("RGB")
    canvas.paste(plate, (sheet_x0, sheet_y0))
    plate.close()
    overlay.close()

    draw = ImageDraw.Draw(canvas)

    # 7 binder punch holes (2 + 3 + 2 grouping)
    hole_ys = (
        sheet_y0 + 210,
        sheet_y0 + 340,
        sheet_y0 + 1480,
        sheet_y0 + 1958,
        sheet_y0 + 2436,
        sheet_y0 + 3576,
        sheet_y0 + 3706,
    )
    hole_cx = sheet_x0 + margin_w // 2
    hole_r = 26
    for hy in hole_ys:
        draw.ellipse(
            [hole_cx - hole_r, hy - hole_r, hole_cx + hole_r, hy + hole_r],
            fill=_PUNCH_HOLE_RGB,
            outline=_PUNCH_RIM_RGB,
            width=3,
        )

    body_x0 = sheet_x0 + margin_w + 36
    body_x1 = sheet_x1 - 36
    body_w = body_x1 - body_x0  # 2908

    # Compact authentic PrintFile 35-6B silkscreen memo header (matches UI 05_contact_sheet.png)
    f_logo = _load_font(42, serif=True, bold=True)
    f_logo_sub = _load_font(19, bold=True)
    f_small = _load_font(20, bold=False)
    f_small_bold = _load_font(24, bold=True)
    has_non_ascii = any(ord(ch) > 127 for ch in roll.title)
    f_assign = _load_font(24, cjk=has_non_ascii, bold=True)
    f_meta = _load_font(21, bold=False)
    f_rebate = _load_font(15, bold=True)

    # Header row 1
    draw.text((body_x0, sheet_y0 + 34), "Print File®", fill=_TEXT_IVORY_RGB, font=f_logo)
    draw.text((body_x0, sheet_y0 + 82), "ARCHIVAL PRESERVERS", fill=_TEXT_MUTED_RGB, font=f_logo_sub)

    emulsion_note = "INSERT EMULSION SIDE DOWN"
    eb = draw.textbbox((0, 0), emulsion_note, font=f_small)
    draw.text(
        (body_x0 + (body_w - (eb[2] - eb[0])) // 2, sheet_y0 + 48),
        emulsion_note,
        fill=_TEXT_MUTED_RGB,
        font=f_small,
    )

    style_note = "STYLE NO. 35-6B"
    sb = draw.textbbox((0, 0), style_note, font=f_small_bold)
    draw.text(
        (body_x1 - (sb[2] - sb[0]), sheet_y0 + 44),
        style_note,
        fill=_TEXT_IVORY_RGB,
        font=f_small_bold,
    )

    # Header row 2: DATE · ASSIGNMENT · EMULSION · FILE NO
    date_txt = f"DATE: {_format_date_span(roll)}"
    draw.text((body_x0, sheet_y0 + 124), date_txt, fill=_TEXT_SUB_RGB, font=f_meta)

    assign_txt = f"ASSIGNMENT: {roll.title}  ·  {_format_recipe_short(roll)}"
    ab = draw.textbbox((0, 0), assign_txt, font=f_assign)
    draw.text(
        (body_x0 + (body_w - (ab[2] - ab[0])) // 2, sheet_y0 + 121),
        assign_txt,
        fill=_TEXT_IVORY_RGB,
        font=f_assign,
    )

    file_txt = f"FILE NO: {len(roll.frames)}/36"
    fb = draw.textbbox((0, 0), file_txt, font=f_meta)
    draw.text((body_x1 - (fb[2] - fb[0]), sheet_y0 + 124), file_txt, fill=_TEXT_SUB_RGB, font=f_meta)

    # Header row 3: subtle optics line + divider
    optics_txt = _format_optics(roll)
    draw.text((body_x0, sheet_y0 + 162), optics_txt, fill=_TEXT_MUTED_RGB, font=f_small)
    header_div_y = sheet_y0 + 198
    draw.line([(body_x0, header_div_y), (body_x1, header_div_y)], fill=(92, 88, 80), width=2)

    # 6 horizontal pocket rows
    by_index: dict[int, Frame] = {f.frame_index: f for f in roll.frames}
    max_idx = max(by_index.keys(), default=0)

    edge_mark = meta.display_name.upper() if (roll.stock_locked and meta) else "UNEXPOSED"
    rebate_col = _rebate_rgb(roll)
    perf_rgb = _PERF_REV_RGB if is_reversal else _PERF_NEG_RGB

    slot_w = body_w // 6  # 484
    strip_h = 446  # 38:35 ISO 1007 strip proportion
    row_pitch = 594
    start_y = header_div_y + 42

    gate_w = 458
    gate_h = 306
    gate_dx = (slot_w - gate_w) // 2  # 13
    gate_dy = (strip_h - gate_h) // 2  # 70

    perf_w = 24
    perf_h = 35
    perf_pitch = slot_w / 8.0
    perf_top_y = 24
    perf_bot_y = strip_h - perf_top_y - perf_h

    for row in range(6):
        sy = start_y + row * row_pitch

        # Heat-seal double seam between pocket rows (dark / pale ridge / dark)
        if row > 0:
            seam_y = sy - (row_pitch - strip_h) // 2
            draw.line([(body_x0 - 16, seam_y - 2), (body_x1 + 16, seam_y - 2)], fill=(12, 11, 10), width=3)
            draw.line([(body_x0 - 16, seam_y + 1), (body_x1 + 16, seam_y + 1)], fill=(86, 84, 78), width=2)
            draw.line([(body_x0 - 16, seam_y + 4), (body_x1 + 16, seam_y + 4)], fill=(12, 11, 10), width=3)

        row_has_strip = any(
            (row * 6 + col + 1) <= max_idx for col in range(6)
        )
        if row_has_strip:
            # Subtle shadow beneath the film strip on the D50 sheet
            draw.rectangle(
                [body_x0 - 4, sy + 6, body_x0 + 6 * slot_w + 4, sy + strip_h + 10],
                fill=(10, 9, 8),
            )

        for col in range(6):
            slot_num = row * 6 + col + 1
            sx = body_x0 + col * slot_w
            frame = by_index.get(slot_num)
            is_cutout = frame is None and slot_num < max_idx

            if frame is None and not is_cutout:
                # Recessed translucent empty pocket bay
                draw.rectangle(
                    [sx + 8, sy + 14, sx + slot_w - 8, sy + strip_h - 14],
                    fill=_EMPTY_BAY_RGB,
                    outline=_EMPTY_BAY_BORDER_RGB,
                    width=2,
                )
                continue

            # Deep celluloid strip body
            draw.rectangle([sx, sy, sx + slot_w, sy + strip_h], fill=_STRIP_BODY_RGB)

            # Backlit translucent ISO 1007 KS sprockets (8 per slot, top & bottom)
            for p_idx in range(8):
                px = round(sx + (p_idx + 0.5) * perf_pitch - perf_w / 2.0)
                draw.rounded_rectangle(
                    [px, sy + perf_top_y, px + perf_w, sy + perf_top_y + perf_h],
                    radius=5,
                    fill=perf_rgb,
                )
                draw.rounded_rectangle(
                    [px, sy + perf_bot_y, px + perf_w, sy + perf_bot_y + perf_h],
                    radius=5,
                    fill=perf_rgb,
                )

            # Subtle rebate edge mark & frame number
            if col % 2 == 0:
                draw.text((sx + 16, sy + 4), edge_mark[:24], fill=rebate_col, font=f_rebate)
            fnum_label = frame.frame_number if frame is not None else f"{slot_num:02d}A"
            nb = draw.textbbox((0, 0), fnum_label, font=f_rebate)
            draw.text(
                (sx + (slot_w - (nb[2] - nb[0])) // 2, sy + strip_h - 21),
                fnum_label,
                fill=rebate_col,
                font=f_rebate,
            )

            gx0 = sx + gate_dx
            gy0 = sy + gate_dy
            gx1 = gx0 + gate_w
            gy1 = gy0 + gate_h

            if is_cutout or frame is None:
                draw.rectangle(
                    [gx0, gy0, gx1, gy1],
                    fill=_CUT_APERTURE_RGB,
                    outline=_CUT_BORDER_RGB,
                    width=2,
                )
                continue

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
                    fitted = ImageEnhance.Color(fitted).enhance(0.22)
                    fitted = ImageEnhance.Brightness(fitted).enhance(0.38)
                canvas.paste(fitted, (gx0, gy0))
                fitted.close()
            else:
                draw.rectangle([gx0, gy0, gx1, gy1], fill=(24, 22, 20))

            # CRAYON mode: China Red diagonal grease-pencil slash ONLY on culled frames (no 24M/reticles)
            if marks and not frame.selected_for_print:
                p0 = (gx0 + 26, gy1 - 24)
                p1 = (gx1 - 26, gy0 + 24)
                draw.line([p0, p1], fill=_CHINA_RED_RGB, width=10)
                r_end = 5
                draw.ellipse([p0[0] - r_end, p0[1] - r_end, p0[0] + r_end, p0[1] + r_end], fill=_CHINA_RED_RGB)
                draw.ellipse([p1[0] - r_end, p1[1] - r_end, p1[0] + r_end, p1[1] + r_end], fill=_CHINA_RED_RGB)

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


def ensure_roll_contact_sheet(
    roll: Roll,
    data_root: Path,
    *,
    marks: bool = True,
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
    for stale in contact_dir.glob(f"_contact_sheet_{mark_tag}_*.jpg"):
        if stale != target:
            stale.unlink(missing_ok=True)
    tmp.replace(target)
    return target, False
