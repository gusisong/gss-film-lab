import { FormEvent, useState } from "react";
import { ExposureRating, ProcessMode, RollSummary, StockId } from "../../types/api";
import { blurActiveElement } from "../../utils/dom";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { isRollUndeveloped } from "../CanisterCard";
import { FilmStockDrawer } from "../FilmStockDrawer";
import {
  IconDevTank,
  IconPackDownload,
  IconPeelCorner,
  IconPencil,
  IconReRoll,
  IconTrash,
} from "../icons/EtchedIcons";

export interface QuickMenuState {
  roll: RollSummary;
  left: number;
  top: number;
}

interface CanisterQuickActionsProps {
  quickMenu: QuickMenuState | null;
  quickStockModal: { roll: RollSummary; mode: "dev" | "reroll" } | null;
  quickRenameRoll: RollSummary | null;
  quickRenameValue: string;
  quickDiscardRoll: RollSummary | null;
  quickBusy: boolean;
  onCloseMenu: () => void;
  onOpenRename: (roll: RollSummary) => void;
  onChangeRenameValue: (val: string) => void;
  onSubmitRename: (e: FormEvent) => void;
  onCloseRename: () => void;
  onOpenDiscard: (roll: RollSummary) => void;
  onConfirmDiscard: () => void;
  onCloseDiscard: () => void;
  onOpenStock: (roll: RollSummary, mode: "dev" | "reroll") => void;
  onSubmitStock: (payload: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
    auto_exposure: boolean;
  }) => Promise<void>;
  onCloseStock: () => void;
  onOpenPeelRoll?: (roll: RollSummary) => void;
  packedRollIds?: Set<string>;
  packingRollId?: string | null;
  onPackRoll?: (rollId: string) => Promise<void>;
  onUnpackRoll?: (rollId: string) => Promise<void>;
  onSyncRoll?: (rollId: string) => Promise<void>;
  pendingCountByRoll?: Record<string, number>;
}

