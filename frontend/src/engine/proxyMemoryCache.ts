/**
 * Two-tier linear proxy cache (RAM LRU + persistent CacheStorage) and
 * roll-level preparation coordinator for Path A `.flp3.gz` 1200px proxies.
 *
 * Ensures switching frames stays instant while guaranteeing every frame in a
 * roll is persisted locally before the user taps DEV / RE-ROLL.
 */

import { filmLabApi } from "../api/client";

const MAX_RAM_PROXIES = 12;
const FLP_CACHE_NAME = "filmlab-flp-v1";
const PREP_CONCURRENCY = 4;
const MANIFEST_POLL_MS = 500;
const FETCH_RETRY_DELAYS_MS = [400, 1200];

const proxyLru = new Map<string, ArrayBuffer>();
const inFlightFetches = new Map<string, Promise<ArrayBuffer | null>>();

export interface ComputeCapabilities {
  webgpu: boolean;
  webgpuVendor: string;
  wasmSimd: boolean;
}

export interface RollProxyPrepState {
  rollId: string;
  status: "idle" | "preparing" | "ready" | "error";
  ready: number;
  total: number;
  failed: number;
  error: string | null;
}

const prepStates = new Map<string, RollProxyPrepState>();
const prepListeners = new Map<string, Set<(state: RollProxyPrepState) => void>>();
const activePrepJobs = new Map<string, Promise<RollProxyPrepState>>();

function isCurrentFlpUrl(url: string | null | undefined): url is string {
  return Boolean(url && url.includes("-flp3"));
}

function lruKey(frameId: string, url: string): string {
  return `${frameId}:${url}`;
}

function setRamEntry(key: string, ab: ArrayBuffer): void {
  if (proxyLru.has(key)) proxyLru.delete(key);
  proxyLru.set(key, ab);
  while (proxyLru.size > MAX_RAM_PROXIES) {
    const oldestKey = proxyLru.keys().next().value;
    if (oldestKey === undefined) break;
    proxyLru.delete(oldestKey);
  }
}

async function openFlpCache(): Promise<Cache | null> {
  if (typeof caches === "undefined" || typeof caches.open !== "function") {
    return null;
  }
  try {
    return await caches.open(FLP_CACHE_NAME);
  } catch {
    return null;
  }
}

async function readPersistentProxy(url: string): Promise<ArrayBuffer | null> {
  const cache = await openFlpCache();
  if (!cache) return null;
  try {
    const match = await cache.match(url);
    if (!match) return null;
    const ab = await match.arrayBuffer();
    return ab.byteLength > 32 ? ab : null;
  } catch {
    return null;
  }
}

async function writePersistentProxy(url: string, ab: ArrayBuffer): Promise<void> {
  const cache = await openFlpCache();
  if (!cache) return;
  try {
    const resp = new Response(ab.slice(0), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
    await cache.put(url, resp);
  } catch {
    // Ignore storage quota or private-mode CacheStorage errors.
  }
}

export async function isLinearProxyCached(
  frameId: string,
  linearProxyUrl: string | null | undefined
): Promise<boolean> {
  if (!linearProxyUrl) return false;
  const key = lruKey(frameId, linearProxyUrl);
  const hit = proxyLru.get(key);
  if (hit && hit.byteLength > 32) return true;
  const cache = await openFlpCache();
  if (!cache) return false;
  try {
    const match = await cache.match(linearProxyUrl);
    return Boolean(match);
  } catch {
    return false;
  }
}

async function fetchWithRetry(url: string): Promise<ArrayBuffer | null> {
  for (let attempt = 0; attempt <= FETCH_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const res = await fetch(url, { credentials: "include" });
      if (res.ok) {
        const ab = await res.arrayBuffer();
        if (ab.byteLength > 32) return ab;
      } else if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        return null;
      }
    } catch {
      // Transient network error — retry with backoff.
    }
    if (attempt < FETCH_RETRY_DELAYS_MS.length) {
      await new Promise((r) => window.setTimeout(r, FETCH_RETRY_DELAYS_MS[attempt]));
    }
  }
  return null;
}

