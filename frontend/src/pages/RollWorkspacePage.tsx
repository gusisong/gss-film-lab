import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePinchHierarchy } from "../hooks/usePinchHierarchy";
import { useWorkspaceSwipeGestures, WorkspaceTab } from "../hooks/useWorkspaceSwipeGestures";
import {
  IconBack,
  IconContactSheet,
  IconMore,
  IconPeelCorner,
  IconPencil,
  IconPlus,
  IconPrintFrame24M,
  IconShieldAlert,
  IconSleeve6x6,
  IconTrash,
} from "../components/icons/EtchedIcons";
import { DevelopRollOptions, filmLabApi } from "../api/client";
import {
  AiRollRecommendation,
  BackgroundJobKind,
  BackgroundJobRecord,
  BorderMode,
  DarkroomParams,
  EvBracketApplyInput,
  ExposureRating,
  FrameRecord,
  ProcessMode,
  RollDetail,
  StockId,
  UploadProgress,
  VaultImportResponse,
  getStockMeta,
} from "../types/api";
import { ParsedDeepLink } from "../utils/pushNotifications";
import { RollTaskIndicators } from "../utils/taskIndicators";
import { ContactSheetExportModal } from "../components/ContactSheetExportModal";
import { DarkroomToast } from "../components/DarkroomToast";
import { FilmStockDrawer } from "../components/FilmStockDrawer";
import { FilmStripModal, StripSlot } from "../components/FilmStripModal";
import { PrinterNoteDrawer } from "../components/PrinterNoteDrawer";
import { PrintLightboxModal } from "../components/PrintLightboxModal";
import { ServerVaultDrawer } from "../components/ServerVaultDrawer";
import { TestStripModal } from "../components/TestStripModal";
import { DryingRoomPanel } from "../components/workspace/DryingRoomPanel";
import { PrintFileSleeveView } from "../components/workspace/PrintFileSleeveView";
import { RollDangerModals } from "../components/workspace/RollDangerModals";
import { getDonorShellVisual } from "../config/donorShells";
import { formatRollDateFull } from "../utils/dateFormat";
import { blurActiveElement } from "../utils/dom";
import { preloadImage, shouldConservativePreload } from "../utils/imagePreload";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import {
  BATCH_EXPORT_CHUNK_SIZE,
  BATCH_FETCH_CONCURRENCY,
  MAX_CACHED_PRINT_FILES,
  buildBatchExportSignature,
  chunkArray,
  getPrintFileCacheKey,
  getProcessTelemetry,
  tryShareFilesSyncStart,
} from "../utils/printExport";

interface RollWorkspacePageProps {
  roll: RollDetail;
  isDemoMode: boolean;
  indicators?: RollTaskIndicators | null;
  onMarkContactSeen?: (rollId: string, contactReadyCount: number) => void;
  onMarkPrintsSeen?: (rollId: string, printReadyCount: number) => void;
  onMarkJobKindSeen?: (rollId: string, kind: BackgroundJobKind) => void;
  deepLinkIntent?: ParsedDeepLink | null;
  onConsumeDeepLink?: () => void;
  onBack: () => void;
  onRenameRoll: (title: string) => Promise<void>;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onDeleteFrame: (frame: FrameRecord) => Promise<void>;
  onDeleteRoll: (confirmTitle?: string) => Promise<void>;
  onDevelopRoll: (opts: DevelopRollOptions) => Promise<void>;
  onReproofFrame: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onApplyEvBracket: (frame: FrameRecord, payload: EvBracketApplyInput) => Promise<void>;
  onApplyRollStock: (
    stock: StockId,
    scope: "all" | "unprinted",
    opts?: { exposure_rating?: ExposureRating; process_mode?: ProcessMode; auto_exposure?: boolean }
  ) => Promise<void>;
  onPrintRoll: () => Promise<void>;
  onDeleteRollRaw: () => Promise<void>;
  onOpenPeelRoll?: () => void;
  onUploadFiles: (
    files: File[],
    onProgress: (p: UploadProgress) => void
  ) => Promise<{ uploaded: number; skippedDuplicates: number }>;
  onVaultImported: (result: VaultImportResponse) => Promise<void>;
}

