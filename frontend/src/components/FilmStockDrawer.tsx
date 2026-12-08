import { PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { Lock, X } from "lucide-react";
import {
  EXPOSURE_RATING_OPTIONS,
  ExposureRating,
  PROCESS_MODE_OPTIONS,
  ProcessMode,
  StockId,
  getStockMeta,
} from "../types/api";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface FilmStockDrawerProps {
  open: boolean;
  mode: "dev" | "reroll";
  initialStock: StockId;
  initialRating: ExposureRating;
  initialProcess: ProcessMode;
  busy?: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
  }) => Promise<void>;
}

interface StockGroup {
  label: string;
  stocks: readonly StockId[];
}

const PROCESS_GROUPS: readonly StockGroup[] = [
  {
    label: "C-41 · NEG",
    stocks: [
      "kodak_portra_160",
      "kodak_portra_400",
      "kodak_portra_800",
      "kodak_ektar_100",
      "kodak_gold_200",
      "kodak_ultramax_400",
      "kodak_aerocolor_iv_2460",
      "fuji_pro_400h",
      "fuji_superia_xtra_400",
      "fuji_c200",
      "harman_phoenix_200",
    ],
  },
  {
    label: "E-6 · SLIDE",
    stocks: ["fuji_provia_100f", "fuji_velvia_50", "kodak_ektachrome_e100"],
  },
  {
    label: "CINE · MOTION",
    stocks: [
      "kodak_vision3_50d",
      "kodak_vision3_250d",
      "kodak_vision3_200t",
      "kodak_vision3_500t",
      "cinestill_400d",
      "cinestill_800t",
    ],
  },
  {
    label: "B&W · SILVER",
    stocks: [
      "ilford_fp4_plus",
      "ilford_hp5_plus",
      "ilford_delta_3200",
      "kodak_tmax_100",
      "kodak_trix_400",
      "kodak_double_x_5222",
      "fuji_acros_100_ii",
    ],
  },
];

interface DialOption<T extends string> {
  id: T;
  label: string;
}

