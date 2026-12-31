# GSS Personal Film Lab (`Film Lab`)

**[English](./README.md) · [简体中文](./README.zh-CN.md)**

> A personal cloud-assisted film developing and optical inspection darkroom built for **Leica M10** (and future M-mount / multi-camera bodies) — engineered for 3–5 years of daily use with **real spectral film physics**, **tactile 1960s West German optical ergonomics**, and **zero-GPU-idle cloud cost discipline**.

---

## Why Film Lab Exists — Design Philosophy

Most film emulation tools fail in one of two ways: either they apply flat LUTs, or they bury photographers under 80 sliders that invite endless pixel-peeping instead of shooting.

`Film Lab` is built around four deliberate physical constraints:

1. **Four Focused Frontend Darkroom Decisions + Roll-Level `AUTO METER`**
   No AI hallucination, no arbitrary RGB curves, no post-processing outside the physics engine. The darkroom UI exposes strictly **4 physical decisions** plus **1 roll-level auto-metering switch**:
   - **Film Stock & Output Medium** (29 native `fotufilm-engine` emulsions + unexposed black canister, SSOT: `shared/stock_catalog.json`; 10 process-constrained output media in `shared/output_media_catalog.json`)
   - **Exposure Rating** (`Box`, `+2/3`, `+1` EI — pure shadow-lift / highlight-shoulder rolloff with zero artificial print lift)
   - **Process Mode** (`Normal`, `Push +1`, `Push +2`)
   - **Enlarger / Print EV** (`-2.0` to `+2.0 EV` in `0.1 EV` clicks via real-time Vogel WebGPU EDR `KnurledEvWheel`)
   - **Roll-Level `AUTO METER`** (`AE = ON` unified baseline on new rolls)
   *(E-6/K-14 slides physically lock out EI/Push. Lens-mounted `BPM` diffusion, `80A/80B/85/85B` WB filters, and B&W contrast filters live in a collapsible secondary bar inside the 4× Loupe without disturbing blind-operation bottom slots.)*

2. **"One Room, One Job" Pure Darkroom Pipeline (`ADR-041` / `ADR-042`)**
   Device uploads, ZIP downloads, PrintFile Contact Sheet exports, and the separate 24MP Drying Room have all been retired, converging to:
   **`SFTP/SMB → ~/RawFiles/_Inbox → RAW LIBRARY → Film Lab → Immich v3.3.6`**.
   Continuous Z-axis transitions connect the Dry Cabinet (status LED & dehumidifier plinth live here only) and the Collector's Shadowbox, while the 4× Optical Loupe dives straight into an embedded Z-4 **1:1 24MP inspection layer** with zero-text physical/optical cues. Destructive or billable actions never fire on accidental swipes.

3. **Tactile 1960s West German Optical Catalog Aesthetic**
   Warm darkroom charcoal (`#12110F`, `#1A1816`, `#1C1A17`), champagne brass accents (`#C2A679`), black-chrome mechanical keys, subtle 2.8% film grain, `D-DIN` / `LeicaSans` typography, 120Hz WAAPI velocity-inherited springs, and optional Web Audio mechanical micro-detents.

4. **Local Control Plane, Ephemeral Cloud GPU**
   Your home server (`mac-server`) stores all DNGs, SQLite WAL state, EXIF metadata, and `.recipe.json` provenance locally with **zero local RAW rendering**. Modal Serverless spins up NVIDIA T4 GPU containers on demand (`scaledown_window=20s`, `requires_proxy_auth=True`) and bills to zero when idle.

---

## Interface Showcase (iPhone 17 · `402×874`)

> Captured directly from `VITE_DEMO_MODE=true` at exact iPhone 17 logical viewport aspect ratio (`402×874 pt` @ `2×` = `804×1748 px`).