export async function fetchFrameLinearProxy(
  frameId: string,
  linearProxyUrl: string | null | undefined
): Promise<ArrayBuffer | null> {
  if (!linearProxyUrl) return null;
  const key = lruKey(frameId, linearProxyUrl);
  const hit = proxyLru.get(key);
  if (hit && hit.byteLength > 32) {
    setRamEntry(key, hit);
    return hit;
  }

  const existing = inFlightFetches.get(key);
  if (existing) return existing;

  const task = (async () => {
    const persisted = await readPersistentProxy(linearProxyUrl);
    if (persisted) {
      setRamEntry(key, persisted);
      return persisted;
    }

    const fetched = await fetchWithRetry(linearProxyUrl);
    if (!fetched) return null;
    await writePersistentProxy(linearProxyUrl, fetched);
    setRamEntry(key, fetched);
    return fetched;
  })().finally(() => {
    inFlightFetches.delete(key);
  });

  inFlightFetches.set(key, task);
  return task;
}

function emitPrepState(next: RollProxyPrepState): void {
  prepStates.set(next.rollId, next);
  const listeners = prepListeners.get(next.rollId);
  if (!listeners) return;
  for (const cb of listeners) {
    try {
      cb(next);
    } catch {
      // Isolate listener errors
    }
  }
}

export function getRollProxyPrepState(rollId: string): RollProxyPrepState {
  return (
    prepStates.get(rollId) ?? {
      rollId,
      status: "idle",
      ready: 0,
      total: 0,
      failed: 0,
      error: null,
    }
  );
}

export function subscribeRollProxyPrep(
  rollId: string,
  cb: (state: RollProxyPrepState) => void
): () => void {
  let set = prepListeners.get(rollId);
  if (!set) {
    set = new Set();
    prepListeners.set(rollId, set);
  }
  set.add(cb);
  cb(getRollProxyPrepState(rollId));
  return () => {
    const current = prepListeners.get(rollId);
    if (!current) return;
    current.delete(cb);
    if (current.size === 0) prepListeners.delete(rollId);
  };
}

