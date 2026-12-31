import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bell,
  BellOff,
  HardDrive,
  Layers,
  RefreshCw,
  Send,
  ShieldCheck,
  Unlock,
  Volume2,
  VolumeX,
} from "lucide-react";
import { filmLabApi } from "../api/client";
import { LocalEnginePanel } from "../components/LocalEnginePanel";
import { SegmentedSwitch } from "../components/ui";
import { localDarkroomEngine } from "../engine/localDarkroomEngine";
import {
  Prefetch24mpMode,
  get24mpPrefetchMode,
  isWeakNetworkFor24mp,
  set24mpPrefetchMode,
  subscribe24mpPrefetchMode,
} from "../utils/imagePreload";
import {
  GyroPermissionState,
  getGyroPermissionState,
  isGyroPerspectiveEnabled,
  isGyroSupported,
  requestGyroPermissionFromGesture,
  setGyroPerspectiveEnabled,
  subscribeGyroPrefChange,
} from "../utils/gyroscope";
import {
  HdrConfig,
  ImmichStatusResponse,
  ModalStatusResponse,
  PushEventKey,
  PushEventPreferences,
  PushSubscriptionStatusResponse,
  StorageStatusResponse,
} from "../types/api";
import {
  isMechanicalSoundEnabled,
  playMechanicalSound,
  setMechanicalSoundEnabled,
} from "../utils/mechanicalAudio";
import {
  detectDeviceLabel,
  getCurrentPushSubscription,
  getNotificationPermission,
  isIosDevice,
  isStandalonePwa,
  isWebPushSupported,
  subscribeDevicePush,
  unsubscribeDevicePush,
} from "../utils/pushNotifications";

const DEFAULT_PUSH_PREFS: PushEventPreferences = {
  roll_develop: true,
  roll_print: true,
  frame_print: true,
  ai_note: true,
  test_strip: true,
  system_alert: true,
};

export type LabStatusTab = "local" | "cloud" | "prefs";

const PUSH_EVENT_ITEMS: Array<{ key: PushEventKey; code: string; desc: string }> = [
  { key: "roll_print", code: "24M PRINT", desc: "整卷批量 24MP 精冲完成" },
  { key: "frame_print", code: "SINGLE 24M", desc: "单张 24MP 放大精冲完成" },
  { key: "ai_note", code: "PRINTER'S NOTE", desc: "AI 暗房阅卷手记完成" },
  { key: "system_alert", code: "ALERT / HALT", desc: "预算 80%/90% 熔断与异常告警" },
];

interface LabStatusPageProps {
  activeTab?: LabStatusTab;
  modalStatus: ModalStatusResponse;
  storageStatus: StorageStatusResponse;
  isDemoMode: boolean;
  onProbe: () => Promise<void>;
  onCalibrate: (officialUsedUsd: number) => Promise<void>;
  onUnlock: () => Promise<void>;
  onSimulateBudget?: (ratio: 0.82 | 0.92) => Promise<void>;
}

