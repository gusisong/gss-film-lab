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
