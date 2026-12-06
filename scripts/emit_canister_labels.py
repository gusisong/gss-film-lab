"""Emit 12 self-contained 1:1 35mm film canister label SVGs under scripts/canister_labels/.

Visible front window spans x in [80, 805] (center x ~ 442) corresponding to a slightly
counter-clockwise rotated canister with left velvet lip visible and DX code (x >= 840)
rotated completely behind the right edge.
"""

from __future__ import annotations

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[1]
LABEL_DIR = ROOT / "scripts" / "canister_labels"
LOGO_DIR = LABEL_DIR / "logos"
LABEL_DIR.mkdir(parents=True, exist_ok=True)


def _strip_ns_attrs(s: str) -> str:
    return re.sub(r'\s+(?:inkscape|sodipodi):[a-zA-Z0-9_-]+="[^"]*"', "", s)


def _kodak_wordmark_group(fill: str = "#DA0029") -> str:
    raw = (LOGO_DIR / "kodak_wordmark.svg").read_text(encoding="utf-8")
    inner = raw.split('<g\n     id="g12">')[1].split("</g></g>")[0]
    inner = _strip_ns_attrs(inner)
    inner = re.sub(r"fill:#da0029", f"fill:{fill}", inner)
    return f'<g transform="translate(-7.754,-8.735)">{inner}</g>'


def _fujifilm_wordmark_group(fill: str = "#FFFFFF", accent: str = "#FFFFFF") -> str:
    raw = (LOGO_DIR / "fujifilm.svg").read_text(encoding="utf-8")
    m = re.search(r'(<g\s+id="g5512"[\s\S]*)</svg>', raw)
    assert m, "g5512 not found in fujifilm.svg"
    g = _strip_ns_attrs(m.group(1))
    g = re.sub(r"fill:#000000", f"fill:{fill}", g)
    g = re.sub(r"fill:#ed1a3a", f"fill:{accent}", g)
    return g


def _ilford_wordmark_group(fill: str = "#161618") -> str:
    raw = (LOGO_DIR / "ilford.svg").read_text(encoding="utf-8")
    m = re.search(r'<path[^>]*id="ILFORD"[^>]*d="([^"]+)"', raw)
    assert m, "ILFORD path not found"
    return f'<path fill="{fill}" d="{m.group(1)}"/>'


def _dx_block(
    row1: str,
    row2: str,
    x0: int = 855,
    y0: int = 52,
    cell_w: int = 26,
    cell_h: int = 76,
    bg: str = "#111214",
) -> str:
    """ISO 1007 2-col x 6-row DX contact matrix on the hidden back-right side (x >= 845)."""
    parts = [f'<rect x="{x0 - 8}" y="{y0 - 8}" width="{cell_w * 2 + 24}" height="{cell_h * 6 + 16}" fill="{bg}"/>']
    for r_idx in range(6):
        y = y0 + r_idx * cell_h
        for c_idx, bit in enumerate((row1[r_idx], row2[r_idx])):
            x = x0 + c_idx * (cell_w + 8)
            if bit == "1":
                parts.append(
                    f'<rect x="{x}" y="{y + 3}" width="{cell_w}" height="{cell_h - 6}" rx="2" fill="url(#dxSilver)"/>'
                    f'<rect x="{x}" y="{y + 3}" width="3" height="{cell_h - 6}" fill="#F0F3F7" opacity="0.7"/>'
                )
            else:
                parts.append(f'<rect x="{x}" y="{y + 3}" width="{cell_w}" height="{cell_h - 6}" rx="2" fill="#17181B"/>')
    return "\n  ".join(parts)


DX_DEFS = """
  <defs>
    <linearGradient id="dxSilver" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#D7DCE2"/>
      <stop offset="50%" stop-color="#EEF1F5"/>
      <stop offset="100%" stop-color="#B9C0C8"/>
    </linearGradient>
    <pattern id="brushedSilver" width="40" height="4" patternUnits="userSpaceOnUse">
      <rect width="40" height="4" fill="#E3E6EA"/>
      <rect y="0" width="40" height="1" fill="#ECEEF1" opacity="0.7"/>
      <rect y="2" width="40" height="1" fill="#D4D8DE" opacity="0.5"/>
    </pattern>
  </defs>"""