export function LabStatusPage({
  activeTab = "cloud",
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
  const [mechSoundOn, setMechSoundOn] = useState<boolean>(() => isMechanicalSoundEnabled());
  const [gyroOn, setGyroOn] = useState<boolean>(() => isGyroPerspectiveEnabled());
  const [gyroPerm, setGyroPerm] = useState<GyroPermissionState>(() => getGyroPermissionState());
  const [prefetch24mpMode, setPrefetch24mpModeState] = useState<Prefetch24mpMode>(() =>
    get24mpPrefetchMode()
  );
  const [weakNetDetected, setWeakNetDetected] = useState<boolean>(() => isWeakNetworkFor24mp());

  useEffect(() => {
    return subscribe24mpPrefetchMode(() => {
      setPrefetch24mpModeState(get24mpPrefetchMode());
      setWeakNetDetected(isWeakNetworkFor24mp());
    });
  }, []);

  const handlePrefetchModeChange = (next: Prefetch24mpMode) => {
    set24mpPrefetchMode(next);
    setPrefetch24mpModeState(next);
    playMechanicalSound("detent");
  };

  useEffect(() => {
    return subscribeGyroPrefChange(() => {
      setGyroOn(isGyroPerspectiveEnabled());
      setGyroPerm(getGyroPermissionState());
    });
  }, []);

  const toggleGyroPerspective = () => {
    const next = !gyroOn;
    setGyroPerspectiveEnabled(next);
    setGyroOn(next);
    playMechanicalSound("switch");
    if (next && isGyroSupported() && getGyroPermissionState() !== "granted") {
      void requestGyroPermissionFromGesture().then(() => {
        setGyroPerm(getGyroPermissionState());
      });
    }
  };
  const [pushLoading, setPushLoading] = useState(true);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushEndpoint, setPushEndpoint] = useState<string | null>(null);
  const [pushVapidKey, setPushVapidKey] = useState<string>("");
  const [pushServerEnabled, setPushServerEnabled] = useState(true);
  const [pushStatus, setPushStatus] = useState<PushSubscriptionStatusResponse>({
    subscribed: false,
    enabled: false,
    device_label: "",
    subscription_count: 0,
    preferences: DEFAULT_PUSH_PREFS,
    last_success_at: null,
    last_error: null,
  });
  const [pushNotice, setPushNotice] = useState<string | null>(null);
  const [immichStatus, setImmichStatus] = useState<ImmichStatusResponse | null>(null);
  const [immichLoading, setImmichLoading] = useState(false);
  const [immichBackfilling, setImmichBackfilling] = useState(false);
  const [immichNotice, setImmichNotice] = useState<string | null>(null);
  const [hdrConfig, setHdrConfig] = useState<HdrConfig>({
    hdr_specular_expand: 0.8,
    hdr_headroom_stops: 1.75,
    slide_hdr_output_default: true,
  });
  const [hdrSaving, setHdrSaving] = useState(false);
  const [hdrNotice, setHdrNotice] = useState<string | null>(null);

  const loadHdrConfig = useCallback(async () => {
    try {
      const cfg = await filmLabApi.getHdrConfig();
      setHdrConfig(cfg);
      localDarkroomEngine.setHdrOverrides(cfg);
    } catch {
      // Keep safe defaults (+0.8 EV) if endpoint is temporarily unavailable.
    }
  }, []);

  useEffect(() => {
    void loadHdrConfig();
  }, [loadHdrConfig]);

  const handleSaveHdrConfig = async (next: HdrConfig) => {
    setHdrSaving(true);
    setHdrNotice(null);
    try {
      const saved = await filmLabApi.updateHdrConfig(next);
      setHdrConfig(saved);
      localDarkroomEngine.setHdrOverrides(saved);
      playMechanicalSound("detent");
      setHdrNotice(
        `已保存：增益 +${saved.hdr_specular_expand.toFixed(1)} EV · 余量 ${saved.hdr_headroom_stops.toFixed(2)} 档 · 反转片默认 ${saved.slide_hdr_output_default ? "开启 HDR" : "SDR"}`
      );
    } catch (err) {
      setHdrNotice(err instanceof Error ? err.message : "保存 HDR 配置失败");
    } finally {
      setHdrSaving(false);
    }
  };

  const loadImmichStatus = useCallback(async () => {
    setImmichLoading(true);
    try {
      const st = await filmLabApi.getImmichStatus();
      setImmichStatus(st);
    } catch (err) {
      setImmichNotice(err instanceof Error ? err.message : "读取 Immich 状态失败");
    } finally {
      setImmichLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadImmichStatus();
  }, [loadImmichStatus]);

  const handleImmichBackfill = async () => {
    if (immichBackfilling) return;
    setImmichBackfilling(true);
    setImmichNotice(null);
    try {
      const res = await filmLabApi.triggerImmichBackfill();
      playMechanicalSound("timer_bell");
      setImmichNotice(
        `回填完成：共 ${res.total_frames} 张 · 已同步 ${res.synced_frames} · 堆叠 ${res.stacked_frames} · 未索引 ${res.skipped_unindexed}${res.errors > 0 ? ` · 异常 ${res.errors}` : ""}`
      );
    } catch (err) {
      setImmichNotice(err instanceof Error ? err.message : "回填失败");
    } finally {
      setImmichBackfilling(false);
    }
  };

  const loadPushState = useCallback(async () => {
    setPushLoading(true);
    try {
      const cfg = await filmLabApi.getPushConfig();
      setPushServerEnabled(cfg.enabled);
      setPushVapidKey(cfg.vapid_public_key);
      let endpoint: string | undefined;
      if (!isDemoMode && isWebPushSupported()) {
        const sub = await getCurrentPushSubscription();
        if (sub) {
          endpoint = sub.endpoint;
          setPushEndpoint(sub.endpoint);
        } else {
          setPushEndpoint(null);
        }
      }
      const st = await filmLabApi.getPushStatus(endpoint);
      setPushStatus(st);
    } catch (err) {
      setPushNotice(err instanceof Error ? err.message : "读取推送配置失败");
    } finally {
      setPushLoading(false);
    }
  }, [isDemoMode]);

  useEffect(() => {
    void loadPushState();
  }, [loadPushState]);

  const togglePushMaster = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushNotice(null);
    try {
      if (isDemoMode) {
        const nextEnabled = !pushStatus.enabled;
        const st = await filmLabApi.updatePushPreferences({
          enabled: nextEnabled,
          preferences: pushStatus.preferences,
        });
        setPushStatus(st);
        playMechanicalSound(nextEnabled ? "switch" : "detent");
        setPushNotice(nextEnabled ? "演示模式：已开启锁屏推送" : "演示模式：已关闭锁屏推送");
        return;
      }

      if (!pushServerEnabled) {
        setPushNotice("后端未启用 Web Push（PUSH_ENABLED=false）。");
        return;
      }

      if (pushStatus.enabled && pushEndpoint) {
        const unsubEndpoint = await unsubscribeDevicePush();
        if (unsubEndpoint) {
          await filmLabApi.deletePushSubscription(unsubEndpoint);
        }
        setPushEndpoint(null);
        const st = await filmLabApi.getPushStatus();
        setPushStatus(st);
        playMechanicalSound("detent");
        setPushNotice("已关闭本机推送订阅。");
        return;
      }

      if (!pushVapidKey) {
        setPushNotice("缺少 VAPID 公钥，请刷新重试。");
        return;
      }

      const sub = await subscribeDevicePush(pushVapidKey);
      const json = sub.toJSON();
      const p256dh = json.keys?.p256dh ?? "";
      const auth = json.keys?.auth ?? "";
      if (!p256dh || !auth) {
        throw new Error("未能读取设备推送密钥，请重试。");
      }
      const st = await filmLabApi.savePushSubscription({
        endpoint: sub.endpoint,
        keys: { p256dh, auth },
        device_label: detectDeviceLabel(),
        user_agent: navigator.userAgent || "",
        enabled: true,
        preferences: pushStatus.preferences,
      });
      setPushEndpoint(sub.endpoint);
      setPushStatus(st);
      playMechanicalSound("switch");
      setPushNotice("本机已订阅 iOS 锁屏推送。");
    } catch (err) {
      setPushNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setPushBusy(false);
    }
  };

  const togglePushEventPref = async (key: PushEventKey) => {
    const nextPrefs: PushEventPreferences = {
      ...pushStatus.preferences,
      [key]: !pushStatus.preferences[key],
    };
    setPushStatus((prev) => ({ ...prev, preferences: nextPrefs }));
    playMechanicalSound("detent");
    try {
      const st = await filmLabApi.updatePushPreferences({
        endpoint: pushEndpoint ?? undefined,
        preferences: nextPrefs,
      });
      setPushStatus(st);
    } catch (err) {
      setPushNotice(err instanceof Error ? err.message : "保存偏好失败");
    }
  };

  const handleSendTestPush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushNotice(null);
    try {
      const res = await filmLabApi.sendTestPush(pushEndpoint ?? undefined);
      if (res.delivered > 0) {
        playMechanicalSound("latch");
        setPushNotice(`测试推送已送达 ${res.delivered}/${res.attempted} 台设备。`);
      } else if (res.attempted === 0) {
        setPushNotice("当前没有已启用的订阅设备。");
      } else {
        setPushNotice(`推送失败：${res.errors[0] || "未知错误"}`);
      }
      const st = await filmLabApi.getPushStatus(pushEndpoint ?? undefined);
      setPushStatus(st);
    } catch (err) {
      setPushNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setPushBusy(false);
    }
  };

  const isIosNonStandalone = !isDemoMode && isIosDevice() && !isStandalonePwa();
  const notifPerm = isDemoMode ? "granted" : getNotificationPermission();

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
      {activeTab === "local" && <LocalEnginePanel isDemoMode={isDemoMode} />}

      {activeTab === "cloud" && (
        <>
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

      {/* Immich Gallery Sync Status & Backfill */}
      <div className="panel status-pref-row" style={{ marginTop: "var(--space-4)" }}>
        <div className="status-card-head">
          <div className="status-card-title">
            <Layers size={15} />
            <span>Immich 展墙联动</span>
          </div>
          <span
            className={`mono status-budget-num ${
              immichStatus?.sync_ready
                ? ""
                : immichStatus?.configured
                  ? "warn"
                  : ""
            }`}
          >
            {immichLoading && !immichStatus
              ? "检测中..."
              : !immichStatus?.configured
                ? "未配置"
                : immichStatus.sync_ready
                  ? `已就绪${immichStatus.server_version ? ` · ${immichStatus.server_version}` : ""}`
                  : !immichStatus.reachable
                    ? "不可达"
                    : `待补权限 (${immichStatus.missing_permissions.length})`}
          </span>
        </div>

        <div className="status-kv-list mono" style={{ marginTop: "8px" }}>
          <div className="status-kv">
            <span>外部库 ID</span>
            <span>{immichStatus?.library_id ?? "未识别"}</span>
          </div>
          <div className="status-kv">
            <span>共享相册绑定</span>
            <span>{immichStatus?.album_configured ? "已绑定" : "未配置"}</span>
          </div>
          {immichStatus?.reachable && (
            <div className="status-kv">
              <span>HDR Gain Map 支持</span>
              <span>
                {immichStatus.hdr_gainmap_supported
                  ? "原生支持 (v4.0+)"
                  : "当前版本不支持（建议升级至 Immich v4.0+）"}
              </span>
            </div>
          )}
          {immichStatus && immichStatus.missing_permissions.length > 0 && (
            <div className="status-kv" style={{ alignItems: "flex-start", gap: "8px" }}>
              <span style={{ flexShrink: 0 }}>缺失权限</span>
              <span style={{ textAlign: "right", wordBreak: "break-word" }}>
                {immichStatus.missing_permissions.join(", ")}
              </span>
            </div>
          )}
          {immichStatus?.error && (
            <div className="status-kv">
              <span>错误信息</span>
              <span style={{ textAlign: "right" }}>{immichStatus.error}</span>
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "10px" }}>
          <button
            type="button"
            className="btn btn-sm mono"
            disabled={immichLoading}
            onClick={() => void loadImmichStatus()}
          >
            <RefreshCw size={13} />
            <span>{immichLoading ? "检测中..." : "刷新状态"}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm mono btn-primary"
            disabled={immichBackfilling || !immichStatus?.configured || !immichStatus?.reachable}
            onClick={() => void handleImmichBackfill()}
          >
            <span>{immichBackfilling ? "回填中..." : "回填历史成片"}</span>
          </button>
        </div>

        {immichNotice && <div className="push-notice-line">{immichNotice}</div>}
      </div>
        </>
      )}

      {activeTab === "prefs" && (
        <>
      {/* Backend HDR Gain Configuration (not exposed in foreground darkroom) */}
      <div className="panel status-pref-row" style={{ marginTop: "var(--space-4)" }}>
        <div className="status-card-head">
          <div className="status-card-title">
            <Activity size={15} />
            <span>反转片 HDR 增益配置</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={hdrConfig.slide_hdr_output_default}
            className={`btn btn-sm mono ${hdrConfig.slide_hdr_output_default ? "btn-primary" : ""}`}
            disabled={hdrSaving}
            onClick={() =>
              setHdrConfig((prev) => ({
                ...prev,
                slide_hdr_output_default: !prev.slide_hdr_output_default,
              }))
            }
          >
            {hdrConfig.slide_hdr_output_default ? "反转片默认 HDR" : "反转片默认 SDR"}
          </button>
        </div>

        <p className="status-pref-note">
          控制 ISO 21496-1 Gain Map 高光增益与本机 WebGPU OLED EDR 预览甜点（默认 +0.8 EV）。仅在后台配置，不在前台暗房每次手动调节。
        </p>

        <div className="status-kv-list mono" style={{ marginTop: "10px", gap: "10px" }}>
          <label className="status-kv" style={{ gap: "12px", alignItems: "center" }}>
            <span style={{ flexShrink: 0 }}>高光增益 (EV)</span>
            <span style={{ display: "flex", alignItems: "center", gap: "8px", flex: 1, justifyContent: "flex-end" }}>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.1}
                value={hdrConfig.hdr_specular_expand}
                onChange={(e) =>
                  setHdrConfig((prev) => ({
                    ...prev,
                    hdr_specular_expand: Number(e.target.value),
                  }))
                }
                aria-label="HDR 高光增益"
                style={{ width: "140px" }}
              />
              <span style={{ minWidth: "56px", textAlign: "right" }}>
                +{hdrConfig.hdr_specular_expand.toFixed(1)} EV
              </span>
            </span>
          </label>
          <label className="status-kv" style={{ gap: "12px", alignItems: "center" }}>
            <span style={{ flexShrink: 0 }}>高光余量 (Stops)</span>
            <span style={{ display: "flex", alignItems: "center", gap: "8px", flex: 1, justifyContent: "flex-end" }}>
              <input
                type="range"
                min={0.5}
                max={3.0}
                step={0.05}
                value={hdrConfig.hdr_headroom_stops}
                onChange={(e) =>
                  setHdrConfig((prev) => ({
                    ...prev,
                    hdr_headroom_stops: Number(e.target.value),
                  }))
                }
                aria-label="HDR 高光余量"
                style={{ width: "140px" }}
              />
              <span style={{ minWidth: "56px", textAlign: "right" }}>
                {hdrConfig.hdr_headroom_stops.toFixed(2)}
              </span>
            </span>
          </label>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "10px", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-sm btn-primary mono"
            disabled={hdrSaving}
            onClick={() => void handleSaveHdrConfig(hdrConfig)}
          >
            <span>{hdrSaving ? "保存中..." : "保存 HDR 配置"}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm mono"
            disabled={hdrSaving}
            onClick={() =>
              setHdrConfig({
                hdr_specular_expand: 0.8,
                hdr_headroom_stops: 1.75,
                slide_hdr_output_default: true,
              })
            }
          >
            <span>恢复默认 (+0.8 EV)</span>
          </button>
        </div>

        {hdrNotice && <div className="push-notice-line">{hdrNotice}</div>}
      </div>

      {/* M4.1 24MP Weak-Network On-Demand Prefetch Preference */}
      <div className="panel status-pref-row" style={{ marginTop: "var(--space-4)" }}>
        <div className="status-card-head">
          <div className="status-card-title">
            <HardDrive size={15} />
            <span>24MP 弱网按需预拉</span>
          </div>
          <span className="mono status-budget-num">
            {weakNetDetected ? "弱网保护已激活" : "当前网络正常"}
          </span>
        </div>

        <div style={{ marginTop: "10px" }}>
          <SegmentedSwitch<Prefetch24mpMode>
            ariaLabel="24MP Prefetch Mode"
            size="md"
            fullWidth
            brassActive
            sound={false}
            value={prefetch24mpMode}
            onChange={handlePrefetchModeChange}
            options={[
              { id: "auto", label: "AUTO" },
              { id: "on", label: "ON" },
              { id: "off", label: "OFF" },
            ]}
          />
        </div>

        <p className="status-pref-note" style={{ marginTop: "10px" }}>
          {prefetch24mpMode === "auto"
            ? "智能自适应（默认）：高速网络流畅预拉邻帧 24MP；检测到慢网或省流时自动关闭邻帧预拉，翻片秒显 1200px，停留 0.65 秒或放大/保存时再按需拉取。"
            : prefetch24mpMode === "on"
              ? "始终预拉：无论当前网速，进入 1:1 监看层后立刻拉取当前帧并预拉相邻帧 24MP 原图。"
              : "严格按需省流：关闭一切 24MP 预拉，翻片秒显 1200px 渲染图；仅在双指/双击放大、点击 LOAD 24MP 或点击 SAVE 时拉取 24MP 原图。"}
        </p>
      </div>

      {/* Gyroscope Spatial Perspective Preference (M3.1 / M3.2) */}
      <div className="panel status-pref-row" style={{ marginTop: "var(--space-4)" }}>
        <div className="status-card-head">
          <div className="status-card-title">
            <Activity size={15} />
            <span>空间透视陀螺仪</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            {isGyroSupported() && gyroOn && gyroPerm !== "granted" && (
              <button
                type="button"
                className="btn btn-sm mono"
                onClick={() => {
                  playMechanicalSound("detent");
                  void requestGyroPermissionFromGesture().then(() => {
                    setGyroPerm(getGyroPermissionState());
                  });
                }}
              >
                授权
              </button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={gyroOn}
              className={`btn btn-sm mono ${gyroOn ? "btn-primary" : ""}`}
              onClick={toggleGyroPerspective}
            >
              {gyroOn ? "已开启" : "已关闭"}
            </button>
          </div>
        </div>
        <p className="status-pref-note">
          控制干燥箱多层空间视差（±11°）与 3D 反转片片夹微倾（±8°），基于帧间隔 dt 归一化适配 60Hz / 120Hz 屏幕。
          当前状态：
          {!isGyroSupported()
            ? " 当前设备不支持"
            : gyroPerm === "granted"
              ? " 已授权"
              : gyroPerm === "denied"
                ? " 已拒绝（可在系统设置中重新允许）"
                : " 待授权（点击开启或开柜门时请求）"}
          。
        </p>
      </div>

      {/* Mechanical Micro-Sound Preference */}
      <div className="panel status-pref-row">
        <div className="status-card-head">
          <div className="status-card-title">
            {mechSoundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <span>机械微声反馈</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <button
              type="button"
              className="btn btn-sm mono"
              disabled={!mechSoundOn}
              onClick={() => playMechanicalSound("timer_bell")}
              title="试听暗房定时器完成提示音"
            >
              试听
            </button>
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
        </div>
        <p className="status-pref-note">
          滚珠拨轮跨档、下拉装卷锁止与按键击发时输出极轻 Web Audio 机械脉冲；后台任务完成时响起暗房定时器轻叮（默认开启，遵循静音拨片）。
        </p>
      </div>

      {/* iOS PWA Web Push Preferences */}
      <div className="panel status-pref-row" style={{ marginTop: "var(--space-4)" }}>
        <div className="status-card-head">
          <div className="status-card-title">
            {pushStatus.enabled ? <Bell size={15} /> : <BellOff size={15} />}
            <span>iOS 后台推送通知</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={pushStatus.enabled}
            disabled={pushLoading || pushBusy || isIosNonStandalone}
            className={`btn btn-sm mono ${pushStatus.enabled ? "btn-primary" : ""}`}
            onClick={() => void togglePushMaster()}
          >
            {pushBusy ? "处理中..." : pushStatus.enabled ? "已开启" : "已关闭"}
          </button>
        </div>

        <p className="status-pref-note">
          {isIosNonStandalone
            ? "请先在 Safari 点击「分享 → 添加到主屏幕」，从桌面独立 PWA 打开后即可开启锁屏推送。"
            : notifPerm === "denied"
              ? "系统已拦截通知权限，请前往 iOS「设置 → 通知 → Film Lab」重新允许。"
              : "全量推送（含锁屏与 5G 网络），整卷显影/精冲严格按批次汇总为 1 条通知。"}
        </p>

        <div className="push-meta-row mono">
          <span>
            {pushStatus.subscription_count > 0
              ? `已绑定 ${pushStatus.subscription_count} 台设备`
              : "暂未绑定设备"}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={pushBusy || (!isDemoMode && pushStatus.subscription_count === 0)}
            onClick={() => void handleSendTestPush()}
          >
            <Send size={13} />
            <span>发送测试推送</span>
          </button>
        </div>

        {pushNotice && <div className="push-notice-line">{pushNotice}</div>}

        <div className="push-pref-list" aria-label="推送事件开关">
          {PUSH_EVENT_ITEMS.map((item) => {
            const on = Boolean(pushStatus.preferences[item.key]);
            return (
              <div key={item.key} className="push-pref-item">
                <div className="push-pref-copy">
                  <span className="push-pref-code mono">{item.code}</span>
                  <span className="push-pref-desc">{item.desc}</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label={item.code}
                  aria-checked={on}
                  className={`btn btn-sm mono push-pref-toggle ${on ? "btn-primary" : ""}`}
                  onClick={() => void togglePushEventPref(item.key)}
                >
                  {on ? "开" : "关"}
                </button>
              </div>
            );
          })}
        </div>
      </div>
        </>
      )}
    </section>
  );
}
