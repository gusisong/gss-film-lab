/**
 * High-level Local-First Darkroom orchestrator (ADR-049 / ADR-050).
 * Coordinates SW cache messaging, mandatory core base pack hydration, iOS-safe
 * IndexedDB `.flp.gz` linear proxy persistence, persistent local 1200px contact
 * storage, two-phase roll packing, and collapsed `$0` batch sync dispatch.
 */

import { FilmLabApi } from "../api/client";
import {
  EngineManifest,
  getDarkroomWorkerUrl,
  localDarkroomEngine,
} from "../engine/localDarkroomEngine";
import {
  OfflineSyncBatchRequest,
  OfflineSyncBatchResponse,
  STOCK_CATALOG,
} from "../types/api";
import { shouldConservativePreload } from "../utils/imagePreload";
import {
  BasePackMeta,
  PackedRollRecord,
  clearAllLinearProxies,
  clearPackedRolls,
  deletePackedRoll,
  deleteRollLinearProxies,
  getLinearProxyBlob,
  listOutboxItems,
  listPackedRolls,
  loadBasePackMeta,
  putLinearProxyBlob,
  putPackedRoll,
  putSnapshot,
  removeOutboxItems,
  saveBasePackMeta,
} from "./offlineDb";
import {
  clearAllOpfsRolls,
  deleteRollDir,
  readRollFile,
  requestPersistentStorage,
} from "./opfsStore";

const MEDIA_CACHE_NAME = "filmlab-media-v1";

export const REBATE_FONT_URLS = [
  "/fonts/rebate/Montserrat-Medium.otf",
  "/fonts/rebate/Montserrat-SemiBold.otf",
  "/fonts/rebate/LiberationSans-Regular.ttf",
  "/fonts/rebate/LiberationSans-Bold.ttf",
  "/fonts/rebate/SourceCodePro-Regular.otf",
  "/fonts/rebate/SourceCodePro-Medium.otf",
  "/fonts/rebate/SourceCodePro-Semibold.otf",
] as const;

export interface SwCacheStats {
  staticCount: number;
  staticBytes: number;
  mediaCount: number;
  mediaBytes: number;
  printCount: number;
  printBytes: number;
  estimatedBytes: number;
}

export interface PackProgress {
  done: number;
  total: number;
  label: string;
  phase?: "preparing" | "downloading" | "syncing";
}

export interface BasePackStatus {
  ready: boolean;
  needsUpdate: boolean;
  latestVersion: string;
  localMeta: BasePackMeta;
}

async function sendSwMessage<T>(
  payload: Record<string, unknown>,
  timeoutMs = 30000
): Promise<T | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const target = reg?.active || navigator.serviceWorker.controller;
    if (!target) return null;
    return await new Promise<T | null>((resolve) => {
      const channel = new MessageChannel();
      const timer = window.setTimeout(() => resolve(null), timeoutMs);
      channel.port1.onmessage = (event) => {
        window.clearTimeout(timer);
        resolve(event.data as T);
      };
      target.postMessage(payload, [channel.port2]);
    });
  } catch {
    return null;
  }
}

export async function getSwCacheStats(): Promise<SwCacheStats> {
  const empty: SwCacheStats = {
    staticCount: 0,
    staticBytes: 0,
    mediaCount: 0,
    mediaBytes: 0,
    printCount: 0,
    printBytes: 0,
    estimatedBytes: 0,
  };
  const res = await sendSwMessage<SwCacheStats>({ type: "GET_CACHE_STATS" }, 6000);
  return res ?? empty;
}

export async function clearOfflineMediaCaches(): Promise<void> {
  await sendSwMessage<{ ok: boolean }>({ type: "CLEAR_MEDIA_CACHE" }, 6000);
  await clearAllLinearProxies();
  await clearAllOpfsRolls();
  await clearPackedRolls();
}

function getWorkerPathname(): string {
  try {
    const href = getDarkroomWorkerUrl();
    const u = new URL(href, typeof window !== "undefined" ? window.location.origin : "http://localhost");
    if (typeof window !== "undefined" && u.origin === window.location.origin) {
      return u.pathname;
    }
    return u.pathname;
  } catch {
    return "";
  }
}

