import { FormEvent } from "react";
import { RollDetail } from "../../types/api";
import { IconTrash } from "../icons/EtchedIcons";

interface RollDangerModalsProps {
  roll: RollDetail;
  busyLabel: string | null;
  showRenameModal: boolean;
  renameValue: string;
  onChangeRenameValue: (value: string) => void;
  onSubmitRename: (e: FormEvent) => void;
  onCloseRenameModal: () => void;
  showPurgeConfirm: boolean;
  onConfirmPurgeRaw: () => void;
  onClosePurgeConfirm: () => void;
  showDiscardConfirm: boolean;
  onConfirmDiscardRoll: () => void;
  onCloseDiscardConfirm: () => void;
  showDeleteRollModal: boolean;
  deleteConfirmInput: string;
  deleteRollError: string | null;
  deleteSubmitting: boolean;
  onChangeDeleteConfirmInput: (value: string) => void;
  onSubmitDeleteRoll: (e: FormEvent) => void;
  onCloseDeleteRollModal: () => void;
}

/**
 * Confirmation dialogs for renaming a roll, purging RAW DNGs, discarding empty rolls,
 * and GitHub-style title-confirmed roll deletion.
 */
export function RollDangerModals({
  roll,
  busyLabel,
  showRenameModal,
  renameValue,
  onChangeRenameValue,
  onSubmitRename,
  onCloseRenameModal,
  showPurgeConfirm,
  onConfirmPurgeRaw,
  onClosePurgeConfirm,
  showDiscardConfirm,
  onConfirmDiscardRoll,
  onCloseDiscardConfirm,
  showDeleteRollModal,
  deleteConfirmInput,
  deleteRollError,
  deleteSubmitting,
  onChangeDeleteConfirmInput,
  onSubmitDeleteRoll,
  onCloseDeleteRollModal,
}: RollDangerModalsProps) {
  return (
    <>
      {/* Rename Roll Modal */}
      {showRenameModal && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="RENAME ROLL"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseRenameModal();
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
              value={renameValue}
              onChange={(e) => onChangeRenameValue(e.target.value)}
              placeholder="ROLL LABEL"
              autoFocus
            />
            <div className="modal-actions-row">
              <button type="button" className="btn mono" onClick={onCloseRenameModal}>
                CANCEL
              </button>
              <button
                type="submit"
                className="btn btn-primary mono"
                disabled={!!busyLabel || !renameValue.trim()}
              >
                SAVE
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Purge Raw Confirmation Modal */}
      {showPurgeConfirm && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="PURGE RAW"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClosePurgeConfirm();
          }}
        >
          <div className="modal-card modal-card-compact">
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                PURGE RAW DNG
              </span>
            </div>
            <p
              className="mono"
              style={{
                margin: 0,
                fontSize: "12px",
                color: "var(--text-secondary)",
                lineHeight: 1.6,
              }}
            >
              DELETE raw/*.DNG · KEEP 1200PX CONTACT, 24M PRINTS &amp; RECIPE.JSON (READ-ONLY)
            </p>
            <div className="modal-actions-row">
              <button type="button" className="btn mono" onClick={onClosePurgeConfirm}>
                CANCEL
              </button>
              <button type="button" className="btn btn-danger mono" onClick={onConfirmPurgeRaw}>
                <IconTrash size={14} />
                <span>PURGE RAW</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discard Empty Roll Confirmation Modal */}
      {showDiscardConfirm && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="DISCARD ROLL"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseDiscardConfirm();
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
              style={{
                margin: 0,
                fontSize: "12px",
                color: "var(--text-secondary)",
                lineHeight: 1.6,
              }}
            >
              REMOVE EMPTY CANISTER {roll.title}
            </p>
            <div className="modal-actions-row">
              <button type="button" className="btn mono" onClick={onCloseDiscardConfirm}>
                CANCEL
              </button>
              <button type="button" className="btn btn-danger mono" onClick={onConfirmDiscardRoll}>
                <IconTrash size={14} />
                <span>DISCARD</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-Empty Roll GitHub-Style Exact Verification Modal */}
      {showDeleteRollModal && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="DELETE ROLL"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteSubmitting) {
              onCloseDeleteRollModal();
            }
          }}
        >
          <form className="modal-card modal-card-compact delete-roll-modal" onSubmit={onSubmitDeleteRoll}>
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                DELETE ROLL
              </span>
            </div>

            <p className="delete-roll-summary mono">
              PERMANENTLY DELETE {roll.total_frames}{" "}
              {roll.total_frames === 1 ? "FRAME" : "FRAMES"} ·{" "}
              {roll.raw_purged ? "CONTACT / 24M" : "RAW / CONTACT / 24M"}
            </p>

            <label className="delete-roll-prompt mono" htmlFor="delete-roll-confirm-input">
              TYPE &ldquo;{roll.title}&rdquo; TO CONFIRM
            </label>

            <input
              id="delete-roll-confirm-input"
              type="text"
              className="text-input delete-roll-input mono"
              maxLength={120}
              value={deleteConfirmInput}
              onChange={(e) => onChangeDeleteConfirmInput(e.target.value)}
              placeholder={roll.title}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
            />

            {deleteRollError && (
              <p className="delete-roll-error mono" role="alert">
                {deleteRollError}
              </p>
            )}

            <div className="modal-actions-row">
              <button
                type="button"
                className="btn mono"
                disabled={deleteSubmitting}
                onClick={onCloseDeleteRollModal}
              >
                CANCEL
              </button>
              <button
                type="submit"
                className={`btn btn-danger delete-roll-submit mono ${
                  deleteConfirmInput !== roll.title || deleteSubmitting ? "is-locked" : ""
                }`}
                disabled={deleteConfirmInput !== roll.title || deleteSubmitting}
              >
                <IconTrash size={14} />
                <span>{deleteSubmitting ? "DELETING..." : "DELETE ROLL"}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
