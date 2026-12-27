import { DarkroomParams, FrameRecord, ImmichLinkResponse } from "../../types/api";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { KnurledEvWheel } from "../DarkroomControls";
import {
  IconCrayonSlash,
  IconExposureRating,
  IconImmichAlbum,
} from "../icons/EtchedIcons";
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
  onToggleCull: (frame: FrameRecord) => void;
}

/**
 * Unified Anodized Black-Aluminum 4× Loupe Control Deck (ADR-052):
 * - Matches `FilmStockDrawer` (RE-ROLL) bottom control deck benchmark 1:1.
 * - Eliminates duplicate EV text readout; the wide knurled wheel is the sole EV indicator.
 * - Removes `1:1 INSPECT` (double-tap / pinch-out opens 1:1 Inspect) and removes `ENLARGE 24M`
 *   (PrintFile bottom-right dock is the sole 24MP enlargement trigger).
 * - Fixed 50/50 blind-tap action row: `CULL` | permanent `IMMICH` (lit when synced & online, dim otherwise).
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
  onToggleCull,
}: LoupeControlDeckProps) {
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

  const showEvDial = !isUnexposed && !rawPurged;
  const isEvNonZero = Math.abs(draft.exposure_ev) >= 0.05;
  const isCulled = !activeFrame.selected_for_print;
  const hasPrintMaster = Boolean(activeFrame.print_url);
  const immichUrl = immichLink?.asset_url || immichLink?.album_url || null;
  const canOpenImmich = Boolean(hasPrintMaster && immichUrl && isOnline);

  return (
    <div className="l2-anodized-deck" aria-label="Darkroom Frame Controls">
      {showEvDial && (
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