const DIAL_STEP_PX = 58;
const BOUNDARY_LIMIT_PX = 28;
const BOUNDARY_DAMPING_K = 60;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function KnurledDrumDial<T extends string>({
  kind,
  options,
  value,
  disabled,
  onChange,
}: {
  kind: "EI" | "PUSH";
  options: readonly DialOption<T>[];
  value: T;
  disabled?: boolean;
  onChange: (next: T) => void;
}) {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.id === value)
  );
  const maxIdx = options.length - 1;
  const minTranslateX = -maxIdx * DIAL_STEP_PX;

  const [isDragging, setIsDragging] = useState(false);

  const stripRef = useRef<HTMLDivElement | null>(null);
  const sheenRef = useRef<HTMLDivElement | null>(null);
  const currentXRef = useRef<number>(-activeIdx * DIAL_STEP_PX);
  const animRafRef = useRef<number | null>(null);
  const valueRef = useRef<T>(value);
  valueRef.current = value;

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    baseTranslateX: number;
    samples: Array<{ x: number; t: number }>;
    moved: boolean;
    lastDetentIdx: number;
  } | null>(null);

  const cancelAnim = useCallback(() => {
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
  }, []);

  const setStripPosition = useCallback((x: number) => {
    currentXRef.current = x;
    if (stripRef.current) {
      stripRef.current.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`;
    }
    if (sheenRef.current) {
      sheenRef.current.style.backgroundPositionX = `${(x * 0.35).toFixed(2)}px`;
    }
  }, []);

  // Sync position when external value changes (and not dragging/animating)
  useEffect(() => {
    if (dragRef.current || animRafRef.current !== null) return;
    setStripPosition(-activeIdx * DIAL_STEP_PX);
  }, [activeIdx, setStripPosition]);

  useEffect(() => () => cancelAnim(), [cancelAnim]);

  const commitIndex = useCallback(
    (rawIdx: number) => {
      const clamped = Math.max(0, Math.min(maxIdx, Math.round(rawIdx)));
      const next = options[clamped];
      if (next && next.id !== valueRef.current) {
        onChange(next.id);
      }
      return clamped;
    },
    [maxIdx, onChange, options]
  );

  const runBallDetentSnap = useCallback(
    (targetIdx: number, directionSign: number) => {
      cancelAnim();
      const clampedIdx = commitIndex(targetIdx);
      const targetX = -clampedIdx * DIAL_STEP_PX;
      const startX = currentXRef.current;

      if (prefersReducedMotion() || Math.abs(targetX - startX) < 0.25) {
        setStripPosition(targetX);
        return;
      }

      const dir = directionSign !== 0 ? Math.sign(directionSign) : Math.sign(targetX - startX) || 1;
      const overshootX = targetX + dir * 1.8;
      const durationMs = 150;
      const t0 = performance.now();

      const tick = (now: number) => {
        const p = Math.min(1, (now - t0) / durationMs);
        let nextX: number;
        if (p < 0.48) {
          const k = p / 0.48;
          const eased = 1 - Math.pow(1 - k, 2);
          nextX = startX + (overshootX - startX) * eased;
        } else {
          const k = (p - 0.48) / 0.52;
          const eased = 1 - Math.pow(1 - k, 3);
          nextX = overshootX + (targetX - overshootX) * eased;
        }
        setStripPosition(nextX);
        if (p < 1) {
          animRafRef.current = requestAnimationFrame(tick);
        } else {
          animRafRef.current = null;
          setStripPosition(targetX);
        }
      };

      animRafRef.current = requestAnimationFrame(tick);
    },
    [cancelAnim, commitIndex, setStripPosition]
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    cancelAnim();
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    const startDetent = Math.max(
      0,
      Math.min(maxIdx, Math.round(-currentXRef.current / DIAL_STEP_PX))
    );
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      baseTranslateX: currentXRef.current,
      samples: [{ x: e.clientX, t: now }],
      moved: false,
      lastDetentIdx: startDetent,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId || disabled) return;

    const now = performance.now();
    state.samples.push({ x: e.clientX, t: now });
    if (state.samples.length > 4) state.samples.shift();

    const totalDx = e.clientX - state.startX;
    if (Math.abs(totalDx) > 5) {
      state.moved = true;
    }

    const rawX = state.baseTranslateX + totalDx;
    let visualX = rawX;
    if (rawX > 0) {
      visualX = BOUNDARY_LIMIT_PX * Math.tanh(rawX / BOUNDARY_DAMPING_K);
    } else if (rawX < minTranslateX) {
      const over = minTranslateX - rawX;
      visualX = minTranslateX - BOUNDARY_LIMIT_PX * Math.tanh(over / BOUNDARY_DAMPING_K);
    }

    const nearestIdx = Math.max(0, Math.min(maxIdx, Math.round(-visualX / DIAL_STEP_PX)));
    if (nearestIdx !== state.lastDetentIdx) {
      state.lastDetentIdx = nearestIdx;
      playMechanicalSound("detent");
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(6);
      }
    }

    setStripPosition(visualX);
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);

    if (!state.moved) {
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = e.clientX - rect.left - rect.width / 2;
      if (Math.abs(relX) > 18) {
        const nextIdx = Math.max(0, Math.min(maxIdx, activeIdx + (relX > 0 ? 1 : -1)));
        if (nextIdx !== activeIdx) playMechanicalSound("detent");
        runBallDetentSnap(nextIdx, relX > 0 ? -1 : 1);
      } else {
        runBallDetentSnap(activeIdx, 0);
      }
      return;
    }

    // Compute instantaneous velocity (px/frame at 60Hz) from last 3 pointer intervals
    let vPerFrame = 0;
    const s = state.samples;
    if (s.length >= 2) {
      const recent = s.slice(-3);
      const dt = recent[recent.length - 1].t - recent[0].t;
      const sinceLast = performance.now() - recent[recent.length - 1].t;
      if (dt > 0 && sinceLast < 90) {
        const dx = recent[recent.length - 1].x - recent[0].x;
        vPerFrame = (dx / dt) * 16.67;
      }
    }

    if (Math.abs(vPerFrame) > 0.6 && !prefersReducedMotion()) {
      let x = currentXRef.current;
      let v = Math.max(-22, Math.min(22, vPerFrame));
      let lastDetent = state.lastDetentIdx;

      const stepMomentum = () => {
        const outOfBounds = x > 0 || x < minTranslateX;
        v *= outOfBounds ? 0.25 : 0.9;
        x += v;

        // Clamp soft outer limit
        if (x > BOUNDARY_LIMIT_PX) x = BOUNDARY_LIMIT_PX;
        if (x < minTranslateX - BOUNDARY_LIMIT_PX) x = minTranslateX - BOUNDARY_LIMIT_PX;

        const nearest = Math.max(0, Math.min(maxIdx, Math.round(-x / DIAL_STEP_PX)));
        if (nearest !== lastDetent) {
          lastDetent = nearest;
          playMechanicalSound("detent");
          if (typeof navigator !== "undefined" && navigator.vibrate) {
            navigator.vibrate(5);
          }
        }
        setStripPosition(x);

        const stopThresh = outOfBounds ? 0.75 : 0.45;
        if (Math.abs(v) > stopThresh) {
          animRafRef.current = requestAnimationFrame(stepMomentum);
        } else {
          animRafRef.current = null;
          runBallDetentSnap(nearest, Math.sign(v) || 1);
        }
      };

      animRafRef.current = requestAnimationFrame(stepMomentum);
    } else {
      const nearest = Math.max(
        0,
        Math.min(maxIdx, Math.round(-currentXRef.current / DIAL_STEP_PX))
      );
      runBallDetentSnap(nearest, Math.sign(vPerFrame));
    }
  };

  return (
    <div className={`knurled-dial-row ${disabled ? "is-locked" : ""}`}>
      <div className="knurled-dial-label mono" aria-hidden="true">
        {kind === "EI" ? (
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path
              d="M4 4.5H8M6 2.5V6.5M4 10H8"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="square"
            />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path
              d="M5 2H9M5.7 2V5.3L3.1 10.6C2.8 11.2 3.2 12 3.9 12H10.1C10.8 12 11.2 11.2 10.9 10.6L8.3 5.3V2"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
          </svg>
        )}
        <span>{kind}</span>
      </div>

      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={kind}
        aria-valuemin={0}
        aria-valuemax={maxIdx}
        aria-valuenow={activeIdx}
        aria-valuetext={options[activeIdx]?.label}
        className={`knurled-dial-window ${isDragging ? "is-dragging" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            const next = Math.max(0, activeIdx - 1);
            if (next !== activeIdx) playMechanicalSound("detent");
            runBallDetentSnap(next, 1);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            const next = Math.min(maxIdx, activeIdx + 1);
            if (next !== activeIdx) playMechanicalSound("detent");
            runBallDetentSnap(next, -1);
          }
        }}
      >
        <div ref={sheenRef} className="knurled-specular-sheen" aria-hidden="true" />
        <span className="knurled-red-triangle" aria-hidden="true" />
        <div
          ref={stripRef}
          className="knurled-drum-strip"
          style={{
            transform: `translate3d(${-activeIdx * DIAL_STEP_PX}px, 0, 0)`,
          }}
        >
          {options.map((opt, idx) => {
            const isActive = idx === activeIdx;
            const isHot = idx > 0;
            return (
              <span
                key={opt.id}
                className={`knurled-drum-tick mono ${isActive ? "is-active" : ""} ${
                  isHot ? "is-hot" : ""
                }`}
                style={{ width: `${DIAL_STEP_PX}px` }}
              >
                {opt.label}
              </span>
            );
          })}
        </div>
        <div className="knurled-drum-vignette" aria-hidden="true" />
      </div>
    </div>
  );
}

