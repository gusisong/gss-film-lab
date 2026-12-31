# Local-First Vogel WebGPU Engine Pack (`frontend/public/engine/`)

Generated binary artifacts in this directory are **gitignored** to keep repository size minimal.
Populate them from the pinned `FOTUFILM_COMMIT` (`ad0eec95` in `modal_worker/__init__.py`) via:

```bash
VOGEL_DIST_DIR=scratch/m0_poc/m0_3_probe/dist bash scripts/build_vogel_wasm_pack.sh
```

If `VOGEL_DIST_DIR` is omitted and `scratch/m0_poc/m0_3_probe/dist/vogel/vogel.wasm` is absent, the script builds Vogel WebGPU/WASM via `scratch/m0_poc/m0_3_probe/build_vogel_wasm.sh` (Docker + Emscripten).

Generated layout:
- `vogel/vogel.wasm` & `vogel/vogel.mjs` — Emscripten Asyncify WebGPU runtime
- `vogel/full_catalog.ffpack` — native Fotufilm spectral stock & print-paper catalog (29 stocks)
- `vogel/rec2020-reflectance-prior.coeff` — Rec.2020 spectral upsampling prior
- `vogel/wgsl-bundle.json` — 102 Core-Baseline WGSL shaders
- `vogel/vogel-webgpu-presenter.js` — HDR OLED EDR (`rgba16float + display-p3-linear + extended`) canvas presenter
- `vogel_defaults.json` — copied verbatim from `modal_worker/profiles/vogel_defaults.json`
- `engine-manifest.json` — version, commit, WGSL count, byte totals, and file list consumed by `localDarkroomEngine`
