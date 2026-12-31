import { useState } from "react";
import {
  BW_CONTRAST_FILTER_OPTIONS,
  BwContrastFilterId,
  COLOR_TEMP_FILTER_OPTIONS,
  ColorTempFilterId,
  DIFFUSION_FILTER_OPTIONS,
  DarkroomParams,
  DiffusionFilterId,
  FrameRecord,
  ImmichLinkResponse,
  LensFilterParams,
  getStockMeta,
} from "../../types/api";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { KnurledEvWheel } from "../DarkroomControls";
import {
  IconCrayonSlash,
  IconExposureRating,
  IconImmichAlbum,
} from "../icons/EtchedIcons";
import { ChipStrip } from "../ui";
import { StripSlot } from "./loupeStripGeometry";

interface LoupeControlDeckProps {
  activeFrame: FrameRecord | null;
  activeSlot: StripSlot | null;
  isUnexposed: boolean;
  rawPurged: boolean;
  draft: DarkroomParams;
  isOnline: boolean;
  immichLink: ImmichLinkResponse | null;
  onResetEv: () => void;
  onChangeDraftEv: (ev: number) => void;
  onChangeLensFilter: (patch: Partial<LensFilterParams>) => void;
  onResetFilters: () => void;
  onToggleCull: (frame: FrameRecord) => void;
}

/**
 * Unified Anodized Black-Aluminum 4× Loupe Control Deck (ADR-052 / M1.2):
 * - Matches `FilmStockDrawer` (RE-ROLL) bottom control deck benchmark 1:1.
 * - Eliminates duplicate EV text readout; the wide knurled wheel is the sole EV indicator.
 * - Collapsed-by-default optical lens filter tray (`TEMP` / `CONTRAST` + `DIFFUSION`).
 * - Fixed 50/50 blind-tap action row: `CULL` | permanent `IMMICH`.
 */
