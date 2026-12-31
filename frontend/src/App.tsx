import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CreateRollInput, DevelopRollOptions, filmLabApi } from "./api/client";
import { CanisterPeelModal, CanisterPeelModalState } from "./components/CanisterPeelModal";
import { DevelopingTankOverlay, RollComputeProgressState } from "./components/DevelopingTankOverlay";
import { DryCabinetDoorOverlay } from "./components/DryCabinetDoorOverlay";
import { ModalStatusDrawer } from "./components/ModalStatusDrawer";
import { LabStatusTab } from "./pages/LabStatusPage";
import { ShadowboxView } from "./components/ShadowboxView";
import { HomeViewMode, ShadowboxDisplayMode, TopBar } from "./components/TopBar";
import { localDarkroomEngine } from "./engine/localDarkroomEngine";
import {
  abortRollProxyPreparation,
  blobToBase64,
  clearProxyMemoryCache,
  fetchFrameLinearProxy,
  prepareRollLinearProxies,
} from "./engine/proxyMemoryCache";
import { RollWorkspacePage } from "./pages/RollWorkspacePage";
import { RollsListPage } from "./pages/RollsListPage";
import { blurActiveElement } from "./utils/dom";
import {
  readCachedBootstrap,
  readCachedRollDetail,
  removeCachedRollDetail,
  writeCachedBootstrap,
  writeCachedRollDetail,
} from "./utils/swrCache";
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
  OutputMediumId,
  ProcessMode,
  RollDetail,
  RollSummary,
  ShellCollectionStatsResponse,
  StockId,
  StorageStatusResponse,
  SyncFrameProofItem,
  getStockMeta,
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

const ROLL_RECIPE_BATCH_SIZE = 4;

function isCurrentLinearProxyUrl(url?: string | null): boolean {
  return Boolean(url && (url.includes("-flp4") || url.includes("-flp3")));
}

