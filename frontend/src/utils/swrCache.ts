/**
 * Tier-2 SWR (Stale-While-Revalidate) metadata cache persisted in localStorage.
 * Allows Dry Cabinet and PrintFile rolls to open in 0ms with zero spinner on
 * cellular networks while fresh data silently revalidates in the background.
 */

import {
  ArchiveStatsResponse,
  BackgroundJobRecord,
  ModalStatusResponse,
  RollDetail,
  RollSummary,
  StorageStatusResponse,
} from "../types/api";

const BOOTSTRAP_KEY = "filmlab_swr_bootstrap_v1";
const ROLL_DETAILS_KEY = "filmlab_swr_roll_details_v1";
const MAX_CACHED_ROLL_DETAILS = 16;

export interface CachedBootstrapSnapshot {
  rolls: RollSummary[];
  archiveStats: ArchiveStatsResponse | null;
  modalStatus: ModalStatusResponse | null;
  storageStatus: StorageStatusResponse | null;
  activeJobs: BackgroundJobRecord[];
  savedAt: number;
}

type RollDetailCacheMap = Record<string, { detail: RollDetail; ts: number }>;

function safeStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readCachedBootstrap(): CachedBootstrapSnapshot | null {
  const ls = safeStorage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(BOOTSTRAP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedBootstrapSnapshot>;
    if (!parsed || !Array.isArray(parsed.rolls)) return null;
    return {
      rolls: parsed.rolls,
      archiveStats: parsed.archiveStats ?? null,
      modalStatus: parsed.modalStatus ?? null,
      storageStatus: parsed.storageStatus ?? null,
      activeJobs: Array.isArray(parsed.activeJobs) ? parsed.activeJobs : [],
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function writeCachedBootstrap(snapshot: Omit<CachedBootstrapSnapshot, "savedAt">): void {
  const ls = safeStorage();
  if (!ls) return;
  try {
    const payload: CachedBootstrapSnapshot = { ...snapshot, savedAt: Date.now() };
    ls.setItem(BOOTSTRAP_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private browsing restrictions.
  }
}

function readDetailMap(): RollDetailCacheMap {
  const ls = safeStorage();
  if (!ls) return {};
  try {
    const raw = ls.getItem(ROLL_DETAILS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as RollDetailCacheMap;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeDetailMap(map: RollDetailCacheMap): void {
  const ls = safeStorage();
  if (!ls) return;
  const entries = Object.entries(map).sort((a, b) => (b[1].ts ?? 0) - (a[1].ts ?? 0));
  const trimmed: RollDetailCacheMap = {};
  for (const [k, v] of entries.slice(0, MAX_CACHED_ROLL_DETAILS)) {
    trimmed[k] = v;
  }
  try {
    ls.setItem(ROLL_DETAILS_KEY, JSON.stringify(trimmed));
  } catch {
    // If quota exceeded, keep only the 4 most recent rolls.
    try {
      const tiny: RollDetailCacheMap = {};
      for (const [k, v] of entries.slice(0, 4)) tiny[k] = v;
      ls.setItem(ROLL_DETAILS_KEY, JSON.stringify(tiny));
    } catch {
      // Ignore silently.
    }
  }
}

export function readCachedRollDetail(rollId: string): RollDetail | null {
  if (!rollId) return null;
  const map = readDetailMap();
  return map[rollId]?.detail ?? null;
}

export function writeCachedRollDetail(detail: RollDetail): void {
  if (!detail?.id) return;
  const map = readDetailMap();
  map[detail.id] = { detail, ts: Date.now() };
  writeDetailMap(map);
}

export function removeCachedRollDetail(rollId: string): void {
  if (!rollId) return;
  const map = readDetailMap();
  if (!(rollId in map)) return;
  delete map[rollId];
  writeDetailMap(map);
}
