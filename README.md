# GSS Personal Film Lab (`Film Lab`)

**[English](./README.md) · [简体中文](./README.zh-CN.md)**

> A personal cloud-assisted film developing and contact-sheet darkroom built for **Leica M10** (and future M-mount digital bodies) — engineered for 3–5 years of daily use with **real spectral film physics**, **tactile 1960s West German optical instrument ergonomics**, and **zero-GPU-idle cloud cost discipline**.

---

## Why Film Lab Exists — Design Philosophy

Most film emulation tools fail in one of two ways: either they apply flat Instagram-style LUTs, or they bury photographers under 80 sliders that invite endless pixel-peeping instead of shooting.

`Film Lab` is built around four deliberate physical constraints:

1. **Five Real Darkroom Decisions, Zero Sliders Sprawl**
   No AI hallucination, no arbitrary RGB curves, no post-processing outside the physics engine. Every roll and frame is governed strictly by 5 physical photographic controls:
   - **Film Stock** (27 real emulsions + unexposed black canister)
   - **Exposure Rating** (`Box`, `+2/3`, `+1` EI)
   - **Process Mode** (`Normal`, `Push +1`, `Push +2`)
   - **Lens Filter** (`Black Pro-Mist 1/8` / `1/4`, `80A` / `80B` / `85` / `85B` relative Mired conversion)
   - **Enlarger / Print EV** (`-2.0` to `+2.0 EV` in `0.1 EV` clicks)
   *(E-6 slide stocks physically lock out EI/Push; B&W silver stocks lock out color-temp conversion filters.)*

2. **"One Room, One Job" Pure Darkroom Pipeline (`ADR-041`)**
   Film Lab focuses strictly on darkroom selection, spectral rendering, and inspection—device uploads, ZIP downloads, PrintFile Contact Sheet exports, and the separate 24MP Drying Room have all been retired in favor of SFTP → `RAW LIBRARY` → Film Lab → Immich. Continuous Z-axis transitions connect the Dry Cabinet (status LED & dehumidifier plinth live here only) and the Collector's Shadowbox, while the 4× Optical Loupe dives straight into an embedded 1:1 24MP inspection layer with zero-text physical/optical cues. Destructive or billable actions never fire on accidental swipes.

3. **Tactile 1960s West German Optical Catalog Aesthetic**
   Warm darkroom charcoal (`#12110F`, `#1A1816`, `#1C1A17`), champagne brass accents (`#C2A679`), black-chrome mechanical keys, subtle 2.8% film grain, `D-DIN` / `LeicaSans` typography, and optional Web Audio mechanical micro-detents—with a zero-clutter darkroom UI designed for late-night iPhone portrait one-handed operation and iPad landscape light-table review.

4. **Local Control Plane, Ephemeral Cloud GPU**
   Your NAS / home server (`mac-server`) stores all DNGs, SQLite WAL state, EXIF metadata, and `recipe.json` provenance locally with **zero local image compute**. Modal Serverless spins up NVIDIA T4 GPU containers on demand (`scaledown_window=20s`), bills to zero when idle, and never touches your original negatives permanently unless you choose.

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
      <sub><b>02 · 2.5D Dry Cabinet Shelf</b><br />28 retro canisters &amp; EXIF timeline</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/03_shadowbox_archive.png" alt="Collector Shadowbox Archive" width="100%" /><br />
      <sub><b>03 · Collector's Shadowbox</b><br />Zero-scroll grid &amp; emulsion strip</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/screenshots/04_stock_drawer.png" alt="Film Stock Drawer & Knurled Dials" width="100%" /><br />
      <sub><b>04 · Emulsion Wall &amp; Drum Dials</b><br />27 film tabs &amp; knurled EI / PUSH dials</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/05_contact_sheet.png" alt="PrintFile 35-6B Contact Sleeve" width="100%" /><br />
      <sub><b>05 · PrintFile 35-6B Sleeve</b><br />3-tier contrast, CUT gap &amp; 24M punch</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/06_printers_note_cards.png" alt="Printer's Note AI Cards" width="100%" /><br />
      <sub><b>06 · AI Printer's Note Deck</b><br />Blind multi-model 3-card advisor</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/screenshots/07_printers_note_log.png" alt="Darkroom Print Log Cotton Paper" width="100%" /><br />
      <sub><b>07 · 240gsm Cotton Print Log</b><br />Tri-fold log &amp; per-frame optical notes</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/08_optical_loupe.png" alt="Unified 120Hz ISO 1007 Loupe" width="100%" /><br />
      <sub><b>08 · 4× ISO 1007 Optical Loupe</b><br />Continuous KS sprockets &amp; EV/BPM/WB</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/09_print_box_lightbox.png" alt="24MP Print Box Lightbox 35MM" width="100%" /><br />
      <sub><b>09 · 24MP Print Box Lightbox</b><br />1:1 5.5× grain zoom &amp; PAPER/FULL/35MM</sub>
    </td>
  </tr>
