"""Validate scripts/specs/canister_palettes.json, emit ADR-015 v4 AI prompts, and render Gate 1 swatch sheet."""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from typing import Literal

from PIL import Image, ImageDraw, ImageFont
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ROOT = Path(__file__).resolve().parents[1]
PALETTES_PATH = ROOT / "scripts" / "specs" / "canister_palettes.json"
D_DIN_BOLD = (
    ROOT / "frontend" / "node_modules" / "@sarap422" / "font-d-din" / "D-DIN-PRO-700-Bold.woff"
)
D_DIN_REG = (
    ROOT / "frontend" / "node_modules" / "@sarap422" / "font-d-din" / "D-DIN-PRO-400-Regular.woff"
)

HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")

LayoutStyle = Literal[
    "vertical_split_band",
    "three_band_horizontal",
    "solid_with_accent_stripe",
    "framed_center_band",
    "cine_sprocket_band",
    "minimal_monochrome",
]
ProcessGroup = Literal["C-41", "E-6", "CINE", "B&W", "UNEXPOSED"]
PaletteStatus = Literal["draft_awaiting_ref_photo", "verified"]


class SwatchColor(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=2, max_length=80)
    hex: str

    @field_validator("hex")
    @classmethod
    def check_hex(cls, value: str) -> str:
        if not HEX_RE.fullmatch(value):
            raise ValueError(f"Invalid hex color: {value!r}")
        return value.upper()


class CanisterPaletteEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stock_id: str = Field(..., min_length=2, max_length=64)
    brand_text: str = Field(..., min_length=1, max_length=32)
    model_text: str = Field(..., min_length=1, max_length=40)
    process_group: ProcessGroup
    process_label: str = Field(..., min_length=2, max_length=16)
    emulsion_code: str | None = None
    layout_style: LayoutStyle
    primary_color: SwatchColor
    secondary_color: SwatchColor
    accent_color: SwatchColor
    text_color: str
    has_leader: bool
    palette_status: PaletteStatus
    ref_photo_path: str | None = None
    notes: str = ""

    @field_validator("text_color")
    @classmethod
    def check_text_hex(cls, value: str) -> str:
        if not HEX_RE.fullmatch(value):
            raise ValueError(f"Invalid text_color hex: {value!r}")
        return value.upper()


class StyleAnchorSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    aesthetic: str
    camera_pitch_deg: int
    background_hex: str
    reference_anchor_path: str
    output_master_size: tuple[int, int]
    output_thumb_size: tuple[int, int]
    film_tab_size: tuple[int, int]


