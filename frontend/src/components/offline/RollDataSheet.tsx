import { useEffect, useRef, useState } from "react";
import { useBottomDrawerDrag } from "../../hooks/useBottomDrawerDrag";
import { PackedRollRecord } from "../../offline/offlineDb";
import { PackProgress } from "../../offline/offlineManager";
import { RollDetail } from "../../types/api";
import { blurActiveElement } from "../../utils/dom";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { IconPackDownload, IconSync, IconTrash } from "../icons/EtchedIcons";
import { DrawerHeader } from "../ui";
import { OfflineModeBadge } from "./OfflineModeBadge";

function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0.0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface RollDataSheetProps {
  open: boolean;
  roll: RollDetail;
  packedRecord: PackedRollRecord | null;
  isPacking: boolean;
  packingProgress: PackProgress | null;
  isOnline: boolean;
  rollPendingSyncCount: number;
  onDownloadPack: () => void;
  onSyncRoll: () => Promise<void>;
  onClearRollData: () => Promise<void>;
  onClose: () => void;
}

/**
 * Spatial per-roll local data sheet launched from the PrintFile top-right
 * etched data signifier (ADR-050). Includes live two-phase transfer progress,
 * verified proxy telemetry, direct $0 sync, and 2-step Clear confirmation.
 */
