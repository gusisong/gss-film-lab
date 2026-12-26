# Local-First WASM Engine Pack (`frontend/public/engine/`)

Generated artifacts in this directory are **gitignored** to keep repository size minimal.
Populate them from the pinned `NEGS_COMMIT` (`91bf26d8` in `modal_worker/__init__.py`) via:

```bash
bash scripts/build_wasm_engine_pack.sh
```

Or reuse pre-built artifacts from a local probe directory:

```bash
WASM_PKG_DIR=/path/to/pkg NEGS_SOURCE_DIR=/path/to/negs bash scripts/build_wasm_engine_pack.sh
```

Generated layout:
- `pkg/` — `spektrafilm_wasm.js`, `spektrafilm_wasm_bg.wasm`, `snippets/`
- `data/profiles/` — exact 39 film + 4 paper profiles referenced by `shared/stock_catalog.json` and `modal_worker/profiles/house_calibration.json`
- `data/luts/spectral_upsampling/hanatos2025_irradiance_xy_tc.{npy,toml}`
- `data/filters/neutral_print_filters.json`
- `house_calibration.json` — copied verbatim from `modal_worker/profiles/house_calibration.json`
- `engine-manifest.json` — version, byte totals, and precache URL list consumed by `OfflineLabHydrator`