export function getBasePackUrls(): string[] {
  const urls = new Set<string>([
    "/",
    "/index.html",
    "/manifest.webmanifest",
    "/icon-canister.svg?v=2",
    "/icons/canister-180.png?v=2",
    "/icons/canister-192.png?v=2",
    "/icons/canister-512.png?v=2",
    "/fonts/kinghwa/result.css",
    ...REBATE_FONT_URLS,
  ]);
  if (typeof document !== "undefined") {
    document
      .querySelectorAll<HTMLScriptElement | HTMLLinkElement>(
        'script[src^="/assets/"], link[rel="stylesheet"][href^="/assets/"]'
      )
      .forEach((el) => {
        const raw = el instanceof HTMLScriptElement ? el.getAttribute("src") : el.getAttribute("href");
        if (raw && raw.startsWith("/assets/")) urls.add(raw);
      });
  }
  const workerPath = getWorkerPathname();
  if (workerPath && !workerPath.endsWith(".ts")) {
    urls.add(workerPath);
  }
  for (const meta of Object.values(STOCK_CATALOG)) {
    if (meta.canisterThumbImage) urls.add(meta.canisterThumbImage);
    if (meta.canisterImage) {
      urls.add(meta.canisterImage.replace(/\.png(?=$|\?)/i, ".webp"));
    }
  }
  return Array.from(urls);
}

export function computeBasePackVersion(manifest: EngineManifest | null): string {
  const workerPath = getWorkerPathname() || "dev";
  if (!manifest) return `demo:${workerPath}`;
  return `${manifest.negs_commit}:${manifest.calibration_version}:${workerPath}`;
}

export async function checkBasePackStatus(
  isDemoMode: boolean,
  isOnline: boolean
): Promise<BasePackStatus> {
  const localMeta = loadBasePackMeta();
  if (isDemoMode) {
    return {
      ready: true,
      needsUpdate: false,
      latestVersion: computeBasePackVersion(null),
      localMeta: { ...localMeta, ready: true },
    };
  }
  if (!isOnline) {
    return {
      ready: localMeta.ready,
      needsUpdate: !localMeta.ready,
      latestVersion: localMeta.manifestVersion ?? "",
      localMeta,
    };
  }

  const manifest = await localDarkroomEngine.checkEnginePack(true);
  if (!manifest) {
    return {
      ready: localMeta.ready,
      needsUpdate: !localMeta.ready,
      latestVersion: localMeta.manifestVersion ?? "",
      localMeta,
    };
  }
  const latestVersion = computeBasePackVersion(manifest);
  const upToDate = localMeta.ready && localMeta.manifestVersion === latestVersion;
  return {
    ready: upToDate,
    needsUpdate: !upToDate,
    latestVersion,
    localMeta,
  };
}

export async function hydrateBasePack(
  isDemoMode: boolean,
  onProgress?: (p: PackProgress) => void
): Promise<{ cachedCount: number; skippedCount: number; failedCount: number; manifestVersion: string }> {
  void requestPersistentStorage();
  const urls = getBasePackUrls();
  let engineManifest: EngineManifest | null = null;

  if (!isDemoMode) {
    engineManifest = await localDarkroomEngine.checkEnginePack(true);
    if (engineManifest) {
      urls.push("/engine/engine-manifest.json");
      for (const f of engineManifest.files) {
        if (f?.url) urls.push(f.url);
      }
    }
  }

  const uniqueUrls = Array.from(new Set(urls));
  const total = uniqueUrls.length;
  const manifestVersion = computeBasePackVersion(engineManifest);
  onProgress?.({ done: 0, total, label: "CORE PACK", phase: "downloading" });

  if (isDemoMode) {
    await new Promise((r) => window.setTimeout(r, 60));
    onProgress?.({ done: total, total, label: "CORE PACK", phase: "downloading" });
    saveBasePackMeta({
      ready: true,
      updatedAt: Date.now(),
      cachedCount: total,
      manifestVersion,
    });
    return { cachedCount: total, skippedCount: 0, failedCount: 0, manifestVersion };
  }

  let cachedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  const chunkSize = 12;

  for (let i = 0; i < uniqueUrls.length; i += chunkSize) {
    const chunk = uniqueUrls.slice(i, i + chunkSize);
    const res = await sendSwMessage<{
      ok: boolean;
      cached: number;
      skipped: number;
      failed: number;
    }>({ type: "PRECACHE_URLS", urls: chunk, bucket: "static" }, 45000);
    if (res) {
      cachedCount += res.cached;
      skippedCount += res.skipped;
      failedCount += res.failed;
    } else {
      await Promise.all(
        chunk.map((u) =>
          fetch(u, { credentials: "include" })
            .then((r) => {
              if (r.ok) cachedCount += 1;
              else failedCount += 1;
            })
            .catch(() => {
              failedCount += 1;
            })
        )
      );
    }
    onProgress?.({
      done: Math.min(total, i + chunk.length),
      total,
      label: "CORE PACK",
      phase: "downloading",
    });
  }

  // Warm the WASM engine once online so Worker + WASM + LUTs are verified on-device immediately.
  if (engineManifest && failedCount === 0) {
    await localDarkroomEngine.init(true).catch(() => undefined);
  }

  const ready = failedCount === 0 && Boolean(engineManifest);
  saveBasePackMeta({
    ready,
    updatedAt: Date.now(),
    cachedCount: cachedCount + skippedCount,
    manifestVersion,
  });
  return { cachedCount, skippedCount, failedCount, manifestVersion };
}

