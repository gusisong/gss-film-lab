/**
 * Shared 120Hz ProMotion frame-rate-independent motion physics & gesture utilities.
 */

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Exponential velocity decay normalized to a 60Hz reference frame so
 * momentum feels identical across 60Hz, 90Hz, and 120Hz displays.
 */
export function decayAt60Hz(
  velocity: number,
  decayFactorAt60Hz: number,
  dtMs: number
): number {
  const clampedDt = Math.min(48, Math.max(1, dtMs));
  return velocity * Math.pow(decayFactorAt60Hz, clampedDt / 16.6667);
}

/**
 * Smooth symmetric hyperbolic-tangent rubber-band resistance for overdrag boundaries.
 */
export function rubberBand(offset: number, limit: number, dampingK: number): number {
  if (offset === 0 || limit <= 0 || dampingK <= 0) return 0;
  return Math.sign(offset) * limit * Math.tanh(Math.abs(offset) / dampingK);
}

/**
 * Computes pointer release velocity (in units per millisecond) from the
 * trailing 3 pointer samples, returning 0 if the sample window is stale (>= 90ms).
 */
export function computeReleaseVelocity(
  samples: ReadonlyArray<{ v: number; t: number }>,
  now = typeof performance !== "undefined" ? performance.now() : Date.now()
): number {
  if (samples.length < 2) return 0;
  const recent = samples.slice(-3);
  const first = recent[0];
  const last = recent[recent.length - 1];
  const dt = last.t - first.t;
  const sinceLast = now - last.t;
  if (dt <= 0 || sinceLast >= 90) return 0;
  return (last.v - first.v) / dt;
}

/**
 * Computes velocity-aware exit duration in ms so fast flicks feel crisp
 * and gentle releases settle calmly without abrupt braking.
 */
export function computeVelocityExitDuration(
  remainingPx: number,
  velocityPxMs: number,
  minMs = 130,
  maxMs = 240
): number {
  const speed = Math.max(0.45, Math.abs(velocityPxMs) * 1.15);
  return Math.round(Math.max(minMs, Math.min(maxMs, Math.abs(remainingPx) / speed)));
}

/**
 * Integrates a 1D damped spring carrying exact release velocity `v0` (in px/ms)
 * and resamples it into evenly spaced WAAPI keyframes so CoreAnimation runs at native 120Hz.
 */
export function sampleSpring1D(opts: {
  from: number;
  to: number;
  velocity?: number;
  stiffness?: number;
  damping?: number;
  maxDurationMs?: number;
  samples?: number;
}): { values: number[]; durationMs: number } {
  const {
    from,
    to,
    velocity = 0,
    stiffness = 380,
    damping = 38,
    maxDurationMs = 300,
    samples = 20,
  } = opts;

  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return { values: [0, 0], durationMs: 110 };
  }

  const dtSec = 0.002;
  const maxSec = maxDurationMs / 1000;
  let x = from;
  let v = Math.max(-4.5, Math.min(4.5, velocity)) * 1000; // px/s
  const trace: number[] = [x];

  let t = 0;
  while (t < maxSec) {
    const a = -stiffness * (x - to) - damping * v;
    v += a * dtSec;
    x += v * dtSec;
    t += dtSec;
    trace.push(x);
    if (t >= 0.11 && Math.abs(x - to) < 0.35 && Math.abs(v) < 40) {
      break;
    }
  }

  const durationMs = Math.round(Math.max(110, Math.min(maxDurationMs, t * 1000)));
  const count = Math.max(2, samples);
  const values: number[] = [];
  const lastIdx = trace.length - 1;
  for (let i = 0; i < count; i += 1) {
    if (i === 0) {
      values.push(from);
    } else if (i === count - 1) {
      values.push(to);
    } else {
      const pos = (i / (count - 1)) * lastIdx;
      const lo = Math.floor(pos);
      const hi = Math.min(lastIdx, lo + 1);
      const frac = pos - lo;
      values.push(trace[lo] + (trace[hi] - trace[lo]) * frac);
    }
  }

  return { values, durationMs };
}

/**
 * Integrates 2D inertial pan deceleration (with rubber-band edge overshoot & damped return)
 * into evenly spaced WAAPI keyframes for native 120Hz compositor execution.
 */
