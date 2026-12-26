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

import numpy as np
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

# Mapping of user-supplied New Version white-studio JPEGs to canonical (id, is_bonus_shell).
NEW_VERSION_IMPORT_MAP: dict[str, tuple[str, bool]] = {
    "Gemini_Generated_Image_new canister.jpeg": ("unexposed_black", False),
    "Gemini_Generated_Image_CineStill 50D.jpeg": ("cinestill_50d", False),
    "Gemini_Generated_Image_CineStill400D.jpeg": ("cinestill_400d", False),
    "Gemini_Generated_Image_CineStill 800T.jpeg": ("cinestill_800t", False),
    "Gemini_Generated_Image_Ektar100.jpeg": ("kodak_ektar_100", False),
    "Gemini_Generated_Image_FUJI C200.jpeg": ("fuji_c200", False),
    "Gemini_Generated_Image_Fuji ACROS100.jpeg": ("fuji_acros_100_ii", False),
    "Gemini_Generated_Image_Gold200.jpeg": ("kodak_gold_200", False),
    "Gemini_Generated_Image_Ilford Delta3200.jpeg": ("ilford_delta_3200", False),
    "Gemini_Generated_Image_Ilford FP4.jpeg": ("ilford_fp4_plus", False),
    "Gemini_Generated_Image_Ilford HP5 Plus.jpeg": ("ilford_hp5_plus", False),
    "Gemini_Generated_Image_Kodak 400TX.jpeg": ("kodak_trix_400", False),
    "Gemini_Generated_Image_Kodak 5203.jpeg": ("kodak_vision3_50d", False),
    "Gemini_Generated_Image_Kodak 5207.jpeg": ("kodak_vision3_250d", False),
    "Gemini_Generated_Image_Kodak 5213.jpeg": ("kodak_vision3_200t", False),
    "Gemini_Generated_Image_Kodak 5219.jpeg": ("kodak_vision3_500t", False),
    "Gemini_Generated_Image_Kodak DoubleX 5222.jpeg": ("kodak_double_x_5222", False),
    "Gemini_Generated_Image_Kodak E100.jpeg": ("kodak_ektachrome_e100", False),
    "Gemini_Generated_Image_Kodak TMax100.jpeg": ("kodak_tmax_100", False),
    "Gemini_Generated_Image_Phoenix200.jpeg": ("harman_phoenix_200", False),
    "Gemini_Generated_Image_Portra160.jpeg": ("kodak_portra_160", False),
    "Gemini_Generated_Image_Portra400.jpeg": ("kodak_portra_400", False),
    "Gemini_Generated_Image_Portra800.jpeg": ("kodak_portra_800", False),
    "Gemini_Generated_Image_Pro400H.jpeg": ("fuji_pro_400h", False),
    "Gemini_Generated_Image_Provia100F.jpeg": ("fuji_provia_100f", False),
    "Gemini_Generated_Image_UltraMax400.jpeg": ("kodak_ultramax_400", False),
    "Gemini_Generated_Image_Velvia50.jpeg": ("fuji_velvia_50", False),
    "Gemini_Generated_Image_velvia100.jpeg": ("fuji_velvia_100", False),
    "Gemini_Generated_Image_Kodak 2460.jpeg": ("kodak_aerocolor_iv_2460", False),
    "Gemini_Generated_Image_Xtra400.jpeg": ("fuji_superia_xtra_400", False),
    # Stage 3C newly active stocks (10 total: 8 new + 2 promoted from shells/)
    "Gemini_Generated_Image_kodacolor100.jpeg": ("kodak_kodacolor_100", False),
    "Gemini_Generated_Image_Kodak Portra 400NC.jpeg": ("kodak_portra_400nc", False),
    "Gemini_Generated_Image_Kodak Portra 400VC.jpeg": ("kodak_portra_400vc", False),
    "Gemini_Generated_Image_Fujifilm Reala Ace 100 (Superia Reala).jpeg": ("fuji_reala_ace", False),
    "Gemini_Generated_Image_Fujifilm Pro 160NS.jpeg": ("fuji_pro_160ns", False),
    "Gemini_Generated_Image_Fujifilm Superia 1600.jpeg": ("fuji_superia_1600", False),
    "Gemini_Generated_Image_Fujichrome Astia 100F.jpeg": ("fuji_astia_100f", False),
    "Gemini_Generated_Image_Fujichrome Velvia 100F.jpeg": ("fuji_velvia_100f", False),
    "Gemini_Generated_Image_Fujichrome Provia 400X.jpeg": ("fuji_provia_400x", False),
    "Gemini_Generated_Image_Kodak Kodachrome 64.jpeg": ("kodak_kodachrome_64", False),
    # 19 live bonus donor shells -> frontend/public/canisters/shells/
    "Gemini_Generated_Image_AgfaPhoto Vista Plus 200.jpeg": ("agfa_vista_plus_200", True),
    "Gemini_Generated_Image_Fujifilm Industrial 100 (業務用 100).jpeg": ("fuji_industrial_100", True),
    "Gemini_Generated_Image_Fujifilm Natura 1600.jpeg": ("fuji_natura_1600", True),
    "Gemini_Generated_Image_Fujifilm Neopan 400 Presto.jpeg": ("fuji_neopan_400_presto", True),
    "Gemini_Generated_Image_Fujifilm Superia Premium 400.jpeg": ("fuji_superia_premium_400", True),
    "Gemini_Generated_Image_Kodak ColorPlus 200.jpeg": ("kodak_colorplus_200", True),
    "Gemini_Generated_Image_Fujifilm Superia 200.jpeg": ("fuji_superia_200", True),
    "Gemini_Generated_Image_kodak_proimage_100.jpeg": ("kodak_proimage_100", True),
    "Gemini_Generated_Image_kodak_ektachrome_e100vs.jpeg": ("kodak_ektachrome_e100vs", True),
    "Gemini_Generated_Image_kodak_plus_x_125.jpeg": ("kodak_plus_x_125", True),
    "Gemini_Generated_Image_kodak_bw400cn.jpeg": ("kodak_bw400cn", True),
    "Gemini_Generated_Image_fuji_superia_venus_800.jpeg": ("fuji_superia_venus_800", True),
    "Gemini_Generated_Image_agfa_vista_plus_400.jpeg": ("agfa_vista_plus_400", True),
    "Gemini_Generated_Image_ilford_xp2_super_400.jpeg": ("ilford_xp2_super_400", True),
    "Gemini_Generated_Image_ilford_pan_f_plus_50.jpeg": ("ilford_pan_f_plus_50", True),
    "Gemini_Generated_fomapan_400_action.jpeg": ("fomapan_400_action", True),
    "Gemini_Generated_Image_Lomography Color 100.jpeg": ("lomo_color_100", True),
    "Gemini_Generated_Image_Lomography Color 400.jpeg": ("lomo_color_400", True),
    "Gemini_Generated_Image_Lomography Color 800.jpeg": ("lomo_color_800", True),
}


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
    corner_meds: list[tuple[int, int, int]] = []
    rs: list[int] = []
    gs: list[int] = []
    bs: list[int] = []
    for cx, cy in ((0, 0), (w - patch, 0), (0, h - patch), (w - patch, h - patch)):
        crop = rgb_img.crop((cx, cy, cx + patch, cy + patch))
        crs: list[int] = []
        cgs: list[int] = []
        cbs: list[int] = []
        for r, g, b in crop.get_flattened_data():
            crs.append(r)
            cgs.append(g)
            cbs.append(b)
            rs.append(r)
            gs.append(g)
            bs.append(b)
        if crs:
            corner_meds.append(
                (int(statistics.median(crs)), int(statistics.median(cgs)), int(statistics.median(cbs)))
            )
    if not rs:
        return fallback_rgb
    med = (int(statistics.median(rs)), int(statistics.median(gs)), int(statistics.median(bs)))
    if len(corner_meds) == 4:
        spread = max(
            max(c[ch] for c in corner_meds) - min(c[ch] for c in corner_meds)
            for ch in range(3)
        )
        if spread <= 16:
            return med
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


