"""Generate 13 studio-lit 35mm film canisters (v3.3 geometry, light-trap flange, dual-light shading).

Rasters 12 pure-vector SVG wrap-around labels (`scripts/canister_labels/*.svg`) via
ImageMagick Librsvg (`magick RSVG:`), projects them onto a 35mm cylindrical body with:
  1. Clear 7%-9% protruding left velvet/metal light-trap flange with beveled edge highlight & seam shadow
  2. Natural micro top-down perspective (PERSP_TOP=0.065, PERSP_BOT=0.095) & stockier silhouette
  3. Dual-light studio shading (left vertical softbox specular + far-right rim light + 1px cap highlights)
  4. 2x supersampled Lanczos downsampling -> `660x840` RGBA PNG + WebP + `160x204` shadowbox thumb WebP.
"""

from __future__ import annotations

import argparse
import io
import math
import random
import subprocess
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
LABEL_DIR = ROOT / "scripts" / "canister_labels"
DEFAULT_OUT_DIR = ROOT / "frontend" / "public" / "canisters"

OUT_W, OUT_H = 660, 840
THUMB_W, THUMB_H = 160, 204
SCALE = 2
W, H = OUT_W * SCALE, OUT_H * SCALE

# v3.3 natural micro top-down perspective
PERSP_TOP = 0.065
PERSP_BOT = 0.095


@dataclass(frozen=True)
class CanisterSpec:
    filename: str
    svg_name: str | None
    material: str  # "enamel" | "matte_label" | "anodized_black"


SPECS: list[CanisterSpec] = [
    CanisterSpec("unexposed_black.png", None, "anodized_black"),
    CanisterSpec("fuji_provia_100f.png", "fuji_provia_100f.svg", "enamel"),
    CanisterSpec("kodak_ektachrome_e100.png", "kodak_ektachrome_e100.svg", "enamel"),
    CanisterSpec("fuji_velvia_50.png", "fuji_velvia_50.svg", "enamel"),
    CanisterSpec("kodak_portra_160.png", "kodak_portra_160.svg", "enamel"),
    CanisterSpec("kodak_portra_400.png", "kodak_portra_400.svg", "enamel"),
    CanisterSpec("kodak_ektar_100.png", "kodak_ektar_100.svg", "enamel"),
    CanisterSpec("cinestill_800t.png", "cinestill_800t.svg", "enamel"),
    CanisterSpec("kodak_vision3_250d.png", "kodak_vision3_250d.svg", "matte_label"),
    CanisterSpec("kodak_vision3_500t.png", "kodak_vision3_500t.svg", "matte_label"),
    CanisterSpec("kodak_vision3_50d.png", "kodak_vision3_50d.svg", "matte_label"),
    CanisterSpec("ilford_hp5_plus.png", "ilford_hp5_plus.svg", "enamel"),
    CanisterSpec("kodak_trix_400.png", "kodak_trix_400.svg", "enamel"),
]


def _cylinder_lighting(u: float, theta: float, material: str) -> tuple[float, float]:
    """Return (diffuse_shade, specular_add) for normalized width u in [0, 1]."""
    lambert = max(0.0, math.cos(theta)) ** 0.70
    key = math.exp(-((u - 0.275) / 0.21) ** 2)
    rim = math.exp(-((u - 0.92) / 0.065) ** 2)

    if material == "matte_label":
        shade = 0.36 + 0.44 * lambert + 0.28 * key + 0.24 * rim
        spec = 13.0 * math.exp(-((u - 0.265) / 0.065) ** 2) + 9.0 * math.exp(-((u - 0.93) / 0.035) ** 2)
    elif material == "anodized_black":
        shade = 0.44 + 0.44 * lambert + 0.36 * key + 0.40 * rim
        spec = 22.0 * math.exp(-((u - 0.265) / 0.06) ** 2) + 18.0 * math.exp(-((u - 0.925) / 0.032) ** 2)
    else:  # enamel metal cassette
        shade = 0.34 + 0.46 * lambert + 0.34 * key + 0.28 * rim
        spec = 42.0 * math.exp(-((u - 0.265) / 0.044) ** 2) + 16.0 * math.exp(-((u - 0.925) / 0.028) ** 2)

    return max(0.24, min(1.22, shade)), spec