</table>

---

## Core Highlights

### Spectral Film Physics (`noahhaasis/negs`) — 29 + 1 Stocks (`v0.15.0-stage2r` / `WORKER 0.11.0`)
Powered by [`noahhaasis/negs`](https://github.com/noahhaasis/negs) (`spektrafilm-rs`) 16-bit linear LibRaw decoding and measured film + paper characteristic curves, calibrated across a 78-frame Leica M10 Matrix A–G evaluation:
- **E-6 · SLIDE (3)**: Fujifilm Provia 100F, Fujifilm Velvia 50, Kodak Ektachrome E100 *(direct transmission `SCAN_FILM` D50 light-table curve)*
- **C-41 · NEG (11)**: Kodak Portra 160 / 400 / 800, Ektar 100, Gold 200, Ultramax 400, Aerocolor 2460, Fujifilm Pro 400H, Superia X-Tra 400, Fuji C200, Harman Phoenix 200 *(all C-41 color negatives unified on soft-contrast `kodak_portra_endura` RA-4 paper)*
- **CINE · MOTION (6)**: CineStill 400D / 800T *(paired with `kodak_portra_endura`)*, Kodak Vision3 50D (5203) / 250D (5207) / 200T (5213) / 500T (5219) *(ECN-2 paired with `kodak_2383`)*
- **B&W · SILVER (7)**: Ilford FP4 Plus / HP5 Plus / Delta 3200, Kodak T-MAX 100 / Tri-X 400 / Double-X 5222, Fujifilm Acros 100 II *(paired with `ilford_mgrc_deluxe_grade2`)*
- **Stage 2R Tungsten Cinema Calibration (`ADR-038`)**: Selective `tungsten` (`2850K`) default white balance for `CineStill 800T`, `Vision3 500T`, and `Vision3 200T` (`as_shot` preserved on the other 26 stocks); pure red-rich halation on `800T` (carbon-backed `500T`/`200T` kept halation-free); unified `kodak_portra_endura` + `black_correction=true` with `base_gamma=1.15` on `500T`/`200T`.

### AI Darkroom Printer's Note (`PRINTER'S NOTE` · Stage 2E)
- **Zero-GPU Whole-Roll Visual Inspection**: Extracts embedded DNG previews locally into up to four `1260×840` 3×3 color contact sheets stamped with frame numbers and `MM-DD HH:MM` timestamps—zero Modal GPU spend.
- **Unbiased Multi-Model Failover & Cache**: Uses compact, zero-bias darkroom prompts with fast Gemini failover (`gemini-4-hydrogen` → `gemini-4-helium` → `gemini-3.8-flash` → `gemini-3-flash-preview`, `thinkingLevel=medium`, `includeThoughts=false`, `55s` per-model timeout), cached in SQLite (`Alembic 0004_stage2e_ai_advisor`).
- **Tactile Card Deck & Tri-Fold Cotton Log**: Presents a snap deck (`CHARACTER` | `★ BEST MATCH` | `CONTRAST`), an unfoldable `240gsm` cotton-paper `DARKROOM PRINT LOG` (self-hosted 395-subset `KingHwaOldSong` with tri-fold crease lighting and per-frame EV/filter notes), and a three-state one-tap recipe apply bar (`DEV RECIPE` / `RE-ROLL` / `APPLIED`).

### PrintFile 35-6B Progressive Darkroom Workflow, Z-Axis Spatial Stage & Embedded 24MP Inspect (`ADR-041`)
- **Physical Dry Cabinet Door Lock (`DryCabinetDoorOverlay`)**: 4-digit auto-submit PIN unlock triggers an 880ms 3D swing-open door animation into the 2.5D dry cabinet.
- **Continuous Z-Axis Dry Cabinet ↔ Collector Shadowbox (`.home-spatial-stage`)**: Switch smoothly via pinch, centered topbar depth micro-track, bottom dehumidifier plinth swipe-up, or shadowbox top-bezel swipe-down. System status LED & dehumidifier plinth live exclusively in the Dry Cabinet (stripped from the Shadowbox). Zero-text physical state indicators replace text badges (`24M` / `±`) across all views: 6-state canister shelf metal inlays, 4-corner crop reticles + `3.5px` amber wax dot + geometric edition marks on the PrintFile sleeve, and a 12-o'clock optical jewel on the Loupe barrel.
- **Unified 4× Optical Loupe → Embedded Z-4 1:1 24MP Inspect (`LoupeEnlargerInspectLayer`)**: The separate Drying Room and `PrintLightboxModal` have been retired. Double-tap or pinch open inside the 4× ISO 1007 Loupe to dive straight into 1:1 24MP grain inspection (`L0→L1→L2` decode, 3-slot carousel, `settledZoom` resampling with zero `will-change: transform`, Clean Mode). Toggle `FULL | PAPER | 35MM` live previews, latch independent `PAPER`/`35MM` Immich sync hardlinks on demand (`$0` Modal spend), trigger single-frame `HoldToEnlargeButton` enlargement, and jump straight into the iOS Immich app via synchronous `<a href="immich://asset?id=...">` links (`1.5s + 4.5s` progressive re-poll after enabling editions).

### Immich `v3.3.6` Gallery Sync & Zero-Space Export (`ADR-042`)
- **Coexisting Zero-Space Hardlinks**: 24MP enlargement automatically links only the full-bleed master (`FULL`) into `~/film-lab-data/immich-prints/<roll_slug>/`. Specialty `PAPER` and `35MM` editions generate independent `_paper.jpg` / `_35mm.jpg` hardlinks only when explicitly toggled on inside the Loupe.
- **15-Scope Minimal API Sync (`ImmichSyncService`)**: Non-blocking async queue (zero delete permissions, no public shared links) delivering:
  1. **Debounced Library Scan & Ghost-Free Shared Album**: `1.5s` coalesced `POST /api/libraries/{id}/scan` for near-instant indexing and idempotent addition to the shared family `Film Lab` album; turning editions off or deleting frames/rolls removes assets from the album before re-scanning so family devices never see offline placeholders.
  2. **Multi-Edition Auto-Stacking**: Stacks `[Master, Paper, 35mm]` with `Master` as `primaryAssetId` to keep the owner's timeline clean (while shared album members still view/download enabled editions flat). Automatically dissolves solo stacks.
  3. **Hierarchical Tags, Non-Destructive Notes & `.jpg.xmp` Persistence**: Applies `FilmLab/Stock/*`, `FilmLab/Process/*`, `FilmLab/Roll/*`, and `FilmLab/Edition/*` tags (auto-updated on roll rename) and writes `Film Lab · ...` darkroom recipes without ever overwriting user-authored stories. Writable `film_lab_prints` mount (while `RawFiles` stays strictly `:ro`) ensures Immich `SidecarWrite` persists `.jpg.xmp` sidecars cleanly, with matching cleanup/preservation in `storage.py`.
  4. **Ops Card & Historical Backfill**: `LabStatusPage` displays live reachability, exact 15-scope permission completeness (`GET /api/v1/system/immich-status`), and one-tap historical backfill (`POST /api/v1/system/immich-backfill`). All 153 historical prints are live-synced with zero orphan contact sheets.

### 120Hz Tactile Ergonomics & Borosilicate Developing Tank
- **120Hz GPU-Accelerated 2.5D Diorama Dry Cabinet & Zero-Scroll Archive**: `Pull-to-Load` with `tanh` progressive damping, 4-plane 2.5D parallax (`0.65×` grain backplate, 20°-matched `48px` receding brushed-aluminum shelf decks with `perspective(460px)` breathing, upright canisters with 3-layer grounded shadows & `drop-shadow`, plus viewport-locked overhead lamp cone and subtle glass-door reflection), `360ms` FLIP canister flight from shelf to the `60px` docked workspace bar, `400ms` long-press shelf shortcuts, and zero-scroll fingertip scrubbing in the Archive Cabinet with an etched global telemetry plaque.
- **20° Cylindrical Borosilicate Tank (`BorosilicateTankOverlay`)**: Pure SVG double-rim glass walls, refractive light pillars, and elliptical meniscus liquid level rising during development.
- **Knurled `EI` / `PUSH` Drum Dials**: Pointer-captured `0.90` hydraulic inertia, ball-detent snap, champagne specular parallax, and mechanical `E-6 LOCK` shutter plate for reversal films.

### Mobile-First Standalone PWA & Lossless Provenance
- **iPhone / iPad Standalone PWA**: Flat-view 35mm black-chrome canister app icons (`canister-{180,192,512}.png?v=2`), 4-digit auto-unlock PIN (90-day `HttpOnly` cookie), Tailscale Serve automatic HTTPS, and native `immich://` deep-link handoff straight into the iOS Immich app.
- **Lossless EXIF & `recipe.json` Provenance**: 24MP `sRGB` ICC JPEGs inherit complete camera/lens EXIF via `ExifTool` alongside a human-readable `.recipe.json` sidecar recording exact `engine_commit` and `profile_hash`.

### Unified `RawFiles` RAW Library & Zero-Traffic Travel Import (`ADR-030`)
- **Single Authoritative Master Library (`~/RawFiles`)**: Travel SD card transfers (SFTP / SMB via Tailscale) land in `~/RawFiles/_Inbox/` (excluded from Immich External Library via `**/_Inbox` / `**/_Inbox/**`). A low-power 60s sweeper and on-refresh sync (`raw_library.py`) atomically archive settled files into Lightroom-compatible `Image/YYYY/YYYY-MM-DD/` folders with global `SHA-256` 1:1 content dedup and `_<sha8>` collision disambiguation. Phone emergency uploads auto-archive into the exact same hierarchy.
- **Zero-Decode Fast-Seek EXIF & Multi-Camera Timeline**: Indexed in SQLite (`Alembic 0005_raw_library_index`), `dng_validator.py` extracts camera model, capture wall-clock time, orientation, and embedded JPEG previews purely via `seek()` across Leica M10 `.DNG`, Sony `.ARW`, and Fujifilm `.RAF` (`APP1 Exif`, e.g., `FUJIFILM X100V`) with zero heavy local RAW decoding.
- **Tactile Read-Only Picker & 1200px Swipe Lightbox**: The strictly read-only `RAW LIBRARY` drawer defaults to `TIMELINE` (flush frosted sticky date headers, exact `YY.MM.DD` day-jump pills, horizontal multi-camera chip filter, `ALL`/`NEW` toggle, distinct `IN ROLL` / `LOADED` states, plus `FOLDERS` view) and opens a Portal 1200px focus-check lightbox with 1:1 horizontal swipe gestures, directional slide transitions, adjacent preloading, normalized two-line metadata, a permanent slim `N SEL · +N ROLL(S)` brow strip, and symmetrical `42px` black-chrome hardware buttons (`□` → champagne brass `☑`).

### iOS PWA Lock-Screen Push & Full Async Background Jobs (`ADR-033`)
- **Zero-Config Standard Web Push**: Uses VAPID ES256 (`pywebpush` + `cryptography`) with automatic P-256 keypair generation persisted in SQLite (`Alembic 0006_ios_pwa_push_and_async_jobs`) and a public-TLD `mailto:` subject compatible with Apple APNs.
- **Push-Only Service Worker (`/sw.js`)**: Zero `fetch` caching/interception, served with `Cache-Control: no-cache`, always displaying visible notifications to satisfy Apple `userVisibleOnly` for reliable lock-screen and 5G delivery.
- **Batch Aggregation & 6 Persisted Toggles**: `RenderBatch` aggregates whole-roll `DEV`, `RE-ROLL`, and `PRINT` into **1 summary push per batch** (skipping single-frame `PROOF` and all-`superseded` runs), deduplicates 80%/90% budget and `401/402/403` halt alerts, and exposes 6 persisted event switches inside the status drawer (`roll_develop`, `roll_print`, `frame_print`, `ai_note`, `test_strip`, `system_alert`).
- **Concise Typography & Deep Links**: Delivers compact Title/Sentence Case notifications with intentional line breaks (omitting redundant `FILM LAB` prefixes since iOS renders `from Film Lab`) and deep-link navigation straight to the target roll or frame, including post-PIN unlock redirects.
- **Full Backend Async Upgrade (`BackgroundJobManager`)**: Moves `PRINTER'S NOTE` AI recommendations, 6-roll `TEST STRIP`, and `RAW LIBRARY` batch imports (silent, progress-polled) off blocking HTTP requests into tracked `background_jobs` with startup zombie-job recovery and `409 ACTIVE_JOBS_RUNNING` protection on `DELETE ROLL`.

### Cost Guardrails & Safe Roll Lifecycle
- **Modal Usage Ledger & Circuit Breakers**: Tracks compute seconds, cold-start amortization, and monthly USD spend against an adjustable budget (`80%` amber warning, `90%` automatic queue halt with manual unlock, and dashboard calibration).
- **Safe Non-Empty `DELETE ROLL`**: GitHub-style exact title confirmation (`confirm_title === roll.title`) guarded by `409 ACTIVE_JOBS_RUNNING`, atomic SQLite cleanup + `.deleting_<uuid>` directory staging, and strict preservation of `modal_usage_ledger` billing history.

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
│  FilmLab/* Hierarchical   │                          │  29 Profiles + sRGB ICC       │  │ External Library   │
└───────────────────────────┘                          └───────────────────────────────┘  └────────────────────┘
```

* **`frontend/`**: React + TypeScript + Vite SPA, CSS custom-property design tokens (`tokens.css`), `EtchedIcons`, ISO 1007 SVG film strip (`rebateStyles.ts`), and interactive Demo Mode (`VITE_DEMO_MODE=true`).
* **`backend/`**: FastAPI + SQLAlchemy 2.0 + Alembic + SQLite (WAL) + ExifTool + `RenderQueue`, handling chunked uploads, DNG validation, 20 GiB low-disk circuit breaker, `immich-prints/` hardlinks, and Modal billing ledger.
* **`modal_worker/`**: Stateless Modal app (`app.py`, `pipeline.py`, `schema.py`, `house_calibration.json`) compiling `noahhaasis/negs` (`CUDA` + `f64` CPU comparison endpoints) with `requires_proxy_auth=True`.
* **`scripts/`**: SQLite `VACUUM INTO` hot-backup (`backup_db.sh` + systemd timer) and film-tab / canister / PWA icon asset pipeline (`generate_film_tabs.py`, `normalize_canisters.py`, `generate_pwa_icons.py`).

---

## Deployment & Operations

### Local Development & Verification

```bash
# Backend & worker unit tests
PYTHONPATH=. .venv/bin/pytest modal_worker/tests/ -q
(cd backend && ../.venv/bin/pytest tests/ -q)

# Frontend type-check & production build
(cd frontend && npx tsc --noEmit && npm run build)
```

### Production Deployment (`mac-server` + Modal)

* **Cloud Render Worker (`Modal`)**:
  ```bash
  .venv/bin/modal deploy modal_worker/app.py
  ```
* **Unified `mac-server` Container**: Build the multi-stage SPA + API image locally (`docker compose build`), stream via `docker save ... | gzip -1 | ssh mac-server ... docker load`, and run `docker compose up -d --no-build` with `APP_PORT` exposed through Tailscale Serve HTTPS.
* **Daily SQLite WAL Hot Backups (`ADR-009`)**: `scripts/backup_db.sh` uses `VACUUM INTO` and `PRAGMA integrity_check` via `scripts/systemd/film-lab-backup.{service,timer}`.

---

## Governance & Documentation

* [`docs/PRD.md`](./docs/PRD.md) — Product requirements, scope boundaries, REST v1 contracts & acceptance criteria
* [`docs/DECISIONS.md`](./docs/DECISIONS.md) — Architecture Decision Records (`ADR-001` through `ADR-042`)
* [`docs/ROADMAP_DESIGN_SYSTEM.md`](./docs/ROADMAP_DESIGN_SYSTEM.md) — Stage 3 backlog for reusing `RAW LIBRARY` tactile design primitives across Film Lab
* [`docs/PWA_UX_AND_QA_GUIDE.md`](./docs/PWA_UX_AND_QA_GUIDE.md) — Optical UI aesthetics, gesture matrix & QA gate checklist
* [`docs/STAGE_2D7_SPEC.md`](./docs/STAGE_2D7_SPEC.md) — Stage 2D-7 optical fusion, PrintFile 35-6B, ISO 1007 & 4× West German loupe spec
* [`docs/FILM_STOCK_BASELINE_AUDIT.md`](./docs/FILM_STOCK_BASELINE_AUDIT.md) — 27-stock `noahhaasis/negs` baseline audit, datasheet cross-check & Stage 2F–2O calibration archive (`docs/references/`)
* [`docs/REAL_DEVICE_TEST_MANUAL.md`](./docs/REAL_DEVICE_TEST_MANUAL.md) — Photographer-perspective iPhone / iPad field verification manual
* [`agent.md`](./agent.md) — Engineering handbook and operational guardrails

## Roadmap Status

| Stage | Scope | Status |
| :--- | :--- | :--- |
| **Stage -1 – 1** | Repo governance, `noahhaasis/negs` calibration, control plane, Modal Volume v2 & ledger circuit breakers | **Completed** |
| **Stage 2D (`2D-1`–`2D-9`)** | Full lifecycle, 27+1 stocks, 1960s West German UI, physical cabinet door lock, unified 120Hz ISO 1007 loupe & `DarkroomControls`, physical `CUT` gaps, 24MP drying line & `PAPER` border | **Completed** |
| **Stage 2D-2 (Canisters)** | Custom AI-rendered 28-canister set (**all 27 retro commercial canisters + brushed raw metallic `unexposed_black` live** with `--body-height-ratio 0.85`, `--tone-normalize` & sidewall straightening) | **Completed (28/28 Live)** |
| **Stage 2E (AI Roll Advisor & QA)** | Whole-roll `1260×840` contact sheets + neutral blind multi-model advisor (`PRINTER'S NOTE` + self-hosted `KingHwaOldSong` log), 3-chunk parallel upload, 24MP Retina lightbox resampling, Pillow full-res 35mm perforation borders & flat canister PWA icons | **Completed** |
| **Stage 2F (27-Stock Calibration)** | Locked 27-stock 35mm grain ladder (`v0.8.0-stage2f-calibrated`), Fuji C-41 → `kodak_portra_endura`, scatter + 4-stock halation whitelist, print-only `chroma_noise_reduction`, E-6 D50 contrast, `8×`/`5.5×` 1:1 lightbox zoom & synced AI advisor | **Completed** |
| **Stage 2G (Daylight & M10 Alignment)** | Locked `v0.9.0-stage2g-daylight-calibrated` (`WORKER_VERSION 0.5.0`): Leica M10 `prep.exposure_ev` alignment (`+0.85` neg / `+0.65` E-6), negative `print_render.glare=false` & `scanner.white_correction=true`, gentle overexposure lift (`+0.15/+0.25 EV`), native `blur=0.89` organic grain & archived Matrix H1–H4 reports (`docs/references/`) | **Completed** |
| **Stage 2H–2M (Workflow, Yearbook & Night Cal.)** | Native `film35-cli`, 3-stock `Test Strip`, D50 PrintFile 35-6B sheet export & Immich `00_contact_sheet.jpg` cover sync, `OPTICS` & Keeper Rate archive yearbook, Portal lightbox/120Hz `PRINT LOG`, CSS/component modularization + iPhone `390×844` Playwright smoke tests (`v1.0.0-rc1`), and Vision3 `500T`/`200T` night calibration | **Completed** |
| **Stage 2N–2O (Resolution, Dye Clouds & E-6)** | Locked `v0.13.1-stage2o-p1-grain-usm-restored` (`WORKER_VERSION 0.9.1`): restored 24MP MTF (`scatter=0.30`), datasheet 35mm RMS, native `CNR=0` (21 stocks / `65` on 6 cinema), `micro_structure` dye-cloud clumping (`[8,350]` neg / `[8,600]` E-6, native `mult_usm_amount=1.5`), natural `USM [0.7, 0.45]`, and E-6 `+0.95 EV` lightbox baseline (`white_correction=true`) | **Completed** |
| **Stage 2P (Loupe EV Deck, Bracket Strip & `AUTO METER`)** | Embedded 2-row Loupe control deck (`KnurledEvWheel` + `1:2` `CULL / PROOF`, 2-line Leica header, `±` sleeve badges), persistent A/B baseline (`Alembic 0007`), vertical 7-stop EV bracket strip (`STRIP \| 1×`, default `0.0 EV · BASE`, vernier rail, `$0` apply), and roll-level `AUTO METER` (`Alembic 0008`, Condition C via live Modal `calibration_overrides` with zero worker rebuild) | **Completed** |
| **Stage 2Q (AE Unified Calibration & Pure Optical EI)** | Locked `v0.14.0-stage2q-ae-calibrated-zero-lift` (`WORKER_VERSION 0.10.0`, `ADR-037`): 58-frame Modal T4 calibration on 5 M10 DNGs; unified `AE = ON` `ae_prep_exposure_ev = +0.45 EV` across all 27 stocks (zero per-stock prep offsets; `AE = OFF` preserves Stage 2O baselines), global `exposure_rating_print_lift_ev = 0.0` (pure shadow-lift / highlight-shoulder rolloff), `__ae2` strip/bracket cache isolation, and synced `ai_advisor.py` prompts | **Completed** |
| **Unified `RAW LIBRARY` (`ADR-030`)** | Tailscale SFTP/SMB `~/RawFiles/_Inbox/` auto-archiving (`Image/YYYY/YYYY-MM-DD/`), `Alembic 0005` `SHA-256` 1:1 dedup index, fast-seek DNG/ARW/RAF (`APP1 Exif`) parsing, multi-camera timeline & 1200px swipe focus-check lightbox, plus Immich `_Inbox` exclusion | **Completed (Live)** |
| **Stage 2R (Tungsten Cinema Cal.)** | Locked `v0.15.0-stage2r-tungsten-calibrated` (`WORKER_VERSION 0.11.0`, `ADR-038`): `2850K` tungsten WB on `800T`/`500T`/`200T`, pure red halation on `800T`, `Endura + black_correction=true` & `base_gamma=1.15` on `500T`/`200T` | **Completed** |
| **Peel-to-Reveal & 38 Canisters** | `ADR-039` / `ADR-040` (`Alembic 0009`): white-studio matte-cut 38-canister set (`?v=2`, `51.4%` axis), cinema donor-shell peel animation, `28/40` active blind-box shells | **Completed (Live)** |
| **Pure Darkroom UX Redesign (`ADR-041`)** | `Alembic 0010`: retired device uploads, ZIP download, Contact Sheet export & separate Drying Room; continuous Z-axis Dry Cabinet ↔ Shadowbox, zero-text optical state cues, unified Loupe → Z-4 1:1 24MP inspect (`FULL\|PAPER\|35MM` coexisting hardlinks), synchronous `immich://` deep links | **Completed (Live)** |
| **Immich `v3.3.6` Sync (`ADR-042`)** | 15-scope minimal API sync (debounced scan, ghost-free family shared album, multi-edition stacks, `FilmLab/*` hierarchical tags, non-destructive `Film Lab ·` notes, writable `film_lab_prints` `.jpg.xmp` persistence & cleanup), `LabStatusPage` ops card, 153/153 historical backfill & legacy contact-sheet cleanup | **Completed (Live)** |
| **Stage 2C** | `mac-server` deployed & live-verified (`healthy`); awaiting final iPhone/iPad real-device QA → **`v1.0.0` Tag** | **In Progress (QA Ready)** |
| **Stage 3** | Darkroom design system unification ([`docs/ROADMAP_DESIGN_SYSTEM.md`](./docs/ROADMAP_DESIGN_SYSTEM.md)), multi-camera RAW calibration (`Sony A7R3 / A7M2 / Fujifilm X100V`), long-term cold archiving, push notifications & multi-lens calibration | Planned |
