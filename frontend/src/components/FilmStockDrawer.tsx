import { PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { Lock, X } from "lucide-react";
import {
  EXPOSURE_RATING_OPTIONS,
  ExposureRating,
  PROCESS_MODE_OPTIONS,
  ProcessMode,
  StockId,
  getStockMeta,
} from "../types/api";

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

  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    lastX: number;
    lastTime: number;
    velocity: number;
    startIdx: number;
    moved: boolean;
    lastDetentIdx: number;
  } | null>(null);

  const maxIdx = options.length - 1;

  const commitIndex = (rawIdx: number) => {
    const clamped = Math.max(0, Math.min(maxIdx, Math.round(rawIdx)));
    const next = options[clamped];
    if (next && next.id !== value) {
      onChange(next.id);
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(8);
      }
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      lastX: e.clientX,
      lastTime: now,
      velocity: 0,
      startIdx: activeIdx,
      moved: false,
      lastDetentIdx: activeIdx,
    };
    setIsDragging(true);
    setDragOffsetPx(0);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId || disabled) return;
    const now = performance.now();
    const dt = Math.max(1, now - state.lastTime);
    const dxStep = e.clientX - state.lastX;
    state.velocity = dxStep / dt; // px / ms
    state.lastX = e.clientX;
    state.lastTime = now;

    const totalDx = e.clientX - state.startX;
    if (Math.abs(totalDx) > 5) {
      state.moved = true;
    }

    // Dragging drum right decreases index (moves left labels under center triangle), left increases index
    const rawVirtualIdx = state.startIdx - totalDx / DIAL_STEP_PX;
    let clampedOffsetPx = totalDx;
    if (rawVirtualIdx < 0) {
      const overPx = -rawVirtualIdx * DIAL_STEP_PX;
      clampedOffsetPx = state.startIdx * DIAL_STEP_PX + overPx * 0.28;
    } else if (rawVirtualIdx > maxIdx) {
      const overPx = (rawVirtualIdx - maxIdx) * DIAL_STEP_PX;
      clampedOffsetPx = (state.startIdx - maxIdx) * DIAL_STEP_PX - overPx * 0.28;
    }

    const nearestIdx = Math.max(0, Math.min(maxIdx, Math.round(rawVirtualIdx)));
    if (nearestIdx !== state.lastDetentIdx) {
      state.lastDetentIdx = nearestIdx;
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(6);
      }
    }

    setDragOffsetPx(clampedOffsetPx);
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);

    if (!state.moved) {
      // Tap left/right of center steps to prev/next detent
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = e.clientX - rect.left - rect.width / 2;
      if (Math.abs(relX) > 18) {
        commitIndex(state.startIdx + (relX > 0 ? 1 : -1));
      }
      setDragOffsetPx(0);
      return;
    }

    const projectedDx = dragOffsetPx + state.velocity * 110;
    const targetIdx = state.startIdx - projectedDx / DIAL_STEP_PX;
    setDragOffsetPx(0);
    commitIndex(targetIdx);
  };

  const baseTranslate = -activeIdx * DIAL_STEP_PX + dragOffsetPx;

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
            commitIndex(activeIdx - 1);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            commitIndex(activeIdx + 1);
          }
        }}
      >
        <span className="knurled-red-triangle" aria-hidden="true" />
        <div
          className="knurled-drum-strip"
          style={{
            transform: `translate3d(${baseTranslate}px, 0, 0)`,
            transition: isDragging
              ? "none"
              : "transform var(--duration-detent) var(--ease-detent)",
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
    setSelectedStock(stockId);
    const nextMeta = getStockMeta(stockId);
    if (!nextMeta.supportsOverexposureRating) setRating("box");
    if (!nextMeta.supportsPushProcess) setProcessMode("normal");
  };

  const handleSubmit = async () => {
    if (busy) return;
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

        {/* 2. Independently Scrollable 1:1 Film-Tab Wall */}
        <div className="film-drawer-wall">
          {PROCESS_GROUPS.map((group) => (
            <div key={group.label} className="film-group-block">
              <div className="film-group-heading mono">{group.label}</div>
              <div className="film-tab-grid">
                {group.stocks.map((stockId) => {
                  const s = getStockMeta(stockId);
                  const active = selectedStock === stockId;
                  return (
                    <button
                      key={stockId}
                      type="button"
                      className={`film-tab-tile ${active ? "is-selected" : ""}`}
                      style={
                        active
                          ? ({ "--tile-accent": s.badgeVar } as React.CSSProperties)
                          : undefined
                      }
                      onClick={() => handleSelectStock(stockId)}
                      aria-pressed={active}
                    >
                      <div className="film-tab-box">
                        <img
                          src={`/film-tabs/${stockId}.webp`}
                          alt={s.shortName}
                          className="film-tab-img"
                          loading="lazy"
                          draggable={false}
                        />
                        <span
                          className="film-tab-accent-bar"
                          style={{ background: s.badgeVar }}
                          aria-hidden="true"
                        />
                        <div className="film-tab-stamp">
                          <span className="film-tab-brand mono">
                            {s.brand.toUpperCase()}
                            {s.emulsionCode ? ` · ${s.emulsionCode}` : ""}
                          </span>
                          <span className="film-tab-name mono">
                            {s.shortName.toUpperCase()}
                          </span>
                        </div>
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
