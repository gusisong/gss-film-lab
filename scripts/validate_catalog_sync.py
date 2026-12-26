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
    shells_path = ROOT / "shared" / "donor_shells_catalog.json"
    hc_path = ROOT / "modal_worker" / "profiles" / "house_calibration.json"
    palettes_path = ROOT / "scripts" / "specs" / "canister_palettes.json"
    canisters_dir = ROOT / "frontend" / "public" / "canisters"
    thumbs_dir = canisters_dir / "thumbs"
    borders_dir = ROOT / "frontend" / "public" / "borders" / "35mm"
    rebate_path = ROOT / "frontend" / "src" / "config" / "rebateStyles.ts"
    demo_renderer_path = ROOT / "frontend" / "src" / "api" / "demoRenderer.ts"

    # 1. shared/stock_catalog.json
    stocks = json.loads(stock_path.read_text(encoding="utf-8"))
    stock_ids = [s["id"] for s in stocks]
    if len(stock_ids) != len(set(stock_ids)):
        _fail(errors, "Duplicate IDs in shared/stock_catalog.json")
    stock_set = set(stock_ids)
    neg_set = {s["id"] for s in stocks if s["category"] == "negative"}
    _ok(f"shared/stock_catalog.json: {len(stock_ids)} stocks ({len(stock_set - neg_set)} positive, {len(neg_set)} negative)")

    # 2. Runtime loaders (backend & modal_worker)
    sys.path.insert(0, str(ROOT))
    sys.path.insert(0, str(ROOT / "backend"))
    from app.schemas import STOCK_CATALOG as BACKEND_CATALOG

    from modal_worker.schema import STOCK_CATALOG as WORKER_CATALOG

    if set(BACKEND_CATALOG.keys()) != stock_set:
        _fail(errors, f"backend STOCK_CATALOG mismatch: {set(BACKEND_CATALOG.keys()) ^ stock_set}")
    else:
        _ok("backend STOCK_CATALOG matches shared/stock_catalog.json")

    if set(WORKER_CATALOG.keys()) != stock_set:
        _fail(errors, f"modal_worker STOCK_CATALOG mismatch: {set(WORKER_CATALOG.keys()) ^ stock_set}")
    else:
        _ok("modal_worker STOCK_CATALOG matches shared/stock_catalog.json")

    # 3. house_calibration.json
    hc = json.loads(hc_path.read_text(encoding="utf-8"))
    for key in ("stock_rms_granularity", "stock_exposure_offsets_ev"):
        hc_keys = set(hc.get(key, {}).keys())
        if hc_keys != stock_set:
            _fail(errors, f"house_calibration.{key} mismatch: missing={sorted(stock_set - hc_keys)}, extra={sorted(hc_keys - stock_set)}")
        else:
            _ok(f"house_calibration.{key}: {len(hc_keys)} keys aligned")

    paper_keys = set(hc.get("stock_default_papers", {}).keys())
    if paper_keys != neg_set:
        _fail(errors, f"house_calibration.stock_default_papers mismatch: missing={sorted(neg_set - paper_keys)}, extra={sorted(paper_keys - neg_set)}")
    else:
        _ok(f"house_calibration.stock_default_papers: {len(paper_keys)} negative stocks aligned")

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

    # 6. Canister assets
    missing_full = sorted(sid for sid in expected_canisters if not (canisters_dir / f"{sid}.webp").is_file())
    missing_thumb = sorted(sid for sid in expected_canisters if not (thumbs_dir / f"{sid}.webp").is_file())
    if missing_full or missing_thumb:
        _fail(errors, f"Missing canister assets: full={missing_full}, thumb={missing_thumb}")
    else:
        _ok(f"frontend/public/canisters/: {len(expected_canisters)} full + thumb WebPs present")

    # 7. 35mm border assets
    missing_borders = sorted(sid for sid in stock_set if not (borders_dir / f"{sid}.webp").is_file())
    if missing_borders:
        _fail(errors, f"Missing 35mm border WebPs: {missing_borders}")
    else:
        _ok(f"frontend/public/borders/35mm/: {len(stock_set)} stock borders present")

    # 8. rebateStyles.ts & demoRenderer.ts coverage
    rebate_txt = rebate_path.read_text(encoding="utf-8")
    missing_rebate = sorted(sid for sid in stock_set if re.search(rf'\b{re.escape(sid)}\b', rebate_txt) is None)
    if missing_rebate:
        _fail(errors, f"rebateStyles.ts missing stocks: {missing_rebate}")
    else:
        _ok(f"rebateStyles.ts: {len(stock_set)} stock definitions present")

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
