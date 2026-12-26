import { FormEvent } from "react";

export function getTodayRollTitle(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}.${m}.${d} NEW ROLL`;
}

interface RollCreateModalProps {
  open: boolean;
  title: string;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function RollCreateModal({
  open,
  title,
  submitting,
  onClose,
  onSubmit,
}: RollCreateModalProps) {
  if (!open) return null;

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Load New Roll"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form className="modal-card modal-card-compact" onSubmit={onSubmit}>
        <div className="modal-head-row">
          <span className="modal-code-title mono">LOAD NEW ROLL</span>
        </div>

        <div className="create-roll-preview">
          <span className="create-roll-title mono">{title}</span>
          <span className="create-roll-hint mono">TAP LABEL INSIDE SLEEVE TO RENAME</span>
        </div>

        <div className="modal-actions-row">
          <button type="button" className="btn mono" onClick={onClose} disabled={submitting}>
            CANCEL
          </button>
          <button type="submit" className="btn btn-primary mono" disabled={submitting} autoFocus>
            {submitting ? "LOADING..." : "LOAD"}
          </button>
        </div>
      </form>
    </div>
  );
}
