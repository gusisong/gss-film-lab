# Roadmap: Stage 3 Darkroom Design System Unification

> **Status**: Backlog / Future Discussion Topic (2026-12-19)  
> **Trigger**: User real-device feedback highlighting the visual cohesion and tactile feel of the `RAW LIBRARY` drawer (`ServerVaultDrawer.tsx` + `server-vault.css`) and requesting broader reuse across Film Lab in a dedicated future frontend pass.

---

## 1. Visual & Interaction Primitives Established in `RAW LIBRARY`

These patterns achieved strong real-device feedback on iPhone and are candidates for extraction into shared CSS/React primitives:

- **Anodized Dark-Chrome Tactile Hardware Buttons**  
  Brushed dark-chrome vertical gradient (`#2d2925 -> #1a1815` / `#322d27 -> #171513`), warm champagne brass hairline border, `1px` top ivory specular highlight, deep inset shadow, and crisp `1.5px` press travel (`translate3d(0, 1.5px, 0)`) — favoring pure etched icons over descriptive text labels (see `.vault-device-hardware-btn` and the redesigned `.sleeve-load-ring`).
- **Compact Segmented Hardware Switches**  
  Recessed `#12110F` well (`--bg-input`) containing flat active thumb plates (`--bg-hover`) for crisp binary toggles (`ALL | NEW`, `TIMELINE | FOLDERS`).
- **Horizontal Tactile Pill Strips**  
  Scrollable zero-scrollbar filter chips (`.vault-camera-strip`, `.vault-day-pills`) keeping multi-dimensional filtering one tap away without clunky dropdown menus.
- **Frosted Sticky Section Headers**  
  Translucent charcoal headers (`backdrop-filter: blur(10px)`) with hairline brass rules, collapsible carets, inline counts, and right-aligned section actions.
- **Restrained Typographic Hierarchy**  
  Bold, widely tracked primary drawer titles (`16px`, `0.16em`, ivory `#EAE3D2` with a micro champagne indicator dot) paired with de-emphasized secondary metadata (`10px` muted captions stripped of redundant suffixes).
- **Pure Visual Media State Encoding**  
  Communicating state through lighting, framing, and metallic accents before text — e.g. `IN ROLL` (darkened + diagonal matte veil + brass check badge + micro-pill) vs `LOADED` (brass top edge bar + micro-pill).

---

## 2. Candidate Surfaces for Future Unification (Stage 3)

| Surface | Proposed Alignment Opportunities |
| :--- | :--- |
| **`FilmStockDrawer`** | Adopt the enlarged drawer title bar, recessed segmented process bar, and unified dark-chrome bottom confirmation bar. |
| **`PrinterNoteDrawer`** | Align drawer header, tactile icon actions, and pill/chip styling with the shared `RAW LIBRARY` primitive tokens. |
| **`ModalStatusDrawer`** | Unify section headers, status indicator dots, and hardware-style action keys (keeping Chinese ops copy where permitted by `ADR-003`). |
| **Dry Cabinet (`RollsListPage`)** | Evaluate subtle horizontal year/camera filter chips and unified empty/loading states. |
| **PrintFile & `PrintLightboxModal`** | Share the circular anodized hardware button language across action controls and keep metadata captions visually subordinate to imagery. |

---

## 3. Suggested Next Steps When Scheduled

1. Extract shared primitives into `frontend/src/components/ui/` (e.g. `TactileIconButton`, `SegmentedSwitch`, `ChipStrip`, `DrawerHeader`, `StickySectionHeader`) and token variables in `frontend/src/tokens/tokens.css`.
2. Migrate one drawer at a time (`FilmStockDrawer` → `ModalStatusDrawer` → `PrinterNoteDrawer`), validating each step on real iPhone (`390×844` / `402×874`) and preserving existing Playwright smoke guards.
3. Explicitly avoid mixing this visual refactor with backend or `modal_worker/` changes.