def wrap_svg(body: str) -> str:
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 560" width="1000" height="560">
{DX_DEFS}
{body}
</svg>
'''


def build_provia_100f() -> str:
    """Photo 5: Fujichrome Provia 100F (front x in [80, 805])."""
    fuji = _fujifilm_wordmark_group("#FFFFFF", "#FFFFFF")
    dx = _dx_block("110001", "101100", bg="#EEF0F3")
    return wrap_svg(f'''
  <rect x="0" y="0" width="1000" height="560" fill="#EEF0F3"/>
  <rect x="220" y="0" width="590" height="104" fill="#239E46"/>
  <rect x="220" y="104" width="590" height="230" fill="#243D96"/>
  <rect x="220" y="334" width="590" height="114" fill="#1D1F22"/>
  <rect x="220" y="448" width="590" height="112" fill="#239E46"/>

  <!-- Left white strip: 36 / RDP III / 135 (centered in x=92..204) -->
  <text x="152" y="128" text-anchor="middle" font-family="Montserrat" font-weight="800" font-size="62" letter-spacing="-3" fill="#181A1D">36</text>
  <text x="138" y="180" text-anchor="middle" font-family="Montserrat" font-weight="700" font-size="22" letter-spacing="-1" fill="#181A1D">RDP</text>
  <g fill="#181A1D" transform="translate(164,162)">
    <rect x="0" y="0" width="20" height="2.2"/>
    <rect x="0" y="16" width="20" height="2.2"/>
    <rect x="2.2" y="2" width="2.4" height="14"/>
    <rect x="8.8" y="2" width="2.4" height="14"/>
    <rect x="15.4" y="2" width="2.4" height="14"/>
  </g>
  <text x="152" y="216" text-anchor="middle" font-family="Montserrat" font-weight="600" font-size="21" fill="#181A1D">135</text>
  <text transform="translate(209,356) rotate(-90)" font-family="Liberation Sans" font-weight="600" font-size="13.5" letter-spacing="0.4" fill="#2A2D32">PROVIA100F-36 • 100/21°</text>

  <!-- Top Green: FUJICHROME -->
  <g transform="translate(248,73) scale(0.88,1)">
    <text x="0" y="0" font-family="Montserrat" font-weight="800" font-size="50" letter-spacing="0.5" fill="#FFFFFF">FUJICHROME</text>
  </g>

  <!-- Middle Blue: PROVIA 100F DAYLIGHT -->
  <text x="248" y="198" font-family="Liberation Serif" font-weight="400" font-size="88" letter-spacing="-2" fill="#FFFFFF">PROVIA</text>
  <text x="246" y="286" font-family="Montserrat" font-weight="700" font-size="80" letter-spacing="-3" fill="#FFFFFF">100</text>
  <text x="396" y="286" font-family="Liberation Sans" font-weight="400" font-style="italic" font-size="80" fill="#FFFFFF">F</text>
  <text x="250" y="320" font-family="Montserrat" font-weight="600" font-size="24" letter-spacing="1" fill="#FFFFFF">DAYLIGHT</text>

  <!-- Lower Charcoal: Process details -->
  <text x="250" y="370" font-family="Liberation Sans" font-weight="600" font-size="21" letter-spacing="0.3" fill="#ECEFF2">COLOR REVERSAL FILM</text>
  <text x="250" y="400" font-family="Liberation Sans" font-weight="600" font-size="21" letter-spacing="0.3" fill="#ECEFF2">PROCESS CR-56/E-6</text>
  <text x="250" y="435" font-family="Liberation Serif" font-weight="400" font-style="italic" font-size="33" fill="#FFFFFF">Professional</text>

  <!-- Bottom Green: FUJIFILM wordmark -->
  <g transform="translate(250,476) scale(0.285)">{fuji}</g>
  <text x="580" y="516" font-family="Montserrat" font-weight="700" font-size="24" fill="#FFFFFF">RDP III</text>

  {dx}
