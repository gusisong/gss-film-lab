"""Generate 13 photorealistic studio-lit transparent PNG 35mm film canisters for the Roll Shelf.

Rasters 12 real-world-referenced SVG wrap-around labels (`scripts/canister_labels/*.svg`) via
ImageMagick Librsvg (`magick RSVG:`), projects them onto a 35mm cylindrical body with true
camera-above-top-cap 3D perspective (deeper bottom ellipse foreshortening than top), counter-clockwise
front framing with back-facing left velvet light-trap lip and hidden DX code, darkroom studio
lighting, and 2x supersampled Lanczos downsampling -> `660x840` RGBA PNGs.
"""

from __future__ import annotations

import io
import math
import random
import subprocess
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
LABEL_DIR = ROOT / "scripts" / "canister_labels"
OUT_DIR = ROOT / "frontend" / "public" / "canisters"

OUT_W, OUT_H = 660, 840
SCALE = 2
W, H = OUT_W * SCALE, OUT_H * SCALE

# True perspective foreshortening: camera slightly above top cap -> bottom is farther below eye level
PERSP_TOP = 0.112
PERSP_BOT = 0.155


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
    lambert = max(0.0, math.cos(theta)) ** 0.72
    key = math.exp(-((u - 0.29) / 0.24) ** 2)
    rim = math.exp(-((u - 0.90) / 0.08) ** 2)

    if material == "matte_label":
        shade = 0.36 + 0.44 * lambert + 0.28 * key + 0.20 * rim
        spec = 11.0 * math.exp(-((u - 0.27) / 0.08) ** 2) + 7.0 * math.exp(-((u - 0.92) / 0.04) ** 2)
    elif material == "anodized_black":
        shade = 0.42 + 0.45 * lambert + 0.36 * key + 0.35 * rim
        spec = 18.0 * math.exp(-((u - 0.28) / 0.07) ** 2) + 14.0 * math.exp(-((u - 0.91) / 0.04) ** 2)
    else:  # enamel metal cassette
        shade = 0.34 + 0.46 * lambert + 0.34 * key + 0.26 * rim
        spec = 38.0 * math.exp(-((u - 0.27) / 0.052) ** 2) + 13.0 * math.exp(-((u - 0.915) / 0.032) ** 2)

    # Subtle tangent crease shading along the far-left edge where label wraps toward back-facing lip
    if u < 0.045:
        t_left = u / 0.045
        shade *= 0.84 + 0.16 * t_left

    return max(0.28, min(1.22, shade)), spec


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
            v = 27 + rng.randint(-3, 3)
            px[x, y] = (v, v, v + 1)
    tex = Image.new("RGB", (tex_w, tile_h))
    for x in range(0, tex_w, tile_w):
        tex.paste(tile, (x, 0))
    full = Image.new("RGB", (tex_w, tex_h))
    for y in range(0, tex_h, tile_h):
        full.paste(tex, (0, y))
    return full


def _apply_vertical_ao(tex: Image.Image, depth_px: int = 26) -> Image.Image:
    """Darken top & bottom texture edges before MESH warp so cap AO follows the elliptical curve."""
    tw, th = tex.size
    ao_col = Image.new("RGB", (1, th), (255, 255, 255))
    ao_px = ao_col.load()
    for y in range(depth_px):
        t = y / depth_px
        v = int(round(135 + 120 * (t**0.6)))
        ao_px[0, y] = (v, v, v)
        ao_px[0, th - 1 - y] = (v, v, v)
    return ImageChops.multiply(tex, ao_col.resize((tw, th), Image.Resampling.NEAREST))


