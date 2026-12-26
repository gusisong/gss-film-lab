import { useCallback, useEffect, useState } from "react";
import { Download, HardDrive, RefreshCw, Trash2 } from "lucide-react";
import { localDarkroomEngine } from "../../engine/localDarkroomEngine";
import { BasePackMeta, OfflinePreferences, PackedRollRecord } from "../../offline/offlineDb";
import {
  PackProgress,
  SwCacheStats,
  getSwCacheStats,
} from "../../offline/offlineManager";
import {
  LocalCapabilities,
  detectLocalCapabilities,
  getOpfsUsageBytes,
} from "../../offline/opfsStore";
import { RollSummary } from "../../types/api";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { OfflineModeBadge } from "./OfflineModeBadge";

function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0.0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface OfflineLabHydratorProps {
  isOnline: boolean;
  rolls: RollSummary[];
  offlinePrefs: OfflinePreferences;
  basePackMeta: BasePackMeta;
  packedRolls: PackedRollRecord[];
  packingProgress: PackProgress | null;
  packingRollId: string | null;
  onUpdatePrefs: (patch: Partial<OfflinePreferences>) => void;
  onHydrateBasePack: () => Promise<void>;
  onPackRoll: (rollId: string) => Promise<void>;
  onUnpackRoll: (rollId: string) => Promise<void>;
  onPackAllRolls: () => Promise<void>;
  onClearMediaCache: () => Promise<void>;
  isDemoMode?: boolean;
}

/**
 * Offline Lab Hydrator card embedded in LabStatusPage / ModalStatusDrawer (ADR-049).
 * Chinese diagnostic copy is allowed here per ADR-003.
 */
