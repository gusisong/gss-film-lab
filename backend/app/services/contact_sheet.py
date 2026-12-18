"""Local Pillow PrintFile 35-6B archival contact sheet generator (zero GPU cost)."""

from __future__ import annotations

import functools
import hashlib
import io
import logging
from collections import Counter
from pathlib import Path

from PIL import Image, ImageCms, ImageDraw, ImageEnhance, ImageFont, ImageOps

from app.models import Frame, Roll
from app.schemas import STOCK_CATALOG
from app.serializers import parse_exif_datetime

logger = logging.getLogger(__name__)

SHEET_WIDTH = 3200
SHEET_HEIGHT = 4000  # 4:5 archival sheet proportion

_BG_RGB = (20, 18, 16)
_HOLE_INNER_RGB = (9, 8, 7)
_HOLE_RIM_RGB = (44, 39, 34)
_DIVIDER_RGB = (46, 41, 36)
_TEXT_IVORY_RGB = (234, 227, 210)
_TEXT_SECONDARY_RGB = (180, 170, 154)
_TEXT_MUTED_RGB = (142, 134, 121)
_ACCENT_CHAMPAGNE_RGB = (194, 166, 121)
_CHINA_RED_RGB = (201, 59, 43)
_EMPTY_POCKET_RGB = (25, 23, 21)
_EMPTY_POCKET_BORDER_RGB = (37, 34, 30)
_CUT_APERTURE_RGB = (10, 9, 8)
_CUT_LABEL_RGB = (90, 82, 72)


@functools.lru_cache(maxsize=1)
def _srgb_icc_bytes() -> bytes:
    profile = ImageCms.createProfile("sRGB")
    return ImageCms.ImageCmsProfile(profile).tobytes()


def _load_font(size: int, *, cjk: bool = False, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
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


def _film_base_rgb(roll: Roll) -> tuple[int, int, int]:
    if not roll.stock_locked:
        return (24, 22, 19)
    meta = STOCK_CATALOG.get(roll.default_stock)
    if meta is None:
        return (30, 21, 15)
    if meta.category == "positive":
        return (13, 12, 11)
    if meta.is_bw:
        return (27, 28, 30)
    return (30, 21, 15)


def _rebate_rgb(roll: Roll) -> tuple[int, int, int]:
    if not roll.stock_locked:
        return (150, 140, 125)
    meta = STOCK_CATALOG.get(roll.default_stock)
    if meta is None:
        return (205, 142, 72)
    if meta.is_bw:
        return (184, 180, 168)
    if meta.brand == "fuji":
        return (214, 168, 76)
    if roll.default_stock.startswith("kodak_vision3_"):
        return (176, 156, 118)
    return (218, 144, 68)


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


def _format_recipe_line(roll: Roll) -> str:
    if not roll.stock_locked:
        return "UNEXPOSED · LATENT PREVIEW"
    meta = STOCK_CATALOG.get(roll.default_stock)
    name = meta.display_name.upper() if meta else roll.default_stock.upper()
    proc = _process_label(roll.default_stock)
    if meta and not meta.supports_overexposure_rating and not meta.supports_push_process:
        return f"{name} · {proc} · BOX"
    rating = (
        "+2/3 EI"
        if roll.exposure_rating == "over_2_3"
        else "+1 EI"
        if roll.exposure_rating == "over_1"
        else "BOX"
    )
    push = (
        "PUSH +1"
        if roll.process_mode == "push_1"
        else "PUSH +2"
        if roll.process_mode == "push_2"
        else "STD"
    )
    return f"{name} · {proc} · {rating} · {push}"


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
        return f"{first.strftime('%Y.%m.%d')} – {last.strftime('%m.%d')}"
    return f"{first.strftime('%Y.%m.%d')} – {last.strftime('%Y.%m.%d')}"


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
            f"{f.status}:{int(f.print_dirty)}:{f.contact_relpath or ''}:{f.latent_relpath or ''}"
        )
    digest = hashlib.sha256("|".join(payload_parts).encode("utf-8")).hexdigest()
    return digest[:12]


