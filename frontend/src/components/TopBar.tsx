import { Activity, Film, HardDrive } from "lucide-react";
import { ModalStatusResponse, StorageStatusResponse } from "../types/api";

export type AppRoute = "rolls" | "status";

interface TopBarProps {
  activeRoute: AppRoute;
  isDemoMode: boolean;
  modalStatus: ModalStatusResponse | null;
  storageStatus: StorageStatusResponse | null;
  onNavigate: (route: AppRoute) => void;
}

const STATE_LABELS: Record<string, string> = {
  ready: "Ready",
  active: "Active",
  degraded: "Degraded",
  halted: "Halted",
};

export function TopBar({
  activeRoute,
  isDemoMode,
  modalStatus,
  storageStatus,
  onNavigate,
}: TopBarProps) {
  const health = modalStatus?.health_state ?? "ready";
  const label = STATE_LABELS[health] ?? "Ready";

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand-group">
          <button
            type="button"
            onClick={() => onNavigate("rolls")}
            style={{ display: "flex", alignItems: "center", gap: "10px" }}
          >
            <img src="/icon-rangefinder.svg" alt="Film Lab" className="brand-mark" />
            <span className="brand-title">
              Film Lab
              {isDemoMode && <span className="demo-pill">DEMO</span>}
            </span>
          </button>

          <nav className="nav-tabs" aria-label="Primary Navigation">
            <button
              type="button"
              className={`nav-tab ${activeRoute === "rolls" ? "active" : ""}`}
              onClick={() => onNavigate("rolls")}
            >
              <Film size={14} />
              胶卷架
            </button>
            <button
              type="button"
              className={`nav-tab ${activeRoute === "status" ? "active" : ""}`}
              onClick={() => onNavigate("status")}
            >
              <Activity size={14} />
              通道与账本
            </button>
          </nav>
        </div>

        <div className="telemetry-strip">
          <button
            type="button"
            className="lamp-pill"
            onClick={() => onNavigate("status")}
            title="点击查看 Modal 四态通道与预算详情"
          >
            <span className={`lamp-dot ${health}`} />
            <span className="mono">Modal · {label}</span>
            {modalStatus && modalStatus.active_containers > 0 && (
              <span className="mono" style={{ color: "var(--accent-safelight-bright)" }}>
                ({modalStatus.active_containers}/{modalStatus.max_containers})
              </span>
            )}
            {modalStatus && (
              <span className="mono" style={{ color: "var(--text-muted)" }}>
                ${modalStatus.calibrated_used_usd.toFixed(2)}/${modalStatus.monthly_budget_usd.toFixed(0)}
              </span>
            )}
          </button>

          {storageStatus && (
            <div
              className="lamp-pill"
              title={`mac-server ${storageStatus.data_root} 磁盘水位（低于 ${storageStatus.min_free_gb} GiB 熔断）`}
            >
              <HardDrive size={13} />
              <span className="mono">{storageStatus.free_gb.toFixed(1)} GiB</span>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