class CanisterPalettesDocument(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: Literal["adr-015-v4"]
    style_anchor: StyleAnchorSpec
    stocks: list[CanisterPaletteEntry]

    @model_validator(mode="after")
    def validate_catalog_parity(self) -> CanisterPalettesDocument:
        ids = [entry.stock_id for entry in self.stocks]
        if len(ids) != len(set(ids)):
            raise ValueError("Duplicate stock_id detected in canister_palettes.json")

        if str(ROOT / "backend") not in sys.path:
            sys.path.insert(0, str(ROOT / "backend"))
        if str(ROOT) not in sys.path:
            sys.path.insert(0, str(ROOT))

        from app.schemas import STOCK_CATALOG as BACKEND_CATALOG

        from modal_worker.schema import STOCK_CATALOG as WORKER_CATALOG

        expected_27 = set(BACKEND_CATALOG.keys())
        worker_27 = set(WORKER_CATALOG.keys())
        if expected_27 != worker_27:
            raise ValueError(
                f"Backend and modal_worker STOCK_CATALOG mismatch: {expected_27 ^ worker_27}"
            )

        expected_28 = expected_27 | {"unexposed_black"}
        actual_28 = set(ids)
        if actual_28 != expected_28:
            missing = sorted(expected_28 - actual_28)
            extra = sorted(actual_28 - expected_28)
            raise ValueError(
                f"canister_palettes.json must match 27 stocks + unexposed_black; missing={missing}, extra={extra}"
            )

        for entry in self.stocks:
            if entry.stock_id == "unexposed_black":
                if not entry.has_leader:
                    raise ValueError("unexposed_black must have has_leader=true")
            elif entry.has_leader:
                raise ValueError(f"Developed stock {entry.stock_id} must have has_leader=false")

        return self


def load_and_validate(path: Path = PALETTES_PATH) -> CanisterPalettesDocument:
    """Load and strictly validate scripts/specs/canister_palettes.json."""
    return CanisterPalettesDocument.model_validate_json(path.read_text(encoding="utf-8"))


def build_ai_prompt(entry: CanisterPaletteEntry, bg_hex: str = "#0D0D0F") -> str:
    """Render the standardized ADR-015 v4 Step 2 AI prompt for a single canister."""
    leader_clause = (
        "A short translucent dark amber-brown 35mm film leader with 3 rounded rectangular KS perforations protruding to the right."
        if entry.has_leader
        else "Strictly NO exposed film leader protruding from the canister."
    )
    return (
        "Mid-century 1960s West German industrial product catalog airbrush illustration "
        "(Leitz / Agfa catalog style) of a single standalone 35mm film canister, strictly matching "
        "the exact 20-degree slight top-down camera angle, proportions, satin-black pure circular steel "
        "end caps with warm champagne-bronze metallic rim highlights, hollow matte black top spool core, "
        "and compact left tangent C-wrap matte black velvet light-trap lip of the reference image. "
        "NO cartoon black outlines, NO harsh digital glare, soft left-front studio airbrush shading with "
        "subtle vintage lithographic paper grain.\n"
        f"Canister body design: ultra-clean minimalist color-blocking based on {entry.layout_style}, "
        f"using muted 1960s retro printing inks: {entry.primary_color.name} ({entry.primary_color.hex}) "
        f"and {entry.secondary_color.name} ({entry.secondary_color.hex}) with {entry.accent_color.name} "
        f"({entry.accent_color.hex}) accent. Clean, bold, sharp vertical industrial sans-serif typography "
        f'reading ONLY "{entry.brand_text}" and "{entry.model_text}" in {entry.text_color} centered cleanly '
        "on the front face. NO extra fine print, NO barcodes, NO DX codes, NO cluttered details.\n"
        f"{leader_clause}\n"
        f"Isolated centered on a solid flat pure dark background ({bg_hex}), NO shelf, NO ground cast shadow, "
        "NO text watermarks."
    )


def _load_font(path: Path, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    try:
        return ImageFont.truetype(str(path), size)
    except OSError:
        fallback = Path("/usr/share/fonts/liberation-sans-fonts/LiberationSans-Bold.ttf")
        if fallback.exists():
            return ImageFont.truetype(str(fallback), size)
        return ImageFont.load_default()


def _hex_rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def render_swatch_sheet(doc: CanisterPalettesDocument, out_path: Path) -> Path:
    """Render a Gate 1 palette review collage for all 28 canister specifications."""
    cols = 4
    rows = (len(doc.stocks) + cols - 1) // cols
    card_w, card_h = 400, 148
    pad_x, pad_y = 24, 20
    header_h = 74
    w = pad_x * 2 + cols * card_w + (cols - 1) * 16
    h = header_h + rows * card_h + (rows - 1) * 14 + pad_y

    img = Image.new("RGB", (w, h), (13, 13, 15))
    draw = ImageDraw.Draw(img)
    f_title = _load_font(D_DIN_BOLD, 24)
    f_sub = _load_font(D_DIN_REG, 15)
    f_card_b = _load_font(D_DIN_BOLD, 17)
    f_card_s = _load_font(D_DIN_REG, 13)

    verified_cnt = sum(1 for s in doc.stocks if s.palette_status == "verified")
    draw.text(
        (pad_x, 18),
        f"ADR-015 v4 GATE 1 · 27+1 CANISTER PALETTE MATRIX ({verified_cnt}/{len(doc.stocks)} VERIFIED)",
        fill=(242, 240, 235),
        font=f_title,
    )
    draw.text(
        (pad_x, 48),
        "60s West German Muted Litho Inks · Minimal Color-Blocking + Commercial Brand/Model Only",
        fill=(158, 155, 147),
        font=f_sub,
    )

    for idx, entry in enumerate(doc.stocks):
        col = idx % cols
        row = idx // cols
        x0 = pad_x + col * (card_w + 16)
        y0 = header_h + row * (card_h + 14)

        draw.rounded_rectangle(
            [x0, y0, x0 + card_w, y0 + card_h],
            radius=8,
            fill=(22, 22, 26),
            outline=(52, 52, 60),
            width=1,
        )

        # 3 color swatches on left
        sw_x = x0 + 12
        draw.rectangle([sw_x, y0 + 12, sw_x + 42, y0 + 96], fill=_hex_rgb(entry.primary_color.hex))
        draw.rectangle([sw_x + 46, y0 + 12, sw_x + 76, y0 + 96], fill=_hex_rgb(entry.secondary_color.hex))
        draw.rectangle([sw_x + 80, y0 + 12, sw_x + 98, y0 + 96], fill=_hex_rgb(entry.accent_color.hex))
        draw.rectangle([sw_x, y0 + 102, sw_x + 98, y0 + 114], fill=_hex_rgb(entry.text_color))

        tx = sw_x + 112
        draw.text((tx, y0 + 12), f"{entry.brand_text} {entry.model_text}", fill=(242, 240, 235), font=f_card_b)
        draw.text((tx, y0 + 36), f"{entry.stock_id}", fill=(158, 155, 147), font=f_card_s)
        draw.text(
            (tx, y0 + 55),
            f"{entry.process_group} · {entry.layout_style}",
            fill=(217, 138, 43) if entry.has_leader else (130, 136, 148),
            font=f_card_s,
        )
        draw.text(
            (tx, y0 + 74),
            f"{entry.primary_color.hex}  {entry.secondary_color.hex}  {entry.accent_color.hex}",
            fill=(210, 206, 198),
            font=f_card_s,
        )
        status_color = (57, 181, 106) if entry.palette_status == "verified" else (217, 138, 43)
        leader_tag = " · LEADER" if entry.has_leader else ""
        draw.text(
            (tx, y0 + 96),
            f"STATUS: {entry.palette_status.upper()}{leader_tag}",
            fill=status_color,
            font=f_card_s,
        )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="PNG")
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate ADR-015 v4 canister_palettes.json")
    parser.add_argument("--palettes", type=Path, default=PALETTES_PATH)
    parser.add_argument("--emit-prompts", action="store_true", help="Print standardized AI prompts")
    parser.add_argument("--stocks", type=str, default="", help="Comma-separated stock_ids for --emit-prompts")
    parser.add_argument("--swatch-sheet", type=Path, default=None, help="Output Gate 1 swatch PNG")
    args = parser.parse_args()

    doc = load_and_validate(args.palettes)
    print(f"OK: validated {len(doc.stocks)} canister palette entries (backend + modal_worker parity 100%)")

    if args.swatch_sheet is not None:
        out = render_swatch_sheet(doc, args.swatch_sheet)
        print(f"wrote Gate 1 swatch sheet: {out}")

    if args.emit_prompts:
        filter_ids = {s.strip() for s in args.stocks.split(",") if s.strip()}
        for entry in doc.stocks:
            if filter_ids and entry.stock_id not in filter_ids:
                continue
            print(f"\n=== {entry.stock_id} ({entry.brand_text} {entry.model_text}) ===")
            print(build_ai_prompt(entry, doc.style_anchor.background_hex))


if __name__ == "__main__":
    main()
