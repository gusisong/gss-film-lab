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

## Core Highlights

### Spectral Film Physics (`noahhaasis/negs`) — 27 + 1 Stocks
Powered by [`noahhaasis/negs`](https://github.com/noahhaasis/negs) (`spektrafilm-rs`) 16-bit linear LibRaw decoding and measured film + paper characteristic curves, paired automatically by brand and emulsion:
- **E-6 · SLIDE (3)**: Fujifilm Provia 100F, Fujifilm Velvia 50, Kodak Ektachrome E100 *(direct transmission `--scan-film` D50 light-table curve)*
- **C-41 · NEG (11)**: Kodak Portra 160 / 400 / 800, Ektar 100, Gold 200, Ultramax 400, Aerocolor 2460, Fujifilm Pro 400H, Superia X-Tra 400, Fuji C200, Harman Phoenix 200
- **CINE · MOTION (6)**: CineStill 400D / 800T, Kodak Vision3 50D (5203) / 250D (5207) / 200T (5213) / 500T (5219) *(ECN-2 paired with `kodak_2383`)*
- **B&W · SILVER (7)**: Ilford FP4 Plus / HP5 Plus / Delta 3200, Kodak T-MAX 100 / Tri-X 400 / Double-X 5222, Fujifilm Acros 100 II *(paired with `ilford_mgrc_deluxe_grade2`)*

### PrintFile 35-6B Progressive Darkroom Workflow & Physical Cabinet Lock
- **Physical Dry Cabinet Door Lock (`DryCabinetDoorOverlay`)**: 4-digit auto-submit PIN unlock triggers an 880ms 3D swing-open door animation into the 2.5D dry cabinet.
- **Level 1 — 6×6 Acid-Free Contact Sleeve & 24MP Drying Line**: Physical 36-frame (`01A`–`36A`) layout with immutable frame numbers (`REMOVE` leaves an interactive physical `CUT` gap without renumbering remaining frames). Three-tier visual hierarchy: China-red crayon cull (`opacity: 0.35` + `180ms` slash) → `82%` contact proof → `100%` D50 bright 24MP print with silver corner crop reticles and `24M` punch mark, plus press-and-hold `HoldToEnlargeButton` enlargement. Print Box features a 24MP drying line and lightbox (`PrintLightboxModal`) supporting `FULL`, `35MM`, and `PAPER` borderless/optical-border exports.
- **Unified 120Hz Optical Loupe (ISO 1007 35mm Strip + `DarkroomControls`)**: Strip-level continuous SVG `<mask>` KS sprocket track (`38:35` slot pitch, `36:2 = 18:1` gate-to-gap ratio, `8` perforations per frame / `48` per 6-frame strip with zero drift across frame gaps), `1.7×` pacing, `rAF`-linked `6×6` minimap, and **5 brand-authentic edge rebate templates** (`rebateStyles.ts`) dynamically bound to `frame.frame_number` with subtle optical latent halation (vertical frames preserve 90° horizontal orientation inside the 35mm gate). Integrated `EV` vernier ruler (`-2.0` to `+2.0`), `BPM` / `WB` detent switches, `300ms` stationary press `A/B` comparison (`BEFORE`), and four-state context-aware black-chrome shutter button.

### 120Hz Tactile Ergonomics & Borosilicate Developing Tank
- **120Hz GPU-Accelerated 2.5D Diorama Dry Cabinet & Zero-Scroll Archive**: `Pull-to-Load` with `tanh` progressive damping, 4-plane 2.5D parallax (`0.65×` grain backplate, 20°-matched `48px` receding brushed-aluminum shelf decks with `perspective(460px)` breathing, upright canisters with 3-layer grounded shadows & `drop-shadow`, plus viewport-locked overhead lamp cone and subtle glass-door reflection), `360ms` FLIP canister flight from shelf to the `60px` docked workspace bar, `400ms` long-press shelf shortcuts, and zero-scroll fingertip scrubbing in the Archive Cabinet with an etched global telemetry plaque.
- **20° Cylindrical Borosilicate Tank (`BorosilicateTankOverlay`)**: Pure SVG double-rim glass walls, refractive light pillars, and elliptical meniscus liquid level rising during development.
- **Knurled `EI` / `PUSH` Drum Dials**: Pointer-captured `0.90` hydraulic inertia, ball-detent snap, champagne specular parallax, and mechanical `E-6 LOCK` shutter plate for reversal films.

### Mobile-First Standalone PWA, Lossless Provenance & Zero-Space Immich Export
- **iPhone / iPad Standalone PWA**: 4-digit auto-unlock PIN (90-day `HttpOnly` cookie), strict serial 4 MiB chunked DNG uploader (zero client-side SHA-256) with Screen Wake Lock and automatic 36-frame roll splitting, plus Tailscale Serve automatic HTTPS.
- **Lossless EXIF & `recipe.json` Provenance**: 24MP `sRGB` ICC JPEGs inherit complete camera/lens EXIF via `ExifTool` alongside a human-readable `.recipe.json` sidecar recording exact `engine_commit` and `profile_hash`.
- **On-Demand `35MM` / `PAPER` Borders & Zero-Space Immich Export**: Print Box defaults to `FULL` borderless 24MP delivery straight to Apple Photos via `navigator.share`, with per-frame `35MM` perforation and `PAPER` optical paper border toggles pre-composited in the background (`nice -n 15`, `Semaphore(1)`). `~/film-lab-data/immich-prints/<roll_slug>/` maintains zero-copy POSIX hardlinks for read-only Immich External Library indexing.

### Cost Guardrails & Safe Roll Lifecycle
- **Modal Usage Ledger & Circuit Breakers**: Tracks compute seconds, cold-start amortization, and monthly USD spend against an adjustable budget (`80%` amber warning, `90%` automatic queue halt with manual unlock, and dashboard calibration).
- **Safe Non-Empty `DELETE ROLL`**: GitHub-style exact title confirmation (`confirm_title === roll.title`) guarded by `409 ACTIVE_JOBS_RUNNING`, atomic SQLite cleanup + `.deleting_<uuid>` directory staging, and strict preservation of `modal_usage_ledger` billing history.

---

## System Architecture

```text
┌───────────────────────────┐      HTTPS (Tailscale Serve)      ┌──────────────────────────────────────┐
│  iPhone / iPad PWA        │ ◄───────────────────────────────► │  mac-server (Docker Compose)         │
│  React + TypeScript       │     4 MiB serial chunks & JSON    │  FastAPI (--workers 1) + SQLite WAL  │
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
* [`docs/DECISIONS.md`](./docs/DECISIONS.md) — Architecture Decision Records (`ADR-001` through `ADR-023`)
* [`docs/PWA_UX_AND_QA_GUIDE.md`](./docs/PWA_UX_AND_QA_GUIDE.md) — Optical UI aesthetics, gesture matrix & QA gate checklist
* [`docs/STAGE_2D7_SPEC.md`](./docs/STAGE_2D7_SPEC.md) — Stage 2D-7 optical fusion, PrintFile 35-6B, ISO 1007 & 4× West German loupe spec
* [`docs/FILM_STOCK_BASELINE_AUDIT.md`](./docs/FILM_STOCK_BASELINE_AUDIT.md) — 27-stock `noahhaasis/negs` baseline audit, datasheet cross-check & Stage 2F calibration baseline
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
| **Stage 2C** | `mac-server` deployment, `immich-prints/` hardlink verification & real-device iPhone/iPad QA → **`v1.0.0` Tag** | **Ready** |
| **Stage 3** | Long-term cold archiving, push notifications & multi-lens calibration | Planned |
