/**
 * Zero-dependency IndexedDB store for Film Lab Local-First Offline PWA (ADR-049).
 * Stores SWR API snapshots, packed roll metadata, and idempotently collapsed sync outbox items.
 */

const DB_NAME = "filmlab-offline-db";
const DB_VERSION = 1;
const STORE_SNAPSHOTS = "snapshots";
const STORE_PACKED_ROLLS = "packed_rolls";
const STORE_OUTBOX = "outbox";
const PREFS_STORAGE_KEY = "filmlab_offline_prefs_v1";
const BASE_PACK_META_KEY = "filmlab_base_pack_meta_v1";

export interface OfflinePreferences {
  autoPreloadBasePack: boolean;
  autoPreloadRollPacks: boolean;
}

export interface BasePackMeta {
  ready: boolean;
  updatedAt: number;
  cachedCount: number;
}

export interface PackedRollRecord {
  rollId: string;
  rollTitle: string;
  packedAt: number;
  frameCount: number;
  cachedUrls: string[];
  totalBytes: number;
  hasLinearProxies: boolean;
}

export type OutboxKind = "rename" | "selection" | "proof" | "queue_24mp";

export interface OutboxRecord {
  id: string;
  kind: OutboxKind;
  rollId: string;
  frameId?: string;
  payload: Record<string, unknown>;
  updatedAt: number;
}

interface SnapshotRecord {
  key: string;
  data: unknown;
  updatedAt: number;
}

const DEFAULT_PREFS: OfflinePreferences = {
  autoPreloadBasePack: false,
  autoPreloadRollPacks: false,
};

export function loadOfflinePreferences(): OfflinePreferences {
  if (typeof window === "undefined") return { ...DEFAULT_PREFS };
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<OfflinePreferences>;
    return {
      autoPreloadBasePack: Boolean(parsed.autoPreloadBasePack),
      autoPreloadRollPacks: Boolean(parsed.autoPreloadRollPacks),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveOfflinePreferences(prefs: OfflinePreferences): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

export function loadBasePackMeta(): BasePackMeta {
  if (typeof window === "undefined") return { ready: false, updatedAt: 0, cachedCount: 0 };
  try {
    const raw = window.localStorage.getItem(BASE_PACK_META_KEY);
    if (!raw) return { ready: false, updatedAt: 0, cachedCount: 0 };
    const parsed = JSON.parse(raw) as Partial<BasePackMeta>;
    return {
      ready: Boolean(parsed.ready),
      updatedAt: Number(parsed.updatedAt || 0),
      cachedCount: Number(parsed.cachedCount || 0),
    };
  } catch {
    return { ready: false, updatedAt: 0, cachedCount: 0 };
  }
}

export function saveBasePackMeta(meta: BasePackMeta): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BASE_PACK_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage errors.
  }
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
          db.createObjectStore(STORE_SNAPSHOTS, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_PACKED_ROLLS)) {
          db.createObjectStore(STORE_PACKED_ROLLS, { keyPath: "rollId" });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          db.createObjectStore(STORE_OUTBOX, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function putSnapshot<T>(key: string, data: T): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_SNAPSHOTS, "readwrite");
    const rec: SnapshotRecord = { key, data, updatedAt: Date.now() };
    await idbReq(tx.objectStore(STORE_SNAPSHOTS).put(rec));
  } catch {
    // Non-fatal.
  }
}

export async function getSnapshot<T>(key: string): Promise<T | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  try {
    const tx = db.transaction(STORE_SNAPSHOTS, "readonly");
    const rec = (await idbReq(tx.objectStore(STORE_SNAPSHOTS).get(key))) as
      | SnapshotRecord
      | undefined;
    return rec ? (rec.data as T) : null;
  } catch {
    return null;
  }
}

export async function putPackedRoll(record: PackedRollRecord): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_PACKED_ROLLS, "readwrite");
    await idbReq(tx.objectStore(STORE_PACKED_ROLLS).put(record));
  } catch {
    // Non-fatal.
  }
}

export async function deletePackedRoll(rollId: string): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_PACKED_ROLLS, "readwrite");
    await idbReq(tx.objectStore(STORE_PACKED_ROLLS).delete(rollId));
  } catch {
    // Non-fatal.
  }
}

export async function listPackedRolls(): Promise<PackedRollRecord[]> {
  const db = await openOfflineDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORE_PACKED_ROLLS, "readonly");
    const items = (await idbReq(tx.objectStore(STORE_PACKED_ROLLS).getAll())) as PackedRollRecord[];
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export async function clearPackedRolls(): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_PACKED_ROLLS, "readwrite");
    await idbReq(tx.objectStore(STORE_PACKED_ROLLS).clear());
  } catch {
    // Non-fatal.
  }
}

export async function upsertOutboxItem(item: OutboxRecord): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_OUTBOX, "readwrite");
    await idbReq(tx.objectStore(STORE_OUTBOX).put(item));
  } catch {
    // Non-fatal.
  }
}

export async function listOutboxItems(): Promise<OutboxRecord[]> {
  const db = await openOfflineDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORE_OUTBOX, "readonly");
    const items = (await idbReq(tx.objectStore(STORE_OUTBOX).getAll())) as OutboxRecord[];
    return Array.isArray(items)
      ? items.sort((a, b) => a.updatedAt - b.updatedAt)
      : [];
  } catch {
    return [];
  }
}

export async function removeOutboxItems(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_OUTBOX, "readwrite");
    const store = tx.objectStore(STORE_OUTBOX);
    for (const id of ids) {
      store.delete(id);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal.
  }
}

export async function clearOutbox(): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_OUTBOX, "readwrite");
    await idbReq(tx.objectStore(STORE_OUTBOX).clear());
  } catch {
    // Non-fatal.
  }
}
