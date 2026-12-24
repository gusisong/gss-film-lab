import { ModalStatusResponse, StorageStatusResponse } from "../types/api";
import { IconCabinetShelf, IconShadowboxGrid, IconShellDisplayToggle } from "./icons/EtchedIcons";

export type HomeViewMode = "shelf" | "shadowbox";
export type ShadowboxDisplayMode = "shells" | "labels";

interface TopBarProps {
  homeView: HomeViewMode;
  shadowboxDisplayMode?: ShadowboxDisplayMode;
  hasPeeledShells?: boolean;
  isDemoMode: boolean;
  modalStatus: ModalStatusResponse | null;
  storageStatus: StorageStatusResponse | null;
  onToggleHomeView: () => void;
  onToggleShadowboxDisplayMode?: () => void;
  onOpenStatusDrawer: () => void;
}

export function TopBar({
  homeView,
  shadowboxDisplayMode = "shells",
  hasPeeledShells = false,
  isDemoMode,
  modalStatus,
  storageStatus,
  onToggleHomeView,
  onToggleShadowboxDisplayMode,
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
    const cabinetScroll = document.querySelector<HTMLElement>(".dry-cabinet-scroll");
    if (cabinetScroll) {
      cabinetScroll.scrollTo({ top: 0, behavior: "smooth" });
    }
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
          {homeView === "shadowbox" && hasPeeledShells && onToggleShadowboxDisplayMode && (
            <button
              type="button"
              className="topbar-icon-btn"
              style={
                shadowboxDisplayMode === "labels"
                  ? { color: "var(--accent-safelight-bright)" }
                  : undefined
              }
              onClick={onToggleShadowboxDisplayMode}
              aria-label={
                shadowboxDisplayMode === "shells"
                  ? "Show cinema labels in Shadowbox"
                  : "Show peeled donor shells in Shadowbox"
              }
              title={shadowboxDisplayMode === "shells" ? "SHELLS" : "LABELS"}
            >
              <IconShellDisplayToggle
                size={18}
                showingLabels={shadowboxDisplayMode === "labels"}
              />
            </button>
          )}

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
              <IconShadowboxGrid size={18} />
            ) : (
              <IconCabinetShelf size={18} />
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
