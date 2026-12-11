import {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
} from "react";
import { DarkroomParams, normalizeDarkroomParams } from "../types/api";
import { playMechanicalSound } from "../utils/mechanicalAudio";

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

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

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

      const glide = () => {
        vPx *= 0.9;
        const dEv = (vPx / width) * 4.0;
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
