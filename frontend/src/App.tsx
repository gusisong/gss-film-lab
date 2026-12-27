import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CreateRollInput, DevelopRollOptions, filmLabApi } from "./api/client";
import { CanisterPeelModal, CanisterPeelModalState } from "./components/CanisterPeelModal";
import { DryCabinetDoorOverlay } from "./components/DryCabinetDoorOverlay";
import { ModalStatusDrawer } from "./components/ModalStatusDrawer";
import { CorePackGateOverlay } from "./components/offline/CorePackGateOverlay";
import { OfflineBadgeMode } from "./components/offline/OfflineModeBadge";
import { OfflineSyncDock } from "./components/offline/OfflineSyncDock";
import { LabStatusTab } from "./pages/LabStatusPage";
import { ShadowboxView } from "./components/ShadowboxView";
import { HomeViewMode, ShadowboxDisplayMode, TopBar } from "./components/TopBar";
import {
  BasePackMeta,
  OfflinePreferences,
  OutboxRecord,
  PackedRollRecord,
  clearOutbox,
  getSnapshot,
  listOutboxItems,
  listPackedRolls,
  loadBasePackMeta,
  loadOfflinePreferences,
  putSnapshot,
  saveOfflinePreferences,
  upsertOutboxItem,
} from "./offline/offlineDb";
import {
  PackProgress,
  blobToBase64,
  canAutoPreload,
  checkBasePackStatus,
  clearOfflineMediaCaches,
  executeBatchSync,
  hydrateBasePack,
  packRollOffline,
  persistLocalContactBlob,
  readFrameLinearProxy,
  unpackRollOffline,
} from "./offline/offlineManager";
import { localDarkroomEngine } from "./engine/localDarkroomEngine";
import { RollWorkspacePage } from "./pages/RollWorkspacePage";
import { RollsListPage } from "./pages/RollsListPage";
import { blurActiveElement } from "./utils/dom";
import {
  ParsedDeepLink,
  clearPendingSwNavigation,
  consumePendingSwNavigation,
  ensurePushServiceWorker,
  isWebPushSupported,
  parseDeepLinkUrl,
} from "./utils/pushNotifications";
import {
  ArchiveStatsResponse,
  BackgroundJobKind,
  BackgroundJobRecord,
  DarkroomParams,
  ExposureRating,
  FrameRecord,
  ImmichEditionKind,
  ModalStatusResponse,
  ProcessMode,
  RollDetail,
  RollSummary,
  ShellCollectionStatsResponse,
  StockId,
  StorageStatusResponse,
  normalizeDarkroomParams,
} from "./types/api";
import { playMechanicalSound } from "./utils/mechanicalAudio";
import {
  RollTaskIndicators,
  SeenTasksMap,
  computeRollTaskIndicators,
  loadSeenTasks,
  markRollContactSeen,
  markRollKindJobsSeen,
  markRollPrintsSeen,
  saveSeenTasks,
  syncBaselineForRolls,
} from "./utils/taskIndicators";

function rollHasInFlightTasks(roll: RollDetail | null): boolean {
  if (!roll) return false;
  return roll.frames.some(
    (f) =>
      f.status === "uploading" ||
      f.status === "contact_queued" ||
      f.status === "print_queued" ||
      f.border_35mm_status === "pending"
  );
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (typeof err === "object" && err !== null && (err as { name?: string }).name === "AbortError")
  );
}

function createTimeoutSignal(ms: number): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), ms);
  return {
    signal: controller.signal,
    cleanup: () => window.clearTimeout(timer),
  };
}