def _rasterize_svg_texture(svg_path: Path, tex_w: int, tex_h: int) -> Image.Image:
    """Rasterize wrap-around SVG label at target super-sampled dimensions using ImageMagick RSVG."""
    proc = subprocess.run(
        [
            "magick",
            "-background",
            "none",
            "-density",
            "300",
            f"RSVG:{svg_path}",
            "-resize",
            f"{tex_w}x{tex_h}!",
            "png32:-",
        ],
        capture_output=True,
        check=True,
    )
    return Image.open(io.BytesIO(proc.stdout)).convert("RGB")


def _make_anodized_black_texture(tex_w: int, tex_h: int) -> Image.Image:
    """Generate fine bead-blasted matte black anodized metal texture."""
    rng = random.Random(42)
    tile_w, tile_h = 256, 256
    tile = Image.new("RGB", (tile_w, tile_h))
    px = tile.load()
    for y in range(tile_h):
        for x in range(tile_w):
            v = 28 + rng.randint(-3, 3)
            px[x, y] = (v, v, v + 1)
    tex = Image.new("RGB", (tex_w, tile_h))
    for x in range(0, tex_w, tile_w):
        tex.paste(tile, (x, 0))
    full = Image.new("RGB", (tex_w, tex_h))
    for y in range(0, tex_h, tile_h):
        full.paste(tex, (0, y))
    return full


def _apply_vertical_ao(tex: Image.Image, depth_px: int = 24) -> Image.Image:
    """Darken top & bottom texture edges before MESH warp so cap AO follows the elliptical curve."""
    tw, th = tex.size
    ao_col = Image.new("RGB", (1, th), (255, 255, 255))
    ao_px = ao_col.load()
    for y in range(depth_px):
        t = y / depth_px
        v = int(round(138 + 117 * (t**0.6)))
        ao_px[0, y] = (v, v, v)
        ao_px[0, th - 1 - y] = (v, v, v)
    return ImageChops.multiply(tex, ao_col.resize((tw, th), Image.Resampling.NEAREST))


def _gaussian_blur_1d(vals: list[float], sigma: float, start_idx: int, end_idx: int) -> list[float]:
    """Smooth interior slice [start_idx, end_idx) with a 1D normalized Gaussian kernel."""
    radius = int(math.ceil(sigma * 3.0))
    weights = [math.exp(-0.5 * (d / sigma) ** 2) for d in range(-radius, radius + 1)]
    out = vals[:]
    n = len(vals)
    for i in range(start_idx, min(end_idx, n)):
        acc = 0.0
        w_sum = 0.0
        for d, w in zip(range(-radius, radius + 1), weights):
            j = max(0, min(n - 1, i + d))
            acc += vals[j] * w
            w_sum += w
        out[i] = acc / w_sum
    return out


