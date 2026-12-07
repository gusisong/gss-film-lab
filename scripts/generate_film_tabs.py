"""Generate 27 minimalist 1:1 film-box tabs (256x256 WebP) directly from canister_palettes.json."""

from __future__ import annotations

import argparse
import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
PALETTES_PATH = ROOT / "scripts" / "specs" / "canister_palettes.json"
DEFAULT_OUT_DIR = ROOT / "frontend" / "public" / "film-tabs"
D_DIN_BOLD = (
    ROOT / "frontend" / "node_modules" / "@sarap422" / "font-d-din" / "D-DIN-PRO-700-Bold.woff"
)
D_DIN_MED = (
    ROOT / "frontend" / "node_modules" / "@sarap422" / "font-d-din" / "D-DIN-PRO-500-Medium.woff"
)

WORK_SIZE = 512
OUT_SIZE = 256


def _hex_rgb(hex_str: str) -> tuple[int, int, int]:
    h = hex_str.strip().lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def _load_font(path: Path, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    try:
        return ImageFont.truetype(str(path), size)
    except OSError:
        fallback = Path("/usr/share/fonts/liberation-sans-fonts/LiberationSans-Bold.ttf")
        if fallback.exists():
            return ImageFont.truetype(str(fallback), size)
        return ImageFont.load_default()


def _luma(rgb: tuple[int, int, int]) -> float:
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]


def _contrast_ink(bg_rgb: tuple[int, int, int]) -> tuple[int, int, int]:
    return (24, 25, 28) if _luma(bg_rgb) > 135 else (238, 232, 220)


def _apply_litho_grain(img: Image.Image, seed_val: int) -> Image.Image:
    rng = random.Random(seed_val)
    px = bytearray(img.tobytes())
    for i in range(0, len(px), 3):
        n = rng.randint(-4, 4)
        px[i] = max(0, min(255, px[i] + n))
        px[i + 1] = max(0, min(255, px[i + 1] + n))
        px[i + 2] = max(0, min(255, px[i + 2] + n))
    return Image.frombytes("RGB", img.size, bytes(px))


def _short_model_badge(entry: dict) -> str:
    if entry.get("emulsion_code"):
        return str(entry["emulsion_code"])
    model = str(entry["model_text"]).upper()
    for prefix in ("VISION3 ", "PORTRA ", "PROVIA ", "VELVIA ", "SUPERIA ", "PHOENIX ", "DELTA ", "DOUBLE-X "):
        if model.startswith(prefix) and prefix in ("PORTRA ", "SUPERIA ", "PHOENIX ", "DELTA "):
            return model
    return model


