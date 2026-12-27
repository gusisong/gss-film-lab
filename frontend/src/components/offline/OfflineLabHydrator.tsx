import { useCallback, useEffect, useState } from "react";
import { Download, HardDrive, Trash2 } from "lucide-react";
import { localDarkroomEngine } from "../../engine/localDarkroomEngine";
import {
  BasePackMeta,
  OfflinePreferences,
  PackedRollRecord,
  getLinearProxyStorageStats,
} from "../../offline/offlineDb";
import {
  PackProgress,
  SwCacheStats,
  getSwCacheStats,
} from "../../offline/offlineManager";
import {
  LocalCapabilities,
  detectLocalCapabilities,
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
  onClearMediaCache: () => Promise<void>;
  isDemoMode?: boolean;
}

/**
 * Local Engine & Cache summary view inside Settings Drawer `LOCAL` tab (ADR-050).
 * Scalable by design: zero per-roll list scrolling — individual rolls are managed
 * spatially directly on Dry Cabinet canisters and PrintFile `RollDataSheet`.
 */
export function OfflineLabHydrator({
  isOnline,
  rolls,
  offlinePrefs,
  basePackMeta,
  packedRolls,
  packingProgress,
  onUpdatePrefs,
  onHydrateBasePack,
  onClearMediaCache,
  isDemoMode = false,
}: OfflineLabHydratorProps) {
  const [caps, setCaps] = useState<LocalCapabilities | null>(null);
  const [swStats, setSwStats] = useState<SwCacheStats | null>(null);
  const [idbStats, setIdbStats] = useState<{ count: number; bytes: number }>({
    count: 0,
    bytes: 0,
  });
  const [engineLabel, setEngineLabel] = useState<string>("CLOUD ONLY");
  const [engineReady, setEngineReady] = useState<boolean>(false);
  const [busyBase, setBusyBase] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [busyClear, setBusyClear] = useState(false);

  const refreshTelemetry = useCallback(async () => {
    const [c, sw, idb] = await Promise.all([
      detectLocalCapabilities(),
      getSwCacheStats(),
      getLinearProxyStorageStats(),
    ]);
    setCaps(c);
    setSwStats(sw);
    setIdbStats({ count: idb.count, bytes: idb.bytes });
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
        setEngineLabel("MISSING");
      }
    } else {
      setEngineReady(true);
      setEngineLabel("DEMO");
    }
  }, [isDemoMode]);

  useEffect(() => {
    void refreshTelemetry();
  }, [refreshTelemetry, packedRolls.length, basePackMeta.updatedAt]);

  const packedIds = new Set(packedRolls.map((r) => r.rollId));
  const eligibleCount = rolls.filter((r) => r.total_frames > 0 && !r.raw_purged).length;
  const packedCount = rolls.filter((r) => r.total_frames > 0 && packedIds.has(r.id)).length;
  const totalCacheBytes = (swStats?.estimatedBytes ?? 0) + idbStats.bytes;
  const pct =
    packingProgress && packingProgress.total > 0
      ? Math.min(100, Math.round((packingProgress.done / packingProgress.total) * 100))
      : 0;

  const handleBaseCheck = async () => {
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

  const handleConfirmClearAll = async () => {
    if (busyClear) return;
    playMechanicalSound("latch");
    setBusyClear(true);
    try {
      await onClearMediaCache();
      setConfirmClearAll(false);
      await refreshTelemetry();
    } finally {
      setBusyClear(false);
    }
  };

  return (
    <section
      className="panel offline-hydrator-panel"
      data-testid="offline-lab-hydrator"
      aria-label="本机暗房引擎与缓存"
    >
      <div className="offline-hydrator-head">
        <div className="offline-hydrator-title-wrap">
          <HardDrive size={15} />
          <span className="mono" style={{ fontSize: "12px", fontWeight: 700, letterSpacing: "0.06em" }}>
            LOCAL ENGINE · 本机引擎
          </span>
        </div>
        <OfflineModeBadge
          mode={!isOnline ? "offline" : basePackMeta.ready ? "local" : "cloud"}
          testId="hydrator-status-badge"
        />
      </div>

      <div className="offline-cap-grid mono">
        <span className={`offline-cap-chip ${caps?.webgpu ? "is-ok" : ""}`}>
          WebGPU {caps?.webgpu ? "ON" : "OFF"}
        </span>
        <span className={`offline-cap-chip ${caps?.wasmSimd ? "is-ok" : ""}`}>
          SIMD {caps?.wasmSimd ? "ON" : "OFF"}
        </span>
        <span className={`offline-cap-chip ${typeof indexedDB !== "undefined" ? "is-ok" : ""}`}>
          IDB {typeof indexedDB !== "undefined" ? "ON" : "OFF"}
        </span>
        <span className={`offline-cap-chip ${caps?.storagePersisted ? "is-ok" : ""}`}>
          {caps?.storagePersisted ? "PERSISTED" : "TEMP"}
        </span>
        <span className={`offline-cap-chip ${engineReady ? "is-ok" : ""}`}>
          {engineLabel}
        </span>
      </div>

      <div className="offline-switches">
        <div className="offline-switch-row">
          <div className="offline-switch-copy">
            <div className="offline-switch-title">联网自动下载新卷数据包</div>
            <div className="offline-switch-desc">
              核心引擎包已强制更新。开启后在非省流网络自动预缓存未下载胶卷（仍可在暗盒与底片袋手动管理）。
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

      <div className="offline-metrics mono">
        <div>
          <span className="metric-k">基础资产</span>
          <span className="metric-v">
            {basePackMeta.ready ? `${basePackMeta.cachedCount} 项` : "未完成"}
          </span>
        </div>
        <div>
          <span className="metric-k">已缓胶卷</span>
          <span className="metric-v">
            {packedCount}/{eligibleCount} 卷
          </span>
        </div>
        <div>
          <span className="metric-k">本地代理</span>
          <span className="metric-v">
            {idbStats.count}F · {formatBytesMb(totalCacheBytes)}
          </span>
        </div>
      </div>

      {!confirmClearAll ? (
        <div className="offline-actions">
          <button
            type="button"
            className="btn btn-sm offline-action-btn"
            disabled={!isOnline || busyBase}
            onClick={() => void handleBaseCheck()}
          >
            <Download size={13} />
            <span>{busyBase ? "更新中..." : "检查更新基础包"}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm offline-action-btn is-danger"
            data-testid="clear-all-roll-cache-btn"
            disabled={busyClear}
            onClick={() => {
              playMechanicalSound("detent");
              setConfirmClearAll(true);
            }}
          >
            <Trash2 size={13} />
            <span>清理全部卷缓存</span>
          </button>
        </div>
      ) : (
        <div className="panel offline-confirm-box" data-testid="clear-all-cache-confirm">
          <div className="offline-confirm-title">确认清理本机全部胶卷数据包？</div>
          <p className="offline-confirm-note">
            仅移除手机本地的线性代理与缩略图缓存（不影响核心引擎包及 mac-server 权威原片），未同步改动请先回传。
          </p>
          <div className="modal-actions-row">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busyClear}
              onClick={() => setConfirmClearAll(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={busyClear}
              onClick={() => void handleConfirmClearAll()}
            >
              <Trash2 size={13} />
              <span>{busyClear ? "清理中..." : "确认清理"}</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
