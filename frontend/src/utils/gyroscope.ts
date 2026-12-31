/**
 * Shared frame-rate-independent gyroscope utility for M3.1 (3D Slide Mount ±8°)
 * and M3.2 (Dry Cabinet spatial perspective ±11°).
 *
 * Features:
 * - Persisted user toggle (`gss_film_lab_gyro_enabled`, default true).
 * - Synchronous iOS 13+ `DeviceOrientationEvent.requestPermission()` helper
 *   meant to be called directly inside pointer/click gesture handlers.
 * - Dynamic low-pass zero-point tracking (`tauZero = 3.5s`) so natural grip
 *   changes never peg the parallax at a wall.
 * - Screen orientation axis mapping (0 / 90 / -90 / 180 deg) + tanh soft clamp.
 * - Shared listener lifecycle: attaches only while subscribed & tab visible.
 */

export type GyroPermissionState = "unknown" | "granted" | "denied" | "unsupported";

export interface GyroTiltSample {
  /** Normalized horizontal tilt in [-1, 1] (tilt phone right -> positive). */
  x: number;
  /** Normalized vertical tilt in [-1, 1] (tilt phone top away -> positive). */
  y: number;
  /** True when live sensor events have arrived and zero-point is locked. */
  active: boolean;
}

const STORAGE_KEY_ENABLED = "gss_film_lab_gyro_enabled";
const STORAGE_KEY_PERMISSION = "gss_film_lab_gyro_perm";
const ZERO_TAU_SEC = 3.5;
const SMOOTH_TAU_SEC = 0.085;

type OrientationEventCtor = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};

const prefListeners = new Set<() => void>();

export function isGyroSupported(): boolean {
  return typeof window !== "undefined" && "DeviceOrientationEvent" in window;
}

export function needsGyroPermission(): boolean {
  if (!isGyroSupported()) return false;
  const ctor = window.DeviceOrientationEvent as OrientationEventCtor | undefined;
  return typeof ctor?.requestPermission === "function";
}

export function isGyroPerspectiveEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_ENABLED);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

export function setGyroPerspectiveEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY_ENABLED, enabled ? "1" : "0");
  } catch {
    // Ignore storage quota / privacy errors.
  }
  for (const fn of prefListeners) {
    try {
      fn();
    } catch {
      // Ignore listener errors.
    }
  }
}

export function subscribeGyroPrefChange(fn: () => void): () => void {
  prefListeners.add(fn);
  return () => {
    prefListeners.delete(fn);
  };
}

let memoryPermState: GyroPermissionState | null = null;

export function getGyroPermissionState(): GyroPermissionState {
  if (!isGyroSupported()) return "unsupported";
  if (!needsGyroPermission()) return "granted";
  if (memoryPermState) return memoryPermState;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY_PERMISSION);
    if (raw === "granted" || raw === "denied") {
      memoryPermState = raw;
      return raw;
    }
  } catch {
    // Ignore storage errors.
  }
  return "unknown";
}

function setMemoryPermState(next: GyroPermissionState): void {
  memoryPermState = next;
  try {
    if (next === "granted" || next === "denied") {
      window.sessionStorage.setItem(STORAGE_KEY_PERMISSION, next);
    }
  } catch {
    // Ignore storage errors.
  }
  for (const fn of prefListeners) {
    try {
      fn();
    } catch {
      // Ignore listener errors.
    }
  }
}

/**
 * Request iOS DeviceOrientation permission SYNCHRONOUSLY inside a user gesture handler.
 * Never await anything before invoking this function.
 */
export function requestGyroPermissionFromGesture(): Promise<boolean> {
  if (!isGyroSupported()) {
    setMemoryPermState("unsupported");
    return Promise.resolve(false);
  }
  const ctor = window.DeviceOrientationEvent as OrientationEventCtor | undefined;
  if (typeof ctor?.requestPermission !== "function") {
    setMemoryPermState("granted");
    return Promise.resolve(true);
  }
  try {
    const req = ctor.requestPermission();
    return Promise.resolve(req)
      .then((res) => {
        const ok = res === "granted";
        setMemoryPermState(ok ? "granted" : "denied");
        return ok;
      })
      .catch(() => {
        setMemoryPermState("denied");
        return false;
      });
  } catch {
    setMemoryPermState("denied");
    return Promise.resolve(false);
  }
}

function shortestAngleDiffDeg(current: number, zero: number): number {
  let diff = current - zero;
  while (diff > 180) diff -= 360;
  while (diff < -180) diff += 360;
  return diff;
}

function getScreenOrientationAngle(): number {
  if (typeof window === "undefined") return 0;
  const so = window.screen?.orientation?.angle;
  if (typeof so === "number" && Number.isFinite(so)) return so;
  const legacy = (window as Window & { orientation?: number }).orientation;
  return typeof legacy === "number" && Number.isFinite(legacy) ? legacy : 0;
}

