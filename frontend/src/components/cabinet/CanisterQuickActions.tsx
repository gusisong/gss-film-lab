import { FormEvent, useLayoutEffect, useRef, useState } from "react";
import {
  ExposureRating,
  OutputMediumId,
  ProcessMode,
  RollSummary,
  StockId,
} from "../../types/api";
import { blurActiveElement } from "../../utils/dom";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { isRollUndeveloped } from "../CanisterCard";
import { FilmStockDrawer } from "../FilmStockDrawer";
import {
  IconDevTank,
  IconPeelCorner,
  IconPencil,
  IconReRoll,
  IconTrash,
} from "../icons/EtchedIcons";

export interface QuickMenuState {
  roll: RollSummary;
  left: number;
  top: number;
  anchorX?: number;
  anchorTop?: number;
  anchorBottom?: number;
}

interface CanisterQuickActionsProps {
  quickMenu: QuickMenuState | null;
  quickStockModal: { roll: RollSummary; mode: "dev" | "reroll" } | null;
  quickRenameRoll: RollSummary | null;
  quickRenameValue: string;
  quickDiscardRoll: RollSummary | null;
  quickBusy: boolean;
  isDemoMode?: boolean;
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
    output_medium: OutputMediumId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
    auto_exposure: boolean;
  }) => Promise<void>;
  onCloseStock: () => void;
  onOpenPeelRoll?: (roll: RollSummary) => void;
}

export function CanisterQuickActions({
  quickMenu,
  quickStockModal,
  quickRenameRoll,
  quickRenameValue,
  quickDiscardRoll,
  quickBusy,
  isDemoMode = false,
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
}: CanisterQuickActionsProps) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!quickMenu) {
      setMenuPos(null);
      return;
    }
    const el = barRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const realW = el ? el.offsetWidth : 240;
    const realH = el ? el.offsetHeight : 40;
    const anchorX = quickMenu.anchorX ?? quickMenu.left + realW / 2;
    const anchorTop = quickMenu.anchorTop ?? quickMenu.top + realH + 10;
    const anchorBottom = quickMenu.anchorBottom ?? anchorTop + 120;
    const clampedLeft = Math.max(margin, Math.min(vw - realW - margin, Math.round(anchorX - realW / 2)));
    const clampedTop =
      anchorTop > realH + 68
        ? Math.round(anchorTop - realH - 10)
        : Math.max(margin, Math.min(vh - realH - 24, Math.round(anchorBottom + 8)));
    setMenuPos({ left: clampedLeft, top: clampedTop });
  }, [quickMenu]);

  return (
    <>
      {quickMenu && (
        <div className="canister-quick-backdrop" onClick={onCloseMenu}>
          <div
            ref={barRef}
            className="canister-quick-bar mono"
            role="menu"
            aria-label={quickMenu.roll.title}
            style={{
              left: `${menuPos?.left ?? quickMenu.left}px`,
              top: `${menuPos?.top ?? quickMenu.top}px`,
              visibility: menuPos ? "visible" : "hidden",
            }}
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

      <FilmStockDrawer
        open={quickStockModal !== null}
        mode={quickStockModal?.mode ?? "dev"}
        rollId={
          quickStockModal && !quickStockModal.roll.raw_purged
            ? quickStockModal.roll.id
            : null
        }
        isDemoMode={isDemoMode}
        initialStock={quickStockModal?.roll.default_stock ?? "kodak_portra_400"}
        initialOutputMedium={quickStockModal?.roll.output_medium ?? null}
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
