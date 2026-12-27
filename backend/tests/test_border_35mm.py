"""Tests for ADR-047 v2 dual-layer SSOT parametric 35mm film rebate engine."""

from __future__ import annotations

import tempfile
import time
from pathlib import Path

from PIL import Image, ImageFont

from app.schemas import STOCK_CATALOG
from app.services import border as border_service
from app.services.border import ensure_35mm_border
from app.services.border_35mm import (
    _FONT_FILE_MAP,
    _MATCH_CHECK_SYMBOLS,
    _load_font,
    build_cinema_slot_layout,
    composite_35mm_strip,
    format_keykode,
    generate_dx_bits,
    generate_micro_dust,
    get_stock_rebate_spec,
    load_rebate_specs,
    parse_authentic_frame_number,
    resolve_cinema_roll_identity,
    resolve_top_text,
)


def test_v2_dual_layer_schema_and_physical_invariants() -> None:
    specs = load_rebate_specs()
    assert specs["schema_version"] == "2.0.0"
    assert "dot_matrix_5x7" not in specs
    templates = specs["templates"]
    stocks = specs["stocks"]
    expected = set(STOCK_CATALOG.keys()) | {"unexposed_black"}
    assert set(stocks.keys()) == expected

    valid_tiers = {"tier1_user_anchor", "tier2_public_photo", "tier3_family_inferred"}
    for sid, entry in stocks.items():
        assert entry["template"] in templates, sid
        assert entry["calibration_tier"] in valid_tiers, sid
        assert entry["calibration_anchor"], sid

    # Fuji E-6 slides: NO DX barcode, warm amber-orange text, 4-frame cycle
    for e6 in (
        "fuji_provia_100f",
        "fuji_provia_400x",
        "fuji_velvia_50",
        "fuji_velvia_100",
        "fuji_velvia_100f",
        "fuji_astia_100f",
    ):
        spec = get_stock_rebate_spec(e6)
        assert spec["barcode_type"] == "none"
        assert spec["arrow_style"] == "fuji_pentagon"
        assert spec["is_positive"] is True
    provia = get_stock_rebate_spec("fuji_provia_100f")
    assert provia["calibration_tier"] == "tier1_user_anchor"
    assert provia["text_rgb"] == [242, 162, 54]
    assert provia["font_style"] == "fuji_pixel_led"
    assert provia["frame_num_align"] == "left"
    assert resolve_top_text(provia, 1) == "FUJI  RDPIII"
    assert resolve_top_text(provia, 2) == "RDPIII-003"
    assert resolve_top_text(provia, 3) == "FUJI  RDPIII"
    assert resolve_top_text(provia, 6) == "RDPIII-003"

    # Kodak UltraMax 400: alternating odd/even top text + comb DX + under-arrow + ISO 1007 N->NA
    umax = get_stock_rebate_spec("kodak_ultramax_400")
    assert umax["calibration_tier"] == "tier1_user_anchor"
    assert umax["barcode_type"] == "kodak_dx"
    assert umax["arrow_style"] == "kodak_under_arrow"
    assert umax["frame_num_align"] == "left"
    assert resolve_top_text(umax, 1) == "KODAK  GC 400"
    assert resolve_top_text(umax, 2) == "GC 400  KODAK"

    # CineStill: KS perfs, clean no DX barcode
    for cs in ("cinestill_50d", "cinestill_400d", "cinestill_800t"):
        spec = get_stock_rebate_spec(cs)
        assert spec["perf_type"] == "ks"
        assert spec["barcode_type"] == "none"
        assert "CINESTILL" in spec["top_text"]

    # Official Kodak © 2026 Keykode prefixes & BH perforations
    expected_prefixes = {
        "kodak_vision3_50d": "ER",
        "kodak_vision3_250d": "EN",
        "kodak_vision3_200t": "EQ",
        "kodak_vision3_500t": "EJ",
        "kodak_double_x_5222": "KE",
    }
    for cine, pref in expected_prefixes.items():
        spec = get_stock_rebate_spec(cine)
        assert spec["perf_type"] == "bh"
        assert spec["top_text"] == ""
        assert spec["barcode_type"] == "keykode"
        assert spec["keykode_prefix"].startswith(pref)

    # Aerocolor IV 2460: blank aerial rebate
    aero = get_stock_rebate_spec("kodak_aerocolor_iv_2460")
    assert aero["perf_type"] == "ks"
    assert aero["top_text"] == ""
    assert aero["frame_number_style"] == "none"
    assert aero["barcode_type"] == "none"

    # Ilford B&W: no top frame numbers, no arrows, comb DX barcode
    for ilf in ("ilford_fp4_plus", "ilford_hp5_plus", "ilford_delta_3200"):
        spec = get_stock_rebate_spec(ilf)
        assert spec["show_top_frame_number"] is False
        assert spec["arrow_style"] == "none"
        assert spec["barcode_type"] == "ilford_dx"