export function App() {
  const [homeView, setHomeView] = useState<HomeViewMode>("shelf");
  const [shadowboxDisplayMode, setShadowboxDisplayMode] =
    useState<ShadowboxDisplayMode>("shells");
  const [shellStats, setShellStats] = useState<ShellCollectionStatsResponse | null>(null);
  const [peelModalState, setPeelModalState] = useState<CanisterPeelModalState | null>(null);
  const [statusDrawerOpen, setStatusDrawerOpen] = useState(false);
  const [statusDrawerTab, setStatusDrawerTab] = useState<LabStatusTab>("local");
  const [authenticated, setAuthenticated] = useState<boolean>(filmLabApi.isDemoMode);
  const [doorOpen, setDoorOpen] = useState<boolean>(false);
  const [corePackReady, setCorePackReady] = useState<boolean>(() => filmLabApi.isDemoMode);
  const [corePackBusy, setCorePackBusy] = useState<boolean>(false);
  const [corePackError, setCorePackError] = useState<string | null>(null);
  const [corePackProgress, setCorePackProgress] = useState<PackProgress | null>(null);
  const [rolls, setRolls] = useState<RollSummary[]>([]);
  const [archiveStats, setArchiveStats] = useState<ArchiveStatsResponse | null>(null);
  const [activeRoll, setActiveRoll] = useState<RollDetail | null>(null);
  const [modalStatus, setModalStatus] = useState<ModalStatusResponse | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null);
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundJobRecord[]>([]);
  const [seenTasks, setSeenTasks] = useState<SeenTasksMap>(() => loadSeenTasks());
  const [loading, setLoading] = useState(true);
  const [deepLinkIntent, setDeepLinkIntent] = useState<ParsedDeepLink | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  const [offlinePrefs, setOfflinePrefs] = useState<OfflinePreferences>(() =>
    loadOfflinePreferences()
  );
  const [basePackMeta, setBasePackMeta] = useState<BasePackMeta>(() => loadBasePackMeta());
  const [packedRolls, setPackedRolls] = useState<PackedRollRecord[]>([]);
  const [packingProgress, setPackingProgress] = useState<PackProgress | null>(null);
  const [packingRollId, setPackingRollId] = useState<string | null>(null);
  const [outboxItems, setOutboxItems] = useState<OutboxRecord[]>([]);
  const [syncDockOpen, setSyncDockOpen] = useState(false);
  const autoSyncTimerRef = useRef<number | null>(null);
  const syncInFlightRef = useRef<boolean>(false);
  const outboxItemsRef = useRef<OutboxRecord[]>([]);
  outboxItemsRef.current = outboxItems;
  const autoPackAttemptedRef = useRef<Set<string>>(new Set());
  const coreGateCheckedRef = useRef<boolean>(false);
  const pendingDeepLinkRef = useRef<ParsedDeepLink | null>(null);
  const handledNavIdsRef = useRef<Set<string>>(new Set());
  const observedRef = useRef<{
    seeded: boolean;
    rollCounts: Record<string, { contact: number; print: number }>;
    jobStatuses: Record<string, string>;
    modalAlertKey: string;
    playedChimeKeys: Set<string>;
  }>({
    seeded: false,
    rollCounts: {},
    jobStatuses: {},
    modalAlertKey: "",
    playedChimeKeys: new Set(),
  });

  const activeRollIdRef = useRef<string | null>(null);
  const navigationEpochRef = useRef(0);
  const pollAbortRef = useRef<AbortController | null>(null);
  activeRollIdRef.current = activeRoll?.id ?? null;

  const applyTaskSnapshots = useCallback(
    (rollsData: RollSummary[], jobsData: BackgroundJobRecord[] | null, mStatus: ModalStatusResponse) => {
      const safeJobs = jobsData ?? [];
      setSeenTasks((prev) => {
        const synced = syncBaselineForRolls(prev, rollsData, safeJobs);
        if (synced.changed) saveSeenTasks(synced.map);
        return synced.map;
      });

      const obs = observedRef.current;
      const alertKey =
        mStatus.halted_90_triggered || mStatus.health_state === "halted"
          ? "halted"
          : mStatus.warn_80_triggered
            ? "warn80"
            : "";

      if (!obs.seeded) {
        obs.seeded = true;
        for (const r of rollsData) {
          obs.rollCounts[r.id] = {
            contact: r.contact_ready_count,
            print: r.print_ready_count,
          };
        }
        for (const j of safeJobs) {
          obs.jobStatuses[j.id] = j.status;
        }
        obs.modalAlertKey = alertKey;
        return;
      }

      let shouldBell = false;
      let shouldAlert = false;

      for (const r of rollsData) {
        const prev = obs.rollCounts[r.id];
        if (prev) {
          if (r.contact_ready_count > prev.contact && r.developing_count === 0) {
            const key = `dev:${r.id}:${r.contact_ready_count}`;
            if (!obs.playedChimeKeys.has(key)) {
              obs.playedChimeKeys.add(key);
              shouldBell = true;
            }
          }
          if (r.print_ready_count > prev.print && r.printing_count === 0) {
            const key = `print:${r.id}:${r.print_ready_count}`;
            if (!obs.playedChimeKeys.has(key)) {
              obs.playedChimeKeys.add(key);
              shouldBell = true;
            }
          }
        }
        obs.rollCounts[r.id] = {
          contact: r.contact_ready_count,
          print: r.print_ready_count,
        };
      }

      if (jobsData !== null) {
        for (const j of safeJobs) {
          const prevStatus = obs.jobStatuses[j.id];
          if (prevStatus !== j.status) {
            if (
              j.status === "succeeded" &&
              (j.kind === "ai_recommend" || j.kind === "test_strip") &&
              (prevStatus === "queued" || prevStatus === "running" || prevStatus === undefined)
            ) {
              const key = `job-ok:${j.id}`;
              if (!obs.playedChimeKeys.has(key)) {
                obs.playedChimeKeys.add(key);
                shouldBell = true;
              }
            } else if (
              j.status === "failed" &&
              (prevStatus === "queued" || prevStatus === "running" || prevStatus === undefined)
            ) {
              const key = `job-err:${j.id}`;
              if (!obs.playedChimeKeys.has(key)) {
                obs.playedChimeKeys.add(key);
                shouldAlert = true;
              }
            }
          }
          obs.jobStatuses[j.id] = j.status;
        }
      }

      if (alertKey && alertKey !== obs.modalAlertKey) {
        shouldAlert = true;
      }
      obs.modalAlertKey = alertKey;

      if (obs.playedChimeKeys.size > 120) {
        obs.playedChimeKeys.clear();
      }

      if (shouldAlert) {
        playMechanicalSound("alert_chime");
      } else if (shouldBell) {
        playMechanicalSound("timer_bell");
      }
    },
    []
  );

  const refreshGlobals = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const [rollsData, statsData, mStatus, sStatus, jobsData] = await Promise.all([
          filmLabApi.listRolls(signal),
          filmLabApi.getArchiveStats(signal),
          filmLabApi.getModalStatus(signal),
          filmLabApi.getStorageStatus(signal),
          filmLabApi
            .listActiveJobs(undefined, signal, { includeRecent: true })
            .catch(() => null),
        ]);
        if (signal?.aborted) return;
        setRolls(rollsData);
        setArchiveStats(statsData);
        setModalStatus(mStatus);
        setStorageStatus(sStatus);
        if (jobsData !== null) setBackgroundJobs(jobsData);
        applyTaskSnapshots(rollsData, jobsData, mStatus);
        void putSnapshot("rolls_list", rollsData);
        void putSnapshot("archive_stats", statsData);
        void putSnapshot("modal_status", mStatus);
        void putSnapshot("storage_status", sStatus);
      } catch (err) {
        if (isAbortError(err)) return;
        const [cachedRolls, cachedStats, cachedModal, cachedStorage] = await Promise.all([
          getSnapshot<RollSummary[]>("rolls_list"),
          getSnapshot<ArchiveStatsResponse>("archive_stats"),
          getSnapshot<ModalStatusResponse>("modal_status"),
          getSnapshot<StorageStatusResponse>("storage_status"),
        ]);
        if (cachedRolls) {
          setRolls(cachedRolls);
          if (cachedStats) setArchiveStats(cachedStats);
          if (cachedModal) setModalStatus(cachedModal);
          if (cachedStorage) setStorageStatus(cachedStorage);
          return;
        }
        throw err;
      }
    },
    [applyTaskSnapshots]
  );

  const refreshActiveRoll = useCallback(
    async (rollId: string, signal?: AbortSignal) => {
      const epoch = navigationEpochRef.current;
      try {
        const [detail, rollsData, statsData, mStatus, jobsData] = await Promise.all([
          filmLabApi.getRoll(rollId, signal),
          filmLabApi.listRolls(signal),
          filmLabApi.getArchiveStats(signal),
          filmLabApi.getModalStatus(signal),
          filmLabApi
            .listActiveJobs(undefined, signal, { includeRecent: true })
            .catch(() => null),
        ]);
        if (signal?.aborted) return;
        setRolls(rollsData);
        setArchiveStats(statsData);
        setModalStatus(mStatus);
        if (jobsData !== null) setBackgroundJobs(jobsData);
        applyTaskSnapshots(rollsData, jobsData, mStatus);
        void putSnapshot(`roll:${rollId}`, detail);
        void putSnapshot("rolls_list", rollsData);
        void putSnapshot("archive_stats", statsData);
        void putSnapshot("modal_status", mStatus);
        // Only commit activeRoll if user has NOT navigated away or switched rolls while in flight.
        if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
          setActiveRoll(detail);
        }
      } catch (err) {
        if (isAbortError(err)) return;
        const cachedDetail = await getSnapshot<RollDetail>(`roll:${rollId}`);
        if (cachedDetail) {
          if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
            setActiveRoll(cachedDetail);
          }
          return;
        }
        throw err;
      }
    },
    [applyTaskSnapshots]
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const refreshOfflineState = useCallback(async () => {
    const [packed, outbox] = await Promise.all([listPackedRolls(), listOutboxItems()]);
    setPackedRolls(packed);
    setOutboxItems(outbox);
    setBasePackMeta(loadBasePackMeta());
  }, []);

  useEffect(() => {
    void refreshOfflineState();
  }, [refreshOfflineState]);

  const handleUpdateOfflinePrefs = useCallback((patch: Partial<OfflinePreferences>) => {
    setOfflinePrefs((prev) => {
      const next = { ...prev, ...patch };
      saveOfflinePreferences(next);
      return next;
    });
  }, []);

  const ensureCorePackReady = useCallback(async () => {
    if (filmLabApi.isDemoMode) {
      setCorePackReady(true);
      setCorePackError(null);
      return;
    }
    setCorePackBusy(true);
    setCorePackError(null);
    try {
      const status = await checkBasePackStatus(false, isOnline);
      if (status.ready && !status.needsUpdate) {
        setBasePackMeta(loadBasePackMeta());
        setCorePackReady(true);
        return;
      }
      if (!isOnline) {
        setCorePackReady(false);
        setCorePackError("Connect to internet to download core darkroom pack.");
        return;
      }
      const res = await hydrateBasePack(false, (p) => setCorePackProgress(p));
      setBasePackMeta(loadBasePackMeta());
      if (res.failedCount > 0) {
        setCorePackReady(false);
        setCorePackError(`Failed to cache ${res.failedCount} core asset(s). Tap retry.`);
        return;
      }
      setCorePackReady(true);
    } catch (err) {
      setCorePackReady(false);
      setCorePackError(err instanceof Error ? err.message : "Core pack download failed.");
    } finally {
      setCorePackBusy(false);
      setCorePackProgress(null);
    }
  }, [isOnline]);

  useEffect(() => {
    if (!authenticated || loading || !doorOpen || filmLabApi.isDemoMode) return;
    if (coreGateCheckedRef.current) return;
    coreGateCheckedRef.current = true;
    void ensureCorePackReady();
  }, [authenticated, doorOpen, ensureCorePackReady, loading]);

  const handleHydrateBasePack = useCallback(async () => {
    try {
      await hydrateBasePack(filmLabApi.isDemoMode, (p) => setPackingProgress(p));
      setBasePackMeta(loadBasePackMeta());
      setCorePackReady(true);
      setCorePackError(null);
    } finally {
      setPackingProgress(null);
    }
  }, []);

  const handlePackRoll = useCallback(async (rollId: string) => {
    setPackingRollId(rollId);
    try {
      await packRollOffline(rollId, filmLabApi, (p) => setPackingProgress(p));
      const packed = await listPackedRolls();
      setPackedRolls(packed);
    } finally {
      setPackingRollId(null);
      setPackingProgress(null);
    }
  }, []);

  const handleUnpackRoll = useCallback(async (rollId: string) => {
    setPackingRollId(rollId);
    try {
      await unpackRollOffline(rollId);
      const packed = await listPackedRolls();
      setPackedRolls(packed);
    } finally {
      setPackingRollId(null);
    }
  }, []);

  const handleClearMediaCache = useCallback(async () => {
    await clearOfflineMediaCaches();
    autoPackAttemptedRef.current.clear();
    setPackedRolls([]);
  }, []);

  const handleBatchSync = useCallback(
    async (include24mp: boolean, rollId?: string) => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      if (rollId) setPackingRollId(rollId);
      try {
        await executeBatchSync(filmLabApi, {
          include24mp,
          rollId,
          onProgress: (done, total) =>
            setPackingProgress({
              done,
              total,
              label: rollId ? "SYNC" : "ALL",
              phase: "syncing",
            }),
        });
        await refreshOfflineState();
        if (activeRollIdRef.current) {
          await refreshActiveRoll(activeRollIdRef.current);
        } else {
          await refreshGlobals();
        }
      } finally {
        syncInFlightRef.current = false;
        if (rollId) setPackingRollId(null);
        setPackingProgress(null);
      }
    },
    [refreshActiveRoll, refreshGlobals, refreshOfflineState]
  );

  const scheduleSilentAutoSync = useCallback(
    (rollId?: string) => {
      if (!isOnline || filmLabApi.isDemoMode) return;
      if (autoSyncTimerRef.current !== null) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
      autoSyncTimerRef.current = window.setTimeout(() => {
        autoSyncTimerRef.current = null;
        if (syncInFlightRef.current) return;
        syncInFlightRef.current = true;
        void executeBatchSync(filmLabApi, { include24mp: false, rollId })
          .then(async () => {
            await refreshOfflineState();
          })
          .catch(() => {
            // Keep changes safely inside IndexedDB outbox if network drops.
          })
          .finally(() => {
            syncInFlightRef.current = false;
          });
      }, 1500);
    },
    [isOnline, refreshOfflineState]
  );

  // Automatic $0 outbox sync after reconnecting from Airplane Mode (never triggers paid 24MP jobs).
  useEffect(() => {
    if (!isOnline || !authenticated || loading || filmLabApi.isDemoMode) return;
    const hasFreePending = outboxItems.some((item) => item.kind !== "queue_24mp");
    if (!hasFreePending || syncInFlightRef.current) return;
    const timer = window.setTimeout(() => {
      if (!syncInFlightRef.current && navigator.onLine) {
        void handleBatchSync(false).catch(() => {
          // Retain outbox items cleanly for retry.
        });
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [authenticated, handleBatchSync, isOnline, loading, outboxItems]);

  useEffect(() => {
    return () => {
      if (autoSyncTimerRef.current !== null) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
    };
  }, []);

  const handleClearOutbox = useCallback(async () => {
    await clearOutbox();
    setOutboxItems([]);
  }, []);

  useEffect(() => {
    if (!authenticated || loading || !canAutoPreload(isOnline) || !corePackReady) return;
    if (!offlinePrefs.autoPreloadRollPacks || packingRollId) return;
    const packedIds = new Set(packedRolls.map((r) => r.rollId));
    const nextRoll = rolls.find(
      (r) =>
        r.total_frames > 0 &&
        !r.raw_purged &&
        !packedIds.has(r.id) &&
        !autoPackAttemptedRef.current.has(r.id)
    );
    if (!nextRoll) return;
    autoPackAttemptedRef.current.add(nextRoll.id);
    void handlePackRoll(nextRoll.id);
  }, [
    authenticated,
    corePackReady,
    handlePackRoll,
    isOnline,
    loading,
    offlinePrefs.autoPreloadRollPacks,
    packedRolls,
    packingRollId,
    rolls,
  ]);

  useEffect(() => {
    void (async () => {
      try {
        const ok = await filmLabApi.getSession();
        setAuthenticated(ok);
        if (ok) {
          await refreshGlobals();
        }
      } catch {
        const cachedRolls = await getSnapshot<RollSummary[]>("rolls_list");
        if (cachedRolls && cachedRolls.length > 0) {
          setAuthenticated(true);
          setRolls(cachedRolls);
          const [cachedStats, cachedModal, cachedStorage] = await Promise.all([
            getSnapshot<ArchiveStatsResponse>("archive_stats"),
            getSnapshot<ModalStatusResponse>("modal_status"),
            getSnapshot<StorageStatusResponse>("storage_status"),
          ]);
          if (cachedStats) setArchiveStats(cachedStats);
          if (cachedModal) setModalStatus(cachedModal);
          if (cachedStorage) setStorageStatus(cachedStorage);
        } else {
          setAuthenticated(false);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshGlobals]);

  const activeRollBusy = useMemo(() => rollHasInFlightTasks(activeRoll), [activeRoll]);
  const activeRollId = activeRoll?.id ?? null;
  const anyShelfRollBusy = useMemo(
    () => rolls.some((r) => r.developing_count > 0 || r.printing_count > 0),
    [rolls]
  );
  const anyBackgroundJobBusy = useMemo(
    () => backgroundJobs.some((j) => j.status === "queued" || j.status === "running"),
    [backgroundJobs]
  );
  const rollIndicatorsById = useMemo<Record<string, RollTaskIndicators>>(() => {
    const out: Record<string, RollTaskIndicators> = {};
    for (const r of rolls) {
      const rollJobs = backgroundJobs.filter((j) => j.roll_id === r.id);
      out[r.id] = computeRollTaskIndicators(r, rollJobs, seenTasks);
    }
    return out;
  }, [backgroundJobs, rolls, seenTasks]);

  const handleMarkContactSeen = useCallback((rollId: string, contactReadyCount: number) => {
    setSeenTasks((prev) => markRollContactSeen(prev, rollId, contactReadyCount));
  }, []);

  const handleMarkPrintsSeen = useCallback((rollId: string, printReadyCount: number) => {
    setSeenTasks((prev) => markRollPrintsSeen(prev, rollId, printReadyCount));
  }, []);

  const handleMarkJobKindSeen = useCallback(
    (rollId: string, kind: BackgroundJobKind) => {
      setSeenTasks((prev) => markRollKindJobsSeen(prev, rollId, backgroundJobs, kind));
    },
    [backgroundJobs]
  );

  // Sequential non-overlapping 1.5s polling ONLY when current roll, shelf, or background job is active.
  // Aborts cleanly on navigation so stale responses never pull the user back into a closed roll.
  useEffect(() => {
    if (!authenticated) return;
    if (activeRollId) {
      if (!activeRollBusy && !anyBackgroundJobBusy) return;
    } else if (!anyShelfRollBusy && !anyBackgroundJobBusy) {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;
    const controller = new AbortController();
    pollAbortRef.current = controller;

    const tick = async () => {
      try {
        if (activeRollId) {
          await refreshActiveRoll(activeRollId, controller.signal);
        } else {
          await refreshGlobals(controller.signal);
        }
      } catch {
        // Transient polling errors are retried on the next scheduled tick.
      }
      if (!cancelled && !controller.signal.aborted) {
        timerId = window.setTimeout(() => {
          void tick();
        }, 1500);
      }
    };

    timerId = window.setTimeout(() => {
      void tick();
    }, 1500);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      controller.abort();
      if (pollAbortRef.current === controller) {
        pollAbortRef.current = null;
      }
    };
  }, [
    authenticated,
    activeRollId,
    activeRollBusy,
    anyShelfRollBusy,
    anyBackgroundJobBusy,
    refreshActiveRoll,
    refreshGlobals,
  ]);

  // Immediate refresh & reconnect $0 sync when returning from iOS screen lock / background
  useEffect(() => {
    if (!authenticated) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (navigator.onLine) {
          setIsOnline(true);
          const hasFreePending = outboxItemsRef.current.some((item) => item.kind !== "queue_24mp");
          if (!filmLabApi.isDemoMode && hasFreePending && !syncInFlightRef.current) {
            void handleBatchSync(false).catch(() => {});
          }
        }
        if (activeRollId) {
          void refreshActiveRoll(activeRollId);
        } else {
          void refreshGlobals();
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [authenticated, activeRollId, handleBatchSync, refreshActiveRoll, refreshGlobals]);

  const handleVerifyPin = useCallback(
    async (pin: string): Promise<boolean> => {
      const ok = await filmLabApi.login(pin);
      if (!ok) return false;
      setAuthenticated(true);
      setLoading(true);
      try {
        await refreshGlobals();
      } finally {
        setLoading(false);
      }
      return true;
    },
    [refreshGlobals]
  );

  const handleOpenRoll = useCallback(
    async (rollId: string) => {
      navigationEpochRef.current += 1;
      const epoch = navigationEpochRef.current;
      pollAbortRef.current?.abort();
      pollAbortRef.current = null;
      activeRollIdRef.current = rollId;

      // Instant SWR open: show cached snapshot immediately so canister taps feel instantaneous.
      const cachedDetail = await getSnapshot<RollDetail>(`roll:${rollId}`);
      if (
        cachedDetail &&
        navigationEpochRef.current === epoch &&
        activeRollIdRef.current === rollId
      ) {
        setActiveRoll(cachedDetail);
      }

      const hasPendingForRoll = outboxItemsRef.current.some((item) => item.rollId === rollId);
      if (cachedDetail && (!isOnline || hasPendingForRoll)) {
        return;
      }

      const { signal, cleanup } = createTimeoutSignal(cachedDetail ? 8000 : 10000);
      try {
        const detail = await filmLabApi.getRoll(rollId, signal);
        void putSnapshot(`roll:${rollId}`, detail);
        if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
          setActiveRoll(detail);
        }
      } catch (err) {
        if (cachedDetail) return;
        throw err;
      } finally {
        cleanup();
      }
    },
    [isOnline]
  );

  const applyDeepLink = useCallback(
    async (link: ParsedDeepLink) => {
      if (link.drawer === "status") {
        setStatusDrawerOpen(true);
        return;
      }
      if (!link.rollId) return;
      try {
        await handleOpenRoll(link.rollId);
        setStatusDrawerOpen(false);
        setDeepLinkIntent(link);
      } catch {
        // Ignore stale roll deep links gracefully
      }
    },
    [handleOpenRoll]
  );

  const handleIncomingDeepLink = useCallback(
    (rawUrl: string, navId?: string) => {
      if (navId) {
        if (handledNavIdsRef.current.has(navId)) return;
        handledNavIdsRef.current.add(navId);
        if (handledNavIdsRef.current.size > 50) {
          const oldest = handledNavIdsRef.current.values().next().value;
          if (oldest !== undefined) handledNavIdsRef.current.delete(oldest);
        }
      }
      const parsed = parseDeepLinkUrl(rawUrl);
      if (!parsed) return;
      if (authenticated && !loading) {
        setDoorOpen(true);
        void applyDeepLink(parsed);
      } else {
        pendingDeepLinkRef.current = parsed;
      }
    },
    [applyDeepLink, authenticated, loading]
  );

  const handleIncomingDeepLinkRef = useRef(handleIncomingDeepLink);
  handleIncomingDeepLinkRef.current = handleIncomingDeepLink;

  // Capture initial deep link URL (from iOS lock-screen push notification tap) & register push-only SW.
  useEffect(() => {
    const initialLink = parseDeepLinkUrl(window.location.href);
    if (initialLink) {
      pendingDeepLinkRef.current = initialLink;
      window.history.replaceState({}, "", "/");
      void clearPendingSwNavigation();
    } else {
      void consumePendingSwNavigation().then((pending) => {
        if (pending) handleIncomingDeepLinkRef.current(pending.url, pending.id);
      });
    }
    if (!filmLabApi.isDemoMode && isWebPushSupported()) {
      void ensurePushServiceWorker();
    }
  }, []);

  // Consume pending deep link once authenticated and initial data loaded.
  useEffect(() => {
    if (!authenticated || loading) return;
    const pending = pendingDeepLinkRef.current;
    if (!pending) return;
    pendingDeepLinkRef.current = null;
    setDoorOpen(true);
    void applyDeepLink(pending);
  }, [applyDeepLink, authenticated, loading]);

  // Pull durable SW navigation intent when PWA resumes from iOS background/lock-screen.
  useEffect(() => {
    const checkPendingNav = () => {
      void consumePendingSwNavigation().then((pending) => {
        if (pending) handleIncomingDeepLink(pending.url, pending.id);
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        checkPendingNav();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", checkPendingNav);
    window.addEventListener("pageshow", checkPendingNav);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", checkPendingNav);
      window.removeEventListener("pageshow", checkPendingNav);
    };
  }, [handleIncomingDeepLink]);

  // Handle notificationclick messages from /sw.js while app window is already open.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; id?: string; url?: string } | null;
      if (!data || data.type !== "FILMLAB_NAVIGATE" || typeof data.url !== "string") return;
      void clearPendingSwNavigation();
      handleIncomingDeepLink(data.url, typeof data.id === "string" ? data.id : undefined);
    };
    navigator.serviceWorker.addEventListener("message", onSwMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onSwMessage);
  }, [handleIncomingDeepLink]);

  const handleBackFromRoll = () => {
    navigationEpochRef.current += 1;
    activeRollIdRef.current = null;
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    setDeepLinkIntent(null);
    setActiveRoll(null);
    void refreshGlobals();
  };

  const handleCreateRoll = async (input: CreateRollInput) => {
    if (!isOnline) throw new Error("OFFLINE · CONNECT TO CREATE ROLL");
    await filmLabApi.createRoll(input);
    await refreshGlobals();
    setHomeView("shelf");
  };

  const handleRenameRoll = async (title: string) => {
    if (!activeRoll) return;
    const targetId = activeRoll.id;
    const epoch = navigationEpochRef.current;
    if (!isOnline) {
      const updated: RollDetail = { ...activeRoll, title };
      if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
        setActiveRoll(updated);
      }
      const nextRolls = rolls.map((r) => (r.id === targetId ? { ...r, title } : r));
      setRolls(nextRolls);
      await Promise.all([
        putSnapshot(`roll:${targetId}`, updated),
        putSnapshot("rolls_list", nextRolls),
        upsertOutboxItem({
          id: `rename:${targetId}`,
          kind: "rename",
          rollId: targetId,
          payload: { title },
          updatedAt: Date.now(),
        }),
      ]);
      setOutboxItems(await listOutboxItems());
      return;
    }
    const updated = await filmLabApi.renameRoll(targetId, title);
    if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
      setActiveRoll(updated);
    }
    await refreshGlobals();
  };

  const handleRenameRollById = async (rollId: string, title: string) => {
    const epoch = navigationEpochRef.current;
    if (!isOnline) {
      const nextRolls = rolls.map((r) => (r.id === rollId ? { ...r, title } : r));
      setRolls(nextRolls);
      await Promise.all([
        putSnapshot("rolls_list", nextRolls),
        upsertOutboxItem({
          id: `rename:${rollId}`,
          kind: "rename",
          rollId,
          payload: { title },
          updatedAt: Date.now(),
        }),
      ]);
      if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
        setActiveRoll((prev) => {
          if (!prev || prev.id !== rollId) return prev;
          const updated = { ...prev, title };
          void putSnapshot(`roll:${rollId}`, updated);
          return updated;
        });
      }
      setOutboxItems(await listOutboxItems());
      return;
    }
    const updated = await filmLabApi.renameRoll(rollId, title);
    if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
      setActiveRoll(updated);
    }
    await refreshGlobals();
  };

  const handleDeleteRoll = async (confirmTitle?: string) => {
    if (!activeRoll) return;
    if (!isOnline) throw new Error("OFFLINE · CONNECT TO DELETE ROLL");
    const targetId = activeRoll.id;
    await filmLabApi.deleteRoll(targetId, confirmTitle);
    navigationEpochRef.current += 1;
    activeRollIdRef.current = null;
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    setActiveRoll(null);
    await refreshGlobals();
  };

  const handleDeleteRollById = async (rollId: string) => {
    if (!isOnline) throw new Error("OFFLINE · CONNECT TO DELETE ROLL");
    await filmLabApi.deleteRoll(rollId);
    if (activeRollIdRef.current === rollId) {
      navigationEpochRef.current += 1;
      activeRollIdRef.current = null;
      pollAbortRef.current?.abort();
      pollAbortRef.current = null;
      setActiveRoll(null);
    }
    await refreshGlobals();
  };

  const runLocalRollRecipe = useCallback(
    async (
      rollId: string,
      opts: {
        stock: StockId;
        exposure_rating: ExposureRating;
        process_mode: ProcessMode;
        auto_exposure: boolean;
      },
      onProgress?: (done: number, total: number) => void
    ) => {
      const epoch = navigationEpochRef.current;
      let detail =
        activeRoll && activeRoll.id === rollId
          ? activeRoll
          : await getSnapshot<RollDetail>(`roll:${rollId}`);
      if (!detail && isOnline) {
        detail = await filmLabApi.getRoll(rollId);
      }
      if (!detail) throw new Error("DOWNLOAD ROLL PACK FIRST");
      if (detail.raw_purged) throw new Error("RAW PURGED · ARCHIVE READ-ONLY");

      const engineManifest = await localDarkroomEngine.checkEnginePack();
      if (!engineManifest) throw new Error("CORE ENGINE PACK NOT READY");

      const targetFrames = [...detail.frames].sort((a, b) => a.frame_index - b.frame_index);
      if (targetFrames.length === 0) throw new Error("NO FRAMES IN ROLL");

      const normBase = normalizeDarkroomParams({
        stock: opts.stock,
        exposure_rating: opts.exposure_rating,
        process_mode: opts.process_mode,
        exposure_ev: 0.0,
        lens_filter: { diffusion: "none", color_temp: "none" },
        auto_exposure: opts.auto_exposure,
      });

      const updatedFrames: FrameRecord[] = [...targetFrames];
      const proofOutboxItems: OutboxRecord[] = [];
      let renderedCount = 0;

      setPackingRollId(rollId);
      try {
        for (let i = 0; i < targetFrames.length; i += 1) {
          const frame = targetFrames[i];
          const flpBuf = await readFrameLinearProxy(
            rollId,
            frame.id,
            frame.linear_proxy_url,
            false
          );
          if (!flpBuf) {
            throw new Error("LOCAL PROXIES INCOMPLETE · RE-DOWNLOAD ROLL PACK");
          }

          const rendered = await localDarkroomEngine.renderFrameFromFlp(
            frame.id,
            flpBuf,
            normBase,
            { maxDim: 1200, interactive: false, jpegQuality: 0.88 }
          );
          const nextGen = (frame.render_generation || 1) + 1;
          const localUrl = await persistLocalContactBlob(frame.id, nextGen, rendered.blob);
          const updatedFrame: FrameRecord = {
            ...frame,
            params: normBase,
            contact_url: localUrl,
            contact_thumb_url: localUrl,
            baseline_contact_url: null,
            print_url: null,
            print_dirty: false,
            immich_paper_enabled: false,
            immich_35mm_enabled: false,
            render_generation: nextGen,
            status: "contact_ready",
            last_compute_seconds: Number((rendered.elapsedMs / 1000).toFixed(3)),
            last_error: null,
          };
          updatedFrames[i] = updatedFrame;
          renderedCount += 1;

          const jpegB64 = await blobToBase64(rendered.blob);
          proofOutboxItems.push({
            id: `proof:${frame.id}`,
            kind: "proof",
            rollId,
            frameId: frame.id,
            payload: {
              params: normBase,
              contact_jpeg_base64: jpegB64,
              engine_commit: engineManifest.negs_commit,
              calibration_version: rendered.calibrationVersion,
            },
            updatedAt: Date.now(),
          });

          onProgress?.(renderedCount, targetFrames.length);
          setPackingProgress({
            done: renderedCount,
            total: targetFrames.length,
            label: detail.title,
            phase: "downloading",
          });

          if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
            setActiveRoll((prev) => {
              if (!prev || prev.id !== rollId) return prev;
              return {
                ...prev,
                default_stock: normBase.stock,
                stock_locked: true,
                exposure_rating: normBase.exposure_rating,
                process_mode: normBase.process_mode,
                auto_exposure: normBase.auto_exposure,
                latent_count: 0,
                contact_ready_count: targetFrames.length,
                print_ready_count: 0,
                dirty_print_count: 0,
                frames: [...updatedFrames],
              };
            });
          }
        }

        const nextRoll: RollDetail = {
          ...detail,
          default_stock: normBase.stock,
          stock_locked: true,
          exposure_rating: normBase.exposure_rating,
          process_mode: normBase.process_mode,
          auto_exposure: normBase.auto_exposure,
          latent_count: 0,
          contact_ready_count: targetFrames.length,
          print_ready_count: 0,
          dirty_print_count: 0,
          frames: updatedFrames,
        };
        const nextRolls = rolls.map((r) =>
          r.id === rollId
            ? {
                ...r,
                default_stock: normBase.stock,
                stock_locked: true,
                exposure_rating: normBase.exposure_rating,
                process_mode: normBase.process_mode,
                auto_exposure: normBase.auto_exposure,
                latent_count: 0,
                contact_ready_count: targetFrames.length,
                print_ready_count: 0,
                dirty_print_count: 0,
              }
            : r
        );
        setRolls(nextRolls);
        await putSnapshot(`roll:${rollId}`, nextRoll);
        await putSnapshot("rolls_list", nextRolls);

        await upsertOutboxItem({
          id: `roll_recipe:${rollId}`,
          kind: "roll_recipe",
          rollId,
          payload: {
            stock: normBase.stock,
            exposure_rating: normBase.exposure_rating,
            process_mode: normBase.process_mode,
            auto_exposure: normBase.auto_exposure,
          },
          updatedAt: Date.now(),
        });
        for (const item of proofOutboxItems) {
          await upsertOutboxItem(item);
        }
        setOutboxItems(await listOutboxItems());

        if (isOnline) {
          try {
            await executeBatchSync(filmLabApi, {
              include24mp: false,
              rollId,
              onProgress: (done, total) =>
                setPackingProgress({
                  done,
                  total,
                  label: detail!.title,
                  phase: "syncing",
                }),
            });
            await refreshOfflineState();
          } catch {
            // Keep changes safely in IndexedDB outbox for manual sync.
          }
        }
      } finally {
        setPackingRollId(null);
        setPackingProgress(null);
      }
    },
    [activeRoll, isOnline, refreshOfflineState, rolls]
  );

  const handleDevelopRollById = async (rollId: string, opts: DevelopRollOptions) => {
    if (filmLabApi.isDemoMode) {
      const epoch = navigationEpochRef.current;
      const updated = await filmLabApi.developRoll(rollId, opts);
      if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
        setActiveRoll(updated);
      }
      await refreshGlobals();
      return;
    }
    const existing = rolls.find((r) => r.id === rollId);
    await runLocalRollRecipe(rollId, {
      stock: opts.stock ?? existing?.default_stock ?? "kodak_portra_400",
      exposure_rating: opts.exposure_rating ?? existing?.exposure_rating ?? "box",
      process_mode: opts.process_mode ?? existing?.process_mode ?? "normal",
      auto_exposure: opts.auto_exposure ?? existing?.auto_exposure ?? false,
    });
  };

  const handleApplyRollStockById = async (
    rollId: string,
    stock: StockId,
    scope: "all",
    opts?: { exposure_rating?: ExposureRating; process_mode?: ProcessMode; auto_exposure?: boolean }
  ) => {
    if (filmLabApi.isDemoMode) {
      const epoch = navigationEpochRef.current;
      const updated = await filmLabApi.applyRollStock(rollId, stock, scope, opts);
      if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
        setActiveRoll(updated);
      }
      await refreshGlobals();
      return;
    }
    const existing = rolls.find((r) => r.id === rollId);
    await runLocalRollRecipe(rollId, {
      stock,
      exposure_rating: opts?.exposure_rating ?? existing?.exposure_rating ?? "box",
      process_mode: opts?.process_mode ?? existing?.process_mode ?? "normal",
      auto_exposure: opts?.auto_exposure ?? existing?.auto_exposure ?? false,
    });
  };

  const handleToggleSelection = async (frame: FrameRecord) => {
    const targetId = activeRoll?.id ?? null;
    const epoch = navigationEpochRef.current;
    if (!isOnline && targetId) {
      const nextSelected = !frame.selected_for_print;
      const updatedFrame: FrameRecord = { ...frame, selected_for_print: nextSelected };
      let nextRoll: RollDetail | null = null;
      if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
        setActiveRoll((prev) => {
          if (!prev || prev.id !== targetId) return prev;
          const frames = prev.frames.map((f) => (f.id === updatedFrame.id ? updatedFrame : f));
          nextRoll = {
            ...prev,
            frames,
            selected_count: frames.filter((f) => f.selected_for_print).length,
          };
          return nextRoll;
        });
      }
      if (nextRoll) void putSnapshot(`roll:${targetId}`, nextRoll);
      await upsertOutboxItem({
        id: `selection:${frame.id}`,
        kind: "selection",
        rollId: targetId,
        frameId: frame.id,
        payload: { selected_for_print: nextSelected },
        updatedAt: Date.now(),
      });
      setOutboxItems(await listOutboxItems());
      return;
    }
    const updated = await filmLabApi.toggleSelection(frame.id, !frame.selected_for_print);
    if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
      setActiveRoll((prev) => {
        if (!prev || prev.id !== targetId) return prev;
        const frames = prev.frames.map((f) => (f.id === updated.id ? updated : f));
        return {
          ...prev,
          frames,
          selected_count: frames.filter((f) => f.selected_for_print).length,
        };
      });
    }
    await refreshGlobals();
  };

  const handleDeleteFrame = async (frame: FrameRecord) => {
    if (!activeRoll) return;
    if (!isOnline) throw new Error("OFFLINE · CONNECT TO DELETE FRAME");
    await filmLabApi.deleteFrame(frame.id);
    await refreshActiveRoll(activeRoll.id);
  };

  const handleDevelopRoll = async (
    opts: DevelopRollOptions,
    onProgress?: (done: number, total: number) => void
  ) => {
    if (!activeRoll) return;
    if (filmLabApi.isDemoMode) {
      const targetId = activeRoll.id;
      const epoch = navigationEpochRef.current;
      const updated = await filmLabApi.developRoll(targetId, opts);
      if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
        setActiveRoll(updated);
      }
      await refreshGlobals();
      return;
    }
    await runLocalRollRecipe(
      activeRoll.id,
      {
        stock: opts.stock ?? activeRoll.default_stock,
        exposure_rating: opts.exposure_rating ?? activeRoll.exposure_rating,
        process_mode: opts.process_mode ?? activeRoll.process_mode,
        auto_exposure: opts.auto_exposure ?? activeRoll.auto_exposure ?? false,
      },
      onProgress
    );
  };

  const handleLocalEvLivePreview = async (
    frame: FrameRecord,
    params: DarkroomParams
  ): Promise<string | null> => {
    if (filmLabApi.isDemoMode || !activeRoll) return null;
    const flpBuf = await readFrameLinearProxy(
      activeRoll.id,
      frame.id,
      frame.linear_proxy_url,
      false
    );
    if (!flpBuf) return null;
    const rendered = await localDarkroomEngine.renderFrameFromFlp(frame.id, flpBuf, params, {
      maxDim: 640,
      interactive: true,
      jpegQuality: 0.8,
    });
    return URL.createObjectURL(rendered.blob);
  };

  const handleCommitLocalParams = async (frame: FrameRecord, params: DarkroomParams) => {
    const targetId = activeRoll?.id ?? null;
    const epoch = navigationEpochRef.current;

    if (filmLabApi.isDemoMode) {
      const updated = await filmLabApi.reproofFrame(frame.id, params);
      if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
        setActiveRoll((prev) => {
          if (!prev || prev.id !== targetId) return prev;
          const frames = prev.frames.map((f) => (f.id === updated.id ? updated : f));
          return { ...prev, frames };
        });
      }
      await refreshGlobals();
      return;
    }

    if (!targetId) throw new Error("NO ACTIVE ROLL");
    const engineManifest = await localDarkroomEngine.checkEnginePack();
    if (!engineManifest) throw new Error("CORE ENGINE PACK NOT READY");
    const flpBuf = await readFrameLinearProxy(
      targetId,
      frame.id,
      frame.linear_proxy_url,
      false
    );
    if (!flpBuf) throw new Error("DOWNLOAD ROLL PACK TO ADJUST EV");

    const rendered = await localDarkroomEngine.renderFrameFromFlp(frame.id, flpBuf, params, {
      maxDim: 1200,
      interactive: false,
      jpegQuality: 0.88,
    });
    const nextGen = (frame.render_generation || 1) + 1;
    const localUrl = await persistLocalContactBlob(frame.id, nextGen, rendered.blob);
    const preservedBaseline = frame.baseline_contact_url ?? frame.contact_url ?? null;
    const optimistic: FrameRecord = {
      ...frame,
      params,
      contact_url: localUrl,
      contact_thumb_url: localUrl,
      baseline_contact_url: preservedBaseline,
      render_generation: nextGen,
      print_dirty: Boolean(frame.print_url),
      status: frame.print_url ? "print_dirty" : "contact_ready",
      last_compute_seconds: Number((rendered.elapsedMs / 1000).toFixed(3)),
      last_error: null,
    };
    if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
      setActiveRoll((prev) => {
        if (!prev || prev.id !== targetId) return prev;
        const frames = prev.frames.map((f) => (f.id === optimistic.id ? optimistic : f));
        const updated = { ...prev, frames };
        void putSnapshot(`roll:${targetId}`, updated);
        return updated;
      });
    }

    const jpegB64 = await blobToBase64(rendered.blob);
    await upsertOutboxItem({
      id: `proof:${frame.id}`,
      kind: "proof",
      rollId: targetId,
      frameId: frame.id,
      payload: {
        params,
        contact_jpeg_base64: jpegB64,
        engine_commit: engineManifest.negs_commit,
        calibration_version: rendered.calibrationVersion,
      },
      updatedAt: Date.now(),
    });
    setOutboxItems(await listOutboxItems());
    scheduleSilentAutoSync(targetId);
  };

  const handleApplyRollStock = async (
    stock: StockId,
    scope: "all",
    opts?: { exposure_rating?: ExposureRating; process_mode?: ProcessMode; auto_exposure?: boolean },
    onProgress?: (done: number, total: number) => void
  ) => {
    if (!activeRoll) return;
    if (filmLabApi.isDemoMode) {
      const targetId = activeRoll.id;
      const epoch = navigationEpochRef.current;
      const updated = await filmLabApi.applyRollStock(targetId, stock, scope, opts);
      if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
        setActiveRoll(updated);
      }
      await refreshGlobals();
      return;
    }
    await runLocalRollRecipe(
      activeRoll.id,
      {
        stock,
        exposure_rating: opts?.exposure_rating ?? activeRoll.exposure_rating,
        process_mode: opts?.process_mode ?? activeRoll.process_mode,
        auto_exposure: opts?.auto_exposure ?? activeRoll.auto_exposure ?? false,
      },
      onProgress
    );
  };

  const handlePrintRoll = async () => {
    if (!activeRoll) return;
    if (!isOnline) {
      const pendingFrames = activeRoll.frames.filter(
        (f) => f.selected_for_print && (f.status !== "print_ready" || f.print_dirty)
      );
      if (pendingFrames.length === 0) return;
      for (const f of pendingFrames) {
        await upsertOutboxItem({
          id: `queue_24mp:${f.id}`,
          kind: "queue_24mp",
          rollId: activeRoll.id,
          frameId: f.id,
          payload: { frame_number: f.frame_number },
          updatedAt: Date.now(),
        });
      }
      setOutboxItems(await listOutboxItems());
      setSyncDockOpen(true);
      return;
    }
    const targetId = activeRoll.id;
    const epoch = navigationEpochRef.current;
    const updated = await filmLabApi.printRoll(targetId);
    if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
      setActiveRoll(updated);
    }
    await refreshGlobals();
  };

  const handlePrintFrame = async (frame: FrameRecord) => {
    if (!isOnline) {
      if (!activeRoll) return;
      await upsertOutboxItem({
        id: `queue_24mp:${frame.id}`,
        kind: "queue_24mp",
        rollId: activeRoll.id,
        frameId: frame.id,
        payload: { frame_number: frame.frame_number },
        updatedAt: Date.now(),
      });
      setOutboxItems(await listOutboxItems());
      setSyncDockOpen(true);
      return;
    }
    const targetId = activeRoll?.id ?? null;
    const epoch = navigationEpochRef.current;
    const updated = await filmLabApi.printFrame(frame.id);
    if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
      setActiveRoll((prev) => {
        if (!prev || prev.id !== targetId) return prev;
        const frames = prev.frames.map((f) => (f.id === updated.id ? updated : f));
        return { ...prev, frames };
      });
    }
    await refreshGlobals();
  };

  const handleSetFrameImmichEdition = async (
    frame: FrameRecord,
    edition: ImmichEditionKind,
    enabled: boolean
  ) => {
    const targetId = activeRoll?.id ?? null;
    const epoch = navigationEpochRef.current;
    const updated = await filmLabApi.setFrameImmichEdition(frame.id, edition, enabled);
    if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
      setActiveRoll((prev) => {
        if (!prev || prev.id !== targetId) return prev;
        const frames = prev.frames.map((f) => (f.id === updated.id ? updated : f));
        return { ...prev, frames };
      });
    }
  };

  const handleDeleteRollRaw = async () => {
    if (!activeRoll) return;
    await filmLabApi.deleteRollRaw(activeRoll.id);
    await refreshActiveRoll(activeRoll.id);
  };

  const handleVaultImported = async () => {
    if (!activeRoll) return;
    await Promise.all([refreshActiveRoll(activeRoll.id), refreshGlobals()]);
  };

  const refreshShellStats = useCallback(async () => {
    try {
      const data = await filmLabApi.getShellCollectionStats();
      setShellStats(data);
    } catch {
      // Non-critical easter egg stats
    }
  }, []);

  const hasPeeledShells = useMemo(
    () => rolls.some((r) => Boolean(r.donor_shell?.peeled)),
    [rolls]
  );

  const packedRollIds = useMemo(
    () => new Set(packedRolls.map((r) => r.rollId)),
    [packedRolls]
  );
  const packedRecordById = useMemo(() => {
    const map: Record<string, PackedRollRecord> = {};
    for (const r of packedRolls) map[r.rollId] = r;
    return map;
  }, [packedRolls]);
  const pendingCountByRoll = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of outboxItems) {
      map[item.rollId] = (map[item.rollId] ?? 0) + 1;
    }
    return map;
  }, [outboxItems]);
  const pendingSyncCount = outboxItems.length;
  const globalOfflineBadgeMode: OfflineBadgeMode = !isOnline
    ? "offline"
    : packingRollId || packingProgress
      ? "packing"
      : basePackMeta.ready
        ? "local"
        : "cloud";

  const offlineHydratorProps = useMemo(
    () => ({
      isOnline,
      rolls,
      offlinePrefs,
      basePackMeta,
      packedRolls,
      packingProgress,
      packingRollId,
      onUpdatePrefs: handleUpdateOfflinePrefs,
      onHydrateBasePack: handleHydrateBasePack,
      onClearMediaCache: handleClearMediaCache,
      isDemoMode: filmLabApi.isDemoMode,
    }),
    [
      basePackMeta,
      handleClearMediaCache,
      handleHydrateBasePack,
      handleUpdateOfflinePrefs,
      isOnline,
      offlinePrefs,
      packedRolls,
      packingProgress,
      packingRollId,
      rolls,
    ]
  );

  const showClosedCabinet = !doorOpen && !activeRoll;
  const showCorePackGate =
    authenticated && !loading && doorOpen && !filmLabApi.isDemoMode && !corePackReady;

  return (
    <div
      className={`app-shell ${!activeRoll ? "is-viewport-locked" : ""} ${
        showClosedCabinet ? "is-cabinet-dimmed" : "is-cabinet-lit"
      }`}
    >
      <div className="app-grain-overlay" aria-hidden="true" />
      {!activeRoll && (
        <TopBar
          homeView={homeView}
          shadowboxDisplayMode={shadowboxDisplayMode}
          hasPeeledShells={hasPeeledShells}
          isDemoMode={filmLabApi.isDemoMode}
          modalStatus={modalStatus}
          storageStatus={storageStatus}
          offlineBadgeMode={globalOfflineBadgeMode}
          pendingSyncCount={pendingSyncCount}
          isOnline={isOnline}
          transferProgress={
            packingProgress
              ? { done: packingProgress.done, total: packingProgress.total }
              : null
          }
          onToggleHomeView={() =>
            setHomeView((prev) => (prev === "shelf" ? "shadowbox" : "shelf"))
          }
          onToggleShadowboxDisplayMode={() => {
            playMechanicalSound("detent");
            setShadowboxDisplayMode((prev) => (prev === "shells" ? "labels" : "shells"));
          }}
          onOpenStatusDrawer={() => {
            blurActiveElement();
            setStatusDrawerTab("cloud");
            setStatusDrawerOpen(true);
          }}
          onOpenSyncDock={() => {
            blurActiveElement();
            setSyncDockOpen(true);
          }}
          onOpenOfflineSettings={() => {
            blurActiveElement();
            setStatusDrawerTab("local");
            setStatusDrawerOpen(true);
          }}
        />
      )}

      <main
        className={`main-container ${
          !activeRoll && homeView === "shadowbox" ? "is-shadowbox" : ""
        } ${!activeRoll && homeView === "shelf" ? "is-cabinet" : ""} ${
          activeRoll ? "is-workspace" : ""
        }`}
      >
        {!authenticated || (loading && !doorOpen) ? (
          <div className="dry-cabinet-root" aria-hidden="true">
            <div className="dry-cabinet-wall dry-cabinet-wall-left" />
            <div className="dry-cabinet-wall dry-cabinet-wall-right" />
            <div className="dry-cabinet-locked-silhouettes">
              {[0, 1].map((row) => (
                <div key={row} className="locked-silhouette-tier">
                  <div className="locked-silhouette-canister" />
                  <div className="locked-silhouette-canister" />
                  <div className="locked-silhouette-canister" />
                  <div className="dry-cabinet-plank" />
                </div>
              ))}
            </div>
            <div className="dry-cabinet-plinth">
              <span className="dry-cabinet-plinth-grille" />
              <span className="dry-cabinet-plinth-label mono">DRY CABINET · 45% RH</span>
              <span className="dry-cabinet-plinth-grille" />
            </div>
          </div>
        ) : loading ? (
          <div className="darkroom-boot-wait">
            <div className="safelight-orb" />
            <div
              className="mono"
              style={{ fontSize: "12px", letterSpacing: "0.22em", color: "var(--text-muted)" }}
            >
              FILM LAB
            </div>
          </div>
        ) : activeRoll ? (
          <RollWorkspacePage
            key={activeRoll.id}
            roll={activeRoll}
            isDemoMode={filmLabApi.isDemoMode}
            indicators={rollIndicatorsById[activeRoll.id] ?? null}
            onMarkContactSeen={handleMarkContactSeen}
            onMarkPrintsSeen={handleMarkPrintsSeen}
            onMarkJobKindSeen={handleMarkJobKindSeen}
            deepLinkIntent={
              deepLinkIntent && deepLinkIntent.rollId === activeRoll.id
                ? deepLinkIntent
                : null
            }
            onConsumeDeepLink={() => setDeepLinkIntent(null)}
            onBack={handleBackFromRoll}
            onRenameRoll={handleRenameRoll}
            onToggleSelection={handleToggleSelection}
            onDeleteFrame={handleDeleteFrame}
            onDeleteRoll={handleDeleteRoll}
            onDevelopRoll={handleDevelopRoll}
            onLocalEvLivePreview={handleLocalEvLivePreview}
            onCommitLocalParams={handleCommitLocalParams}
            onApplyRollStock={handleApplyRollStock}
            onPrintRoll={handlePrintRoll}
            onPrintFrame={handlePrintFrame}
            onSetFrameImmichEdition={handleSetFrameImmichEdition}
            onDeleteRollRaw={handleDeleteRollRaw}
            onOpenPeelRoll={() => setPeelModalState({ mode: "roll", roll: activeRoll })}
            onVaultImported={handleVaultImported}
            packedRecord={packedRecordById[activeRoll.id] ?? null}
            isPackedLocal={packedRollIds.has(activeRoll.id)}
            isPacking={packingRollId === activeRoll.id}
            packingProgress={packingRollId === activeRoll.id ? packingProgress : null}
            isOnline={isOnline}
            pendingSyncCount={pendingCountByRoll[activeRoll.id] ?? 0}
            onPackRoll={() => void handlePackRoll(activeRoll.id)}
            onUnpackRoll={() => handleUnpackRoll(activeRoll.id)}
            onSyncRoll={() => handleBatchSync(false, activeRoll.id)}
          />
        ) : (
          <div className={`home-spatial-stage ${homeView === "shadowbox" ? "is-view-shadowbox" : "is-view-shelf"}`}>
            <div
              className="home-spatial-layer is-shelf-layer"
              aria-hidden={homeView !== "shelf"}
            >
              <RollsListPage
                rolls={rolls}
                isActive={homeView === "shelf"}
                modalStatus={modalStatus}
                storageStatus={storageStatus}
                rollIndicatorsById={rollIndicatorsById}
                onOpenRoll={(id) => void handleOpenRoll(id)}
                onCreateRoll={handleCreateRoll}
                onSwitchToShadowbox={() => setHomeView("shadowbox")}
                onOpenStatusDrawer={() => {
                  blurActiveElement();
                  setStatusDrawerTab("cloud");
                  setStatusDrawerOpen(true);
                }}
                onRenameRollById={handleRenameRollById}
                onDeleteRollById={handleDeleteRollById}
                onDevelopRollById={handleDevelopRollById}
                onOpenPeelRoll={(target) => setPeelModalState({ mode: "roll", roll: target })}
                onApplyRollStockById={handleApplyRollStockById}
                packedRollIds={packedRollIds}
                packingRollId={packingRollId}
                packingProgress={packingProgress}
                pendingCountByRoll={pendingCountByRoll}
                onPackRoll={handlePackRoll}
                onUnpackRoll={handleUnpackRoll}
                onSyncRoll={(rollId) => handleBatchSync(false, rollId)}
              />
            </div>

            <div
              className="home-spatial-layer is-shadowbox-layer"
              aria-hidden={homeView !== "shadowbox"}
            >
              <ShadowboxView
                rolls={rolls}
                isActive={homeView === "shadowbox"}
                archiveStats={archiveStats}
                shellStats={shellStats}
                displayMode={shadowboxDisplayMode}
                onOpenRoll={(id) => void handleOpenRoll(id)}
                onSwitchToCabinet={() => setHomeView("shelf")}
                onRequestShellStats={() => void refreshShellStats()}
                onSelectShellSpecimen={(entry) =>
                  setPeelModalState({ mode: "specimen", entry })
                }
              />
            </div>
          </div>
        )}
      </main>

      {peelModalState && (
        <CanisterPeelModal
          state={peelModalState}
          onClose={() => setPeelModalState(null)}
          onOpenRoll={(id) => {
            setPeelModalState(null);
            void handleOpenRoll(id);
          }}
          onPeeled={(resp) => {
            if (activeRollIdRef.current === resp.roll.id) {
              setActiveRoll(resp.roll);
            }
            setRolls((prev) =>
              prev.map((r) => (r.id === resp.roll.id ? { ...r, donor_shell: resp.roll.donor_shell } : r))
            );
            void refreshShellStats();
            void refreshGlobals();
          }}
        />
      )}

      {showClosedCabinet && (
        <DryCabinetDoorOverlay
          authenticated={authenticated}
          loading={loading}
          onVerifyPin={handleVerifyPin}
          onDoorOpened={() => setDoorOpen(true)}
        />
      )}

      {showCorePackGate && (
        <CorePackGateOverlay
          isOnline={isOnline}
          progress={corePackProgress}
          error={corePackError}
          busy={corePackBusy}
          onRetry={() => void ensureCorePackReady()}
        />
      )}

      <ModalStatusDrawer
        open={statusDrawerOpen}
        initialTab={statusDrawerTab}
        modalStatus={modalStatus}
        storageStatus={storageStatus}
        isDemoMode={filmLabApi.isDemoMode}
        onClose={() => setStatusDrawerOpen(false)}
        onProbe={async () => {
          const s = await filmLabApi.probeModal();
          setModalStatus(s);
        }}
        onCalibrate={async (val) => {
          const s = await filmLabApi.calibrateLedger(val);
          setModalStatus(s);
        }}
        onUnlock={async () => {
          const s = await filmLabApi.unlockCircuitBreaker();
          setModalStatus(s);
        }}
        onSimulateBudget={async (ratio) => {
          const s = await filmLabApi.simulateBudgetThreshold(ratio);
          setModalStatus(s);
        }}
        offlineHydratorProps={offlineHydratorProps}
      />

      <OfflineSyncDock
        open={syncDockOpen}
        isOnline={isOnline}
        outboxItems={outboxItems}
        onClose={() => setSyncDockOpen(false)}
        onSync={(include24mp) => handleBatchSync(include24mp)}
        onClearOutbox={handleClearOutbox}
      />
    </div>
  );
}
export default App;