''')


def build_velvia_50() -> str:
    """Photo 6: Fujichrome Velvia 50 with 3-color left strip cleanly visible in x=92..216."""
    fuji = _fujifilm_wordmark_group("#FFFFFF", "#FFFFFF")
    dx = _dx_block("101101", "101100", bg="#EEF0F3")
    return wrap_svg(f'''
  <rect x="0" y="0" width="1000" height="560" fill="#EEF0F3"/>
  <!-- Left 3-block strip: White top (36), Royal Blue mid, Fuji Green bottom (RVP 50 / 135 / DX) -->
  <rect x="88" y="0" width="106" height="162" fill="#EEF0F3"/>
  <rect x="88" y="162" width="106" height="150" fill="#2E439C"/>
  <rect x="88" y="312" width="106" height="248" fill="#289D46"/>
  <rect x="194" y="0" width="26" height="560" fill="#EEF0F3"/>

  <!-- Main Fuji Emerald Green upper/mid body -->
  <rect x="220" y="0" width="590" height="416" fill="#289D46"/>
  <!-- Bottom Silver-White Velvia 50 band -->
  <rect x="220" y="416" width="590" height="144" fill="#EAECEF"/>

  <!-- Left 3-block strip text -->
  <text x="142" y="114" text-anchor="middle" font-family="Montserrat" font-weight="800" font-size="62" letter-spacing="-4" fill="#181A1D">36</text>
  <text x="142" y="366" text-anchor="middle" font-family="Montserrat" font-weight="700" font-size="20" letter-spacing="-0.5" fill="#FFFFFF">RVP 50</text>
  <text x="142" y="398" text-anchor="middle" font-family="Montserrat" font-weight="600" font-size="20" fill="#FFFFFF">135</text>
  <text x="142" y="510" text-anchor="middle" font-family="Montserrat" font-weight="800" font-size="25" fill="#FFFFFF">DX</text>
  <text transform="translate(213,368) rotate(-90)" font-family="Liberation Sans" font-weight="700" font-size="13.5" fill="#1B1D20">VELVIA 50 • 36 • 50/18°</text>

  <!-- Top FUJIFILM wordmark -->
  <g transform="translate(248,34) scale(0.295)">{fuji}</g>
  <text x="748" y="108" text-anchor="end" font-family="Liberation Sans" font-weight="600" font-size="16.5" fill="#EAF7EF">COLOR REVERSAL FILM</text>

  <!-- FUJICHROME / FOR PROFESSIONALS -->
  <g transform="translate(248,176) scale(0.88,1)">
    <text x="0" y="0" font-family="Montserrat" font-weight="800" font-size="54" letter-spacing="0.5" fill="#FFFFFF">FUJICHROME</text>
  </g>
  <text x="250" y="212" font-family="Liberation Sans" font-weight="700" font-size="24" letter-spacing="0.5" fill="#FFFFFF">FOR PROFESSIONALS</text>

  <!-- ISO 50/18° framed box -->
  <rect x="250" y="228" width="296" height="58" fill="none" stroke="#FFFFFF" stroke-width="3"/>
  <text x="398" y="272" text-anchor="middle" font-family="Montserrat" font-weight="800" font-size="38" fill="#FFFFFF">ISO 50/18°</text>

  <!-- DAYLIGHT / PROCESS CR-56 E-6 -->
  <text x="250" y="324" font-family="Montserrat" font-weight="700" font-size="24" fill="#FFFFFF">DAYLIGHT</text>
  <text x="250" y="370" font-family="Liberation Sans" font-weight="700" font-size="21" fill="#FFFFFF">PROCESS</text>
  <rect x="364" y="340" width="182" height="40" fill="none" stroke="#FFFFFF" stroke-width="2.5"/>
  <line x1="476" y1="340" x2="476" y2="380" stroke="#FFFFFF" stroke-width="2.5"/>
  <text x="420" y="369" text-anchor="middle" font-family="Montserrat" font-weight="700" font-size="23" fill="#FFFFFF">CR-56</text>
  <text x="511" y="369" text-anchor="middle" font-family="Montserrat" font-weight="700" font-size="23" fill="#FFFFFF">E-6</text>

  <!-- Bottom Velvia 50 band -->
  <text x="250" y="514" font-family="Montserrat" font-weight="800" font-size="86" letter-spacing="-3" fill="#141619">Velvia</text>
  <text x="556" y="514" font-family="Montserrat" font-weight="800" font-size="86" letter-spacing="-4" fill="#141619">50</text>

  {dx}
