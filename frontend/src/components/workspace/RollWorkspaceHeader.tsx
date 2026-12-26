import { MutableRefObject, useEffect, useRef } from "react";
import { getDonorShellVisual } from "../../config/donorShells";
import { RollDetail } from "../../types/api";
import { blurActiveElement } from "../../utils/dom";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import {
  IconBack,
  IconMore,
  IconPackDownload,
  IconPeelCorner,
  IconPencil,
  IconPlus,
  IconShieldAlert,
  IconTrash,
} from "../icons/EtchedIcons";
import { OfflineModeBadge } from "../offline/OfflineModeBadge";

interface RollWorkspaceHeaderProps {
  roll: RollDetail;
  rollDateStr: string;
  isUnexposed: boolean;
  busyLabel: string | null;
  hasQueuedFrames: boolean;
  rollRecipeSummary: string;
  processTelemetry: string;
  showOverflow: boolean;
  overlayOpenRef: MutableRefObject<boolean>;
  onToggleOverflow: () => void;
  onCloseOverflow: () => void;
  onBack: () => void;
  onOpenVault: () => void;
  onOpenPurgeConfirm: () => void;
  onOpenDiscardConfirm: () => void;
  onOpenDeleteRoll: () => void;
  onOpenRename: () => void;
  onOpenStockDrawer: () => void;
  onOpenPeelRoll?: () => void;
  isPackedLocal?: boolean;
  isPacking?: boolean;
  isOnline?: boolean;
  pendingSyncCount?: number;
  onPackRoll?: () => void;
  onUnpackRoll?: () => void;
  onOpenSyncDock?: () => void;
}

