import { memo, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export interface RollComputeProgressState {
  rollId: string;
  done: number;
  total: number;
  label: string;
  phase: "preparing" | "rendering" | "syncing";
  recipeLine?: string;
  startedAt: number;
}

interface DevelopingTankOverlayProps {
  progress: RollComputeProgressState;
}

/**
 * Memoized static Paterson/Leitz tank housing SVG so progress updates never
 * reconcile or re-rasterize vector paths during local WASM rendering.
 */
const StaticTankHousing = memo(function StaticTankHousing() {
  return (
    <svg
      className="dev-tank-svg"
      viewBox="0 0 140 144"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient
          id="dev-tank-body-grad"
          x1="28"
          y1="0"
          x2="112"
          y2="0"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#141210" />
          <stop offset="28%" stopColor="#26221d" />
          <stop offset="56%" stopColor="#1a1714" />
          <stop offset="100%" stopColor="#0f0e0c" />
        </linearGradient>
      </defs>

      {/* Tank cap & inversion funnel */}
      <rect x="49" y="10" width="42" height="10" rx="2" fill="#1e1b17" stroke="#5b5144" strokeWidth="1" />
      <path d="M36 24h68l-6 12H42l-6-12Z" fill="#23201b" stroke="#6d604e" strokeWidth="1" />
      <rect x="30" y="34" width="80" height="8" rx="1.5" fill="#191613" stroke="#5a4f42" strokeWidth="1" />
      <path
        d="M38 35v6M46 35v6M54 35v6M62 35v6M70 35v6M78 35v6M86 35v6M94 35v6M102 35v6"
        stroke="rgba(234,227,210,0.16)"
        strokeWidth="0.8"
      />

      {/* Cylindrical tank body */}
      <rect
        x="34"
        y="42"
        width="72"
        height="90"
        rx="5"
        fill="url(#dev-tank-body-grad)"
        stroke="rgba(194,166,121,0.34)"
        strokeWidth="1.2"
      />
      {/* Foot flange */}
      <rect
        x="30"
        y="128"
        width="80"
        height="7"
        rx="2.5"
        fill="#171512"
        stroke="rgba(194,166,121,0.25)"
        strokeWidth="1"
      />
      {/* Sight-glass recessed bezel */}
      <rect
        x="43"
        y="53"
        width="54"
        height="70"
        rx="4.5"
        fill="#0d0c0a"
        stroke="rgba(194,166,121,0.24)"
        strokeWidth="1"
      />
    </svg>
  );
});

/**
 * 120Hz Pure GPU-Composited Paterson/Leitz Developing Tank overlay (ADR-052).
 * - Zero `backdrop-filter: blur(...)` over PrintFile thumbnails.
 * - Zero animated SVG geometry (`y`/`height`/`d`) or layout properties (`width`).
 * - Strictly compositor-only animations (`translate3d`, `rotate3d`, `scaleX`, `opacity`).
 * - Stopwatch updates DOM textContent directly via ref (zero 10Hz React re-renders).
 */
export function DevelopingTankOverlay({ progress }: DevelopingTankOverlayProps) {
  const timerRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const update = () => {
      if (timerRef.current) {
        const sec = Math.max(0, (performance.now() - progress.startedAt) / 1000);
        timerRef.current.textContent = `${sec.toFixed(1)}s`;
      }
    };
    update();
    const id = window.setInterval(update, 100);
    return () => window.clearInterval(id);
  }, [progress.startedAt]);

  const safeTotal = Math.max(1, progress.total);
  const ratio = Math.max(0, Math.min(1, progress.done / safeTotal));
  const pct = Math.round(ratio * 100);
  const effectiveRatio = Math.max(progress.phase === "preparing" ? 0.08 : 0.12, ratio);
  const liquidTranslatePct = ((1 - effectiveRatio) * 100).toFixed(2);
  const trackScaleX = Math.max(0.04, ratio).toFixed(4);

  const phaseText =
    progress.phase === "preparing"
      ? `PREPARING NEGATIVES · ${progress.done}/${progress.total}`
      : progress.phase === "syncing"
        ? `FIXING & ARCHIVING · ${pct}%`
        : `DEVELOPING BATH · ${progress.done}/${progress.total}`;

  const overlayNode = (
    <div
      className="dev-tank-backdrop"
      role="status"
      aria-live="polite"
      aria-label={phaseText}
      data-testid="developing-tank-overlay"
    >
      <div className="dev-tank-card">
        <div className="dev-tank-head">
          <div className="dev-tank-title-row">
            <span className="dev-tank-pilot" aria-hidden="true" />
            <span className="dev-tank-roll mono">{progress.label || "ROLL"}</span>
          </div>
          {progress.recipeLine && (
            <div className="dev-tank-recipe mono">{progress.recipeLine}</div>
          )}
        </div>

        <div className="dev-tank-stage" aria-hidden="true">
          <div className="dev-tank-glow" />
          <div className="dev-tank-assembly">
            <StaticTankHousing />
            {/* Pure HTML GPU-composited sight window (matches SVG rect x=44 y=54 w=52 h=68 in 140x144 viewBox) */}
            <div className="dev-tank-window">
              <div
                className="dev-tank-liquid-layer"
                style={{ transform: `translate3d(0, ${liquidTranslatePct}%, 0)` }}
              >
                <div className="dev-tank-meniscus-ribbon" />
              </div>
              <div className="dev-tank-reel-overlay">
                <span className="dev-tank-reel-spindle" />
                <span className="dev-tank-reel-ring" style={{ top: "20%" }} />
                <span className="dev-tank-reel-ring" style={{ top: "44%" }} />
                <span className="dev-tank-reel-ring" style={{ top: "68%" }} />
                <span className="dev-tank-reel-ring" style={{ top: "88%" }} />
              </div>
              <div className="dev-tank-glass-glint" />
            </div>
          </div>
        </div>

        <div className="dev-tank-telemetry">
          <div className="dev-tank-phase-row mono">
            <span>{phaseText}</span>
            <span ref={timerRef} className="dev-tank-timer">
              0.0s
            </span>
          </div>
          <div className="dev-tank-track" aria-hidden="true">
            <div
              className="dev-tank-track-fill"
              style={{ transform: `scaleX(${trackScaleX})` }}
            />
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(overlayNode, document.body) : overlayNode;
}