export function FilmStockDrawer({
  open,
  mode,
  initialStock,
  initialRating,
  initialProcess,
  busy = false,
  onClose,
  onSubmit,
}: FilmStockDrawerProps) {
  const [selectedStock, setSelectedStock] = useState<StockId>(initialStock);
  const [rating, setRating] = useState<ExposureRating>(initialRating);
  const [processMode, setProcessMode] = useState<ProcessMode>(initialProcess);
  const [failedTabs, setFailedTabs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!open) return;
    setSelectedStock(initialStock);
    const meta = getStockMeta(initialStock);
    setRating(meta.supportsOverexposureRating ? initialRating : "box");
    setProcessMode(meta.supportsPushProcess ? initialProcess : "normal");
  }, [initialProcess, initialRating, initialStock, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose, open]);

  if (!open) return null;

  const meta = getStockMeta(selectedStock);
  const isE6Locked = !meta.supportsOverexposureRating && !meta.supportsPushProcess;

  const handleSelectStock = (stockId: StockId) => {
    playMechanicalSound("detent");
    setSelectedStock(stockId);
    const nextMeta = getStockMeta(stockId);
    if (!nextMeta.supportsOverexposureRating) setRating("box");
    if (!nextMeta.supportsPushProcess) setProcessMode("normal");
  };

  const handleSubmit = async () => {
    if (busy) return;
    playMechanicalSound("switch");
    await onSubmit({
      stock: selectedStock,
      exposure_rating: meta.supportsOverexposureRating ? rating : "box",
      process_mode: meta.supportsPushProcess ? processMode : "normal",
    });
  };

  return (
    <div
      className="film-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={mode === "dev" ? "DEV" : "RE-ROLL"}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="film-drawer-sheet">
        {/* 1. Sticky Header */}
        <div className="film-drawer-header">
          <div className="film-drawer-head-left mono">
            <span className="film-drawer-mode">{mode === "dev" ? "DEV" : "RE-ROLL"}</span>
            <span className="film-drawer-selected-code" style={{ color: "var(--text-secondary)" }}>
              {meta.shortName.toUpperCase()} · {meta.processLabel}
            </span>
          </div>
          <button
            type="button"
            className="topbar-icon-btn"
            disabled={busy}
            onClick={onClose}
            aria-label="Close"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* 2. Independently Scrollable 1:1 Film-Tab Wall (pure box-end graphics, zero overlaid text) */}
        <div className="film-drawer-wall">
          {PROCESS_GROUPS.map((group) => (
            <div key={group.label} className="film-group-block">
              <div className="film-group-heading mono">{group.label}</div>
              <div className="film-tab-grid">
                {group.stocks.map((stockId) => {
                  const s = getStockMeta(stockId);
                  const active = selectedStock === stockId;
                  const isFailed = Boolean(failedTabs[stockId]);
                  return (
                    <button
                      key={stockId}
                      type="button"
                      className={`film-tab-tile ${active ? "is-selected" : ""}`}
                      onClick={() => handleSelectStock(stockId)}
                      aria-label={s.displayName}
                      aria-pressed={active}
                    >
                      <div className="film-tab-box">
                        {isFailed ? (
                          <div className="film-tab-fallback">
                            <span className="film-tab-brand mono">
                              {s.brand.toUpperCase()}
                              {s.emulsionCode ? ` · ${s.emulsionCode}` : ""}
                            </span>
                            <span className="film-tab-name mono">
                              {s.shortName.toUpperCase()}
                            </span>
                          </div>
                        ) : (
                          <img
                            src={`/film-tabs/${stockId}.webp`}
                            alt={s.shortName}
                            className="film-tab-img"
                            loading="lazy"
                            draggable={false}
                            onError={() =>
                              setFailedTabs((prev) =>
                                prev[stockId] ? prev : { ...prev, [stockId]: true }
                              )
                            }
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* 3. Permanently Pinned Anodized Aluminum Control Deck */}
        <div className="film-drawer-deck">
          <div className="film-dials-stage">
            <KnurledDrumDial<ExposureRating>
              kind="EI"
              options={EXPOSURE_RATING_OPTIONS}
              value={isE6Locked ? "box" : rating}
              disabled={isE6Locked || busy}
              onChange={setRating}
            />
            <KnurledDrumDial<ProcessMode>
              kind="PUSH"
              options={PROCESS_MODE_OPTIONS}
              value={isE6Locked ? "normal" : processMode}
              disabled={isE6Locked || busy}
              onChange={setProcessMode}
            />

            {/* Brushed Metal E-6 LOCK Plate */}
            <div className={`e6-lock-plate ${isE6Locked ? "is-engaged" : ""}`} aria-hidden={!isE6Locked}>
              <Lock size={14} strokeWidth={1.6} />
              <span className="mono">E-6 LOCK</span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary film-drawer-trigger mono"
            disabled={busy}
            onClick={() => void handleSubmit()}
          >
            {busy ? (mode === "dev" ? "DEV..." : "RE-ROLL...") : mode === "dev" ? "DEV" : "RE-ROLL"}
          </button>
        </div>
      </div>
    </div>
  );
}
