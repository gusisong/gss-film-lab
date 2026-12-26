import { DarkroomParams, FrameRecord, ImmichLinkResponse } from "../../types/api";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { KnurledEvWheel } from "../DarkroomControls";
import { HoldToEnlargeButton } from "../HoldToEnlargeButton";
import {
  IconBracket,
  IconCrayonSlash,
  IconImmichJump,
  IconLightSource,
  IconZoomInspect,
} from "../icons/EtchedIcons";
import { StripSlot } from "./loupeStripGeometry";

interface LoupeControlDeckProps {
  activeFrame: FrameRecord | null;
  activeSlot: StripSlot | null;
  isUnexposed: boolean;
  rawPurged: boolean;
  draft: DarkroomParams;
  isComparingAB: boolean;
  canCompareAB: boolean;
  hasPendingChanges: boolean;
  activeIsReDeveloping: boolean;
  canInspectActiveFrame: boolean;
  canOpenBracket: boolean;
  canPrintFrame: boolean;
  isReproofing: boolean;
  isSinglePrinting: boolean;
  immichLink: ImmichLinkResponse | null;
  onResetEv: () => void;
  onChangeDraftEv: (ev: number) => void;
  onOpenBracket: () => void;
  onToggleCull: (frame: FrameRecord) => void;
  onReproof: () => void;
  onOpenInspect: () => void;
  onPrintSingle: (frame: FrameRecord) => void;
}

