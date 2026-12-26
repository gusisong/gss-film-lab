/**
 * OPFS (Origin Private File System) binary helper & Apple Silicon browser capability probe (ADR-049).
 */

export interface LocalCapabilities {
  webgpu: boolean;
  webgpuVendor: string;
  wasmSimd: boolean;
  opfs: boolean;
  serviceWorker: boolean;
  storagePersisted: boolean;
  usageBytes: number;
  quotaBytes: number;
}

export function isOpfsSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.getDirectory === "function"
  );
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

export async function detectLocalCapabilities(): Promise<LocalCapabilities> {
  let webgpu = false;
  let webgpuVendor = "";
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & {
    gpu?: { requestAdapter: () => Promise<{ info?: { vendor?: string; architecture?: string } } | null> };
  }) : undefined;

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

  let storagePersisted = false;
  let usageBytes = 0;
  let quotaBytes = 0;
  if (nav?.storage) {
    try {
      if (typeof nav.storage.persisted === "function") {
        storagePersisted = await nav.storage.persisted();
      }
    } catch {
      storagePersisted = false;
    }
    try {
      if (typeof nav.storage.estimate === "function") {
        const est = await nav.storage.estimate();
        usageBytes = Number(est.usage || 0);
        quotaBytes = Number(est.quota || 0);
      }
    } catch {
      usageBytes = 0;
      quotaBytes = 0;
    }
  }

  return {
    webgpu,
    webgpuVendor,
    wasmSimd: detectWasmSimd(),
    opfs: isOpfsSupported(),
    serviceWorker: Boolean(nav && "serviceWorker" in nav),
    storagePersisted,
    usageBytes,
    quotaBytes,
  };
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === "undefined" || typeof navigator.storage?.persist !== "function") {
    return false;
  }
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

async function getRollDirectory(rollId: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  if (!isOpfsSupported()) return null;
  try {
    const root = await navigator.storage.getDirectory();
    const rollsDir = await root.getDirectoryHandle("rolls", { create });
    return await rollsDir.getDirectoryHandle(rollId, { create });
  } catch {
    return null;
  }
}

export async function writeRollFile(rollId: string, name: string, bytes: Uint8Array): Promise<boolean> {
  const dir = await getRollDirectory(rollId, true);
  if (!dir) return false;
  try {
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    await writable.write(buf);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function readRollFile(rollId: string, name: string): Promise<Uint8Array | null> {
  const dir = await getRollDirectory(rollId, false);
  if (!dir) return null;
  try {
    const handle = await dir.getFileHandle(name);
    const file = await handle.getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

export async function deleteRollDir(rollId: string): Promise<void> {
  if (!isOpfsSupported()) return;
  try {
    const root = await navigator.storage.getDirectory();
    const rollsDir = await root.getDirectoryHandle("rolls");
    await rollsDir.removeEntry(rollId, { recursive: true });
  } catch {
    // Missing dir is harmless.
  }
}

export async function clearAllOpfsRolls(): Promise<void> {
  if (!isOpfsSupported()) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("rolls", { recursive: true });
  } catch {
    // Harmless if absent.
  }
}

export async function getOpfsUsageBytes(): Promise<number> {
  if (!isOpfsSupported()) return 0;
  async function walk(dir: FileSystemDirectoryHandle): Promise<number> {
    let total = 0;
    const iter = (dir as unknown as { values?: () => AsyncIterable<FileSystemHandle> }).values;
    if (!iter) return 0;
    for await (const handle of iter.call(dir)) {
      if (handle.kind === "file") {
        try {
          const f = await (handle as FileSystemFileHandle).getFile();
          total += f.size;
        } catch {
          // Ignore unreadable file.
        }
      } else if (handle.kind === "directory") {
        total += await walk(handle as FileSystemDirectoryHandle);
      }
    }
    return total;
  }
  try {
    const root = await navigator.storage.getDirectory();
    return await walk(root);
  } catch {
    return 0;
  }
}
