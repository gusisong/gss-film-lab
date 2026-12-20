/**
 * Darkroom Pilot-Lamp unread task state tracker.
 * Stores per-roll seen baselines in localStorage so historical rolls never light up on upgrade.
 */

import { BackgroundJobKind, BackgroundJobRecord, RollSummary } from "../types/api";

export type PilotLampState = "running" | "ready" | "error" | null;

export interface SeenRollState {
  contactReadyCount: number;
  printReadyCount: number;
  seenJobIds: string[];
}

export type SeenTasksMap = Record<string, SeenRollState>;

export interface RollTaskIndicators {
  develop: PilotLampState;
  print: PilotLampState;
  aiNote: PilotLampState;
  testStrip: PilotLampState;
  vaultImport: PilotLampState;
  activeBackgroundLabel: string | null;
  canisterLamp: PilotLampState;
  unreadJobIds: {
    aiNote?: string;
    testStrip?: string;
    vaultImport?: string;
  };
}

const STORAGE_KEY = "filmlab:seen_tasks_v1";
const MAX_SEEN_JOBS_PER_ROLL = 24;

function clampSeenJobIds(ids: string[]): string[] {
  if (ids.length <= MAX_SEEN_JOBS_PER_ROLL) return ids;
  return ids.slice(ids.length - MAX_SEEN_JOBS_PER_ROLL);
}

