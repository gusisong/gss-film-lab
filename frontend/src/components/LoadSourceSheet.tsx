import { useRef } from "react";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import { IconSdCard, IconServerVault } from "./icons/EtchedIcons";
import { blurActiveElement } from "../utils/dom";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface LoadSourceSheetProps {
  open: boolean;
  onSelectLocal: () => void;
  onSelectServerVault: () => void;
  onClose: () => void;
}

/**
 * Dual-source load selector sheet: LOCAL DEVICE (chunked upload) vs SERVER VAULT (zero-traffic import).
 */
export function LoadSourceSheet({
  open,
  onSelectLocal,
  onSelectServerVault,
  onClose,
}: LoadSourceSheetProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  useBottomDrawerDrag({ open, sheetRef, onClose });

  if (!open) return null;

  return (
    <div
      className="film-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Load DNG Source"
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        className="load-source-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-handle-bar" aria-hidden="true">
          <span className="drawer-handle-pill" />
        </div>

        <div className="load-source-header mono">LOAD DNG SOURCE</div>

        <div className="load-source-options">
          <button
            type="button"
            className="load-source-btn"
            onClick={() => {
              blurActiveElement();
              playMechanicalSound("detent");
              onSelectLocal();
            }}
          >
            <span className="load-source-icon" aria-hidden="true">
              <IconSdCard size={20} />
            </span>
            <span className="load-source-text">
              <span className="load-source-title mono">LOCAL DEVICE</span>
              <span className="load-source-sub mono">SD CARD / FILES · CHUNKED UPLOAD</span>
            </span>
          </button>

          <button
            type="button"
            className="load-source-btn is-primary"
            onClick={() => {
              blurActiveElement();
              playMechanicalSound("latch");
              onSelectServerVault();
            }}
          >
            <span className="load-source-icon" aria-hidden="true">
              <IconServerVault size={20} />
            </span>
            <span className="load-source-text">
              <span className="load-source-title mono">
                <span className="load-source-dot" aria-hidden="true" />
                SERVER VAULT
              </span>
              <span className="load-source-sub mono">MAC-SERVER · ZERO-TRAFFIC IMPORT</span>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
