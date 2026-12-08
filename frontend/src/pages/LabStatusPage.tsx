import { FormEvent, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ExternalLink,
  HardDrive,
  ShieldCheck,
  Unlock,
  Volume2,
  VolumeX,
} from "lucide-react";
import { ModalStatusResponse, StorageStatusResponse } from "../types/api";
import {
  isMechanicalSoundEnabled,
  playMechanicalSound,
  setMechanicalSoundEnabled,
} from "../utils/mechanicalAudio";

interface LabStatusPageProps {
  modalStatus: ModalStatusResponse;
  storageStatus: StorageStatusResponse;
  isDemoMode: boolean;
  onProbe: () => Promise<void>;
  onCalibrate: (officialUsedUsd: number) => Promise<void>;
  onUnlock: () => Promise<void>;
  onSimulateBudget?: (ratio: 0.82 | 0.92) => Promise<void>;
}

const ICON_DRAFTS = [
  {
    id: "A",
    title: "方案 A · 旁轴框线（默认）",
    file: "/icon-rangefinder.svg",
    note: "哑光黑铝底 · 3:2 横向 35mm 亮线取景框 · 琥珀黄斑",
  },
  {
    id: "B",
    title: "方案 B · 正俯视暗盒",
    file: "/icon-canister.svg",
    note: "正俯视同心枪灰圆盖 · 黑色轴心 · 琥珀片头折角",
  },
  {
    id: "C",
    title: "方案 C · 10× 观片放大镜",
    file: "/icon-loupe.svg",
    note: "磨砂金属镜环 · D50 微光 · 35mm 齿孔底片",
  },
];