def _warp_and_shade_cylinder(
    tex: Image.Image,
    body_w: int,
    body_h: int,
    ry_top: int,
    ry_bot: int,
    material: str,
) -> Image.Image:
    """Project flat label onto 3D cylinder with deeper bottom foreshortening & counter-clockwise framing."""
    tex = _apply_vertical_ao(tex, depth_px=26)
    tex_w, tex_h = tex.size

    # Counter-clockwise framing: x in [80, 805], DX code (x >= 845) hidden behind right edge
    u_start, u_end = 0.08, 0.805
    max_sin = 0.992
    max_theta = math.asin(max_sin)
    out_h = body_h + ry_bot

    strips = 220
    mesh = []
    for i in range(strips):
        x0 = round(i * body_w / strips)
        x1 = round((i + 1) * body_w / strips)
        if x1 <= x0:
            continue
        u0 = x0 / body_w
        u1 = x1 / body_w
        s0 = max(-max_sin, min(max_sin, (u0 - 0.5) * 2.0 * max_sin))
        s1 = max(-max_sin, min(max_sin, (u1 - 0.5) * 2.0 * max_sin))
        theta0 = math.asin(s0)
        theta1 = math.asin(s1)

        top0 = ry_top * math.cos(theta0)
        bot0 = body_h + ry_bot * math.cos(theta0)
        top1 = ry_top * math.cos(theta1)
        bot1 = body_h + ry_bot * math.cos(theta1)

        sx0 = (u_start + (u_end - u_start) * (0.5 + 0.5 * (theta0 / max_theta))) * tex_w
        sx1 = (u_start + (u_end - u_start) * (0.5 + 0.5 * (theta1 / max_theta))) * tex_w

        # Map [0, out_h] linearly onto texture y so top0 -> 0 and bot0 -> tex_h
        sy_top0 = -top0 * (tex_h / (bot0 - top0))
        sy_bot0 = (out_h - top0) * (tex_h / (bot0 - top0))
        sy_top1 = -top1 * (tex_h / (bot1 - top1))
        sy_bot1 = (out_h - top1) * (tex_h / (bot1 - top1))

        mesh.append(((x0, 0, x1, out_h), (sx0, sy_top0, sx0, sy_bot0, sx1, sy_bot1, sx1, sy_top1)))

    warped = tex.transform((body_w, out_h), Image.Transform.MESH, mesh, Image.Resampling.BILINEAR)

    # Horizontal studio lighting & specular LUTs
    shade_row = Image.new("RGB", (body_w, 1))
    spec_row = Image.new("RGB", (body_w, 1))
    sh_px = shade_row.load()
    sp_px = spec_row.load()
    for x in range(body_w):
        u = (x + 0.5) / body_w
        theta = math.asin(max(-max_sin, min(max_sin, (u - 0.5) * 2.0 * max_sin)))
        shade, spec_v = _cylinder_lighting(u, theta, material)
        mul = min(255, int(round(min(1.0, shade) * 255)))
        over = max(0, int(round((shade - 1.0) * 180)))
        sh_px[x, 0] = (mul, mul, mul)
        sp = min(255, int(round(spec_v)) + over)
        sp_px[x, 0] = (sp, sp, sp)

    lit = ImageChops.multiply(warped, shade_row.resize((body_w, out_h), Image.Resampling.NEAREST))
    lit = ImageChops.add(lit, spec_row.resize((body_w, out_h), Image.Resampling.NEAREST))

    # Exact curved elliptical alpha mask (ry_top at top, ry_bot at bottom)
    top_pts = []
    bot_pts = []
    for x in range(body_w + 1):
        u = x / body_w
        s = max(-max_sin, min(max_sin, (u - 0.5) * 2.0 * max_sin))
        c = math.sqrt(max(0.0, 1.0 - s * s))
        top_pts.append((x, ry_top * c))
        bot_pts.append((x, body_h + ry_bot * c))
    poly = top_pts + list(reversed(bot_pts))
    mask = Image.new("L", (body_w, out_h), 0)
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
    """Draw curved crimped anodized metal cap outer wall with rounded left/right corners."""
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
        base = 34 if is_top else 27
        val = int(max(12, min(115, base * shade + spec_v * 1.1)))

        # Taper cap thickness gently at extreme edges for realistic rolled metal crimp
        local_h = cap_h * (0.82 + 0.18 * c_theta)
        y0 = int(round(sag))
        y1 = int(round(sag + local_h))
        wd.line([(lx, y0), (lx, y1)], fill=(val, val, val + 2, 255))

        if is_top:
            hl = int(min(175, 72 * shade + spec_v * 1.8))
            wd.point((lx, y0 + 1), fill=(hl, hl, hl + 4, 210))
            wd.point((lx, y0 + 2), fill=(hl, hl, hl + 4, 150))
            wd.point((lx, y1 - 1), fill=(6, 6, 8, 240))
        else:
            # Bottom cap: subtle dark crimp seam at top, crisp rolled metallic rim along bottom curve
            wd.point((lx, y0), fill=(8, 8, 10, 230))
            wd.point((lx, y0 + 1), fill=(12, 12, 14, 210))
            bot_hl = int(min(140, 48 * shade + spec_v * 1.4))
            wd.point((lx, y1 - 2), fill=(bot_hl, bot_hl, bot_hl + 3, 180))
            wd.point((lx, y1 - 1), fill=(6, 6, 8, 240))
    return wall


