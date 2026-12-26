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
