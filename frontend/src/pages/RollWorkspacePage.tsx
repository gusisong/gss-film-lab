import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePinchHierarchy } from "../hooks/usePinchHierarchy";
import {
  IconBack,
  IconContactSheet,
  IconDevTank,
  IconDismiss,
  IconExportTray,
  IconMore,
  IconPencil,
  IconPlus,
  IconPrintFrame24M,
  IconPrinterNote,
  IconShieldAlert,
  IconSleeve6x6,
  IconTrash,
  IconUpload,
} from "../components/icons/EtchedIcons";
import { DevelopRollOptions, filmLabApi } from "../api/client";
import {
  AiFrameAdjustmentNote,
  AiRollRecommendation,
  BorderMode,
  DarkroomParams,
  ExposureRating,
  FrameRecord,
  ProcessMode,
  RollDetail,
  StockId,
  UploadProgress,
  getStockMeta,
} from "../types/api";
import { ContactSheetExportModal } from "../components/ContactSheetExportModal";
import { ChinaRedSlash } from "../components/ChinaRedSlash";
import { SegmentedDetentControl } from "../components/DarkroomControls";
import { FilmStockDrawer } from "../components/FilmStockDrawer";
import { FilmStripModal, StripSlot } from "../components/FilmStripModal";
import { HoldToEnlargeButton } from "../components/HoldToEnlargeButton";
import { PrinterNoteDrawer } from "../components/PrinterNoteDrawer";
import { PrintLightboxModal } from "../components/PrintLightboxModal";
import { TestStripModal } from "../components/TestStripModal";
import { formatRollDateFull } from "../utils/dateFormat";
import { blurActiveElement } from "../utils/dom";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface RollWorkspacePageProps {
  roll: RollDetail;
  isDemoMode: boolean;
  onBack: () => void;
  onRenameRoll: (title: string) => Promise<void>;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onDeleteFrame: (frame: FrameRecord) => Promise<void>;
  onDeleteRoll: (confirmTitle?: string) => Promise<void>;
  onDevelopRoll: (opts: DevelopRollOptions) => Promise<void>;
  onReproofFrame: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onApplyRollStock: (
    stock: StockId,
    scope: "all" | "unprinted",
    opts?: { exposure_rating?: ExposureRating; process_mode?: ProcessMode }
  ) => Promise<void>;
  onPrintRoll: () => Promise<void>;
  onDeleteRollRaw: () => Promise<void>;
  onUploadFiles: (
    files: File[],
    onProgress: (p: UploadProgress) => void
  ) => Promise<{ uploaded: number; skippedDuplicates: number }>;
}

type WorkspaceTab = "contact" | "prints";
type ShareFilesOutcome =
  | { status: "shared" | "cancelled" | "needs_gesture" | "fallback_download" }
  | { status: "failed"; message: string };

const MAX_CACHED_PRINT_FILES = 3;
const BATCH_EXPORT_CHUNK_SIZE = 8;
const BATCH_FETCH_CONCURRENCY = 4;

function triggerBrowserDownload(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);
}

function getPrintFileCacheKey(frame: FrameRecord, border: BorderMode): string {
  return `${frame.id}:${border}:${frame.print_url ?? ""}`;
}