def _warp_and_shade_unified_shell(
    tex: Image.Image,
    flange_w: int,
    body_w: int,
    body_h: int,
    ry_top: int,
    ry_bot: int,
    material: str,
) -> Image.Image:
    """Project protruding left tangent flange + cylinder body with C1 tangent geometry and C-inf lighting."""
    tex = _apply_vertical_ao(tex, depth_px=24)
    tex_w, tex_h = tex.size

    u_edge_lo, u_cyl_start, u_end = 0.0885, 0.090, 0.805
    max_sin = 0.992
    max_theta = math.asin(max_sin)
    radius_px = body_w / 2.0
    total_w = flange_w + body_w
    out_h = body_h + ry_bot

    # Exact 3D tangent-to-circle geometry in normalized circle units (radius = 1.0)
    x_lip = -(radius_px + flange_w) / radius_px
    x_t = -1.0 / abs(x_lip)
    z_t = math.sqrt(1.0 - x_t * x_t)
    theta_t = math.asin(x_t)
    x_t_px = flange_w + (x_t + 1.0) * radius_px
    u_at_t = u_cyl_start + (u_end - u_cyl_start) * (0.5 + 0.5 * (theta_t / max_theta))

    def _shell_geom(x_px: float) -> tuple[float, float]:
        x_norm = (x_px - flange_w - radius_px) / radius_px
        if x_norm <= x_t:
            frac = max(0.0, (x_norm - x_lip) / (x_t - x_lip))
            return z_t * frac, theta_t
        s = max(-max_sin, min(max_sin, x_norm))
        return math.sqrt(max(0.0, 1.0 - s * s)), math.asin(s)

    def _tex_u(x_px: float) -> float:
        if x_px <= flange_w:
            return u_edge_lo + (u_cyl_start - u_edge_lo) * max(0.0, x_px / flange_w)
        if x_px < x_t_px:
            return u_cyl_start + (u_at_t - u_cyl_start) * ((x_px - flange_w) / (x_t_px - flange_w))
        s = max(-max_sin, min(max_sin, (x_px - flange_w - radius_px) / radius_px))
        theta = math.asin(s)
        return u_cyl_start + (u_end - u_cyl_start) * (0.5 + 0.5 * (theta / max_theta))

    # Single unified C1-continuous MESH across [0, total_w] keeping main sticker centered on drum
    strips = 260
    mesh = []
    for i in range(strips):
        x0 = round(i * total_w / strips)
        x1 = round((i + 1) * total_w / strips)
        if x1 <= x0:
            continue
        z0, _ = _shell_geom(x0)
        z1, _ = _shell_geom(x1)
        top0 = ry_top * z0
        bot0 = body_h + ry_bot * z0
        top1 = ry_top * z1
        bot1 = body_h + ry_bot * z1

        sx0 = _tex_u(x0) * tex_w
        sx1 = _tex_u(x1) * tex_w
        sy_top0 = -top0 * (tex_h / (bot0 - top0))
        sy_bot0 = (out_h - top0) * (tex_h / (bot0 - top0))
        sy_top1 = -top1 * (tex_h / (bot1 - top1))
        sy_bot1 = (out_h - top1) * (tex_h / (bot1 - top1))
        mesh.append(((x0, 0, x1, out_h), (sx0, sy_top0, sx0, sy_bot0, sx1, sy_bot1, sx1, sy_top1)))

    warped = tex.transform((total_w, out_h), Image.Transform.MESH, mesh, Image.Resampling.BILINEAR)

    # C-infinity-smoothed unified surface-normal lighting (eliminates Mach-band crease at tangent point)
    raw_shade: list[float] = []
    raw_spec: list[float] = []
    for x in range(total_w):
        _, theta = _shell_geom(x + 0.5)
        u_light = 0.5 + 0.5 * (theta / max_theta)
        shade, spec_v = _cylinder_lighting(u_light, theta, material)
        if x < flange_w:
            shade *= 0.96 + 0.04 * (x / flange_w)
        raw_shade.append(shade)
        raw_spec.append(spec_v)

    shade_vals = _gaussian_blur_1d(raw_shade, sigma=10.0, start_idx=5, end_idx=total_w - 5)
    spec_vals = _gaussian_blur_1d(raw_spec, sigma=10.0, start_idx=5, end_idx=total_w - 5)

    rim_boost = 30.0 if material in ("enamel", "anodized_black") else 20.0
    shade_row = Image.new("RGB", (total_w, 1))
    spec_row = Image.new("RGB", (total_w, 1))
    sh_px = shade_row.load()
    sp_px = spec_row.load()
    for x in range(total_w):
        shade = shade_vals[x]
        spec_v = spec_vals[x]
        if x < 5:
            fold_t = (x + 0.5) / 5.0
            shade *= 0.78 + 0.22 * fold_t
            spec_v += rim_boost * math.sin(fold_t * math.pi)
        mul = min(255, int(round(min(1.0, shade) * 255)))
        over = max(0, int(round((shade - 1.0) * 180)))
        sh_px[x, 0] = (mul, mul, mul)
        sp = min(255, int(round(spec_v)) + over)
        sp_px[x, 0] = (sp, sp, sp)

    lit = ImageChops.multiply(warped, shade_row.resize((total_w, out_h), Image.Resampling.NEAREST))
    lit = ImageChops.add(lit, spec_row.resize((total_w, out_h), Image.Resampling.NEAREST))

    # Unified C1 silhouette mask across flange + cylinder (right-angle outer flange corners)
    top_pts: list[tuple[float, float]] = [(0.0, 3.0), (3.0, 0.0)]
    bot_pts: list[tuple[float, float]] = [(0.0, float(body_h) - 3.0), (3.0, float(body_h))]
    for x in range(4, total_w + 1):
        z, _ = _shell_geom(float(x))
        top_pts.append((float(x), ry_top * z))
        bot_pts.append((float(x), body_h + ry_bot * z))
    poly = top_pts + list(reversed(bot_pts))
    mask = Image.new("L", (total_w, out_h), 0)
    ImageDraw.Draw(mask).polygon(poly, fill=255)

    rgba = lit.convert("RGBA")
    rgba.putalpha(mask)
    return rgba