export function RollWorkspacePage({
  roll,
  isDemoMode,
  indicators = null,
  onMarkContactSeen,
  onMarkPrintsSeen,
  onMarkJobKindSeen,
  deepLinkIntent = null,
  onConsumeDeepLink,
  onBack,
  onRenameRoll,
  onToggleSelection,
  onDeleteFrame,
  onDeleteRoll,
  onDevelopRoll,
  onReproofFrame,
  onApplyEvBracket,
  onApplyRollStock,
  onPrintRoll,
  onDeleteRollRaw,
  onOpenPeelRoll,
  onUploadFiles,
  onVaultImported,
}: RollWorkspacePageProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("contact");
  const [tabTransition, setTabTransition] = useState<"initial" | "from-left" | "from-right">(
    "initial"
  );
  const [stripIndex, setStripIndex] = useState<number | null>(null);
  const [stripFocusFrameId, setStripFocusFrameId] = useState<string | null>(null);
  const [stripFocusSlotNumber, setStripFocusSlotNumber] = useState<number | null>(null);
  const [stripOriginRect, setStripOriginRect] = useState<DOMRect | null>(null);
  const [showOverflow, setShowOverflow] = useState(false);
  const [stockDrawerMode, setStockDrawerMode] = useState<"dev" | "reroll" | null>(null);
  const [stockDrawerPrefill, setStockDrawerPrefill] = useState<{
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
  } | null>(null);
  const [showPrinterNote, setShowPrinterNote] = useState(false);
  const [showTestStrip, setShowTestStrip] = useState(false);
  const [showContactSheet, setShowContactSheet] = useState(false);
  const [showServerVault, setShowServerVault] = useState(false);
  const [aiRecommendation, setAiRecommendation] = useState<AiRollRecommendation | null>(
    roll.ai_recommendation ?? null
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [activeAiJobId, setActiveAiJobId] = useState<string | null>(null);
  const [testStripDeepLinkFrameId, setTestStripDeepLinkFrameId] = useState<string | null>(null);
  const [activeImportJob, setActiveImportJob] =
    useState<BackgroundJobRecord<VaultImportResponse> | null>(null);
  const [activeImportJobId, setActiveImportJobId] = useState<string | null>(null);
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [renameValue, setRenameValue] = useState(roll.title);
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [showDeleteRollModal, setShowDeleteRollModal] = useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState("");
  const [deleteRollError, setDeleteRollError] = useState<string | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [printBorders, setPrintBorders] = useState<Record<string, BorderMode>>({});
  const [defaultPrintBorder, setDefaultPrintBorder] = useState<BorderMode>("paper");
  const [printLightboxIndex, setPrintLightboxIndex] = useState<number | null>(null);

  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "warn" | "info"; text: string } | null>(null);
  const [singleSaveReadyKey, setSingleSaveReadyKey] = useState<string | null>(null);
  const [lightboxNotice, setLightboxNotice] = useState<{
    kind: "warn" | "info";
    text: string;
  } | null>(null);
  const [batchReady, setBatchReady] = useState<{
    signature: string;
    chunks: File[][];
    nextIndex: number;
    totalFiles: number;
  } | null>(null);
  const [emergingIds, setEmergingIds] = useState<Record<string, boolean>>({});
  const prevStatusRef = useRef<Record<string, string>>({});
  const lastStripPosRef = useRef<{
    stripIdx: number;
    frameId: string | null;
    slotNumber: number | null;
  }>({
    stripIdx: 0,
    frameId: null,
    slotNumber: null,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceRef = useRef<HTMLElement | null>(null);
  const sliderRef = useRef<HTMLSpanElement | null>(null);
  const lightboxPlateRef = useRef<HTMLDivElement | null>(null);
  const printBoxPanelRef = useRef<HTMLDivElement | null>(null);
  const overflowWrapRef = useRef<HTMLDivElement | null>(null);
  const printFileCacheRef = useRef<Map<string, File>>(new Map());
  const printFileInflightRef = useRef<Map<string, Promise<File | null>>>(new Map());

  const anyOverlayOpen =
    stripIndex !== null ||
    printLightboxIndex !== null ||
    stockDrawerMode !== null ||
    showPrinterNote ||
    showTestStrip ||
    showContactSheet ||
    showServerVault ||
    showRenameModal ||
    showPurgeConfirm ||
    showDiscardConfirm ||
    showDeleteRollModal;

  const activeTabRef = useRef<WorkspaceTab>(activeTab);
  activeTabRef.current = activeTab;

  const switchWorkspaceTab = useCallback((nextTab: WorkspaceTab) => {
    setActiveTab((prev) => {
      if (prev === nextTab) return prev;
      setTabTransition(nextTab === "prints" ? "from-right" : "from-left");
      return nextTab;
    });
  }, []);

  useEffect(() => {
    if (!showOverflow) return;
    const onPointerDown = (e: PointerEvent) => {
      const wrap = overflowWrapRef.current;
      if (wrap && !wrap.contains(e.target as Node)) {
        setShowOverflow(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !overlayOpenRef.current) {
        setShowOverflow(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showOverflow]);

  useEffect(() => {
    if (activeTab !== "contact") return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    const prevBodyOverscroll = document.body.style.overscrollBehaviorY;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehaviorY = "none";
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      document.body.style.overscrollBehaviorY = prevBodyOverscroll;
    };
  }, [activeTab]);

  const overlayOpenRef = useRef(anyOverlayOpen);
  overlayOpenRef.current = anyOverlayOpen;
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  const getSleeveSlotRect = useCallback((slotNumber: number): DOMRect | null => {
    const el = lightboxPlateRef.current?.querySelector<HTMLElement>(
      `[data-sleeve-slot="${slotNumber}"]`
    );
    return el ? el.getBoundingClientRect() : null;
  }, []);

  usePinchHierarchy({
    targetRef: lightboxPlateRef,
    feedbackRef: lightboxPlateRef,
    enabled: activeTab === "contact" && !anyOverlayOpen,
    onPinchIn: () => onBackRef.current(),
    onPinchOut: () => {
      if (populatedStrips.length === 0) return;
      const targetStrip = Math.min(lastStripPosRef.current.stripIdx, populatedStrips.length - 1);
      const targetSlot =
        lastStripPosRef.current.slotNumber ??
        populatedStrips[targetStrip]?.[0]?.slotNumber ??
        null;
      setStripOriginRect(targetSlot !== null ? getSleeveSlotRect(targetSlot) : null);
      setStripFocusFrameId(lastStripPosRef.current.frameId);
      setStripFocusSlotNumber(targetSlot);
      setStripIndex(targetStrip);
    },
  });

  useWorkspaceSwipeGestures({
    workspaceRef,
    sliderRef,
    lightboxPlateRef,
    printBoxPanelRef,
    activeTabRef,
    overlayOpenRef,
    onBackRef,
    setActiveTab: switchWorkspaceTab,
  });

  useEffect(() => {
    setRenameValue(roll.title);
  }, [roll.id, roll.title]);

  useEffect(() => {
    lastStripPosRef.current = { stripIdx: 0, frameId: null, slotNumber: null };
  }, [roll.id]);

  // Speculative P2 preload of first 3 contact frames on Wi-Fi / fast connections while idle on PrintFile.
  useEffect(() => {
    if (activeTab !== "contact" || anyOverlayOpen || shouldConservativePreload()) return;
    let cancelled = false;
    const urls = roll.frames
      .filter((f) => f.status === "contact_ready" || f.status === "print_ready" || f.status === "print_dirty")
      .map((f) => f.contact_url)
      .filter((u): u is string => Boolean(u))
      .slice(0, 3);
    if (urls.length === 0) return;

    const timer = window.setTimeout(() => {
      void (async () => {
        for (const u of urls) {
          if (cancelled) return;
          await preloadImage(u, "low");
        }
      })();
    }, 1200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab, anyOverlayOpen, roll.frames, roll.id]);

  useEffect(() => {
    setAiRecommendation(roll.ai_recommendation ?? null);
    setAiError(null);
  }, [roll.ai_recommendation, roll.id]);

  // Clear pilot lamps as user views corresponding tabs/drawers.
  useEffect(() => {
    if (activeTab === "contact") {
      onMarkContactSeen?.(roll.id, roll.contact_ready_count);
    } else if (activeTab === "prints") {
      onMarkPrintsSeen?.(roll.id, roll.print_ready_count);
    }
  }, [
    activeTab,
    onMarkContactSeen,
    onMarkPrintsSeen,
    roll.contact_ready_count,
    roll.id,
    roll.print_ready_count,
  ]);

  useEffect(() => {
    if (showPrinterNote) {
      onMarkJobKindSeen?.(roll.id, "ai_recommend");
    }
  }, [onMarkJobKindSeen, roll.id, showPrinterNote]);

  useEffect(() => {
    if (showTestStrip) {
      onMarkJobKindSeen?.(roll.id, "test_strip");
    }
  }, [onMarkJobKindSeen, roll.id, showTestStrip]);

  // Apply push notification deep link (dismiss overlays, switch tab, open requested drawer).
  useEffect(() => {
    if (!deepLinkIntent || deepLinkIntent.rollId !== roll.id) return;
    setStripIndex(null);
    setPrintLightboxIndex(null);
    setStockDrawerMode(null);
    setShowContactSheet(false);
    setShowServerVault(false);
    setShowRenameModal(false);
    setShowPurgeConfirm(false);
    setShowDiscardConfirm(false);
    setShowDeleteRollModal(false);
    if (deepLinkIntent.tab) {
      switchWorkspaceTab(deepLinkIntent.tab);
    }
    setShowPrinterNote(deepLinkIntent.drawer === "note");
    if (deepLinkIntent.drawer === "test-strip") {
      setTestStripDeepLinkFrameId(deepLinkIntent.frameId ?? null);
      setShowTestStrip(true);
    } else {
      setShowTestStrip(false);
    }
    onConsumeDeepLink?.();
  }, [deepLinkIntent, onConsumeDeepLink, roll.id]);

  // Discover any active async jobs for this roll on mount or when returning from screen lock.
  useEffect(() => {
    let cancelled = false;
    const discover = async () => {
      try {
        const active = await filmLabApi.listActiveJobs(roll.id);
        if (cancelled) return;
        const aiJob = active.find((j) => j.kind === "ai_recommend");
        if (aiJob) {
          setActiveAiJobId(aiJob.id);
          setAiLoading(true);
          setAiError(null);
        }
        const importJob = active.find((j) => j.kind === "vault_import") as
          | BackgroundJobRecord<VaultImportResponse>
          | undefined;
        if (importJob) {
          setActiveImportJob(importJob);
          setActiveImportJobId(importJob.id);
        }
      } catch {
        // Ignore transient discovery errors
      }
    };
    void discover();
    const onVis = () => {
      if (document.visibilityState === "visible") void discover();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [roll.id]);

  // Recover in-flight or just-completed AI note when opening Printer's Note drawer.
  useEffect(() => {
    if (!showPrinterNote || activeAiJobId || aiRecommendation) return;
    let cancelled = false;
    void (async () => {
      try {
        const latest = await filmLabApi.getLatestAiRecommendJob(roll.id);
        if (cancelled || !latest) return;
        if (latest.status === "queued" || latest.status === "running") {
          setActiveAiJobId(latest.id);
          setAiLoading(true);
          setAiError(null);
        } else if (latest.status === "succeeded" && latest.result) {
          setAiRecommendation(latest.result);
        }
      } catch {
        // Ignore transient lookup errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeAiJobId, aiRecommendation, roll.id, showPrinterNote]);

  // Poll active async AI Printer's Note job (continues safely even if user locks screen / closes drawer).
  useEffect(() => {
    if (!activeAiJobId) return;
    let cancelled = false;
    let timerId: number | null = null;
    const controller = new AbortController();

    const pollOnce = async () => {
      try {
        const job = await filmLabApi.getBackgroundJob<AiRollRecommendation>(
          activeAiJobId,
          controller.signal
        );
        if (cancelled || controller.signal.aborted) return;
        if (job.status === "succeeded" && job.result) {
          setAiRecommendation(job.result);
          setAiLoading(false);
          setActiveAiJobId(null);
          return;
        }
        if (job.status === "failed") {
          setAiError(job.error_message || "AI recommendation failed.");
          setAiLoading(false);
          setActiveAiJobId(null);
          return;
        }
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
      if (!cancelled && !controller.signal.aborted) {
        timerId = window.setTimeout(() => void pollOnce(), 1500);
      }
    };

    const onVis = () => {
      if (document.visibilityState === "visible") {
        if (timerId !== null) window.clearTimeout(timerId);
        void pollOnce();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    timerId = window.setTimeout(() => void pollOnce(), 1000);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      controller.abort();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [activeAiJobId]);

  // Poll active async RAW Library batch import job and auto-refresh roll upon completion.
  useEffect(() => {
    if (!activeImportJobId) return;
    let cancelled = false;
    let timerId: number | null = null;
    const controller = new AbortController();

    const finishImport = async (job: BackgroundJobRecord<VaultImportResponse>) => {
      setActiveImportJob(null);
      setActiveImportJobId(null);
      if (job.status === "succeeded" && job.result) {
        const res = job.result;
        await onVaultImported(res);
        const parts = [`IMPORTED ${res.imported}`];
        if (res.skipped_duplicates > 0) parts.push(`${res.skipped_duplicates} DUP`);
        if (res.rejected > 0) parts.push(`${res.rejected} SKIP`);
        if (res.overflow_created) parts.push("AUTO-SPLIT");
        setNotice({
          kind: res.rejected > 0 && res.imported === 0 ? "warn" : "info",
          text: parts.join(" · "),
        });
      } else if (job.status === "failed") {
        setNotice({
          kind: "warn",
          text: job.error_message || "RAW import failed.",
        });
      }
    };

    const pollOnce = async () => {
      try {
        const job = await filmLabApi.getBackgroundJob<VaultImportResponse>(
          activeImportJobId,
          controller.signal
        );
        if (cancelled || controller.signal.aborted) return;
        if (job.status === "succeeded" || job.status === "failed") {
          await finishImport(job);
          return;
        }
        setActiveImportJob(job);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
      if (!cancelled && !controller.signal.aborted) {
        timerId = window.setTimeout(() => void pollOnce(), 1200);
      }
    };

    const onVis = () => {
      if (document.visibilityState === "visible") {
        if (timerId !== null) window.clearTimeout(timerId);
        void pollOnce();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    timerId = window.setTimeout(() => void pollOnce(), 900);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      controller.abort();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [activeImportJobId, onVaultImported]);

  useEffect(() => {
    const newlyEmerged: string[] = [];
    const nextStatuses: Record<string, string> = {};
    for (const f of roll.frames) {
      nextStatuses[f.id] = f.status;
      const prev = prevStatusRef.current[f.id];
      if (
        (prev === "latent_ready" || prev === "contact_queued") &&
        f.status === "contact_ready"
      ) {
        newlyEmerged.push(f.id);
      }
    }
    prevStatusRef.current = nextStatuses;

    if (newlyEmerged.length > 0) {
      setEmergingIds((prev) => {
        const next = { ...prev };
        for (const id of newlyEmerged) next[id] = true;
        return next;
      });
      const timer = window.setTimeout(() => {
        setEmergingIds((prev) => {
          const next = { ...prev };
          for (const id of newlyEmerged) delete next[id];
          return next;
        });
      }, 720);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [roll.frames]);

  const isUnexposed = !roll.stock_locked || (roll.total_frames === 0 && !roll.raw_purged);
  const defaultMeta = getStockMeta(roll.default_stock);

  const selectedPendingPrintCount = roll.frames.filter(
    (f) => f.selected_for_print && (f.status !== "print_ready" || f.print_dirty)
  ).length;
  const printFrames = useMemo(
    () => roll.frames.filter((f) => Boolean(f.print_url)),
    [roll.frames]
  );

  const hasQueuedFrames = roll.frames.some(
    (f) => f.status === "contact_queued" || f.status === "print_queued" || f.status === "uploading"
  );

  // Build physical 6x6 sleeve slots preserving frozen frame_index positions (1..36)
  const { sleeveRows, populatedStrips, stripIndexMap, maxFrameIndex } = useMemo(() => {
    const byIndex = new Map<number, FrameRecord>();
    let maxIdx = 0;
    for (const f of roll.frames) {
      byIndex.set(f.frame_index, f);
      if (f.frame_index > maxIdx) maxIdx = f.frame_index;
    }

    const rows: StripSlot[][] = [];
    const popStrips: StripSlot[][] = [];
    const idxMap: Record<number, number> = {};

    for (let row = 0; row < 6; row += 1) {
      const cells: StripSlot[] = [];
      let hasFrames = false;
      for (let col = 0; col < 6; col += 1) {
        const slotNumber = row * 6 + col + 1;
        const frame = byIndex.get(slotNumber) ?? null;
        if (frame) hasFrames = true;
        cells.push({
          slotNumber,
          frame,
          isCutout: !frame && slotNumber < maxIdx,
        });
      }
      rows.push(cells);
      if (hasFrames) {
        idxMap[row] = popStrips.length;
        popStrips.push(cells.filter((c) => c.frame !== null || c.isCutout));
      }
    }

    return {
      sleeveRows: rows,
      populatedStrips: popStrips,
      stripIndexMap: idxMap,
      maxFrameIndex: maxIdx,
    };
  }, [roll.frames]);

  const nextLoadSlot =
    !roll.raw_purged && !roll.is_full && roll.frames.length > 0 && maxFrameIndex < 36
      ? maxFrameIndex + 1
      : null;

  useEffect(() => {
    if (stripIndex !== null && populatedStrips.length === 0) {
      setStripIndex(null);
      setStripOriginRect(null);
    } else if (stripIndex !== null && stripIndex >= populatedStrips.length) {
      setStripIndex(populatedStrips.length - 1);
    }
  }, [populatedStrips.length, stripIndex]);

  const rollRecipeSummary = useMemo(() => {
    const ratingLabel =
      roll.exposure_rating === "over_2_3"
        ? "+⅔ EI"
        : roll.exposure_rating === "over_1"
          ? "+1 EI"
          : "BOX";
    const pushLabel =
      roll.process_mode === "push_1"
        ? "PUSH +1"
        : roll.process_mode === "push_2"
          ? "PUSH +2"
          : "STD";
    if (!defaultMeta.supportsOverexposureRating && !defaultMeta.supportsPushProcess) {
      return `${defaultMeta.shortName} · ${defaultMeta.processLabel} · BOX`;
    }
    return `${defaultMeta.shortName} · ${defaultMeta.processLabel} · ${ratingLabel} · ${pushLabel}`;
  }, [defaultMeta, roll.exposure_rating, roll.process_mode]);
  const processTelemetry = getProcessTelemetry(defaultMeta.processLabel);

  const batchSignature = useMemo(
    () => buildBatchExportSignature(printFrames, printBorders, defaultPrintBorder),
    [printFrames, printBorders, defaultPrintBorder]
  );

  useEffect(() => {
    setBatchReady((prev) => (prev && prev.signature !== batchSignature ? null : prev));
  }, [batchSignature]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (files.length === 0) return;

    setNotice(null);
    setBusyLabel(`UPLOAD 0/${files.length}`);
    try {
      await onUploadFiles(files, (p) => {
        setBusyLabel(p.statusLabel);
      });
    } catch (err) {
      setNotice({
        kind: "warn",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleRequestAiRecommendation = useCallback(
    async (forceRefresh: boolean) => {
      setAiLoading(true);
      setAiError(null);
      try {
        const job = await filmLabApi.startAiRecommendJob(roll.id, forceRefresh);
        if (job.status === "succeeded" && job.result) {
          setAiRecommendation(job.result);
          setAiLoading(false);
          setActiveAiJobId(null);
        } else if (job.status === "failed") {
          setAiError(job.error_message || "AI recommendation failed.");
          setAiLoading(false);
          setActiveAiJobId(null);
        } else {
          setActiveAiJobId(job.id);
        }
      } catch (err) {
        setAiError(err instanceof Error ? err.message : String(err));
        setAiLoading(false);
      }
    },
    [roll.id]
  );

  const handlePrinterNoteDevelop = async (payload: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
  }) => {
    const shortName = getStockMeta(payload.stock).shortName.toUpperCase();
    const recipeParts = [shortName];
    if (payload.exposure_rating === "over_2_3") recipeParts.push("+⅔ EI");
    else if (payload.exposure_rating === "over_1") recipeParts.push("+1 EI");
    if (payload.process_mode === "push_1") recipeParts.push("PUSH +1");
    else if (payload.process_mode === "push_2") recipeParts.push("PUSH +2");
    const recipeSuffix = recipeParts.join(" · ");
    setBusyLabel(isUnexposed ? `DEV · ${recipeSuffix}` : `RE-ROLL · ${recipeSuffix}`);
    setNotice(null);
    try {
      if (isUnexposed) {
        await onDevelopRoll({
          ...payload,
          auto_exposure: roll.auto_exposure ?? false,
        });
      } else {
        await onApplyRollStock(payload.stock, "all", {
          exposure_rating: payload.exposure_rating,
          process_mode: payload.process_mode,
          auto_exposure: roll.auto_exposure ?? false,
        });
      }
      setShowPrinterNote(false);
      setShowTestStrip(false);
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleStockDrawerSubmit = async (payload: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
    auto_exposure: boolean;
  }) => {
    const mode = stockDrawerMode;
    setBusyLabel(
      mode === "dev"
        ? `DEV · ${getStockMeta(payload.stock).shortName.toUpperCase()}`
        : `RE-ROLL · ${getStockMeta(payload.stock).shortName.toUpperCase()}`
    );
    setNotice(null);
    try {
      if (mode === "dev") {
        await onDevelopRoll(payload);
      } else {
        await onApplyRollStock(payload.stock, "all", {
          exposure_rating: payload.exposure_rating,
          process_mode: payload.process_mode,
          auto_exposure: payload.auto_exposure,
        });
      }
      setStockDrawerMode(null);
      setStockDrawerPrefill(null);
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleDevPlusN = async () => {
    if (roll.latent_count === 0 || roll.raw_purged) return;
    playMechanicalSound("switch");
    setBusyLabel(`DEV +${roll.latent_count}`);
    setNotice(null);
    try {
      await onDevelopRoll({
        stock: roll.default_stock,
        exposure_rating: roll.exposure_rating,
        process_mode: roll.process_mode,
        auto_exposure: roll.auto_exposure ?? false,
      });
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handlePrintRoll = async () => {
    playMechanicalSound("switch");
    setNotice(null);
    setBusyLabel(`PRINT · ${selectedPendingPrintCount}`);
    try {
      await onPrintRoll();
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const storeCachedPrintFile = useCallback((key: string, file: File) => {
    const cache = printFileCacheRef.current;
    if (cache.has(key)) cache.delete(key);
    cache.set(key, file);
    while (cache.size > MAX_CACHED_PRINT_FILES) {
      const oldest = cache.keys().next().value;
      if (!oldest) break;
      cache.delete(oldest);
    }
  }, []);

  const fetchPrintFile = useCallback(
    async (frame: FrameRecord, border: BorderMode, useLruCache = true): Promise<File | null> => {
      const key = getPrintFileCacheKey(frame, border);
      if (useLruCache) {
        const cached = printFileCacheRef.current.get(key);
        if (cached) return cached;
      }
      const existing = printFileInflightRef.current.get(key);
      if (existing) return existing;

      const targetUrl =
        !isDemoMode && frame.print_url
          ? `${frame.print_url}${frame.print_url.includes("?") ? "&" : "?"}border=${border}`
          : frame.print_url ?? frame.contact_url ?? "";
      if (!targetUrl) return null;

      const req = (async () => {
        const resp = await fetch(targetUrl, { credentials: "include" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        const stem = frame.original_filename.replace(/\.dng$/i, "");
        const suffix = border === "35mm" ? "_35mm" : border === "paper" ? "_paper" : "";
        const file = new File([blob], `${stem}_${frame.params.stock}${suffix}.jpg`, {
          type: "image/jpeg",
        });
        if (useLruCache) storeCachedPrintFile(key, file);
        return file;
      })();

      printFileInflightRef.current.set(key, req);
      try {
        return await req;
      } finally {
        printFileInflightRef.current.delete(key);
      }
    },
    [isDemoMode, storeCachedPrintFile]
  );

  const handlePrefetchPrint = useCallback(
    (frame: FrameRecord, border: BorderMode) => {
      const key = getPrintFileCacheKey(frame, border);
      if (printFileCacheRef.current.has(key)) return;
      void fetchPrintFile(frame, border, true).catch(() => undefined);
    },
    [fetchPrintFile]
  );

  const handleSaveSinglePrint = async (
    frame: FrameRecord,
    border: BorderMode = defaultPrintBorder
  ) => {
    const cacheKey = getPrintFileCacheKey(frame, border);
    const readyKey = `${frame.id}:${border}`;
    const cached = printFileCacheRef.current.get(cacheKey);
    if (cached) {
      const sharePromise = tryShareFilesSyncStart([cached], cached.name);
      const outcome = await sharePromise;
      setSingleSaveReadyKey(null);
      if (outcome.status === "shared" || outcome.status === "fallback_download") {
        setLightboxNotice({ kind: "info", text: `SAVED ${frame.frame_number}` });
      } else if (outcome.status === "failed") {
        setLightboxNotice({ kind: "warn", text: outcome.message });
      }
      return;
    }

    setBusyLabel("PREP");
    setLightboxNotice(null);
    try {
      const file = await fetchPrintFile(frame, border, true);
      if (!file) return;
      const outcome = await tryShareFilesSyncStart([file], file.name);
      if (outcome.status === "needs_gesture") {
        setSingleSaveReadyKey(readyKey);
        setLightboxNotice({ kind: "info", text: "READY · TAP SHARE TO SAVE" });
      } else if (outcome.status === "shared" || outcome.status === "fallback_download") {
        setSingleSaveReadyKey(null);
        setLightboxNotice({ kind: "info", text: `SAVED ${frame.frame_number}` });
      } else if (outcome.status === "failed") {
        setLightboxNotice({ kind: "warn", text: outcome.message });
      }
    } catch (err) {
      setLightboxNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleSaveAllPrints = async () => {
    if (printFrames.length === 0) return;

    if (batchReady && batchReady.signature === batchSignature) {
      const currentChunk = batchReady.chunks[batchReady.nextIndex];
      if (currentChunk && currentChunk.length > 0) {
        const chunkPromise = tryShareFilesSyncStart(currentChunk, roll.title);
        const outcome = await chunkPromise;
        if (outcome.status === "shared" || outcome.status === "fallback_download") {
          const nextIdx = batchReady.nextIndex + 1;
          if (nextIdx < batchReady.chunks.length) {
            setBatchReady({ ...batchReady, nextIndex: nextIdx });
            const nextCount = batchReady.chunks[nextIdx].length;
            setNotice({
              kind: "info",
              text: `SAVED PART ${nextIdx}/${batchReady.chunks.length} · TAP SAVE FOR NEXT ${nextCount}`,
            });
          } else {
            const total = batchReady.totalFiles;
            setBatchReady(null);
            setNotice({ kind: "info", text: `SAVED ${total} PRINTS` });
          }
        } else if (outcome.status === "failed") {
          if (currentChunk.length > BATCH_EXPORT_CHUNK_SIZE) {
            const flat = batchReady.chunks.slice(batchReady.nextIndex).flat();
            const splitChunks = chunkArray(flat, BATCH_EXPORT_CHUNK_SIZE);
            setBatchReady({
              ...batchReady,
              chunks: splitChunks,
              nextIndex: 0,
            });
            setNotice({
              kind: "info",
              text: `SPLIT INTO ${splitChunks.length} BATCHES · TAP SAVE ${splitChunks[0].length}`,
            });
          } else {
            setNotice({ kind: "warn", text: outcome.message });
          }
        }
        return;
      }
    }

    const total = printFrames.length;
    setBusyLabel(`PREP 0/${total}`);
    setNotice(null);
    try {
      const results: Array<File | null> = new Array(total).fill(null);
      let cursor = 0;
      let done = 0;
      const workerCount = Math.min(BATCH_FETCH_CONCURRENCY, total);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (cursor < total) {
            const idx = cursor;
            cursor += 1;
            const f = printFrames[idx];
            const border = printBorders[f.id] ?? defaultPrintBorder;
            results[idx] = await fetchPrintFile(f, border, false);
            done += 1;
            setBusyLabel(`PREP ${done}/${total}`);
          }
        })
      );

      const files = results.filter((f): f is File => f !== null);
      if (files.length === 0) return;

      const outcome = await tryShareFilesSyncStart(files, roll.title);
      if (outcome.status === "needs_gesture") {
        setBatchReady({
          signature: batchSignature,
          chunks: [files],
          nextIndex: 0,
          totalFiles: files.length,
        });
        setNotice({
          kind: "info",
          text: `${files.length} PRINTS READY · TAP SAVE ${files.length} TO PHOTOS`,
        });
      } else if (outcome.status === "shared" || outcome.status === "fallback_download") {
        setBatchReady(null);
        setNotice({ kind: "info", text: `SAVED ${files.length} PRINTS` });
      } else if (outcome.status === "failed") {
        if (files.length > BATCH_EXPORT_CHUNK_SIZE) {
          const splitChunks = chunkArray(files, BATCH_EXPORT_CHUNK_SIZE);
          setBatchReady({
            signature: batchSignature,
            chunks: splitChunks,
            nextIndex: 0,
            totalFiles: files.length,
          });
          setNotice({
            kind: "info",
            text: `SPLIT INTO ${splitChunks.length} BATCHES · TAP SAVE ${splitChunks[0].length}`,
          });
        } else {
          setNotice({ kind: "warn", text: outcome.message });
        }
      }
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleConfirmPurgeRaw = async () => {
    setShowPurgeConfirm(false);
    setBusyLabel("PURGE RAW");
    try {
      await onDeleteRollRaw();
      setNotice({ kind: "info", text: "RAW PURGED · READ-ONLY ARCHIVE" });
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleConfirmDiscardRoll = async () => {
    setShowDiscardConfirm(false);
    setBusyLabel("DISCARD");
    try {
      await onDeleteRoll();
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
      setBusyLabel(null);
    }
  };

  const handleOpenDeleteRollModal = () => {
    setShowOverflow(false);
    setDeleteConfirmInput("");
    setDeleteRollError(null);
    setShowDeleteRollModal(true);
  };

  const handleConfirmDeleteRoll = async (e: FormEvent) => {
    e.preventDefault();
    if (deleteConfirmInput !== roll.title || deleteSubmitting) return;
    setDeleteSubmitting(true);
    setDeleteRollError(null);
    try {
      await onDeleteRoll(deleteConfirmInput);
    } catch (err) {
      setDeleteRollError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleteSubmitting(false);
    }
  };

  const openStripAt = (
    populatedIdx: number,
    frameId: string | null,
    slotNumber: number | null = null,
    originEl: HTMLElement | null = null
  ) => {
    const resolvedSlot =
      slotNumber ?? populatedStrips[populatedIdx]?.[0]?.slotNumber ?? null;
    const originRect = originEl
      ? originEl.getBoundingClientRect()
      : resolvedSlot !== null
        ? getSleeveSlotRect(resolvedSlot)
        : null;
    lastStripPosRef.current = { stripIdx: populatedIdx, frameId, slotNumber: resolvedSlot };
    setStripOriginRect(originRect);
    setStripFocusFrameId(frameId);
    setStripFocusSlotNumber(resolvedSlot);
    setStripIndex(populatedIdx);
  };

  const handleFetchContactSheetFile = useCallback(
    (rId: string, rSlug: string, marks: boolean) =>
      filmLabApi.fetchContactSheetFile(rId, rSlug, marks),
    []
  );

  const handleOpenRenameModal = () => {
    setRenameValue(roll.title);
    setShowOverflow(false);
    setShowRenameModal(true);
  };

  const handleRenameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    setBusyLabel("RENAME");
    try {
      await onRenameRoll(trimmed);
      setShowRenameModal(false);
      playMechanicalSound("latch");
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const rollDateStr = formatRollDateFull(roll.captured_at, roll.created_at);

  return (
    <section
      ref={workspaceRef}
      className={`roll-workspace workspace-enter ${activeTab === "contact" ? "is-contact-locked" : ""}`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".dng,.DNG"
        style={{ display: "none" }}
        onChange={(e) => void handleFileChange(e)}
      />

      {/* Sticky 48px TopBar + 60px Docked Canister Bar */}
      <div className="ws-sticky-header">
        <header className="ws-topbar">
          <div className="ws-topbar-inner">
            <div className="ws-topbar-left">
              <button
                type="button"
                className="topbar-icon-btn"
                onClick={onBack}
                aria-label="Back to Dry Cabinet"
              >
                <IconBack size={20} />
              </button>
            </div>

            <div className="ws-mode-switch" role="tablist" aria-label="Workspace View">
              <span
                ref={sliderRef}
                className="ws-mode-slider"
                style={{
                  transform:
                    activeTab === "prints"
                      ? "translate3d(100%, 0, 0)"
                      : "translate3d(0%, 0, 0)",
                }}
                aria-hidden="true"
              />
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "contact"}
                aria-label="6×6 Contact Sheet"
                className={`ws-mode-btn ${activeTab === "contact" ? "is-active" : ""}`}
                onClick={() => switchWorkspaceTab("contact")}
                title="6×6 CONTACT SHEET"
              >
                <IconSleeve6x6 size={18} />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "prints"}
                aria-label="24M Print Box"
                className={`ws-mode-btn ${activeTab === "prints" ? "is-active" : ""}`}
                onClick={() => switchWorkspaceTab("prints")}
                title="24M PRINT BOX"
              >
                <IconPrintFrame24M size={18} />
                {indicators?.print &&
                  (indicators.print !== "ready" || activeTab !== "prints") && (
                    <span
                      className={`ws-tab-pilot-lamp pilot-lamp is-${indicators.print}`}
                      data-testid="print-tab-lamp"
                      aria-hidden="true"
                    />
                  )}
              </button>
            </div>

            <div className="ws-topbar-right">
              {activeTab === "contact" && roll.total_frames > 0 && (
                <button
                  type="button"
                  className="topbar-icon-btn"
                  aria-label="Export Contact Sheet"
                  title="CONTACT SHEET"
                  onClick={() => {
                    setShowOverflow(false);
                    blurActiveElement();
                    playMechanicalSound("detent");
                    setShowContactSheet(true);
                  }}
                >
                  <IconContactSheet size={17} />
                </button>
              )}

              <div ref={overflowWrapRef} className="overflow-menu-wrap">
                <button
                  type="button"
                  className="topbar-icon-btn"
                  aria-label="Roll Danger Actions"
                  aria-expanded={showOverflow}
                  onClick={() => setShowOverflow((v) => !v)}
                >
                  <IconMore size={18} />
                </button>

                {showOverflow && (
                  <div className="overflow-menu mono" role="menu">
                    {!roll.raw_purged && (
                      <button
                        type="button"
                        className="overflow-item"
                        onClick={() => {
                          setShowOverflow(false);
                          blurActiveElement();
                          playMechanicalSound("detent");
                          setShowServerVault(true);
                        }}
                      >
                        <IconPlus size={14} />
                        <span>LOAD DNG</span>
                      </button>
                    )}
                    {!roll.raw_purged && roll.total_frames > 0 && (
                      <button
                        type="button"
                        className="overflow-item danger"
                        onClick={() => {
                          setShowOverflow(false);
                          setShowPurgeConfirm(true);
                        }}
                      >
                        <IconTrash size={14} />
                        <span>PURGE RAW</span>
                      </button>
                    )}
                    {roll.total_frames === 0 ? (
                      <button
                        type="button"
                        className="overflow-item danger"
                        onClick={() => {
                          setShowOverflow(false);
                          setShowDiscardConfirm(true);
                        }}
                      >
                        <IconTrash size={14} />
                        <span>DISCARD</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="overflow-item danger"
                        onClick={handleOpenDeleteRollModal}
                      >
                        <IconTrash size={14} />
                        <span>DELETE ROLL</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Darkroom Desk Header: Dual-Zone Handwritten Index Card (Row 1: Rename · Row 2: Recipe) */}
        <div className="darkroom-desk-header">
          <div
            className={`handwritten-index-card ${isUnexposed ? "is-unexposed" : ""} ${
              onOpenPeelRoll && (roll.donor_shell?.peel_available || roll.donor_shell?.peeled)
                ? "has-shell-btn"
                : ""
            }`}
          >
            <span className="index-card-pin" aria-hidden="true" />
            {onOpenPeelRoll &&
              (roll.donor_shell?.peel_available || roll.donor_shell?.peeled) && (
                <button
                  type="button"
                  className={`index-card-shell-btn mono ${
                    roll.donor_shell.peel_available ? "is-peel-ready" : ""
                  }`}
                  onClick={() => {
                    blurActiveElement();
                    playMechanicalSound("detent");
                    onOpenPeelRoll();
                  }}
                  aria-label={
                    roll.donor_shell.peel_available
                      ? "Peel cinema sticker to reveal donor shell"
                      : "Inspect peeled donor shell"
                  }
                  title={roll.donor_shell.peel_available ? "PEEL" : "SHELL"}
                >
                  <IconPeelCorner size={11} />
                  <span>
                    {roll.donor_shell.peel_available
                      ? "PEEL"
                      : roll.donor_shell.shell_id
                        ? getDonorShellVisual(roll.donor_shell.shell_id).shortName.toUpperCase()
                        : "SHELL"}
                  </span>
                </button>
              )}
            <button
              type="button"
              className="index-card-title-btn"
              disabled={!!busyLabel}
              onClick={() => {
                blurActiveElement();
                playMechanicalSound("detent");
                handleOpenRenameModal();
              }}
              aria-label="Rename Roll"
              title="RENAME ROLL"
            >
              <span className="index-card-title-main">
                <span className="index-card-title" title={roll.title}>
                  {roll.title}
                </span>
                <IconPencil size={11} className="index-card-edit-cue" />
              </span>
              <span className="index-card-date">
                {rollDateStr} · {roll.total_frames}/{roll.max_frames}
              </span>
            </button>

            <button
              type="button"
              className="index-card-recipe-btn"
              disabled={roll.raw_purged || !!busyLabel || hasQueuedFrames}
              onClick={() => {
                blurActiveElement();
                playMechanicalSound("detent");
                setStockDrawerMode(isUnexposed ? "dev" : "reroll");
              }}
              aria-label={isUnexposed ? "Select Film Stock & Recipe" : "Change Film Stock Recipe"}
            >
              {busyLabel || hasQueuedFrames ? (
                <span className="index-card-telemetry mono">
                  <span className="docked-pulse-dot" aria-hidden="true" />
                  <span>{busyLabel ?? processTelemetry}</span>
                </span>
              ) : (
                <span className="index-card-formula">
                  {isUnexposed ? "UNEXPOSED · TAP TO LOAD" : rollRecipeSummary}
                  {!isUnexposed && roll.auto_exposure && (
                    <span
                      className="roll-ae-tag mono"
                      data-testid="roll-ae-badge"
                      title="AUTO METER Active"
                      style={{
                        marginLeft: 6,
                        padding: "1px 4px",
                        borderRadius: 3,
                        fontSize: "9.5px",
                        fontWeight: 700,
                        letterSpacing: "0.08em",
                        color: "var(--accent-safelight-bright)",
                        border: "1px solid rgba(217, 138, 43, 0.55)",
                        background: "rgba(217, 138, 43, 0.14)",
                        verticalAlign: "middle",
                      }}
                    >
                      AE
                    </span>
                  )}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {roll.raw_purged && (
        <div className="alert-banner warn mono" role="status" style={{ marginBottom: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12px" }}>
            <IconShieldAlert size={15} />
            <span>RAW PURGED · ARCHIVE READ-ONLY</span>
          </div>
        </div>
      )}

      {activeTab === "contact" ? (
        <PrintFileSleeveView
          roll={roll}
          rollDateStr={rollDateStr}
          stockCategory={defaultMeta.category}
          isUnexposed={isUnexposed}
          hasAiRecommendation={aiRecommendation !== null}
          printerNoteLamp={indicators?.aiNote ?? indicators?.testStrip ?? null}
          busyLabel={busyLabel}
          selectedPendingPrintCount={selectedPendingPrintCount}
          sleeveRows={sleeveRows}
          stripIndexMap={stripIndexMap}
          nextLoadSlot={nextLoadSlot}
          emergingIds={emergingIds}
          lightboxPlateRef={lightboxPlateRef}
          transitionClass={
            tabTransition === "initial"
              ? "is-entering-desk"
              : tabTransition === "from-left"
                ? "ws-tab-enter-left"
                : "ws-tab-enter-right"
          }
          onOpenFileInput={() => {
            blurActiveElement();
            playMechanicalSound("detent");
            setShowServerVault(true);
          }}
          onOpenStripAt={openStripAt}
          onOpenPrinterNote={() => setShowPrinterNote(true)}
          onOpenDevStockDrawer={() => {
            setStockDrawerPrefill(null);
            setStockDrawerMode("dev");
          }}
          onDevPlusN={() => void handleDevPlusN()}
          onPrintRoll={() => void handlePrintRoll()}
        />
      ) : (
        <DryingRoomPanel
          printFrames={printFrames}
          defaultPrintBorder={defaultPrintBorder}
          busyLabel={busyLabel}
          batchSaveReady={Boolean(batchReady && batchReady.signature === batchSignature)}
          batchSaveChunkLen={batchReady?.chunks[batchReady.nextIndex]?.length}
          printBoxPanelRef={printBoxPanelRef}
          transitionClass={
            tabTransition === "from-right" ? "ws-tab-enter-right" : undefined
          }
          onChangeDefaultBorder={(mode) => {
            setDefaultPrintBorder(mode);
            setPrintBorders({});
          }}
          onSaveAllPrints={() => void handleSaveAllPrints()}
          onOpenPrintLightbox={(printIdx) => {
            setSingleSaveReadyKey(null);
            setLightboxNotice(null);
            setPrintLightboxIndex(printIdx);
          }}
        />
      )}

      {/* 24MP Full-Resolution Pinch-Zoom Print Lightbox */}
      {printLightboxIndex !== null && printFrames[printLightboxIndex] && (
        <PrintLightboxModal
          frames={printFrames}
          activeIndex={printLightboxIndex}
          printBorders={printBorders}
          defaultBorder={defaultPrintBorder}
          isDemoMode={isDemoMode}
          busyLabel={busyLabel}
          saveReadyKey={singleSaveReadyKey}
          saveNotice={lightboxNotice}
          onPrefetchPrint={handlePrefetchPrint}
          onDismissSaveNotice={() => setLightboxNotice(null)}
          onSelectIndex={(idx) => {
            setSingleSaveReadyKey(null);
            setLightboxNotice(null);
            setPrintLightboxIndex(idx);
          }}
          onChangeBorder={(frameId, mode) => {
            setSingleSaveReadyKey(null);
            setLightboxNotice(null);
            setPrintBorders((prev) => ({ ...prev, [frameId]: mode }));
          }}
          onSavePrint={handleSaveSinglePrint}
          onClose={() => {
            setSingleSaveReadyKey(null);
            setLightboxNotice(null);
            setPrintLightboxIndex(null);
          }}
        />
      )}

      {/* AI Darkroom Printer's Note Drawer */}
      <PrinterNoteDrawer
        open={showPrinterNote}
        rollId={roll.id}
        mode={isUnexposed ? "dev" : "reroll"}
        rawPurged={roll.raw_purged}
        rollTitle={roll.title}
        frameCount={roll.total_frames}
        frames={roll.frames}
        currentStock={roll.default_stock}
        currentExposureRating={roll.exposure_rating}
        currentProcessMode={roll.process_mode}
        recommendation={aiRecommendation}
        loading={aiLoading}
        error={aiError}
        busy={!!busyLabel}
        testStripLamp={indicators?.testStrip ?? null}
        onRequestRecommendation={handleRequestAiRecommendation}
        onOpenTestStrip={() => {
          setShowPrinterNote(false);
          setShowTestStrip(true);
        }}
        onDevelop={handlePrinterNoteDevelop}
        onClose={() => setShowPrinterNote(false)}
      />

      {/* Single-Frame 3-Stock Darkroom Test Strip Comparator */}
      <TestStripModal
        open={showTestStrip}
        frames={roll.frames}
        recipes={aiRecommendation?.recommendations ?? []}
        mode={isUnexposed ? "dev" : "reroll"}
        currentStock={roll.default_stock}
        currentExposureRating={roll.exposure_rating}
        currentProcessMode={roll.process_mode}
        rawPurged={roll.raw_purged}
        busy={!!busyLabel}
        initialFrameId={testStripDeepLinkFrameId}
        onStartTestStripJob={(frameId, items) => filmLabApi.startTestStripJob(frameId, items)}
        onGetLatestTestStripJob={(frameId) => filmLabApi.getLatestTestStripJob(frameId)}
        onGetBackgroundJob={(jobId, signal) => filmLabApi.getBackgroundJob(jobId, signal)}
        onApplyRecipe={handlePrinterNoteDevelop}
        onClose={() => {
          setTestStripDeepLinkFrameId(null);
          setShowTestStrip(false);
        }}
      />

      {/* PrintFile 35-6B Archival Contact Sheet Export */}
      <ContactSheetExportModal
        open={showContactSheet}
        rollId={roll.id}
        rollSlug={roll.slug}
        rollTitle={roll.title}
        fetchSheetFile={handleFetchContactSheetFile}
        onSyncImmich={async (id, marks) => {
          await filmLabApi.syncContactSheetToImmich(id, marks);
        }}
        onClose={() => setShowContactSheet(false)}
      />

      {/* 3-Part Fixed Film Stock Drawer (DEV / RE-ROLL) */}
      <FilmStockDrawer
        open={stockDrawerMode !== null}
        mode={stockDrawerMode ?? "dev"}
        initialStock={stockDrawerPrefill?.stock ?? roll.default_stock}
        initialRating={stockDrawerPrefill?.exposure_rating ?? roll.exposure_rating}
        initialProcess={stockDrawerPrefill?.process_mode ?? roll.process_mode}
        initialAutoExposure={roll.auto_exposure ?? false}
        busy={!!busyLabel}
        onClose={() => {
          setStockDrawerMode(null);
          setStockDrawerPrefill(null);
        }}
        onSubmit={handleStockDrawerSubmit}
      />

      {/* Level 2: Unified Optical Loupe + Collapsible Darkroom Controls Drawer */}
      {stripIndex !== null && populatedStrips[stripIndex] && (
        <FilmStripModal
          frames={roll.frames}
          strips={populatedStrips}
          stripIndex={stripIndex}
          isUnexposed={isUnexposed}
          rawPurged={roll.raw_purged}
          initialFrameId={stripFocusFrameId}
          initialSlotNumber={stripFocusSlotNumber}
          onFocusChange={(sIdx, frameId, slotNumber) => {
            lastStripPosRef.current = { stripIdx: sIdx, frameId, slotNumber };
          }}
          onSelectStrip={(nextIdx) => {
            setStripFocusFrameId(null);
            setStripFocusSlotNumber(null);
            setStripIndex(nextIdx);
          }}
          onToggleSelection={onToggleSelection}
          onReproof={onReproofFrame}
          onStartEvBracketJob={(frameId, opts) => filmLabApi.startEvBracketJob(frameId, opts)}
          onGetLatestEvBracketJob={(frameId) => filmLabApi.getLatestEvBracketJob(frameId)}
          onGetBackgroundJob={(jobId, signal) => filmLabApi.getBackgroundJob(jobId, signal)}
          onApplyEvBracket={onApplyEvBracket}
          onDeleteFrame={async (frame) => {
            await onDeleteFrame(frame);
            if (roll.frames.length <= 1) {
              setStripIndex(null);
              setStripOriginRect(null);
            }
          }}
          originRect={stripOriginRect}
          getSlotRect={getSleeveSlotRect}
          onClose={() => {
            setStripIndex(null);
            setStripOriginRect(null);
          }}
        />
      )}

      <RollDangerModals
        roll={roll}
        busyLabel={busyLabel}
        showRenameModal={showRenameModal}
        renameValue={renameValue}
        onChangeRenameValue={setRenameValue}
        onSubmitRename={(e) => void handleRenameSubmit(e)}
        onCloseRenameModal={() => setShowRenameModal(false)}
        showPurgeConfirm={showPurgeConfirm}
        onConfirmPurgeRaw={() => void handleConfirmPurgeRaw()}
        onClosePurgeConfirm={() => setShowPurgeConfirm(false)}
        showDiscardConfirm={showDiscardConfirm}
        onConfirmDiscardRoll={() => void handleConfirmDiscardRoll()}
        onCloseDiscardConfirm={() => setShowDiscardConfirm(false)}
        showDeleteRollModal={showDeleteRollModal}
        deleteConfirmInput={deleteConfirmInput}
        deleteRollError={deleteRollError}
        deleteSubmitting={deleteSubmitting}
        onChangeDeleteConfirmInput={(val) => {
          setDeleteConfirmInput(val);
          if (deleteRollError) setDeleteRollError(null);
        }}
        onSubmitDeleteRoll={(e) => void handleConfirmDeleteRoll(e)}
        onCloseDeleteRollModal={() => setShowDeleteRollModal(false)}
      />

      <ServerVaultDrawer
        open={showServerVault}
        rollId={roll.id}
        rollTitle={roll.title}
        remainingSlots={Math.max(0, roll.max_frames - maxFrameIndex)}
        activeImportJob={activeImportJob}
        onTriggerDeviceUpload={() => fileInputRef.current?.click()}
        onStartImportJob={(job) => {
          setActiveImportJob(job);
          setActiveImportJobId(job.id);
          setNotice({
            kind: "info",
            text: `IMPORTING ${job.progress_done}/${job.progress_total}`,
          });
        }}
        onClose={() => setShowServerVault(false)}
      />

      <DarkroomToast
        message={
          activeImportJob &&
          (activeImportJob.status === "queued" || activeImportJob.status === "running")
            ? {
                kind: "info",
                text: `IMPORTING ${activeImportJob.progress_done}/${activeImportJob.progress_total}`,
              }
            : notice
        }
        bottomOffset="calc(78px + var(--safe-bottom))"
        onDismiss={() => setNotice(null)}
      />
    </section>
  );
}
