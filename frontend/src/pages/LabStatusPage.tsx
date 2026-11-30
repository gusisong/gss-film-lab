import { FormEvent, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ExternalLink,
  HardDrive,
  ShieldCheck,
  Unlock,
} from "lucide-react";
import { ModalStatusResponse, StorageStatusResponse } from "../types/api";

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
    title: "方案 A · 旁轴框线",
    file: "/icon-rangefinder.svg",
    note: "哑光炭黑 + Leica 35mm 明亮框线 + 琥珀黄斑叠影",
  },
  {
    id: "B",
    title: "方案 B · 135 胶卷暗盒",
    file: "/icon-canister.svg",
    note: "立体暗盒轮廓 + 暖金感光标签 + 红蜡笔斜划点缀",
  },
  {
    id: "C",
    title: "方案 C · 10x 放大镜",
    file: "/icon-loupe.svg",
    note: "暗房滚花 Loupe 镜筒 + 安全灯琥珀折射光晕",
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
        <div>
          <h1 className="page-title">通道健康、账本与宿主机护栏</h1>
          <p className="page-subtitle">
            零定时心跳探活 · 仅手动点击「测试通道」执行极轻无 GPU 探活路由
          </p>
        </div>

        <a
          href="https://modal.com/settings/gusisong/usage"
          target="_blank"
          rel="noreferrer"
          className="btn btn-sm"
        >
          Modal Billing Dashboard
          <ExternalLink size={13} />
        </a>
      </div>

      {modalStatus.halted_90_triggered && !modalStatus.circuit_breaker_unlocked && (
        <div className="alert-banner halted">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <AlertTriangle size={16} />
            <span>
              已触发 90%（$27.00）软件熔断，新渲染请求已暂停。核对 Modal 官方账单确认余量后可手动解锁。
            </span>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void onUnlock()}>
            <Unlock size={13} />
            知情解锁队列
          </button>
        </div>
      )}

      {modalStatus.warn_80_triggered && !modalStatus.halted_90_triggered && (
        <div className="alert-banner warn">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <AlertTriangle size={16} />
            <span>本月估算算力已超过 80%（$24.00）预警线，请注意出片频率。</span>
          </div>
        </div>
      )}

      <div className="status-grid">
        {/* Card 1: 4-State Mechanical Lamp & Manual Probe */}
        <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600 }}>
              <Activity size={16} />
              Modal 通道四态灯
            </div>
            <span className="lamp-pill">
              <span className={`lamp-dot ${modalStatus.health_state}`} />
              <span className="mono">{modalStatus.health_state.toUpperCase()}</span>
            </span>
          </div>

          <div
            className="mono"
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "10px",
              fontSize: "12px",
              color: "var(--text-secondary)",
            }}
          >
            <div>
              当前并发：{modalStatus.active_containers} / {modalStatus.max_containers}
            </div>
            <div>保活窗口：20s（防烧钱锁定）</div>
            <div>
              最近探活延迟：
              {modalStatus.last_probe_latency_ms !== null
                ? `${modalStatus.last_probe_latency_ms} ms`
                : "未触发"}
            </div>
            <div>
              最近任务耗时：
              {modalStatus.last_telemetry
                ? `${modalStatus.last_telemetry.compute_seconds.toFixed(2)}s (${modalStatus.last_telemetry.output_mode})`
                : "暂无"}
            </div>
          </div>

          <div style={{ display: "flex", gap: "8px", marginTop: "auto" }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={probing}
              onClick={() => void handleProbe()}
            >
              <ShieldCheck size={14} />
              {probing ? "探活中（无 GPU）..." : "测试通道（手动探活）"}
            </button>
          </div>
        </div>

        {/* Card 2: Monthly $30 Budget Ledger & 80%/90% Guardrails */}
        <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span style={{ fontWeight: 600 }}>
              本月额度账本（{modalStatus.billing_month} UTC）
            </span>
            <span className="mono" style={{ fontSize: "16px", fontWeight: 600 }}>
              ${modalStatus.calibrated_used_usd.toFixed(2)} / $
              {modalStatus.monthly_budget_usd.toFixed(2)}
            </span>
          </div>

          <div className="budget-bar-track" aria-label="Monthly Modal Budget Usage">
            <div
              className="budget-bar-fill"
              style={{ width: `${usedPct}%`, background: barColor }}
            />
            <div className="budget-marker" style={{ left: "80%" }} title="80% ($24) 预警" />
            <div className="budget-marker" style={{ left: "90%" }} title="90% ($27) 熔断" />
          </div>

          <div
            className="mono"
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: "12px",
              color: "var(--text-secondary)",
            }}
          >
            <span>小样 {modalStatus.contact_count_month} 张 · 终稿 {modalStatus.print_count_month} 张</span>
            <span>剩余 ${modalStatus.remaining_usd.toFixed(2)}</span>
          </div>

          <form
            onSubmit={(e) => void handleCalibrateSubmit(e)}
            style={{ display: "flex", gap: "8px", alignItems: "center" }}
          >
            <input
              type="number"
              step="0.01"
              min="0"
              className="text-input mono"
              style={{ maxWidth: "150px" }}
              value={calibrateInput}
              onChange={(e) => setCalibrateInput(e.target.value)}
              aria-label="手动校准官方账单已用金额"
            />
            <button type="submit" className="btn btn-sm">
              校准官方账单（$）
            </button>
          </form>

          {isDemoMode && onSimulateBudget && (
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void onSimulateBudget(0.82)}
              >
                演示 80% 预警
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => void onSimulateBudget(0.92)}
              >
                演示 90% 熔断
              </button>
            </div>
          )}
        </div>

        {/* Card 3: mac-server Storage Guard */}
        <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600 }}>
            <HardDrive size={16} />
            mac-server 冷备盘水位护栏
          </div>
          <div className="mono" style={{ fontSize: "20px", fontWeight: 600 }}>
            {storageStatus.free_gb.toFixed(1)} GiB 可用
            <span style={{ fontSize: "12px", color: "var(--text-muted)", marginLeft: "8px" }}>
              / {storageStatus.total_gb.toFixed(1)} GiB
            </span>
          </div>
          <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
            挂载路径 <code className="mono">{storageStatus.data_root}</code> · 低于{" "}
            <span className="mono">{storageStatus.min_free_gb} GiB</span> 时自动返回{" "}
            <code className="mono">507</code> 拒绝入库，保护同机 Immich / Jellyfin / qBittorrent。
          </div>
        </div>
      </div>

      {/* Stage 2 Early Preview: 3 PWA Desktop Icon Drafts */}
      <div className="panel" style={{ marginTop: "var(--space-6)" }}>
        <div style={{ marginBottom: "var(--space-4)" }}>
          <h2 style={{ margin: 0, fontSize: "16px" }}>
            iOS / iPadOS 主屏幕图标草案选型（短名称：Film Lab）
          </h2>
          <p style={{ margin: "4px 0 0", fontSize: "12px", color: "var(--text-secondary)" }}>
            提前供你感受 3 套不同暗房/旁轴气质的桌面图标方案，点击可选中收藏。
          </p>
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
              <span style={{ fontSize: "12px", fontWeight: 600 }}>Film Lab</span>
              <span style={{ fontSize: "13px", color: "var(--accent-safelight-bright)" }}>
                {draft.title}
              </span>
              <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{draft.note}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