<table>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/screenshots/01_door_lock.png" alt="Physical Dry Cabinet Door Lock" width="100%" /><br />
      <sub><b>01 · Physical Cabinet Door Lock</b><br />4-digit auto-unlock PIN keypad</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/02_dry_cabinet.png" alt="2.5D Dry Cabinet Shelf" width="100%" /><br />
      <sub><b>02 · 2.5D Dry Cabinet Shelf</b><br />40 ~13.5° canisters &amp; 6-state inlays</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/03_shadowbox_archive.png" alt="Collector Shadowbox Archive" width="100%" /><br />
      <sub><b>03 · Collector's Shadowbox</b><br />Zero-scroll shells &amp; archive plaque</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/screenshots/04_stock_drawer.png" alt="3D Canister Tray &amp; AUTO METER" width="100%" /><br />
      <sub><b>04 · 3D Canister Tray</b><br />39 stocks, AUTO METER &amp; drum dials</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/05_contact_sheet.png" alt="PrintFile 35-6B Contact Sleeve" width="100%" /><br />
      <sub><b>05 · PrintFile 35-6B Sleeve</b><br />Zero-text reticles, wax dots &amp; CUT gap</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/06_printers_note_cards.png" alt="Printer's Note AI Cards" width="100%" /><br />
      <sub><b>06 · AI Printer's Note Deck</b><br />Multi-model Gemini advisor cards</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/screenshots/07_printers_note_log.png" alt="Darkroom Print Log Cotton Paper" width="100%" /><br />
      <sub><b>07 · 240gsm Cotton Print Log</b><br />Tri-fold KingHwaOldSong log</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/08_optical_loupe.png" alt="Unified 4× ISO 1007 Loupe" width="100%" /><br />
      <sub><b>08 · 4× ISO 1007 Optical Loupe</b><br />12-o'clock jewel, EV wheel &amp; BRK</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/09_loupe_24mp_inspect.png" alt="Embedded Z-4 1:1 24MP Inspect" width="100%" /><br />
      <sub><b>09 · Z-4 1:1 24MP Inspect</b><br />FULL/PAPER/35MM &amp; immich:// link</sub>
    </td>
  </tr>
</table>

---

## Core Highlights

### Spectral Film Physics (`fotufilm-engine` / Vogel) — **29 + 1 Native Stocks & Gain Map HDR** (`WORKER 1.0.0`)
Powered by **`dhaliwalx/fotufilm-engine@ad0eec95`** (Modal Path C `llvmpipe` Vulkan + client WebGPU Tier-1 OLED EDR — 100% shared physics kernel, SSOT: [`shared/stock_catalog.json`](./shared/stock_catalog.json)):
- **E-6 · SLIDE (5, incl. `K-14`)**: Fujifilm Provia 100F, Velvia 50, Astia 100F, Kodak Ektachrome E100, and Kodak Kodachrome 64 (`K-14`) *(default `direct_view` with ISO 21496-1 + Ultra HDR XMP Gain Map HDR, default `+0.8 EV` backend-configurable)*
- **C-41 · NEG (12)**: Kodak Portra 400 *(default)*, Ektar 100, Kodacolor 100, Gold 200, Ultramax 400, Aerocolor IV 2460; Fujifilm Pro 160NS, Pro 400H, Reala Ace 100, Superia X-Tra 400, C200; Harman Phoenix 200
- **CINE · MOTION (5)**: Kodak Vision3 250D / 500T, Kodak Verita 200D *(ECN-2)*; CineStill 400D / 800T *(C-41)*
- **B&W · SILVER (7)**: Ilford FP4 Plus / HP5 Plus / Delta 3200, Kodak T-MAX 100 / Tri-X 400 / Double-X 5222, Fujifilm Acros 100 II
- **10 Output Media (`shared/output_media_catalog.json`) & 3 Optical Filter Families (`shared/optical_filters_catalog.json`)**: Roll-level paper/scan selection constrained by emulsion process, plus frame-level `color_temp`, `bw_contrast`, and `diffusion` filters.

### Cellular-Grade Local-First Experience (`ADR-061`)
- **`FLP4` Compact 1200px Linear Proxies**: 10-bit Log + RCT + JPEG-LS MED 2D prediction + gzip3 (`5.05 MiB → 1.78 MiB`, `-64.7%`, `maxEV = 0.0066`); production library migrated (`166 / 166` frames, `331.92 MiB` total).
- **Single-RTT Bootstrap & SWR 0ms Navigation**: `GET /api/v1/bootstrap` collapses 5 startup calls into 1; `swrCache.ts` (`localStorage`) paints the Dry Cabinet and recent 16 rolls instantly while revalidating silently.
- **Three-Tier Persistent `CacheStorage` & Priority Preemption**: `filmlab-engine-<commit>` (7MB Vogel WASM/LUT pack), `filmlab-media-v1` (canisters & thumbnails), and `filmlab-flp-v2` (260 MiB LRU). Browsing never auto-pulls whole-roll `.flp`; `FilmStockDrawer` fetches only 1 `interactive` representative frame with `AbortController` preemption, and whole-roll preparation runs manually on `DEV / RE-ROLL` (3-way concurrency).