function buildBatchExportSignature(
  frames: FrameRecord[],
  printBorders: Record<string, BorderMode>,
  defaultBorder: BorderMode
): string {
  return frames
    .map((f) => `${f.id}:${printBorders[f.id] ?? defaultBorder}:${f.print_url ?? ""}`)
    .join("|");
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function tryShareFilesSyncStart(files: File[], title: string): Promise<ShareFilesOutcome> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  const canUseShare =
    typeof navigator.share === "function" && (!nav.canShare || nav.canShare({ files }));
  if (!canUseShare) {
    for (const file of files) triggerBrowserDownload(file);
    return Promise.resolve({ status: "fallback_download" });
  }
  try {
    return navigator
      .share({ files, title })
      .then((): ShareFilesOutcome => ({ status: "shared" }))
      .catch((err: unknown): ShareFilesOutcome => {
        if (err instanceof Error) {
          if (err.name === "AbortError") return { status: "cancelled" };
          if (err.name === "NotAllowedError") return { status: "needs_gesture" };
          return { status: "failed", message: err.message };
        }
        return { status: "failed", message: String(err) };
      });
  } catch (err) {
    if (err instanceof Error && err.name === "NotAllowedError") {
      return Promise.resolve({ status: "needs_gesture" });
    }
    return Promise.resolve({
      status: "failed",
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

function getProcessTelemetry(processLabel: string): string {
  if (processLabel === "E-6") return "E-6 · 38.0°C";
  if (processLabel === "B&W") return "B&W · 20.0°C";
  if (processLabel === "ECN-2") return "ECN-2 · 41.1°C";
  return "C-41 · 38.0°C";
}

export function RollWorkspacePage({
  roll,
  isDemoMode,
  onBack,
  onRenameRoll,
  onToggleSelection,
  onDeleteFrame,
  onDeleteRoll,
  onDevelopRoll,
  onReproofFrame,
  onApplyRollStock,
  onPrintRoll,
  onDeleteRollRaw,
  onUploadFiles,
}: RollWorkspacePageProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("contact");
  const [stripIndex, setStripIndex] = useState<number | null>(null);
  const [stripFocusFrameId, setStripFocusFrameId] = useState<string | null>(null);
  const [stripFocusSlotNumber, setStripFocusSlotNumber] = useState<number | null>(null);
  const [stripRxPrefill, setStripRxPrefill] = useState<{
    frameId: string;
    nonce: number;
    note: AiFrameAdjustmentNote;
  } | null>(null);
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
  const [aiRecommendation, setAiRecommendation] = useState<AiRollRecommendation | null>(
    roll.ai_recommendation ?? null
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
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
  const lastStripPosRef = useRef<{ stripIdx: number; frameId: string | null; slotNumber: number | null }>({
    stripIdx: 0,
    frameId: null,
    slotNumber: null,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceRef = useRef<HTMLElement | null>(null);
  const sliderRef = useRef<HTMLSpanElement | null>(null);
  const lightboxPlateRef = useRef<HTMLDivElement | null>(null);
  const printBoxPanelRef = useRef<HTMLDivElement | null>(null);
  const dryingLinesRef = useRef<HTMLDivElement | null>(null);
  const printFileCacheRef = useRef<Map<string, File>>(new Map());
  const printFileInflightRef = useRef<Map<string, Promise<File | null>>>(new Map());

  const anyOverlayOpen =
    stripIndex !== null ||
    printLightboxIndex !== null ||
    stockDrawerMode !== null ||
    showPrinterNote ||
    showTestStrip ||
    showContactSheet ||
    showRenameModal ||
    showPurgeConfirm ||
    showDiscardConfirm ||
    showDeleteRollModal;

  const activeTabRef = useRef<WorkspaceTab>(activeTab);
  activeTabRef.current = activeTab;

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

  // 10px deadzone horizontal swipe arbitration:
  // - On 24M (right): swipe right (even from <=28px left edge) drives topbar slider 1:1 back to 6x6 (never exits roll).
  // - On 6x6 (left): startX <= 28px & swipe right -> Edge Swipe Back (FLIP to Dry Cabinet);
  //                 startX > 28px & swipe left -> drives topbar slider 1:1 to 24M.
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;

    let startX = 0;
    let startY = 0;
    let mode: "none" | "edge_back" | "tab_to_prints" | "tab_to_contact" | "ignore" = "none";
    let latestDx = 0;
    let rafId: number | null = null;
    let settleTimer: number | null = null;
    let samples: Array<{ x: number; t: number }> = [];

    const clearSettle = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    const applyVisual = () => {
      rafId = null;
      const wsEl = workspaceRef.current;
      const sliderEl = sliderRef.current;
      const plateEl = lightboxPlateRef.current;
      const printEl = printBoxPanelRef.current;

      if (mode === "edge_back" && wsEl) {
        wsEl.style.transform = `translate3d(${Math.max(0, latestDx).toFixed(2)}px, 0, 0)`;
      } else if (mode === "tab_to_prints") {
        const progress = Math.max(0, Math.min(1, -latestDx / 180));
        if (sliderEl) sliderEl.style.transform = `translate3d(${(progress * 100).toFixed(2)}%, 0, 0)`;
        if (plateEl) {
          plateEl.style.transform = `translate3d(${(-Math.min(72, -latestDx * 0.35)).toFixed(2)}px, 0, 0)`;
        }
      } else if (mode === "tab_to_contact") {
        const progress = Math.max(0, Math.min(1, 1 - latestDx / 180));
        if (sliderEl) sliderEl.style.transform = `translate3d(${(progress * 100).toFixed(2)}%, 0, 0)`;
        if (printEl) {
          printEl.style.transform = `translate3d(${Math.min(72, latestDx * 0.35).toFixed(2)}px, 0, 0)`;
        }
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (overlayOpenRef.current || e.touches.length !== 1) {
        mode = "ignore";
        return;
      }
      clearSettle();
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      latestDx = 0;
      mode = "none";
      samples = [{ x: t.clientX, t: performance.now() }];
    };

    const onTouchMove = (e: TouchEvent) => {
      if (mode === "ignore" || overlayOpenRef.current) return;
      if (e.touches.length !== 1) {
        if (mode !== "none") finishSwipe();
        mode = "ignore";
        return;
      }

      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (mode === "none") {
        if (Math.hypot(dx, dy) < 10) return;
        if (Math.abs(dx) <= 1.4 * Math.abs(dy)) {
          mode = "ignore";
          return;
        }
        const tab = activeTabRef.current;
        if (tab === "prints" && dx > 0) {
          mode = "tab_to_contact";
        } else if (tab === "contact" && startX <= 28 && dx > 0) {
          mode = "edge_back";
        } else if (tab === "contact" && startX > 28 && dx < 0) {
          mode = "tab_to_prints";
        } else {
          mode = "ignore";
          return;
        }

        if (sliderRef.current) sliderRef.current.style.transition = "none";
        if (mode === "edge_back" && workspaceRef.current) {
          workspaceRef.current.style.transition = "none";
          workspaceRef.current.style.willChange = "transform";
        }
        if (mode === "tab_to_prints" && lightboxPlateRef.current) {
          lightboxPlateRef.current.style.transition = "none";
        }
        if (mode === "tab_to_contact" && printBoxPanelRef.current) {
          printBoxPanelRef.current.style.transition = "none";
        }
      }

      if (e.cancelable) e.preventDefault();
      latestDx = dx;
      samples.push({ x: t.clientX, t: performance.now() });
      if (samples.length > 5) samples.shift();

      if (rafId === null) {
        rafId = requestAnimationFrame(applyVisual);
      }
    };

    const finishSwipe = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      const curMode = mode;
      mode = "none";
      if (curMode === "none" || curMode === "ignore") return;

      let vx = 0;
      if (samples.length >= 2) {
        const recent = samples.slice(-3);
        const dt = recent[recent.length - 1].t - recent[0].t;
        const sinceLast = performance.now() - recent[recent.length - 1].t;
        if (dt > 0 && sinceLast < 90) {
          vx = (recent[recent.length - 1].x - recent[0].x) / dt;
        }
      }

      const sliderEl = sliderRef.current;
      const wsEl = workspaceRef.current;
      const plateEl = lightboxPlateRef.current;
      const printEl = printBoxPanelRef.current;

      if (sliderEl) sliderEl.style.transition = "";

      if (curMode === "edge_back") {
        const shouldExit = latestDx > 84 || vx > 0.5;
        if (shouldExit) {
          if (wsEl) {
            wsEl.style.transform = "";
            wsEl.style.transition = "";
            wsEl.style.willChange = "";
          }
          playMechanicalSound("detent");
          onBackRef.current();
          return;
        }
        if (wsEl) {
          wsEl.style.transition = "transform 280ms cubic-bezier(0.22, 1.04, 0.36, 1)";
          wsEl.style.transform = "translate3d(0, 0, 0)";
          clearSettle();
          settleTimer = window.setTimeout(() => {
            if (workspaceRef.current) {
              workspaceRef.current.style.transform = "";
              workspaceRef.current.style.transition = "";
              workspaceRef.current.style.willChange = "";
            }
          }, 300);
        }
        return;
      }

      if (curMode === "tab_to_prints") {
        const shouldSwitch = -latestDx > 56 || -vx > 0.45;
        if (plateEl) {
          plateEl.style.transition = "transform 220ms cubic-bezier(0.2, 0, 0, 1)";
          plateEl.style.transform = "translate3d(0, 0, 0)";
        }
        if (shouldSwitch) {
          playMechanicalSound("detent");
          if (sliderEl) sliderEl.style.transform = "translate3d(100%, 0, 0)";
          setActiveTab("prints");
        } else if (sliderEl) {
          sliderEl.style.transform = "translate3d(0%, 0, 0)";
        }
        clearSettle();
        settleTimer = window.setTimeout(() => {
          if (lightboxPlateRef.current) {
            lightboxPlateRef.current.style.transform = "";
            lightboxPlateRef.current.style.transition = "";
          }
        }, 240);
        return;
      }

      if (curMode === "tab_to_contact") {
        const shouldSwitch = latestDx > 56 || vx > 0.45;
        if (printEl) {
          printEl.style.transition = "transform 220ms cubic-bezier(0.2, 0, 0, 1)";
          printEl.style.transform = "translate3d(0, 0, 0)";
        }
        if (shouldSwitch) {
          playMechanicalSound("detent");
          if (sliderEl) sliderEl.style.transform = "translate3d(0%, 0, 0)";
          setActiveTab("contact");
        } else if (sliderEl) {
          sliderEl.style.transform = "translate3d(100%, 0, 0)";
        }
        clearSettle();
        settleTimer = window.setTimeout(() => {
          if (printBoxPanelRef.current) {
            printBoxPanelRef.current.style.transform = "";
            printBoxPanelRef.current.style.transition = "";
          }
        }, 240);
      }
    };

    ws.addEventListener("touchstart", onTouchStart, { passive: true });
    ws.addEventListener("touchmove", onTouchMove, { passive: false });
    ws.addEventListener("touchend", finishSwipe, { passive: true });
    ws.addEventListener("touchcancel", finishSwipe, { passive: true });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      clearSettle();
      ws.removeEventListener("touchstart", onTouchStart);
      ws.removeEventListener("touchmove", onTouchMove);
      ws.removeEventListener("touchend", finishSwipe);
      ws.removeEventListener("touchcancel", finishSwipe);
    };
  }, []);

  useEffect(() => {
    setRenameValue(roll.title);
  }, [roll.id, roll.title]);

  useEffect(() => {
    lastStripPosRef.current = { stripIdx: 0, frameId: null, slotNumber: null };
  }, [roll.id]);

  useEffect(() => {
    setAiRecommendation(roll.ai_recommendation ?? null);
    setAiError(null);
  }, [roll.ai_recommendation, roll.id]);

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

  const rxNotesByFrameNumber = useMemo(() => {
    const map: Record<string, AiFrameAdjustmentNote> = {};
    for (const note of aiRecommendation?.master_journal?.frame_notes ?? []) {
      const key = note.frame_number.trim().toUpperCase();
      if (key) map[key] = note;
    }
    return map;
  }, [aiRecommendation]);

  const hasQueuedFrames = roll.frames.some(
    (f) => f.status === "contact_queued" || f.status === "print_queued" || f.status === "uploading"
  );

  // Build physical 6x6 sleeve slots preserving frozen frame_index positions (1..36)
  const { sleeveRows, populatedStrips, stripIndexMap } = useMemo(() => {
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

    return { sleeveRows: rows, populatedStrips: popStrips, stripIndexMap: idxMap };
  }, [roll.frames]);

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

  useEffect(() => {
    const el = dryingLinesRef.current;
    if (activeTab !== "prints" || printFrames.length === 0 || !el) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    let angle = 0;
    let vel = 0;
    let sag = 0;
    let sagVel = 0;
    let lastScrollY = window.scrollY;
    let lastEventT = performance.now();
    let lastFrameT = 0;
    let rafId: number | null = null;

    const writeVars = (a: number, s: number) => {
      el.style.setProperty("--sway-deg", `${a.toFixed(3)}deg`);
      el.style.setProperty("--cord-sag-y", `${s.toFixed(2)}px`);
      el.style.setProperty("--cord-sag-abs", Math.abs(s).toFixed(2));
    };

    const tick = (now: number) => {
      if (lastFrameT === 0) lastFrameT = now;
      const dtSec = Math.min(0.032, Math.max(0.004, (now - lastFrameT) / 1000));
      lastFrameT = now;

      const acc = -95 * angle - 7.5 * vel;
      vel += acc * dtSec;
      angle = Math.max(-3.5, Math.min(3.5, angle + vel * dtSec));

      const sagAcc = -130 * sag - 10 * sagVel;
      sagVel += sagAcc * dtSec;
      sag = Math.max(-2.2, Math.min(2.2, sag + sagVel * dtSec));

      writeVars(angle, sag);

      if (
        Math.abs(angle) < 0.02 &&
        Math.abs(vel) < 0.02 &&
        Math.abs(sag) < 0.02 &&
        Math.abs(sagVel) < 0.02
      ) {
        angle = 0;
        vel = 0;
        sag = 0;
        sagVel = 0;
        writeVars(0, 0);
        rafId = null;
        lastFrameT = 0;
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    const onScroll = () => {
      const now = performance.now();
      const y = window.scrollY;
      const dy = y - lastScrollY;
      const dt = Math.max(8, Math.min(50, now - lastEventT));
      lastScrollY = y;
      lastEventT = now;
      if (Math.abs(dy) < 0.5) return;

      const rate = dy / dt;
      vel = Math.max(-28, Math.min(28, vel + Math.max(-14, Math.min(14, -rate * 3.8))));
      sagVel = Math.max(-18, Math.min(18, sagVel + Math.max(-10, Math.min(10, -rate * 2.1))));

      if (rafId === null) {
        lastFrameT = now;
        rafId = requestAnimationFrame(tick);
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
      writeVars(0, 0);
    };
  }, [activeTab, printFrames.length]);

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
        const res = await filmLabApi.recommendRollStocks(roll.id, forceRefresh);
        setAiRecommendation(res);
      } catch (err) {
        setAiError(err instanceof Error ? err.message : String(err));
      } finally {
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
        await onDevelopRoll(payload);
      } else {
        await onApplyRollStock(payload.stock, "all", {
          exposure_rating: payload.exposure_rating,
          process_mode: payload.process_mode,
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
  }) => {
    const mode = stockDrawerMode;
    setBusyLabel(mode === "dev" ? `DEV · ${getStockMeta(payload.stock).shortName.toUpperCase()}` : `RE-ROLL · ${getStockMeta(payload.stock).shortName.toUpperCase()}`);
    setNotice(null);
    try {
      if (mode === "dev") {
        await onDevelopRoll(payload);
      } else {
        await onApplyRollStock(payload.stock, "all", {
          exposure_rating: payload.exposure_rating,
          process_mode: payload.process_mode,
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
      setShowDeleteRollModal(false);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (rawMsg.includes("ACTIVE_JOBS_RUNNING")) {
        setDeleteRollError("ACTIVE JOBS RUNNING · WAIT FOR DEV/PRINT TO FINISH");
      } else if (rawMsg.includes("CONFIRM_TITLE_MISMATCH")) {
        setDeleteRollError("TITLE MISMATCH · TYPE EXACT ROLL NAME");
      } else {
        setDeleteRollError(rawMsg);
      }
    } finally {
      setDeleteSubmitting(false);
    }
  };

  const printLines = useMemo(() => {
    const lines: Array<Array<{ frame: FrameRecord; printIdx: number }>> = [];
    for (let i = 0; i < printFrames.length; i += 2) {
      const pair: Array<{ frame: FrameRecord; printIdx: number }> = [
        { frame: printFrames[i], printIdx: i },
      ];
      if (printFrames[i + 1]) {
        pair.push({ frame: printFrames[i + 1], printIdx: i + 1 });
      }
      lines.push(pair);
    }
    return lines;
  }, [printFrames]);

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

  const handleJumpToFrameRx = (frame: FrameRecord, note: AiFrameAdjustmentNote) => {
    const populatedIdx = populatedStrips.findIndex((rowSlots) =>
      rowSlots.some((s) => s.frame?.id === frame.id)
    );
    if (populatedIdx < 0) return;
    setShowPrinterNote(false);
    setActiveTab("contact");
    setStripRxPrefill({ frameId: frame.id, nonce: Date.now(), note });
    openStripAt(populatedIdx, frame.id, frame.frame_index, null);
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
            <button
              type="button"
              className="topbar-icon-btn"
              onClick={onBack}
              aria-label="Back to Dry Cabinet"
            >
              <IconBack size={20} />
            </button>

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
                onClick={() => setActiveTab("contact")}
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
                onClick={() => setActiveTab("prints")}
                title="24M PRINT BOX"
              >
                <IconPrintFrame24M size={18} />
              </button>
            </div>

            <div className="overflow-menu-wrap">
              <button
                type="button"
                className="topbar-icon-btn"
                aria-label="Roll Actions"
                aria-expanded={showOverflow}
                onClick={() => setShowOverflow((v) => !v)}
              >
                <IconMore size={18} />
              </button>

              {showOverflow && (
                <div className="overflow-menu mono" role="menu">
                  <button
                    type="button"
                    className="overflow-item"
                    onClick={handleOpenRenameModal}
                  >
                    <IconPencil size={14} />
                    <span>RENAME</span>
                  </button>
                  {roll.total_frames > 0 && (
                    <button
                      type="button"
                      className="overflow-item"
                      onClick={() => {
                        setShowOverflow(false);
                        playMechanicalSound("detent");
                        setShowContactSheet(true);
                      }}
                    >
                      <IconContactSheet size={14} />
                      <span>CONTACT SHEET</span>
                    </button>
                  )}
                  {!roll.raw_purged && !roll.is_full && (
                    <button
                      type="button"
                      className="overflow-item"
                      onClick={() => {
                        setShowOverflow(false);
                        fileInputRef.current?.click();
                      }}
                    >
                      <IconUpload size={14} />
                      <span>ADD DNG</span>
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
        </header>

        {/* Darkroom Desk Header: Centered Handwritten Index Card */}
        <div className="darkroom-desk-header">
          <button
            type="button"
            className={`handwritten-index-card ${isUnexposed ? "is-unexposed" : ""}`}
            disabled={roll.raw_purged || !!busyLabel || hasQueuedFrames}
            onClick={() => {
              blurActiveElement();
              playMechanicalSound("detent");
              setStockDrawerMode(isUnexposed ? "dev" : "reroll");
            }}
            aria-label={isUnexposed ? "Select Film Stock & Recipe" : "Change Film Stock Recipe"}
          >
            <span className="index-card-pin" aria-hidden="true" />
            <div className="index-card-top">
              <span className="index-card-title" title={roll.title}>
                {roll.title}
              </span>
              <span className="index-card-date">
                {rollDateStr} · {roll.total_frames}/{roll.max_frames}
              </span>
            </div>
            <div className="index-card-recipe-row">
              {busyLabel || hasQueuedFrames ? (
                <span className="index-card-telemetry mono">
                  <span className="docked-pulse-dot" aria-hidden="true" />
                  <span>{busyLabel ?? processTelemetry}</span>
                </span>
              ) : (
                <span className="index-card-formula">
                  {isUnexposed ? "UNEXPOSED · TAP TO LOAD" : rollRecipeSummary}
                </span>
              )}
            </div>
          </button>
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

      {notice && (
        <div
          className={`alert-banner mono ${notice.kind === "warn" ? "halted" : "warn"}`}
          style={{ marginBottom: 0, fontSize: "12px" }}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            className="topbar-icon-btn"
            onClick={() => setNotice(null)}
            aria-label="Dismiss"
          >
            <IconDismiss size={14} />
          </button>
        </div>
      )}

      {activeTab === "contact" ? (
        <>
          {/* Level 1: PrintFile 35-6B Acid-Free Sleeve (slides onto lit D50 lightbox) */}
          <div
            ref={lightboxPlateRef}
            className={`lightbox-plate is-entering-desk ${
              !isUnexposed && defaultMeta.category === "positive" ? "is-reversal" : "is-negative"
            } ${roll.frames.length === 0 ? "is-blank-sleeve" : ""}`}
          >
            {/* Left 7-Hole Binder Punch Margin */}
            <div className="printfile-punch-margin" aria-hidden="true">
              <div className="printfile-punch-group">
                <span className="printfile-punch-hole" />
                <span className="printfile-punch-hole" />
              </div>
              <div className="printfile-punch-group is-middle">
                <span className="printfile-punch-hole" />
                <span className="printfile-punch-hole" />
                <span className="printfile-punch-hole" />
              </div>
              <div className="printfile-punch-group">
                <span className="printfile-punch-hole" />
                <span className="printfile-punch-hole" />
              </div>
            </div>

            <div className="printfile-sheet-body">
              <div className="printfile-memo-header" aria-hidden="true">
                <div className="printfile-memo-top">
                  <div className="printfile-logo-stack">
                    <span className="printfile-logo-main">
                      Print File<sup className="printfile-reg">®</sup>
                    </span>
                    <span className="printfile-logo-sub">ARCHIVAL PRESERVERS</span>
                  </div>
                  <span className="printfile-emulsion-note mono">INSERT EMULSION SIDE DOWN</span>
                  <span className="printfile-style-no mono">STYLE NO. 35-6B</span>
                </div>
                <div className="printfile-memo-fields mono">
                  <span className="printfile-memo-field">
                    <em>DATE:</em> {rollDateStr}
                  </span>
                  <span className="printfile-memo-field is-assignment">
                    <em>ASSIGNMENT:</em> {roll.title}
                  </span>
                  <span className="printfile-memo-field">
                    <em>FILE NO:</em> {roll.total_frames}/{roll.max_frames}
                  </span>
                </div>
              </div>

              {roll.frames.length === 0 && !roll.raw_purged && (
                <button
                  type="button"
                  className="sleeve-load-center"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="LOAD DNG"
                >
                  <span className="sleeve-load-ring">
                    <IconPlus size={22} />
                  </span>
                  <span className="mono sleeve-load-text">LOAD</span>
                </button>
              )}

              <div className="sleeve-strips-list">
              {sleeveRows.map((rowCells, rIdx) => {
                const populatedIdx = stripIndexMap[rIdx];
                const hasAnyFrame = populatedIdx !== undefined;
                const firstNum = rowCells.find((c) => c.frame)?.frame?.frame_number ?? "";
                const lastNum =
                  [...rowCells].reverse().find((c) => c.frame)?.frame?.frame_number ?? "";
                const miniPatId = `mini-perf-pat-${rIdx}`;

                return (
                  <div
                    key={`strip-${rIdx}`}
                    role={hasAnyFrame ? "group" : undefined}
                    className={`lightbox-pocket-row ${hasAnyFrame ? "" : "is-empty-pocket"}`}
                    onClick={() => {
                      if (populatedIdx !== undefined) openStripAt(populatedIdx, null);
                    }}
                    aria-label={
                      hasAnyFrame ? `STRIP ${rIdx + 1} (${firstNum}–${lastNum})` : `EMPTY STRIP ${rIdx + 1}`
                    }
                  >
                    <div className="mini-film-strip">
                      <svg
                        className="mini-sprocket-svg"
                        viewBox="0 0 228 4.2"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <defs>
                          <pattern
                            id={miniPatId}
                            width="4.75"
                            height="4.2"
                            patternUnits="userSpaceOnUse"
                          >
                            <rect
                              x="1.385"
                              y="0.7"
                              width="1.98"
                              height="2.8"
                              rx="0.50"
                              className="mini-perf-hole"
                            />
                          </pattern>
                        </defs>
                        {rowCells.map((cell, slotIdx) =>
                          cell.frame !== null || cell.isCutout ? (
                            <rect
                              key={`mt-${rIdx}-${slotIdx}`}
                              x={slotIdx * 38}
                              y={0}
                              width={38}
                              height={4.2}
                              fill={`url(#${miniPatId})`}
                            />
                          ) : null
                        )}
                      </svg>

                      <div className="mini-six-cells">
                        {rowCells.map((cell, slotIdx) => {
                          const frame = cell.frame;
                          if (!frame) {
                            if (cell.isCutout && populatedIdx !== undefined) {
                              return (
                                <div
                                  key={`cut-${rIdx}-${slotIdx}`}
                                  role="button"
                                  tabIndex={0}
                                  data-sleeve-slot={cell.slotNumber}
                                  className="sleeve-cell is-cutout"
                                  aria-label={`CUT SLOT ${String(cell.slotNumber).padStart(2, "0")}A`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openStripAt(
                                      populatedIdx,
                                      null,
                                      cell.slotNumber,
                                      e.currentTarget
                                    );
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      openStripAt(
                                        populatedIdx,
                                        null,
                                        cell.slotNumber,
                                        e.currentTarget
                                      );
                                    }
                                  }}
                                />
                              );
                            }
                            return (
                              <div
                                key={`empty-${rIdx}-${slotIdx}`}
                                data-sleeve-slot={cell.slotNumber}
                                className={`sleeve-cell ${cell.isCutout ? "is-cutout" : "empty"}`}
                              />
                            );
                          }
                          const contactSrc = frame.contact_thumb_url ?? frame.contact_url ?? "";
                          const latentSrc = frame.latent_thumb_url ?? frame.latent_url ?? "";
                          const isQueued =
                            frame.status === "uploading" ||
                            frame.status === "contact_queued" ||
                            frame.status === "print_queued";
                          const isReDeveloping =
                            frame.status === "uploading" ||
                            frame.status === "latent_ready" ||
                            frame.status === "contact_queued";
                          const thumbSrc = isReDeveloping
                            ? latentSrc || contactSrc
                            : contactSrc || latentSrc;
                          const isCulled = !frame.selected_for_print;
                          const isPrintReady = frame.status === "print_ready" && !frame.print_dirty;
                          const isDirty = frame.print_dirty || frame.status === "print_dirty";
                          const isEmerging = !!emergingIds[frame.id];
                          const isPortrait = frame.height > frame.width;
                          const hasRxNote =
                            !isCulled &&
                            Boolean(rxNotesByFrameNumber[frame.frame_number.trim().toUpperCase()]);

                          return (
                            <div
                              key={frame.id}
                              role="button"
                              tabIndex={0}
                              data-sleeve-slot={cell.slotNumber}
                              className={`sleeve-cell ${isCulled ? "culled" : ""} ${
                                isPrintReady ? "is-print-ready" : ""
                              } ${isDirty ? "is-print-dirty" : ""} ${
                                !isPrintReady && !isDirty && !isCulled ? "is-contact-tier" : ""
                              } ${isQueued ? "is-developing" : ""}`}
                              data-testid={`sleeve-frame-${frame.frame_number}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (populatedIdx !== undefined) {
                                  openStripAt(
                                    populatedIdx,
                                    frame.id,
                                    cell.slotNumber,
                                    e.currentTarget
                                  );
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (populatedIdx !== undefined) {
                                    openStripAt(
                                      populatedIdx,
                                      frame.id,
                                      cell.slotNumber,
                                      e.currentTarget
                                    );
                                  }
                                }
                              }}
                            >
                              {latentSrc && contactSrc && !isReDeveloping && (
                                <img
                                  src={latentSrc}
                                  alt=""
                                  className={`sleeve-thumb-img sleeve-latent-underlay ${
                                    isPortrait ? "is-portrait-ccw" : ""
                                  }`}
                                  loading="lazy"
                                  draggable={false}
                                />
                              )}
                              {thumbSrc && (
                                <img
                                  src={thumbSrc}
                                  alt=""
                                  className={`sleeve-thumb-img ${isPortrait ? "is-portrait-ccw" : ""} ${
                                    isReDeveloping ? "is-latent-preview" : ""
                                  } ${isEmerging ? "is-emerging" : ""}`}
                                  loading="lazy"
                                  draggable={false}
                                />
                              )}
                              {isCulled && <ChinaRedSlash />}
                              {hasRxNote && <span className="sleeve-rx-pip" aria-hidden="true" />}
                              {(isPrintReady || isDirty) && (
                                <>
                                  <span className="crop-reticle tl" aria-hidden="true" />
                                  <span className="crop-reticle tr" aria-hidden="true" />
                                  <span className="crop-reticle bl" aria-hidden="true" />
                                  <span className="crop-reticle br" aria-hidden="true" />
                                  <span className="punch-24m mono" aria-hidden="true">
                                    24M
                                  </span>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <svg
                        className="mini-sprocket-svg"
                        viewBox="0 0 228 4.2"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        {rowCells.map((cell, slotIdx) =>
                          cell.frame !== null || cell.isCutout ? (
                            <rect
                              key={`mb-${rIdx}-${slotIdx}`}
                              x={slotIdx * 38}
                              y={0}
                              width={38}
                              height={4.2}
                              fill={`url(#${miniPatId})`}
                            />
                          ) : null
                        )}
                      </svg>
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          </div>

          {/* Explicit Bottom Action Dock (Never auto-renders) */}
          {((roll.total_frames > 0 && (!roll.raw_purged || aiRecommendation !== null)) ||
            (!roll.raw_purged &&
              (roll.latent_count > 0 || (!isUnexposed && selectedPendingPrintCount > 0)))) && (
            <div className="ws-bottom-dock">
              {roll.total_frames > 0 && (!roll.raw_purged || aiRecommendation !== null) && (
                <button
                  type="button"
                  className="btn btn-primary printer-note-trigger-btn mono"
                  disabled={!!busyLabel}
                  onClick={() => {
                    playMechanicalSound("detent");
                    blurActiveElement();
                    setShowPrinterNote(true);
                  }}
                >
                  <IconPrinterNote size={16} />
                  <span>PRINTER&apos;S NOTE</span>
                </button>
              )}

              {!roll.raw_purged && isUnexposed && roll.latent_count > 0 && (
                <button
                  type="button"
                  className="btn btn-primary dock-dev-btn mono"
                  disabled={!!busyLabel}
                  onClick={() => {
                    playMechanicalSound("switch");
                    blurActiveElement();
                    setStockDrawerPrefill(null);
                    setStockDrawerMode("dev");
                  }}
                >
                  <IconDevTank size={16} />
                  <span>DEV · {roll.latent_count}</span>
                </button>
              )}

              {!roll.raw_purged && !isUnexposed && roll.latent_count > 0 && (
                <button
                  type="button"
                  className="btn btn-primary mono"
                  disabled={!!busyLabel}
                  onClick={() => void handleDevPlusN()}
                >
                  <IconDevTank size={16} />
                  <span>+{roll.latent_count}</span>
                </button>
              )}

              {!roll.raw_purged && !isUnexposed && selectedPendingPrintCount > 0 && (
                <HoldToEnlargeButton
                  count={selectedPendingPrintCount}
                  disabled={!!busyLabel}
                  onTrigger={() => void handlePrintRoll()}
                />
              )}
            </div>
          )}
        </>
      ) : (
        /* 24MP Darkroom Drying Room: Hanging Optical Cotton Paper Prints with Clothespins */
        <div ref={printBoxPanelRef} className="drying-room-panel">
          {printFrames.length === 0 ? (
            <div className="print-box-empty mono">NO 24M PRINTS</div>
          ) : (
            <>
              <div className="drying-toolbar">
                <span className="mono drying-toolbar-count">
                  {printFrames.length} {printFrames.length === 1 ? "PRINT" : "PRINTS"} · 24MP
                </span>

                <div className="drying-toolbar-controls">
                  <div className="drying-format-switch">
                    <SegmentedDetentControl<BorderMode>
                      options={[
                        { id: "paper", label: "PAPER" },
                        { id: "none", label: "FULL" },
                        { id: "35mm", label: "35MM" },
                      ]}
                      value={defaultPrintBorder}
                      onChange={(mode) => {
                        setDefaultPrintBorder(mode);
                        setPrintBorders({});
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm drying-save-all-btn mono ${
                      batchReady && batchReady.signature === batchSignature ? "is-share-ready" : ""
                    }`}
                    disabled={!!busyLabel}
                    aria-label={`Save All ${printFrames.length} Prints`}
                    onClick={() => void handleSaveAllPrints()}
                  >
                    <IconExportTray size={15} />
                    <span>
                      {busyLabel && busyLabel.startsWith("PREP")
                        ? busyLabel.replace("PREP ", "")
                        : batchReady && batchReady.signature === batchSignature
                          ? `SAVE ${batchReady.chunks[batchReady.nextIndex]?.length ?? printFrames.length}`
                          : printFrames.length}
                    </span>
                  </button>
                </div>
              </div>

              <div ref={dryingLinesRef} className="drying-lines-wrap">
                {printLines.map((line, lineIdx) => (
                  <div key={`line-${lineIdx}`} className="drying-line-row">
                    <svg
                      className="drying-cord-svg"
                      viewBox="0 0 400 22"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M 0,4 Q 200,19 400,4"
                        fill="none"
                        stroke="rgba(194, 166, 121, 0.34)"
                        strokeWidth="1.2"
                      />
                      <path
                        d="M 0,4.6 Q 200,19.6 400,4.6"
                        fill="none"
                        stroke="rgba(0, 0, 0, 0.65)"
                        strokeWidth="1"
                      />
                    </svg>

                    <div className="drying-hangers-grid">
                      {line.map(({ frame, printIdx }, colIdx) => {
                        const previewSrc =
                          frame.contact_thumb_url ?? frame.contact_url ?? frame.print_url ?? "";
                        const isPortrait = frame.height > frame.width;
                        const dropVariants = [1, 4, 2, 3];
                        const tiltVariants = [-1.8, 1.5, 1.2, -1.9];
                        const swayFactors = [0.92, -1.08, 1.12, -0.88];
                        const sagFactors = [1.0, 0.86, 0.94, 1.08];
                        const variantIdx = (lineIdx * 2 + colIdx) % 4;
                        const dropPx = dropVariants[variantIdx];
                        const tiltDeg = tiltVariants[variantIdx];
                        const swayFactor = swayFactors[variantIdx];
                        const sagFactor = sagFactors[variantIdx];
                        return (
                          <button
                            key={frame.id}
                            type="button"
                            className={`drying-print-card ${
                              isPortrait ? "is-portrait" : "is-landscape"
                            }`}
                            style={
                              {
                                "--hang-drop": `${dropPx}px`,
                                "--hang-tilt": `${tiltDeg}deg`,
                                "--sway-factor": swayFactor,
                                "--sag-factor": sagFactor,
                              } as React.CSSProperties
                            }
                            onClick={() => {
                              playMechanicalSound("switch");
                              setSingleSaveReadyKey(null);
                              setLightboxNotice(null);
                              setPrintLightboxIndex(printIdx);
                            }}
                            aria-label={`Inspect 24MP Print ${frame.frame_number}`}
                          >
                            <span className="drying-clip" aria-hidden="true">
                              <span className="drying-clip-jaw" />
                              <span className="drying-clip-spring" />
                            </span>

                            <div className="drying-paper-sheet">
                              <div
                                className="drying-paper-photo-well"
                                style={{
                                  aspectRatio:
                                    frame.width > 0 && frame.height > 0
                                      ? `${frame.width} / ${frame.height}`
                                      : isPortrait
                                        ? "2 / 3"
                                        : "3 / 2",
                                }}
                              >
                                {previewSrc && (
                                  <img
                                    src={previewSrc}
                                    alt={frame.original_filename}
                                    className="drying-print-img"
                                    loading="lazy"
                                    draggable={false}
                                  />
                                )}
                              </div>
                            </div>

                            <div className="drying-print-caption">
                              <span className="drying-print-num">{frame.frame_number}</span>
                              {frame.print_dirty && (
                                <span className="drying-dirty-dot mono">RE-DEV</span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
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
        onRequestRecommendation={handleRequestAiRecommendation}
        onJumpToFrameRx={handleJumpToFrameRx}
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
        frameNotes={aiRecommendation?.master_journal?.frame_notes ?? []}
        mode={isUnexposed ? "dev" : "reroll"}
        currentStock={roll.default_stock}
        currentExposureRating={roll.exposure_rating}
        currentProcessMode={roll.process_mode}
        rawPurged={roll.raw_purged}
        busy={!!busyLabel}
        onRunTestStrip={(frameId, items) => filmLabApi.runFrameTestStrip(frameId, items)}
        onApplyRecipe={handlePrinterNoteDevelop}
        onClose={() => setShowTestStrip(false)}
      />

      {/* PrintFile 35-6B Archival Contact Sheet Export */}
      <ContactSheetExportModal
        open={showContactSheet}
        rollId={roll.id}
        rollSlug={roll.slug}
        rollTitle={roll.title}
        fetchSheetFile={handleFetchContactSheetFile}
        onClose={() => setShowContactSheet(false)}
      />

      {/* 3-Part Fixed Film Stock Drawer (DEV / RE-ROLL) */}
      <FilmStockDrawer
        open={stockDrawerMode !== null}
        mode={stockDrawerMode ?? "dev"}
        initialStock={stockDrawerPrefill?.stock ?? roll.default_stock}
        initialRating={stockDrawerPrefill?.exposure_rating ?? roll.exposure_rating}
        initialProcess={stockDrawerPrefill?.process_mode ?? roll.process_mode}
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
          initialRxPrefill={stripRxPrefill}
          rxNotesByFrameNumber={rxNotesByFrameNumber}
          onFocusChange={(sIdx, frameId, slotNumber) => {
            lastStripPosRef.current = { stripIdx: sIdx, frameId, slotNumber };
          }}
          onSelectStrip={(nextIdx) => {
            setStripFocusFrameId(null);
            setStripFocusSlotNumber(null);
            setStripRxPrefill(null);
            setStripIndex(nextIdx);
          }}
          onToggleSelection={onToggleSelection}
          onReproof={onReproofFrame}
          onDeleteFrame={async (frame) => {
            await onDeleteFrame(frame);
            if (roll.frames.length <= 1) {
              setStripIndex(null);
              setStripOriginRect(null);
              setStripRxPrefill(null);
            }
          }}
          originRect={stripOriginRect}
          getSlotRect={getSleeveSlotRect}
          onClose={() => {
            setStripIndex(null);
            setStripOriginRect(null);
            setStripRxPrefill(null);
          }}
        />
      )}

      {/* Rename Roll Modal */}
      {showRenameModal && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="RENAME ROLL"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRenameModal(false);
          }}
        >
          <form className="modal-card modal-card-compact" onSubmit={(e) => void handleRenameSubmit(e)}>
            <div className="modal-head-row">
              <span className="modal-code-title mono">RENAME ROLL</span>
            </div>
            <input
              type="text"
              className="text-input mono"
              maxLength={120}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder="ROLL LABEL"
              autoFocus
            />
            <div className="modal-actions-row">
              <button type="button" className="btn mono" onClick={() => setShowRenameModal(false)}>
                CANCEL
              </button>
              <button
                type="submit"
                className="btn btn-primary mono"
                disabled={!!busyLabel || !renameValue.trim()}
              >
                SAVE
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Purge Raw Confirmation Modal */}
      {showPurgeConfirm && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="PURGE RAW"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPurgeConfirm(false);
          }}
        >
          <div className="modal-card modal-card-compact">
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                PURGE RAW DNG
              </span>
            </div>
            <p className="mono" style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.6 }}>
              DELETE raw/*.DNG · KEEP 1200PX CONTACT, 24M PRINTS & RECIPE.JSON (READ-ONLY)
            </p>
            <div className="modal-actions-row">
              <button type="button" className="btn mono" onClick={() => setShowPurgeConfirm(false)}>
                CANCEL
              </button>
              <button
                type="button"
                className="btn btn-danger mono"
                onClick={() => void handleConfirmPurgeRaw()}
              >
                <IconTrash size={14} />
                <span>PURGE RAW</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discard Empty Roll Confirmation Modal */}
      {showDiscardConfirm && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="DISCARD ROLL"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowDiscardConfirm(false);
          }}
        >
          <div className="modal-card modal-card-compact">
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                DISCARD EMPTY ROLL
              </span>
            </div>
            <p className="mono" style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.6 }}>
              REMOVE EMPTY CANISTER {roll.title}
            </p>
              <div className="modal-actions-row">
                <button type="button" className="btn mono" onClick={() => setShowDiscardConfirm(false)}>
                  CANCEL
                </button>
                <button
                  type="button"
                  className="btn btn-danger mono"
                  onClick={() => void handleConfirmDiscardRoll()}
                >
                  <IconTrash size={14} />
                  <span>DISCARD</span>
                </button>
              </div>
            </div>
          </div>
        )}

      {/* Non-Empty Roll GitHub-Style Exact Verification Modal */}
      {showDeleteRollModal && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="DELETE ROLL"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteSubmitting) {
              setShowDeleteRollModal(false);
            }
          }}
        >
          <form
            className="modal-card modal-card-compact delete-roll-modal"
            onSubmit={(e) => void handleConfirmDeleteRoll(e)}
          >
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                DELETE ROLL
              </span>
            </div>

            <p className="delete-roll-summary mono">
              PERMANENTLY DELETE {roll.total_frames}{" "}
              {roll.total_frames === 1 ? "FRAME" : "FRAMES"} ·{" "}
              {roll.raw_purged ? "CONTACT / 24M" : "RAW / CONTACT / 24M"}
            </p>

            <label className="delete-roll-prompt mono" htmlFor="delete-roll-confirm-input">
              TYPE &ldquo;{roll.title}&rdquo; TO CONFIRM
            </label>

            <input
              id="delete-roll-confirm-input"
              type="text"
              className="text-input delete-roll-input mono"
              maxLength={120}
              value={deleteConfirmInput}
              onChange={(e) => {
                setDeleteConfirmInput(e.target.value);
                if (deleteRollError) setDeleteRollError(null);
              }}
              placeholder={roll.title}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
            />

            {deleteRollError && (
              <p className="delete-roll-error mono" role="alert">
                {deleteRollError}
              </p>
            )}

            <div className="modal-actions-row">
              <button
                type="button"
                className="btn mono"
                disabled={deleteSubmitting}
                onClick={() => setShowDeleteRollModal(false)}
              >
                CANCEL
              </button>
              <button
                type="submit"
                className={`btn btn-danger delete-roll-submit mono ${
                  deleteConfirmInput !== roll.title || deleteSubmitting ? "is-locked" : ""
                }`}
                disabled={deleteConfirmInput !== roll.title || deleteSubmitting}
              >
                <IconTrash size={14} />
                <span>{deleteSubmitting ? "DELETING..." : "DELETE ROLL"}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
