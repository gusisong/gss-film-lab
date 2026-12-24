import {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  DarkroomParams,
  DiffusionFilterId,
  EV_THIRD_STOP_TICKS,
  normalizeDarkroomParams,
} from "../types/api";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import {
  decayAt60Hz,
  prefersReducedMotion,
  rubberBand,
} from "../utils/motionPhysics";

export function paramsEqual(a: DarkroomParams, b: DarkroomParams): boolean {
  const na = normalizeDarkroomParams(a);
  const nb = normalizeDarkroomParams(b);
  return (
    na.stock === nb.stock &&
    na.exposure_rating === nb.exposure_rating &&
    na.process_mode === nb.process_mode &&
    na.lens_filter.diffusion === nb.lens_filter.diffusion &&
    na.lens_filter.color_temp === nb.lens_filter.color_temp &&
    Math.abs(na.exposure_ev - nb.exposure_ev) < 1e-4
  );
}

export interface SegOption<T extends string> {
  id: T;
  label: string;
}

export function SegmentedDetentControl<T extends string>({
  options,
  value,
  disabled,
  onChange,
}: {
  options: readonly SegOption<T>[];
  value: T;
  disabled?: boolean;
  onChange: (next: T) => void;
}) {
  const activeIdx = Math.max(
    0,
    options.findIndex((opt) => opt.id === value)
  );
  const style = {
    "--seg-count": options.length,
    "--seg-index": activeIdx,
  } as CSSProperties;

  return (
    <div className="segmented-row" style={style}>
      <span className="seg-thumb" aria-hidden="true" />
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          disabled={disabled}
          className={`seg-btn mono ${value === opt.id ? "active" : ""}`}
          onClick={() => {
            if (opt.id !== value) playMechanicalSound("detent");
            onChange(opt.id);
          }}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export const EV_TICKS = Array.from({ length: 41 }, (_, idx) =>
  Number((-2.0 + idx * 0.1).toFixed(1))
);

export function VernierEvDial({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled?: boolean;
  onChange: (ev: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const needleRef = useRef<HTMLDivElement | null>(null);
  const lastTapRef = useRef<number>(0);
  const animRafRef = useRef<number | null>(null);
  const lastEvRef = useRef<number>(value);
  lastEvRef.current = value;

  const dragSamplesRef = useRef<Array<{ x: number; t: number }>>([]);
  const pointerActiveRef = useRef<boolean>(false);

  const clampStep = (raw: number) => {
    const clamped = Math.max(-2.0, Math.min(2.0, raw));
    return Number((Math.round(clamped * 10) / 10).toFixed(1));
  };

  const evToPct = (ev: number) => ((ev + 2.0) / 4.0) * 100;

  const cancelAnim = () => {
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
  };

  useEffect(() => () => cancelAnim(), []);

  useEffect(() => {
    if (!pointerActiveRef.current && animRafRef.current === null && needleRef.current) {
      needleRef.current.style.left = `${evToPct(value)}%`;
    }
  }, [value]);

  const emitEv = (next: number) => {
    if (Math.abs(next - lastEvRef.current) >= 0.05) {
      lastEvRef.current = next;
      playMechanicalSound("detent");
      onChange(next);
    }
  };

  const runNeedleSnap = (targetEv: number, dirSign: number) => {
    cancelAnim();
    const snapped = clampStep(targetEv);
    emitEv(snapped);
    const el = needleRef.current;
    const track = trackRef.current;
    const targetPct = evToPct(snapped);
    if (!el || !track || prefersReducedMotion() || dirSign === 0) {
      if (el) el.style.left = `${targetPct}%`;
      return;
    }
    const width = Math.max(1, track.getBoundingClientRect().width);
    const overshootPct = (1.5 / width) * 100 * Math.sign(dirSign);
    const startPct = parseFloat(el.style.left || String(targetPct));
    const peakPct = Math.max(0, Math.min(100, targetPct + overshootPct));
    const t0 = performance.now();
    const duration = 140;

    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      let nextPct: number;
      if (p < 0.45) {
        const k = p / 0.45;
        nextPct = startPct + (peakPct - startPct) * (1 - Math.pow(1 - k, 2));
      } else {
        const k = (p - 0.45) / 0.55;
        nextPct = peakPct + (targetPct - peakPct) * (1 - Math.pow(1 - k, 3));
      }
      if (needleRef.current) {
        needleRef.current.style.left = `${nextPct.toFixed(3)}%`;
      }
      if (p < 1) {
        animRafRef.current = requestAnimationFrame(tick);
      } else {
        animRafRef.current = null;
        if (needleRef.current) needleRef.current.style.left = `${targetPct}%`;
      }
    };
    animRafRef.current = requestAnimationFrame(tick);
  };

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const rawEv = -2.0 + ratio * 4.0;
    if (needleRef.current) {
      needleRef.current.style.left = `${(ratio * 100).toFixed(3)}%`;
    }
    emitEv(clampStep(rawEv));
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    cancelAnim();
    const now = performance.now();
    if (now - lastTapRef.current < 280) {
      lastTapRef.current = 0;
      runNeedleSnap(0, Math.sign(0 - lastEvRef.current));
      return;
    }
    lastTapRef.current = now;
    pointerActiveRef.current = true;
    dragSamplesRef.current = [{ x: e.clientX, t: now }];
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const now = performance.now();
    dragSamplesRef.current.push({ x: e.clientX, t: now });
    if (dragSamplesRef.current.length > 4) dragSamplesRef.current.shift();
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    if (!pointerActiveRef.current) return;
    pointerActiveRef.current = false;
    const samples = dragSamplesRef.current;
    const track = trackRef.current;
    let vPerFrame = 0;
    if (samples.length >= 2 && track) {
      const recent = samples.slice(-3);
      const dt = recent[recent.length - 1].t - recent[0].t;
      const sinceLast = performance.now() - recent[recent.length - 1].t;
      if (dt > 0 && sinceLast < 90) {
        vPerFrame = ((recent[recent.length - 1].x - recent[0].x) / dt) * 16.67;
      }
    }

    if (Math.abs(vPerFrame) > 0.6 && track && !prefersReducedMotion()) {
      const width = Math.max(1, track.getBoundingClientRect().width);
      let curEv = lastEvRef.current;
      let vPx = Math.max(-18, Math.min(18, vPerFrame));
      let lastT = performance.now();

      const glide = (now: number) => {
        const dtMs = Math.min(48, Math.max(1, now - lastT));
        lastT = now;
        vPx = decayAt60Hz(vPx, 0.9, dtMs);
        const dEv = ((vPx * (dtMs / 16.6667)) / width) * 4.0;
        curEv = Math.max(-2.0, Math.min(2.0, curEv + dEv));
        if (needleRef.current) {
          needleRef.current.style.left = `${evToPct(curEv).toFixed(3)}%`;
        }
        emitEv(clampStep(curEv));
        if (Math.abs(vPx) > 0.4 && curEv > -2.0 && curEv < 2.0) {
          animRafRef.current = requestAnimationFrame(glide);
        } else {
          animRafRef.current = null;
          runNeedleSnap(curEv, Math.sign(vPx));
        }
      };
      animRafRef.current = requestAnimationFrame(glide);
    } else {
      runNeedleSnap(lastEvRef.current, Math.sign(vPerFrame));
    }
  };

  const pct = evToPct(value);

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="EV"
      aria-valuemin={-2}
      aria-valuemax={2}
      aria-valuenow={value}
      className={`ev-vernier-dial ${disabled ? "is-disabled" : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={() => {
        if (!disabled) runNeedleSnap(0, 0);
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          emitEv(clampStep(value - 0.1));
        } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          emitEv(clampStep(value + 0.1));
        } else if (e.key === "0" || e.key === "Home") {
          e.preventDefault();
          e.stopPropagation();
          emitEv(0);
        }
      }}
    >
      <div className="ev-vernier-zero-notch" aria-hidden="true" />
      <div className="ev-vernier-ticks" aria-hidden="true">
        {EV_TICKS.map((t) => {
          const isInt = Math.abs(t - Math.round(t)) < 0.01;
          const isHalf = !isInt && Math.abs(t * 2 - Math.round(t * 2)) < 0.01;
          return (
            <span
              key={t}
              className={`ev-tick ${isInt ? "major" : isHalf ? "half" : "minor"} ${
                t === 0 ? "zero" : ""
              }`}
            />
          );
        })}
      </div>
      <div className="ev-vernier-labels mono" aria-hidden="true">
        <span>-2</span>
        <span>-1</span>
        <span className="zero-label">0</span>
        <span>+1</span>
        <span>+2</span>
      </div>
      <div
        ref={needleRef}
        className="ev-vernier-needle"
        style={{ left: `${pct}%` }}
        aria-hidden="true"
      />
    </div>
  );
}

const EV_WHEEL_STEP_PX = 40;
const EV_WHEEL_BOUNDARY_LIMIT_PX = 24;
const EV_WHEEL_BOUNDARY_DAMPING_K = 52;

function findNearestEvTickIndex(ev: number): number {
  let bestIdx = 6; // 0.0
  let bestDist = Number.POSITIVE_INFINITY;
  EV_THIRD_STOP_TICKS.forEach((tick, idx) => {
    const dist = Math.abs(tick - ev);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = idx;
    }
  });
  return bestIdx;
}

function formatEvTickLabel(ev: number): string {
  if (Math.abs(ev) < 0.01) return "0";
  const isInt = Math.abs(ev - Math.round(ev)) < 0.01;
  if (isInt) {
    return ev > 0 ? `+${Math.round(ev)}` : `${Math.round(ev)}`;
  }
  return ev > 0 ? `+${ev.toFixed(1)}` : ev.toFixed(1);
}

/**
 * Tactile Leica-inspired rolling knurled EV wheel (1/3 EV detents, fixed red triangle index).
 */
export function KnurledEvWheel({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled?: boolean;
  onChange: (ev: number) => void;
}) {
  const maxIdx = EV_THIRD_STOP_TICKS.length - 1;
  const activeIdx = findNearestEvTickIndex(value);
  const minTranslateX = -maxIdx * EV_WHEEL_STEP_PX;

  const [isDragging, setIsDragging] = useState(false);

  const stripRef = useRef<HTMLDivElement | null>(null);
  const sheenRef = useRef<HTMLDivElement | null>(null);
  const currentXRef = useRef<number>(-activeIdx * EV_WHEEL_STEP_PX);
  const animRafRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);
  const valueRef = useRef<number>(value);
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
      sheenRef.current.style.transform = `translate3d(${(x * 0.35).toFixed(2)}px, 0, 0)`;
    }
  }, []);

  useEffect(() => {
    if (dragRef.current || animRafRef.current !== null) return;
    setStripPosition(-activeIdx * EV_WHEEL_STEP_PX);
  }, [activeIdx, setStripPosition]);

  useEffect(() => () => cancelAnim(), [cancelAnim]);

  const commitIndex = useCallback(
    (rawIdx: number) => {
      const clamped = Math.max(0, Math.min(maxIdx, Math.round(rawIdx)));
      const nextEv = EV_THIRD_STOP_TICKS[clamped];
      if (Math.abs(nextEv - valueRef.current) >= 0.01) {
        onChange(nextEv);
      }
      return clamped;
    },
    [maxIdx, onChange]
  );

  const runBallDetentSnap = useCallback(
    (targetIdx: number, directionSign: number) => {
      cancelAnim();
      const clampedIdx = commitIndex(targetIdx);
      const targetX = -clampedIdx * EV_WHEEL_STEP_PX;
      const startX = currentXRef.current;

      if (prefersReducedMotion() || Math.abs(targetX - startX) < 0.25) {
        setStripPosition(targetX);
        return;
      }

      const dir =
        directionSign !== 0 ? Math.sign(directionSign) : Math.sign(targetX - startX) || 1;
      const overshootX = targetX + dir * 1.6;
      const durationMs = 140;
      const t0 = performance.now();

      const tick = (now: number) => {
        const p = Math.min(1, (now - t0) / durationMs);
        let nextX: number;
        if (p < 0.46) {
          const k = p / 0.46;
          nextX = startX + (overshootX - startX) * (1 - Math.pow(1 - k, 2));
        } else {
          const k = (p - 0.46) / 0.54;
          nextX = overshootX + (targetX - overshootX) * (1 - Math.pow(1 - k, 3));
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
    const now = performance.now();
    if (now - lastTapRef.current < 280) {
      lastTapRef.current = 0;
      playMechanicalSound("detent");
      runBallDetentSnap(6, Math.sign(6 - activeIdx));
      return;
    }
    lastTapRef.current = now;
    e.currentTarget.setPointerCapture(e.pointerId);
    const startDetent = Math.max(
      0,
      Math.min(maxIdx, Math.round(-currentXRef.current / EV_WHEEL_STEP_PX))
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
    if (Math.abs(totalDx) > 4) {
      state.moved = true;
    }

    const rawX = state.baseTranslateX + totalDx;
    let visualX = rawX;
    if (rawX > 0) {
      visualX = rubberBand(rawX, EV_WHEEL_BOUNDARY_LIMIT_PX, EV_WHEEL_BOUNDARY_DAMPING_K);
    } else if (rawX < minTranslateX) {
      const over = minTranslateX - rawX;
      visualX =
        minTranslateX - rubberBand(over, EV_WHEEL_BOUNDARY_LIMIT_PX, EV_WHEEL_BOUNDARY_DAMPING_K);
    }

    const nearestIdx = Math.max(0, Math.min(maxIdx, Math.round(-visualX / EV_WHEEL_STEP_PX)));
    if (nearestIdx !== state.lastDetentIdx) {
      state.lastDetentIdx = nearestIdx;
      playMechanicalSound("detent");
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(5);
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
      if (Math.abs(relX) > 22) {
        const nextIdx = Math.max(0, Math.min(maxIdx, activeIdx + (relX > 0 ? 1 : -1)));
        if (nextIdx !== activeIdx) playMechanicalSound("detent");
        runBallDetentSnap(nextIdx, relX > 0 ? -1 : 1);
      } else {
        runBallDetentSnap(activeIdx, 0);
      }
      return;
    }

    let vPerFrame = 0;
    const s = state.samples;
    if (s.length >= 2) {
      const recent = s.slice(-3);
      const dt = recent[recent.length - 1].t - recent[0].t;
      const sinceLast = performance.now() - recent[recent.length - 1].t;
      if (dt > 0 && sinceLast < 85) {
        vPerFrame = ((recent[recent.length - 1].x - recent[0].x) / dt) * 16.67;
      }
    }

    // Heavier mechanical gear oil damping (0.78 at 60Hz, dt-normalized for 120Hz ProMotion).
    if (Math.abs(vPerFrame) > 1.2 && !prefersReducedMotion()) {
      let x = currentXRef.current;
      let v = Math.max(-14, Math.min(14, vPerFrame));
      let lastDetent = state.lastDetentIdx;
      let lastT = performance.now();

      const stepMomentum = (now: number) => {
        const dtMs = Math.min(48, Math.max(1, now - lastT));
        lastT = now;
        const outOfBounds = x > 0 || x < minTranslateX;
        v = decayAt60Hz(v, outOfBounds ? 0.25 : 0.78, dtMs);
        x += v * (dtMs / 16.6667);

        if (x > EV_WHEEL_BOUNDARY_LIMIT_PX) x = EV_WHEEL_BOUNDARY_LIMIT_PX;
        if (x < minTranslateX - EV_WHEEL_BOUNDARY_LIMIT_PX) {
          x = minTranslateX - EV_WHEEL_BOUNDARY_LIMIT_PX;
        }

        const nearest = Math.max(0, Math.min(maxIdx, Math.round(-x / EV_WHEEL_STEP_PX)));
        if (nearest !== lastDetent) {
          lastDetent = nearest;
          playMechanicalSound("detent");
          if (typeof navigator !== "undefined" && navigator.vibrate) {
            navigator.vibrate(4);
          }
        }
        setStripPosition(x);

        const stopThresh = outOfBounds ? 0.75 : 0.5;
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
        Math.min(maxIdx, Math.round(-currentXRef.current / EV_WHEEL_STEP_PX))
      );
      runBallDetentSnap(nearest, Math.sign(vPerFrame));
    }
  };

  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="EV"
      aria-valuemin={-2}
      aria-valuemax={2}
      aria-valuenow={value}
      aria-valuetext={formatEvTickLabel(value)}
      data-no-drawer-drag="true"
      className={`ev-wheel-window ${isDragging ? "is-dragging" : ""} ${disabled ? "is-disabled" : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={() => {
        if (!disabled) {
          playMechanicalSound("detent");
          runBallDetentSnap(6, 0);
        }
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          const next = Math.max(0, activeIdx - 1);
          if (next !== activeIdx) playMechanicalSound("detent");
          runBallDetentSnap(next, 1);
        } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          const next = Math.min(maxIdx, activeIdx + 1);
          if (next !== activeIdx) playMechanicalSound("detent");
          runBallDetentSnap(next, -1);
        } else if (e.key === "0" || e.key === "Home") {
          e.preventDefault();
          e.stopPropagation();
          playMechanicalSound("detent");
          runBallDetentSnap(6, 0);
        }
      }}
    >
      <div className="knurled-specular-sheen" aria-hidden="true">
        <div ref={sheenRef} className="knurled-specular-sheen-inner" />
      </div>
      <span className="ev-wheel-index-tri" aria-hidden="true" />
      <span className="ev-wheel-index-notch" aria-hidden="true" />
      <div
        ref={stripRef}
        className="ev-wheel-strip"
        style={{
          transform: `translate3d(${-activeIdx * EV_WHEEL_STEP_PX}px, 0, 0)`,
        }}
      >
        {EV_THIRD_STOP_TICKS.map((tick, idx) => {
          const isZero = Math.abs(tick) < 0.01;
          const isInt = Math.abs(tick - Math.round(tick)) < 0.01;
          const isActive = idx === activeIdx;
          return (
            <span
              key={tick}
              className={`ev-wheel-slot mono ${isActive ? "is-active" : ""} ${
                isZero ? "is-zero" : isInt ? "is-major" : ""
              }`}
              style={{ width: `${EV_WHEEL_STEP_PX}px` }}
            >
              <span className="ev-wheel-tick" aria-hidden="true" />
              <span className="ev-wheel-num">{formatEvTickLabel(tick)}</span>
            </span>
          );
        })}
      </div>
      <div className="knurled-drum-vignette" aria-hidden="true" />
    </div>
  );
}

/**
 * Tactile anodized dark-chrome 3-position mechanical switch for Black Pro-Mist optical filters.
 */
export function OpticalFilterSwitch({
  options,
  value,
  disabled,
  onChange,
}: {
  options: readonly SegOption<DiffusionFilterId>[];
  value: DiffusionFilterId;
  disabled?: boolean;
  onChange: (next: DiffusionFilterId) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const activeIdx = Math.max(
    0,
    options.findIndex((opt) => opt.id === value)
  );
  const isEngaged = value !== "none";

  const pickIndexFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
    const idx = Math.min(options.length - 1, Math.floor(ratio * options.length));
    const opt = options[idx];
    if (opt && opt.id !== value) {
      playMechanicalSound("switch");
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(6);
      }
      onChange(opt.id);
    }
  };

  const style = {
    "--seg-count": options.length,
    "--seg-index": activeIdx,
  } as CSSProperties;

  return (
    <div
      ref={trackRef}
      role="radiogroup"
      aria-label="BPM"
      data-no-drawer-drag="true"
      className={`optical-switch-track ${isEngaged ? "is-engaged" : ""} ${
        disabled ? "is-disabled" : ""
      }`}
      style={style}
      onPointerDown={(e) => {
        if (disabled) return;
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        pickIndexFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current || disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) {
          return;
        }
        pickIndexFromClientX(e.clientX);
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
    >
      <div className="optical-switch-detents" aria-hidden="true">
        {options.map((opt) => (
          <span key={opt.id} className="optical-switch-dot" />
        ))}
      </div>
      <span className="optical-switch-thumb" aria-hidden="true">
        <span className="optical-switch-grip left" />
        <span className="optical-switch-pilot" />
        <span className="optical-switch-grip right" />
      </span>
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            className={`optical-switch-btn mono ${active ? "is-active" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              if (opt.id !== value && !disabled) {
                playMechanicalSound("switch");
                onChange(opt.id);
              }
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