function formatRecipeLine(
  stock: StockId,
  rating: ExposureRating,
  process: ProcessMode
): string {
  const meta = getStockMeta(stock);
  const eiLabel =
    rating === "box"
      ? "BOX"
      : rating === "over_2_3"
        ? "+⅔ EI"
        : rating === "over_1"
          ? "+1 EI"
          : String(rating).toUpperCase();
  const procLabel =
    process === "normal"
      ? "STD"
      : process === "push_1"
        ? "PUSH+1"
        : process === "push_2"
          ? "PUSH+2"
          : String(process).toUpperCase();
  return `${meta.shortName.toUpperCase()} · ${meta.processLabel} · ${eiLabel} · ${procLabel}`;
}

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
  const initialSwr = useMemo(
    () => (filmLabApi.isDemoMode ? null : readCachedBootstrap()),
    []
  );
  const [rolls, setRolls] = useState<RollSummary[]>(() => initialSwr?.rolls ?? []);
  const [archiveStats, setArchiveStats] = useState<ArchiveStatsResponse | null>(
    () => initialSwr?.archiveStats ?? null
  );
  const [activeRoll, setActiveRoll] = useState<RollDetail | null>(null);
  const [modalStatus, setModalStatus] = useState<ModalStatusResponse | null>(
    () => initialSwr?.modalStatus ?? null
  );
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(
    () => initialSwr?.storageStatus ?? null
  );
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundJobRecord[]>(
    () => initialSwr?.activeJobs ?? []
  );
  const [seenTasks, setSeenTasks] = useState<SeenTasksMap>(() => loadSeenTasks());
  const [loading, setLoading] = useState(true);
  const [deepLinkIntent, setDeepLinkIntent] = useState<ParsedDeepLink | null>(null);
  const [computeProgress, setComputeProgress] = useState<RollComputeProgressState | null>(null);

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
        const boot = await filmLabApi.getBootstrap(signal);
        if (signal?.aborted) return;
        setRolls(boot.rolls);
        setArchiveStats(boot.archive_stats);
        setModalStatus(boot.modal_status);
        setStorageStatus(boot.storage_status);
        setBackgroundJobs(boot.active_jobs);
        applyTaskSnapshots(boot.rolls, boot.active_jobs, boot.modal_status);
        if (!filmLabApi.isDemoMode) {
          writeCachedBootstrap({
            rolls: boot.rolls,
            archiveStats: boot.archive_stats,
            modalStatus: boot.modal_status,
            storageStatus: boot.storage_status,
            activeJobs: boot.active_jobs,
          });
        }
      } catch (err) {
        if (isAbortError(err)) return;
        throw err;
      }
    },
    [applyTaskSnapshots]
  );

  const refreshActiveRoll = useCallback(
    async (rollId: string, signal?: AbortSignal) => {
      const epoch = navigationEpochRef.current;
      try {
        const [detail, boot] = await Promise.all([
          filmLabApi.getRoll(rollId, signal),
          filmLabApi.getBootstrap(signal),
        ]);
        if (signal?.aborted) return;
        setRolls(boot.rolls);
        setArchiveStats(boot.archive_stats);
        setModalStatus(boot.modal_status);
        setStorageStatus(boot.storage_status);
        setBackgroundJobs(boot.active_jobs);
        applyTaskSnapshots(boot.rolls, boot.active_jobs, boot.modal_status);
        if (!filmLabApi.isDemoMode) {
          writeCachedBootstrap({
            rolls: boot.rolls,
            archiveStats: boot.archive_stats,
            modalStatus: boot.modal_status,
            storageStatus: boot.storage_status,
            activeJobs: boot.active_jobs,
          });
          writeCachedRollDetail(detail);
        }
        if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
          setActiveRoll(detail);
        }
      } catch (err) {
        if (isAbortError(err)) return;
        throw err;
      }
    },
    [applyTaskSnapshots]
  );

  useEffect(() => {
    void (async () => {
      try {
        const ok = await filmLabApi.getSession();
        setAuthenticated(ok);
        if (ok) {
          await refreshGlobals();
        }
      } catch {
        setAuthenticated(false);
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

  // Idle background warm of the 7MB Vogel engine pack into permanent versioned CacheStorage.
  useEffect(() => {
    if (!authenticated || filmLabApi.isDemoMode || activeRollId) return;
    const id = window.setTimeout(() => {
      void localDarkroomEngine.prewarmEngineCache();
    }, 1800);
    return () => window.clearTimeout(id);
  }, [activeRollId, authenticated]);

  // Immediate refresh when returning from iOS screen lock / background
  useEffect(() => {
    if (!authenticated) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (activeRollId) {
          void refreshActiveRoll(activeRollId).catch(() => {});
        } else {
          void refreshGlobals().catch(() => {});
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [authenticated, activeRollId, refreshActiveRoll, refreshGlobals]);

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
      abortRollProxyPreparation(rollId);
      activeRollIdRef.current = rollId;
      clearProxyMemoryCache();

      // 0ms SWR reveal from persisted RollDetail cache (or instant summary placeholder).
      if (!filmLabApi.isDemoMode) {
        const cachedDetail = readCachedRollDetail(rollId);
        if (cachedDetail) {
          setActiveRoll(cachedDetail);
        } else {
          const summary = rolls.find((r) => r.id === rollId);
          if (summary) {
            setActiveRoll({
              ...summary,
              frames: [],
              ai_recommendation: null,
            });
          }
        }
      }

      const detail = await filmLabApi.getRoll(rollId);
      if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
        setActiveRoll(detail);
        if (!filmLabApi.isDemoMode) {
          writeCachedRollDetail(detail);
          if (
            !detail.raw_purged &&
            detail.frames.some((f) => !isCurrentLinearProxyUrl(f.linear_proxy_url))
          ) {
            void filmLabApi.prepareOfflineProxies(rollId).catch(() => undefined);
          }
        }
      }
    },
    [rolls]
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
    abortRollProxyPreparation();
    clearProxyMemoryCache();
    setDeepLinkIntent(null);
    setActiveRoll(null);
    void refreshGlobals().catch(() => {});
  };

  const handleCreateRoll = async (input: CreateRollInput) => {
    await filmLabApi.createRoll(input);
    await refreshGlobals();
    setHomeView("shelf");
  };

  const handleRenameRoll = async (title: string) => {
    if (!activeRoll) return;
    const targetId = activeRoll.id;
    const epoch = navigationEpochRef.current;
    const updated = await filmLabApi.renameRoll(targetId, title);
    if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
      setActiveRoll(updated);
    }
    await refreshGlobals();
  };

  const handleRenameRollById = async (rollId: string, title: string) => {
    const epoch = navigationEpochRef.current;
    const updated = await filmLabApi.renameRoll(rollId, title);
    if (navigationEpochRef.current === epoch && activeRollIdRef.current === rollId) {
      setActiveRoll(updated);
    }
    await refreshGlobals();
  };

  const handleDeleteRoll = async (confirmTitle?: string) => {
    if (!activeRoll) return;
    const targetId = activeRoll.id;
    await filmLabApi.deleteRoll(targetId, confirmTitle);
    navigationEpochRef.current += 1;
    activeRollIdRef.current = null;
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    abortRollProxyPreparation();
    clearProxyMemoryCache();
    removeCachedRollDetail(targetId);
    setActiveRoll(null);
    await refreshGlobals();
  };

  const handleDeleteRollById = async (rollId: string) => {
    await filmLabApi.deleteRoll(rollId);
    removeCachedRollDetail(rollId);
    if (activeRollIdRef.current === rollId) {
      navigationEpochRef.current += 1;
      activeRollIdRef.current = null;
      pollAbortRef.current?.abort();
      pollAbortRef.current = null;
      abortRollProxyPreparation();
      clearProxyMemoryCache();
      setActiveRoll(null);
    }
    await refreshGlobals();
  };

  const ensureFrameProxyBuffer = useCallback(
    async (rollId: string, frame: FrameRecord): Promise<ArrayBuffer | null> => {
      if (isCurrentLinearProxyUrl(frame.linear_proxy_url)) {
        const buf = await fetchFrameLinearProxy(frame.id, frame.linear_proxy_url);
        if (buf) return buf;
      }

      const initialManifest = await filmLabApi.getRollOfflineManifest(rollId).catch(() => null);
      if (initialManifest?.has_linear_proxies) {
        const match = initialManifest.frames.find((f) => f.frame_id === frame.id);
        if (match?.linear_proxy_url) {
          const buf = await fetchFrameLinearProxy(frame.id, match.linear_proxy_url);
          if (buf) return buf;
        }
      }

      await filmLabApi.prepareOfflineProxies(rollId).catch(() => undefined);
      for (let attempt = 0; attempt < 35; attempt += 1) {
        await new Promise((r) => window.setTimeout(r, 400));
        const manifest = await filmLabApi.getRollOfflineManifest(rollId);
        const match = manifest.frames.find((f) => f.frame_id === frame.id);
        if (
          match?.linear_proxy_url &&
          (manifest.has_linear_proxies || isCurrentLinearProxyUrl(match.linear_proxy_url))
        ) {
          return await fetchFrameLinearProxy(frame.id, match.linear_proxy_url);
        }
      }
      if (frame.linear_proxy_url) {
        return await fetchFrameLinearProxy(frame.id, frame.linear_proxy_url);
      }
      return null;
    },
    []
  );

  const runLocalRollRecipe = useCallback(
    async (
      rollId: string,
      opts: {
        stock: StockId;
        output_medium?: OutputMediumId | null;
        exposure_rating: ExposureRating;
        process_mode: ProcessMode;
        auto_exposure: boolean;
      },
      onProgress?: (done: number, total: number) => void
    ) => {
      const detail = await filmLabApi.getRoll(rollId);
      if (detail.raw_purged) throw new Error("RAW PURGED · ARCHIVE READ-ONLY");

      const targetFrames = [...detail.frames].sort((a, b) => a.frame_index - b.frame_index);
      if (targetFrames.length === 0) throw new Error("NO FRAMES IN ROLL");

      const engineManifest = await localDarkroomEngine.checkEnginePack();
      if (!engineManifest) throw new Error("LOCAL ENGINE UNAVAILABLE");

      const normBase = normalizeDarkroomParams({
        stock: opts.stock,
        ...(opts.output_medium ? { output_medium: opts.output_medium } : {}),
        exposure_rating: opts.exposure_rating,
        process_mode: opts.process_mode,
        exposure_ev: 0.0,
        lens_filter: { diffusion: "none", color_temp: "none" },
        auto_exposure: opts.auto_exposure,
      });

      const startedAt = performance.now();
      const recipeLine = formatRecipeLine(
        normBase.stock,
        normBase.exposure_rating,
        normBase.process_mode
      );

      setComputeProgress({
        rollId,
        done: 0,
        total: targetFrames.length,
        label: detail.title,
        phase: "preparing",
        recipeLine,
        startedAt,
      });

      // Manual-trigger Phase 1: download only missing compact FLP4/FLP3 proxies into persistent cache.
      const prepResult = await prepareRollLinearProxies(rollId, {
        onProgress: (ready, total) => {
          onProgress?.(ready, total);
          setComputeProgress({
            rollId,
            done: ready,
            total,
            label: detail.title,
            phase: "preparing",
            recipeLine,
            startedAt,
          });
        },
      });
      if (prepResult.status === "error") {
        setComputeProgress(null);
        throw new Error(prepResult.error || "PROXY PREPARATION INCOMPLETE");
      }

      const manifest = await filmLabApi.getRollOfflineManifest(rollId);
      const proxyUrlByFrameId = new Map<string, string>();
      for (const pf of manifest.frames) {
        if (pf.linear_proxy_url) proxyUrlByFrameId.set(pf.frame_id, pf.linear_proxy_url);
      }

      let pendingProofs: SyncFrameProofItem[] = [];
      let recipeSent = false;
      let renderedCount = 0;
      const uploadRef: { current: Promise<void> | null } = { current: null };
      let uploadError: unknown = null;

      const sendChunk = async (proofsToSend: SyncFrameProofItem[], includeRecipe: boolean) => {
        const resp = await filmLabApi.syncOfflineBatch({
          roll_renames: [],
          roll_recipes: includeRecipe
            ? [
                {
                  roll_id: rollId,
                  stock: normBase.stock,
                  output_medium: normBase.output_medium ?? null,
                  exposure_rating: normBase.exposure_rating,
                  process_mode: normBase.process_mode,
                  auto_exposure: Boolean(normBase.auto_exposure),
                },
              ]
            : [],
          frame_selections: [],
          frame_proofs: proofsToSend,
          queue_24mp_frame_ids: [],
        });
        if (resp.errors.length > 0) {
          throw new Error(resp.errors[0]);
        }
      };

      const scheduleChunkUpload = async (forceSyncPhase: boolean) => {
        if (pendingProofs.length === 0 && recipeSent) return;
        if (uploadRef.current) {
          await uploadRef.current;
          if (uploadError) throw uploadError;
        }
        const proofsToSend = pendingProofs;
        pendingProofs = [];
        const includeRecipe = !recipeSent;
        recipeSent = true;
        if (forceSyncPhase) {
          setComputeProgress({
            rollId,
            done: renderedCount,
            total: targetFrames.length,
            label: detail.title,
            phase: "syncing",
            recipeLine,
            startedAt,
          });
        }
        const promise = sendChunk(proofsToSend, includeRecipe).catch((err) => {
          uploadError = err;
        });
        uploadRef.current = promise;
        if (forceSyncPhase) {
          await promise;
          uploadRef.current = null;
          if (uploadError) throw uploadError;
        }
      };

      try {
        for (let i = 0; i < targetFrames.length; i += 1) {
          if (uploadError) throw uploadError;
          const frame = targetFrames[i];
          const proxyUrl = proxyUrlByFrameId.get(frame.id) ?? frame.linear_proxy_url;
          const flpBuf = await fetchFrameLinearProxy(frame.id, proxyUrl);
          if (!flpBuf) {
            throw new Error(`PROXY UNAVAILABLE FOR FRAME ${frame.frame_number}`);
          }

          const rendered = await localDarkroomEngine.renderFrameFromFlp(
            frame.id,
            flpBuf,
            normBase,
            { maxDim: 1200, interactive: false, jpegQuality: 0.88 }
          );
          const jpegB64 = await blobToBase64(rendered.blob);
          pendingProofs.push({
            frame_id: frame.id,
            params: normBase,
            contact_jpeg_base64: jpegB64,
            engine_commit: engineManifest.negs_commit,
            calibration_version: rendered.calibrationVersion,
            reset_baseline: true,
          });

          renderedCount += 1;
          onProgress?.(renderedCount, targetFrames.length);
          setComputeProgress({
            rollId,
            done: renderedCount,
            total: targetFrames.length,
            label: detail.title,
            phase: "rendering",
            recipeLine,
            startedAt,
          });

          // 1-in-flight pipelining: overlap network upload with the next 4 local WASM renders.
          if (pendingProofs.length >= ROLL_RECIPE_BATCH_SIZE) {
            await scheduleChunkUpload(false);
          }
        }

        if (uploadRef.current) {
          setComputeProgress({
            rollId,
            done: renderedCount,
            total: targetFrames.length,
            label: detail.title,
            phase: "syncing",
            recipeLine,
            startedAt,
          });
          await uploadRef.current;
          uploadRef.current = null;
          if (uploadError) throw uploadError;
        }

        if (pendingProofs.length > 0 || !recipeSent) {
          await scheduleChunkUpload(true);
        }

        // Atomic reveal once mac-server returns finalized RollDetail with true server URLs.
        if (activeRollIdRef.current === rollId) {
          await refreshActiveRoll(rollId);
        } else {
          await refreshGlobals();
        }
        playMechanicalSound("timer_bell");
      } finally {
        if (uploadRef.current) {
          await uploadRef.current.catch(() => undefined);
        }
        setComputeProgress(null);
      }
    },
    [refreshActiveRoll, refreshGlobals]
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
      output_medium: opts.output_medium ?? existing?.output_medium ?? null,
      exposure_rating: opts.exposure_rating ?? existing?.exposure_rating ?? "box",
      process_mode: opts.process_mode ?? existing?.process_mode ?? "normal",
      auto_exposure: opts.auto_exposure ?? existing?.auto_exposure ?? false,
    });
  };

  const handleApplyRollStockById = async (
    rollId: string,
    stock: StockId,
    scope: "all",
    opts?: {
      output_medium?: OutputMediumId | null;
      exposure_rating?: ExposureRating;
      process_mode?: ProcessMode;
      auto_exposure?: boolean;
    }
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
      output_medium: opts?.output_medium ?? existing?.output_medium ?? null,
      exposure_rating: opts?.exposure_rating ?? existing?.exposure_rating ?? "box",
      process_mode: opts?.process_mode ?? existing?.process_mode ?? "normal",
      auto_exposure: opts?.auto_exposure ?? existing?.auto_exposure ?? false,
    });
  };

  const handleToggleSelection = async (frame: FrameRecord) => {
    const targetId = activeRoll?.id ?? null;
    const epoch = navigationEpochRef.current;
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
        output_medium: opts.output_medium ?? activeRoll.output_medium ?? null,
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
    if (!frame.linear_proxy_url) {
      void filmLabApi.prepareOfflineProxies(activeRoll.id).catch(() => undefined);
      return null;
    }
    const flpBuf = await fetchFrameLinearProxy(frame.id, frame.linear_proxy_url);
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
    if (!engineManifest) throw new Error("LOCAL ENGINE UNAVAILABLE");

    const flpBuf = await ensureFrameProxyBuffer(targetId, frame);
    if (!flpBuf) throw new Error("LINEAR PROXY UNAVAILABLE");

    const rendered = await localDarkroomEngine.renderFrameFromFlp(frame.id, flpBuf, params, {
      maxDim: 1200,
      interactive: false,
      jpegQuality: 0.88,
    });
    const jpegB64 = await blobToBase64(rendered.blob);
    const resp = await filmLabApi.syncOfflineBatch({
      roll_renames: [],
      roll_recipes: [],
      frame_selections: [],
      frame_proofs: [
        {
          frame_id: frame.id,
          params,
          contact_jpeg_base64: jpegB64,
          engine_commit: engineManifest.negs_commit,
          calibration_version: rendered.calibrationVersion,
          reset_baseline: false,
        },
      ],
      queue_24mp_frame_ids: [],
    });
    if (resp.errors.length > 0) {
      throw new Error(resp.errors[0]);
    }
    await refreshActiveRoll(targetId);
  };

  const handleApplyRollStock = async (
    stock: StockId,
    scope: "all",
    opts?: {
      output_medium?: OutputMediumId | null;
      exposure_rating?: ExposureRating;
      process_mode?: ProcessMode;
      auto_exposure?: boolean;
    },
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
        output_medium: opts?.output_medium ?? activeRoll.output_medium ?? null,
        exposure_rating: opts?.exposure_rating ?? activeRoll.exposure_rating,
        process_mode: opts?.process_mode ?? activeRoll.process_mode,
        auto_exposure: opts?.auto_exposure ?? activeRoll.auto_exposure ?? false,
      },
      onProgress
    );
  };

  const handlePrintRoll = async () => {
    if (!activeRoll) return;
    const targetId = activeRoll.id;
    const epoch = navigationEpochRef.current;
    const updated = await filmLabApi.printRoll(targetId);
    if (navigationEpochRef.current === epoch && activeRollIdRef.current === targetId) {
      setActiveRoll(updated);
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

  const showClosedCabinet = !doorOpen && !activeRoll;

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
          transferProgress={
            computeProgress
              ? { done: computeProgress.done, total: computeProgress.total }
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
            onSetFrameImmichEdition={handleSetFrameImmichEdition}
            onDeleteRollRaw={handleDeleteRollRaw}
            onOpenPeelRoll={() => setPeelModalState({ mode: "roll", roll: activeRoll })}
            onVaultImported={handleVaultImported}
            computeProgress={
              computeProgress && computeProgress.rollId === activeRoll.id
                ? {
                    done: computeProgress.done,
                    total: computeProgress.total,
                    label: computeProgress.label,
                    phase: computeProgress.phase,
                  }
                : null
            }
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
                isDemoMode={filmLabApi.isDemoMode}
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
                computeRollId={computeProgress?.rollId ?? null}
                computeProgress={computeProgress}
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

      {computeProgress && computeProgress.total > 0 && (
        <DevelopingTankOverlay progress={computeProgress} />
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
      />
    </div>
  );
}
export default App;