function mapOrientationAxes(dBeta: number, dGamma: number): { rawX: number; rawY: number } {
  const angle = ((getScreenOrientationAngle() % 360) + 360) % 360;
  if (angle === 90) {
    return { rawX: dBeta, rawY: -dGamma };
  }
  if (angle === 270) {
    return { rawX: -dBeta, rawY: dGamma };
  }
  if (angle === 180) {
    return { rawX: -dGamma, rawY: -dBeta };
  }
  return { rawX: dGamma, rawY: dBeta };
}

interface InternalSubscriber {
  clampDeg: number;
  onSample: (sample: GyroTiltSample) => void;
  smoothX: number;
  smoothY: number;
}

const subscribers = new Set<InternalSubscriber>();
let windowListenerAttached = false;
let hasZero = false;
let betaZero = 0;
let gammaZero = 0;
let lastEventTimeMs = 0;
let lastAngleRaw = { beta: 0, gamma: 0 };

function emitToSubscriber(sub: InternalSubscriber, active: boolean): void {
  try {
    sub.onSample({ x: sub.smoothX, y: sub.smoothY, active });
  } catch {
    // Keep other subscribers healthy.
  }
}

function handleDeviceOrientation(ev: DeviceOrientationEvent): void {
  if (typeof ev.beta !== "number" || typeof ev.gamma !== "number") return;
  if (!Number.isFinite(ev.beta) || !Number.isFinite(ev.gamma)) return;
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;

  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  const beta = ev.beta;
  const gamma = ev.gamma;
  lastAngleRaw = { beta, gamma };

  if (!hasZero) {
    hasZero = true;
    betaZero = beta;
    gammaZero = gamma;
    lastEventTimeMs = now;
    if (getGyroPermissionState() === "unknown") {
      setMemoryPermState("granted");
    }
    return;
  }

  const dtSec = Math.min(0.25, Math.max(0.001, (now - lastEventTimeMs) / 1000));
  lastEventTimeMs = now;

  // Dynamic slow low-pass zero tracking adapts smoothly to grip changes
  const zeroAlpha = 1 - Math.exp(-dtSec / ZERO_TAU_SEC);
  betaZero += shortestAngleDiffDeg(beta, betaZero) * zeroAlpha;
  gammaZero += shortestAngleDiffDeg(gamma, gammaZero) * zeroAlpha;

  const dBeta = shortestAngleDiffDeg(beta, betaZero);
  const dGamma = shortestAngleDiffDeg(gamma, gammaZero);
  const { rawX, rawY } = mapOrientationAxes(dBeta, dGamma);

  const smoothAlpha = 1 - Math.exp(-dtSec / SMOOTH_TAU_SEC);
  for (const sub of subscribers) {
    const safeClamp = Math.max(2, sub.clampDeg);
    const targetX = Math.tanh(rawX / safeClamp);
    const targetY = Math.tanh(rawY / safeClamp);
    sub.smoothX += (targetX - sub.smoothX) * smoothAlpha;
    sub.smoothY += (targetY - sub.smoothY) * smoothAlpha;
    emitToSubscriber(sub, true);
  }
}

function handleVisibilityChange(): void {
  if (document.visibilityState === "visible") {
    // Re-center gently after returning from background or lock screen
    hasZero = false;
  } else {
    for (const sub of subscribers) {
      sub.smoothX = 0;
      sub.smoothY = 0;
      emitToSubscriber(sub, false);
    }
  }
}

function syncListenerAttachment(): void {
  if (typeof window === "undefined") return;
  const shouldAttach = subscribers.size > 0 && isGyroSupported();
  if (shouldAttach && !windowListenerAttached) {
    windowListenerAttached = true;
    hasZero = false;
    window.addEventListener("deviceorientation", handleDeviceOrientation, { passive: true });
    document.addEventListener("visibilitychange", handleVisibilityChange);
  } else if (!shouldAttach && windowListenerAttached) {
    windowListenerAttached = false;
    hasZero = false;
    window.removeEventListener("deviceorientation", handleDeviceOrientation);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  }
}

export interface GyroSubscriptionHandle {
  recenter: () => void;
  unsubscribe: () => void;
}

export function subscribeGyroTilt(
  opts: { clampDeg: number },
  onSample: (sample: GyroTiltSample) => void
): GyroSubscriptionHandle {
  const sub: InternalSubscriber = {
    clampDeg: opts.clampDeg,
    onSample,
    smoothX: 0,
    smoothY: 0,
  };
  subscribers.add(sub);
  syncListenerAttachment();

  return {
    recenter() {
      if (hasZero) {
        betaZero = lastAngleRaw.beta;
        gammaZero = lastAngleRaw.gamma;
      } else {
        hasZero = false;
      }
      sub.smoothX = 0;
      sub.smoothY = 0;
      emitToSubscriber(sub, hasZero);
    },
    unsubscribe() {
      subscribers.delete(sub);
      syncListenerAttachment();
    },
  };
}
