import { useRef } from "react";
import { ModalStatusResponse, StorageStatusResponse } from "../types/api";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { IconShellDisplayToggle } from "./icons/EtchedIcons";
import { OfflineBadgeMode, OfflineModeBadge } from "./offline/OfflineModeBadge";

export type HomeViewMode = "shelf" | "shadowbox";
export type ShadowboxDisplayMode = "shells" | "labels";

interface TopBarProps {
  homeView: HomeViewMode;
  shadowboxDisplayMode?: ShadowboxDisplayMode;
  hasPeeledShells?: boolean;
  isDemoMode: boolean;
  modalStatus: ModalStatusResponse | null;
  storageStatus: StorageStatusResponse | null;
  offlineBadgeMode?: OfflineBadgeMode;
  pendingSyncCount?: number;
  isOnline?: boolean;
  transferProgress?: { done: number; total: number } | null;
  onToggleHomeView: () => void;
  onToggleShadowboxDisplayMode?: () => void;
  onOpenStatusDrawer: () => void;
  onOpenSyncDock?: () => void;
  onOpenOfflineSettings?: () => void;
}

export function TopBar({
  homeView,
  shadowboxDisplayMode = "shells",
  hasPeeledShells = false,
  isDemoMode,
  modalStatus,
  storageStatus,
  offlineBadgeMode = "cloud",
  pendingSyncCount = 0,
  isOnline = true,
  transferProgress = null,
  onToggleHomeView,
  onToggleShadowboxDisplayMode,
  onOpenStatusDrawer,
  onOpenSyncDock,
  onOpenOfflineSettings,
}: TopBarProps) {
  const depthTrackTouchXRef = useRef<number | null>(null);
  const suppressTrackClickRef = useRef(false);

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

  const triggerToggle = () => {
    playMechanicalSound("detent");
    onToggleHomeView();
  };

  return (
    <header className="topbar">
      <div className="topbar-inner topbar-inner-spatial">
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

        {/* Centered Spatial Depth Micro-Track: tap or horizontal swipe shifts Z-axis view */}
        <button
          type="button"
          className={`topbar-depth-track ${homeView === "shadowbox" ? "is-shadowbox" : "is-shelf"}`}
          data-testid="topbar-depth-track"
          onTouchStart={(e) => {
            if (e.touches.length === 1) {
              depthTrackTouchXRef.current = e.touches[0].clientX;
              suppressTrackClickRef.current = false;
            }
          }}
          onTouchEnd={(e) => {
            const startX = depthTrackTouchXRef.current;
            depthTrackTouchXRef.current = null;
            if (startX === null || e.changedTouches.length !== 1) return;
            const dx = e.changedTouches[0].clientX - startX;
            if (Math.abs(dx) >= 18) {
              suppressTrackClickRef.current = true;
              if (dx > 0 && homeView === "shelf") triggerToggle();
              else if (dx < 0 && homeView === "shadowbox") triggerToggle();
            }
          }}
          onClick={() => {
            if (suppressTrackClickRef.current) {
              suppressTrackClickRef.current = false;
              return;
            }
            triggerToggle();
          }}
          aria-label={
            homeView === "shelf"
              ? "Switch to Collector Shadowbox"
              : "Switch to Dry Cabinet"
          }
          title={homeView === "shelf" ? "SHADOWBOX" : "DRY CABINET"}
        >
          <span className="depth-track-rail" aria-hidden="true">
            <span className="depth-track-tick is-shelf" />
            <span className="depth-track-tick is-shadowbox" />
            <span className="depth-track-indicator" />
          </span>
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

          {homeView === "shelf" && (
            <>
              {(!isOnline || pendingSyncCount > 0 || offlineBadgeMode === "packing") && (
                <button
                  type="button"
                  className="topbar-offline-btn"
                  data-testid="topbar-offline-badge"
                  onClick={() => {
                    playMechanicalSound("detent");
                    if (pendingSyncCount > 0 && onOpenSyncDock) {
                      onOpenSyncDock();
                    } else if (onOpenOfflineSettings) {
                      onOpenOfflineSettings();
                    } else {
                      onOpenStatusDrawer();
                    }
                  }}
                  aria-label={
                    pendingSyncCount > 0
                      ? `${pendingSyncCount} pending changes — Open Sync Dock`
                      : !isOnline
                        ? "Offline mode — Open Local Settings"
                        : "Syncing data"
                  }
                  title={
                    pendingSyncCount > 0
                      ? `SYNC ${pendingSyncCount}`
                      : !isOnline
                        ? "OFFLINE"
                        : "SYNCING"
                  }
                >
                  <OfflineModeBadge
                    variant="glyph"
                    size={15}
                    mode={
                      pendingSyncCount > 0
                        ? "sync"
                        : !isOnline
                          ? "offline"
                          : "packing"
                    }
                    count={pendingSyncCount}
                  />
                </button>
              )}
              <button
                type="button"
                className="topbar-lamp-btn"
                data-testid="topbar-status-lamp"
                onClick={onOpenStatusDrawer}
                aria-label="Lab Settings & Status"
                title={hasAlert ? "ALERT" : "STATUS"}
              >
                <span className={`lamp-dot ${ledTone}`} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>
      {transferProgress && transferProgress.total > 0 && (
        <div className="topbar-transfer-rail" aria-hidden="true">
          <span
            className="topbar-transfer-fill"
            style={{
              transform: `scaleX(${Math.max(
                0.03,
                Math.min(1, transferProgress.done / transferProgress.total)
              )})`,
            }}
          />
        </div>
      )}
    </header>
  );
}
