import { ModalStatusResponse, StorageStatusResponse } from "../types/api";

export type HomeViewMode = "shelf" | "shadowbox";

interface TopBarProps {
  homeView: HomeViewMode;
  isDemoMode: boolean;
  modalStatus: ModalStatusResponse | null;
  storageStatus: StorageStatusResponse | null;
  onToggleHomeView: () => void;
  onOpenStatusDrawer: () => void;
}

export function TopBar({
  homeView,
  isDemoMode,
  modalStatus,
  storageStatus,
  onToggleHomeView,
  onOpenStatusDrawer,
}: TopBarProps) {
  const health = modalStatus?.health_state ?? "ready";
  const hasAlert =
    health === "halted" ||
    health === "degraded" ||
    Boolean(modalStatus?.warn_80_triggered) ||
    Boolean(modalStatus?.halted_90_triggered) ||
    Boolean(storageStatus?.low_disk_halted);

  const ledTone =
    health === "halted" || modalStatus?.halted_90_triggered || storageStatus?.low_disk_halted
      ? "halted"
      : health === "degraded" || modalStatus?.warn_80_triggered
        ? "degraded"
        : health === "active"
          ? "active"
          : "ready";

  const handleScrollTop = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <button
          type="button"
          className="brand-link"
          onClick={handleScrollTop}
          aria-label="Film Lab — Scroll to top"
        >
          <svg
            className="brand-rangefinder-mark"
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
          <span className="brand-title mono">FILM LAB</span>
          {isDemoMode && <span className="demo-pill">DEMO</span>}
        </button>

        <div className="topbar-tools">
          <button
            type="button"
            className="topbar-icon-btn"
            onClick={onToggleHomeView}
            aria-label={
              homeView === "shelf"
                ? "Switch to Collector Shadowbox"
                : "Switch to Dry Cabinet"
            }
            title={homeView === "shelf" ? "SHADOWBOX" : "DRY CABINET"}
          >
            {homeView === "shelf" ? (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <rect x="2" y="2" width="3.5" height="3.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="7.25" y="2" width="3.5" height="3.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="12.5" y="2" width="3.5" height="3.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="2" y="7.25" width="3.5" height="3.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="7.25" y="7.25" width="3.5" height="3.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="12.5" y="7.25" width="3.5" height="3.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="2" y="12.5" width="3.5" height="3.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="7.25" y="12.5" width="3.5" height="3.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="12.5" y="12.5" width="3.5" height="3.5" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <line x1="2" y1="6.5" x2="16" y2="6.5" stroke="currentColor" strokeWidth="1.5" />
                <line x1="2" y1="14.5" x2="16" y2="14.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="3.5" y="2.5" width="3" height="4" stroke="currentColor" strokeWidth="1.35" />
                <rect x="8.5" y="2.5" width="3" height="4" stroke="currentColor" strokeWidth="1.35" />
                <rect x="6" y="10.5" width="3" height="4" stroke="currentColor" strokeWidth="1.35" />
                <rect x="11.5" y="10.5" width="3" height="4" stroke="currentColor" strokeWidth="1.35" />
              </svg>
            )}
          </button>

          <button
            type="button"
            className="topbar-lamp-btn"
            onClick={onOpenStatusDrawer}
            aria-label="Modal Channel & Ledger"
            title={hasAlert ? "ALERT" : "STATUS"}
          >
            <span className={`lamp-dot ${ledTone}`} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
