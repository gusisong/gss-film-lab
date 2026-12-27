/**
 * Stateless in-memory 3-frame LRU cache for Path A `.flp.gz` linear proxies
 * and lightweight WebGPU/WASM compute capability probe (ADR-051).
 * Zero disk persistence: all buffers live strictly in RAM and drop cleanly on roll change/close.
 */

const MAX_RAM_PROXIES = 3;
const proxyLru = new Map<string, ArrayBuffer>();

export interface ComputeCapabilities {
  webgpu: boolean;
  webgpuVendor: string;
  wasmSimd: boolean;
}

function lruKey(frameId: string, url: string): string {
  return `${frameId}:${url}`;
}

export async function fetchFrameLinearProxy(
  frameId: string,
  linearProxyUrl: string | null | undefined
): Promise<ArrayBuffer | null> {
  if (!linearProxyUrl) return null;
  const key = lruKey(frameId, linearProxyUrl);
  const hit = proxyLru.get(key);
  if (hit && hit.byteLength > 32) {
    // Refresh recency in insertion-ordered Map
    proxyLru.delete(key);
    proxyLru.set(key, hit);
    return hit;
  }

  try {
    const res = await fetch(linearProxyUrl, { credentials: "include" });
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    if (ab.byteLength <= 32) return null;
    proxyLru.set(key, ab);
    while (proxyLru.size > MAX_RAM_PROXIES) {
      const oldestKey = proxyLru.keys().next().value;
      if (oldestKey === undefined) break;
      proxyLru.delete(oldestKey);
    }
    return ab;
  } catch {
    return null;
  }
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
