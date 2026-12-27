#!/usr/bin/env python3
"""Render continuous 35mm film strip QC sheets and optional real-photo comparison plates.

Usage examples:
  python scripts/render_rebate_qc.py --stock fuji_provia_100f --frames 9,10,11,12 \\
      --ref /tmp/film_refs/user_provia/detail.jpg --output /tmp/film_refs/qc_v2_provia.png

  python scripts/render_rebate_qc.py --stock kodak_ultramax_400 --frames 8,9,10,11 \\
      --ref /tmp/film_refs/user_ultramax/detail.jpg --invert --output /tmp/film_refs/qc_v2_ultramax.png
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.services.border_35mm import composite_35mm_strip, get_stock_rebate_spec


def _load_label_font(size: int = 20) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    font_path = ROOT / "shared" / "fonts" / "rebate" / "LiberationSans-Bold.ttf"
    try:
        return ImageFont.truetype(str(font_path), size=size)
    except OSError:
        return ImageFont.load_default()


def _parse_frames(raw: str) -> list[int]:
    frames: list[int] = []
    for part in raw.split(","):
        p = part.strip()
        if not p:
            continue
        if "-" in p:
            a_str, b_str = p.split("-", 1)
            a, b = int(a_str), int(b_str)
            frames.extend(range(a, b + 1))
        else:
            frames.append(int(p))
    return frames or [1, 2, 3, 4]


def _render_strip(
    stock_id: str,
    frames: list[int],
    ppm: float,
    roll_seed: str | None = None,
    captured_at: str | None = None,
) -> Image.Image:
    gate_w = max(360, round(36.0 * ppm))
    gate_h = max(240, round(24.0 * ppm))
    spec = get_stock_rebate_spec(stock_id)
    photo_fill = (28, 30, 34) if spec.get("is_positive") else (42, 36, 30)
    tiles: list[Image.Image] = []
    for idx, fnum in enumerate(frames):
        dummy = Image.new("RGB", (gate_w, gate_h), photo_fill)
        d = ImageDraw.Draw(dummy)
        # Subtle frame index watermark inside dummy gate for visual alignment
        label_font = _load_label_font(max(18, round(ppm * 1.1)))
        d.text(
            (gate_w // 2, gate_h // 2),
            f"F{fnum}",
            fill=(74, 72, 68),
            font=label_font,
            anchor="mm",
        )
        tile = composite_35mm_strip(
            dummy,
            stock_id=stock_id,
            frame_number=f"{fnum:02d}A",
            frame_seed=f"qc:{stock_id}:{fnum}:{idx}",
            roll_seed=roll_seed,
            captured_at=captured_at,
        )
        tiles.append(tile)

    total_w = sum(t.width for t in tiles)
    strip_h = tiles[0].height
    strip = Image.new("RGB", (total_w, strip_h), (12, 11, 10))
    cx = 0
    for t in tiles:
        strip.paste(t, (cx, 0))
        cx += t.width
    return strip


def main() -> int:
    parser = argparse.ArgumentParser(description="Render ADR-047 v2.1 35mm rebate QC plates.")
    parser.add_argument("--stock", required=True, help="Stock ID in shared/film_rebate_specs.json")
    parser.add_argument("--frames", default="1,2,3,4", help="Comma/range list of frame numbers (e.g. 1-8)")
    parser.add_argument("--roll-seed", default=None, help="Optional roll ID seed for dynamic cinema serials")
    parser.add_argument("--captured-at", default=None, help="Optional ISO/EXIF capture timestamp for cinema year")
    parser.add_argument("--ref", default=None, help="Optional real photo reference image path")
    parser.add_argument("--invert", action="store_true", help="Invert reference image (for raw negative scans)")
    parser.add_argument("--ppm", type=float, default=22.0, help="Pixels per mm (default: 22)")
    parser.add_argument("--max-width", type=int, default=2200, help="Max plate width in px (default: 2200)")
    parser.add_argument("--output", required=True, help="Output PNG path")
    args = parser.parse_args()

    frames = _parse_frames(args.frames)
    spec = get_stock_rebate_spec(args.stock)
    strip = _render_strip(args.stock, frames, args.ppm, roll_seed=args.roll_seed, captured_at=args.captured_at)

    if strip.width > args.max_width:
        ratio = args.max_width / strip.width
        strip = strip.resize((args.max_width, max(64, round(strip.height * ratio))), Image.Resampling.LANCZOS)

    pad = 24
    header_h = 56
    label_h = 34
    plate_w = strip.width + pad * 2
    ref_img: Image.Image | None = None
    if args.ref:
        ref_path = Path(args.ref)
        with Image.open(ref_path) as raw_ref:
            ref_img = raw_ref.convert("RGB")
            if args.invert:
                ref_img = ImageOps.invert(ref_img)
            # Fit reference nicely to strip width, capping height to keep comparison balanced
            scale = min(strip.width / ref_img.width, (strip.height * 1.35) / ref_img.height)
            new_w = max(64, round(ref_img.width * scale))
            new_h = max(64, round(ref_img.height * scale))
            ref_img = ref_img.resize((new_w, new_h), Image.Resampling.LANCZOS)

    plate_h = header_h + label_h + strip.height + pad * 2
    if ref_img is not None:
        plate_h += label_h + ref_img.height + pad

    plate = Image.new("RGB", (plate_w, plate_h), (20, 19, 18))
    draw = ImageDraw.Draw(plate)
    title_font = _load_label_font(22)
    sub_font = _load_label_font(16)

    title = (
        f"ADR-047 v2.1 QC | {args.stock} | template={spec['template']} | "
        f"tier={spec['calibration_tier']} | anchor={spec['calibration_anchor']}"
    )
    if args.roll_seed or args.captured_at:
        title += f" | seed={args.roll_seed or '-'} | date={args.captured_at or '-'}"
    draw.text((pad, 16), title, fill=(236, 224, 198), font=title_font)

    y = header_h
    if ref_img is not None:
        inv_note = " (inverted)" if args.invert else ""
        draw.text((pad, y + 6), f"REAL REFERENCE: {Path(args.ref).name}{inv_note}", fill=(196, 180, 148), font=sub_font)
        y += label_h
        rx = pad + (strip.width - ref_img.width) // 2
        plate.paste(ref_img, (rx, y))
        y += ref_img.height + pad

    draw.text(
        (pad, y + 6),
        f"RENDERED v2.1 (frames {frames[0]}..{frames[-1]}, perf={spec['perf_type'].upper()}, dx={spec['barcode_type']}, arrow={spec['arrow_style']})",
        fill=(166, 206, 164),
        font=sub_font,
    )
    y += label_h
    plate.paste(strip, (pad, y))

    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    plate.save(out_path, format="PNG")
    print(f"Saved QC plate: {out_path} ({plate.width}x{plate.height})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