export function sampleInertiaPan2D(opts: {
  startX: number;
  startY: number;
  vx: number;
  vy: number;
  maxX: number;
  maxY: number;
  rubberLimit?: number;
  rubberK?: number;
  maxDurationMs?: number;
  samples?: number;
}): {
  points: Array<{ x: number; y: number }>;
  endX: number;
  endY: number;
  durationMs: number;
} {
  const {
    startX,
    startY,
    vx: initVx,
    vy: initVy,
    maxX,
    maxY,
    rubberLimit = 64,
    rubberK = 140,
    maxDurationMs = 950,
    samples = 24,
  } = opts;

  const projectRubber = (x: number, y: number) => ({
    x:
      x > maxX
        ? maxX + rubberBand(x - maxX, rubberLimit, rubberK)
        : x < -maxX
          ? -maxX + rubberBand(x + maxX, rubberLimit, rubberK)
          : x,
    y:
      y > maxY
        ? maxY + rubberBand(y - maxY, rubberLimit, rubberK)
        : y < -maxY
          ? -maxY + rubberBand(y + maxY, rubberLimit, rubberK)
          : y,
  });

  const endX = Math.max(-maxX, Math.min(maxX, startX));
  const endY = Math.max(-maxY, Math.min(maxY, startY));
  const dtMs = 4;
  let x = startX;
  let y = startY;
  let vx = Math.max(-2.6, Math.min(2.6, initVx));
  let vy = Math.max(-2.6, Math.min(2.6, initVy));
  const trace: Array<{ x: number; y: number }> = [projectRubber(x, y)];
  let elapsedMs = 0;

  while (elapsedMs < maxDurationMs * 0.78) {
    const outX = Math.abs(x) > maxX;
    const outY = Math.abs(y) > maxY;
    vx = decayAt60Hz(vx, outX ? 0.55 : 0.92, dtMs);
    vy = decayAt60Hz(vy, outY ? 0.55 : 0.92, dtMs);
    x += vx * dtMs;
    y += vy * dtMs;
    elapsedMs += dtMs;
    trace.push(projectRubber(x, y));
    if (Math.hypot(vx, vy) < 0.03) {
      break;
    }
  }

  const coastEnd = trace[trace.length - 1];
  const clampedEndX = Math.max(-maxX, Math.min(maxX, coastEnd.x));
  const clampedEndY = Math.max(-maxY, Math.min(maxY, coastEnd.y));

  // Append damped spring return if inertia coasted past edge bounds.
  if (Math.abs(clampedEndX - coastEnd.x) > 0.5 || Math.abs(clampedEndY - coastEnd.y) > 0.5) {
    const springX = sampleSpring1D({
      from: coastEnd.x,
      to: clampedEndX,
      velocity: 0,
      stiffness: 340,
      damping: 36,
      maxDurationMs: 280,
      samples: 14,
    });
    const springY = sampleSpring1D({
      from: coastEnd.y,
      to: clampedEndY,
      velocity: 0,
      stiffness: 340,
      damping: 36,
      maxDurationMs: 280,
      samples: 14,
    });
    const springMs = Math.max(springX.durationMs, springY.durationMs);
    const steps = springX.values.length;
    for (let i = 1; i < steps; i += 1) {
      trace.push({ x: springX.values[i], y: springY.values[i] });
    }
    elapsedMs += springMs;
  }

  const durationMs = Math.round(Math.max(120, Math.min(maxDurationMs, elapsedMs)));
  const count = Math.max(2, samples);
  const points: Array<{ x: number; y: number }> = [];
  const lastIdx = trace.length - 1;
  for (let i = 0; i < count; i += 1) {
    if (i === 0) {
      points.push(trace[0]);
    } else if (i === count - 1) {
      points.push({
        x: Number.isFinite(clampedEndX) ? clampedEndX : endX,
        y: Number.isFinite(clampedEndY) ? clampedEndY : endY,
      });
    } else {
      const pos = (i / (count - 1)) * lastIdx;
      const lo = Math.floor(pos);
      const hi = Math.min(lastIdx, lo + 1);
      const frac = pos - lo;
      points.push({
        x: trace[lo].x + (trace[hi].x - trace[lo].x) * frac,
        y: trace[lo].y + (trace[hi].y - trace[lo].y) * frac,
      });
    }
  }

  return {
    points,
    endX: Number.isFinite(clampedEndX) ? clampedEndX : endX,
    endY: Number.isFinite(clampedEndY) ? clampedEndY : endY,
    durationMs,
  };
}