export function LabStatusPage({
  modalStatus,
  storageStatus,
  isDemoMode,
  onProbe,
  onCalibrate,
  onUnlock,
  onSimulateBudget,
}: LabStatusPageProps) {
  const [probing, setProbing] = useState(false);
  const [calibrateInput, setCalibrateInput] = useState(
    modalStatus.calibrated_used_usd.toFixed(2)
  );
  const [selectedIcon, setSelectedIcon] = useState("A");
  const [mechSoundOn, setMechSoundOn] = useState<boolean>(() => isMechanicalSoundEnabled());

  const toggleMechSound = () => {
    const next = !mechSoundOn;
    setMechSoundOn(next);
    setMechanicalSoundEnabled(next);
    if (next) playMechanicalSound("switch");
  };

  const usedRatio = Math.min(
    1,
    modalStatus.calibrated_used_usd / Math.max(0.01, modalStatus.monthly_budget_usd)
  );
  const usedPct = +(usedRatio * 100).toFixed(1);

  const barColor =
    usedRatio >= 0.9
      ? "var(--state-halted)"
      : usedRatio >= 0.8
        ? "var(--accent-safelight)"
        : "var(--state-ready)";

  const handleProbe = async () => {
    setProbing(true);
    try {
      await onProbe();
    } finally {
      setProbing(false);
    }
  };

  const handleCalibrateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const val = Number(calibrateInput);
    if (Number.isFinite(val) && val >= 0) {
      await onCalibrate(val);
    }
  };

  return (
    <section>
      <div className="page-header">
        <h1 className="page-title">通道与账本</h1>
        <a
          href={modalStatus.billing_dashboard_url || "https://modal.com/settings/usage"}
          target="_blank"
          rel="noreferrer"
          className="btn btn-sm"
        >
          <span>Modal 账单</span>
          <ExternalLink size={13} />
        </a>
      </div>

      {modalStatus.halted_90_triggered && !modalStatus.circuit_breaker_unlocked && (
        <div className="alert-banner halted">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <AlertTriangle size={16} />
            <span>已触发 90%（$27.00）预算熔断，新渲染已暂停。</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void onUnlock()}>
            <Unlock size={13} />
            <span>解锁队列</span>
          </button>
        </div>
      )}

      {modalStatus.warn_80_triggered && !modalStatus.halted_90_triggered && (
        <div className="alert-banner warn">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <AlertTriangle size={16} />
            <span>本月估算额度已超过 80%（$24.00）预警线。</span>
          </div>
        </div>
      )}

      <div className="status-grid">
        {/* Card 1: Modal Endpoint Health */}
        <div className="panel status-card">
          <div className="status-card-head">
            <div className="status-card-title">
              <Activity size={15} />
              <span>云端算力通道</span>
            </div>
            <span className="lamp-pill">
              <span className={`lamp-dot ${modalStatus.health_state}`} />
              <span className="mono">{modalStatus.health_state.toUpperCase()}</span>
            </span>
          </div>

          <div className="status-kv-list mono">
            <div className="status-kv">
              <span>并发容器</span>
              <span>
                {modalStatus.active_containers} / {modalStatus.max_containers}
              </span>
            </div>
            <div className="status-kv">
              <span>保活窗口</span>
              <span>20s</span>
            </div>
            <div className="status-kv">
              <span>最近探活</span>
              <span>
                {modalStatus.last_probe_latency_ms !== null
                  ? `${modalStatus.last_probe_latency_ms.toFixed(0)} ms`
                  : "未触发"}
              </span>
            </div>
            <div className="status-kv">
              <span>最近算力</span>
              <span>
                {modalStatus.last_telemetry
                  ? `${modalStatus.last_telemetry.compute_seconds.toFixed(2)}s · ${modalStatus.last_telemetry.output_mode}`
                  : "暂无"}
              </span>
            </div>
          </div>

          <div style={{ marginTop: "auto" }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={probing}
              onClick={() => void handleProbe()}
            >
              <ShieldCheck size={14} />
              <span>{probing ? "探活中..." : "测试通道"}</span>
            </button>
          </div>
        </div>

        {/* Card 2: Monthly $30 Budget Ledger */}
        <div className="panel status-card">
          <div className="status-card-head">
            <span className="status-card-title">本月额度（{modalStatus.billing_month}）</span>
            <span className="mono status-budget-num">
              ${modalStatus.calibrated_used_usd.toFixed(2)} / ${modalStatus.monthly_budget_usd.toFixed(0)}
            </span>
          </div>

          <div className="budget-bar-track" aria-label="Monthly Modal Budget Usage">
            <div
              className="budget-bar-fill"
              style={{ width: `${usedPct}%`, background: barColor }}
            />
            <div className="budget-marker" style={{ left: "80%" }} title="80% 预警" />
            <div className="budget-marker" style={{ left: "90%" }} title="90% 熔断" />
          </div>

          <div className="status-kv-list mono">
            <div className="status-kv">
              <span>本月出片</span>
              <span>
                小样 {modalStatus.contact_count_month} · 终稿 {modalStatus.print_count_month}
              </span>
            </div>
            <div className="status-kv">
              <span>剩余额度</span>
              <span>${modalStatus.remaining_usd.toFixed(2)}</span>
            </div>
          </div>

          <form onSubmit={(e) => void handleCalibrateSubmit(e)} className="status-calibrate-row">
            <input
              type="number"
              step="0.01"
              min="0"
              className="text-input mono"
              style={{ width: "110px" }}
              value={calibrateInput}
              onChange={(e) => setCalibrateInput(e.target.value)}
              aria-label="校准官方已用金额"
            />
            <button type="submit" className="btn btn-sm">
              校准账单
            </button>
          </form>

          {isDemoMode && onSimulateBudget && (
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void onSimulateBudget(0.82)}
              >
                演示 80%
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => void onSimulateBudget(0.92)}
              >
                演示 90%
              </button>
            </div>
          )}
        </div>

        {/* Card 3: mac-server Storage Guard */}
        <div className="panel status-card">
          <div className="status-card-head">
            <div className="status-card-title">
              <HardDrive size={15} />
              <span>冷备盘水位</span>
            </div>
            <span className="mono status-budget-num">
              {storageStatus.free_gb.toFixed(1)} GiB
            </span>
          </div>
          <div className="status-kv-list mono">
            <div className="status-kv">
              <span>磁盘总量</span>
              <span>{storageStatus.total_gb.toFixed(1)} GiB</span>
            </div>
            <div className="status-kv">
              <span>熔断阈值</span>
              <span>&lt; {storageStatus.min_free_gb} GiB (HTTP 507)</span>
            </div>
            <div className="status-kv">
              <span>数据目录</span>
              <span>{storageStatus.data_root}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Mechanical Micro-Sound Preference */}
      <div className="panel status-pref-row" style={{ marginTop: "var(--space-4)" }}>
        <div className="status-card-head">
          <div className="status-card-title">
            {mechSoundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <span>机械微声反馈</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={mechSoundOn}
            className={`btn btn-sm mono ${mechSoundOn ? "btn-primary" : ""}`}
            onClick={toggleMechSound}
          >
            {mechSoundOn ? "已开启" : "已静音"}
          </button>
        </div>
        <p className="status-pref-note">
          滚珠拨轮跨档、下拉装卷锁止与实体按键击发时输出极轻 Web Audio 机械脉冲（默认开启，遵循静音拨片）。
        </p>
      </div>

      {/* PWA Desktop Icon Reference (Dev-only) */}
      {import.meta.env.DEV && (
        <div className="panel" style={{ marginTop: "var(--space-5)" }}>
          <div style={{ marginBottom: "var(--space-3)" }}>
            <h2 style={{ margin: 0, fontSize: "15px" }}>桌面图标方案预览（Film Lab）</h2>
          </div>

          <div className="icon-preview-grid">
            {ICON_DRAFTS.map((draft) => (
              <button
                key={draft.id}
                type="button"
                className="icon-draft-card"
                onClick={() => setSelectedIcon(draft.id)}
                style={{
                  borderColor:
                    selectedIcon === draft.id ? "var(--accent-safelight)" : "var(--border-subtle)",
                }}
              >
                <img src={draft.file} alt={draft.title} className="icon-squircle" />
                <span style={{ fontSize: "13px", color: "var(--accent-safelight-bright)" }}>
                  {draft.title}
                </span>
                <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{draft.note}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