def render_contact_sheet_bytes(
    roll: Roll,
    data_root: Path,
    *,
    marks: bool = True,
) -> bytes:
    """Render a 3200x4000 (4:5) PrintFile 35-6B contact sheet JPEG with sRGB ICC."""
    canvas = Image.new("RGB", (SHEET_WIDTH, SHEET_HEIGHT), _BG_RGB)
    draw = ImageDraw.Draw(canvas)

    # Left 7-hole archival binder punch margin
    hole_ys = (580, 740, 1840, 2000, 2160, 3260, 3420)
    hole_cx = 68
    hole_r = 18
    for hy in hole_ys:
        draw.ellipse(
            [hole_cx - hole_r, hy - hole_r, hole_cx + hole_r, hy + hole_r],
            fill=_HOLE_INNER_RGB,
            outline=_HOLE_RIM_RGB,
            width=2,
        )

    body_x0 = 176
    body_x1 = 3110
    body_w = body_x1 - body_x0  # 2934

    # Silkscreen PrintFile 35-6B memo header
    f_logo = _load_font(34, bold=True)
    f_small = _load_font(22, bold=False)
    f_small_bold = _load_font(22, bold=True)
    has_non_ascii = any(ord(ch) > 127 for ch in roll.title)
    f_title = _load_font(52, cjk=has_non_ascii, bold=not has_non_ascii)
    f_meta = _load_font(26, bold=False)
    f_meta_bold = _load_font(26, bold=True)
    f_rebate = _load_font(16, bold=True)
    f_cut = _load_font(20, bold=True)
    f_badge = _load_font(17, bold=True)

    draw.text((body_x0, 76), "Print File®  ARCHIVAL PRESERVERS", fill=_TEXT_IVORY_RGB, font=f_logo)
    emulsion_note = "INSERT EMULSION SIDE DOWN"
    eb = draw.textbbox((0, 0), emulsion_note, font=f_small)
    draw.text(
        (body_x0 + (body_w - (eb[2] - eb[0])) // 2 + 120, 86),
        emulsion_note,
        fill=_TEXT_MUTED_RGB,
        font=f_small,
    )
    style_note = "STYLE NO. 35-6B"
    sb = draw.textbbox((0, 0), style_note, font=f_small_bold)
    draw.text(
        (body_x1 - (sb[2] - sb[0]), 86),
        style_note,
        fill=_ACCENT_CHAMPAGNE_RGB,
        font=f_small_bold,
    )

    draw.line([(body_x0, 146), (body_x1, 146)], fill=_DIVIDER_RGB, width=2)

    # Roll title & count summary
    draw.text((body_x0, 174), roll.title, fill=_TEXT_IVORY_RGB, font=f_title)
    printed_count = sum(
        1 for f in roll.frames if f.status == "print_ready" and not f.print_dirty
    )
    counts_text = f"{len(roll.frames)}/36 FRAMES · {printed_count} PRINTED"
    cb = draw.textbbox((0, 0), counts_text, font=f_meta_bold)
    draw.text((body_x1 - (cb[2] - cb[0]), 192), counts_text, fill=_ACCENT_CHAMPAGNE_RGB, font=f_meta_bold)

    # Date, optics, and film emulsion line
    date_optics = f"DATE: {_format_date_span(roll)}    |    OPTICS: {_format_optics(roll)}"
    draw.text((body_x0, 260), date_optics, fill=_TEXT_SECONDARY_RGB, font=f_meta)
    draw.text((body_x0, 312), _format_recipe_line(roll), fill=_ACCENT_CHAMPAGNE_RGB, font=f_meta_bold)

    draw.line([(body_x0, 376), (body_x1, 376)], fill=_DIVIDER_RGB, width=2)

    # Build slot map
    by_index: dict[int, Frame] = {f.frame_index: f for f in roll.frames}
    max_idx = max(by_index.keys(), default=0)
    has_any_printed = printed_count > 0

    meta = STOCK_CATALOG.get(roll.default_stock)
    edge_mark = meta.display_name.upper() if (roll.stock_locked and meta) else "UNEXPOSED"
    film_base = _film_base_rgb(roll)
    rebate_col = _rebate_rgb(roll)

    slot_w = body_w // 6  # 489
    strip_h = 450  # 38:35 ISO 1007 strip aspect ratio
    row_pitch = 582
    start_y = 434

    gate_w = 463
    gate_h = 309
    gate_dx = (slot_w - gate_w) // 2  # 13
    gate_dy = (strip_h - gate_h) // 2  # 70

    perf_w = 25
    perf_h = 36
    perf_pitch = slot_w / 8.0
    perf_top_y = 26
    perf_bot_y = strip_h - perf_top_y - perf_h  # 388

    for row in range(6):
        sy = start_y + row * row_pitch
        for col in range(6):
            slot_num = row * 6 + col + 1
            sx = body_x0 + col * slot_w
            frame = by_index.get(slot_num)
            is_cutout = frame is None and slot_num < max_idx

            if frame is None and not is_cutout:
                # Empty trailing sleeve bay
                draw.rectangle(
                    [sx + 8, sy + 12, sx + slot_w - 8, sy + strip_h - 12],
                    fill=_EMPTY_POCKET_RGB,
                    outline=_EMPTY_POCKET_BORDER_RGB,
                    width=2,
                )
                continue

            # Celluloid strip background
            draw.rectangle([sx, sy, sx + slot_w, sy + strip_h], fill=film_base)

            # ISO 1007 KS sprockets (8 per slot, top & bottom)
            for p_idx in range(8):
                px = round(sx + (p_idx + 0.5) * perf_pitch - perf_w / 2.0)
                draw.rounded_rectangle(
                    [px, sy + perf_top_y, px + perf_w, sy + perf_top_y + perf_h],
                    radius=6,
                    fill=_HOLE_INNER_RGB,
                )
                draw.rounded_rectangle(
                    [px, sy + perf_bot_y, px + perf_w, sy + perf_bot_y + perf_h],
                    radius=6,
                    fill=_HOLE_INNER_RGB,
                )

            # Rebate edge mark (top) & frame number (bottom)
            if col % 2 == 0:
                draw.text((sx + 16, sy + 4), edge_mark[:26], fill=rebate_col, font=f_rebate)
            fnum_label = frame.frame_number if frame is not None else f"{slot_num:02d}A"
            nb = draw.textbbox((0, 0), fnum_label, font=f_rebate)
            draw.text(
                (sx + (slot_w - (nb[2] - nb[0])) // 2, sy + strip_h - 23),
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
                    outline=(55, 49, 43),
                    width=2,
                )
                cut_txt = "CUT"
                cb_box = draw.textbbox((0, 0), cut_txt, font=f_cut)
                draw.text(
                    (gx0 + (gate_w - (cb_box[2] - cb_box[0])) // 2, gy0 + (gate_h - (cb_box[3] - cb_box[1])) // 2),
                    cut_txt,
                    fill=_CUT_LABEL_RGB,
                    font=f_cut,
                )
                continue

            # Load contact (preferred) or latent image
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
                    fitted = ImageEnhance.Brightness(fitted).enhance(0.42)
                canvas.paste(fitted, (gx0, gy0))
                fitted.close()
            else:
                draw.rectangle([gx0, gy0, gx1, gy1], fill=(28, 25, 22))

            if marks:
                if not frame.selected_for_print:
                    # China Red grease pencil diagonal slash
                    draw.line(
                        [(gx0 + 18, gy1 - 18), (gx1 - 18, gy0 + 18)],
                        fill=_CHINA_RED_RGB,
                        width=8,
                    )
                elif frame.status == "print_ready" and not frame.print_dirty:
                    draw.rectangle([gx0, gy0, gx1, gy1], outline=_CHINA_RED_RGB, width=6)
                    bw, bh = 54, 24
                    draw.rectangle(
                        [gx1 - bw - 8, gy1 - bh - 8, gx1 - 8, gy1 - 8],
                        fill=(18, 16, 14),
                        outline=_CHINA_RED_RGB,
                        width=2,
                    )
                    draw.text((gx1 - bw + 2, gy1 - bh - 5), "24M", fill=_TEXT_IVORY_RGB, font=f_badge)
                elif not has_any_printed:
                    # Corner crop brackets for selected frames prior to 24M printing
                    arm = 28
                    w_b = 5
                    draw.line([(gx0 + 4, gy0 + arm), (gx0 + 4, gy0 + 4), (gx0 + arm, gy0 + 4)], fill=_CHINA_RED_RGB, width=w_b)
                    draw.line([(gx1 - arm, gy0 + 4), (gx1 - 4, gy0 + 4), (gx1 - 4, gy0 + arm)], fill=_CHINA_RED_RGB, width=w_b)
                    draw.line([(gx0 + 4, gy1 - arm), (gx0 + 4, gy1 - 4), (gx0 + arm, gy1 - 4)], fill=_CHINA_RED_RGB, width=w_b)
                    draw.line([(gx1 - arm, gy1 - 4), (gx1 - 4, gy1 - 4), (gx1 - 4, gy1 - arm)], fill=_CHINA_RED_RGB, width=w_b)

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