def test_frame_number_64perf_keykode_dx_and_dust_determinism() -> None:
    assert parse_authentic_frame_number("01A") == ("1", "1A", 1)
    assert parse_authentic_frame_number("12") == ("12", "12A", 12)
    assert parse_authentic_frame_number("07B") == ("7", "7B", 7)

    v500t = get_stock_rebate_spec("kodak_vision3_500t")
    kk1, em1 = format_keykode(v500t, 1)
    kk5, _ = format_keykode(v500t, 5)
    kk9, _ = format_keykode(v500t, 9)
    assert kk1.endswith("4749+00")
    assert kk5.endswith("4749+32")
    assert kk9.endswith("4750+00")
    assert "EASTMAN  5219 456" in em1

    # Verify 64-perf (8-frame) timeline slices
    s0 = build_cinema_slot_layout(v500t, 1)
    s1 = build_cinema_slot_layout(v500t, 2)
    s3 = build_cinema_slot_layout(v500t, 4)
    s4 = build_cinema_slot_layout(v500t, 5)
    s8 = build_cinema_slot_layout(v500t, 9)
    assert s0["slot_idx"] == 0 and s0["texts"][0]["text"].endswith("4749") and s0["texts"][0]["render_mode"] == "font" and s0["dots"][0]["cx"] == 16.0 and len(s0["bars"]) > 10
    assert s1["slot_idx"] == 1 and len(s1["bars"]) > 10 and s1["hyphens"] == [36.0]
    assert s3["slot_idx"] == 3 and "EASTMAN  5219" in s3["texts"][0]["text"] and s3["texts"][0]["render_mode"] == "pixel_5x7"
    assert s4["slot_idx"] == 4 and "+32" in s4["texts"][0]["text"] and s4["texts"][0]["render_mode"] == "pixel_5x7" and s4["dots"][0]["cx"] == 12.2 and len(s4["bars"]) > 10
    assert s8["slot_idx"] == 0 and s8["foot_num"] == 4750

    dx_p400_1 = generate_dx_bits("017534", 1, 0, 24)
    dx_p400_2 = generate_dx_bits("017534", 2, 0, 24)
    dx_gold_1 = generate_dx_bits("010364", 1, 0, 24)
    assert dx_p400_1 != dx_p400_2
    assert dx_p400_1 != dx_gold_1

    geom = load_rebate_specs()["geometry"]
    d1a = generate_micro_dust("frame-uuid-1", 0.16, geom)
    d1b = generate_micro_dust("frame-uuid-1", 0.16, geom)
    d2 = generate_micro_dust("frame-uuid-2", 0.16, geom)
    assert d1a == d1b
    assert d1a != d2
    assert len(d1a[0]) > 0