''')


def build_ektachrome_e100() -> str:
    """Photos 1 & 2: Kodak Ektachrome E100 hero face across x in [80, 805]."""
    kodak_red = _kodak_wordmark_group("#E21A22")
    dx = _dx_block("110001", "101100", bg="#121316")

    e100_paths = '''
      <g fill="#FFFFFF">
        <path d="M 0,16 C 0,6 6,0 16,0 L 82,0 L 82,22 L 26,22 L 26,43 L 76,43 L 76,65 L 26,65 L 26,88 L 82,88 L 82,110 L 16,110 C 6,110 0,104 0,94 Z"/>
        <path d="M 98,18 L 122,0 L 146,0 L 146,110 L 120,110 L 120,24 L 98,38 Z"/>
        <path fill-rule="evenodd" d="M 192,0 L 228,0 C 246,0 256,10 256,28 L 256,82 C 256,100 246,110 228,110 L 192,110 C 174,110 164,100 164,82 L 164,28 C 164,10 174,0 192,0 Z M 196,22 C 190,22 188,24 188,30 L 188,80 C 188,86 190,88 196,88 L 224,88 C 230,88 232,86 232,80 L 232,30 C 232,24 230,22 224,22 Z"/>
        <path fill-rule="evenodd" d="M 300,0 L 336,0 C 354,0 364,10 364,28 L 364,82 C 364,100 354,110 336,110 L 300,110 C 282,110 272,100 272,82 L 272,28 C 272,10 282,0 300,0 Z M 304,22 C 298,22 296,24 296,30 L 296,80 C 296,86 298,88 304,88 L 332,88 C 338,88 340,86 340,80 L 340,30 C 340,24 338,22 332,22 Z"/>
      </g>'''

    return wrap_svg(f'''
  <rect x="0" y="0" width="1000" height="560" fill="#121316"/>
  <!-- Left blue header + yellow NOTES block (x=76..236) -->
  <rect x="76" y="0" width="160" height="84" fill="#1B63D6"/>
  <rect x="76" y="84" width="160" height="456" fill="#F8B20D"/>
  <!-- Center Royal Blue E100 hero panel (x=236..642) -->
  <rect x="236" y="0" width="406" height="560" fill="#1B63D6"/>
  <!-- Right Kodak Yellow Kodak Professional panel (x=642..805) -->
  <rect x="642" y="0" width="168" height="560" fill="#F8B20D"/>

  <!-- Left block: upright E-6 above yellow NOTES -->
  <text x="218" y="60" text-anchor="end" font-family="Montserrat" font-weight="800" font-size="34" fill="#FFFFFF">E-6</text>
  <text transform="translate(208,104) rotate(90)" font-family="Liberation Sans" font-weight="700" font-size="22" letter-spacing="1" fill="#18181A">NOTES</text>
  <text transform="translate(148,230) rotate(90)" font-family="Montserrat" font-weight="600" font-size="22" fill="#18181A">E100 • 36</text>

  <!-- Center Royal Blue: solid white E100 / Color Reversal Film / EKTACHROME (+90) -->
  <g transform="translate(388,90) rotate(90)">
    <g transform="scale(1.04, 1.15)">{e100_paths}</g>
  </g>
  <text transform="translate(446,98) rotate(90)" font-family="Montserrat" font-weight="500" font-size="34" letter-spacing="0.4" fill="#FFFFFF">Color Reversal Film</text>
  <text transform="translate(502,98) rotate(90)" font-family="Montserrat" font-weight="600" font-size="34" letter-spacing="2.5" fill="#FFFFFF">EKTACHROME</text>

  <!-- Right Yellow band: Kodak Professional (+90) -->
  <g transform="translate(736,86) rotate(90)">
    <g transform="scale(0.45)">{kodak_red}</g>
    <text x="168" y="34" font-family="Montserrat" font-weight="500" font-size="40" letter-spacing="-0.6" fill="#18181A">Professional</text>
  </g>

  {dx}
