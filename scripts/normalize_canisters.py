"""Normalize AI-generated 35mm canister images to exact ADR-015 v4 production specs.

Pure Python + Pillow (no numpy/cv2 required):
1. Border-seeded scanline flood-fill matting for #0D0D0F backgrounds with smooth fringe
   anti-aliasing, RGB foreground color decontamination, and speckle removal.
2. Leader-aware geometry measurement (deriving horizontal axis from the bottom circular
   steel cap band so unexposed_black's right-protruding film leader does not shift center).
3. Proportional scaling to fixed main-body height (72% of 1320x1680 working canvas) and
   exact 0 px bottom-edge alignment at TARGET_BOTTOM_Y.
4. Optional subtle batch luminance normalization (--tone-normalize).
5. Lanczos export to 660x840 (.png + .webp) and 160x204 shadowbox thumbs (.webp), plus
   Gate 3 drying-cabinet & 5x6 shadowbox review collage (--review-out).
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
import sys
import tempfile
from collections import deque
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
PALETTES_PATH = ROOT / "scripts" / "specs" / "canister_palettes.json"
DEFAULT_RAW_DIR = ROOT / "scratch" / "ai_canisters_raw"
DEFAULT_OUT_DIR = ROOT / "frontend" / "public" / "canisters"
D_DIN_BOLD = (
    ROOT / "frontend" / "node_modules" / "@sarap422" / "font-d-din" / "D-DIN-PRO-700-Bold.woff"
)
D_DIN_REG = (
    ROOT / "frontend" / "node_modules" / "@sarap422" / "font-d-din" / "D-DIN-PRO-400-Regular.woff"
)

WORK_W, WORK_H = 1320, 1680
OUT_W, OUT_H = 660, 840
THUMB_W, THUMB_H = 160, 204
TARGET_BOT_Y_WORK = 1615  # maps to bottom row 807 (exclusive bbox bottom 808) at 660x840


def _hex_to_rgb(hex_str: str) -> tuple[int, int, int]:
    h = hex_str.strip().lstrip("#")
    if len(h) != 6:
        raise ValueError(f"Expected #RRGGBB hex, got {hex_str!r}")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def _load_font(path: Path, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    try:
        return ImageFont.truetype(str(path), size)
    except OSError:
        fallback = Path("/usr/share/fonts/liberation-sans-fonts/LiberationSans-Bold.ttf")
        if fallback.exists():
            return ImageFont.truetype(str(fallback), size)
        return ImageFont.load_default()


def _sample_corner_bg_rgb(rgb_img: Image.Image, fallback_rgb: tuple[int, int, int]) -> tuple[int, int, int]:
    w, h = rgb_img.size
    patch = max(4, min(16, w // 16, h // 16))
    rs: list[int] = []
    gs: list[int] = []
    bs: list[int] = []
    for cx, cy in ((0, 0), (w - patch, 0), (0, h - patch), (w - patch, h - patch)):
        crop = rgb_img.crop((cx, cy, cx + patch, cy + patch))
        for r, g, b in crop.get_flattened_data():
            rs.append(r)
            gs.append(g)
            bs.append(b)
    if not rs:
        return fallback_rgb
    med = (int(statistics.median(rs)), int(statistics.median(gs)), int(statistics.median(bs)))
    if max(abs(med[0] - fallback_rgb[0]), abs(med[1] - fallback_rgb[1]), abs(med[2] - fallback_rgb[2])) <= 28:
        return med
    return fallback_rgb


def _has_transparent_corners(rgba_img: Image.Image) -> bool:
    w, h = rgba_img.size
    patch = max(4, min(12, w // 20, h // 20))
    alpha = rgba_img.getchannel("A")
    for cx, cy in ((0, 0), (w - patch, 0), (0, h - patch), (w - patch, h - patch)):
        extrema = alpha.crop((cx, cy, cx + patch, cy + patch)).getextrema()
        if extrema[1] >= 16:
            return False
    return True


def _keep_primary_component(alpha_img: Image.Image) -> Image.Image:
    """Zero out tiny isolated foreground speckles (< 0.5% of main connected component area)."""
    w, h = alpha_img.size
    raw = alpha_img.tobytes()
    visited = bytearray(w * h)
    components: list[tuple[int, list[tuple[int, int, int]]]] = []

    for y in range(h):
        row_off = y * w
        x = 0
        while x < w:
            if raw[row_off + x] >= 128 and not visited[row_off + x]:
                runs: list[tuple[int, int, int]] = []
                area = 0
                q: deque[tuple[int, int]] = deque([(x, y)])
                while q:
                    sx, sy = q.popleft()
                    soff = sy * w
                    if visited[soff + sx] or raw[soff + sx] < 128:
                        continue
                    lx = sx
                    while lx > 0 and raw[soff + lx - 1] >= 128 and not visited[soff + lx - 1]:
                        lx -= 1
                    rx = sx
                    while rx + 1 < w and raw[soff + rx + 1] >= 128 and not visited[soff + rx + 1]:
                        rx += 1
                    span_len = rx - lx + 1
                    visited[soff + lx : soff + rx + 1] = b"\x01" * span_len
                    runs.append((sy, lx, rx))
                    area += span_len
                    for ny in (sy - 1, sy + 1):
                        if 0 <= ny < h:
                            noff = ny * w
                            in_span = False
                            for nx in range(lx, rx + 1):
                                if raw[noff + nx] >= 128 and not visited[noff + nx]:
                                    if not in_span:
                                        q.append((nx, ny))
                                        in_span = True
                                else:
                                    in_span = False
                components.append((area, runs))
                x += 1
            else:
                x += 1

    if len(components) <= 1:
        return alpha_img

    max_area = max(c[0] for c in components)
    min_keep = max(24, int(max_area * 0.005))
    if all(c[0] >= min_keep for c in components):
        return alpha_img

    keep_mask = bytearray(w * h)
    for area, runs in components:
        if area >= min_keep:
            for ry, lx, rx in runs:
                roff = ry * w
                keep_mask[roff + lx : roff + rx + 1] = b"\xff" * (rx - lx + 1)

    mask_img = Image.frombytes("L", (w, h), bytes(keep_mask))
    # Expand keep mask by 2px so soft anti-aliased edge pixels around valid components stay intact
    mask_dilated = mask_img.filter(ImageFilter.MaxFilter(5))
    return ImageChops.darker(alpha_img, mask_dilated)


def matte_canister_image(
    src_img: Image.Image,
    *,
    bg_rgb: tuple[int, int, int] = (13, 13, 15),
    bg_tolerance: float = 18.0,
) -> Image.Image:
    """Remove solid dark background via border-seeded flood-fill + anti-aliased fringe decontamination."""
    rgba = src_img.convert("RGBA")
    if _has_transparent_corners(rgba):
        cleaned_a = _keep_primary_component(rgba.getchannel("A"))
        out = rgba.copy()
        out.putalpha(cleaned_a)
        return out

    w, h = rgba.size
    rgb = rgba.convert("RGB")
    effective_bg = _sample_corner_bg_rgb(rgb, bg_rgb)

    diff = ImageChops.difference(rgb, Image.new("RGB", (w, h), effective_bg))
    r_d, g_d, b_d = diff.split()
    max_diff = ImageChops.lighter(ImageChops.lighter(r_d, g_d), b_d)

    tol_int = max(4, round(bg_tolerance))
    raw = bytearray(max_diff.point(lambda v: 1 if v <= tol_int else 0).tobytes())

    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        if raw[x] == 1:
            q.append((x, 0))
        if raw[(h - 1) * w + x] == 1:
            q.append((x, h - 1))
    for y in range(1, h - 1):
        if raw[y * w] == 1:
            q.append((0, y))
        if raw[y * w + (w - 1)] == 1:
            q.append((w - 1, y))

    while q:
        sx, sy = q.popleft()
        row_off = sy * w
        if raw[row_off + sx] != 1:
            continue
        lx = sx
        while lx > 0 and raw[row_off + lx - 1] == 1:
            lx -= 1
        rx = sx
        while rx + 1 < w and raw[row_off + rx + 1] == 1:
            rx += 1
        raw[row_off + lx : row_off + rx + 1] = b"\x02" * (rx - lx + 1)
        for ny in (sy - 1, sy + 1):
            if 0 <= ny < h:
                noff = ny * w
                p = noff + lx
                end_p = noff + rx + 1
                while p < end_p:
                    hit = raw.find(1, p, end_p)
                    if hit < 0:
                        break
                    q.append((hit - noff, ny))
                    nxt0 = raw.find(0, hit + 1, end_p)
                    nxt2 = raw.find(2, hit + 1, end_p)
                    if nxt0 < 0 and nxt2 < 0:
                        break
                    if nxt0 < 0:
                        p = nxt2 + 1
                    elif nxt2 < 0:
                        p = nxt0 + 1
                    else:
                        p = min(nxt0, nxt2) + 1

    # Hard mask: exterior (2) -> 0, interior (0 or enclosed 1) -> 255
    alpha_hard = Image.frombytes("L", (w, h), bytes(raw)).point(lambda v: 0 if v == 2 else 255)
    alpha_hard = _keep_primary_component(alpha_hard)

    # Identify exterior-touching 2px fringe band for smooth alpha & RGB decontamination
    eroded = alpha_hard.filter(ImageFilter.MinFilter(5))
    ext_dilated = ImageChops.invert(alpha_hard).filter(ImageFilter.MaxFilter(5))

    rgb_bytes = bytearray(rgb.tobytes())
    alpha_bytes = bytearray(alpha_hard.tobytes())
    eroded_bytes = eroded.tobytes()
    ext_dil_bytes = ext_dilated.tobytes()

    tol_low = max(4.0, bg_tolerance * 0.75)
    tol_high = max(tol_low + 8.0, bg_tolerance * 2.25)
    br, bg_g, bb = effective_bg

    for idx in range(w * h):
        # Only refine pixels in the exterior boundary band (not strictly interior)
        if eroded_bytes[idx] == 0 and ext_dil_bytes[idx] > 0:
            p3 = idx * 3
            pr = rgb_bytes[p3]
            pg = rgb_bytes[p3 + 1]
            pb = rgb_bytes[p3 + 2]
            dist = math.sqrt((pr - br) ** 2 + (pg - bg_g) ** 2 + (pb - bb) ** 2)
            if alpha_bytes[idx] == 0:
                continue
            if dist <= tol_low:
                alpha_bytes[idx] = 0
            elif dist < tol_high:
                frac = (dist - tol_low) / (tol_high - tol_low)
                a = max(0.0, min(1.0, frac))
                alpha_bytes[idx] = round(a * 255)
                if a > 0.08:
                    rgb_bytes[p3] = max(0, min(255, round((pr - (1.0 - a) * br) / a)))
                    rgb_bytes[p3 + 1] = max(0, min(255, round((pg - (1.0 - a) * bg_g) / a)))
                    rgb_bytes[p3 + 2] = max(0, min(255, round((pb - (1.0 - a) * bb) / a)))

    out_rgb = Image.frombytes("RGB", (w, h), bytes(rgb_bytes))
    out_alpha = Image.frombytes("L", (w, h), bytes(alpha_bytes))
    out_rgba = out_rgb.convert("RGBA")
    out_rgba.putalpha(out_alpha)
    return out_rgba


def measure_canister_geometry(
    rgba_img: Image.Image,
    *,
    alpha_threshold: int = 128,
) -> tuple[int, int, int, float, tuple[int, int, int, int]]:
    """Measure opaque bounds & leader-invariant cylinder center from bottom steel-cap band.

    Returns (y_top, y_bot, body_h, body_cx, full_bbox).
    """
    w, _h = rgba_img.size
    alpha = rgba_img.getchannel("A")
    full_bbox = alpha.getbbox()
    if full_bbox is None:
        raise ValueError("Canister alpha mask is completely empty")

    a_bytes = alpha.tobytes()
    row_spans: dict[int, tuple[int, int, int]] = {}
    for y in range(full_bbox[1], full_bbox[3]):
        off = y * w
        x_min = -1
        x_max = -1
        cnt = 0
        for x in range(full_bbox[0], full_bbox[2]):
            if a_bytes[off + x] >= alpha_threshold:
                if x_min < 0:
                    x_min = x
                x_max = x
                cnt += 1
        if cnt >= 3:
            row_spans[y] = (x_min, x_max, cnt)

    if not row_spans:
        raise ValueError("Canister opaque core is empty after thresholding")

    y_top = min(row_spans)
    y_bot = max(row_spans)
    body_h = y_bot - y_top + 1

    # Bottom circular steel-cap band excludes both left velvet lip protrusion & right film leader
    band_start = y_bot - max(3, round(body_h * 0.10))
    band_end = y_bot - max(1, round(body_h * 0.02))
    midpoints: list[float] = []
    for y in range(band_start, band_end + 1):
        span = row_spans.get(y)
        if span is not None:
            midpoints.append((span[0] + span[1]) * 0.5)
    if not midpoints:
        all_mids = [(s[0] + s[1]) * 0.5 for s in row_spans.values()]
        body_cx = statistics.median(all_mids)
    else:
        body_cx = statistics.median(midpoints)

    return y_top, y_bot, body_h, float(body_cx), full_bbox


def _compute_mean_luma(rgba_img: Image.Image) -> float:
    a_bytes = rgba_img.getchannel("A").tobytes()
    rgb_bytes = rgba_img.convert("RGB").tobytes()
    total_luma = 0.0
    total_w = 0.0
    for idx in range(0, len(a_bytes), 4):  # fast deterministic 1/4 subsampling
        a = a_bytes[idx]
        if a >= 180:
            p3 = idx * 3
            luma = 0.2126 * rgb_bytes[p3] + 0.7152 * rgb_bytes[p3 + 1] + 0.0722 * rgb_bytes[p3 + 2]
            total_luma += luma
            total_w += 1.0
    return total_luma / total_w if total_w > 0 else 100.0


def _apply_tone_scale(rgba_img: Image.Image, factor: float) -> Image.Image:
    if abs(factor - 1.0) < 1e-3:
        return rgba_img
    r, g, b, a = rgba_img.split()
    lut = [max(0, min(255, round(v * factor))) for v in range(256)]
    return Image.merge("RGBA", (r.point(lut), g.point(lut), b.point(lut), a))


def normalize_canister(
    src_img: Image.Image,
    *,
    bg_rgb: tuple[int, int, int] = (13, 13, 15),
    bg_tolerance: float = 18.0,
    body_height_ratio: float = 0.72,
    center_x_ratio: float = 0.47,
    target_bot_y_work: int = TARGET_BOT_Y_WORK,
    tone_factor: float = 1.0,
) -> tuple[Image.Image, Image.Image, Image.Image, dict[str, float]]:
    """Matte, height-normalize, and 0px bottom-align a canister image, returning work/master/thumb RGBA."""
    matted = matte_canister_image(src_img, bg_rgb=bg_rgb, bg_tolerance=bg_tolerance)
    _y_top, _y_bot, body_h, _body_cx, full_bbox = measure_canister_geometry(matted)

    # Crop tightly around non-zero alpha bbox with 2px safety pad
    pad = 2
    crop_box = (
        max(0, full_bbox[0] - pad),
        max(0, full_bbox[1] - pad),
        min(matted.width, full_bbox[2] + pad),
        min(matted.height, full_bbox[3] + pad),
    )
    cropped = matted.crop(crop_box)

    target_body_h = round(WORK_H * body_height_ratio)
    scale = target_body_h / float(body_h)
    scaled_w = max(1, round(cropped.width * scale))
    scaled_h = max(1, round(cropped.height * scale))
    scaled = cropped.resize((scaled_w, scaled_h), Image.Resampling.LANCZOS)

    # Re-measure post-resize geometry so bottom edge lands with literal 0 px error
    _s_y_top, s_y_bot, s_body_h, s_body_cx, _ = measure_canister_geometry(scaled)
    target_cx = WORK_W * center_x_ratio
    paste_x = round(target_cx - s_body_cx)
    paste_y = int(target_bot_y_work - s_y_bot)

    canvas = Image.new("RGBA", (WORK_W, WORK_H), (0, 0, 0, 0))
    canvas.alpha_composite(scaled, dest=(paste_x, paste_y))

    if abs(tone_factor - 1.0) >= 1e-3:
        canvas = _apply_tone_scale(canvas, tone_factor)

    master = canvas.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    thumb = canvas.resize((THUMB_W, THUMB_H), Image.Resampling.LANCZOS)

    _, m_y_bot, m_body_h, m_body_cx, _ = measure_canister_geometry(master)
    metrics = {
        "raw_body_h": float(body_h),
        "work_body_h": float(s_body_h),
        "work_y_bot": float(paste_y + s_y_bot),
        "master_body_h": float(m_body_h),
        "master_y_bot": float(m_y_bot),
        "master_body_cx": float(m_body_cx),
    }
    return canvas, master, thumb, metrics


def render_review_collage(
    stock_ids: list[str],
    out_dir: Path,
    review_path: Path,
) -> Path:
    """Render Gate 3 review collage: 4x7 drying-cabinet shelf view + 5x6 shadowbox simulation."""
    f_title = _load_font(D_DIN_BOLD, 22)
    f_sub = _load_font(D_DIN_REG, 14)
    f_lbl = _load_font(D_DIN_REG, 12)

    # Left panel: 7 cols x 4 rows drying cabinet simulation (each cell 180x236)
    cols_s, rows_s = 7, 4
    cell_w, cell_h = 176, 224
    shelf_h = 18
    left_w = 40 + cols_s * cell_w + (cols_s - 1) * 10 + 40
    left_h = 90 + rows_s * (cell_h + shelf_h + 24) + 30

    # Right panel: 5x6 shadowbox simulation
    sb_cols, sb_rows = 5, 6
    sb_cell_w, sb_cell_h = 104, 134
    right_w = 48 + sb_cols * sb_cell_w + 48
    total_w = left_w + right_w + 24
    total_h = max(left_h, 90 + sb_rows * sb_cell_h + 80)

    sheet = Image.new("RGB", (total_w, total_h), (13, 13, 15))
    draw = ImageDraw.Draw(sheet)

    draw.text(
        (32, 22),
        f"ADR-015 v4 GATE 3 · 28 CANISTER NORMALIZATION & 5x6 SHADOWBOX REVIEW ({len(stock_ids)} ITEMS)",
        fill=(242, 240, 235),
        font=f_title,
    )
    draw.text(
        (32, 50),
        "Dashed amber hairline marks exact Z=0 shelf baseline (0 px tolerance) · Right: 160x204 Shadowbox Grid",
        fill=(158, 155, 147),
        font=f_sub,
    )

    thumbs_dir = out_dir / "thumbs"
    for idx, stock_id in enumerate(stock_ids[:28]):
        r = idx // cols_s
        c = idx % cols_s
        x0 = 32 + c * (cell_w + 10)
        y0 = 86 + r * (cell_h + shelf_h + 24)
        master_p = out_dir / f"{stock_id}.png"
        if master_p.exists():
            im = Image.open(master_p).convert("RGBA")
            scaled = im.resize((cell_w, cell_h), Image.Resampling.LANCZOS)
            # Shelf bar aligned with bottom baseline (808/840 * cell_h)
            base_y = y0 + round((808 / OUT_H) * cell_h)
            draw.rectangle([x0 - 4, base_y, x0 + cell_w + 4, base_y + shelf_h], fill=(32, 33, 38))
            draw.line([(x0 - 4, base_y), (x0 + cell_w + 4, base_y)], fill=(78, 80, 88), width=1)
            sheet.paste(scaled, (x0, y0), mask=scaled.getchannel("A"))
            # Amber dashed reference line right at baseline
            for dx in range(0, cell_w, 8):
                draw.line([(x0 + dx, base_y), (x0 + dx + 3, base_y)], fill=(217, 138, 43), width=1)
            draw.text((x0 + 4, base_y + shelf_h + 4), stock_id[:22], fill=(158, 155, 147), font=f_lbl)

    # 5x6 Shadowbox frame on right
    sb_x0 = left_w + 16
    sb_y0 = 86
    sb_inner_w = sb_cols * sb_cell_w
    sb_inner_h = sb_rows * sb_cell_h
    draw.rectangle(
        [sb_x0 - 12, sb_y0 - 12, sb_x0 + sb_inner_w + 12, sb_y0 + sb_inner_h + 12],
        fill=(11, 11, 13),
        outline=(55, 54, 52),
        width=8,
    )
    for r in range(sb_rows):
        for c in range(sb_cols):
            idx = r * sb_cols + c
            cx = sb_x0 + c * sb_cell_w
            cy = sb_y0 + r * sb_cell_h
            draw.rectangle([cx, cy, cx + sb_cell_w, cy + sb_cell_h], outline=(28, 28, 32), width=1)
            if idx < len(stock_ids):
                tp = thumbs_dir / f"{stock_ids[idx]}.webp"
                if tp.exists():
                    tim = Image.open(tp).convert("RGBA")
                    tw, th = sb_cell_w - 8, sb_cell_h - 8
                    tim_r = tim.resize((tw, th), Image.Resampling.LANCZOS)
                    sheet.paste(tim_r, (cx + 4, cy + 4), mask=tim_r.getchannel("A"))

    review_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(review_path, format="PNG")
    return review_path


def run_batch(
    *,
    raw_dir: Path,
    out_dir: Path,
    palettes_path: Path,
    bg_hex: str = "#0D0D0F",
    bg_tolerance: float = 18.0,
    body_height_ratio: float = 0.72,
    center_x_ratio: float = 0.47,
    tone_normalize: bool = False,
    review_out: Path | None = None,
    only_stocks: set[str] | None = None,
) -> dict[str, dict[str, float]]:
    data = json.loads(palettes_path.read_text(encoding="utf-8"))
    ordered_ids = [s["stock_id"] for s in data["stocks"]]
    if only_stocks:
        ordered_ids = [sid for sid in ordered_ids if sid in only_stocks]

    bg_rgb = _hex_to_rgb(bg_hex)
    loaded: list[tuple[str, Image.Image]] = []
    for sid in ordered_ids:
        raw_path = raw_dir / f"{sid}.png"
        if not raw_path.exists():
            alt = raw_dir / f"{sid}.webp"
            if alt.exists():
                raw_path = alt
            else:
                continue
        loaded.append((sid, Image.open(raw_path).convert("RGBA")))

    if not loaded:
        raise FileNotFoundError(f"No raw canister images found in {raw_dir}")

    tone_factors: dict[str, float] = {sid: 1.0 for sid, _ in loaded}
    if tone_normalize and len(loaded) > 1:
        lumas = {sid: _compute_mean_luma(matte_canister_image(im, bg_rgb=bg_rgb, bg_tolerance=bg_tolerance)) for sid, im in loaded}
        target_luma = statistics.median(lumas.values())
        for sid, luma in lumas.items():
            if luma > 1.0:
                tone_factors[sid] = max(0.94, min(1.06, target_luma / luma))

    out_dir.mkdir(parents=True, exist_ok=True)
    thumbs_dir = out_dir / "thumbs"
    thumbs_dir.mkdir(parents=True, exist_ok=True)

    results: dict[str, dict[str, float]] = {}
    for sid, im in loaded:
        _, master, thumb, metrics = normalize_canister(
            im,
            bg_rgb=bg_rgb,
            bg_tolerance=bg_tolerance,
            body_height_ratio=body_height_ratio,
            center_x_ratio=center_x_ratio,
            tone_factor=tone_factors[sid],
        )
        master.save(out_dir / f"{sid}.png", format="PNG", optimize=True)
        master.save(out_dir / f"{sid}.webp", format="WEBP", quality=92, method=6)
        thumb.save(thumbs_dir / f"{sid}.webp", format="WEBP", quality=88, method=6)
        results[sid] = metrics

    if review_out is not None:
        all_ids = [s["stock_id"] for s in data["stocks"]]
        render_review_collage(all_ids, out_dir, review_out)

    return results


def _make_synthetic_canister(
    *,
    canvas_size: tuple[int, int],
    body_rect: tuple[int, int, int, int],
    body_rgb: tuple[int, int, int],
    has_leader: bool = False,
) -> Image.Image:
    """Create a synthetic #0D0D0F-background canister for deterministic self-testing."""
    img = Image.new("RGB", canvas_size, (13, 13, 15))
    draw = ImageDraw.Draw(img)
    x0, y0, x1, y1 = body_rect
    w = x1 - x0
    h = y1 - y0
    # Left velvet C-lip
    draw.rectangle([x0 - int(w * 0.08), y0 + int(h * 0.08), x0 + 4, y1 - int(h * 0.08)], fill=(28, 28, 32))
    # Main label cylinder
    draw.rectangle([x0, y0 + int(h * 0.06), x1, y1 - int(h * 0.04)], fill=body_rgb)
    # Dark circular steel caps with warm champagne rim
    draw.ellipse([x0 - 2, y0, x1 + 2, y0 + int(h * 0.10)], fill=(32, 32, 36), outline=(165, 136, 98), width=3)
    draw.ellipse([x0 - 2, y1 - int(h * 0.08), x1 + 2, y1], fill=(28, 28, 32), outline=(150, 122, 86), width=3)
    # Interior pure-dark hollow spool core (must NOT be punched transparent!)
    cx = (x0 + x1) // 2
    draw.ellipse([cx - int(w * 0.16), y0 - int(h * 0.03), cx + int(w * 0.16), y0 + int(h * 0.04)], fill=(13, 13, 15), outline=(45, 45, 50), width=2)
    if has_leader:
        lx0 = x1 - 4
        lx1 = x1 + int(w * 0.55)
        ly0 = y0 + int(h * 0.22)
        ly1 = y1 - int(h * 0.24)
        draw.rectangle([lx0, ly0, lx1, ly1], fill=(143, 74, 30))
    return img