def test_composite_ks_bh_comb_dx_no_dx_and_portrait() -> None:
    photo_land = Image.new("RGB", (900, 600), (70, 95, 120))

    # Vision3 500T slot 0: blank top edge, optical amber Keykode + USS-128 bottom
    v_img = composite_35mm_strip(
        photo_land, stock_id="kodak_vision3_500t", frame_number="01A", frame_seed="v-01"
    )
    assert v_img.size == (950, 875)
    top_band_v = v_img.crop((0, 0, v_img.width, round(v_img.height * (2.0 / 35.0))))
    assert sum(1 for r, g, b in top_band_v.get_flattened_data() if r > 160 and g > 100 and b < 110) == 0
    bot_band_v = v_img.crop((0, round(v_img.height * (32.95 / 35.0)), v_img.width, v_img.height))
    assert sum(1 for r, g, b in bot_band_v.get_flattened_data() if r > 140 and g > 90) > 250

    # Provia 100F: NO DX barcode between left N and right 36▷NA (x=11.2..20.8mm)
    # and bright pixel-LED markings at left N (x=6..10mm) & right 36▷NA (x=22..30mm)
    pr_img = composite_35mm_strip(
        photo_land, stock_id="fuji_provia_100f", frame_number="10A", frame_seed="pr-10"
    )
    no_dx_zone_pr = pr_img.crop(
        (
            round(pr_img.width * (11.2 / 38.0)),
            round(pr_img.height * (33.1 / 35.0)),
            round(pr_img.width * (20.8 / 38.0)),
            pr_img.height,
        )
    )
    assert sum(1 for r, g, b in no_dx_zone_pr.get_flattened_data() if r > 140 and g > 80 and b < 100) == 0
    pr_left_n = pr_img.crop(
        (
            round(pr_img.width * (6.0 / 38.0)),
            round(pr_img.height * (32.95 / 35.0)),
            round(pr_img.width * (10.0 / 38.0)),
            pr_img.height,
        )
    )
    pr_right_half = pr_img.crop(
        (
            round(pr_img.width * (22.0 / 38.0)),
            round(pr_img.height * (32.95 / 35.0)),
            round(pr_img.width * (30.5 / 38.0)),
            pr_img.height,
        )
    )
    assert sum(1 for r, g, b in pr_left_n.get_flattened_data() if r > 160 and g > 90) > 120
    assert sum(1 for r, g, b in pr_right_half.get_flattened_data() if r > 160 and g > 90) > 250

    # Superia X-TRA 400 (fuji_c41_still): fuji_dx barcode lives in x=11.2..20.8mm with clean gap around N
    sup_img = composite_35mm_strip(
        photo_land, stock_id="fuji_superia_xtra_400", frame_number="02A", frame_seed="sup-02"
    )
    sup_spine_y = round(sup_img.height * ((32.95 + 0.50) / 35.0))
    sup_dx_hits = sum(
        1
        for x in range(round(sup_img.width * (11.4 / 38.0)), round(sup_img.width * (20.4 / 38.0)))
        if sup_img.getpixel((x, sup_spine_y))[1] > 140
    )
    sup_dx_span = round(sup_img.width * (20.4 / 38.0)) - round(sup_img.width * (11.4 / 38.0))
    assert sup_dx_hits > sup_dx_span * 0.85

    # UltraMax 400: connected comb DX spine solid across Track 0 (x=10.6..23.8mm),
    # whole number N on left (x=6..9mm), half number NA on right (x=25..28mm)
    um_img = composite_35mm_strip(
        photo_land, stock_id="kodak_ultramax_400", frame_number="09A", frame_seed="um-09"
    )
    dx_spine_y = round(um_img.height * ((32.95 + 0.50) / 35.0))
    dx_spine_hits = sum(
        1
        for x in range(round(um_img.width * (11.0 / 38.0)), round(um_img.width * (23.4 / 38.0)))
        if um_img.getpixel((x, dx_spine_y))[0] > 150
    )
    spine_span = round(um_img.width * (23.4 / 38.0)) - round(um_img.width * (11.0 / 38.0))
    assert dx_spine_hits > spine_span * 0.85
    um_left_n = um_img.crop(
        (
            round(um_img.width * (6.0 / 38.0)),
            round(um_img.height * (32.95 / 35.0)),
            round(um_img.width * (9.0 / 38.0)),
            um_img.height,
        )
    )
    um_right_half = um_img.crop(
        (
            round(um_img.width * (25.0 / 38.0)),
            round(um_img.height * (32.95 / 35.0)),
            round(um_img.width * (28.5 / 38.0)),
            um_img.height,
        )
    )
    assert sum(1 for r, g, b in um_left_n.get_flattened_data() if r > 150 and g > 100) > 40
    assert sum(1 for r, g, b in um_right_half.get_flattened_data() if r > 150 and g > 100) > 60

    # CineStill 50D: NO DX barcode between left N and right NA (x=10.6..23.8mm)
    cs_img = composite_35mm_strip(
        photo_land, stock_id="cinestill_50d", frame_number="04A", frame_seed="cs-04"
    )
    dx_zone_cs = cs_img.crop(
        (
            round(cs_img.width * (10.6 / 38.0)),
            round(cs_img.height * (33.1 / 35.0)),
            round(cs_img.width * (23.8 / 38.0)),
            cs_img.height,
        )
    )
    assert sum(1 for r, g, b in dx_zone_cs.get_flattened_data() if r > 140 and g > 80 and b < 110) == 0

    # Ilford HP5 Plus: NO top frame number at right corner (x=31..35mm)
    il_img = composite_35mm_strip(
        photo_land, stock_id="ilford_hp5_plus", frame_number="08A", frame_seed="il-08"
    )
    il_top_right = il_img.crop(
        (
            round(il_img.width * (31.0 / 38.0)),
            0,
            round(il_img.width * (35.5 / 38.0)),
            round(il_img.height * (2.0 / 35.0)),
        )
    )
    assert sum(1 for r, g, b in il_top_right.get_flattened_data() if r > 160 and g > 160 and b > 160) == 0

    # Aerocolor 2460: blank top & bottom text bands
    a_img = composite_35mm_strip(
        photo_land, stock_id="kodak_aerocolor_iv_2460", frame_number="05A", frame_seed="a-05"
    )
    top_band_a = a_img.crop((0, 0, a_img.width, round(a_img.height * (2.0 / 35.0))))
    assert sum(1 for r, g, b in top_band_a.get_flattened_data() if r > 140 and g > 120 and b > 100) < 40

    # Portrait rotation: upright red top stays on top
    photo_port = Image.new("RGB", (600, 900), (30, 30, 30))
    for y in range(450):
        for x in range(600):
            photo_port.putpixel((x, y), (220, 40, 40))
    port_strip = composite_35mm_strip(
        photo_port, stock_id="fuji_provia_100f", frame_number="02A", frame_seed="pr-02"
    )
    assert port_strip.height > port_strip.width
    top_sample = port_strip.getpixel((port_strip.width // 2, int(port_strip.height * 0.25)))
    bot_sample = port_strip.getpixel((port_strip.width // 2, int(port_strip.height * 0.75)))
    assert top_sample[0] > 180 and top_sample[1] < 80
    assert bot_sample[0] < 80


def test_ensure_35mm_border_invalidates_on_newer_specs_mtime(monkeypatch) -> None:
    photo_land = Image.new("RGB", (640, 426), (80, 90, 100))
    with tempfile.TemporaryDirectory() as td:
        master = Path(td) / "test_master.jpg"
        photo_land.save(master, format="JPEG", quality=95)
        out1, st1 = ensure_35mm_border(master, stock_id="ilford_hp5_plus", frame_number="09A")
        out2, st2 = ensure_35mm_border(master, stock_id="ilford_hp5_plus", frame_number="09A")
        assert st1 == "ssot-35mm-composited"
        assert st2 == "ssot-35mm-cached"

        # Simulate editing shared/film_rebate_specs.json after caching
        future_mtime = time.time() + 120.0
        monkeypatch.setattr(border_service, "get_rebate_specs_mtime", lambda: future_mtime)
        out3, st3 = ensure_35mm_border(master, stock_id="ilford_hp5_plus", frame_number="09A")
        assert st3 == "ssot-35mm-composited"
        assert out3 == out1 == out2


def test_all_rebate_fonts_and_pixel_glyphs_have_clean_open_zero_and_no_tofu() -> None:
    # 1. Every bundled TrueType/OpenType font must render an open '0' (no dotted/slashed zero)
    for font_file in sorted(set(_FONT_FILE_MAP.values())):
        assert "SourceCodePro" not in font_file
        font = _load_font(font_file, 64)
        assert isinstance(font, ImageFont.FreeTypeFont), font_file
        mask = font.getmask("0")
        mw, mh = mask.size
        cx, cy = mw // 2, mh // 2
        center_max = max(
            mask.getpixel((x, y))
            for x in range(max(0, cx - 2), min(mw, cx + 3))
            for y in range(max(0, cy - 2), min(mh, cy + 3))
        )
        assert center_max == 0, f"{font_file} rendered a dotted/slashed '0' (center_max={center_max})"

    # 2. ChakraPetch-Medium must natively cover every cinema Match Check symbol (no .notdef tofu)
    sym_font = _load_font("ChakraPetch-Medium.ttf", 48)
    notdef = bytes(sym_font.getmask("\uFFFF"))
    for ch in _MATCH_CHECK_SYMBOLS:
        assert bytes(sym_font.getmask(ch)) != notdef, f"Missing symbol {ch!r} in ChakraPetch-Medium.ttf"

    # 3. 5x7 solid-pixel glyph '0' interior must remain completely open
    glyphs = load_rebate_specs()["keykode_pixel_glyphs_5x7"]
    zero_grid = glyphs["0"]
    assert len(zero_grid) == 7
    assert all(row[1:4] == "..." for row in zero_grid[1:6])

    # 4. No Montserrat residue in font map
    assert all("Montserrat" not in ff for ff in _FONT_FILE_MAP.values())


def test_fuji_pixel_led_matrices_and_dynamic_batch_suffix() -> None:
    specs = load_rebate_specs()
    thin = specs["fuji_led_thin_7r"]
    bold = specs["fuji_led_bold_10r"]
    arrow = specs["fuji_led_arrow_22x11"]

    # Clean open '0' in both Fuji pixel matrices
    assert len(thin["0"]) == 7 and all(r[1:-1] == "." * (len(r) - 2) for r in thin["0"][1:6])
    assert len(bold["0"]) == 10 and all(r[2:-2] == "." * (len(r) - 4) for r in bold["0"][2:8])

    # Dedicated Roman numeral 'Ⅲ' with overhanging top/bottom serifs & 3 stems
    iii = thin["Ⅲ"]
    assert len(iii) == 7
    assert iii[0] == "#######" and iii[-1] == "#######"
    assert all(row == ".#.#.#." for row in iii[1:6])

    # Stepped pentagon arrow is 11x22 and vertically symmetric
    assert len(arrow) == 11 and all(len(row) == 22 for row in arrow)
    assert arrow == list(reversed(arrow))

    # Dynamic per-roll batch suffix (Choice 3A)
    provia = get_stock_rebate_spec("fuji_provia_100f")
    assert resolve_top_text(provia, 6) == "RDPIII-003"
    assert resolve_top_text(provia, 32, stock_id="fuji_provia_100f", roll_seed="roll-x") == "FUJI  RDPIII"
    b1 = resolve_top_text(provia, 6, stock_id="fuji_provia_100f", roll_seed="roll-x")
    b2 = resolve_top_text(provia, 10, stock_id="fuji_provia_100f", roll_seed="roll-x")
    b3 = resolve_top_text(provia, 6, stock_id="fuji_provia_100f", roll_seed="roll-y")
    assert b1 == b2
    assert b1.startswith("RDPIII-") and b1 != b3


def test_cinema_roll_identity_dynamic_serial_and_shooting_year() -> None:
    specs = load_rebate_specs()
    assert abs(float(specs["geometry"]["bh"]["arc_sagitta_mm"]) - 0.352) < 1e-6

    v500t = get_stock_rebate_spec("kodak_vision3_500t")
    id_a1 = resolve_cinema_roll_identity(
        v500t, "kodak_vision3_500t", roll_seed="roll-aaa", captured_at="2026-08-15T10:00:00Z"
    )
    id_a2 = resolve_cinema_roll_identity(
        v500t, "kodak_vision3_500t", roll_seed="roll-aaa", captured_at="2026-08-15T10:00:00Z"
    )
    id_b = resolve_cinema_roll_identity(
        v500t, "kodak_vision3_500t", roll_seed="roll-bbb", captured_at="2025-03-01"
    )
    id_old = resolve_cinema_roll_identity(
        v500t, "kodak_vision3_500t", roll_seed="roll-ccc", captured_at="2002-01-01"
    )

    assert id_a1 == id_a2
    assert id_a1[0] != id_b[0]
    assert id_a1[1] != id_b[1]
    assert id_a1[0].startswith("EJ  ")
    assert id_b[0].startswith("EJ  ")
    assert "EASTMAN  5219 " in id_a1[1]
    assert id_a1[1].endswith(" 2026")
    assert id_b[1].endswith(" 2025")
    assert id_old[1].endswith(" 2008")  # Vision3 clamped >= 2008

    # Double-X 5222 supports pre-2008 shooting years (>= 1990)
    dx5222 = get_stock_rebate_spec("kodak_double_x_5222")
    id_dx = resolve_cinema_roll_identity(
        dx5222, "kodak_double_x_5222", roll_seed="roll-dx", captured_at="1999-07-04"
    )
    assert id_dx[0].startswith("KE  ")
    assert "EASTMAN  5222 " in id_dx[1]
    assert id_dx[1].endswith(" 1999")

    # End-to-end slot 3 & slot 4 emit matching roll identity and shooting year
    s3 = build_cinema_slot_layout(
        v500t, 4, stock_id="kodak_vision3_500t", roll_seed="roll-aaa", captured_at="2026-08-15"
    )
    assert s3["texts"][0]["text"] == id_a1[1]
    assert s3["texts"][0]["text"].endswith(" 2026")
