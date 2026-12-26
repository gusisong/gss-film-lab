/**
 * High-level Local-First Offline PWA orchestrator (ADR-049).
 * Coordinates SW cache messaging, base pack hydration, roll packing/unpacking,
 * auto-preload policy switches, and collapsed batch sync dispatch.
 */

import { FilmLabApi } from "../api/client";
import {
  OfflineSyncBatchRequest,
  OfflineSyncBatchResponse,
  STOCK_CATALOG,
} from "../types/api";
import { shouldConservativePreload } from "../utils/imagePreload";
import {
  PackedRollRecord,
  clearPackedRolls,
  deletePackedRoll,
  listOutboxItems,
  listPackedRolls,
  putPackedRoll,
  putSnapshot,
  removeOutboxItems,
  saveBasePackMeta,
} from "./offlineDb";
import { clearAllOpfsRolls, deleteRollDir, requestPersistentStorage } from "./opfsStore";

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
}

async function sendSwMessage<T>(payload: Record<string, unknown>, timeoutMs = 30000): Promise<T | null> {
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
  await clearAllOpfsRolls();
  await clearPackedRolls();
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
  ]);
  // Add active canister thumbnails & main webp images from SSOT catalog
  for (const meta of Object.values(STOCK_CATALOG)) {
    if (meta.canisterThumbImage) urls.add(meta.canisterThumbImage);
    if (meta.canisterImage) {
      urls.add(meta.canisterImage.replace(/\.png(?=$|\?)/i, ".webp"));
    }
  }
  return Array.from(urls);
}

export async function hydrateBasePack(
  isDemoMode: boolean,
  onProgress?: (p: PackProgress) => void
): Promise<{ cachedCount: number; skippedCount: number; failedCount: number }> {
  void requestPersistentStorage();
  const urls = getBasePackUrls();
  const total = urls.length;
  onProgress?.({ done: 0, total, label: "BASE PACK" });

  if (isDemoMode) {
    // Demo mode simulates smooth hydration without issuing unnecessary backend fetches
    const mid = Math.max(1, Math.floor(total / 2));
    await new Promise((r) => window.setTimeout(r, 120));
    onProgress?.({ done: mid, total, label: "BASE PACK" });
    await new Promise((r) => window.setTimeout(r, 120));
    onProgress?.({ done: total, total, label: "BASE PACK" });
    saveBasePackMeta({ ready: true, updatedAt: Date.now(), cachedCount: total });
    return { cachedCount: total, skippedCount: 0, failedCount: 0 };
  }

  let cachedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  const chunkSize = 12;

  for (let i = 0; i < urls.length; i += chunkSize) {
    const chunk = urls.slice(i, i + chunkSize);
    const res = await sendSwMessage<{
      ok: boolean;
      cached: number;
      skipped: number;
      failed: number;
    }>({ type: "PRECACHE_URLS", urls: chunk, bucket: "static" }, 25000);
    if (res) {
      cachedCount += res.cached;
      skippedCount += res.skipped;
      failedCount += res.failed;
    } else {
      // SW not active yet: warm browser cache directly as fallback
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
    onProgress?.({ done: Math.min(total, i + chunk.length), total, label: "BASE PACK" });
  }

  saveBasePackMeta({
    ready: failedCount === 0,
    updatedAt: Date.now(),
    cachedCount: cachedCount + skippedCount,
  });
  return { cachedCount, skippedCount, failedCount };
}

export async function packRollOffline(
  rollId: string,
  api: FilmLabApi,
  onProgress?: (p: PackProgress) => void
): Promise<PackedRollRecord> {
  void requestPersistentStorage();
  const [manifest, detail] = await Promise.all([
    api.getRollOfflineManifest(rollId),
    api.getRoll(rollId),
  ]);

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
  const total = Math.max(1, urlList.length);
  onProgress?.({ done: 0, total, label: manifest.roll_title });

  if (!api.isDemoMode && urlList.length > 0) {
    const chunkSize = 8;
    for (let i = 0; i < urlList.length; i += chunkSize) {
      const chunk = urlList.slice(i, i + chunkSize);
      const res = await sendSwMessage<{ ok: boolean }>(
        { type: "PRECACHE_URLS", urls: chunk, bucket: "media" },
        25000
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
      });
    }
  } else {
    await new Promise((r) => window.setTimeout(r, 140));
    onProgress?.({ done: total, total, label: manifest.roll_title });
  }

  const record: PackedRollRecord = {
    rollId: manifest.roll_id,
    rollTitle: manifest.roll_title,
    packedAt: Date.now(),
    frameCount: manifest.total_frames,
    cachedUrls: urlList,
    totalBytes: manifest.estimated_total_bytes,
    hasLinearProxies: manifest.has_linear_proxies,
  };
  await putPackedRoll(record);
  return record;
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
  await deleteRollDir(rollId);
  await deletePackedRoll(rollId);
}

export function canAutoPreload(isOnline: boolean): boolean {
  if (!isOnline) return false;
  return !shouldConservativePreload();
}

export async function executeBatchSync(
  api: FilmLabApi,
  options: { include24mp: boolean }
): Promise<{ response: OfflineSyncBatchResponse; syncedCount: number }> {
  const items = await listOutboxItems();
  const req: OfflineSyncBatchRequest = {
    roll_renames: [],
    frame_selections: [],
    frame_proofs: [],
    queue_24mp_frame_ids: [],
  };
  const consumedIds: string[] = [];

  for (const item of items) {
    if (item.kind === "rename" && typeof item.payload.title === "string") {
      req.roll_renames.push({ roll_id: item.rollId, title: item.payload.title });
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

  const response = await api.syncOfflineBatch(req);
  await removeOutboxItems(consumedIds);
  return { response, syncedCount: consumedIds.length };
}