export function LoupeControlDeck({
  activeFrame,
  activeSlot,
  isUnexposed,
  rawPurged,
  draft,
  isComparingAB,
  canCompareAB,
  hasPendingChanges,
  activeIsReDeveloping,
  canInspectActiveFrame,
  canOpenBracket,
  canPrintFrame,
  isReproofing,
  isSinglePrinting,
  immichLink,
  onResetEv,
  onChangeDraftEv,
  onOpenBracket,
  onToggleCull,
  onReproof,
  onOpenInspect,
  onPrintSingle,
}: LoupeControlDeckProps) {
  if (!activeFrame) {
    if (!activeSlot) return null;
    return (
      <>
        <div className="strip-external-exif mono">
          <span className="l2-ev-zero">CUT SLOT</span>
        </div>
        <div style={{ height: 48 }} aria-hidden="true" />
      </>
    );
  }

  const showFullDeck = !isUnexposed && !rawPurged;
  const savedEv = activeFrame.params.exposure_ev;
  const savedEvLabel =
    Math.abs(savedEv) < 0.05 ? "0.0" : savedEv > 0 ? `+${savedEv.toFixed(1)}` : savedEv.toFixed(1);
  const draftEvLabel =
    Math.abs(draft.exposure_ev) < 0.05
      ? "0.0"
      : draft.exposure_ev > 0
        ? `+${draft.exposure_ev.toFixed(1)}`
        : draft.exposure_ev.toFixed(1);
  const isCulled = !activeFrame.selected_for_print;
  const isPrintReady = activeFrame.status === "print_ready" && !activeFrame.print_dirty;
  const isDirty = Boolean(activeFrame.print_dirty || activeFrame.status === "print_dirty");
  const isPrintQueued = activeFrame.status === "print_queued";
  const immichUrl = immichLink?.asset_url || immichLink?.album_url || null;

  return (
    <>
      <div className="strip-external-exif mono">
        {isComparingAB && canCompareAB ? (
          <span className="l2-before-pill" data-testid="loupe-before-pill">
            BEFORE · ORIG (0.0 EV)
          </span>
        ) : hasPendingChanges ? (
          <span className="l2-adj-badge is-draft" data-testid="loupe-ev-delta">
            {savedEvLabel} → {draftEvLabel} EV
          </span>
        ) : Math.abs(savedEv) >= 0.05 ? (
          <>
            <span className="l2-adj-badge" data-testid="loupe-adj-badge">
              {savedEvLabel} EV
            </span>
            {canCompareAB && (
              <>
                <span>·</span>
                <span className="l2-ab-hint">HOLD A/B</span>
              </>
            )}
          </>
        ) : (
          <span className="l2-ev-zero">0.0 EV</span>
        )}
      </div>

      {showFullDeck ? (
        <div className="l2-embedded-deck" aria-label="Darkroom Frame Controls">
          <div className="l2-deck-row">
            <button
              type="button"
              className={`l2-deck-ev-readout mono ${
                Math.abs(draft.exposure_ev) >= 0.05 ? "is-nonzero" : ""
              }`}
              aria-label="Reset EV to 0"
              title="Double-tap wheel or tap to zero EV"
              onClick={onResetEv}
            >
              <span className="l2-deck-ev-tag">EV</span>
              <span className="l2-deck-ev-val">{draftEvLabel}</span>
            </button>

            <KnurledEvWheel value={draft.exposure_ev} disabled={rawPurged} onChange={onChangeDraftEv} />

            <button
              type="button"
              className="l2-deck-hw-btn mono"
              aria-label="EV Exposure Bracket"
              disabled={!canOpenBracket || activeIsReDeveloping}
              onClick={onOpenBracket}
            >
              <IconBracket size={16} />
              <span>BRK</span>
            </button>
          </div>

          <div className="l2-deck-actions">
            <button
              type="button"
              className={`btn strip-crayon-btn mono ${isCulled ? "is-culled" : ""}`}
              aria-label={isCulled ? "Restore Frame" : "Cull Frame"}
              aria-pressed={isCulled}
              onClick={() => onToggleCull(activeFrame)}
            >
              <IconCrayonSlash size={16} />
              <span>{isCulled ? "CULLED" : "CULL"}</span>
            </button>

            {hasPendingChanges ? (
              <button
                type="button"
                className="btn btn-primary l2-deck-proof-btn mono"
                disabled={rawPurged || isReproofing}
                onClick={onReproof}
              >
                <IconLightSource size={16} />
                <span>{isReproofing ? "PROOF..." : `PROOF ${draftEvLabel}`}</span>
              </button>
            ) : isPrintReady ? (
              <div className="l2-deck-inspect-group">
                <button
                  type="button"
                  className="btn btn-primary l2-deck-inspect-btn mono"
                  data-testid="loupe-inspect-24m-btn"
                  onClick={onOpenInspect}
                >
                  <IconZoomInspect size={15} />
                  <span>1:1 INSPECT</span>
                </button>
                {immichUrl && (
                  <a
                    href={immichUrl}
                    className="btn l2-deck-immich-btn mono"
                    data-testid="loupe-immich-link"
                    aria-label={
                      immichLink?.asset_url ? "Open asset in Immich" : "Open album in Immich"
                    }
                    onClick={() => playMechanicalSound("detent")}
                  >
                    <IconImmichJump size={15} />
                  </a>
                )}
              </div>
            ) : !activeIsReDeveloping && !isPrintQueued && canPrintFrame ? (
              <HoldToEnlargeButton
                count={1}
                label={isSinglePrinting ? "QUEUEING..." : isDirty ? "RE-ENLARGE" : "ENLARGE 24M"}
                className="l2-deck-enlarge-btn"
                disabled={isSinglePrinting}
                onTrigger={() => onPrintSingle(activeFrame)}
              />
            ) : (
              <button
                type="button"
                className="btn l2-deck-inspect-btn mono"
                disabled={!canInspectActiveFrame}
                onClick={onOpenInspect}
              >
                <IconZoomInspect size={15} />
                <span>1:1</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="strip-external-actions-minimal">
          <button
            type="button"
            className={`btn strip-crayon-btn mono ${isCulled ? "is-culled" : ""}`}
            aria-label={isCulled ? "Restore Frame" : "Cull Frame"}
            aria-pressed={isCulled}
            onClick={() => onToggleCull(activeFrame)}
          >
            <IconCrayonSlash size={16} />
            <span>{isCulled ? "CULLED" : "CULL"}</span>
          </button>
          {rawPurged && activeFrame.print_url && (
            <>
              <button
                type="button"
                className="btn btn-primary l2-deck-inspect-btn mono"
                data-testid="loupe-inspect-24m-btn"
                onClick={onOpenInspect}
              >
                <IconZoomInspect size={15} />
                <span>1:1 INSPECT</span>
              </button>
              {immichUrl && (
                <a
                  href={immichUrl}
                  className="btn l2-deck-immich-btn mono"
                  data-testid="loupe-immich-link"
                  aria-label={
                    immichLink?.asset_url ? "Open asset in Immich" : "Open album in Immich"
                  }
                  onClick={() => playMechanicalSound("detent")}
                >
                  <IconImmichJump size={15} />
                </a>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