/**
 * Persist a locally rendered 1200px JPEG into Cache Storage (`filmlab-media-v1`)
 * so offline edits & RE-ROLLs survive PWA reloads and remain readable by borderExport.ts.
 */
export async function persistLocalContactBlob(
  frameId: string,
  generation: number,
  blob: Blob
): Promise<string> {
  const url = `/api/v1/frames/${encodeURIComponent(frameId)}/contact?v=local-${generation}`;
  if (typeof window !== "undefined" && "caches" in window) {
    try {
      const cache = await window.caches.open(MEDIA_CACHE_NAME);
      const response = new Response(blob, {
        status: 200,
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "private, max-age=31536000, immutable",
        },
      });
      await cache.put(url, response);
      return url;
    } catch {
      // Fallback to object URL below if Cache Storage write is rejected.
    }
  }
  return URL.createObjectURL(blob);
}

export async function packRollOffline(
  rollId: string,
  api: FilmLabApi,
  onProgress?: (p: PackProgress) => void
): Promise<PackedRollRecord> {
  void requestPersistentStorage();
  let [manifest, detail] = await Promise.all([
    api.getRollOfflineManifest(rollId),
    api.getRoll(rollId),
  ]);

  // Phase 1: Ensure mac-server finishes extracting Path A linear proxies before downloading.
  if (
    !api.isDemoMode &&
    !detail.raw_purged &&
    manifest.total_frames > 0 &&
    !manifest.has_linear_proxies
  ) {
    await api.prepareOfflineProxies(rollId).catch(() => undefined);
    let stalledTicks = 0;
    let lastReady = manifest.frames.filter((f) => Boolean(f.linear_proxy_url)).length;
    onProgress?.({
      done: lastReady,
      total: manifest.total_frames,
      label: manifest.roll_title,
      phase: "preparing",
    });

    for (let attempt = 0; attempt < 90; attempt += 1) {
      await new Promise((r) => window.setTimeout(r, 1200));
      manifest = await api.getRollOfflineManifest(rollId);
      const ready = manifest.frames.filter((f) => Boolean(f.linear_proxy_url)).length;
      onProgress?.({
        done: ready,
        total: manifest.total_frames,
        label: manifest.roll_title,
        phase: "preparing",
      });
      if (manifest.has_linear_proxies) break;
      if (ready > lastReady) {
        lastReady = ready;
        stalledTicks = 0;
      } else {
        stalledTicks += 1;
        if (stalledTicks >= 20) break;
      }
    }
    detail = await api.getRoll(rollId);
  }

  await putSnapshot(`roll:${rollId}`, detail);
  if (manifest.ai_recommendation) {
    await putSnapshot(`ai_note:${rollId}`, manifest.ai_recommendation);
  }

  const urls = new Set<string>();
  for (const frame of manifest.frames) {
    for (const u of [
      frame.contact_thumb_url,
      frame.contact_url,
      frame.latent_url,
      frame.baseline_contact_url,
    ]) {
      if (u && !u.startsWith("data:") && !u.startsWith("blob:")) {
        urls.add(u);
      }
    }
  }

  const urlList = Array.from(urls);
  const proxyFrames = manifest.frames.filter((f) => Boolean(f.linear_proxy_url));
  const total = Math.max(1, urlList.length + proxyFrames.length);
  let savedProxyCount = 0;
  let savedProxyBytes = 0;

  onProgress?.({
    done: 0,
    total,
    label: manifest.roll_title,
    phase: "downloading",
  });

  if (!api.isDemoMode && total > 0) {
    const chunkSize = 8;
    for (let i = 0; i < urlList.length; i += chunkSize) {
      const chunk = urlList.slice(i, i + chunkSize);
      const res = await sendSwMessage<{ ok: boolean }>(
        { type: "PRECACHE_URLS", urls: chunk, bucket: "media" },
        30000
      );
      if (!res) {
        await Promise.all(
          chunk.map((u) => fetch(u, { credentials: "include" }).catch(() => undefined))
        );
      }
      onProgress?.({
        done: Math.min(total, i + chunk.length),
        total,
        label: manifest.roll_title,
        phase: "downloading",
      });
    }

    // Phase 2: Download & persist Path A 1200px linear proxies (`.flp.gz`) into IndexedDB (iOS-safe!).
    for (let i = 0; i < proxyFrames.length; i += 1) {
      const pf = proxyFrames[i];
      if (!pf.linear_proxy_url) continue;
      try {
        const res = await fetch(pf.linear_proxy_url, { credentials: "include" });
        if (res.ok) {
          const ab = await res.arrayBuffer();
          const stored = await putLinearProxyBlob(rollId, pf.frame_id, ab);
          if (stored) {
            savedProxyCount += 1;
            savedProxyBytes += ab.byteLength;
          }
        }
      } catch {
        // Track failure via savedProxyCount so UI reports exact verified proxy count.
      }
      onProgress?.({
        done: Math.min(total, urlList.length + i + 1),
        total,
        label: manifest.roll_title,
        phase: "downloading",
      });
    }
  } else {
    await new Promise((r) => window.setTimeout(r, 140));
    savedProxyCount = manifest.total_frames;
    onProgress?.({
      done: total,
      total,
      label: manifest.roll_title,
      phase: "downloading",
    });
  }

  const hasLinearProxies = api.isDemoMode
    ? !detail.raw_purged && manifest.total_frames > 0
    : !detail.raw_purged && proxyFrames.length > 0 && savedProxyCount === proxyFrames.length;

  const record: PackedRollRecord = {
    rollId: manifest.roll_id,
    rollTitle: manifest.roll_title,
    packedAt: Date.now(),
    frameCount: manifest.total_frames,
    cachedUrls: urlList,
    totalBytes: savedProxyBytes || manifest.estimated_total_bytes,
    hasLinearProxies,
    proxyCount: savedProxyCount,
    proxyBytes: savedProxyBytes,
  };
  await putPackedRoll(record);
  return record;
}