def _draw_back_facing_velvet_lip(
    cx_left: int,
    body_y0: int,
    body_y1: int,
) -> Image.Image:
    """Draw narrow back-facing plush velvet light-trap lip peeking behind the far-left edge.

    Matches real photos (2, 3, 5, 6, 8, 11) where the canister is rotated counter-clockwise and
    the film slot opens toward the back: only a narrow matte-black velvet cushion and tucked
    top/bottom felt tabs peek out behind the continuous front-left cylinder edge.
    """
    lip = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ld = ImageDraw.Draw(lip)

    rng = random.Random(108)
    lip_x_outer = cx_left - 18
    lip_x_inner = cx_left + 10
    y_top = body_y0 - 4
    y_bot = body_y1 + 6

    # Main narrow matte-black velvet cushion peeking out behind left edge
    ld.rounded_rectangle([lip_x_outer, y_top + 6, lip_x_inner, y_bot - 6], radius=6, fill=(14, 14, 16, 255))

    # Tucked top & bottom velvet felt lip corners protruding slightly at cap junctions (as in Photos 2, 3, 8, 11)
    ld.polygon(
        [
            (lip_x_outer - 5, y_top + 2),
            (cx_left + 4, y_top - 4),
            (cx_left + 4, y_top + 26),
            (lip_x_outer, y_top + 22),
        ],
        fill=(18, 18, 21, 255),
    )
    ld.polygon(
        [
            (lip_x_outer - 3, y_bot - 2),
            (cx_left + 4, y_bot + 4),
            (cx_left + 4, y_bot - 26),
            (lip_x_outer, y_bot - 22),
        ],
        fill=(15, 15, 18, 255),
    )

    # Organic matte-black plush velvet micro-texture (soft felt nap, no plastic ridges)
    px = lip.load()
    for y in range(y_top + 4, y_bot - 4):
        for x in range(lip_x_outer, cx_left + 2):
            if px[x, y][3] > 0:
                v = 13 + rng.randint(-4, 7)
                px[x, y] = (v, v, v + 1, 255)

    # Subtle outer velvet rim highlight so it separates softly against darkroom cards
    ld.line([(lip_x_outer, y_top + 10), (lip_x_outer, y_bot - 10)], fill=(58, 60, 64, 115), width=2)
    return lip