def _draw_curved_cap_wall(
    cap_w: int,
    cap_h: int,
    ry: int,
    is_top: bool,
) -> Image.Image:
    """Draw curved crimped anodized metal cap outer wall with crisp 1px machined highlights."""
    out_h = cap_h + ry
    wall = Image.new("RGBA", (cap_w + 1, out_h), (0, 0, 0, 0))
    wd = ImageDraw.Draw(wall)
    for lx in range(cap_w + 1):
        u = lx / cap_w
        s = (u - 0.5) * 2.0 * 0.992
        theta = math.asin(max(-0.992, min(0.992, s)))
        c_theta = math.cos(theta)
        sag = ry * c_theta
        shade, spec_v = _cylinder_lighting(u, theta, "anodized_black")
        base = 38 if is_top else 30
        val = int(max(14, min(124, base * shade + spec_v * 1.15)))

        local_h = cap_h
        y0 = int(round(sag))
        y1 = int(round(sag + local_h))
        wd.line([(lx, y0), (lx, y1)], fill=(val, val, val + 2, 255))

        if is_top:
            hl = int(min(198, 86 * shade + spec_v * 2.0))
            wd.point((lx, y0 + 1), fill=(hl, hl, hl + 5, 225))
            wd.point((lx, y0 + 2), fill=(hl, hl, hl + 5, 165))
            wd.point((lx, y1 - 1), fill=(6, 6, 8, 240))
        else:
            wd.point((lx, y0), fill=(8, 8, 10, 230))
            wd.point((lx, y0 + 1), fill=(12, 12, 14, 210))
            bot_hl = int(min(165, 62 * shade + spec_v * 1.6))
            wd.point((lx, y1 - 2), fill=(bot_hl, bot_hl, bot_hl + 4, 200))
            wd.point((lx, y1 - 1), fill=(6, 6, 8, 240))
    return wall


def _draw_velvet_rimmed_flange(
    cx_left: int,
    flange_w: int,
    body_y0: int,
    body_y1: int,
) -> Image.Image:
    """Draw right-angle plush matte-black velvet light-trap cushion protruding around left/top/bottom flange."""
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    lip_x_outer = cx_left - flange_w
    vx0 = lip_x_outer - 16
    vx1 = cx_left + 10
    vy0 = body_y0 - 14
    vy1 = body_y1 + 6

    vw = vx1 - vx0 + 1
    vh = vy1 - vy0 + 1
    velvet = Image.new("RGBA", (vw, vh), (0, 0, 0, 0))
    vd = ImageDraw.Draw(velvet)
    vd.rounded_rectangle([0, 0, vw - 1, vh - 1], radius=8, fill=(12, 12, 15, 255))

    rng = random.Random(108)
    vpx = velvet.load()
    for py in range(vh):
        is_top_lip = py < 16
        for px_i in range(vw):
            if vpx[px_i, py][3] == 0:
                continue
            is_outer_lip = px_i < 16
            # Woven fuzzy plush felt speckle: deep matte jet-black with subtle bright woven nap glints
            base = 16 if (is_top_lip or is_outer_lip) else 11
            if rng.random() < 0.14:
                v = min(52, base + rng.randint(12, 30))
            else:
                v = max(6, min(26, base + rng.randint(-3, 5)))
            vpx[px_i, py] = (v, v, v + 1, 255)

    # Subtle outer fuzzy rim glints along top & left cushion edge so velvet silhouette reads clearly
    vd.line([(2, 6), (2, vh - 7)], fill=(48, 50, 56, 150), width=1)
    vd.line([(6, 1), (vw - 8, 1)], fill=(54, 56, 62, 160), width=1)
    layer.alpha_composite(velvet, (vx0, vy0))

    # Crisp 2px dark contact shadow where the right-angle metal flange sits in front of the velvet cushion
    ld = ImageDraw.Draw(layer)
    ld.line([(lip_x_outer - 1, body_y0 - 1), (lip_x_outer - 1, body_y1 + 1)], fill=(4, 4, 6, 225), width=2)
    ld.line([(lip_x_outer, body_y0 - 1), (cx_left, body_y0 - 1)], fill=(4, 4, 6, 210), width=2)
    return layer