export function LoupeControlDeck({
  activeFrame,
  activeSlot,
  isUnexposed,
  rawPurged,
  draft,
  isOnline,
  immichLink,
  onResetEv,
  onChangeDraftEv,
  onChangeLensFilter,
  onResetFilters,
  onToggleCull,
}: LoupeControlDeckProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);

  if (!activeFrame) {
    if (!activeSlot) return null;
    return (
      <div className="l2-anodized-deck" aria-label="Cut Slot">
        <div className="l2-action-grid-2">
          <button type="button" className="btn l2-deck-btn mono" disabled>
            <span>CUT SLOT</span>
          </button>
          <button
            type="button"
            className="btn l2-deck-btn l2-immich-btn is-dim mono"
            disabled
            aria-disabled="true"
          >
            <IconImmichAlbum size={16} />
            <span>IMMICH</span>
          </button>
        </div>
      </div>
    );
  }

  const showControls = !isUnexposed && !rawPurged;
  const stockMeta = getStockMeta(draft.stock);
  const isEvNonZero = Math.abs(draft.exposure_ev) >= 0.05;
  const activeBwContrast: BwContrastFilterId = draft.lens_filter.bw_contrast ?? "none";
  const hasActiveFilter =
    draft.lens_filter.diffusion !== "none" ||
    (stockMeta.isBw ? activeBwContrast !== "none" : draft.lens_filter.color_temp !== "none");
  const isCulled = !activeFrame.selected_for_print;
  const hasPrintMaster = Boolean(activeFrame.print_url);
  const immichUrl = immichLink?.asset_url || immichLink?.album_url || null;
  const canOpenImmich = Boolean(hasPrintMaster && immichUrl && isOnline);

  return (
    <div className="l2-anodized-deck" aria-label="Darkroom Frame Controls">
      {showControls && (
        <div className="l2-dial-row">
          <button
            type="button"
            className={`l2-ev-reset-badge ${isEvNonZero ? "is-active" : ""}`}
            data-testid="loupe-ev-reset-btn"
            aria-label="Reset exposure to 0 EV"
            title="Reset EV to 0"
            disabled={!isEvNonZero}
            onClick={onResetEv}
          >
            <IconExposureRating size={16} />
          </button>

          <KnurledEvWheel
            value={draft.exposure_ev}
            disabled={rawPurged}
            onChange={onChangeDraftEv}
          />

          <button
            type="button"
            className={`l2-filter-toggle-btn mono ${filtersOpen ? "is-open" : ""} ${
              hasActiveFilter ? "is-active" : ""
            }`}
            data-testid="loupe-filter-toggle-btn"
            aria-label="Toggle lens optical filters"
            aria-expanded={filtersOpen}
            onClick={() => {
              playMechanicalSound("detent");
              setFiltersOpen((v) => !v);
            }}
          >
            <span className="l2-filter-pilot" aria-hidden="true" />
            <span>FILTER</span>
          </button>
        </div>
      )}

      {showControls && filtersOpen && (
        <div className="l2-filter-tray" data-testid="loupe-filter-tray">
          <div className="l2-filter-row">
            <span className="l2-filter-row-label mono">
              {stockMeta.isBw ? "CONTRAST" : "TEMP"}
            </span>
            {stockMeta.isBw ? (
              <ChipStrip<BwContrastFilterId>
                variant="rect"
                ariaLabel="B&W Contrast Filter"
                role="group"
                className="l2-filter-strip"
                items={BW_CONTRAST_FILTER_OPTIONS.map((opt) => ({
                  id: opt.id,
                  label: opt.label,
                  active: activeBwContrast === opt.id,
                }))}
                onSelect={(id) => {
                  if (id === activeBwContrast) return;
                  playMechanicalSound("detent");
                  onChangeLensFilter({ bw_contrast: id, color_temp: "none" });
                }}
              />
            ) : (
              <ChipStrip<ColorTempFilterId>
                variant="rect"
                ariaLabel="Color Temperature Filter"
                role="group"
                className="l2-filter-strip"
                items={COLOR_TEMP_FILTER_OPTIONS.map((opt) => ({
                  id: opt.id,
                  label: opt.label,
                  active: draft.lens_filter.color_temp === opt.id,
                }))}
                onSelect={(id) => {
                  if (id === draft.lens_filter.color_temp) return;
                  playMechanicalSound("detent");
                  onChangeLensFilter({ color_temp: id });
                }}
              />
            )}
          </div>

          <div className="l2-filter-row">
            <span className="l2-filter-row-label mono">DIFF</span>
            <ChipStrip<DiffusionFilterId>
              variant="rect"
              ariaLabel="Diffusion Filter"
              role="group"
              className="l2-filter-strip"
              items={DIFFUSION_FILTER_OPTIONS.map((opt) => ({
                id: opt.id,
                label: opt.label,
                active: draft.lens_filter.diffusion === opt.id,
              }))}
              onSelect={(id) => {
                if (id === draft.lens_filter.diffusion) return;
                playMechanicalSound("detent");
                onChangeLensFilter({ diffusion: id });
              }}
            />
            {hasActiveFilter && (
              <button
                type="button"
                className="l2-filter-reset-btn mono"
                data-testid="loupe-filter-reset-btn"
                onClick={() => {
                  playMechanicalSound("detent");
                  onResetFilters();
                }}
              >
                CLR
              </button>
            )}
          </div>
        </div>
      )}

      <div className="l2-action-grid-2">
        <button
          type="button"
          className={`btn l2-deck-btn strip-crayon-btn mono ${isCulled ? "is-culled" : ""}`}
          aria-label={isCulled ? "Keep Frame" : "Cull Frame"}
          aria-pressed={isCulled}
          onClick={() => onToggleCull(activeFrame)}
        >
          <IconCrayonSlash size={15} />
          <span>{isCulled ? "KEEP" : "CULL"}</span>
        </button>

        {canOpenImmich && immichUrl ? (
          <a
            href={immichUrl}
            className="btn l2-deck-btn l2-immich-btn is-lit mono"
            data-testid="loupe-immich-link"
            aria-label={
              immichLink?.asset_url ? "Open asset in Immich" : "Open album in Immich"
            }
            onClick={() => playMechanicalSound("detent")}
          >
            <span className="l2-immich-pilot" aria-hidden="true" />
            <IconImmichAlbum size={16} />
            <span>IMMICH</span>
          </a>
        ) : (
          <button
            type="button"
            className="btn l2-deck-btn l2-immich-btn is-dim mono"
            data-testid="loupe-immich-btn-disabled"
            aria-label="Immich unavailable until printed"
            aria-disabled="true"
            disabled
          >
            <IconImmichAlbum size={16} />
            <span>IMMICH</span>
          </button>
        )}
      </div>
    </div>
  );
}