def render_film_tab(entry: dict) -> Image.Image:
    """Render a 256x256 1:1 film-tab tile matching the 60s catalog color-blocking."""
    s = WORK_SIZE
    primary = _hex_rgb(entry["primary_color"]["hex"])
    secondary = _hex_rgb(entry["secondary_color"]["hex"])
    accent = _hex_rgb(entry["accent_color"]["hex"])
    layout = entry["layout_style"]

    img = Image.new("RGB", (s, s), primary)
    draw = ImageDraw.Draw(img)

    # Compose crisp 60s color blocks; keep lower 30% clean/calm for FilmStockDrawer bottom gradient stamp
    if layout == "vertical_split_band":
        draw.rectangle([0, 0, int(s * 0.54), s], fill=primary)
        draw.rectangle([int(s * 0.54), 0, s, s], fill=secondary)
        draw.rectangle([int(s * 0.51), 0, int(s * 0.55), s], fill=accent)
        center_bg = primary
    elif layout == "three_band_horizontal":
        draw.rectangle([0, 0, s, int(s * 0.24)], fill=primary)
        draw.rectangle([0, int(s * 0.24), s, int(s * 0.72)], fill=secondary)
        draw.rectangle([0, int(s * 0.72), s, s], fill=accent)
        draw.rectangle([0, int(s * 0.22), s, int(s * 0.245)], fill=accent)
        center_bg = secondary
    elif layout == "solid_with_accent_stripe":
        draw.rectangle([0, 0, s, s], fill=primary)
        draw.rectangle([int(s * 0.72), 0, int(s * 0.88), s], fill=secondary)
        draw.rectangle([int(s * 0.88), 0, int(s * 0.92), s], fill=accent)
        center_bg = primary
    elif layout == "framed_center_band":
        draw.rectangle([0, 0, s, s], fill=primary)
        draw.rectangle([int(s * 0.10), int(s * 0.12), int(s * 0.90), int(s * 0.70)], fill=secondary)
        draw.rectangle([int(s * 0.10), int(s * 0.12), int(s * 0.90), int(s * 0.16)], fill=accent)
        center_bg = secondary
    elif layout == "cine_sprocket_band":
        draw.rectangle([0, 0, s, s], fill=primary)
        draw.rectangle([0, 0, s, int(s * 0.17)], fill=secondary)
        draw.rectangle([0, int(s * 0.66), s, s], fill=secondary)
        # Minimalist sprocket perforations along top band
        for sx in range(28, s - 28, 62):
            draw.rounded_rectangle([sx, 24, sx + 34, 62], radius=7, fill=primary)
        draw.rectangle([0, int(s * 0.63), s, int(s * 0.66)], fill=accent)
        center_bg = primary
    else:  # minimal_monochrome
        draw.rectangle([0, 0, s, s], fill=primary)
        draw.rectangle([0, int(s * 0.56), s, int(s * 0.68)], fill=secondary)
        draw.rectangle([0, int(s * 0.12), s, int(s * 0.145)], fill=accent)
        center_bg = primary

    ink = _contrast_ink(center_bg)
    f_brand = _load_font(D_DIN_MED, 30)
    f_code = _load_font(D_DIN_BOLD, 68)
    f_proc = _load_font(D_DIN_BOLD, 24)

    brand = str(entry["brand_text"]).upper()
    badge = _short_model_badge(entry)
    proc = str(entry["process_label"]).upper()

    # Keep graphic mark centered in upper visual zone [y: 90..310] above the bottom drawer stamp
    if layout == "vertical_split_band":
        text_cx = round(s * 0.265)
        draw.text((text_cx, 138), brand, fill=ink, font=f_brand, anchor="mm")
        code_size = 64 if len(badge) <= 5 else (46 if len(badge) <= 7 else 35)
        code_font = _load_font(D_DIN_BOLD, code_size)
        draw.text((text_cx, 208), badge, fill=ink, font=code_font, anchor="mm")
        draw.text((round(s * 0.77), 182), proc, fill=_contrast_ink(secondary), font=f_proc, anchor="mm")
    else:
        text_cx = round(s * 0.40 if layout == "solid_with_accent_stripe" else s * 0.50)
        if layout == "three_band_horizontal":
            brand_y, code_y, proc_y = 166, 228, 284
        elif layout == "cine_sprocket_band":
            brand_y, code_y, proc_y = 148, 222, 282
        else:
            brand_y, code_y, proc_y = 132, 206, 268
        draw.text((text_cx, brand_y), brand, fill=ink, font=f_brand, anchor="mm")
        code_font = (
            f_code
            if len(badge) <= 7
            else _load_font(D_DIN_BOLD, 50 if len(badge) <= 10 else 40)
        )
        draw.text((text_cx, code_y), badge, fill=ink, font=code_font, anchor="mm")
        draw.text((text_cx, proc_y), proc, fill=ink, font=f_proc, anchor="mm")

    textured = _apply_litho_grain(img, hash(entry["stock_id"]) & 0xFFFF)
    return textured.resize((OUT_SIZE, OUT_SIZE), Image.Resampling.LANCZOS)


def render_tabs_review(entries: list[dict], out_dir: Path, review_path: Path) -> Path:
    cols = 6
    rows = (len(entries) + cols - 1) // cols
    tile = 160
    gap = 14
    pad = 28
    header_h = 72
    w = pad * 2 + cols * tile + (cols - 1) * gap
    h = header_h + rows * (tile + 28) + pad

    sheet = Image.new("RGB", (w, h), (13, 13, 15))
    draw = ImageDraw.Draw(sheet)
    f_title = _load_font(D_DIN_BOLD, 22)
    f_lbl = _load_font(D_DIN_MED, 13)

    draw.text(
        (pad, 22),
        f"ADR-015 v4 FILM-TABS · 27 STOCK 1:1 VECTOR-STYLE TILES ({OUT_SIZE}x{OUT_SIZE} WEBP)",
        fill=(242, 240, 235),
        font=f_title,
    )

    for idx, entry in enumerate(entries):
        r = idx // cols
        c = idx % cols
        x0 = pad + c * (tile + gap)
        y0 = header_h + r * (tile + 28)
        tab_path = out_dir / f"{entry['stock_id']}.webp"
        if tab_path.exists():
            im = Image.open(tab_path).convert("RGB").resize((tile, tile), Image.Resampling.LANCZOS)
            sheet.paste(im, (x0, y0))
        draw.text((x0 + 2, y0 + tile + 5), entry["stock_id"][:22], fill=(158, 155, 147), font=f_lbl)

    review_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(review_path, format="PNG")
    return review_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate 27 1:1 film-tabs from canister_palettes.json")
    parser.add_argument("--palettes", type=Path, default=PALETTES_PATH)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--review-out", type=Path, default=None)
    args = parser.parse_args()

    doc = json.loads(args.palettes.read_text(encoding="utf-8"))
    entries = [e for e in doc["stocks"] if e["stock_id"] != "unexposed_black"]
    args.out_dir.mkdir(parents=True, exist_ok=True)

    for entry in entries:
        tab = render_film_tab(entry)
        out_path = args.out_dir / f"{entry['stock_id']}.webp"
        tab.save(out_path, format="WEBP", quality=92, method=6)
        print(f"generated {out_path.relative_to(ROOT)}")

    if args.review_out is not None:
        rev = render_tabs_review(entries, args.out_dir, args.review_out)
        print(f"wrote review collage: {rev}")


if __name__ == "__main__":
    main()