''')


def build_trix_400() -> str:
    """Photo 3: Modern Silver-White Kodak Tri-X 400 (400TX) across x in [80, 805]."""
    dx = _dx_block("111001", "101111", bg="#141517")
    return wrap_svg(f'''
  <rect x="0" y="0" width="1000" height="560" fill="#141517"/>
  <rect x="76" y="0" width="734" height="560" fill="url(#brushedSilver)"/>
  <!-- Center-left Kodak Yellow NOTES rectangle -->
  <rect x="242" y="78" width="310" height="460" fill="#F7B900"/>

  <!-- Upright B&W directly above top-right corner of yellow NOTES block -->
  <text x="536" y="62" text-anchor="end" font-family="Montserrat" font-weight="900" font-size="38" letter-spacing="-1" fill="#141517">B&amp;W</text>

  <!-- Left edge near lip: bold black 400TX (+90) -->
  <text transform="translate(132,68) rotate(90)" font-family="Liberation Serif" font-weight="700" font-size="112" letter-spacing="-2" fill="#161719">400TX</text>

  <!-- Inside Yellow NOTES block (+90) -->
  <text transform="translate(274,228) rotate(90)" font-family="Montserrat" font-weight="600" font-size="24" fill="#161719">400TX • 36</text>
  <text transform="translate(518,102) rotate(90)" font-family="Liberation Sans" font-weight="600" font-size="24" letter-spacing="1" fill="#161719">NOTES</text>

  <!-- Right silver-white panel: BLACK & WHITE NEGATIVE FILM + huge 400TX (+90) -->
  <text transform="translate(580,86) rotate(90)" font-family="Liberation Sans" font-weight="700" font-size="23" letter-spacing="1.2" fill="#161719">BLACK &amp; WHITE NEGATIVE FILM</text>
  <text transform="translate(640,84) rotate(90)" font-family="Liberation Serif" font-weight="700" font-size="114" letter-spacing="-2" fill="#161719">400TX</text>

  {dx}
''')


def build_ilford_hp5() -> str:
    """Photo 4: Modern Ilford HP5 Plus 400 across x in [80, 805]."""
    ilford = _ilford_wordmark_group("#161618")
    dx = _dx_block("111001", "101111", bg="#F4F5F7")
    return wrap_svg(f'''
  <rect x="0" y="0" width="1000" height="560" fill="#F4F5F7"/>
  <!-- Left Ilford green border next to velvet lip -->
  <rect x="76" y="0" width="74" height="560" fill="#66B86C"/>
  <text transform="translate(124,490) rotate(-90)" font-family="Liberation Sans" font-weight="600" font-size="15.5" letter-spacing="0.4" fill="#F4F9F4">ISO 400/27°  HP5 PLUS  36 EXP</text>

  <!-- Vertical rotated Ilford HP5 PLUS 400 layout (-90 bottom-to-top) -->
  <g transform="translate(194,492) rotate(-90)">
    <g transform="translate(6,-8) scale(0.76)">{ilford}</g>
    <text x="0" y="232" font-family="Montserrat" font-weight="900" font-size="160" letter-spacing="-6" fill="#2EAD4B">HP5</text>
    <rect x="20" y="248" width="380" height="64" fill="#161618"/>
    <text x="210" y="300" text-anchor="middle" font-family="Montserrat" font-weight="900" font-size="52" letter-spacing="3" fill="#F4F5F7">PLUS</text>
    <text x="150" y="384" font-family="Montserrat" font-weight="900" font-size="68" letter-spacing="-2" fill="#161618">400</text>
    <text x="8" y="472" font-family="Liberation Sans" font-weight="400" font-size="31" letter-spacing="1" fill="#161618">BLACK &amp; WHITE FILM</text>
  </g>

  {dx}