/**
 * Read a frame's `.flp.gz` linear proxy from IndexedDB first (iOS-safe);
 * falls back to legacy OPFS, then online fetch (persisting back to IndexedDB).
 */
export async function readFrameLinearProxy(
  rollId: string,
  frameId: string,
  linearProxyUrl?: string | null,
  isOnline = true
): Promise<ArrayBuffer | null> {
  const idbBytes = await getLinearProxyBlob(rollId, frameId);
  if (idbBytes && idbBytes.byteLength > 32) {
    return idbBytes;
  }

  const opfsBytes = await readRollFile(rollId, `${frameId}.flp.gz`);
  if (opfsBytes && opfsBytes.byteLength > 32) {
    const ab = opfsBytes.buffer.slice(
      opfsBytes.byteOffset,
      opfsBytes.byteOffset + opfsBytes.byteLength
    ) as ArrayBuffer;
    void putLinearProxyBlob(rollId, frameId, ab);
    return ab;
  }

  if (!isOnline || !linearProxyUrl) return null;
  try {
    const res = await fetch(linearProxyUrl, { credentials: "include" });
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    if (ab.byteLength <= 32) return null;
    await putLinearProxyBlob(rollId, frameId, ab);
    return ab;
  } catch {
    return null;
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function unpackRollOffline(rollId: string): Promise<void> {
  const existing = await listPackedRolls();
  const target = existing.find((r) => r.rollId === rollId);
  if (target && target.cachedUrls.length > 0) {
    await sendSwMessage<{ ok: boolean }>(
      { type: "EVICT_URLS", urls: target.cachedUrls },
      10000
    );
  }
  await deleteRollLinearProxies(rollId);
  await deleteRollDir(rollId);
  await deletePackedRoll(rollId);
}

export function canAutoPreload(isOnline: boolean): boolean {
  if (!isOnline) return false;
  return !shouldConservativePreload();
}

export async function executeBatchSync(
  api: FilmLabApi,
  options: {
    include24mp: boolean;
    rollId?: string;
    onProgress?: (done: number, total: number) => void;
  }
): Promise<{ response: OfflineSyncBatchResponse; syncedCount: number }> {
  const allItems = await listOutboxItems();
  const items = options.rollId
    ? allItems.filter((item) => item.rollId === options.rollId)
    : allItems;

  const req: OfflineSyncBatchRequest = {
    roll_renames: [],
    roll_recipes: [],
    frame_selections: [],
    frame_proofs: [],
    queue_24mp_frame_ids: [],
  };
  const consumedIds: string[] = [];

  for (const item of items) {
    if (item.kind === "rename" && typeof item.payload.title === "string") {
      req.roll_renames.push({ roll_id: item.rollId, title: item.payload.title });
      consumedIds.push(item.id);
    } else if (item.kind === "roll_recipe" && typeof item.payload.stock === "string") {
      req.roll_recipes = req.roll_recipes ?? [];
      req.roll_recipes.push({
        roll_id: item.rollId,
        stock: item.payload.stock as NonNullable<OfflineSyncBatchRequest["roll_recipes"]>[number]["stock"],
        exposure_rating:
          (item.payload.exposure_rating as NonNullable<OfflineSyncBatchRequest["roll_recipes"]>[number]["exposure_rating"]) ??
          "box",
        process_mode:
          (item.payload.process_mode as NonNullable<OfflineSyncBatchRequest["roll_recipes"]>[number]["process_mode"]) ??
          "normal",
        auto_exposure: Boolean(item.payload.auto_exposure),
      });
      consumedIds.push(item.id);
    } else if (
      item.kind === "selection" &&
      item.frameId &&
      typeof item.payload.selected_for_print === "boolean"
    ) {
      req.frame_selections.push({
        frame_id: item.frameId,
        selected_for_print: item.payload.selected_for_print,
      });
      consumedIds.push(item.id);
    } else if (item.kind === "proof" && item.frameId && item.payload.params) {
      req.frame_proofs.push({
        frame_id: item.frameId,
        params: item.payload.params as OfflineSyncBatchRequest["frame_proofs"][number]["params"],
        contact_jpeg_base64:
          typeof item.payload.contact_jpeg_base64 === "string"
            ? item.payload.contact_jpeg_base64
            : undefined,
        engine_commit:
          typeof item.payload.engine_commit === "string" ? item.payload.engine_commit : undefined,
        calibration_version:
          typeof item.payload.calibration_version === "string"
            ? item.payload.calibration_version
            : undefined,
      });
      consumedIds.push(item.id);
    } else if (item.kind === "queue_24mp" && item.frameId && options.include24mp) {
      req.queue_24mp_frame_ids.push(item.frameId);
      consumedIds.push(item.id);
    }
  }

  if (consumedIds.length === 0) {
    return {
      response: {
        applied_renames: 0,
        applied_roll_recipes: 0,
        applied_selections: 0,
        applied_proofs: 0,
        queued_24mp_jobs: [],
        updated_roll_ids: [],
        errors: [],
      },
      syncedCount: 0,
    };
  }

  options.onProgress?.(0, consumedIds.length);
  const response = await api.syncOfflineBatch(req);
  await removeOutboxItems(consumedIds);
  options.onProgress?.(consumedIds.length, consumedIds.length);
  return { response, syncedCount: consumedIds.length };
}
