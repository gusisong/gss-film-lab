import { useEffect, useRef, useState } from "react";
import { OutboxRecord } from "../../offline/offlineDb";
import { useBottomDrawerDrag } from "../../hooks/useBottomDrawerDrag";
import { blurActiveElement } from "../../utils/dom";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { IconSync, IconTrash } from "../icons/EtchedIcons";
import { DrawerHeader } from "../ui";
import { OfflineModeBadge } from "./OfflineModeBadge";

interface OfflineSyncDockProps {
  open: boolean;
  isOnline: boolean;
  outboxItems: OutboxRecord[];
  onClose: () => void;
  onSync: (include24mp: boolean) => Promise<void>;
  onClearOutbox: () => Promise<void>;
}

/**
 * Explicit user-confirmed Outbox Sync Dock (ADR-049 / ADR-050).
 * Separates $0 metadata / RE-ROLL / local-1200px JPEG sync from paid 24MP Modal prints.
 */
export function OfflineSyncDock({
  open,
  isOnline,
  outboxItems,
  onClose,
  onSync,
  onClearOutbox,
}: OfflineSyncDockProps) {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [syncing, setSyncing] = useState(false);

  const { dismissAnimated } = useBottomDrawerDrag({
    open,
    sheetRef,
    backdropRef,
    scrollRef: bodyRef,
    onClose,
  });

  useEffect(() => {
    if (!open) return;
    blurActiveElement();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismissAnimated();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismissAnimated, open]);

  if (!open) return null;

  const renameCount = outboxItems.filter((i) => i.kind === "rename").length;
  const recipeCount = outboxItems.filter((i) => i.kind === "roll_recipe").length;
  const selectionCount = outboxItems.filter((i) => i.kind === "selection").length;
  const proofCount = outboxItems.filter((i) => i.kind === "proof").length;
  const print24mCount = outboxItems.filter((i) => i.kind === "queue_24mp").length;
  const freeCount = renameCount + recipeCount + selectionCount + proofCount;

  const handleSync = async (include24mp: boolean) => {
    if (syncing || !isOnline || outboxItems.length === 0) return;
    playMechanicalSound("switch");
    setSyncing(true);
    try {
      await onSync(include24mp);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div
      ref={backdropRef}
      className="status-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Sync Dock"
      data-testid="offline-sync-dock"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissAnimated();
      }}
    >
      <aside ref={sheetRef} className="status-drawer-panel offline-sync-panel">
        <DrawerHeader
          title="SYNC DOCK"
          actions={<OfflineModeBadge mode={isOnline ? "local" : "offline"} compact />}
        />
        <div ref={bodyRef} className="status-drawer-body offline-sync-body">
          {outboxItems.length === 0 ? (
            <div className="panel offline-sync-empty mono">
              <IconSync size={18} />
              <span>ALL CHANGES SYNCED</span>
            </div>
          ) : (
            <>
              <div className="panel offline-sync-section">
                <div className="offline-sync-sec-head mono">
                  <span>LOCAL EDITS &amp; 1200PX</span>
                  <span className="offline-free-tag">$0</span>
                </div>
                <div className="offline-sync-counts is-four mono">
                  <div>
                    <span className="metric-k">RENAME</span>
                    <span className="metric-v">{renameCount}</span>
                  </div>
                  <div>
                    <span className="metric-k">RE-ROLL</span>
                    <span className="metric-v">{recipeCount}</span>
                  </div>
                  <div>
                    <span className="metric-k">CULL</span>
                    <span className="metric-v">{selectionCount}</span>
                  </div>
                  <div>
                    <span className="metric-k">EV</span>
                    <span className="metric-v">{proofCount}</span>
                  </div>
                </div>
                {freeCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary mono offline-sync-submit"
                    disabled={!isOnline || syncing}
                    onClick={() => void handleSync(false)}
                  >
                    <IconSync size={14} />
                    <span>
                      {syncing
                        ? "SYNCING..."
                        : `SYNC ${freeCount} LOCAL CHANGE${freeCount > 1 ? "S" : ""}`}
                    </span>
                  </button>
                )}
              </div>

              {print24mCount > 0 && (
                <div className="panel offline-sync-section is-paid">
                  <div className="offline-sync-sec-head mono">
                    <span>MODAL 24MP ENLARGEMENTS</span>
                    <span className="offline-paid-tag">CLOUD GPU</span>
                  </div>
                  <p className="offline-sync-paid-note">
                    {print24mCount} frame(s) queued offline for authoritative 24MP rendering.
                    Requires explicit confirmation before waking Modal.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary mono offline-sync-submit"
                    disabled={!isOnline || syncing}
                    onClick={() => void handleSync(true)}
                  >
                    <span>
                      {syncing ? "DISPATCHING..." : `SYNC & ENLARGE ${print24mCount} × 24M`}
                    </span>
                  </button>
                </div>
              )}

              <button
                type="button"
                className="btn btn-sm offline-sync-discard mono"
                disabled={syncing}
                onClick={() => {
                  playMechanicalSound("latch");
                  void onClearOutbox();
                }}
              >
                <IconTrash size={13} />
                <span>DISCARD PENDING QUEUE</span>
              </button>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