''')


def build_kodak_hero_black(
    stock_text: str,
    stock_size: int,
    stock_weight: str,
    dx_r1: str,
    dx_r2: str,
    stock_dx_label: str,
) -> str:
    """Photos 7–11: Kodak Professional black hero face across x in [80, 805] (+90 top-to-bottom)."""
    kodak_white = _kodak_wordmark_group("#FFFFFF")
    dx = _dx_block(dx_r1, dx_r2, bg="#121214")
    return wrap_svg(f'''
  <rect x="0" y="0" width="1000" height="560" fill="#121214"/>
  <!-- Left Kodak Yellow NOTES block (x=76..236) -->
  <rect x="76" y="76" width="160" height="464" fill="#F8B800"/>

  <!-- Upright white C-41 directly above top-right corner of yellow NOTES block -->
  <text x="226" y="56" text-anchor="end" font-family="Montserrat" font-weight="700" font-size="30" fill="#FFFFFF">C-41</text>

  <!-- Yellow block text (+90) -->
  <text transform="translate(206,96) rotate(90)" font-family="Liberation Sans" font-weight="700" font-size="20" letter-spacing="1" fill="#18181A">NOTES</text>
  <text transform="translate(142,210) rotate(90)" font-family="Montserrat" font-weight="600" font-size="20" fill="#18181A">{stock_dx_label}</text>

  <!-- Center Hero Glossy Black Panel (+90) -->
  <text transform="translate(314,280) rotate(90)" text-anchor="middle" font-family="Montserrat" font-weight="400" font-size="30" letter-spacing="0.4" fill="#EAECEF">Color Negative Film</text>
  <text transform="translate(432,280) rotate(90)" text-anchor="middle" font-family="Montserrat" font-weight="{stock_weight}" font-size="{stock_size}" letter-spacing="-1.5" fill="#FFFFFF">{stock_text}</text>

  <g transform="translate(662,76) rotate(90)">
    <g transform="scale(0.42)">{kodak_white}</g>
    <text x="158" y="32" font-family="Montserrat" font-weight="300" font-size="39" letter-spacing="-0.4" fill="#F4F5F7">Professional</text>
  </g>

  {dx}
