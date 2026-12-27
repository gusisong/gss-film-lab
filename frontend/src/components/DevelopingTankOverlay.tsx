import { useEffect, useState } from "react";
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
 * Skeuomorphic Paterson/Leitz Darkroom Developing Tank overlay (ADR-052).
 * Wraps pipelined 4-frame micro-batch local DEV / RE-ROLL rendering in a calm
 * chemical-bath immersion instead of choppy thumbnail-by-thumbnail flashes.
 */
export function DevelopingTankOverlay({ progress }: DevelopingTankOverlayProps) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const update = () => {
      setElapsedSec(Math.max(0, (performance.now() - progress.startedAt) / 1000));
    };
    update();
    const id = window.setInterval(update, 100);
    return () => window.clearInterval(id);
  }, [progress.startedAt]);

  const safeTotal = Math.max(1, progress.total);
  const ratio = Math.max(0, Math.min(1, progress.done / safeTotal));
  const pct = Math.round(ratio * 100);

  // Chemical bath level inside tank viewing window (y: 122 empty -> y: 54 full)
  const liquidMaxH = 68;
  const liquidH = Math.max(progress.phase === "preparing" ? 6 : 8, liquidMaxH * ratio);
  const liquidY = 122 - liquidH;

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
          <svg
            className="dev-tank-svg"
            viewBox="0 0 140 144"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <clipPath id="dev-tank-window-clip">
                <rect x="44" y="54" width="52" height="68" rx="4" />
              </clipPath>
              <linearGradient id="dev-tank-body-grad" x1="28" y1="0" x2="112" y2="0" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#141210" />
                <stop offset="28%" stopColor="#26221d" />
                <stop offset="56%" stopColor="#1a1714" />
                <stop offset="100%" stopColor="#0f0e0c" />
              </linearGradient>
              <linearGradient id="dev-tank-bath-grad" x1="0" y1="54" x2="0" y2="122" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#f2b866" stopOpacity="0.92" />
                <stop offset="35%" stopColor="#c97d28" stopOpacity="0.86" />
                <stop offset="100%" stopColor="#5a3310" stopOpacity="0.94" />
              </linearGradient>
            </defs>

            {/* Tank cap & inversion funnel */}
            <rect x="49" y="10" width="42" height="10" rx="2" fill="#1e1b17" stroke="#5b5144" strokeWidth="1" />
            <path d="M36 24h68l-6 12H42l-6-12Z" fill="#23201b" stroke="#6d604e" strokeWidth="1" />
            <rect x="30" y="34" width="80" height="8" rx="1.5" fill="#191613" stroke="#5a4f42" strokeWidth="1" />
            {/* Knurled lid collar lines */}
            <path d="M38 35v6M46 35v6M54 35v6M62 35v6M70 35v6M78 35v6M86 35v6M94 35v6M102 35v6" stroke="rgba(234,227,210,0.16)" strokeWidth="0.8" />

            {/* Cylindrical tank body */}
            <rect x="34" y="42" width="72" height="90" rx="5" fill="url(#dev-tank-body-grad)" stroke="rgba(194,166,121,0.34)" strokeWidth="1.2" />
            {/* Foot flange */}
            <rect x="30" y="128" width="80" height="7" rx="2.5" fill="#171512" stroke="rgba(194,166,121,0.25)" strokeWidth="1" />

            {/* Recessed borosilicate sight window */}
            <rect x="43" y="53" width="54" height="70" rx="4.5" fill="#0d0c0a" stroke="rgba(194,166,121,0.24)" strokeWidth="1" />

            {/* Chemical bath fill inside sight window */}
            <g clipPath="url(#dev-tank-window-clip)">
              <rect
                className="dev-tank-liquid"
                x="42"
                y={liquidY}
                width="56"
                height={liquidH + 10}
                fill="url(#dev-tank-bath-grad)"
              />
              {/* Subtle meniscus sheen */}
              <path
                className="dev-tank-meniscus"
                d={`M38 ${liquidY} Q 54 ${liquidY - 2.6}, 70 ${liquidY} T 102 ${liquidY} V ${liquidY + 6} H 38 Z`}
                fill="rgba(255, 224, 172, 0.35)"
              />
              {/* Internal stainless spiral reel hints */}
              <line x1="70" y1="54" x2="70" y2="122" stroke="rgba(234,227,210,0.18)" strokeWidth="2.4" />
              <line x1="46" y1="68" x2="94" y2="68" stroke="rgba(234,227,210,0.12)" strokeWidth="0.9" />
              <line x1="46" y1="84" x2="94" y2="84" stroke="rgba(234,227,210,0.12)" strokeWidth="0.9" />
              <line x1="46" y1="100" x2="94" y2="100" stroke="rgba(234,227,210,0.12)" strokeWidth="0.9" />
              <line x1="46" y1="114" x2="94" y2="114" stroke="rgba(234,227,210,0.12)" strokeWidth="0.9" />
            </g>

            {/* Vertical etched sight-glass ticks */}
            <path d="M44 64h4M44 76h6M44 88h4M44 100h6M44 112h4" stroke="rgba(234,227,210,0.34)" strokeWidth="0.8" />
            <path d="M96 64h-4M96 76h-6M96 88h-4M96 100h-6M96 112h-4" stroke="rgba(234,227,210,0.34)" strokeWidth="0.8" />

            {/* Glass vertical specular reflection */}
            <rect x="49" y="56" width="3" height="62" rx="1.5" fill="rgba(255,250,240,0.09)" />
          </svg>
        </div>

        <div className="dev-tank-telemetry">
          <div className="dev-tank-phase-row mono">
            <span>{phaseText}</span>
            <span className="dev-tank-timer">{elapsedSec.toFixed(1)}s</span>
          </div>
          <div className="dev-tank-track" aria-hidden="true">
            <div
              className="dev-tank-track-fill"
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(overlayNode, document.body) : overlayNode;
}