def run_self_test() -> None:
    """Verify matting, interior dark preservation, 0px bottom alignment, and collage output."""
    with tempfile.TemporaryDirectory(prefix="canister_norm_test_") as tmp_str:
        tmp = Path(tmp_str)
        raw_dir = tmp / "raw"
        out_dir = tmp / "out"
        raw_dir.mkdir(parents=True)

        # Synthetic raw canisters at wildly different scales & vertical offsets
        specs = {
            "kodak_portra_160": ((1024, 1024), (320, 140, 640, 820), (217, 155, 38), False),
            "kodak_ektar_100": ((1400, 1400), (450, 260, 860, 1210), (158, 42, 43), False),
            "fuji_provia_100f": ((960, 1280), (260, 180, 610, 1040), (43, 122, 75), False),
            "unexposed_black": ((1200, 1200), (280, 190, 600, 990), (38, 35, 32), True),
        }
        for sid, (size, rect, rgb, leader) in specs.items():
            _make_synthetic_canister(
                canvas_size=size, body_rect=rect, body_rgb=rgb, has_leader=leader
            ).save(raw_dir / f"{sid}.png")

        review_path = tmp / "review.png"
        metrics = run_batch(
            raw_dir=raw_dir,
            out_dir=out_dir,
            palettes_path=PALETTES_PATH,
            review_out=review_path,
            only_stocks=set(specs.keys()),
        )

        assert len(metrics) == 4
        y_bots = [m["master_y_bot"] for m in metrics.values()]
        body_hs = [m["master_body_h"] for m in metrics.values()]
        assert len(set(y_bots)) == 1, f"Bottom edges must match with 0 px error, got {y_bots}"
        assert max(body_hs) - min(body_hs) <= 1.0, f"Body heights diverged: {body_hs}"

        for sid in specs:
            png_p = out_dir / f"{sid}.png"
            webp_p = out_dir / f"{sid}.webp"
            thumb_p = out_dir / "thumbs" / f"{sid}.webp"
            assert png_p.exists() and webp_p.exists() and thumb_p.exists()
            im = Image.open(png_p)
            assert im.size == (OUT_W, OUT_H) and im.mode == "RGBA"
            assert im.getpixel((0, 0))[3] == 0
            assert im.getpixel((OUT_W - 1, OUT_H - 1))[3] == 0
            tim = Image.open(thumb_p)
            assert tim.size == (THUMB_W, THUMB_H)

        # Verify unexposed_black's cylinder center matches non-leader canisters within 3 px
        cx_vals = [m["master_body_cx"] for k, m in metrics.items() if k != "unexposed_black"]
        leader_cx = metrics["unexposed_black"]["master_body_cx"]
        assert abs(leader_cx - statistics.mean(cx_vals)) <= 3.0, (
            f"Leader shifted center axis: leader={leader_cx}, others={cx_vals}"
        )
        assert review_path.exists()
        print(
            f"SELF-TEST PASSED: 4 synthetic canisters aligned at y_bot={y_bots[0]:.0f}px "
            f"(0px delta), body_h={body_hs[0]:.0f}px, leader_cx={leader_cx:.1f}px"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Normalize AI-generated 35mm canister assets (ADR-015 v4)")
    parser.add_argument("--raw-dir", type=Path, default=DEFAULT_RAW_DIR)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--palettes", type=Path, default=PALETTES_PATH)
    parser.add_argument("--bg-hex", type=str, default="#0D0D0F")
    parser.add_argument("--bg-tolerance", type=float, default=18.0)
    parser.add_argument("--body-height-ratio", type=float, default=0.72)
    parser.add_argument("--center-x-ratio", type=float, default=0.47)
    parser.add_argument("--tone-normalize", action="store_true")
    parser.add_argument("--stocks", type=str, default="", help="Optional comma-separated stock_id filter")
    parser.add_argument("--review-out", type=Path, default=None)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        run_self_test()
        return

    only = {s.strip() for s in args.stocks.split(",") if s.strip()} or None
    try:
        results = run_batch(
            raw_dir=args.raw_dir,
            out_dir=args.out_dir,
            palettes_path=args.palettes,
            bg_hex=args.bg_hex,
            bg_tolerance=args.bg_tolerance,
            body_height_ratio=args.body_height_ratio,
            center_x_ratio=args.center_x_ratio,
            tone_normalize=args.tone_normalize,
            review_out=args.review_out,
            only_stocks=only,
        )
    except FileNotFoundError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc

    for sid, m in results.items():
        print(
            f"normalized {sid:24s} -> master_y_bot={m['master_y_bot']:.0f}, "
            f"body_h={m['master_body_h']:.0f}, cx={m['master_body_cx']:.1f}"
        )


if __name__ == "__main__":
    main()