''')


def build_cinestill_800t() -> str:
    """Photo 13 + CineStill 800T close-up: exact 7 sprockets, dotless i, +90 film matching l height, italic 800T, aligned widths."""
    dx = _dx_block("101001", "101101", bg="#141517")

    # ~7 visible sprocket perforations across front cylinder (x in [80, 805])
    perfs = []
    for x in (104, 206, 308, 410, 512, 614, 716):
        perfs.append(f'<rect x="{x}" y="24" width="54" height="48" rx="8" fill="#141517"/>')
        perfs.append(f'<rect x="{x}" y="488" width="54" height="48" rx="8" fill="#141517"/>')
    perfs_svg = "\n  ".join(perfs)

    # Horizontal CineStill (dotless i's!) + clockwise (+90) 'film' matching 'l' height (y=7..71 -> 64px)
    cinestill_horiz = '''
      <g fill="#FFFFFF">
        <!-- C -->
        <path d="M 38,6 C 18,6 4,20 4,39 C 4,58 18,72 38,72 C 49,72 58,67 64,59 L 57,53 C 52,60 46,64 38,64 C 23,64 13,54 13,39 C 13,24 23,14 38,14 C 46,14 52,18 57,24 L 64,18 C 58,10 49,6 38,6 Z"/>
        <!-- dotless i -->
        <rect x="74" y="26" width="7.5" height="45" rx="1"/>
        <!-- n -->
        <path d="M 93,26 H 100 V 33 C 103,28 109,25 116,25 C 127,25 134,32 134,43 V 71 H 126.5 V 45 C 126.5,37 122,32 114.5,32 C 106.5,32 100.5,38 100.5,47 V 71 H 93 Z"/>
        <!-- e -->
        <path d="M 164,25 C 151,25 142,35 142,48.5 C 142,62.5 151,72 165,72 C 174,72 181,68 185,62 L 179,57.5 C 175,62 170,65 165,65 C 156,65 150,59 149.5,51 H 186 C 186.5,35 177,25 164,25 Z M 149.5,45 C 151,37 156,31.5 164,31.5 C 172,31.5 177,37 178.5,45 Z"/>
        <!-- S -->
        <path d="M 218,72 C 232,72 242,64.5 242,53 C 242,42 234,37 220,33.5 C 208,30.5 204,27.5 204,22 C 204,16.5 209.5,12.5 217.5,12.5 C 224.5,12.5 230,15.5 234.5,20 L 240,14 C 234,8.5 226.5,5.5 217.5,5.5 C 204,5.5 195,13 195,23 C 195,33.5 202.5,38.5 216.5,42 C 228.5,45 233,48 233,53.5 C 233,60 227,64.5 218,64.5 C 209.5,64.5 202.5,61 197.5,55 L 191.5,61 C 198,68 207,72 218,72 Z"/>
        <!-- t -->
        <path d="M 255,14 V 26 H 246 V 32.5 H 255 V 57 C 255,66 259.5,71.5 268.5,71.5 C 272.5,71.5 276,70.5 278.5,69.5 V 63 C 276.5,63.8 273.5,64.3 271,64.3 C 265.5,64.3 262.5,61.5 262.5,56 V 32.5 H 277.5 V 26 H 262.5 V 14 Z"/>
        <!-- dotless i -->
        <rect x="287" y="26" width="7.5" height="45" rx="1"/>
        <!-- l -->
        <rect x="306" y="7" width="7.5" height="64" rx="1"/>
        <!-- l -->
        <rect x="324" y="7" width="7.5" height="64" rx="1"/>
        <!-- clockwise (+90 top-to-bottom) 'film' matching exact height of 'l' (64 units from y=7 to y=71) -->
        <text transform="translate(342,6) rotate(90) scale(1.08,0.92)" font-family="Montserrat" font-weight="600" font-size="34" letter-spacing="0.5" fill="#FFFFFF">film</text>
      </g>'''

    return wrap_svg(f'''
  <rect x="0" y="0" width="1000" height="560" fill="#DA1E26"/>
  <rect x="818" y="0" width="182" height="560" fill="#141517"/>
  {perfs_svg}

  <!-- Line 1: Centered cleanly at x=439 with CineStill film, total width ~424px (< 456px) -->
  <g transform="translate(226,107)">
    <rect x="0" y="2" width="24" height="19" rx="2" fill="none" stroke="#FFFFFF" stroke-width="2"/>
    <text x="12" y="15.5" text-anchor="middle" font-family="Liberation Sans" font-weight="700" font-size="11.5" fill="#FFFFFF">EI</text>
    <text x="32" y="19" font-family="Liberation Sans" font-weight="400" font-size="26.5" letter-spacing="2.4" fill="#FFFFFF">800/30° Tungsten 3200K</text>
  </g>

  <!-- Line 2: CineStill film (~456px wide, centered at x=439) -->
  <g transform="translate(206,152) scale(1.24)">{cinestill_horiz}</g>

  <!-- Line 3: Italic 800T centered at x=439 -->
  <g transform="translate(439,376) skewX(-9) scale(1.02,1.12)">
    <text x="0" y="0" text-anchor="middle" font-family="Montserrat" font-weight="400" font-size="148" letter-spacing="-3" fill="#FFFFFF">800T</text>
  </g>

  <!-- Line 4: color film for low light aligned flush with CineStill film (~456px wide, centered at x=439) -->
  <text x="439" y="442" text-anchor="middle" font-family="Liberation Sans" font-weight="400" font-size="37" letter-spacing="4.2" fill="#FFFFFF">color film for low light</text>

  {dx}
