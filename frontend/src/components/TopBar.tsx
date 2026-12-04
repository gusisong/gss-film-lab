import { Activity, Film } from "lucide-react";
import { ModalStatusResponse, StorageStatusResponse } from "../types/api";

export type AppRoute = "rolls" | "status";

interface TopBarProps {
  activeRoute: AppRoute;
  isDemoMode: boolean;
  modalStatus: ModalStatusResponse | null;
  storageStatus: StorageStatusResponse | null;
  onNavigate: (route: AppRoute) => void;
}

export function TopBar({
  activeRoute,
  isDemoMode,
  modalStatus,
  storageStatus,
  onNavigate,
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

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <button
          type="button"
          className="brand-link"
          onClick={() => onNavigate("rolls")}
        >
          <img src="/icon-rangefinder.svg" alt="Film Lab" className="brand-mark" />
          <span className="brand-title">Film Lab</span>
          {isDemoMode && <span className="demo-pill">DEMO</span>}
        </button>

        <nav className="nav-tabs" aria-label="主导航">
          <button
            type="button"
            className={`nav-tab ${activeRoute === "rolls" ? "active" : ""}`}
            onClick={() => onNavigate("rolls")}
          >
            <Film size={14} />
            <span>片库</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${activeRoute === "status" ? "active" : ""}`}
            onClick={() => onNavigate("status")}
            title={hasAlert ? "存在通道或存储告警" : "暗房通道与账本状态"}
          >
            <Activity size={14} />
            <span>状态</span>
            <span className={`lamp-dot ${ledTone}`} aria-hidden="true" />
          </button>
        </nav>
      </div>
    </header>
  );
}
