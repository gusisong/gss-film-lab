import { PackProgress } from "../../offline/offlineManager";
import { IconCloudOffline, IconRefresh } from "../icons/EtchedIcons";

interface CorePackGateOverlayProps {
  isOnline: boolean;
  progress: PackProgress | null;
  error: string | null;
  busy: boolean;
  onRetry: () => void;
}

/**
 * Mandatory Core Pack boot gate shown right after PIN unlock whenever the
 * local darkroom engine pack is missing or outdated (ADR-050).
 * Strictly uses `--app-vh` and Leica etched styling.
 */
export function CorePackGateOverlay({
  isOnline,
  progress,
  error,
  busy,
  onRetry,
}: CorePackGateOverlayProps) {
  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  return (
    <div
      className="core-pack-gate"
      role="dialog"
      aria-modal="true"
      aria-label="Core Darkroom Engine Update"
      data-testid="core-pack-gate"
    >
      <div className="core-pack-gate-card mono">
        <svg
          className="core-pack-gate-mark"
          viewBox="0 0 36 24"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="1.5"
            y="1.5"
            width="33"
            height="21"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M6.5 9V6.5H10M26 6.5H29.5V9M6.5 15V17.5H10M26 17.5H29.5V15"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="square"
          />
          <rect x="15.5" y="10" width="5" height="4" rx="0.5" fill="#D98A2B" />
        </svg>

        <div className="core-pack-gate-title">
          {error ? (isOnline ? "ENGINE UPDATE FAILED" : "OFFLINE · CORE PACK REQUIRED") : "CORE DARKROOM ENGINE"}
        </div>

        <div className="core-pack-gate-sub">
          {error
            ? error
            : progress
              ? `SYNCING ${progress.done}/${progress.total} · ${pct}%`
              : "VERIFYING LOCAL ENGINE PACK..."}
        </div>

        {!error && (
          <div className="core-pack-gate-track" aria-hidden="true">
            <span
              className="core-pack-gate-fill"
              style={{ transform: `scaleX(${Math.max(0.04, pct / 100)})` }}
            />
          </div>
        )}

        {error && (
          <div className="core-pack-gate-actions">
            {!isOnline && <IconCloudOffline size={14} className="core-pack-gate-icon" />}
            <button
              type="button"
              className="btn btn-primary mono core-pack-gate-btn"
              disabled={busy}
              onClick={onRetry}
            >
              <IconRefresh size={14} />
              <span>{busy ? "RETRYING..." : "RETRY"}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