export function RollWorkspaceHeader({
  roll,
  rollDateStr,
  isUnexposed,
  busyLabel,
  hasQueuedFrames,
  rollRecipeSummary,
  processTelemetry,
  showOverflow,
  overlayOpenRef,
  onToggleOverflow,
  onCloseOverflow,
  onBack,
  onOpenVault,
  onOpenPurgeConfirm,
  onOpenDiscardConfirm,
  onOpenDeleteRoll,
  onOpenRename,
  onOpenStockDrawer,
  onOpenPeelRoll,
  isPackedLocal = false,
  isPacking = false,
  isOnline = true,
  pendingSyncCount = 0,
  onPackRoll,
  onUnpackRoll,
  onOpenSyncDock,
}: RollWorkspaceHeaderProps) {
  const overflowWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showOverflow) return;
    const onPointerDown = (e: PointerEvent) => {
      const wrap = overflowWrapRef.current;
      if (wrap && !wrap.contains(e.target as Node)) onCloseOverflow();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !overlayOpenRef.current) onCloseOverflow();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onCloseOverflow, overlayOpenRef, showOverflow]);

  return (
    <>
      <div className="ws-sticky-header">
        <header className="ws-topbar">
          <div className="ws-topbar-inner">
            <div className="ws-topbar-left">
              <button
                type="button"
                className="topbar-icon-btn"
                onClick={onBack}
                aria-label="Back to Dry Cabinet"
              >
                <IconBack size={20} />
              </button>
            </div>

            <div className="ws-topbar-center mono">
              {(roll.total_frames > 0 || pendingSyncCount > 0 || !isOnline) && (
                <button
                  type="button"
                  className="ws-offline-pill-btn"
                  data-testid="workspace-offline-badge"
                  disabled={isPacking}
                  onClick={() => {
                    playMechanicalSound("detent");
                    if (pendingSyncCount > 0 && onOpenSyncDock) {
                      onOpenSyncDock();
                    } else if (isPackedLocal && onUnpackRoll) {
                      onUnpackRoll();
                    } else if (roll.total_frames > 0 && isOnline && onPackRoll) {
                      onPackRoll();
                    } else if (onOpenSyncDock) {
                      onOpenSyncDock();
                    }
                  }}
                  aria-label={
                    pendingSyncCount > 0
                      ? `${pendingSyncCount} pending sync items`
                      : isPackedLocal
                        ? "Roll cached locally — Tap to unpack"
                        : isOnline
                          ? "Cloud-only roll — Tap to pack for offline use"
                          : "Offline mode"
                  }
                >
                  <OfflineModeBadge
                    compact
                    mode={
                      pendingSyncCount > 0
                        ? "sync"
                        : isPacking
                          ? "packing"
                          : !isOnline && !isPackedLocal
                            ? "offline"
                            : isPackedLocal
                              ? "local"
                              : "cloud"
                    }
                    label={pendingSyncCount > 0 ? `SYNC ${pendingSyncCount}` : undefined}
                  />
                </button>
              )}
              {roll.print_ready_count > 0 && (
                <span className="ws-topbar-print-pip" aria-hidden="true">
                  <span className="ws-topbar-pip-dot" />
                  <span>
                    {roll.print_ready_count}/{roll.total_frames}
                  </span>
                </span>
              )}
            </div>

            <div className="ws-topbar-right">
              <div ref={overflowWrapRef} className="overflow-menu-wrap">
                <button
                  type="button"
                  className="topbar-icon-btn"
                  aria-label="Roll Danger Actions"
                  aria-expanded={showOverflow}
                  onClick={onToggleOverflow}
                >
                  <IconMore size={18} />
                </button>

                {showOverflow && (
                  <div className="overflow-menu mono" role="menu">
                    {roll.total_frames > 0 && (onPackRoll || onUnpackRoll) && (
                      <button
                        type="button"
                        className="overflow-item"
                        disabled={isPacking || (!isPackedLocal && !isOnline)}
                        onClick={() => {
                          onCloseOverflow();
                          blurActiveElement();
                          playMechanicalSound("detent");
                          if (isPackedLocal) onUnpackRoll?.();
                          else onPackRoll?.();
                        }}
                      >
                        <IconPackDownload size={14} />
                        <span>
                          {isPacking ? "PACKING..." : isPackedLocal ? "UNPACK LOCAL" : "PACK LOCAL"}
                        </span>
                      </button>
                    )}
                    {!roll.raw_purged && (
                      <button
                        type="button"
                        className="overflow-item"
                        onClick={() => {
                          onCloseOverflow();
                          blurActiveElement();
                          playMechanicalSound("detent");
                          onOpenVault();
                        }}
                      >
                        <IconPlus size={14} />
                        <span>LOAD DNG</span>
                      </button>
                    )}
                    {!roll.raw_purged && roll.total_frames > 0 && (
                      <button
                        type="button"
                        className="overflow-item danger"
                        onClick={() => {
                          onCloseOverflow();
                          onOpenPurgeConfirm();
                        }}
                      >
                        <IconTrash size={14} />
                        <span>PURGE RAW</span>
                      </button>
                    )}
                    {roll.total_frames === 0 ? (
                      <button
                        type="button"
                        className="overflow-item danger"
                        onClick={() => {
                          onCloseOverflow();
                          onOpenDiscardConfirm();
                        }}
                      >
                        <IconTrash size={14} />
                        <span>DISCARD</span>
                      </button>
                    ) : (
                      <button type="button" className="overflow-item danger" onClick={onOpenDeleteRoll}>
                        <IconTrash size={14} />
                        <span>DELETE ROLL</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        <div className="darkroom-desk-header">
          <div
            className={`handwritten-index-card ${isUnexposed ? "is-unexposed" : ""} ${
              onOpenPeelRoll && (roll.donor_shell?.peel_available || roll.donor_shell?.peeled)
                ? "has-shell-btn"
                : ""
            }`}
          >
            <span className="index-card-pin" aria-hidden="true" />
            {onOpenPeelRoll &&
              (roll.donor_shell?.peel_available || roll.donor_shell?.peeled) && (
                <button
                  type="button"
                  className={`index-card-shell-btn mono ${
                    roll.donor_shell.peel_available ? "is-peel-ready" : ""
                  }`}
                  onClick={() => {
                    blurActiveElement();
                    playMechanicalSound("detent");
                    onOpenPeelRoll();
                  }}
                  aria-label={
                    roll.donor_shell.peel_available
                      ? "Peel cinema sticker to reveal donor shell"
                      : "Inspect peeled donor shell"
                  }
                  title={roll.donor_shell.peel_available ? "PEEL" : "SHELL"}
                >
                  <IconPeelCorner size={11} />
                  <span>
                    {roll.donor_shell.peel_available
                      ? "PEEL"
                      : roll.donor_shell.shell_id
                        ? getDonorShellVisual(roll.donor_shell.shell_id).shortName.toUpperCase()
                        : "SHELL"}
                  </span>
                </button>
              )}
            <button
              type="button"
              className="index-card-title-btn"
              disabled={!!busyLabel}
              onClick={() => {
                blurActiveElement();
                playMechanicalSound("detent");
                onOpenRename();
              }}
              aria-label="Rename Roll"
              title="RENAME ROLL"
            >
              <span className="index-card-title-main">
                <span className="index-card-title" title={roll.title}>
                  {roll.title}
                </span>
                <IconPencil size={11} className="index-card-edit-cue" />
              </span>
              <span className="index-card-date">
                {rollDateStr} · {roll.total_frames}/{roll.max_frames}
              </span>
            </button>

            <button
              type="button"
              className="index-card-recipe-btn"
              disabled={roll.raw_purged || !!busyLabel || hasQueuedFrames}
              onClick={() => {
                blurActiveElement();
                playMechanicalSound("detent");
                onOpenStockDrawer();
              }}
              aria-label={isUnexposed ? "Select Film Stock & Recipe" : "Change Film Stock Recipe"}
            >
              {busyLabel || hasQueuedFrames ? (
                <span className="index-card-telemetry mono">
                  <span className="docked-pulse-dot" aria-hidden="true" />
                  <span>{busyLabel ?? processTelemetry}</span>
                </span>
              ) : (
                <span className="index-card-formula">
                  {isUnexposed ? "UNEXPOSED · TAP TO LOAD" : rollRecipeSummary}
                  {!isUnexposed && roll.auto_exposure && (
                    <span
                      className="roll-ae-tag mono"
                      data-testid="roll-ae-badge"
                      title="AUTO METER Active"
                      style={{
                        marginLeft: 6,
                        padding: "1px 4px",
                        borderRadius: 3,
                        fontSize: "9.5px",
                        fontWeight: 700,
                        letterSpacing: "0.08em",
                        color: "var(--accent-safelight-bright)",
                        border: "1px solid rgba(217, 138, 43, 0.55)",
                        background: "rgba(217, 138, 43, 0.14)",
                        verticalAlign: "middle",
                      }}
                    >
                      AE
                    </span>
                  )}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {roll.raw_purged && (
        <div className="alert-banner warn mono" role="status" style={{ marginBottom: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12px" }}>
            <IconShieldAlert size={15} />
            <span>RAW PURGED · ARCHIVE READ-ONLY</span>
          </div>
        </div>
      )}
    </>
  );
}