### AI Darkroom Friend Letter (`PRINTER'S NOTE` · `ADR-060`)
- **Post-Develop Only**: Pre-develop 3-card recommendations and `TEST STRIP` UI have been retired. Manually triggered after developing using the `3×3` contact sheets via a `240s` async backoff queue with Web Push notification.
- **240gsm Cotton Print Log**: Self-hosted `KingHwaOldSong` letter with clickable frame anchors jumping directly to the 4× Loupe, one-tap roll title adoption, and concise `10–15` char frame captions synced to `frames.ai_caption` and Immich descriptions.

### Pure Darkroom UX, Z-Axis Stage, Blind-Box Peel & Z-4 1:1 Inspect (`ADR-039`–`ADR-044`)
- **Physical Cabinet Lock & Continuous Z-Axis Stage**: 4-digit auto-unlock PIN opens the 3D door. Pinch, centered topbar track, plinth swipe-up, or shadowbox swipe-down smoothly transitions between the Dry Cabinet (exclusive home of the status LED & dehumidifier plinth) and the zero-scroll Collector's Shadowbox.
- **3D Canister Tray & 59 Proportional Masters (`ADR-040` / `ADR-043` / `ADR-048`)**: All 40 active canisters + 19 bonus blind-box shells migrated to `~13.5°` white-studio matte-cut masters (`?v=2`, `51.4%` optical axis). Respooled cinema/aerial rolls (`Vision3` 4 + `Double-X 5222` + `Aerocolor IV 2460`) feature curved Peel-to-Reveal donor shells (`49 / 50` active).
- **Zero-Text Optical Cues & Unified Loupe → Z-4 1:1 24MP Inspect**: Text badges (`24M` / `±`) replaced by 6-state shelf metal inlays, PrintFile 4-corner reticles + `3.5px` amber wax dots + geometric edition marks, and a 12-o'clock Loupe optical jewel. Double-tap or pinch open inside the 4× Loupe to dive straight into the 3-slot 24MP carousel (`L0→L1→L2` persistent underlay, `settledZoom` resampling, `FULL | PAPER | 35MM` coexisting switches, `HoldToEnlargeButton`, synchronous `immich://` deep link).

### Immich `v3.3.6` Gallery Sync & Zero-Space Hardlinks (`ADR-042` / `ADR-045`)
- **15-Scope Minimal API Sync (`ImmichSyncService`)**: Non-blocking async queue (zero delete permissions, no public shared links) delivering `1.5s` debounced scan, ghost-free family shared album updates, automatic multi-edition **Stacks** (`Master` as primary), four-level **`FilmLab/*`** hierarchical tags (with automatic stale `FilmLab/Process/*` cleanup on backfill), non-destructive `Film Lab ·` notes, and writable `film_lab_prints` mount for `.jpg.xmp` sidecar persistence (while `RawFiles` stays strictly `:ro`).

### Unified `RAW LIBRARY` (`ADR-030`) & iOS Web Push (`ADR-033`)
- **Single Authoritative Master Library (`~/RawFiles`)**: SFTP/SMB travel transfers land in `_Inbox/` (excluded from Immich), automatically swept every 60s into `Image/YYYY/YYYY-MM-DD/` with global `SHA-256` 1:1 dedup and fast-seek DNG/ARW/RAF (`APP1 Exif`) parsing.
- **Zero-Config Web Push & Full Async Jobs**: Auto-generated VAPID ES256 keys in SQLite, Push-Only `/sw.js` (zero `fetch` interception), `RenderBatch` single-push aggregation per roll, 6 persisted toggles, and `BackgroundJobManager` (`ai_recommend`, `test_strip`, `ev_bracket`, `vault_import`).

---

## System Architecture

