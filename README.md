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

2. **"One Room, One Job" Optical Minimalism**
   Every darkroom surface has a single job—Dry Cabinet shelf for browsing, Archive Cabinet for zero-scroll stock telemetry, 6×6 Acid-Free Sleeve for overview & culling, Level 2 35mm Strip for frame-by-frame inspection, Level 3 10× Loupe for optical proofing, and 24M Print Box for iOS Photos export. Destructive or billable actions never fire on accidental swipes.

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

### Spectral Film Physics (`noahhaasis/negs`) — 27 + 1 Stocks (`v0.14.0-stage2q` / `WORKER 0.10.0`)
Powered by [`noahhaasis/negs`](https://github.com/noahhaasis/negs) (`spektrafilm-rs`) 16-bit linear LibRaw decoding and measured film + paper characteristic curves, calibrated across a 78-frame Leica M10 Matrix A–G evaluation:
- **E-6 · SLIDE (3)**: Fujifilm Provia 100F, Fujifilm Velvia 50, Kodak Ektachrome E100 *(direct transmission `SCAN_FILM` D50 light-table curve)*
- **C-41 · NEG (11)**: Kodak Portra 160 / 400 / 800, Ektar 100, Gold 200, Ultramax 400, Aerocolor 2460, Fujifilm Pro 400H, Superia X-Tra 400, Fuji C200, Harman Phoenix 200 *(all C-41 color negatives unified on soft-contrast `kodak_portra_endura` RA-4 paper)*
- **CINE · MOTION (6)**: CineStill 400D / 800T *(paired with `kodak_portra_endura`)*, Kodak Vision3 50D (5203) / 250D (5207) / 200T (5213) / 500T (5219) *(ECN-2 paired with `kodak_2383`)*
- **B&W · SILVER (7)**: Ilford FP4 Plus / HP5 Plus / Delta 3200, Kodak T-MAX 100 / Tri-X 400 / Double-X 5222, Fujifilm Acros 100 II *(paired with `ilford_mgrc_deluxe_grade2`)*
- **Stage 2N–2Q Calibration Discipline**: Global emulsion scatter locked to `scatter_amount=0.30 @ 1.0` (restoring 24MP distant-text MTF `0.516 → 1.058`); back-reflection red halation enabled exclusively on un-remjet / weak-AHU stocks (`CineStill 400D/800T`, `Harman Phoenix 200`, `Kodak Aerocolor 2460`); all 27 stocks calibrated strictly to official 35mm datasheet RMS (`normal`, `push_1` `1.25×`, `push_2` `1.50×`, with `CineStill 400D` aligned to `250D`); native `CNR = 0.0` on 21 non-cinema stocks (`CNR = 65.0` only on 6 asymmetric cinema stocks for ~3.5× faster/cheaper renders); active dye-cloud clumping (`micro_structure [8.0, 350.0]` on 24 negatives, `[8.0, 600.0]` on 3 E-6 slides, native `mult_usm_amount = 1.5`, `scanner.unsharp_mask = [0.7, 0.45]`); E-6 manual lightbox baseline `prep_exposure_ev = +0.95 EV` with `white_correction = true` (`0.0%` highlight clipping); **Stage 2Q** unifies `AE = ON` `ae_prep_exposure_ev = +0.45 EV` across all 27 stocks (zero per-stock prep offsets; `AE = OFF` retains Stage 2O baselines) and globally zeroes `exposure_rating_print_lift_ev = 0.0` so `+2/3` / `+1` EI purely shapes shadow toe lift and highlight shoulder rolloff without shifting exposure level.

### AI Darkroom Printer's Note (`PRINTER'S NOTE` · Stage 2E)
- **Zero-GPU Whole-Roll Visual Inspection**: Extracts embedded DNG previews locally into up to four `1260×840` 3×3 color contact sheets stamped with frame numbers and `MM-DD HH:MM` timestamps—zero Modal GPU spend.
- **Unbiased Multi-Model Failover & Cache**: Uses compact, zero-bias darkroom prompts with fast Gemini failover (`gemini-4-hydrogen` → `gemini-4-helium` → `gemini-3.8-flash` → `gemini-3-flash-preview`, `thinkingLevel=medium`, `includeThoughts=false`, `55s` per-model timeout), cached in SQLite (`Alembic 0004_stage2e_ai_advisor`).
- **Tactile Card Deck & Tri-Fold Cotton Log**: Presents a snap deck (`CHARACTER` | `★ BEST MATCH` | `CONTRAST`), an unfoldable `240gsm` cotton-paper `DARKROOM PRINT LOG` (self-hosted 395-subset `KingHwaOldSong` with tri-fold crease lighting and per-frame EV/filter notes), and a three-state one-tap recipe apply bar (`DEV RECIPE` / `RE-ROLL` / `APPLIED`).

### PrintFile 35-6B Progressive Darkroom Workflow & Physical Cabinet Lock
- **Physical Dry Cabinet Door Lock (`DryCabinetDoorOverlay`)**: 4-digit auto-submit PIN unlock triggers an 880ms 3D swing-open door animation into the 2.5D dry cabinet.
- **Level 1 — 6×6 Acid-Free Contact Sleeve & 24MP Drying Line**: Physical 36-frame (`01A`–`36A`) layout with immutable frame numbers (`REMOVE` leaves an interactive physical `CUT` gap without renumbering remaining frames). Three-tier visual hierarchy: China-red crayon cull (`opacity: 0.35` + `180ms` slash) → `82%` contact proof → `100%` D50 bright 24MP print with silver corner crop reticles and `24M` punch mark, plus press-and-hold `HoldToEnlargeButton` enlargement. Print Box features a 24MP drying line and Retina layout-resampled lightbox (`PrintLightboxModal`) supporting `8×` pinch zoom, `1× → 2.6× → 5.5×` (`~1:1` native iPhone pixel) grain inspection, and `FULL`, `35MM`, and `PAPER` exports.
- **Unified 120Hz Optical Loupe (ISO 1007 35mm Strip + `DarkroomControls`)**: Strip-level continuous SVG `<mask>` KS sprocket track (`38:35` slot pitch, `36:2 = 18:1` gate-to-gap ratio, `8` perforations per frame / `48` per 6-frame strip with zero drift across frame gaps), `1.7×` pacing, `rAF`-linked `6×6` minimap, and **5 brand-authentic edge rebate templates** (`rebateStyles.ts`) dynamically bound to `frame.frame_number` with subtle optical latent halation (vertical frames preserve 90° horizontal orientation inside the 35mm gate). Integrated `EV` vernier ruler (`-2.0` to `+2.0`), `BPM` / `WB` detent switches, `300ms` stationary press `A/B` comparison (`BEFORE`), and four-state context-aware black-chrome shutter button.

### 120Hz Tactile Ergonomics & Borosilicate Developing Tank
- **120Hz GPU-Accelerated 2.5D Diorama Dry Cabinet & Zero-Scroll Archive**: `Pull-to-Load` with `tanh` progressive damping, 4-plane 2.5D parallax (`0.65×` grain backplate, 20°-matched `48px` receding brushed-aluminum shelf decks with `perspective(460px)` breathing, upright canisters with 3-layer grounded shadows & `drop-shadow`, plus viewport-locked overhead lamp cone and subtle glass-door reflection), `360ms` FLIP canister flight from shelf to the `60px` docked workspace bar, `400ms` long-press shelf shortcuts, and zero-scroll fingertip scrubbing in the Archive Cabinet with an etched global telemetry plaque.
- **20° Cylindrical Borosilicate Tank (`BorosilicateTankOverlay`)**: Pure SVG double-rim glass walls, refractive light pillars, and elliptical meniscus liquid level rising during development.
- **Knurled `EI` / `PUSH` Drum Dials**: Pointer-captured `0.90` hydraulic inertia, ball-detent snap, champagne specular parallax, and mechanical `E-6 LOCK` shutter plate for reversal films.

### Mobile-First Standalone PWA, Lossless Provenance & Zero-Space Immich Export
- **iPhone / iPad Standalone PWA**: Flat-view 35mm black-chrome canister app icons (`canister-{180,192,512}.png?v=2`), 4-digit auto-unlock PIN (90-day `HttpOnly` cookie), 3-chunk parallel 4 MiB streaming DNG uploader (zero client-side SHA-256, live `MB/s` speed, disk `.part` scan, Screen Wake Lock, and automatic 36-frame roll splitting), plus Tailscale Serve automatic HTTPS.
- **Lossless EXIF & `recipe.json` Provenance**: 24MP `sRGB` ICC JPEGs inherit complete camera/lens EXIF via `ExifTool` alongside a human-readable `.recipe.json` sidecar recording exact `engine_commit` and `profile_hash`.
- **On-Demand `35MM` / `PAPER` Borders & Zero-Space Immich Export**: Print Box defaults to `FULL` borderless 24MP delivery straight to Apple Photos via `navigator.share`, with per-frame `35MM` ISO 1007 perforation (Pillow full-res compositing matching live preview 1:1) and `PAPER` optical border toggles pre-composited in the background (`nice -n 15`, `Semaphore(1)`). `~/film-lab-data/immich-prints/<roll_slug>/` maintains zero-copy POSIX hardlinks for read-only Immich External Library indexing.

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
│  React + TypeScript       │    3×4 MiB parallel chunks/JSON │  FastAPI (--workers 1) + SQLite WAL  │
│  PrintFile 35-6B / Loupe  │                                   │  ExifTool · Latent/Thumb · Hardlinks │
└───────────────────────────┘                                   └──────────────┬───────────────────────┘
                                                                               │ Two-Stage Volume v2
                                                                               │ + Proxy Auth + Inline JPEG
                                                                               ▼
                                                                ┌──────────────────────────────────────┐
                                                                │  Modal Serverless (T4 GPU / 20s idle)│
                                                                │  LibRaw 16-bit + spektrafilm-rs      │
                                                                │  27 Official Profiles + sRGB ICC     │
                                                                └──────────────────────────────────────┘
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
* [`docs/DECISIONS.md`](./docs/DECISIONS.md) — Architecture Decision Records (`ADR-001` through `ADR-035`)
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
| **Stage 2C** | `mac-server` sync, SQLite backup & `immich-prints/` hardlink checks complete; awaiting final iPhone/iPad real-device QA → **`v1.0.0` Tag** | **In Progress (QA Ready)** |
| **Stage 3** | Darkroom design system unification ([`docs/ROADMAP_DESIGN_SYSTEM.md`](./docs/ROADMAP_DESIGN_SYSTEM.md)), multi-camera RAW calibration (`Sony A7R3 / A7M2 / Fujifilm X100V`), long-term cold archiving, push notifications & multi-lens calibration | Planned |
