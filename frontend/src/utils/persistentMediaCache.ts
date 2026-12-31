/**
 * Tier-2 persistent CacheStorage + in-memory ObjectURL LRU cache for immutable
 * thumbnails (`?v=N`) and canister assets (`/canisters/*.webp`).
 *
 * Ensures PrintFile sleeves and the Dry Cabinet render in 0ms across navigation
 * and PWA restarts without re-hitting cellular networks.
 */

const MEDIA_CACHE_NAME = "filmlab-media-v1";
const MAX_OBJECT_URLS = 180;

const objectUrlLru = new Map<string, string>();
const inFlightMedia = new Map<string, Promise<string | null>>();

function touchObjectUrl(url: string, objUrl: string): void {
  if (objectUrlLru.has(url)) objectUrlLru.delete(url);
  objectUrlLru.set(url, objUrl);
  while (objectUrlLru.size > MAX_OBJECT_URLS) {
    const oldestKey = objectUrlLru.keys().next().value;
    if (oldestKey === undefined) break;
    const oldObjUrl = objectUrlLru.get(oldestKey);
    objectUrlLru.delete(oldestKey);
    if (oldObjUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try {
        URL.revokeObjectURL(oldObjUrl);
      } catch {
        // Ignore
      }
    }
  }
}

export function isCacheableMediaUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  if (url.startsWith("blob:") || url.startsWith("data:")) return false;
  // Never persist retry-busted URLs under separate cache keys.
  if (url.includes("retry=") || url.includes("&r=") || url.includes("?r=")) return false;
  return url.includes("?v=") || url.includes("&v=") || url.startsWith("/canisters/");
}

export function peekCachedObjectUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const hit = objectUrlLru.get(url);
  if (!hit) return null;
  touchObjectUrl(url, hit);
  return hit;
}

async function openMediaCache(): Promise<Cache | null> {
  if (typeof caches === "undefined" || typeof caches.open !== "function") {
    return null;
  }
  try {
    return await caches.open(MEDIA_CACHE_NAME);
  } catch {
    return null;
  }
}

export async function resolveCachedImageUrl(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  if (!isCacheableMediaUrl(url)) return url;

  const ramHit = peekCachedObjectUrl(url);
  if (ramHit) return ramHit;

  const pending = inFlightMedia.get(url);
  if (pending) return pending;

  const task = (async (): Promise<string | null> => {
    const cache = await openMediaCache();
    if (cache) {
      try {
        const match = await cache.match(url);
        if (match) {
          const blob = await match.blob();
          if (blob.size > 0) {
            const objUrl = URL.createObjectURL(blob);
            touchObjectUrl(url, objUrl);
            return objUrl;
          }
        }
      } catch {
        // Fall through to network.
      }
    }

    try {
      const resp = await fetch(url, { credentials: "include" });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      if (blob.size === 0) return null;
      if (cache) {
        try {
          await cache.put(
            url,
            new Response(blob, {
              headers: {
                "Content-Type": blob.type || "image/jpeg",
                "Cache-Control": "private, max-age=31536000, immutable",
              },
            })
          );
        } catch {
          // Ignore quota errors cleanly.
        }
      }
      const objUrl = URL.createObjectURL(blob);
      touchObjectUrl(url, objUrl);
      return objUrl;
    } catch {
      return null;
    }
  })().finally(() => {
    inFlightMedia.delete(url);
  });

  inFlightMedia.set(url, task);
  return task;
}

export async function warmMediaCache(url: string | null | undefined): Promise<void> {
  if (!isCacheableMediaUrl(url)) return;
  if (objectUrlLru.has(url)) return;
  const cache = await openMediaCache();
  if (!cache) return;
  try {
    const hit = await cache.match(url);
    if (hit) return;
    const resp = await fetch(url, { credentials: "include" });
    if (!resp.ok) return;
    const blob = await resp.blob();
    if (blob.size === 0) return;
    await cache.put(
      url,
      new Response(blob, {
        headers: {
          "Content-Type": blob.type || "image/jpeg",
          "Cache-Control": "private, max-age=31536000, immutable",
        },
      })
    );
  } catch {
    // Best-effort warming only.
  }
}