```text
┌───────────────────────────┐      HTTPS (Tailscale Serve)      ┌──────────────────────────────────────┐
│  iPhone / iPad PWA        │ ◄───────────────────────────────► │  mac-server (Docker Compose)         │
│  Dry Cabinet · Shadowbox  │      REST JSON · immich:// links  │  FastAPI (--workers 1) + SQLite WAL  │
│  PrintFile · 4× Loupe/1:1 │                                   │  RawFiles/_Inbox · ExifTool · Links  │
└─────────────┬─────────────┘                                   └───────┬──────────────────────┬───────┘
              │ immich://asset?id=...                                   │ Two-Stage Volume v2  │ Hardlinks +
              ▼                                                         ▼                      │ 15-Scope API
┌───────────────────────────┐                          ┌───────────────────────────────┐       ▼
│  Immich iOS App (Family)  │ ◄─────────────────────── │  Modal Serverless (T4 GPU)    │  ┌────────────────────┐
│  Shared Album · Stacks    │   Instant scan + XMP     │  LibRaw 16-bit + negs         │  │ Immich v3.3.6      │
│  FilmLab/* Hierarchical   │                          │  39 Profiles + sRGB ICC       │  │ External Library   │
└───────────────────────────┘                          └───────────────────────────────┘  └────────────────────┘
```

* **`shared/`**: Single-source-of-truth JSON catalogs (`stock_catalog.json` 29, `output_media_catalog.json` 10, `optical_filters_catalog.json`, `donor_shells_catalog.json` 50, `film_rebate_specs.json` v2.2) and 4 bundled open-zero SIL OFL rebate fonts (`fonts/rebate/`).
* **`frontend/`**: React 19 + TypeScript + Vite 6 SPA, Vogel WebGPU Tier-1 EDR runtime (note: `frontend/public/engine/vogel/` is gitignored and holds the Metal 64B-aligned `copyBufToTexAligned` shim), SWR + 3-tier `CacheStorage`, `tokens.css`, `EtchedIcons`, zero-`<mask>` KS/BH SSOT SVG strip (`components/film/`), `VITE_DEMO_MODE=true`, and Playwright E2E tests.
* **`backend/`**: FastAPI + SQLAlchemy 2.0 + Alembic (`0012`) + SQLite WAL + `ExifTool` (Gain Map safe segment copy) + `FLP4` linear proxy pipeline + `/api/v1/bootstrap` + media path LRU + `ImmichSyncService` (`v4.0+`) + pure-Pillow SSOT 35mm border compositor (`border_35mm.py`).
* **`modal_worker/`**: Stateless Modal Path C app (`WORKER 1.0.0`, `cpu=8.0` Mesa `llvmpipe` Vulkan + `fotufilm-engine@ad0eec95` + `libultrahdr v2.0.2`) with `requires_proxy_auth=True`.
* **`scripts/`**: `validate_catalog_sync.py`, `normalize_canisters.py` (`ADR-040`), `render_rebate_qc.py` (`ADR-047`), `generate_pwa_icons.py`, and `backup_db.sh` (`VACUUM INTO`).

---

## Deployment & Verification

```bash
# SSOT catalog & asset validation
.venv/bin/python scripts/validate_catalog_sync.py

# Worker & backend checks (zero cloud spend)
PYTHONPATH=. .venv/bin/pytest modal_worker/tests/ -q
(cd backend && ../.venv/bin/ruff check app tests && ../.venv/bin/pytest tests/ -q)

# Frontend typecheck, build & iPhone 390×844 Playwright E2E
(cd frontend && npm run typecheck && npm run build && npm run test:e2e)

# Deploy Modal worker & mac-server container
.venv/bin/modal deploy modal_worker/app.py
docker compose build
```

---

## Governance & Documentation

* [`agent.md`](./agent.md) — Engineering handbook, directory table & 10 redlines
* [`docs/PRD.md`](./docs/PRD.md) — Current living product spec, 29+1 stock table, output media & REST v1 contract
* [`docs/FRONTEND_UX_ARCHITECTURE.md`](./docs/FRONTEND_UX_ARCHITECTURE.md) — Google AI Studio frontend UI/UX refactor blueprint & contract boundaries
* [`docs/DECISIONS.md`](./docs/DECISIONS.md) — Immutable Architecture Decision Records (`ADR-001`–`ADR-061` with status index)
* [`docs/PWA_UX_AND_QA_GUIDE.md`](./docs/PWA_UX_AND_QA_GUIDE.md) — Optical UI design system, gesture matrix & QA gates
* [`docs/REAL_DEVICE_TEST_MANUAL.md`](./docs/REAL_DEVICE_TEST_MANUAL.md) — Photographer-perspective iPhone / iPad verification manual
* [`docs/FILM_STOCK_BASELINE_AUDIT.md`](./docs/FILM_STOCK_BASELINE_AUDIT.md) — Calibration baseline archive & historical Stage 2F–2S notes
* [`docs/DONOR_SHELL_CATALOG_SPEC.md`](./docs/DONOR_SHELL_CATALOG_SPEC.md) — 50 donor-shell catalog & ADR-040 normalization spec
* [`docs/ROADMAP.md`](./docs/ROADMAP.md) — Stage 3A/3B/3C & frozen long-term features (incl. 3D Slide Mount)