def render_canister(spec: CanisterSpec) -> Image.Image:
    """Render a v3.3 studio-lit 3D 35mm canister at 2x supersampling and downsample to 660x840."""
    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))

    # Geometry (2x scale: 1320x1680), stockier silhouette & centered with left tangent flange
    cx_left, cx_right = 307, 1075
    cx_mid = (cx_left + cx_right) // 2  # 691
    body_w = cx_right - cx_left  # 768
    flange_w = round(body_w * 0.076)  # ~58px at 2x scale (29px at 1x)
    body_h = 986
    ry_top = round((body_w / 2) * PERSP_TOP)  # 25 px
    ry_bot = round((body_w / 2) * PERSP_BOT)  # 36 px

    top_x0, top_x1 = cx_left - 8, cx_right + 8
    top_w = top_x1 - top_x0  # 784
    ry_cap_top = round((top_w / 2) * PERSP_TOP)  # 25 px
    cap_h_top = 64

    bot_x0, bot_x1 = cx_left - 6, cx_right + 6
    bot_w = bot_x1 - bot_x0  # 780
    ry_cap_bot = round((bot_w / 2) * PERSP_BOT)  # 37 px
    cap_h_bot = 66

    top_cap_cy = 342
    body_y0 = top_cap_cy + cap_h_top - 6  # 400: overlaps cleanly under top cap across full tangent width
    body_y1 = body_y0 + body_h  # 1386
    bot_cap_y = body_y1 - 6  # 1380: overlaps cleanly under bottom cap across full tangent width

    # 1. Curved elliptical ground contact shadow seated tightly under bottom cap
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.ellipse([236, 1442, 1110, 1554], fill=(0, 0, 0, 190))
    shadow = shadow.filter(ImageFilter.GaussianBlur(24))
    canvas.alpha_composite(shadow)

    # 2. Inward-opening matte-black velvet lip behind outer edge, then one unified continuous shell + flange
    if spec.svg_name is None:
        tex = _make_anodized_black_texture(2000, 1120)
    else:
        tex = _rasterize_svg_texture(LABEL_DIR / spec.svg_name, 2000, 1120)

    velvet_flange = _draw_velvet_rimmed_flange(cx_left, flange_w, body_y0, body_y1)
    canvas.alpha_composite(velvet_flange)

    shell_rgba = _warp_and_shade_unified_shell(tex, flange_w, body_w, body_h, ry_top, ry_bot, spec.material)
    canvas.alpha_composite(shell_rgba, (cx_left - flange_w, body_y0))

    # 4. Bottom crimped anodized metal end-cap
    bot_wall = _draw_curved_cap_wall(bot_w, cap_h_bot, ry_cap_bot, is_top=False)
    canvas.alpha_composite(bot_wall, (bot_x0, bot_cap_y))

    # 5. Top crimped anodized metal end-cap: elliptical top deck + curved front wall
    top_deck = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    td = ImageDraw.Draw(top_deck)
    deck_fill = Image.new("RGBA", (top_w + 1, ry_cap_top * 2 + 1), (0, 0, 0, 0))
    dfd = ImageDraw.Draw(deck_fill)
    for lx in range(top_w + 1):
        u = lx / top_w
        theta = (u - 0.5) * math.pi * 0.92
        shade, spec_v = _cylinder_lighting(u, theta, "anodized_black")
        c = int(max(18, min(82, 28 * shade + spec_v * 0.72)))
        dfd.line([(lx, 0), (lx, ry_cap_top * 2)], fill=(c, c, c + 2, 255))
    deck_mask = Image.new("L", (top_w + 1, ry_cap_top * 2 + 1), 0)
    ImageDraw.Draw(deck_mask).ellipse([0, 0, top_w, ry_cap_top * 2], fill=255)
    deck_fill.putalpha(deck_mask)
    top_deck.alpha_composite(deck_fill, (top_x0, top_cap_cy - ry_cap_top))

    td.ellipse(
        [top_x0, top_cap_cy - ry_cap_top, top_x1, top_cap_cy + ry_cap_top],
        outline=(118, 122, 130, 210),
        width=2,
    )
    well_inset = 36
    ry_well = round(((top_w / 2) - well_inset) * PERSP_TOP)
    td.ellipse(
        [top_x0 + well_inset, top_cap_cy - ry_well + 2, top_x1 - well_inset, top_cap_cy + ry_well + 2],
        fill=(18, 19, 22, 215),
        outline=(74, 76, 84, 175),
        width=2,
    )
    canvas.alpha_composite(top_deck)

    top_wall = _draw_curved_cap_wall(top_w, cap_h_top, ry_cap_top, is_top=True)
    canvas.alpha_composite(top_wall, (top_x0, top_cap_cy))

    # 6. Top 35mm nylon spool spindle (matching PERSP_TOP)
    spindle = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    spd = ImageDraw.Draw(spindle)

    collar_w = 420
    collar_x0 = cx_mid - collar_w // 2
    ry_collar = round((collar_w / 2) * PERSP_TOP)
    collar_cy = top_cap_cy - 5
    collar_h = 24
    for lx in range(collar_w + 1):
        u = lx / collar_w
        theta = (u - 0.5) * math.pi * 0.92
        sag = ry_collar * math.cos(theta)
        shade, spec_v = _cylinder_lighting(u, theta, "anodized_black")
        c = int(max(16, min(96, 36 * shade + spec_v * 0.75)))
        spd.line(
            [(collar_x0 + lx, int(round(collar_cy - collar_h + sag))), (collar_x0 + lx, int(round(collar_cy + sag)))],
            fill=(c, c, c + 2, 255),
        )
    spd.ellipse(
        [collar_x0, collar_cy - collar_h - ry_collar, collar_x0 + collar_w, collar_cy - collar_h + ry_collar],
        fill=(34, 36, 40, 255),
        outline=(92, 95, 102, 185),
        width=2,
    )

    spindle_w = 344
    spindle_x0 = cx_mid - spindle_w // 2
    ry_sp = round((spindle_w / 2) * PERSP_TOP)
    sp_top_cy = 224
    sp_bot_cy = collar_cy - collar_h + 4
    for lx in range(spindle_w + 1):
        u = lx / spindle_w
        theta = (u - 0.5) * math.pi * 0.92
        sag_top = ry_sp * math.cos(theta)
        sag_bot = ry_sp * math.cos(theta)
        shade, spec_v = _cylinder_lighting(u, theta, "anodized_black")
        c = int(max(16, min(108, 42 * shade + spec_v * 0.9)))
        spd.line(
            [(spindle_x0 + lx, int(round(sp_top_cy + sag_top))), (spindle_x0 + lx, int(round(sp_bot_cy + sag_bot)))],
            fill=(c, c, c + 2, 255),
        )
    spd.ellipse(
        [spindle_x0, sp_top_cy - ry_sp, spindle_x0 + spindle_w, sp_top_cy + ry_sp],
        fill=(50, 52, 58, 255),
        outline=(118, 122, 130, 210),
        width=2,
    )
    bore_inset = 26
    ry_bore = round(((spindle_w / 2) - bore_inset) * PERSP_TOP)
    spd.ellipse(
        [spindle_x0 + bore_inset, sp_top_cy - ry_bore, spindle_x0 + spindle_w - bore_inset, sp_top_cy + ry_bore],
        fill=(11, 12, 14, 255),
        outline=(78, 82, 90, 140),
        width=1,
    )
    spd.rectangle([cx_mid - 18, sp_top_cy - ry_bore + 2, cx_mid + 18, sp_top_cy + 4], fill=(34, 36, 40, 255))
    canvas.alpha_composite(spindle)

    return canvas.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate 13 v3.3 3D 35mm canister assets.")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    args = parser.parse_args()

    out_dir: Path = args.out_dir
    thumb_dir = out_dir / "thumbs"
    out_dir.mkdir(parents=True, exist_ok=True)
    thumb_dir.mkdir(parents=True, exist_ok=True)

    for spec in SPECS:
        img = render_canister(spec)
        dest = out_dir / spec.filename
        img.save(dest, format="PNG", optimize=True)
        webp_dest = dest.with_suffix(".webp")
        img.save(webp_dest, format="WEBP", quality=90, method=6)

        thumb = img.resize((THUMB_W, THUMB_H), Image.Resampling.LANCZOS)
        thumb_dest = thumb_dir / webp_dest.name
        thumb.save(thumb_dest, format="WEBP", quality=86, method=6)
        print(
            f"Generated {dest.name} ({img.size[0]}x{img.size[1]}, "
            f"png={dest.stat().st_size // 1024}KB, webp={webp_dest.stat().st_size // 1024}KB, "
            f"thumb={thumb_dest.stat().st_size // 1024}KB)"
        )


if __name__ == "__main__":
    main()