export function CanisterQuickActions({
  quickMenu,
  quickStockModal,
  quickRenameRoll,
  quickRenameValue,
  quickDiscardRoll,
  quickBusy,
  onCloseMenu,
  onOpenRename,
  onChangeRenameValue,
  onSubmitRename,
  onCloseRename,
  onOpenDiscard,
  onConfirmDiscard,
  onCloseDiscard,
  onOpenStock,
  onSubmitStock,
  onCloseStock,
  onOpenPeelRoll,
  packedRollIds,
  packingRollId = null,
  onPackRoll,
  onUnpackRoll,
  onSyncRoll,
  pendingCountByRoll,
}: CanisterQuickActionsProps) {
  const [confirmClearRoll, setConfirmClearRoll] = useState<RollSummary | null>(null);
  const [clearBusy, setClearBusy] = useState(false);

  return (
    <>
      {quickMenu && (
        <div className="canister-quick-backdrop" onClick={onCloseMenu}>
          <div
            className="canister-quick-bar mono"
            role="menu"
            aria-label={quickMenu.roll.title}
            style={{ left: `${quickMenu.left}px`, top: `${quickMenu.top}px` }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="canister-quick-btn"
              onClick={() => {
                const target = quickMenu.roll;
                onCloseMenu();
                blurActiveElement();
                onOpenRename(target);
              }}
            >
              <IconPencil size={13} />
              <span>RENAME</span>
            </button>

            {quickMenu.roll.total_frames === 0 ? (
              <button
                type="button"
                className="canister-quick-btn is-danger"
                onClick={() => {
                  const target = quickMenu.roll;
                  onCloseMenu();
                  blurActiveElement();
                  onOpenDiscard(target);
                }}
              >
                <IconTrash size={13} />
                <span>DISCARD</span>
              </button>
            ) : isRollUndeveloped(quickMenu.roll) ? (
              <button
                type="button"
                className="canister-quick-btn is-accent"
                disabled={quickMenu.roll.raw_purged}
                onClick={() => {
                  const target = quickMenu.roll;
                  onCloseMenu();
                  blurActiveElement();
                  onOpenStock(target, "dev");
                }}
              >
                <IconDevTank size={13} />
                <span>DEV</span>
              </button>
            ) : (
              <button
                type="button"
                className="canister-quick-btn is-accent"
                disabled={quickMenu.roll.raw_purged}
                onClick={() => {
                  const target = quickMenu.roll;
                  onCloseMenu();
                  blurActiveElement();
                  onOpenStock(target, "reroll");
                }}
              >
                <IconReRoll size={13} />
                <span>RE-ROLL</span>
              </button>
            )}

            {onOpenPeelRoll &&
              (quickMenu.roll.donor_shell?.peel_available ||
                quickMenu.roll.donor_shell?.peeled) && (
                <button
                  type="button"
                  className={`canister-quick-btn ${
                    quickMenu.roll.donor_shell.peel_available ? "is-accent" : ""
                  }`}
                  onClick={() => {
                    const target = quickMenu.roll;
                    onCloseMenu();
                    blurActiveElement();
                    playMechanicalSound("detent");
                    onOpenPeelRoll(target);
                  }}
                >
                  <IconPeelCorner size={13} />
                  <span>{quickMenu.roll.donor_shell.peel_available ? "PEEL" : "SHELL"}</span>
                </button>
              )}

            {quickMenu.roll.total_frames > 0 && (onPackRoll || onUnpackRoll || onSyncRoll) && (() => {
              const target = quickMenu.roll;
              const isPacked = Boolean(packedRollIds?.has(target.id));
              const isPackingThis = packingRollId === target.id;
              const pendingCount = pendingCountByRoll?.[target.id] ?? 0;
              if (pendingCount > 0 && onSyncRoll) {
                return (
                  <button
                    type="button"
                    className="canister-quick-btn is-accent"
                    disabled={isPackingThis}
                    onClick={() => {
                      onCloseMenu();
                      blurActiveElement();
                      playMechanicalSound("switch");
                      void onSyncRoll(target.id);
                    }}
                  >
                    <IconPackDownload size={13} />
                    <span>SYNC {pendingCount}</span>
                  </button>
                );
              }
              return (
                <button
                  type="button"
                  className={`canister-quick-btn ${isPacked ? "" : "is-accent"}`}
                  disabled={isPackingThis}
                  onClick={() => {
                    onCloseMenu();
                    blurActiveElement();
                    playMechanicalSound("detent");
                    if (isPacked) setConfirmClearRoll(target);
                    else void onPackRoll?.(target.id);
                  }}
                >
                  {isPacked ? <IconTrash size={13} /> : <IconPackDownload size={13} />}
                  <span>{isPackingThis ? "DL..." : isPacked ? "CLEAR" : "DOWNLOAD"}</span>
                </button>
              );
            })()}
          </div>
        </div>
      )}

      {quickRenameRoll && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="RENAME ROLL"
          onClick={(e) => {
            if (e.target === e.currentTarget && !quickBusy) onCloseRename();
          }}
        >
          <form className="modal-card modal-card-compact" onSubmit={onSubmitRename}>
            <div className="modal-head-row">
              <span className="modal-code-title mono">RENAME ROLL</span>
            </div>
            <input
              type="text"
              className="text-input mono"
              maxLength={120}
              value={quickRenameValue}
              onChange={(e) => onChangeRenameValue(e.target.value)}
              placeholder="ROLL LABEL"
              autoFocus
            />
            <div className="modal-actions-row">
              <button type="button" className="btn mono" disabled={quickBusy} onClick={onCloseRename}>
                CANCEL
              </button>
              <button
                type="submit"
                className="btn btn-primary mono"
                disabled={quickBusy || !quickRenameValue.trim()}
              >
                SAVE
              </button>
            </div>
          </form>
        </div>
      )}

      {quickDiscardRoll && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="DISCARD ROLL"
          onClick={(e) => {
            if (e.target === e.currentTarget && !quickBusy) onCloseDiscard();
          }}
        >
          <div className="modal-card modal-card-compact">
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                DISCARD EMPTY ROLL
              </span>
            </div>
            <p
              className="mono"
              style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.6 }}
            >
              REMOVE EMPTY CANISTER {quickDiscardRoll.title}
            </p>
            <div className="modal-actions-row">
              <button
                type="button"
                className="btn mono"
                disabled={quickBusy}
                onClick={onCloseDiscard}
              >
                CANCEL
              </button>
              <button
                type="button"
                className="btn btn-danger mono"
                disabled={quickBusy}
                onClick={onConfirmDiscard}
              >
                <IconTrash size={14} />
                <span>DISCARD</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmClearRoll && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="CLEAR LOCAL DATA"
          data-testid="canister-clear-confirm-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget && !clearBusy) setConfirmClearRoll(null);
          }}
        >
          <div className="modal-card modal-card-compact">
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                CLEAR LOCAL DATA
              </span>
            </div>
            <p
              className="mono"
              style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.6 }}
            >
              {(pendingCountByRoll?.[confirmClearRoll.id] ?? 0) > 0
                ? `${pendingCountByRoll?.[confirmClearRoll.id]} UNSYNCED CHANGE(S) ON ${confirmClearRoll.title}. SYNC FIRST OR CLEAR DEVICE CACHE.`
                : `REMOVE LOCAL PROXIES & CACHE FOR ${confirmClearRoll.title}. MAC-SERVER RAW VAULT STAYS SAFE.`}
            </p>
            <div className="modal-actions-row">
              <button
                type="button"
                className="btn mono"
                disabled={clearBusy}
                onClick={() => setConfirmClearRoll(null)}
              >
                CANCEL
              </button>
              <button
                type="button"
                className="btn btn-danger mono"
                disabled={clearBusy}
                onClick={() => {
                  setClearBusy(true);
                  playMechanicalSound("latch");
                  void (onUnpackRoll?.(confirmClearRoll.id) ?? Promise.resolve()).finally(() => {
                    setClearBusy(false);
                    setConfirmClearRoll(null);
                  });
                }}
              >
                <IconTrash size={14} />
                <span>{clearBusy ? "CLEARING..." : "CLEAR"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <FilmStockDrawer
        open={quickStockModal !== null}
        mode={quickStockModal?.mode ?? "dev"}
        initialStock={quickStockModal?.roll.default_stock ?? "kodak_portra_400"}
        initialRating={quickStockModal?.roll.exposure_rating ?? "box"}
        initialProcess={quickStockModal?.roll.process_mode ?? "normal"}
        initialAutoExposure={quickStockModal?.roll.auto_exposure ?? true}
        busy={quickBusy}
        onClose={onCloseStock}
        onSubmit={onSubmitStock}
      />
    </>
  );
}
