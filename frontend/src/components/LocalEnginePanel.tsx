import { useCallback, useEffect, useState } from "react";
import { Cpu, RefreshCw } from "lucide-react";
import {
  LocalEngineStatus,
  localDarkroomEngine,
} from "../engine/localDarkroomEngine";
import {
  ComputeCapabilities,
  detectComputeCapabilities,
} from "../engine/proxyMemoryCache";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface LocalEnginePanelProps {
  isDemoMode?: boolean;
}

/**
 * Stateless Local Compute Engine telemetry panel inside the `LOCAL` tab (ADR-051).
 * Zero persistent browser caching: all originals & outputs live on mac-server;
 * this device acts strictly as a real-time WebGPU/WASM darkroom accelerator.
 */
export function LocalEnginePanel({ isDemoMode = false }: LocalEnginePanelProps) {
  const [caps, setCaps] = useState<ComputeCapabilities | null>(null);
  const [engineStatus, setEngineStatus] = useState<LocalEngineStatus>(() =>
    localDarkroomEngine.getStatus()
  );
  const [warming, setWarming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const probeStatus = useCallback(async () => {
    const detected = await detectComputeCapabilities();
    setCaps(detected);
    if (isDemoMode) {
      setEngineStatus({
        packInstalled: true,
        initialized: true,
        backend: "DEMO",
        calibrationVersion: "demo",
        negsCommit: "demo",
        supportsEdr: false,
        memoryMiB: 0,
      });
      return;
    }
    await localDarkroomEngine.checkEnginePack(false);
    setEngineStatus(localDarkroomEngine.getStatus());
  }, [isDemoMode]);

  useEffect(() => {
    void probeStatus();
  }, [probeStatus]);

  const handleWarmEngine = async () => {
    if (warming) return;
    playMechanicalSound("switch");
    setWarming(true);
    setError(null);
    try {
      if (isDemoMode) {
        await probeStatus();
        return;
      }
      await localDarkroomEngine.checkEnginePack(true);
      const st = await localDarkroomEngine.init(true);
      setEngineStatus(st);
      playMechanicalSound("latch");
    } catch (err) {
      setError(err instanceof Error ? err.message : "本地引擎预热失败");
      setEngineStatus(localDarkroomEngine.getStatus());
    } finally {
      setWarming(false);
    }
  };

  const backendLabel = isDemoMode
    ? "DEMO"
    : engineStatus.initialized && engineStatus.backend
      ? engineStatus.backend
      : engineStatus.packInstalled
        ? "VOGEL READY"
        : "UNAVAILABLE";

  const shortCommit = engineStatus.negsCommit
    ? engineStatus.negsCommit.slice(0, 8)
    : "—";

  return (
    <div
      className="panel status-card offline-hydrator-panel"
      data-testid="local-engine-panel"
    >
      <div className="status-card-head">
        <div className="status-card-title">
          <Cpu size={15} />
          <span>本地计算引擎</span>
        </div>
        <span className="lamp-pill">
          <span
            className={`lamp-dot ${
              engineStatus.initialized || engineStatus.packInstalled ? "ready" : "degraded"
            }`}
          />
          <span className="mono">{backendLabel}</span>
        </span>
      </div>

      <div className="offline-cap-grid mono">
        <span className={`offline-cap-chip ${caps?.webgpu ? "is-ok" : ""}`}>
          {caps?.webgpu ? `WebGPU · ${caps.webgpuVendor || "GPU"}` : "WebGPU N/A"}
        </span>
        <span className={`offline-cap-chip ${caps?.wasmSimd ? "is-ok" : ""}`}>
          {caps?.wasmSimd ? "WASM SIMD" : "WASM STD"}
        </span>
        <span className="offline-cap-chip">STATELESS RAM</span>
        {engineStatus.supportsEdr && (
          <span className="offline-cap-chip is-ok">OLED EDR</span>
        )}
      </div>

      <div className="status-kv-list mono">
        <div className="status-kv">
          <span>引擎版本</span>
          <span>{shortCommit}</span>
        </div>
        <div className="status-kv">
          <span>校色配方</span>
          <span>{engineStatus.calibrationVersion || "—"}</span>
        </div>
        <div className="status-kv">
          <span>WASM 内存</span>
          <span>
            {engineStatus.initialized ? `${engineStatus.memoryMiB} MiB` : "按需加载"}
          </span>
        </div>
      </div>

      <p className="status-pref-note" style={{ margin: 0 }}>
        无持久缓存模式 · 所有原片与成片由 mac-server 托管，本机仅执行实时本地渲染。
      </p>

      {error && (
        <div className="push-notice-line" style={{ color: "#f0a499" }}>
          {error}
        </div>
      )}

      <div className="offline-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm mono offline-action-btn"
          data-testid="local-engine-warm-btn"
          disabled={warming}
          onClick={() => void handleWarmEngine()}
        >
          <RefreshCw size={13} />
          <span>{warming ? "预热中..." : "预热 / 检测本地引擎"}</span>
        </button>
      </div>
    </div>
  );
}