export function RollDataSheet({
  open,
  roll,
  packedRecord,
  isPacking,
  packingProgress,
  isOnline,
  rollPendingSyncCount,
  onDownloadPack,
  onSyncRoll,
  onClearRollData,
  onClose,
}: RollDataSheetProps) {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [clearing, setClearing] = useState(false);

  const { dismissAnimated } = useBottomDrawerDrag({
    open,
    sheetRef,
    backdropRef,
    scrollRef: bodyRef,
    onClose: () => {
      setConfirmClear(false);
      onClose();
    },
  });

  useEffect(() => {
    if (!open) {
      setConfirmClear(false);
      return;
    }
    blurActiveElement();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmClear(false);
        dismissAnimated();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismissAnimated, open]);

  if (!open) return null;

  const isPacked = Boolean(packedRecord);
  const proxyCount = packedRecord?.proxyCount ?? (packedRecord?.hasLinearProxies ? roll.total_frames : 0);
  const pct =
    packingProgress && packingProgress.total > 0
      ? Math.min(100, Math.round((packingProgress.done / packingProgress.total) * 100))
      : 0;
  const phaseLabel =
    packingProgress?.phase === "preparing"
      ? "PREPARING PROXIES"
      : packingProgress?.phase === "syncing"
        ? "SYNCING TO SERVER"
        : "DOWNLOADING PACK";

  const statusMode =
    rollPendingSyncCount > 0
      ? "sync"
      : isPacking
        ? "packing"
        : !isOnline && !isPacked
          ? "offline"
          : isPacked
            ? "local"
            : "cloud";

  const handleSync = async () => {
    if (syncing || !isOnline || rollPendingSyncCount === 0) return;
    playMechanicalSound("switch");
    setSyncing(true);
    try {
      await onSyncRoll();
    } finally {
      setSyncing(false);
    }
  };

  const handleConfirmClear = async () => {
    if (clearing) return;
    playMechanicalSound("latch");
    setClearing(true);
    try {
      await onClearRollData();
      setConfirmClear(false);
      dismissAnimated();
    } finally {
      setClearing(false);
    }
  };

  return (
    <div
      ref={backdropRef}
      className="status-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Roll Local Data"
      data-testid="roll-data-sheet"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissAnimated();
      }}
    >
      <aside ref={sheetRef} className="status-drawer-panel roll-data-sheet-panel">
        <DrawerHeader
          title="ROLL DATA"
          subtitle={`${roll.title} · ${roll.total_frames}/${roll.max_frames}`}
          actions={
            <OfflineModeBadge
              mode={statusMode}
              count={rollPendingSyncCount}
              compact
              testId="roll-data-sheet-badge"
            />
          }
        />

        <div ref={bodyRef} className="status-drawer-body offline-sync-body">
          <div className="offline-metrics mono">
            <div>
              <span className="metric-k">PROXIES</span>
              <span className="metric-v">
                {roll.raw_purged ? "ARCHIVED" : `${proxyCount}/${roll.total_frames}`}
              </span>
            </div>
            <div>
              <span className="metric-k">LOCAL</span>
              <span className="metric-v">
                {packedRecord ? formatBytesMb(packedRecord.proxyBytes || packedRecord.totalBytes) : "0.0 MB"}
              </span>
            </div>
            <div>
              <span className="metric-k">PENDING</span>
              <span className="metric-v">{rollPendingSyncCount}</span>
            </div>
          </div>

          {packingProgress && (
            <div className="offline-progress-wrap mono">
              <div className="offline-progress-meta">
                <span>{phaseLabel}</span>
                <span>
                  {packingProgress.done}/{packingProgress.total} ({pct}%)
                </span>
              </div>
              <div className="offline-progress-track">
                <span
                  className="offline-progress-fill"
                  style={{ transform: `scaleX(${Math.max(0.03, pct / 100)})` }}
                />
              </div>
            </div>
          )}

          {!confirmClear ? (
            <div className="roll-data-actions mono">
              {roll.total_frames > 0 && !roll.raw_purged && (
                <button
                  type="button"
                  className="btn btn-primary offline-sync-submit"
                  data-testid="roll-data-download-btn"
                  disabled={isPacking || !isOnline}
                  onClick={() => {
                    playMechanicalSound("switch");
                    onDownloadPack();
                  }}
                >
                  <IconPackDownload size={14} />
                  <span>
                    {isPacking
                      ? `${phaseLabel} (${pct}%)`
                      : isPacked
                        ? "RE-DOWNLOAD PACK"
                        : "DOWNLOAD PACK"}
                  </span>
                </button>
              )}

              {rollPendingSyncCount > 0 && (
                <button
                  type="button"
                  className="btn offline-sync-submit"
                  data-testid="roll-data-sync-btn"
                  disabled={!isOnline || syncing || isPacking}
                  onClick={() => void handleSync()}
                >
                  <IconSync size={14} />
                  <span>
                    {syncing
                      ? "SYNCING..."
                      : `SYNC ${rollPendingSyncCount} CHANGE${rollPendingSyncCount > 1 ? "S" : ""}`}
                  </span>
                </button>
              )}

              {isPacked && (
                <button
                  type="button"
                  className="btn offline-sync-discard"
                  data-testid="roll-data-clear-btn"
                  disabled={isPacking || syncing || clearing}
                  onClick={() => {
                    playMechanicalSound("detent");
                    setConfirmClear(true);
                  }}
                >
                  <IconTrash size={14} />
                  <span>CLEAR LOCAL DATA</span>
                </button>
              )}
            </div>
          ) : (
            <div className="panel offline-confirm-box mono" data-testid="roll-data-clear-confirm">
              <div className="offline-confirm-title">
                {rollPendingSyncCount > 0
                  ? `${rollPendingSyncCount} UNSYNCED CHANGE(S) PRESENT`
                  : "CLEAR LOCAL ROLL DATA?"}
              </div>
              <p className="offline-confirm-note">
                {rollPendingSyncCount > 0
                  ? "Sync changes first to preserve local edits on mac-server. Clearing removes cached proxies and contact JPEGs from this device only."
                  : "Removes cached linear proxies and contact JPEGs from this device. mac-server RAW vault remains untouched."}
              </p>
              <div className="modal-actions-row">
                <button
                  type="button"
                  className="btn mono"
                  disabled={clearing}
                  onClick={() => setConfirmClear(false)}
                >
                  CANCEL
                </button>
                <button
                  type="button"
                  className="btn btn-danger mono"
                  data-testid="roll-data-clear-confirm-btn"
                  disabled={clearing}
                  onClick={() => void handleConfirmClear()}
                >
                  <IconTrash size={14} />
                  <span>{clearing ? "CLEARING..." : "CLEAR"}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