export function OfflineLabHydrator({
  isOnline,
  rolls,
  offlinePrefs,
  basePackMeta,
  packedRolls,
  packingProgress,
  packingRollId,
  onUpdatePrefs,
  onHydrateBasePack,
  onPackRoll,
  onUnpackRoll,
  onPackAllRolls,
  onClearMediaCache,
  isDemoMode = false,
}: OfflineLabHydratorProps) {
  const [caps, setCaps] = useState<LocalCapabilities | null>(null);
  const [swStats, setSwStats] = useState<SwCacheStats | null>(null);
  const [opfsBytes, setOpfsBytes] = useState<number>(0);
  const [engineLabel, setEngineLabel] = useState<string>("CLOUD ONLY");
  const [engineReady, setEngineReady] = useState<boolean>(false);
  const [busyBase, setBusyBase] = useState(false);
  const [busyClear, setBusyClear] = useState(false);
  const [busyAll, setBusyAll] = useState(false);

  const refreshTelemetry = useCallback(async () => {
    const [c, sw, op] = await Promise.all([
      detectLocalCapabilities(),
      getSwCacheStats(),
      getOpfsUsageBytes(),
    ]);
    setCaps(c);
    setSwStats(sw);
    setOpfsBytes(op);
    if (!isDemoMode) {
      const manifest = await localDarkroomEngine.checkEnginePack();
      const st = localDarkroomEngine.getStatus();
      if (st.initialized && st.backend) {
        setEngineReady(true);
        setEngineLabel(st.backend.toLowerCase().includes("gpu") ? "WebGPU" : "WASM CPU");
      } else if (manifest) {
        setEngineReady(true);
        setEngineLabel("PACK READY");
      } else {
        setEngineReady(false);
        setEngineLabel("CLOUD ONLY");
      }
    } else {
      setEngineReady(false);
      setEngineLabel("DEMO");
    }
  }, [isDemoMode]);

  useEffect(() => {
    void refreshTelemetry();
  }, [refreshTelemetry, packedRolls.length, basePackMeta.updatedAt]);

  const packedMap = new Map(packedRolls.map((r) => [r.rollId, r]));
  const eligibleRolls = rolls.filter((r) => r.total_frames > 0);
  const packedCount = eligibleRolls.filter((r) => packedMap.has(r.id)).length;
  const totalCacheBytes = (swStats?.estimatedBytes ?? 0) + opfsBytes;
  const pct =
    packingProgress && packingProgress.total > 0
      ? Math.min(100, Math.round((packingProgress.done / packingProgress.total) * 100))
      : 0;

  const handleBaseDownload = async () => {
    if (busyBase || !isOnline) return;
    playMechanicalSound("switch");
    setBusyBase(true);
    try {
      await onHydrateBasePack();
      await refreshTelemetry();
    } finally {
      setBusyBase(false);
    }
  };

  const handlePackAll = async () => {
    if (busyAll || !isOnline) return;
    playMechanicalSound("switch");
    setBusyAll(true);
    try {
      await onPackAllRolls();
      await refreshTelemetry();
    } finally {
      setBusyAll(false);
    }
  };

  const handleClear = async () => {
    if (busyClear) return;
    playMechanicalSound("latch");
    setBusyClear(true);
    try {
      await onClearMediaCache();
      await refreshTelemetry();
    } finally {
      setBusyClear(false);
    }
  };

  return (
    <section
      className="panel offline-hydrator-panel"
      data-testid="offline-lab-hydrator"
      aria-label="本机离线暗房引擎与缓存"
    >
      <div className="offline-hydrator-head">
        <div className="offline-hydrator-title-wrap">
          <HardDrive size={15} />
          <span className="mono" style={{ fontSize: "12px", fontWeight: 700, letterSpacing: "0.06em" }}>
            OFFLINE LAB · 本机离线缓存
          </span>
        </div>
        <OfflineModeBadge
          mode={!isOnline ? "offline" : basePackMeta.ready ? "local" : "cloud"}
          testId="hydrator-status-badge"
        />
      </div>

      {/* Apple Silicon / Browser capability pills */}
      <div className="offline-cap-grid mono">
        <span className={`offline-cap-chip ${caps?.webgpu ? "is-ok" : ""}`}>
          WebGPU {caps?.webgpu ? "READY" : "OFF"}
        </span>
        <span className={`offline-cap-chip ${caps?.wasmSimd ? "is-ok" : ""}`}>
          SIMD {caps?.wasmSimd ? "ON" : "OFF"}
        </span>
        <span className={`offline-cap-chip ${caps?.opfs ? "is-ok" : ""}`}>
          OPFS {caps?.opfs ? "ON" : "OFF"}
        </span>
        <span className={`offline-cap-chip ${caps?.storagePersisted ? "is-ok" : ""}`}>
          {caps?.storagePersisted ? "已持久化" : "临时配额"}
        </span>
        <span className={`offline-cap-chip ${engineReady ? "is-ok" : ""}`}>
          ENGINE {engineLabel}
        </span>
      </div>

      {/* User-controlled auto-preload switches */}
      <div className="offline-switches">
        <div className="offline-switch-row">
          <div className="offline-switch-copy">
            <div className="offline-switch-title">联网自动加载基础数据包</div>
            <div className="offline-switch-desc">
              自动缓存应用外壳、暗盒图鉴、字体与光谱引擎包（约 57 MB）
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={offlinePrefs.autoPreloadBasePack}
            data-testid="toggle-auto-base-pack"
            className={`offline-toggle ${offlinePrefs.autoPreloadBasePack ? "is-on" : ""}`}
            onClick={() => {
              playMechanicalSound("detent");
              onUpdatePrefs({ autoPreloadBasePack: !offlinePrefs.autoPreloadBasePack });
            }}
          >
            <span className="offline-toggle-thumb" />
          </button>
        </div>

        <div className="offline-switch-row">
          <div className="offline-switch-copy">
            <div className="offline-switch-title">联网自动缓存卷图像数据</div>
            <div className="offline-switch-desc">
              在非省流网络下自动将未装袋胶卷缓存至本机供离线审片
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={offlinePrefs.autoPreloadRollPacks}
            data-testid="toggle-auto-roll-packs"
            className={`offline-toggle ${offlinePrefs.autoPreloadRollPacks ? "is-on" : ""}`}
            onClick={() => {
              playMechanicalSound("detent");
              onUpdatePrefs({ autoPreloadRollPacks: !offlinePrefs.autoPreloadRollPacks });
            }}
          >
            <span className="offline-toggle-thumb" />
          </button>
        </div>
      </div>

      {/* Progress bar while hydrating or packing */}
      {packingProgress && (
        <div className="offline-progress-wrap mono">
          <div className="offline-progress-meta">
            <span>{packingProgress.label}</span>
            <span>
              {packingProgress.done}/{packingProgress.total} ({pct}%)
            </span>
          </div>
          <div className="offline-progress-track">
            <span
              className="offline-progress-fill"
              style={{ transform: `scaleX(${Math.max(0.03, pct / 100)})` }}
            />
          </div>
        </div>
      )}

      {/* Storage metrics */}
      <div className="offline-metrics mono">
        <div>
          <span className="metric-k">基础资产</span>
          <span className="metric-v">
            {basePackMeta.ready ? `${basePackMeta.cachedCount} 项` : "未完整"}
          </span>
        </div>
        <div>
          <span className="metric-k">离线胶卷</span>
          <span className="metric-v">
            {packedCount}/{eligibleRolls.length} 卷
          </span>
        </div>
        <div>
          <span className="metric-k">本地占用</span>
          <span className="metric-v">{formatBytesMb(totalCacheBytes)}</span>
        </div>
      </div>

      {/* Primary actions */}
      <div className="offline-actions">
        <button
          type="button"
          className="btn btn-sm offline-action-btn"
          disabled={!isOnline || busyBase}
          onClick={() => void handleBaseDownload()}
        >
          <Download size={13} />
          <span>{busyBase ? "缓存中..." : basePackMeta.ready ? "更新基础包" : "下载基础包"}</span>
        </button>
        <button
          type="button"
          className="btn btn-sm offline-action-btn"
          disabled={!isOnline || busyAll || eligibleRolls.length === 0}
          onClick={() => void handlePackAll()}
        >
          <RefreshCw size={13} />
          <span>{busyAll ? "装袋中..." : "全部装袋"}</span>
        </button>
        <button
          type="button"
          className="btn btn-sm offline-action-btn is-danger"
          disabled={busyClear}
          onClick={() => void handleClear()}
        >
          <Trash2 size={13} />
          <span>{busyClear ? "清理中..." : "清媒体缓存"}</span>
        </button>
      </div>

      {/* Compact per-roll availability list */}
      {eligibleRolls.length > 0 && (
        <div className="offline-roll-list">
          {eligibleRolls.slice(0, 12).map((roll) => {
            const packed = packedMap.get(roll.id);
            const isPackingThis = packingRollId === roll.id;
            return (
              <div key={roll.id} className="offline-roll-row">
                <div className="offline-roll-info">
                  <span className="offline-roll-title">{roll.title}</span>
                  <span className="offline-roll-sub mono">
                    {roll.total_frames}F
                    {packed ? ` · ${formatBytesMb(packed.totalBytes)}` : ""}
                  </span>
                </div>
                <div className="offline-roll-right">
                  <OfflineModeBadge
                    compact
                    mode={isPackingThis ? "packing" : packed ? "local" : "cloud"}
                    label={isPackingThis ? "PACK" : undefined}
                  />
                  <button
                    type="button"
                    className="btn btn-sm offline-mini-btn mono"
                    disabled={isPackingThis || (!packed && !isOnline)}
                    onClick={() => {
                      playMechanicalSound("detent");
                      if (packed) void onUnpackRoll(roll.id);
                      else void onPackRoll(roll.id);
                    }}
                  >
                    {packed ? "卸载" : "装袋"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