def render_canister(spec: CanisterSpec) -> Image.Image:
    """Render a slight top-down 3D 35mm canister at 2x supersampling and downsample to 660x840."""
    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))

    # Geometry (2x scale: 1320x1680)
    cx_left, cx_right = 298, 1026
    cx_mid = (cx_left + cx_right) // 2  # 662
    body_w = cx_right - cx_left  # 728
    body_h = 1037
    ry_top = round((body_w / 2) * PERSP_TOP)  # 41 px
    ry_bot = round((body_w / 2) * PERSP_BOT)  # 56 px

    # Tightly crimped metal end-caps (+50% rim height, constant total canister height)
    top_x0, top_x1 = cx_left - 7, cx_right + 7
    top_w = top_x1 - top_x0  # 742
    ry_cap_top = round((top_w / 2) * PERSP_TOP)  # 42 px
    cap_h_top = 66

    bot_x0, bot_x1 = cx_left - 5, cx_right + 5
    bot_w = bot_x1 - bot_x0  # 738
    ry_cap_bot = round((bot_w / 2) * PERSP_BOT)  # 57 px
    cap_h_bot = 69

    top_cap_cy = 314
    body_y0 = top_cap_cy + cap_h_top  # 380
    body_y1 = body_y0 + body_h  # 1417
    bot_cap_y = body_y1  # bottom center reaches 1417 + 69 + 57 = 1543 (unchanged)

    # 1. Curved elliptical ground contact shadow seated tightly under bottom cap
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.ellipse([265, 1475, 1060, 1592], fill=(0, 0, 0, 175))
    shadow = shadow.filter(ImageFilter.GaussianBlur(26))
    canvas.alpha_composite(shadow)

    # 2. Back-facing velvet light-trap lip peeking behind the far-left cylinder edge
    lip = _draw_back_facing_velvet_lip(cx_left, body_y0, body_y1)
    canvas.alpha_composite(lip)

    # 3. Main cylinder body with deeper bottom 3D perspective & curved edges
    if spec.svg_name is None:
        tex = _make_anodized_black_texture(2000, 1120)
    else:
        tex = _rasterize_svg_texture(LABEL_DIR / spec.svg_name, 2000, 1120)

    body_rgba = _warp_and_shade_cylinder(tex, body_w, body_h, ry_top, ry_bot, spec.material)
    canvas.alpha_composite(body_rgba, (cx_left, body_y0))

    # 4. Bottom crimped anodized metal end-cap (deeper downward elliptical curve)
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
        c = int(max(16, min(72, 26 * shade + spec_v * 0.65)))
        dfd.line([(lx, 0), (lx, ry_cap_top * 2)], fill=(c, c, c + 2, 255))
    deck_mask = Image.new("L", (top_w + 1, ry_cap_top * 2 + 1), 0)
    ImageDraw.Draw(deck_mask).ellipse([0, 0, top_w, ry_cap_top * 2], fill=255)
    deck_fill.putalpha(deck_mask)
    top_deck.alpha_composite(deck_fill, (top_x0, top_cap_cy - ry_cap_top))

    td.ellipse([top_x0, top_cap_cy - ry_cap_top, top_x1, top_cap_cy + ry_cap_top], outline=(94, 96, 102, 180), width=3)
    well_inset = 36
    ry_well = round(((top_w / 2) - well_inset) * PERSP_TOP)
    td.ellipse(
        [top_x0 + well_inset, top_cap_cy - ry_well + 2, top_x1 - well_inset, top_cap_cy + ry_well + 2],
        fill=(18, 19, 22, 210),
        outline=(64, 66, 72, 160),
        width=2,
    )
    canvas.alpha_composite(top_deck)

    top_wall = _draw_curved_cap_wall(top_w, cap_h_top, ry_cap_top, is_top=True)
    canvas.alpha_composite(top_wall, (top_x0, top_cap_cy))

    # 6. Top 35mm nylon spool spindle (matching PERSP_TOP)
    spindle = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    spd = ImageDraw.Draw(spindle)

    collar_w = 398
    collar_x0 = cx_mid - collar_w // 2
    ry_collar = round((collar_w / 2) * PERSP_TOP)
    collar_cy = top_cap_cy - 6
    collar_h = 26
    for lx in range(collar_w + 1):
        u = lx / collar_w
        theta = (u - 0.5) * math.pi * 0.92
        sag = ry_collar * math.cos(theta)
        shade, spec_v = _cylinder_lighting(u, theta, "anodized_black")
        c = int(max(14, min(90, 34 * shade + spec_v * 0.7)))
        spd.line(
            [(collar_x0 + lx, int(round(collar_cy - collar_h + sag))), (collar_x0 + lx, int(round(collar_cy + sag)))],
            fill=(c, c, c + 2, 255),
        )
    spd.ellipse(
        [collar_x0, collar_cy - collar_h - ry_collar, collar_x0 + collar_w, collar_cy - collar_h + ry_collar],
        fill=(32, 34, 38, 255),
        outline=(82, 84, 90, 175),
        width=2,
    )

    spindle_w = 326
    spindle_x0 = cx_mid - spindle_w // 2
    ry_sp = round((spindle_w / 2) * PERSP_TOP)
    sp_top_cy = 184
    sp_bot_cy = collar_cy - collar_h + 4
    for lx in range(spindle_w + 1):
        u = lx / spindle_w
        theta = (u - 0.5) * math.pi * 0.92
        sag_top = ry_sp * math.cos(theta)
        sag_bot = ry_sp * math.cos(theta)
        shade, spec_v = _cylinder_lighting(u, theta, "anodized_black")
        c = int(max(14, min(98, 40 * shade + spec_v * 0.85)))
        spd.line(
            [(spindle_x0 + lx, int(round(sp_top_cy + sag_top))), (spindle_x0 + lx, int(round(sp_bot_cy + sag_bot)))],
            fill=(c, c, c + 2, 255),
        )
    spd.ellipse(
        [spindle_x0, sp_top_cy - ry_sp, spindle_x0 + spindle_w, sp_top_cy + ry_sp],
        fill=(48, 50, 56, 255),
        outline=(104, 108, 114, 195),
        width=2,
    )
    bore_inset = 26
    ry_bore = round(((spindle_w / 2) - bore_inset) * PERSP_TOP)
    spd.ellipse(
        [spindle_x0 + bore_inset, sp_top_cy - ry_bore, spindle_x0 + spindle_w - bore_inset, sp_top_cy + ry_bore],
        fill=(11, 12, 14, 255),
        outline=(68, 70, 76, 120),
        width=1,
    )
    spd.rectangle([cx_mid - 18, sp_top_cy - ry_bore + 3, cx_mid + 18, sp_top_cy + 4], fill=(32, 34, 38, 255))
    canvas.alpha_composite(spindle)

    return canvas.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for spec in SPECS:
        img = render_canister(spec)
        dest = OUT_DIR / spec.filename
        img.save(dest, format="PNG", optimize=True)
        webp_dest = dest.with_suffix(".webp")
        img.save(webp_dest, format="WEBP", quality=90, method=6)
        print(
            f"Generated {dest.relative_to(ROOT)} ({img.size[0]}x{img.size[1]}, "
            f"png={dest.stat().st_size // 1024} KB, webp={webp_dest.stat().st_size // 1024} KB)"
        )


if __name__ == "__main__":
    main()
