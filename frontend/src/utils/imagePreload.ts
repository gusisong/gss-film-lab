/**
 * Shared decoded image cache and network-aware priority preloader.
 * Prevents progressive scanline ("venetian blind") reveals and duplicate flashes
 * across Loupe, PrintFile sleeve, and the embedded Z-4 1:1 24MP inspect layer.
 */

const decodedImageUrls = new Set<string>();
const inflightPreloads = new Map<string, Promise<boolean>>();

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
}

export type Prefetch24mpMode = "auto" | "on" | "off";

const PREFETCH_24MP_STORAGE_KEY = "gss_film_lab_24mp_prefetch_mode";
const SLOW_OBSERVE_WINDOW_MS = 5 * 60 * 1000;
const SLOW_LOAD_THRESHOLD_MS = 2800;
const FAST_LOAD_RECOVERY_MS = 1400;

const prefetchModeListeners = new Set<() => void>();
let slowObservedUntilMs = 0;

export function get24mpPrefetchMode(): Prefetch24mpMode {
  if (typeof window === "undefined") return "auto";
  try {
    const raw = window.localStorage.getItem(PREFETCH_24MP_STORAGE_KEY);
    if (raw === "on" || raw === "off" || raw === "auto") return raw;
  } catch {
    // Ignore storage access errors.
  }
  return "auto";
}

export function set24mpPrefetchMode(mode: Prefetch24mpMode): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PREFETCH_24MP_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors.
    }
  }
  for (const fn of prefetchModeListeners) {
    try {
      fn();
    } catch {
      // Ignore listener errors.
    }
  }
}

export function subscribe24mpPrefetchMode(fn: () => void): () => void {
  prefetchModeListeners.add(fn);
  return () => {
    prefetchModeListeners.delete(fn);
  };
}

/**
 * Adaptive Safari-safe bandwidth feedback: iOS Safari lacks `navigator.connection`,
 * so we observe real 24MP JPEG load times and temporarily engage weak-network protection
 * after a slow transfer (> 2.8s).
 */
export function record24mpLoadDurationMs(elapsedMs: number): void {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return;
  const now = Date.now();
  let changed = false;
  if (elapsedMs > SLOW_LOAD_THRESHOLD_MS) {
    const nextUntil = now + SLOW_OBSERVE_WINDOW_MS;
    if (slowObservedUntilMs <= now) changed = true;
    slowObservedUntilMs = nextUntil;
  } else if (elapsedMs < FAST_LOAD_RECOVERY_MS && slowObservedUntilMs > now) {
    slowObservedUntilMs = 0;
    changed = true;
  }
  if (changed) {
    for (const fn of prefetchModeListeners) {
      try {
        fn();
      } catch {
        // Ignore listener errors.
      }
    }
  }
}

export function isWeakNetworkFor24mp(): boolean {
  if (typeof navigator !== "undefined") {
    const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
    if (conn) {
      if (conn.saveData) return true;
      const t = conn.effectiveType;
      if (t === "slow-2g" || t === "2g" || t === "3g") return true;
      if (typeof conn.downlink === "number" && conn.downlink > 0 && conn.downlink < 4.0) return true;
      if (typeof conn.rtt === "number" && conn.rtt > 350) return true;
    }
  }
  return Date.now() < slowObservedUntilMs;
}

export interface Resolved24mpPolicy {
  mode: Prefetch24mpMode;
  allowNeighbor24mpPrefetch: boolean;
  deferActive24mp: boolean;
  isWeakDetected: boolean;
}

export function resolve24mpFetchPolicy(mode?: Prefetch24mpMode): Resolved24mpPolicy {
  const effectiveMode = mode ?? get24mpPrefetchMode();
  const isWeakDetected = isWeakNetworkFor24mp();
  if (effectiveMode === "on") {
    return {
      mode: "on",
      allowNeighbor24mpPrefetch: true,
      deferActive24mp: false,
      isWeakDetected,
    };
  }
  if (effectiveMode === "off") {
    return {
      mode: "off",
      allowNeighbor24mpPrefetch: false,
      deferActive24mp: true,
      isWeakDetected,
    };
  }
  return {
    mode: "auto",
    allowNeighbor24mpPrefetch: !isWeakDetected,
    deferActive24mp: isWeakDetected,
    isWeakDetected,
  };
}

export function isImageDecoded(url?: string | null): boolean {
  if (!url) return false;
  return decodedImageUrls.has(url);
}

export function markImageDecoded(url?: string | null): void {
  if (!url) return;
  decodedImageUrls.add(url);
}

/**
 * Returns true on Save-Data or slow cellular connections so speculative
 * background prefetching stays conservative.
 */
export function shouldConservativePreload(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  const t = conn.effectiveType;
  return t === "slow-2g" || t === "2g" || t === "3g";
}

/**
 * Preloads and decodes an image URL off the main paint path.
 * Deduplicates concurrent requests and caches decoded completion globally.
 */
export function preloadImage(
  url?: string | null,
  priority: "high" | "low" = "low"
): Promise<boolean> {
  if (!url) return Promise.resolve(false);
  if (decodedImageUrls.has(url)) return Promise.resolve(true);

  const existing = inflightPreloads.get(url);
  if (existing) return existing;

  if (typeof Image === "undefined") return Promise.resolve(false);

  const promise = new Promise<boolean>((resolve) => {
    const img = new Image();
    img.decoding = "async";
    if ("fetchPriority" in img) {
      (img as HTMLImageElement & { fetchPriority: string }).fetchPriority = priority;
    }

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      inflightPreloads.delete(url);
      if (ok) {
        decodedImageUrls.add(url);
      }
      resolve(ok);
    };

    img.onload = () => {
      if (typeof img.decode === "function") {
        img
          .decode()
          .catch(() => undefined)
          .finally(() => finish(true));
      } else {
        finish(true);
      }
    };
    img.onerror = () => finish(false);
    img.src = url;
  });

  inflightPreloads.set(url, promise);
  return promise;
}
