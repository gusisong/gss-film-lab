"""Generate iOS/iPadOS and Web App Manifest PNG icons from the 3 SVG icon candidates."""

from __future__ import annotations

import io
import subprocess
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_DIR = ROOT / "frontend" / "public"
OUT_DIR = PUBLIC_DIR / "icons"

ICON_VARIANTS: dict[str, str] = {
    "rangefinder": "icon-rangefinder.svg",
    "canister": "icon-canister.svg",
    "loupe": "icon-loupe.svg",
}

IOS_BG_RGB = (13, 13, 15)  # #0D0D0F darkroom matte charcoal
TARGET_SIZES = (180, 192, 512)


def _rasterize_svg_rgba(svg_path: Path, size: int) -> Image.Image:
    """Rasterize an SVG at 2x supersampling via ImageMagick RSVG, then Lanczos-downsample."""
    render_size = size * 2
    proc = subprocess.run(
        [
            "/usr/bin/magick",
            "-background",
            "none",
            "-density",
            "384",
            f"RSVG:{svg_path}",
            "-resize",
            f"{render_size}x{render_size}!",
            "png32:-",
        ],
        capture_output=True,
        check=True,
    )
    img = Image.open(io.BytesIO(proc.stdout)).convert("RGBA")
    if img.size != (size, size):
        img = img.resize((size, size), Image.Resampling.LANCZOS)
    return img


def generate_all() -> list[Path]:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []

    for variant, svg_filename in ICON_VARIANTS.items():
        svg_path = PUBLIC_DIR / svg_filename
        if not svg_path.is_file():
            raise FileNotFoundError(f"Missing SVG icon candidate: {svg_path}")

        master = _rasterize_svg_rgba(svg_path, 512)
        for size in TARGET_SIZES:
            resized = (
                master
                if size == 512
                else master.resize((size, size), Image.Resampling.LANCZOS)
            )
            out_path = OUT_DIR / f"{variant}-{size}.png"
            if size == 180:
                # iOS apple-touch-icon requires an opaque background without alpha holes.
                canvas = Image.new("RGB", (size, size), IOS_BG_RGB)
                canvas.paste(resized, (0, 0), mask=resized.getchannel("A"))
                canvas.save(out_path, format="PNG", optimize=True)
            else:
                resized.save(out_path, format="PNG", optimize=True)
            written.append(out_path)

    return written


def main() -> None:
    paths = generate_all()
    for p in paths:
        print(f"generated {p.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