export function loadSeenTasks(): SeenTasksMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: SeenTasksMap = {};
    for (const [rollId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const item = value as Partial<SeenRollState>;
      out[rollId] = {
        contactReadyCount:
          typeof item.contactReadyCount === "number" && Number.isFinite(item.contactReadyCount)
            ? item.contactReadyCount
            : 0,
        printReadyCount:
          typeof item.printReadyCount === "number" && Number.isFinite(item.printReadyCount)
            ? item.printReadyCount
            : 0,
        seenJobIds: Array.isArray(item.seenJobIds)
          ? clampSeenJobIds(item.seenJobIds.filter((id): id is string => typeof id === "string"))
          : [],
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveSeenTasks(map: SeenTasksMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function getJobsByRoll(jobs: BackgroundJobRecord[], rollId: string): BackgroundJobRecord[] {
  return jobs
    .filter((j) => j.roll_id === rollId)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

/**
 * Seeds baseline seen state for any roll that has never been tracked before
 * (zero false-positive green lamps on first load / upgrade).
 */
export function syncBaselineForRolls(
  current: SeenTasksMap,
  rolls: RollSummary[],
  jobs: BackgroundJobRecord[]
): { map: SeenTasksMap; changed: boolean } {
  let changed = false;
  const next: SeenTasksMap = { ...current };

  for (const roll of rolls) {
    const existing = next[roll.id];
    if (!existing) {
      const completedIds = getJobsByRoll(jobs, roll.id)
        .filter((j) => j.status === "succeeded" || j.status === "failed")
        .map((j) => j.id);
      next[roll.id] = {
        contactReadyCount: roll.contact_ready_count,
        printReadyCount: roll.print_ready_count,
        seenJobIds: clampSeenJobIds(completedIds),
      };
      changed = true;
      continue;
    }

    // Clamp baseline down if user discarded/re-rolled frames (count shrank).
    const clampedContact = Math.min(existing.contactReadyCount, roll.contact_ready_count);
    const clampedPrint = Math.min(existing.printReadyCount, roll.print_ready_count);
    if (
      clampedContact !== existing.contactReadyCount ||
      clampedPrint !== existing.printReadyCount
    ) {
      next[roll.id] = {
        ...existing,
        contactReadyCount: clampedContact,
        printReadyCount: clampedPrint,
      };
      changed = true;
    }
  }

  return { map: changed ? next : current, changed };
}

function resolveKindLamp(
  rollJobs: BackgroundJobRecord[],
  kind: BackgroundJobKind,
  seenSet: Set<string>
): { state: PilotLampState; unreadJobId?: string; runningJob?: BackgroundJobRecord } {
  const kindJobs = rollJobs.filter((j) => j.kind === kind);
  if (kindJobs.length === 0) return { state: null };

  const runningJob = kindJobs.find((j) => j.status === "queued" || j.status === "running");
  if (runningJob) {
    return { state: "running", runningJob };
  }

  const latestTerminal = kindJobs.find((j) => j.status === "succeeded" || j.status === "failed");
  if (!latestTerminal || seenSet.has(latestTerminal.id)) {
    return { state: null };
  }

  return {
    state: latestTerminal.status === "failed" ? "error" : "ready",
    unreadJobId: latestTerminal.id,
  };
}

export function computeRollTaskIndicators(
  roll: RollSummary,
  rollJobs: BackgroundJobRecord[],
  seenMap: SeenTasksMap
): RollTaskIndicators {
  const seen = seenMap[roll.id];
  const seenSet = new Set(seen?.seenJobIds ?? []);

  const develop: PilotLampState =
    roll.developing_count > 0
      ? "running"
      : seen && roll.contact_ready_count > seen.contactReadyCount
        ? "ready"
        : null;

  const print: PilotLampState =
    roll.printing_count > 0
      ? "running"
      : seen && roll.print_ready_count > seen.printReadyCount
        ? "ready"
        : null;

  const ai = resolveKindLamp(rollJobs, "ai_recommend", seenSet);
  const strip = resolveKindLamp(rollJobs, "test_strip", seenSet);
  const imp = resolveKindLamp(rollJobs, "vault_import", seenSet);

  let activeBackgroundLabel: string | null = null;
  if (imp.runningJob) {
    activeBackgroundLabel =
      imp.runningJob.progress_total > 0
        ? `IMPORT · ${imp.runningJob.progress_done}/${imp.runningJob.progress_total}`
        : "IMPORT";
  } else if (ai.runningJob) {
    activeBackgroundLabel = "NOTE · AI";
  } else if (strip.runningJob) {
    activeBackgroundLabel = "STRIP";
  }

  const allStates: PilotLampState[] = [
    develop,
    print,
    ai.state,
    strip.state,
    imp.state,
  ];
  const hasDevOrPrintBar = roll.developing_count > 0 || roll.printing_count > 0;

  let canisterLamp: PilotLampState = null;
  if (allStates.includes("error")) {
    canisterLamp = "error";
  } else if (
    develop === "ready" ||
    print === "ready" ||
    ai.state === "ready" ||
    strip.state === "ready"
  ) {
    canisterLamp = "ready";
  } else if (!hasDevOrPrintBar && activeBackgroundLabel) {
    canisterLamp = "running";
  }

  return {
    develop,
    print,
    aiNote: ai.state,
    testStrip: strip.state,
    vaultImport: imp.state,
    activeBackgroundLabel,
    canisterLamp,
    unreadJobIds: {
      aiNote: ai.unreadJobId,
      testStrip: strip.unreadJobId,
      vaultImport: imp.unreadJobId,
    },
  };
}

export function markRollContactSeen(
  current: SeenTasksMap,
  rollId: string,
  contactReadyCount: number
): SeenTasksMap {
  const existing = current[rollId] ?? {
    contactReadyCount: 0,
    printReadyCount: 0,
    seenJobIds: [],
  };
  if (existing.contactReadyCount >= contactReadyCount) return current;
  const next: SeenTasksMap = {
    ...current,
    [rollId]: {
      ...existing,
      contactReadyCount,
    },
  };
  saveSeenTasks(next);
  return next;
}

export function markRollPrintsSeen(
  current: SeenTasksMap,
  rollId: string,
  printReadyCount: number
): SeenTasksMap {
  const existing = current[rollId] ?? {
    contactReadyCount: 0,
    printReadyCount: 0,
    seenJobIds: [],
  };
  if (existing.printReadyCount >= printReadyCount) return current;
  const next: SeenTasksMap = {
    ...current,
    [rollId]: {
      ...existing,
      printReadyCount,
    },
  };
  saveSeenTasks(next);
  return next;
}

export function markRollJobSeen(
  current: SeenTasksMap,
  rollId: string,
  jobId: string
): SeenTasksMap {
  const existing = current[rollId] ?? {
    contactReadyCount: 0,
    printReadyCount: 0,
    seenJobIds: [],
  };
  if (existing.seenJobIds.includes(jobId)) return current;
  const next: SeenTasksMap = {
    ...current,
    [rollId]: {
      ...existing,
      seenJobIds: clampSeenJobIds([...existing.seenJobIds, jobId]),
    },
  };
  saveSeenTasks(next);
  return next;
}

export function markRollKindJobsSeen(
  current: SeenTasksMap,
  rollId: string,
  jobs: BackgroundJobRecord[],
  kind: BackgroundJobKind
): SeenTasksMap {
  const terminalIds = jobs
    .filter(
      (j) =>
        j.roll_id === rollId &&
        j.kind === kind &&
        (j.status === "succeeded" || j.status === "failed")
    )
    .map((j) => j.id);
  if (terminalIds.length === 0) return current;

  const existing = current[rollId] ?? {
    contactReadyCount: 0,
    printReadyCount: 0,
    seenJobIds: [],
  };
  const merged = new Set(existing.seenJobIds);
  let added = false;
  for (const id of terminalIds) {
    if (!merged.has(id)) {
      merged.add(id);
      added = true;
    }
  }
  if (!added) return current;
  const next: SeenTasksMap = {
    ...current,
    [rollId]: {
      ...existing,
      seenJobIds: clampSeenJobIds(Array.from(merged)),
    },
  };
  saveSeenTasks(next);
  return next;
}