''')


def build_vision3(
    code: str,
    speed_label: str,
    balance_temp: str,
    primary_color: str,
    stripe_color: str,
    row1: str,
    row2: str,
) -> str:
    """Vision3 bulk-loaded 3-column industrial archival matte paper label on matte-black steel."""
    dx = _dx_block(row1, row2, bg="#121316")
    # Sticker area spans x in [76, 796] (w=720), y in [20, 540] (h=520),
    # leaving 20px (~1.34mm) top & bottom bare matte-black steel margins.
    # Columns: Left 38% (76..350), Middle 44% (350..666), Right 18% (666..796).
    return wrap_svg(f'''
  <rect x="0" y="0" width="1000" height="560" fill="#121316"/>

  <!-- Left column (38%): Color-temperature coded primary block -->
  <rect x="76" y="20" width="274" height="520" fill="{primary_color}"/>
  <rect x="338" y="20" width="12" height="520" fill="#E6DEC8" opacity="0.22"/>
  <text transform="translate(248,280) rotate(90)" text-anchor="middle" font-family="D-DIN, Montserrat, Liberation Sans" font-weight="800" font-size="38" letter-spacing="2.4" fill="#F6F2EA">KODAK VISION3</text>
  <text transform="translate(186,280) rotate(90)" text-anchor="middle" font-family="D-DIN, JetBrainsMono NF, Liberation Sans" font-weight="700" font-size="20" letter-spacing="2.8" fill="#E6DEC8">{balance_temp}</text>
  <line x1="154" y1="56" x2="154" y2="504" stroke="#E6DEC8" stroke-width="1.5" opacity="0.45"/>
  <text transform="translate(118,280) rotate(90)" text-anchor="middle" font-family="D-DIN, JetBrainsMono NF, Liberation Sans" font-weight="600" font-size="16" letter-spacing="2.0" fill="#E6DEC8" opacity="0.90">MOTION PICTURE · 135-36</text>

  <!-- Middle column (44%): Archival warm cream stock data block -->
  <rect x="350" y="20" width="316" height="520" fill="#E6DEC8"/>
  <text transform="translate(538,280) rotate(90)" text-anchor="middle" font-family="D-DIN, JetBrainsMono NF, Montserrat, Liberation Sans" font-weight="800" font-size="118" letter-spacing="-4" fill="#16171A">{speed_label}</text>
  <line x1="498" y1="52" x2="498" y2="508" stroke="#16171A" stroke-width="2" opacity="0.28"/>
  <text transform="translate(420,280) rotate(90)" text-anchor="middle" font-family="D-DIN, JetBrainsMono NF, Liberation Sans" font-weight="800" font-size="68" letter-spacing="2" fill="#16171A">{code}</text>
  <text transform="translate(376,280) rotate(90)" text-anchor="middle" font-family="D-DIN, Montserrat, Liberation Sans" font-weight="700" font-size="21" letter-spacing="2.4" fill="#2A2C30">COLOR NEGATIVE FILM</text>

  <!-- Right column (18%): Process & bulk-loaded engineering stripe -->
  <rect x="666" y="20" width="130" height="520" fill="{stripe_color}"/>
  <text transform="translate(722,280) rotate(90)" text-anchor="middle" font-family="D-DIN, JetBrainsMono NF, Liberation Sans" font-weight="800" font-size="21" letter-spacing="1.6" fill="#F6F2EA">ECN-2 · 36 EXP · BULK LOADED</text>

  {dx}
''')


LABELS = {
    "fuji_provia_100f.svg": build_provia_100f(),
    "fuji_velvia_50.svg": build_velvia_50(),
    "kodak_portra_160.svg": build_kodak_hero_black("PORTRA 160", 74, "400", "110110", "101101", "Portra 160 • 36"),
    "kodak_portra_400.svg": build_kodak_hero_black("PORTRA 400", 74, "400", "111001", "101101", "Portra 400 • 36"),
    "kodak_ektar_100.svg": build_kodak_hero_black("Ektar 100", 98, "300", "110001", "101110", "Ektar 100 • 36"),
    "kodak_ektachrome_e100.svg": build_ektachrome_e100(),
    "kodak_trix_400.svg": build_trix_400(),
    "ilford_hp5_plus.svg": build_ilford_hp5(),
    "cinestill_800t.svg": build_cinestill_800t(),
    "kodak_vision3_50d.svg": build_vision3("5203", "50D", "DAYLIGHT · 5500K", "#B88B3B", "#3A3E42", "101101", "101101"),
    "kodak_vision3_250d.svg": build_vision3("5207", "250D", "DAYLIGHT · 5500K", "#4C594B", "#D47D2A", "100100", "101101"),
    "kodak_vision3_500t.svg": build_vision3("5219", "500T", "TUNGSTEN · 3200K", "#3B4A58", "#D47D2A", "111010", "101101"),
}

for fname, content in LABELS.items():
    out = LABEL_DIR / fname
    out.write_text(content, encoding="utf-8")
    print(f"Wrote {out.relative_to(ROOT)} ({len(content)} bytes)")