def _is_fake_checkerboard_bg(rgb_img: Image.Image) -> bool:
    """Detect AI-painted light-gray/white transparency checkerboards in image corners."""
    w, h = rgb_img.size
    patch = max(16, min(48, w // 4, h // 4))
    if patch < 8:
        return False

    corners = ((0, 0), (w - patch, 0), (0, h - patch), (w - patch, h - patch))
    hits = 0
    for cx, cy in corners:
        crop = rgb_img.crop((cx, cy, cx + patch, cy + patch))
        lumas: list[float] = []
        chromas: list[int] = []
        for r, g, b in crop.get_flattened_data():
            lumas.append((r + g + b) / 3.0)
            chromas.append(max(r, g, b) - min(r, g, b))
        lumas.sort()
        chromas.sort()
        n = len(lumas)
        p10_luma = lumas[n // 10]
        p90_luma = lumas[(n * 9) // 10]
        med_chroma = chromas[n // 2]
        if p10_luma >= 130.0 and p90_luma >= 220.0 and (p90_luma - p10_luma) >= 40.0 and med_chroma <= 12:
            hits += 1
    return hits >= 3


def _border_flood_fill_mask(raw: bytearray, w: int, h: int) -> Image.Image:
    """Run border-seeded scanline flood fill on a 0/1 candidate bg mask, returning L alpha."""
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
    return _keep_primary_component(alpha_hard)


def _sample_neighbor_rgb(
    rgb_bytes: bytearray,
    mask_bytes: bytes,
    w: int,
    h: int,
    x: int,
    y: int,
    *,
    radius: int = 2,
    want_nonzero: bool = True,
) -> tuple[float, float, float] | None:
    """Average RGB of nearby pixels matching the mask condition."""
    sr = sg = sb = 0.0
    cnt = 0
    for ny in range(max(0, y - radius), min(h, y + radius + 1)):
        row_off = ny * w
        for nx in range(max(0, x - radius), min(w, x + radius + 1)):
            val = mask_bytes[row_off + nx]
            if (val > 0) == want_nonzero:
                p3 = (row_off + nx) * 3
                sr += rgb_bytes[p3]
                sg += rgb_bytes[p3 + 1]
                sb += rgb_bytes[p3 + 2]
                cnt += 1
    if cnt == 0:
        return None
    return (sr / cnt, sg / cnt, sb / cnt)


def _decontaminate_checkerboard_fringe(
    rgb: Image.Image,
    alpha_hard: Image.Image,
) -> Image.Image:
    """Smooth outer anti-aliased fringe and strip bright checkerboard bleed on dark canisters."""
    w, h = rgb.size
    eroded = alpha_hard.filter(ImageFilter.MinFilter(5))
    ext_dilated = ImageChops.invert(alpha_hard).filter(ImageFilter.MaxFilter(5))

    rgb_bytes = bytearray(rgb.tobytes())
    alpha_bytes = bytearray(alpha_hard.tobytes())
    eroded_bytes = eroded.tobytes()
    ext_dil_bytes = ext_dilated.tobytes()
    hard_bytes = alpha_hard.tobytes()

    for y in range(h):
        row_off = y * w
        for x in range(w):
            idx = row_off + x
            if alpha_bytes[idx] == 0:
                continue
            if eroded_bytes[idx] == 0 and ext_dil_bytes[idx] > 0:
                p3 = idx * 3
                pr = rgb_bytes[p3]
                pg = rgb_bytes[p3 + 1]
                pb = rgb_bytes[p3 + 2]
                chroma = max(pr, pg, pb) - min(pr, pg, pb)
                p_luma = (pr + pg + pb) / 3.0

                fg = _sample_neighbor_rgb(rgb_bytes, eroded_bytes, w, h, x, y, radius=2, want_nonzero=True)
                bg = _sample_neighbor_rgb(rgb_bytes, hard_bytes, w, h, x, y, radius=2, want_nonzero=False)
                if fg is None or bg is None:
                    continue

                fg_luma = (fg[0] + fg[1] + fg[2]) / 3.0
                bg_luma = (bg[0] + bg[1] + bg[2]) / 3.0

                if bg_luma > fg_luma + 35.0 and chroma <= 22 and p_luma > fg_luma + 12.0:
                    a = (bg_luma - p_luma) / (bg_luma - fg_luma)
                    a = max(0.0, min(1.0, a))
                    if a <= 0.08:
                        alpha_bytes[idx] = 0
                    else:
                        alpha_bytes[idx] = round(a * 255)
                        rgb_bytes[p3] = round(fg[0])
                        rgb_bytes[p3 + 1] = round(fg[1])
                        rgb_bytes[p3 + 2] = round(fg[2])

    out_rgb = Image.frombytes("RGB", (w, h), bytes(rgb_bytes))
    out_alpha = Image.frombytes("L", (w, h), bytes(alpha_bytes))
    out_rgba = out_rgb.convert("RGBA")
    out_rgba.putalpha(out_alpha)
    return out_rgba


def _fill_enclosed_holes(alpha_hard: Image.Image) -> Image.Image:
    """Fill any transparent holes strictly enclosed inside the foreground silhouette."""
    w, h = alpha_hard.size
    raw = bytearray(alpha_hard.tobytes())
    # Exterior candidates: alpha == 0
    cand = bytearray(1 if v == 0 else 0 for v in raw)
    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        if cand[x] == 1:
            q.append((x, 0))
        if cand[(h - 1) * w + x] == 1:
            q.append((x, h - 1))
    for y in range(1, h - 1):
        if cand[y * w] == 1:
            q.append((0, y))
        if cand[y * w + (w - 1)] == 1:
            q.append((w - 1, y))
    while q:
        sx, sy = q.popleft()
        off = sy * w
        if cand[off + sx] != 1:
            continue
        lx = sx
        while lx > 0 and cand[off + lx - 1] == 1:
            lx -= 1
        rx = sx
        while rx + 1 < w and cand[off + rx + 1] == 1:
            rx += 1
        cand[off + lx : off + rx + 1] = b"\x02" * (rx - lx + 1)
        for ny in (sy - 1, sy + 1):
            if 0 <= ny < h:
                noff = ny * w
                p = noff + lx
                end_p = noff + rx + 1
                while p < end_p:
                    hit = cand.find(1, p, end_p)
                    if hit < 0:
                        break
                    q.append((hit - noff, ny))
                    nxt0 = cand.find(0, hit + 1, end_p)
                    nxt2 = cand.find(2, hit + 1, end_p)
                    if nxt0 < 0 and nxt2 < 0:
                        break
                    if nxt0 < 0:
                        p = nxt2 + 1
                    elif nxt2 < 0:
                        p = nxt0 + 1
                    else:
                        p = min(nxt0, nxt2) + 1
    # Anything not reached from border (0 or 1) becomes solid foreground (255)
    return Image.frombytes("L", (w, h), bytes(0 if v == 2 else 255 for v in cand))


def _fit_white_studio_right_wall(
    arr: np.ndarray,
    luma: np.ndarray,
    y_top: int,
    y_bot: int,
) -> tuple[float, float, int, int]:
    """Fit straight tapered cylinder right wall x = m*y + b using cap notches & edge jumps."""
    h, w = luma.shape
    bh = y_bot - y_top + 1
    y_start = max(0, y_top + int(bh * 0.195))
    y_end = min(h - 1, y_top + int(bh * 0.835))

    # Coarse upper anchor from top black cap overhang edge
    cap_band = luma[y_top + int(bh * 0.11) : y_top + int(bh * 0.155), :]
    cap_rs = []
    for row in cap_band:
        idx = np.where(row < 220)[0]
        if idx.size >= 10 and idx[-1] > w * 0.55:
            cap_rs.append(float(idx[-1]))
    coarse_r = float(np.median(cap_rs)) if cap_rs else w * 0.78

    # Measure rightmost non-white cylinder pixel across mid rows inside width-proportional band
    scale_w = w / 1790.0
    x_lo = max(0, int(coarse_r - max(12, 45 * scale_w)))
    x_hi = min(w - 1, int(coarse_r + max(2, 4 * scale_w)))
    min_wall_in = max(2, int(round(6 * scale_w)))
    max_wall_in = max(12, int(round(36 * scale_w)))
    inlier_tol = max(1.5, 2.5 * scale_w)
    bg_off = max(4, int(round(8 * scale_w)))
    sample_ys = np.linspace(y_start, y_end, num=37, dtype=int)
    pts_y: list[float] = []
    pts_x: list[float] = []
    for sy in sample_ys:
        row_l = luma[sy, x_lo : x_hi + 1]
        # Background on the right edge is >=244; white labels sit around 226-234.
        # Look for the rightmost pixel significantly darker than the outer white band.
        bg_sample_x0 = min(w - max(6, int(20 * scale_w)), x_hi + bg_off)
        bg_ref = float(np.median(luma[sy, bg_sample_x0 : w - 2]))
        thresh = min(240.0, bg_ref - 9.0)
        hits = np.where(row_l < thresh)[0]
        if hits.size > 0:
            rx = x_lo + int(hits[-1])
            # Reject outliers caused by stray shadows or missing white wall
            if coarse_r - max_wall_in <= rx <= coarse_r - min_wall_in:
                pts_y.append(float(sy))
                pts_x.append(float(rx))

    if len(pts_y) >= 8:
        # Robust linear fit (two-pass median trim around OLS)
        ys_arr = np.array(pts_y, dtype=np.float64)
        xs_arr = np.array(pts_x, dtype=np.float64)
        m, b = np.polyfit(ys_arr, xs_arr, 1)
        resid = xs_arr - (m * ys_arr + b)
        med = float(np.median(resid))
        inliers = np.abs(resid - med) <= inlier_tol
        if inliers.sum() >= 6:
            m, b = np.polyfit(ys_arr[inliers], xs_arr[inliers], 1)
        # Guard against impossible slope (real cylinders taper gently -0.008..+0.004)
        if not (-0.015 <= m <= 0.010):
            m = -0.0045
            b = float(np.median(xs_arr)) - m * float(np.median(ys_arr))
    else:
        m = -0.0045
        b = (coarse_r - max(6.0, 18.0 * scale_w)) - m * (y_top + bh * 0.25)

    return float(m), float(b), y_start, y_end


def _matte_white_studio_canister(rgb_img: Image.Image) -> Image.Image:
    """Pixel-exact matting for pure-white studio 35mm canister JPEGs with baked floor shadows.

    1. Anchors top/bottom dark caps and fits the straight tapered right cylinder wall so
       white/cream labels (HP5 Plus, FP4, T-Max, Industrial 100, Kodachrome 64) never leak.
    2. Strips baked light-gray studio floor shadow beneath/around the bottom black cap.
    3. Un-premultiplies white boundary fringe & replaces dark-edge bleed with true interior RGB.
    """
    arr = np.asarray(rgb_img.convert("RGB"), dtype=np.float32)
    h, w, _ = arr.shape
    luma = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
    mn = arr.min(axis=2)
    mx = arr.max(axis=2)
    chroma = mx - mn

    # 1. Detect vertical dark bounds (immune to light-gray studio shadows)
    scale_w = w / 1790.0
    min_dark_cols = max(8, int(round(20 * scale_w)))
    cap_protrude_max = max(8, int(round(24 * scale_w)))
    dark_rows = (luma < 120.0).sum(axis=1) >= min_dark_cols
    ys = np.where(dark_rows)[0]
    if ys.size < 100:
        # Fallback if image doesn't match expected dark-cap structure
        cand = (mn >= 232.0) & (chroma <= 16.0)
        alpha_hard = _border_flood_fill_mask(bytearray(cand.astype(np.uint8).tobytes()), w, h)
        return _decontaminate_checkerboard_fringe(rgb_img.convert("RGB"), alpha_hard)

    y_top, y_bot = int(ys[0]), int(ys[-1])
    bh = y_bot - y_top + 1

    # 2. Fit exact straight tapered cylinder right wall line
    wall_m, wall_b, y_wall_start, y_wall_end = _fit_white_studio_right_wall(arr, luma, y_top, y_bot)

    # 3. Build candidate background mask (vectorized & hole-proof for white/cream labels)
    # Base pure-white studio background
    cand = (mn >= 239.0) & (chroma <= 10.0)
    # Also mark faint upper studio wall gradient only where very bright and neutral
    shadow_y0 = max(0, y_top + int(bh * 0.835))
    cand[:shadow_y0, :] |= (mn[:shadow_y0, :] >= 242.0) & (chroma[:shadow_y0, :] <= 8.0)

    # Aggressive gray floor-shadow stripping in the bottom band (luma >= 142, low chroma)
    cand[shadow_y0:, :] |= (luma[shadow_y0:, :] >= 142.0) & (chroma[shadow_y0:, :] <= 18.0)
    if y_bot + 1 < h:
        cand[y_bot + 1 :, :] = True

    # Protect the entire solid cylinder interior between left dark edge (velvet/cap) and right wall
    # down to the bottom cap curvature (~0.895*bh). This guarantees white bands (HP5 Plus, FP4,
    # Delta 3200, T-Max, Industrial 100, Kodachrome 64) can NEVER be sliced horizontally or leak!
    y_cyl_protect_end = min(h - 1, y_top + int(bh * 0.895))
    for y in range(y_wall_start, y_cyl_protect_end + 1):
        xr_wall = int(round(wall_m * y + wall_b))
        # Left outer dark boundary (velvet lip or cap rim)
        left_dark = np.where(luma[y, : w // 2] < 130.0)[0]
        xl_safe = int(left_dark[0]) if left_dark.size > 0 else int(w * 0.22)
        # Right outer boundary: fitted wall, or wider dark bottom cap rim once cap protrudes
        right_dark = np.where(luma[y, w // 2 :] < 120.0)[0]
        xr_dark = (w // 2 + int(right_dark[-1])) if right_dark.size > 0 else xr_wall
        # Note: in the label-only zone, ignore stray shadows; cap rim protrudes at most ~20px past wall
        xr_safe = xr_wall
        if y >= shadow_y0 and xr_wall < xr_dark <= xr_wall + cap_protrude_max:
            xr_safe = xr_dark
        if 2 <= xl_safe < xr_safe < w - 2:
            # Entire interior span is strictly solid canister foreground
            cand[y, xl_safe : xr_safe + 1] = False
            # Exterior right of the wall/cap (allowing 1px AA margin) is background
            if y <= y_wall_end and xr_wall + 2 < w and xr_safe == xr_wall:
                cand[y, xr_wall + 2 :] = True

    # Bottom curved cap band (below 0.895*bh): protect everything strictly between outer dark
    # left & right edges of the solid black steel cap (handles curved bottom smile + rim cleanly).
    for y in range(y_cyl_protect_end + 1, min(h, y_bot + 1)):
        left_dark = np.where(luma[y, : w // 2] < 128.0)[0]
        right_dark = np.where(luma[y, w // 2 :] < 128.0)[0]
        if left_dark.size > 0 and right_dark.size > 0:
            xl = int(left_dark[0])
            xr = w // 2 + int(right_dark[-1])
            if xr > xl + min_dark_cols:
                cand[y, xl : xr + 1] = False

    alpha_hard = _border_flood_fill_mask(bytearray(cand.astype(np.uint8).tobytes()), w, h)
    alpha_hard = _fill_enclosed_holes(alpha_hard)

    # Trim any tiny stray cap/shadow nubs strictly below y_bot
    a_arr = np.array(alpha_hard, dtype=np.uint8)
    if y_bot + 1 < h:
        a_arr[y_bot + 1 :, :] = 0
    alpha_hard = Image.fromarray(a_arr, mode="L")

    # 4. Crisp 2px outer anti-aliasing + mathematical white-background RGB decontamination
    eroded = np.asarray(alpha_hard.filter(ImageFilter.MinFilter(5)), dtype=np.uint8)
    ext_dil = np.asarray(ImageChops.invert(alpha_hard).filter(ImageFilter.MaxFilter(5)), dtype=np.uint8)
    hard_np = a_arr

    rgb_out = arr.copy()
    alpha_out = a_arr.astype(np.float32)

    # Sample corner background reference (usually ~255)
    bg_luma_default = float(np.median([luma[4, 4], luma[4, w - 5], luma[20, 4], luma[20, w - 5]]))

    fringe_ys, fringe_xs = np.where((hard_np > 0) & (eroded == 0) & (ext_dil > 0))
    for fy, fx in zip(fringe_ys.tolist(), fringe_xs.tolist()):
        y0, y1 = max(0, fy - 3), min(h, fy + 4)
        x0, x1 = max(0, fx - 3), min(w, fx + 4)
        fg_mask = eroded[y0:y1, x0:x1] > 0
        if not np.any(fg_mask):
            fg_mask = hard_np[y0:y1, x0:x1] > 0
        bg_mask = hard_np[y0:y1, x0:x1] == 0
        if not np.any(fg_mask):
            continue

        fg_rgb = arr[y0:y1, x0:x1][fg_mask].mean(axis=0)
        fg_l = 0.299 * fg_rgb[0] + 0.587 * fg_rgb[1] + 0.114 * fg_rgb[2]
        if np.any(bg_mask):
            bg_rgb = arr[y0:y1, x0:x1][bg_mask].mean(axis=0)
            bg_l = 0.299 * bg_rgb[0] + 0.587 * bg_rgb[1] + 0.114 * bg_rgb[2]
        else:
            bg_rgb = np.array([bg_luma_default, bg_luma_default, bg_luma_default], dtype=np.float32)
            bg_l = bg_luma_default

        obs = arr[fy, fx]
        obs_l = luma[fy, fx]
        obs_c = chroma[fy, fx]

        # On bright white wall edges, keep crisp solid alpha right up to the fitted wall
        # so the white label doesn't turn semi-transparent.
        if y_wall_start <= fy <= y_wall_end and abs(fx - (wall_m * fy + wall_b)) <= 1.8 and fg_l >= 185.0:
            # Slight sub-pixel anti-aliasing on exact outer wall column
            if obs_l >= bg_l - 6.0 and obs_c <= 8.0:
                alpha_out[fy, fx] = 0.0
            else:
                alpha_out[fy, fx] = 255.0
            continue

        # Standard matte un-premultiply for dark/colored silhouette edges against bright studio bg
        if bg_l > fg_l + 24.0 and obs_l > fg_l + 10.0 and obs_c <= 28.0:
            a = (bg_l - obs_l) / (bg_l - fg_l)
            a = float(max(0.0, min(1.0, a)))
            if a <= 0.10:
                alpha_out[fy, fx] = 0.0
            else:
                alpha_out[fy, fx] = a * 255.0
                if a < 0.85:
                    # Un-premultiply and blend safely toward clean interior foreground color
                    unpre = np.clip((obs - (1.0 - a) * bg_rgb) / max(a, 0.20), 0.0, 255.0)
                    w_fg = float(min(1.0, max(0.35, 1.0 - a)))
                    rgb_out[fy, fx] = unpre * (1.0 - w_fg) + fg_rgb * w_fg
        elif bg_l > obs_l + 12.0 and obs_l >= 185.0 and obs_c <= 14.0 and fg_l < 140.0:
            # Bright stray halo clinging to black cap / velvet -> clear completely
            alpha_out[fy, fx] = 0.0

    # Mild 0.4px smoothing strictly on the outermost alpha pixel? Keep razor sharp at 1790x2240
    # since Lanczos downscale to 660x840 already yields silky sub-pixel AA!
    out_rgb = Image.fromarray(np.clip(np.round(rgb_out), 0, 255).astype(np.uint8), mode="RGB")
    out_alpha = Image.fromarray(np.clip(np.round(alpha_out), 0, 255).astype(np.uint8), mode="L")
    out_rgba = out_rgb.convert("RGBA")
    out_rgba.putalpha(out_alpha)
    return out_rgba


def matte_canister_image(
    src_img: Image.Image,
    *,
    bg_rgb: tuple[int, int, int] = (13, 13, 15),
    bg_tolerance: float = 18.0,
) -> Image.Image:
    """Remove solid dark, pure-white studio, or fake-checkerboard background + decontaminate fringe."""
    rgba = src_img.convert("RGBA")
    if _has_transparent_corners(rgba):
        cleaned_a = _keep_primary_component(rgba.getchannel("A"))
        out = rgba.copy()
        out.putalpha(cleaned_a)
        return out

    w, h = rgba.size
    rgb = rgba.convert("RGB")
    if _is_fake_checkerboard_bg(rgb):
        src_bytes = rgb.tobytes()
        raw = bytearray(w * h)
        for idx in range(w * h):
            p3 = idx * 3
            r = src_bytes[p3]
            g = src_bytes[p3 + 1]
            b = src_bytes[p3 + 2]
            mn = min(r, g, b)
            mx = max(r, g, b)
            if mn >= 130 and (mx - mn) <= 22:
                raw[idx] = 1
        alpha_hard = _border_flood_fill_mask(raw, w, h)
        return _decontaminate_checkerboard_fringe(rgb, alpha_hard)

    effective_bg = _sample_corner_bg_rgb(rgb, bg_rgb)
    if (effective_bg[0] + effective_bg[1] + effective_bg[2]) / 3.0 >= 232.0:
        return _matte_white_studio_canister(rgb)

    diff = ImageChops.difference(rgb, Image.new("RGB", (w, h), effective_bg))
    r_d, g_d, b_d = diff.split()
    max_diff = ImageChops.lighter(ImageChops.lighter(r_d, g_d), b_d)

    tol_int = max(4, round(bg_tolerance))
    raw = bytearray(max_diff.point(lambda v: 1 if v <= tol_int else 0).tobytes())
    alpha_hard = _border_flood_fill_mask(raw, w, h)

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


def _straighten_canister_sidewalls(rgba_img: Image.Image) -> Image.Image:
    """Straighten 1-2px checkerboard/JPEG edge jitter along straight vertical cylinder walls."""
    w, h = rgba_img.size
    alpha_bytes = bytearray(rgba_img.getchannel("A").tobytes())
    rgb_bytes = bytearray(rgba_img.convert("RGB").tobytes())

    y_top = -1
    y_bot = -1
    x_left: dict[int, int] = {}
    x_right: dict[int, int] = {}
    for y in range(h):
        off = y * w
        xl = -1
        xr = -1
        for x in range(w):
            if alpha_bytes[off + x] >= 128:
                if xl < 0:
                    xl = x
                xr = x
        if xl >= 0:
            if y_top < 0:
                y_top = y
            y_bot = y
            x_left[y] = xl
            x_right[y] = xr

    if y_top < 0 or (y_bot - y_top) < 100:
        return rgba_img

    h_obj = y_bot - y_top
    y_mid0 = y_top + int(h_obj * 0.30)
    y_mid1 = y_top + int(h_obj * 0.78)
    l_mid = [x_left[y] for y in range(y_mid0, y_mid1 + 1) if y in x_left]
    r_mid = [x_right[y] for y in range(y_mid0, y_mid1 + 1) if y in x_right]
    if not l_mid or not r_mid:
        return rgba_img

    med_l = round(statistics.median(l_mid))

    # For canisters with a protruding right film leader (unexposed_black), use lower-middle rows
    if max(r_mid) - min(r_mid) > 12:
        r_low = [
            x_right[y]
            for y in range(y_top + int(h_obj * 0.62), y_top + int(h_obj * 0.80) + 1)
            if y in x_right
        ]
        med_r = round(statistics.median(r_low)) if r_low else round(statistics.median(r_mid))
        r_seed_y = y_top + int(h_obj * 0.70)
    else:
        med_r = round(statistics.median(r_mid))
        r_seed_y = (y_mid0 + y_mid1) // 2

    def _find_contiguous_run(
        coords: dict[int, int], seed_y: int, target_x: int, tol: int = 3
    ) -> tuple[int, int] | None:
        if seed_y not in coords or abs(coords[seed_y] - target_x) > tol:
            # Find closest row inside mid band matching target_x
            best_y = None
            for yy in range(y_mid0, y_mid1 + 1):
                if yy in coords and abs(coords[yy] - target_x) <= tol:
                    best_y = yy
                    break
            if best_y is None:
                return None
            seed_y = best_y
        y0 = seed_y
        while (y0 - 1) in coords and abs(coords[y0 - 1] - target_x) <= tol:
            y0 -= 1
        y1 = seed_y
        while (y1 + 1) in coords and abs(coords[y1 + 1] - target_x) <= tol:
            y1 += 1
        # Keep 2px inside the run ends so rounded cap shoulders are never squared off
        if (y1 - y0) < int(h_obj * 0.35):
            return None
        return (y0 + 2, y1 - 2)

    l_run = _find_contiguous_run(x_left, (y_mid0 + y_mid1) // 2, med_l, tol=3)
    r_run = _find_contiguous_run(x_right, r_seed_y, med_r, tol=3)

    if l_run is not None:
        ly0, ly1 = l_run
        for y in range(ly0, ly1 + 1):
            off = y * w
            for x in range(max(0, med_l - 4), med_l):
                alpha_bytes[off + x] = 0
            src_x = min(w - 1, med_l + 3)
            src_p3 = (off + src_x) * 3
            sr, sg, sb = rgb_bytes[src_p3], rgb_bytes[src_p3 + 1], rgb_bytes[src_p3 + 2]
            for x in range(med_l, min(w, med_l + 3)):
                if alpha_bytes[off + x] < 255:
                    alpha_bytes[off + x] = 255
                    p3 = (off + x) * 3
                    rgb_bytes[p3], rgb_bytes[p3 + 1], rgb_bytes[p3 + 2] = sr, sg, sb

    if r_run is not None:
        ry0, ry1 = r_run
        for y in range(ry0, ry1 + 1):
            off = y * w
            for x in range(med_r + 1, min(w, med_r + 5)):
                alpha_bytes[off + x] = 0
            src_x = max(0, med_r - 3)
            src_p3 = (off + src_x) * 3
            sr, sg, sb = rgb_bytes[src_p3], rgb_bytes[src_p3 + 1], rgb_bytes[src_p3 + 2]
            for x in range(max(0, med_r - 2), med_r + 1):
                if alpha_bytes[off + x] < 255:
                    alpha_bytes[off + x] = 255
                    p3 = (off + x) * 3
                    rgb_bytes[p3], rgb_bytes[p3 + 1], rgb_bytes[p3 + 2] = sr, sg, sb

    out = Image.frombytes("RGB", (w, h), bytes(rgb_bytes)).convert("RGBA")
    out.putalpha(Image.frombytes("L", (w, h), bytes(alpha_bytes)))
    return out


def _apply_darkroom_edge_wrap(
    master: Image.Image,
    ambient_rgb: tuple[int, int, int] = (18, 16, 14),
    *,
    cylindrical_falloff: bool = True,
) -> Image.Image:
    """Melt bright studio cutout fringes into warm darkroom ambient and softly wrap side edges."""
    arr = np.asarray(master.convert("RGBA"), dtype=np.float32)
    alpha = master.getchannel("A")
    a_np = np.asarray(alpha, dtype=np.float32)

    # Erode inward ~3-4px and blur to build smooth 0..1 rim weight (1 at silhouette edge, 0 inside)
    inner = np.asarray(
        alpha.filter(ImageFilter.MinFilter(7)).filter(ImageFilter.GaussianBlur(radius=2.4)),
        dtype=np.float32,
    )
    edge_weight = np.clip((255.0 - inner) / 255.0, 0.0, 1.0)

    rgb = arr[:, :, :3].copy()
    luma = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    chroma = rgb.max(axis=2) - rgb.min(axis=2)
    fg = a_np > 0

    # Stronger wrap on bright neutral studio-white edges to eliminate sticker/paper cutout feel
    is_bright_neutral = (luma > 125.0) & (chroma < 28.0)
    blend = np.where(
        is_bright_neutral,
        np.minimum(0.76, 0.68 * edge_weight),
        np.minimum(0.56, 0.45 * edge_weight),
    )
    blend = np.where(fg & (edge_weight > 0.02), blend, 0.0)

    amb = np.array(ambient_rgb, dtype=np.float32)
    inv = (1.0 - blend)[:, :, None]
    rgb = rgb * inv + amb[None, None, :] * blend[:, :, None]

    # Subtle physical cylindrical rim shading along the outermost ~6% left/right body edges
    # so white-studio bounce reflections settle naturally into darkroom lighting.
    if cylindrical_falloff:
        h, w = a_np.shape
        # Estimate canister main horizontal span row-by-row for accurate edge distance
        # Use alpha erosion with larger kernel horizontally (approx 16px = ~4.5% of cylinder width)
        alpha_wide_inner = np.asarray(
            alpha.filter(ImageFilter.MinFilter(19)).filter(ImageFilter.GaussianBlur(radius=8.0)),
            dtype=np.float32,
        )
        rim_band = np.clip((255.0 - alpha_wide_inner) / 255.0, 0.0, 1.0)
        # Apply gentle warm shadow wrap ONLY on bright/mid regions (don't crush black caps/velvet)
        shade_strength = np.where(luma > 75.0, 0.26 * rim_band, 0.08 * rim_band)
        # Slightly stronger on the bottom third where the canister approaches the dark shelf
        y_grad = np.linspace(0.75, 1.25, h, dtype=np.float32)[:, None]
        shade = np.clip(shade_strength * y_grad, 0.0, 0.34)
        shade = np.where(fg, shade, 0.0)
        rgb = rgb * (1.0 - shade[:, :, None]) + amb[None, None, :] * shade[:, :, None]

    out_rgb = Image.fromarray(np.clip(np.round(rgb), 0, 255).astype(np.uint8), mode="RGB")
    out = out_rgb.convert("RGBA")
    out.putalpha(alpha)
    return out


def _enhance_matte_black_unexposed(master: Image.Image) -> Image.Image:
    """Subtly lift specular mid-highlights on the matte-black blank canister for dark-shelf legibility."""
    arr = np.asarray(master.convert("RGBA"), dtype=np.float32)
    rgb = arr[:, :, :3] / 255.0
    a = arr[:, :, 3]
    fg = a > 0
    # Smooth S-lift focused on mid-dark metallic bevels (keeps deep shadow black rich)
    lifted = np.power(np.clip(rgb, 0.0, 1.0), 0.78) * 1.06 + 0.025
    out_rgb = np.where(fg[:, :, None], np.clip(lifted * 255.0, 0.0, 255.0), arr[:, :, :3])
    res = Image.fromarray(np.round(out_rgb).astype(np.uint8), mode="RGB").convert("RGBA")
    res.putalpha(master.getchannel("A"))
    return res


def normalize_canister(
    src_img: Image.Image,
    *,
    bg_rgb: tuple[int, int, int] = (13, 13, 15),
    bg_tolerance: float = 18.0,
    body_height_ratio: float = 0.72,
    center_x_ratio: float = 0.47,
    target_bot_y_work: int = TARGET_BOT_Y_WORK,
    tone_factor: float = 1.0,
    is_unexposed_matte_black: bool = False,
) -> tuple[Image.Image, Image.Image, Image.Image, dict[str, float]]:
    """Matte, height-normalize, and 0px bottom-align a canister image, returning work/master/thumb RGBA."""
    src_rgba = src_img.convert("RGBA")
    eff_bg = _sample_corner_bg_rgb(src_rgba.convert("RGB"), bg_rgb)
    is_bright_studio_bg = (
        not _has_transparent_corners(src_rgba)
        and (eff_bg[0] + eff_bg[1] + eff_bg[2]) / 3.0 >= 70.0
    )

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
    canvas = _straighten_canister_sidewalls(canvas)

    if abs(tone_factor - 1.0) >= 1e-3:
        canvas = _apply_tone_scale(canvas, tone_factor)

    master = canvas.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    if is_unexposed_matte_black and is_bright_studio_bg:
        master = _enhance_matte_black_unexposed(master)
    if is_bright_studio_bg:
        master = _apply_darkroom_edge_wrap(master, cylindrical_falloff=not is_unexposed_matte_black)
    thumb = master.resize((THUMB_W, THUMB_H), Image.Resampling.LANCZOS)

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
    *,
    title: str | None = None,
) -> Path:
    """Render Gate 3 review collage: drying-cabinet shelf view + 5x6 shadowbox simulation."""
    f_title = _load_font(D_DIN_BOLD, 22)
    f_sub = _load_font(D_DIN_REG, 14)
    f_lbl = _load_font(D_DIN_REG, 12)

    cols_s = 6 if len(stock_ids) > 12 else min(4, max(1, len(stock_ids)))
    rows_s = max(1, (len(stock_ids) + cols_s - 1) // cols_s)
    cell_w, cell_h = 176, 224
    shelf_h = 18
    left_w = 40 + cols_s * cell_w + (cols_s - 1) * 10 + 40
    left_h = 90 + rows_s * (cell_h + shelf_h + 24) + 30

    # Right panel: 5x6 shadowbox simulation
    sb_cols, sb_rows = 5, max(2, (len(stock_ids) + 4) // 5)
    sb_cell_w, sb_cell_h = 104, 134
    right_w = 48 + sb_cols * sb_cell_w + 48
    total_w = left_w + right_w + 24
    total_h = max(left_h, 90 + sb_rows * sb_cell_h + 80)

    sheet = Image.new("RGB", (total_w, total_h), (13, 13, 15))
    draw = ImageDraw.Draw(sheet)

    draw.text(
        (32, 22),
        title or f"CANISTER NORMALIZATION & SHADOWBOX REVIEW ({len(stock_ids)} ITEMS)",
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
    for idx, stock_id in enumerate(stock_ids):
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
            draw.text((x0 + 4, base_y + shelf_h + 4), stock_id[:24], fill=(158, 155, 147), font=f_lbl)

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


def render_edge_zoom_audit(
    items: list[tuple[str, Path]],
    out_path: Path,
) -> Path:
    """Render 300%-zoom darkroom (#0D0D0F) inspection crops of left velvet, right wall, and bottom cap."""
    f_title = _load_font(D_DIN_BOLD, 20)
    f_lbl = _load_font(D_DIN_REG, 13)
    crop_w, crop_h = 90, 90
    zoom = 3
    zw, zh = crop_w * zoom, crop_h * zoom
    pad = 16
    row_h = zh + 34
    header_h = 58
    total_w = pad + 3 * (zw + pad)
    total_h = header_h + len(items) * row_h + pad
    sheet = Image.new("RGB", (total_w, total_h), (13, 13, 15))
    draw = ImageDraw.Draw(sheet)
    draw.text(
        (pad, 16),
        "300% DARKROOM EDGE AUDIT (#0D0D0F): LEFT VELVET · RIGHT WALL · BOTTOM CAP BASELINE (y=807)",
        fill=(242, 240, 235),
        font=f_title,
    )
    for r_idx, (sid, path) in enumerate(items):
        if not path.exists():
            continue
        im = Image.open(path).convert("RGBA")
        bg = Image.new("RGB", im.size, (13, 13, 15))
        bg.paste(im, (0, 0), mask=im.getchannel("A"))
        y0 = header_h + r_idx * row_h
        crops = [
            ("LEFT VELVET", (95, 390, 95 + crop_w, 390 + crop_h)),
            ("RIGHT WALL", (460, 390, 460 + crop_w, 390 + crop_h)),
            ("BOTTOM CAP", (295, 735, 295 + crop_w, 735 + crop_h)),
        ]
        for c_idx, (clabel, box) in enumerate(crops):
            x0 = pad + c_idx * (zw + pad)
            zoomed = bg.crop(box).resize((zw, zh), Image.Resampling.NEAREST)
            sheet.paste(zoomed, (x0, y0 + 20))
            if c_idx == 2:
                # Draw amber hairline at y=807 inside the zoomed crop
                line_y = y0 + 20 + (807 - box[1]) * zoom + zoom - 1
                draw.line([(x0, line_y), (x0 + zw, line_y)], fill=(217, 138, 43), width=1)
            draw.rectangle([x0, y0 + 20, x0 + zw, y0 + 20 + zh], outline=(55, 50, 44), width=1)
            draw.text((x0, y0 + 2), f"{sid} · {clabel}", fill=(180, 170, 154), font=f_lbl)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, format="PNG")
    return out_path


def run_import_dir(
    *,
    import_dir: Path,
    out_dir: Path,
    shells_out_dir: Path,
    body_height_ratio: float = 0.85,
    center_x_ratio: float = 0.515,
    tone_normalize: bool = False,
    review_active_out: Path | None = None,
    review_shells_out: Path | None = None,
    edge_zoom_out: Path | None = None,
) -> tuple[dict[str, dict[str, float]], dict[str, dict[str, float]]]:
    """Import and normalize all mapped New Version JPEGs directly into canisters/ and canisters/shells/."""
    loaded_active: list[tuple[str, Image.Image]] = []
    loaded_shells: list[tuple[str, Image.Image]] = []
    unmapped: list[str] = []

    for entry in sorted(import_dir.iterdir()):
        if not entry.is_file() or entry.suffix.lower() not in {".png", ".webp", ".jpg", ".jpeg"}:
            continue
        mapping = NEW_VERSION_IMPORT_MAP.get(entry.name)
        if mapping is None:
            unmapped.append(entry.name)
            continue
        sid, is_shell = mapping
        im = Image.open(entry).convert("RGBA")
        if is_shell:
            loaded_shells.append((sid, im))
        else:
            loaded_active.append((sid, im))

    if unmapped:
        print(f"WARNING: unmapped files in {import_dir}: {unmapped}", file=sys.stderr)

    # Compute optional gentle tone normalization across all non-black canisters together
    all_loaded = loaded_active + loaded_shells
    tone_factors: dict[str, float] = {sid: 1.0 for sid, _ in all_loaded}
    if tone_normalize and len(all_loaded) > 1:
        lumas = {}
        for sid, im in all_loaded:
            if sid == "unexposed_black":
                continue
            matted = matte_canister_image(im)
            lumas[sid] = _compute_mean_luma(matted)
        target_luma = statistics.median(lumas.values())
        for sid, luma in lumas.items():
            if luma > 1.0:
                tone_factors[sid] = max(0.95, min(1.05, target_luma / luma))

    def _export(items: list[tuple[str, Image.Image]], dest_dir: Path) -> dict[str, dict[str, float]]:
        dest_dir.mkdir(parents=True, exist_ok=True)
        thumbs_dir = dest_dir / "thumbs"
        thumbs_dir.mkdir(parents=True, exist_ok=True)
        res: dict[str, dict[str, float]] = {}
        for sid, im in items:
            _, master, thumb, metrics = normalize_canister(
                im,
                body_height_ratio=body_height_ratio,
                center_x_ratio=center_x_ratio,
                tone_factor=tone_factors[sid],
                is_unexposed_matte_black=(sid == "unexposed_black"),
            )
            master.save(dest_dir / f"{sid}.png", format="PNG", optimize=True)
            master.save(dest_dir / f"{sid}.webp", format="WEBP", quality=92, method=6)
            thumb.save(thumbs_dir / f"{sid}.webp", format="WEBP", quality=88, method=6)
            res[sid] = metrics
        return res

    active_res = _export(loaded_active, out_dir)
    shells_res = _export(loaded_shells, shells_out_dir)

    if review_active_out is not None:
        all_pal_ids = [s["stock_id"] for s in json.loads(PALETTES_PATH.read_text(encoding="utf-8"))["stocks"]]
        render_review_collage(
            all_pal_ids,
            out_dir,
            review_active_out,
            title=f"ACTIVE CANISTERS REVIEW ({len(all_pal_ids)} ITEMS · {len(active_res)} NEW)",
        )
    if review_shells_out is not None:
        shell_ids = [sid for sid, _ in loaded_shells]
        render_review_collage(
            shell_ids,
            shells_out_dir,
            review_shells_out,
            title=f"NEWLY ACTIVATED BONUS DONOR SHELLS ({len(shell_ids)} ITEMS)",
        )
    if edge_zoom_out is not None:
        audit_targets = [
            ("ilford_hp5_plus", out_dir / "ilford_hp5_plus.png"),
            ("ilford_fp4_plus", out_dir / "ilford_fp4_plus.png"),
            ("ilford_delta_3200", out_dir / "ilford_delta_3200.png"),
            ("fuji_industrial_100", shells_out_dir / "fuji_industrial_100.png"),
            ("kodak_kodachrome_64", out_dir / "kodak_kodachrome_64.png"),
            ("kodak_vision3_250d", out_dir / "kodak_vision3_250d.png"),
            ("unexposed_black", out_dir / "unexposed_black.png"),
        ]
        render_edge_zoom_audit(audit_targets, edge_zoom_out)

    return active_res, shells_res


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
    skip_missing: bool = False,
) -> dict[str, dict[str, float]]:
    data = json.loads(palettes_path.read_text(encoding="utf-8"))
    ordered_ids = [s["stock_id"] for s in data["stocks"]]
    if only_stocks:
        ordered_ids = [sid for sid in ordered_ids if sid in only_stocks]

    bg_rgb = _hex_to_rgb(bg_hex)
    loaded: list[tuple[str, Image.Image]] = []
    missing_ids: list[str] = []
    for sid in ordered_ids:
        raw_path = next(
            (cand for ext in (".png", ".webp", ".jpg", ".jpeg") if (cand := raw_dir / f"{sid}{ext}").exists()),
            None,
        )
        if raw_path is None:
            missing_ids.append(sid)
            continue
        loaded.append((sid, Image.open(raw_path).convert("RGBA")))

    if not loaded:
        if skip_missing:
            print(f"No raw images found in {raw_dir} yet (0 normalized, {len(missing_ids)} pending).")
            return {}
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
            is_unexposed_matte_black=(sid == "unexposed_black"),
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

        # Synthetic white-studio white-label canister with baked gray floor shadow
        white_img = Image.new("RGB", (1200, 1500), (255, 255, 255))
        wd = ImageDraw.Draw(white_img)
        # Baked gray floor shadow extending below bottom cap
        wd.ellipse([260, 1340, 960, 1435], fill=(212, 212, 212))
        # Black velvet left lip
        wd.rectangle([240, 290, 310, 1290], fill=(22, 22, 24))
        # Near-white label cylinder (232,232,232 vs 255 bg)
        wd.rectangle([300, 280, 920, 1300], fill=(232, 232, 232))
        # Dark circular caps positioned at realistic proportions (~10-16% & ~88-99%)
        wd.ellipse([290, 220, 934, 345], fill=(24, 24, 26))
        wd.ellipse([290, 1275, 934, 1385], fill=(24, 24, 26))
        # Hollow top spool
        wd.ellipse([490, 140, 734, 230], fill=(18, 18, 20))
        _, w_master, _, w_metrics = normalize_canister(
            white_img, body_height_ratio=0.85, center_x_ratio=0.515
        )
        assert w_metrics["master_y_bot"] == 807.0, f"White-bg y_bot mismatch: {w_metrics['master_y_bot']}"
        assert w_master.getpixel((0, 0))[3] == 0
        # White label interior must stay 100% opaque (no white-on-white leak)
        assert w_master.getpixel((490, 460))[3] == 255, "White label interior leaked transparent!"
        # Below bottom cap baseline must be fully transparent (floor shadow stripped)
        assert w_master.getpixel((340, 816))[3] == 0, "Baked studio floor shadow was not stripped!"
        # Top cap rim pixel must not have a bright white halo
        cap_px = w_master.getpixel((340, 96))
        assert cap_px[3] == 0 or (cap_px[0] + cap_px[1] + cap_px[2]) / 3.0 < 180.0

        print(
            f"SELF-TEST PASSED: 4 dark-bg + 1 white-studio white-label canister aligned "
            f"(y_bot={y_bots[0]:.0f}px, white_y_bot={w_metrics['master_y_bot']:.0f}px, leader_cx={leader_cx:.1f}px)"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Normalize AI-generated 35mm canister assets (ADR-015 v4)")
    parser.add_argument("--raw-dir", type=Path, default=None)
    parser.add_argument("--out-dir", type=Path, default=None)
    parser.add_argument("--palettes", type=Path, default=None)
    parser.add_argument("--import-dir", type=Path, default=None, help="Import & split New Version JPEGs using canonical mapping")
    parser.add_argument("--shells", action="store_true", help="Normalize bonus donor shell assets from scratch/ai_shells_raw/")
    parser.add_argument("--skip-missing", action="store_true", help="Skip entries missing raw images without failing")
    parser.add_argument("--bg-hex", type=str, default="#0D0D0F")
    parser.add_argument("--bg-tolerance", type=float, default=18.0)
    parser.add_argument("--body-height-ratio", type=float, default=0.85)
    parser.add_argument("--center-x-ratio", type=float, default=0.515)
    parser.add_argument("--tone-normalize", action="store_true")
    parser.add_argument("--stocks", type=str, default="", help="Optional comma-separated stock_id filter")
    parser.add_argument("--review-out", type=Path, default=None)
    parser.add_argument("--review-shells-out", type=Path, default=None)
    parser.add_argument("--edge-zoom-out", type=Path, default=None)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        run_self_test()
        return

    if args.import_dir is not None:
        out_dir = args.out_dir or DEFAULT_OUT_DIR
        shells_out_dir = out_dir / "shells"
        active_res, shells_res = run_import_dir(
            import_dir=args.import_dir,
            out_dir=out_dir,
            shells_out_dir=shells_out_dir,
            body_height_ratio=args.body_height_ratio,
            center_x_ratio=args.center_x_ratio,
            tone_normalize=args.tone_normalize,
            review_active_out=args.review_out,
            review_shells_out=args.review_shells_out,
            edge_zoom_out=args.edge_zoom_out,
        )
        print(f"=== ACTIVE CANISTERS ({len(active_res)}) ===")
        for sid, m in active_res.items():
            print(f"  {sid:26s} -> y_bot={m['master_y_bot']:.0f}, body_h={m['master_body_h']:.0f}, cx={m['master_body_cx']:.1f}")
        print(f"=== BONUS DONOR SHELLS ({len(shells_res)}) ===")
        for sid, m in shells_res.items():
            print(f"  {sid:26s} -> y_bot={m['master_y_bot']:.0f}, body_h={m['master_body_h']:.0f}, cx={m['master_body_cx']:.1f}")
        return

    if args.shells:
        raw_dir = args.raw_dir or (ROOT / "scratch" / "ai_shells_raw")
        out_dir = args.out_dir or (DEFAULT_OUT_DIR / "shells")
        palettes_path = args.palettes or (ROOT / "scripts" / "specs" / "donor_shells.json")
        skip_missing = True
    else:
        raw_dir = args.raw_dir or DEFAULT_RAW_DIR
        out_dir = args.out_dir or DEFAULT_OUT_DIR
        palettes_path = args.palettes or PALETTES_PATH
        skip_missing = bool(args.skip_missing)

    only = {s.strip() for s in args.stocks.split(",") if s.strip()} or None
    try:
        results = run_batch(
            raw_dir=raw_dir,
            out_dir=out_dir,
            palettes_path=palettes_path,
            bg_hex=args.bg_hex,
            bg_tolerance=args.bg_tolerance,
            body_height_ratio=args.body_height_ratio,
            center_x_ratio=args.center_x_ratio,
            tone_normalize=args.tone_normalize,
            review_out=args.review_out,
            only_stocks=only,
            skip_missing=skip_missing,
        )
    except FileNotFoundError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc

    for sid, m in results.items():
        print(
            f"normalized {sid:24s} -> master_y_bot={m['master_y_bot']:.0f}, "
            f"body_h={m['master_body_h']:.0f}, cx={m['master_body_cx']:.1f}"
        )
    if args.shells:
        total_spec = len(json.loads(palettes_path.read_text(encoding="utf-8"))["stocks"])
        print(f"shells summary: {len(results)} normalized, {max(0, total_spec - len(results))} pending in {raw_dir}")


if __name__ == "__main__":
    main()
