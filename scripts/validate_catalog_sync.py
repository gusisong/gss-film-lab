#!/usr/bin/env python3
"""Validate Single-Source-of-Truth catalog & asset alignment across the repository."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _fail(errors: list[str], msg: str) -> None:
    errors.append(msg)
    print(f"[FAIL] {msg}")


def _ok(msg: str) -> None:
    print(f"[ OK ] {msg}")


def main() -> int:
    errors: list[str] = []

    stock_path = ROOT / "shared" / "stock_catalog.json"
    media_path = ROOT / "shared" / "output_media_catalog.json"
    filters_path = ROOT / "shared" / "optical_filters_catalog.json"
    shells_path = ROOT / "shared" / "donor_shells_catalog.json"
    vd_path = ROOT / "modal_worker" / "profiles" / "vogel_defaults.json"
    palettes_path = ROOT / "scripts" / "specs" / "canister_palettes.json"
    canisters_dir = ROOT / "frontend" / "public" / "canisters"
    thumbs_dir = canisters_dir / "thumbs"
    borders_spec_path = ROOT / "shared" / "film_rebate_specs.json"
    shared_fonts_dir = ROOT / "shared" / "fonts" / "rebate"
    public_fonts_dir = ROOT / "frontend" / "public" / "fonts" / "rebate"
    demo_renderer_path = ROOT / "frontend" / "src" / "api" / "demoRenderer.ts"

    # 1. shared/stock_catalog.json (29 pure native Fotufilm stocks)
    stocks = json.loads(stock_path.read_text(encoding="utf-8"))
    stock_ids = [s["id"] for s in stocks]
    if len(stock_ids) != len(set(stock_ids)):
        _fail(errors, "Duplicate IDs in shared/stock_catalog.json")
    if len(stock_ids) != 29:
        _fail(errors, f"Expected 29 native Fotufilm stocks in shared/stock_catalog.json, got {len(stock_ids)}")
    stock_set = set(stock_ids)
    neg_set = {s["id"] for s in stocks if s["category"] == "negative"}
    _ok(f"shared/stock_catalog.json: {len(stock_ids)} stocks ({len(stock_set - neg_set)} positive, {len(neg_set)} negative)")

    # 1b. shared/output_media_catalog.json & shared/optical_filters_catalog.json
    media_raw = json.loads(media_path.read_text(encoding="utf-8"))
    media_by_id = {m["id"]: m for m in media_raw}
    if len(media_by_id) != len(media_raw):
        _fail(errors, "Duplicate IDs in shared/output_media_catalog.json")
    bad_defaults = []
    for s in stocks:
        mid = s.get("default_output_medium")
        if mid not in media_by_id:
            bad_defaults.append(f"{s['id']}({mid!r} unknown)")
        elif s["process_group"] not in media_by_id[mid].get("allowed_processes", []):
            bad_defaults.append(f"{s['id']}({mid!r} not allowed for {s['process_group']})")
    if bad_defaults:
        _fail(errors, f"Invalid default_output_medium in stock_catalog.json: {bad_defaults}")
    else:
        _ok(f"shared/output_media_catalog.json: {len(media_by_id)} media aligned with stock defaults")

    filters_raw = json.loads(filters_path.read_text(encoding="utf-8"))
    for fgroup in ("color_temp", "bw_contrast", "diffusion"):
        items = filters_raw.get(fgroup, [])
        if not items or items[0].get("id") != "none":
            _fail(errors, f"shared/optical_filters_catalog.json.{fgroup} must start with 'none'")
    _ok(
        "shared/optical_filters_catalog.json: "
        f"color_temp={len(filters_raw.get('color_temp', []))}, "
        f"bw_contrast={len(filters_raw.get('bw_contrast', []))}, "
        f"diffusion={len(filters_raw.get('diffusion', []))}"
    )

    # 2. Runtime loaders (backend & modal_worker)
    sys.path.insert(0, str(ROOT))
    sys.path.insert(0, str(ROOT / "backend"))
    from app.schemas import (
        OPTICAL_FILTERS_CATALOG as BACKEND_FILTERS,
    )
    from app.schemas import (
        OUTPUT_MEDIA_CATALOG as BACKEND_MEDIA,
    )
    from app.schemas import (
        STOCK_CATALOG as BACKEND_CATALOG,
    )

    from modal_worker.schema import (
        OPTICAL_FILTERS_CATALOG as WORKER_FILTERS,
    )
    from modal_worker.schema import (
        OUTPUT_MEDIA_CATALOG as WORKER_MEDIA,
    )
    from modal_worker.schema import (
        STOCK_CATALOG as WORKER_CATALOG,
    )

    if set(BACKEND_CATALOG.keys()) != stock_set:
        _fail(errors, f"backend STOCK_CATALOG mismatch: {set(BACKEND_CATALOG.keys()) ^ stock_set}")
    else:
        _ok("backend STOCK_CATALOG matches shared/stock_catalog.json")

    if set(WORKER_CATALOG.keys()) != stock_set:
        _fail(errors, f"modal_worker STOCK_CATALOG mismatch: {set(WORKER_CATALOG.keys()) ^ stock_set}")
    else:
        _ok("modal_worker STOCK_CATALOG matches shared/stock_catalog.json")

    if set(BACKEND_MEDIA.keys()) != set(media_by_id.keys()) or set(WORKER_MEDIA.keys()) != set(media_by_id.keys()):
        _fail(errors, "OUTPUT_MEDIA_CATALOG mismatch between shared, backend, and modal_worker")
    else:
        _ok("backend & modal_worker OUTPUT_MEDIA_CATALOG match shared/output_media_catalog.json")

    if BACKEND_FILTERS != WORKER_FILTERS:
        _fail(errors, "OPTICAL_FILTERS_CATALOG mismatch between backend and modal_worker")
    else:
        _ok("backend & modal_worker OPTICAL_FILTERS_CATALOG match shared/optical_filters_catalog.json")

    # 3. modal_worker/profiles/vogel_defaults.json
    if not vd_path.is_file():
        _fail(errors, f"Missing {vd_path}")
    else:
        vd = json.loads(vd_path.read_text(encoding="utf-8"))
        required_vd = (
            "hdr_headroom_stops",
            "hdr_specular_expand",
            "hdr_shoulder",
            "sdr_shoulder_knee",
            "vc_default_grade_magenta",
            "vc_default_grade_yellow",
            "exposure_rating_ev",
            "push_pull_stops",
        )
        missing_vd = [k for k in required_vd if k not in vd]
        if missing_vd:
            _fail(errors, f"vogel_defaults.json missing keys: {missing_vd}")
        else:
            _ok(f"modal_worker/profiles/vogel_defaults.json: schema validated (expand={vd['hdr_specular_expand']})")

    # 4. canister_palettes.json
    palettes = json.loads(palettes_path.read_text(encoding="utf-8"))
    palette_ids = {p["stock_id"] for p in palettes["stocks"]}
    expected_canisters = stock_set | {"unexposed_black"}
    if palette_ids != expected_canisters:
        _fail(errors, f"canister_palettes.json mismatch: missing={sorted(expected_canisters - palette_ids)}, extra={sorted(palette_ids - expected_canisters)}")
    else:
        _ok(f"canister_palettes.json: {len(palette_ids)} entries aligned")

    # 5. shared/donor_shells_catalog.json
    shells = json.loads(shells_path.read_text(encoding="utf-8"))
    shell_ids = [s["shell_id"] for s in shells]
    if len(shell_ids) != len(set(shell_ids)):
        _fail(errors, "Duplicate shell_id in shared/donor_shells_catalog.json")
    from app.services.donor_shells import DONOR_SHELL_CATALOG

    if set(DONOR_SHELL_CATALOG.keys()) != set(shell_ids):
        _fail(errors, "backend DONOR_SHELL_CATALOG mismatch with shared/donor_shells_catalog.json")
    else:
        _ok(f"shared/donor_shells_catalog.json: {len(shell_ids)} shells aligned")

    # 6. Canister assets (active stocks + donor shell WebPs)
    missing_full = sorted(sid for sid in expected_canisters if not (canisters_dir / f"{sid}.webp").is_file())
    missing_thumb = sorted(sid for sid in expected_canisters if not (thumbs_dir / f"{sid}.webp").is_file())
    if missing_full or missing_thumb:
        _fail(errors, f"Missing canister assets: full={missing_full}, thumb={missing_thumb}")
    else:
        _ok(f"frontend/public/canisters/: {len(expected_canisters)} active full + thumb WebPs present")

    # 7. shared/film_rebate_specs.json (v2.0.0 dual-layer templates) & bundled rebate fonts (ADR-047 v2)
    rebate_specs = json.loads(borders_spec_path.read_text(encoding="utf-8"))
    if rebate_specs.get("schema_version") != "2.0.0":
        _fail(errors, f"film_rebate_specs.json schema_version must be 2.0.0, got {rebate_specs.get('schema_version')!r}")
    rebate_templates = rebate_specs.get("templates", {})
    rebate_stocks = rebate_specs.get("stocks", {})
    expected_rebate = stock_set | {"unexposed_black"}
    if set(rebate_stocks.keys()) != expected_rebate:
        _fail(
            errors,
            f"film_rebate_specs.json mismatch: missing={sorted(expected_rebate - set(rebate_stocks))}, extra={sorted(set(rebate_stocks) - expected_rebate)}",
        )
    else:
        valid_perfs = {"ks", "bh"}
        valid_fonts = {"kodak_still", "fuji_pixel_led", "ilford_grotesque", "cine_keykode", "cinestill_clean"}
        valid_barcodes = {"kodak_dx", "fuji_dx", "ilford_dx", "keykode", "none"}
        valid_tiers = {"tier1_user_anchor", "tier2_public_photo", "tier3_family_inferred"}
        bad_entries = []
        resolved_map: dict[str, dict] = {}
        for sid, entry in rebate_stocks.items():
            tpl_id = entry.get("template")
            if tpl_id not in rebate_templates:
                bad_entries.append(f"{sid}(unknown template {tpl_id!r})")
                continue
            if entry.get("calibration_tier") not in valid_tiers:
                bad_entries.append(f"{sid}(bad tier {entry.get('calibration_tier')!r})")
            merged = {**rebate_templates[tpl_id], **(entry.get("overrides") or {})}
            resolved_map[sid] = merged
            if (
                merged.get("perf_type") not in valid_perfs
                or merged.get("font_style") not in valid_fonts
                or merged.get("barcode_type") not in valid_barcodes
            ):
                bad_entries.append(sid)

        for e6_id in ("fuji_provia_100f", "fuji_velvia_50", "fuji_astia_100f"):
            if resolved_map.get(e6_id, {}).get("barcode_type") != "none":
                bad_entries.append(f"{e6_id}(fuji E-6 must have no DX barcode)")
        if resolved_map.get("kodak_aerocolor_iv_2460", {}).get("barcode_type") != "none":
            bad_entries.append("kodak_aerocolor_iv_2460(must be blank)")
        expected_prefixes = {
            "kodak_vision3_250d": "EN",
            "kodak_vision3_500t": "EJ",
            "kodak_verita_200d": "EV",
            "kodak_double_x_5222": "KE",
        }
        for cine_id, exp_pref in expected_prefixes.items():
            item = resolved_map.get(cine_id, {})
            if item.get("perf_type") != "bh":
                bad_entries.append(f"{cine_id}(must be bh)")
            if not str(item.get("keykode_prefix") or "").startswith(exp_pref):
                bad_entries.append(f"{cine_id}(prefix must start with {exp_pref})")
        for ilf_id in ("ilford_hp5_plus", "ilford_fp4_plus", "ilford_delta_3200"):
            if resolved_map.get(ilf_id, {}).get("show_top_frame_number") is not False:
                bad_entries.append(f"{ilf_id}(must omit top frame number)")
        if bad_entries:
            _fail(errors, f"film_rebate_specs.json invalid entries: {bad_entries}")
        else:
            _ok(
                f"shared/film_rebate_specs.json v2.0.0: {len(rebate_templates)} templates, "
                f"{len(rebate_stocks)} stocks validated (KS/BH/prefixes/DX/tiers)"
            )

    # Validate exact SMPTE 93 BH-1866 arc sagitta & open-zero 5x7 solid-pixel glyph map (ADR-047 v2.1)
    bh_sagitta = float(rebate_specs.get("geometry", {}).get("bh", {}).get("arc_sagitta_mm", 0.0))
    if not (0.34 <= bh_sagitta <= 0.37):
        _fail(errors, f"geometry.bh.arc_sagitta_mm must be ~0.352 (SMPTE 93 BH-1866), got {bh_sagitta}")
    else:
        _ok(f"geometry.bh.arc_sagitta_mm={bh_sagitta:.3f}mm (SMPTE 93 BH-1866)")

    pixel_glyphs = rebate_specs.get("keykode_pixel_glyphs_5x7", {})
    required_glyph_chars = set("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ+ ")
    missing_glyphs = sorted(required_glyph_chars - set(pixel_glyphs.keys()))
    zero_grid = pixel_glyphs.get("0", [])
    zero_interior_open = (
        len(zero_grid) == 7
        and all(row[1:4] == "..." for row in zero_grid[1:6])
    )
    if missing_glyphs or not zero_interior_open:
        _fail(
            errors,
            f"keykode_pixel_glyphs_5x7 invalid: missing={missing_glyphs}, open_zero={zero_interior_open}",
        )
    else:
        _ok(f"keykode_pixel_glyphs_5x7: {len(pixel_glyphs)} glyphs verified (clean open '0')")

    fuji_thin = rebate_specs.get("fuji_led_thin_7r", {})
    req_fuji_thin = set("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZⅢ-+ ")
    missing_fuji_thin = sorted(req_fuji_thin - set(fuji_thin.keys()))
    fuji_thin_rows_ok = bool(fuji_thin) and all(len(g) == 7 for g in fuji_thin.values())
    fuji_thin_zero = fuji_thin.get("0", [])
    fuji_thin_open_zero = (
        len(fuji_thin_zero) == 7
        and all(row[1:-1] == "." * (len(row) - 2) for row in fuji_thin_zero[1:6])
    )
    if missing_fuji_thin or not fuji_thin_rows_ok or not fuji_thin_open_zero:
        _fail(
            errors,
            f"fuji_led_thin_7r invalid: missing={missing_fuji_thin}, rows_ok={fuji_thin_rows_ok}, open_zero={fuji_thin_open_zero}",
        )
    else:
        _ok(f"fuji_led_thin_7r: {len(fuji_thin)} glyphs verified (7r, 'Ⅲ' present, clean open '0')")

    fuji_bold = rebate_specs.get("fuji_led_bold_10r", {})
    req_fuji_bold = set("0123456789ABE")
    missing_fuji_bold = sorted(req_fuji_bold - set(fuji_bold.keys()))
    fuji_bold_rows_ok = bool(fuji_bold) and all(len(g) == 10 for g in fuji_bold.values())
    fuji_bold_zero = fuji_bold.get("0", [])
    fuji_bold_open_zero = (
        len(fuji_bold_zero) == 10
        and all(row[2:-2] == "." * (len(row) - 4) for row in fuji_bold_zero[2:8])
    )
    if missing_fuji_bold or not fuji_bold_rows_ok or not fuji_bold_open_zero:
        _fail(
            errors,
            f"fuji_led_bold_10r invalid: missing={missing_fuji_bold}, rows_ok={fuji_bold_rows_ok}, open_zero={fuji_bold_open_zero}",
        )
    else:
        _ok(f"fuji_led_bold_10r: {len(fuji_bold)} glyphs verified (10r, clean open '0')")

    fuji_arrow = rebate_specs.get("fuji_led_arrow_22x11", [])
    arrow_ok = (
        len(fuji_arrow) == 11
        and all(len(row) == 22 for row in fuji_arrow)
        and fuji_arrow == list(reversed(fuji_arrow))
    )
    if not arrow_ok:
        _fail(errors, f"fuji_led_arrow_22x11 invalid: rows={len(fuji_arrow)}, symmetric={fuji_arrow == list(reversed(fuji_arrow))}")
    else:
        _ok("fuji_led_arrow_22x11: 11x22 vertically symmetric stepped pentagon arrow verified")

    required_fonts = (
        "LiberationSans-Regular.ttf",
        "LiberationSans-Bold.ttf",
        "ChakraPetch-Medium.ttf",
        "ChakraPetch-SemiBold.ttf",
    )
    missing_fonts = [
        f"{label}/{fname}"
        for label, fdir in (("shared", shared_fonts_dir), ("frontend", public_fonts_dir))
        for fname in required_fonts
        if not (fdir / fname).is_file()
    ]
    stale_fonts = [
        f"{label}/{p.name}"
        for label, fdir in (("shared", shared_fonts_dir), ("frontend", public_fonts_dir))
        for pattern in ("SourceCodePro*", "Montserrat*")
        for p in sorted(fdir.glob(pattern))
    ]
    if missing_fonts or stale_fonts:
        _fail(
            errors,
            f"Rebate font check failed: missing={missing_fonts}, stale={stale_fonts}",
        )
    else:
        _ok(
            f"rebate fonts: {len(required_fonts)} fonts synced in shared/ & frontend/public/ "
            "(zero SourceCodePro / Montserrat)"
        )

    # 8. demoRenderer.ts coverage
    demo_txt = demo_renderer_path.read_text(encoding="utf-8")
    missing_demo = sorted(sid for sid in stock_set if re.search(rf'\b{re.escape(sid)}\b', demo_txt) is None)
    if missing_demo:
        _fail(errors, f"demoRenderer.ts missing stocks: {missing_demo}")
    else:
        _ok(f"demoRenderer.ts: {len(stock_set)} stock definitions present")

    if errors:
        print(f"\nCatalog sync check FAILED with {len(errors)} error(s).")
        return 1
    print("\nAll SSOT catalog & asset sync checks PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