export function prepareRollLinearProxies(
  rollId: string,
  options?: { forceRetry?: boolean }
): Promise<RollProxyPrepState> {
  const existing = activePrepJobs.get(rollId);
  if (existing) return existing;

  const prev = prepStates.get(rollId);
  if (!options?.forceRetry && prev?.status === "ready") {
    // Re-verify quickly in case roll frames changed? Return cached ready state immediately;
    // callers with a newly added frame can pass forceRetry or invalidate.
    return Promise.resolve(prev);
  }

  const job = (async (): Promise<RollProxyPrepState> => {
    emitPrepState({
      rollId,
      status: "preparing",
      ready: prev?.ready ?? 0,
      total: prev?.total ?? 0,
      failed: 0,
      error: null,
    });

    try {
      let manifest = await filmLabApi.getRollOfflineManifest(rollId);
      const total = manifest.frames.length;
      if (total === 0) {
        const doneState: RollProxyPrepState = {
          rollId,
          status: "ready",
          ready: 0,
          total: 0,
          failed: 0,
          error: null,
        };
        emitPrepState(doneState);
        return doneState;
      }

      const proxyUrlByFrameId = new Map<string, string>();
      const syncManifestUrls = () => {
        for (const f of manifest.frames) {
          if (f.linear_proxy_url && (manifest.has_linear_proxies || isCurrentFlpUrl(f.linear_proxy_url))) {
            proxyUrlByFrameId.set(f.frame_id, f.linear_proxy_url);
          }
        }
      };
      syncManifestUrls();

      const readyIds = new Set<string>();
      const failedIds = new Set<string>();
      const queuedIds = new Set<string>();
      const pendingQueue: Array<{ frameId: string; url: string }> = [];
      let serverPrepTriggered = false;
      let serverDone = manifest.has_linear_proxies && proxyUrlByFrameId.size >= total;

      const emitCurrent = (status: RollProxyPrepState["status"], error: string | null = null) => {
        emitPrepState({
          rollId,
          status,
          ready: readyIds.size,
          total,
          failed: failedIds.size,
          error,
        });
      };

      const enqueueReadyUrls = async () => {
        for (const f of manifest.frames) {
          const fid = f.frame_id;
          if (readyIds.has(fid) || queuedIds.has(fid)) continue;
          const url = proxyUrlByFrameId.get(fid);
          if (!url) continue;
          queuedIds.add(fid);
          if (await isLinearProxyCached(fid, url)) {
            readyIds.add(fid);
          } else {
            pendingQueue.push({ frameId: fid, url });
          }
        }
      };

      await enqueueReadyUrls();
      emitCurrent("preparing");

      if (readyIds.size >= total) {
        const doneState: RollProxyPrepState = {
          rollId,
          status: "ready",
          ready: total,
          total,
          failed: 0,
          error: null,
        };
        emitPrepState(doneState);
        return doneState;
      }

      if (!serverDone) {
        serverPrepTriggered = true;
        await filmLabApi.prepareOfflineProxies(rollId).catch(() => undefined);
      }

      const deadlineAt = performance.now() + Math.max(90_000, total * 10_000);
      let activeWorkers = 0;

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve();
        };

        const pumpWorkers = () => {
          while (activeWorkers < PREP_CONCURRENCY && pendingQueue.length > 0) {
            const item = pendingQueue.shift()!;
            activeWorkers += 1;
            void fetchFrameLinearProxy(item.frameId, item.url)
              .then((ab) => {
                if (ab) {
                  readyIds.add(item.frameId);
                  failedIds.delete(item.frameId);
                } else {
                  failedIds.add(item.frameId);
                }
              })
              .finally(() => {
                activeWorkers -= 1;
                emitCurrent("preparing");
                pumpWorkers();
                checkDone();
              });
          }
        };

        const checkDone = () => {
          if (readyIds.size >= total) {
            finish();
            return;
          }
          if (
            serverDone &&
            pendingQueue.length === 0 &&
            activeWorkers === 0
          ) {
            finish();
          }
        };

        const pollServer = async () => {
          while (!settled && !serverDone) {
            if (performance.now() >= deadlineAt) {
              serverDone = true;
              checkDone();
              return;
            }
            await new Promise((r) => window.setTimeout(r, MANIFEST_POLL_MS));
            if (settled) return;
            try {
              manifest = await filmLabApi.getRollOfflineManifest(rollId);
              syncManifestUrls();
              await enqueueReadyUrls();
              if (
                manifest.has_linear_proxies ||
                proxyUrlByFrameId.size >= total
              ) {
                serverDone = true;
              } else if (!serverPrepTriggered) {
                serverPrepTriggered = true;
                void filmLabApi.prepareOfflineProxies(rollId).catch(() => undefined);
              }
              emitCurrent("preparing");
              pumpWorkers();
              checkDone();
            } catch {
              // Keep polling until deadline.
            }
          }
        };

        pumpWorkers();
        checkDone();
        if (!settled && !serverDone) {
          void pollServer();
        }
      });

      if (readyIds.size >= total) {
        const doneState: RollProxyPrepState = {
          rollId,
          status: "ready",
          ready: total,
          total,
          failed: 0,
          error: null,
        };
        emitPrepState(doneState);
        return doneState;
      }

      const missingCount = Math.max(1, total - readyIds.size);
      const errState: RollProxyPrepState = {
        rollId,
        status: "error",
        ready: readyIds.size,
        total,
        failed: failedIds.size || missingCount,
        error: `${missingCount} frame(s) failed to cache`,
      };
      emitPrepState(errState);
      return errState;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to prepare negatives";
      const errState: RollProxyPrepState = {
        rollId,
        status: "error",
        ready: prev?.ready ?? 0,
        total: prev?.total ?? 0,
        failed: prev?.failed ?? 0,
        error: msg,
      };
      emitPrepState(errState);
      return errState;
    } finally {
      activePrepJobs.delete(rollId);
    }
  })();

  activePrepJobs.set(rollId, job);
  return job;
}

export function clearProxyMemoryCache(): void {
  proxyLru.clear();
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read blob as base64"));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Unexpected FileReader result type"));
        return;
      }
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

function detectWasmSimd(): boolean {
  if (typeof WebAssembly === "undefined" || typeof WebAssembly.validate !== "function") {
    return false;
  }
  try {
    return WebAssembly.validate(
      new Uint8Array([
        0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0,
        253, 15, 253, 98, 11,
      ])
    );
  } catch {
    return false;
  }
}

export async function detectComputeCapabilities(): Promise<ComputeCapabilities> {
  let webgpu = false;
  let webgpuVendor = "";
  const nav =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & {
          gpu?: {
            requestAdapter: () => Promise<{
              info?: { vendor?: string; architecture?: string };
            } | null>;
          };
        })
      : undefined;

  if (nav?.gpu && typeof nav.gpu.requestAdapter === "function") {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        webgpu = true;
        webgpuVendor = adapter.info?.vendor || adapter.info?.architecture || "Metal/GPU";
      }
    } catch {
      webgpu = false;
    }
  }

  return {
    webgpu,
    webgpuVendor,
    wasmSimd: detectWasmSimd(),
  };
}