## Roadmap Status

| Stage | Scope | Status |
| :--- | :--- | :--- |
| **Stage -1 – 1** | Governance, `negs` calibration, FastAPI control plane, Modal Volume v2 & budget circuit breakers | **Completed** |
| **Stage 2D–2G** | Core darkroom lifecycle, 60s West German aesthetic, cabinet door lock, unified ISO 1007 loupe, AI `PRINTER'S NOTE` & M10 Matrix A–H calibration | **Completed** |
| **Stage 2H–2R** | `film35-cli`, `Test Strip`, `RAW LIBRARY` (`ADR-030`), iOS Web Push & async jobs (`ADR-033`), MTF/grain/E-6 (`ADR-034`/`035`), `AUTO METER` & 7-stop `BRK` (`ADR-036`/`037`), Tungsten WB & `red_rich` `800T` (`ADR-038`) | **Completed** |
| **ADR-039 – 044** | Peel-to-Reveal blind-box shells (`28/40`), 38 `~13.5°` white-studio canisters, 3D tray + `Velvia 100` / `CineStill 50D` (`v0.16.0`), pure darkroom Z-4 1:1 inspect, Immich `v3.3.6` 15-scope sync & 120Hz WAAPI springs | **Completed (Live)** |
| **ADR-045** | Top-level design alignment: `shared/` SSOT catalogs, 5-layer orthogonal docs, service dedup, P0 bug fixes (E-6 Immich tags, fallback index, AE test-strip) & retired upload/asset cleanup | **Completed** |
| **ADR-046** | Stage 3A: 5 unified darkroom UI primitives & decomposition of 5 monolithic frontend files | **Completed** |
| **ADR-047** | Dual-layer SSOT 35mm perforation & real-photo calibrated rebate engine v2.1 (12 family templates, 4 lightbox anchors, comb ISO 1007 DX, exact SMPTE 93 BH-1866 `0.352mm` + D50 light scatter, open-zero `ChakraPetch` + `5×7` Keykode, dynamic per-roll serial/shooting year) | **Completed** |
| **ADR-048** | Stage 3C expansion: 29 → **39 + 1 stocks** (incl. `K-14` Kodachrome 64) & **`49 / 50`** donor shells (`v0.17.0` / `WORKER 0.13.0`) | **Completed** |
| **ADR-049 – 056** | Local-First darkroom PWA evolution, unified anodized aluminum decks, `matrix` AE, `FLP2`, and `negs` final tag (`v0.20.0-negs-final`) | **Completed (Archived Tag)** |
| **ADR-057 – 060** | Full migration to `fotufilm-engine@ad0eec95` (Modal Path C `llvmpipe` Vulkan + WebGPU Tier-1 EDR), 29 native stocks, Alembic `0012`, Gain Map HDR (`+0.8 EV`, backend-configurable), AI Friend Letter, and weak-net 24M guard | **Completed (Live)** |
| **ADR-061** | `FLP4` compact 1200px linear proxy (`-64.7%`), `GET /api/v1/bootstrap`, SWR 0ms nav, 3-tier `CacheStorage`, interactive preemption + `AbortController`, Metal 64B LUT alignment shim, and frozen 3D Slide Mount | **Completed (Live)** |
| **Stage 2C / Next** | Google AI Studio full frontend UI/UX refactor ([`docs/FRONTEND_UX_ARCHITECTURE.md`](./docs/FRONTEND_UX_ARCHITECTURE.md)), Vision 2383 / 800T M1.1 visual tuning & `v1.0.0` Tag | **In Progress / Planned** |
| **Stage 3B–3C** | Multi-camera RAW calibration (`A7R3/A7M2/X100V`), remaining 2020+ stocks & cold archiving ([`docs/ROADMAP.md`](./docs/ROADMAP.md)) | Planned |
