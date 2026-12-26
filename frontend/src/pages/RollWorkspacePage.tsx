import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DevelopRollOptions } from "../api/client";
import { StripSlot } from "../components/FilmStripModal";
import { PrintFileSleeveView } from "../components/workspace/PrintFileSleeveView";
import { RollWorkspaceDrawers } from "../components/workspace/RollWorkspaceDrawers";
import { RollWorkspaceHeader } from "../components/workspace/RollWorkspaceHeader";
import { usePinchHierarchy } from "../hooks/usePinchHierarchy";
import { useRollBackgroundTasks } from "../hooks/useRollBackgroundTasks";
import { useWorkspaceSwipeGestures } from "../hooks/useWorkspaceSwipeGestures";
import {
  BackgroundJobKind,
  DarkroomParams,
  DiffusionFilterId,
  EvBracketApplyInput,
  EvBracketResponse,
  ExposureRating,
  FrameRecord,
  ImmichEditionKind,
  ProcessMode,
  RollDetail,
  StockId,
  TestStripItemInput,
  TestStripResponse,
  VaultImportResponse,
  getStockMeta,
} from "../types/api";
import { formatRollDateFull } from "../utils/dateFormat";
import { blurActiveElement } from "../utils/dom";
import { preloadImage, shouldConservativePreload } from "../utils/imagePreload";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { ParsedDeepLink } from "../utils/pushNotifications";
import { RollTaskIndicators } from "../utils/taskIndicators";

function getProcessTelemetry(processLabel: string): string {
  const upper = processLabel.toUpperCase();
  if (upper.includes("E-6")) return "E-6 · 38.0°C";
  if (upper.includes("K-14")) return "K-14 · ARCHIVAL";
  if (upper.includes("BW") || upper.includes("B&W")) return "B&W · 20.0°C";
  return `${upper} · 38.0°C`;
}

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
  onLocalEvBracket?: (
    frame: FrameRecord,
    evStops: number[],
    diffusion: DiffusionFilterId,
    onProgress: (done: number, total: number) => void
  ) => Promise<EvBracketResponse | null>;
  onLocalTestStrip?: (
    frame: FrameRecord,
    items: TestStripItemInput[]
  ) => Promise<TestStripResponse | null>;
  onApplyRollStock: (
    stock: StockId,
    scope: "all",
    opts?: { exposure_rating?: ExposureRating; process_mode?: ProcessMode; auto_exposure?: boolean }
  ) => Promise<void>;
  onPrintRoll: () => Promise<void>;
  onPrintFrame: (frame: FrameRecord) => Promise<void>;
  onSetFrameImmichEdition: (
    frame: FrameRecord,
    edition: ImmichEditionKind,
    enabled: boolean
  ) => Promise<void>;
  onDeleteRollRaw: () => Promise<void>;
  onOpenPeelRoll?: () => void;
  onVaultImported: (result: VaultImportResponse) => Promise<void>;
  isPackedLocal?: boolean;
  isPacking?: boolean;
  isOnline?: boolean;
  pendingSyncCount?: number;
  onPackRoll?: () => void;
  onUnpackRoll?: () => void;
  onOpenSyncDock?: () => void;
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
  onLocalEvBracket,
  onLocalTestStrip,
  onApplyRollStock,
  onPrintRoll,
  onPrintFrame,
  onSetFrameImmichEdition,
  onDeleteRollRaw,
  onOpenPeelRoll,
  onVaultImported,
  isPackedLocal = false,
  isPacking = false,
  isOnline = true,
  pendingSyncCount = 0,
  onPackRoll,
  onUnpackRoll,
  onOpenSyncDock,
}: RollWorkspacePageProps) {
  const [stripIndex, setStripIndex] = useState<number | null>(null);
  const [stripFocusFrameId, setStripFocusFrameId] = useState<string | null>(null);
  const [stripFocusSlotNumber, setStripFocusSlotNumber] = useState<number | null>(null);
  const [stripInitialInspect24m, setStripInitialInspect24m] = useState(false);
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
  const [showServerVault, setShowServerVault] = useState(false);
  const [testStripDeepLinkFrameId, setTestStripDeepLinkFrameId] = useState<string | null>(null);
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [renameValue, setRenameValue] = useState(roll.title);
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [showDeleteRollModal, setShowDeleteRollModal] = useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState("");
  const [deleteRollError, setDeleteRollError] = useState<string | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "warn" | "info"; text: string } | null>(null);

  const lastStripPosRef = useRef<{
    stripIdx: number;
    frameId: string | null;
    slotNumber: number | null;
  }>({ stripIdx: 0, frameId: null, slotNumber: null });
  const workspaceRef = useRef<HTMLElement | null>(null);
  const lightboxPlateRef = useRef<HTMLDivElement | null>(null);

  const setNoticeStable = useCallback(
    (next: { kind: "warn" | "info"; text: string }) => setNotice(next),
    []
  );

  const {
    aiRecommendation,
    aiLoading,
    aiError,
    activeImportJob,
    emergingIds,
    handleRequestAiRecommendation,
    startImportJobTracking,
  } = useRollBackgroundTasks({
    roll,
    showPrinterNote,
    onVaultImported,
    onNotice: setNoticeStable,
  });

  const anyOverlayOpen =
    stripIndex !== null ||
    stockDrawerMode !== null ||
    showPrinterNote ||
    showTestStrip ||
    showServerVault ||
    showRenameModal ||
    showPurgeConfirm ||
    showDiscardConfirm ||
    showDeleteRollModal;

  const overlayOpenRef = useRef(anyOverlayOpen);
  overlayOpenRef.current = anyOverlayOpen;
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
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
  }, []);

  const getSleeveSlotRect = useCallback((slotNumber: number): DOMRect | null => {
    const el = lightboxPlateRef.current?.querySelector<HTMLElement>(
      `[data-sleeve-slot="${slotNumber}"]`
    );
    return el ? el.getBoundingClientRect() : null;
  }, []);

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

  usePinchHierarchy({
    targetRef: lightboxPlateRef,
    feedbackRef: lightboxPlateRef,
    enabled: !anyOverlayOpen,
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
      setStripInitialInspect24m(false);
      setStripIndex(targetStrip);
    },
  });

  useWorkspaceSwipeGestures({ workspaceRef, overlayOpenRef, onBackRef });

  useEffect(() => {
    setRenameValue(roll.title);
  }, [roll.id, roll.title]);

  useEffect(() => {
    lastStripPosRef.current = { stripIdx: 0, frameId: null, slotNumber: null };
  }, [roll.id]);

  useEffect(() => {
    if (anyOverlayOpen || shouldConservativePreload()) return;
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
  }, [anyOverlayOpen, roll.frames, roll.id]);

  useEffect(() => {
    onMarkContactSeen?.(roll.id, roll.contact_ready_count);
    onMarkPrintsSeen?.(roll.id, roll.print_ready_count);
  }, [onMarkContactSeen, onMarkPrintsSeen, roll.contact_ready_count, roll.id, roll.print_ready_count]);

  useEffect(() => {
    if (showPrinterNote) onMarkJobKindSeen?.(roll.id, "ai_recommend");
  }, [onMarkJobKindSeen, roll.id, showPrinterNote]);

  useEffect(() => {
    if (showTestStrip) onMarkJobKindSeen?.(roll.id, "test_strip");
  }, [onMarkJobKindSeen, roll.id, showTestStrip]);

  useEffect(() => {
    if (!deepLinkIntent || deepLinkIntent.rollId !== roll.id) return;
    setStockDrawerMode(null);
    setShowServerVault(false);
    setShowRenameModal(false);
    setShowPurgeConfirm(false);
    setShowDiscardConfirm(false);
    setShowDeleteRollModal(false);
    setShowPrinterNote(deepLinkIntent.drawer === "note");
    if (deepLinkIntent.drawer === "test-strip") {
      setStripIndex(null);
      setStripInitialInspect24m(false);
      setTestStripDeepLinkFrameId(deepLinkIntent.frameId ?? null);
      setShowTestStrip(true);
    } else if (deepLinkIntent.inspect24m || deepLinkIntent.tab === "prints") {
      setShowTestStrip(false);
      const targetFrame =
        (deepLinkIntent.frameId
          ? roll.frames.find((f) => f.id === deepLinkIntent.frameId)
          : null) ??
        roll.frames.find((f) => Boolean(f.print_url)) ??
        roll.frames[0] ??
        null;
      if (targetFrame) {
        const stripIdx = populatedStrips.findIndex((s) =>
          s.some((slot) => slot.frame?.id === targetFrame.id)
        );
        if (stripIdx >= 0) {
          setStripFocusFrameId(targetFrame.id);
          setStripFocusSlotNumber(targetFrame.frame_index);
          setStripInitialInspect24m(true);
          setStripIndex(stripIdx);
        }
      }
    } else {
      setStripIndex(null);
      setStripInitialInspect24m(false);
      setShowTestStrip(false);
    }
    onConsumeDeepLink?.();
  }, [deepLinkIntent, onConsumeDeepLink, populatedStrips, roll.frames, roll.id]);

  useEffect(() => {
    if (stripIndex !== null && populatedStrips.length === 0) {
      setStripIndex(null);
      setStripOriginRect(null);
    } else if (stripIndex !== null && stripIndex >= populatedStrips.length) {
      setStripIndex(populatedStrips.length - 1);
    }
  }, [populatedStrips.length, stripIndex]);

  const isUnexposed = !roll.stock_locked || (roll.total_frames === 0 && !roll.raw_purged);
  const defaultMeta = getStockMeta(roll.default_stock);
  const selectedPendingPrintCount = roll.frames.filter(
    (f) => f.selected_for_print && (f.status !== "print_ready" || f.print_dirty)
  ).length;
  const hasQueuedFrames = roll.frames.some(
    (f) => f.status === "contact_queued" || f.status === "print_queued" || f.status === "uploading"
  );
  const nextLoadSlot =
    !roll.raw_purged && !roll.is_full && roll.frames.length > 0 && maxFrameIndex < 36
      ? maxFrameIndex + 1
      : null;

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
  const rollDateStr = formatRollDateFull(roll.captured_at, roll.created_at);

  const handlePrinterNoteDevelop = async (payload: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
  }) => {
    const recipeParts = [getStockMeta(payload.stock).shortName.toUpperCase()];
    if (payload.exposure_rating === "over_2_3") recipeParts.push("+⅔ EI");
    else if (payload.exposure_rating === "over_1") recipeParts.push("+1 EI");
    if (payload.process_mode === "push_1") recipeParts.push("PUSH +1");
    else if (payload.process_mode === "push_2") recipeParts.push("PUSH +2");
    const recipeSuffix = recipeParts.join(" · ");
    setBusyLabel(isUnexposed ? `DEV · ${recipeSuffix}` : `RE-ROLL · ${recipeSuffix}`);
    setNotice(null);
    try {
      if (isUnexposed) {
        await onDevelopRoll({ ...payload, auto_exposure: roll.auto_exposure ?? false });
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

  const openStripAt = (
    populatedIdx: number,
    frameId: string | null,
    slotNumber: number | null = null,
    originEl: HTMLElement | null = null
  ) => {
    const resolvedSlot = slotNumber ?? populatedStrips[populatedIdx]?.[0]?.slotNumber ?? null;
    const originRect = originEl
      ? originEl.getBoundingClientRect()
      : resolvedSlot !== null
        ? getSleeveSlotRect(resolvedSlot)
        : null;
    lastStripPosRef.current = { stripIdx: populatedIdx, frameId, slotNumber: resolvedSlot };
    setStripOriginRect(originRect);
    setStripFocusFrameId(frameId);
    setStripFocusSlotNumber(resolvedSlot);
    setStripInitialInspect24m(false);
    setStripIndex(populatedIdx);
  };

  const closeStrip = () => {
    setStripIndex(null);
    setStripOriginRect(null);
    setStripInitialInspect24m(false);
  };

  return (
    <section ref={workspaceRef} className="roll-workspace workspace-enter is-contact-locked">
      <RollWorkspaceHeader
        roll={roll}
        rollDateStr={rollDateStr}
        isUnexposed={isUnexposed}
        busyLabel={busyLabel}
        hasQueuedFrames={hasQueuedFrames}
        rollRecipeSummary={rollRecipeSummary}
        processTelemetry={processTelemetry}
        showOverflow={showOverflow}
        overlayOpenRef={overlayOpenRef}
        onToggleOverflow={() => setShowOverflow((v) => !v)}
        onCloseOverflow={() => setShowOverflow(false)}
        onBack={onBack}
        onOpenVault={() => setShowServerVault(true)}
        onOpenPurgeConfirm={() => setShowPurgeConfirm(true)}
        onOpenDiscardConfirm={() => setShowDiscardConfirm(true)}
        onOpenDeleteRoll={() => {
          setShowOverflow(false);
          setDeleteConfirmInput("");
          setDeleteRollError(null);
          setShowDeleteRollModal(true);
        }}
        onOpenRename={() => {
          setRenameValue(roll.title);
          setShowOverflow(false);
          setShowRenameModal(true);
        }}
        onOpenStockDrawer={() => setStockDrawerMode(isUnexposed ? "dev" : "reroll")}
        onOpenPeelRoll={onOpenPeelRoll}
        isPackedLocal={isPackedLocal}
        isPacking={isPacking}
        isOnline={isOnline}
        pendingSyncCount={pendingSyncCount}
        onPackRoll={onPackRoll}
        onUnpackRoll={onUnpackRoll}
        onOpenSyncDock={onOpenSyncDock}
      />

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
        transitionClass="is-entering-desk"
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

      <RollWorkspaceDrawers
        roll={roll}
        isDemoMode={isDemoMode}
        isUnexposed={isUnexposed}
        indicators={indicators}
        busyLabel={busyLabel}
        maxFrameIndex={maxFrameIndex}
        populatedStrips={populatedStrips}
        stripIndex={stripIndex}
        stripFocusFrameId={stripFocusFrameId}
        stripFocusSlotNumber={stripFocusSlotNumber}
        stripInitialInspect24m={stripInitialInspect24m}
        stripOriginRect={stripOriginRect}
        lastStripPosRef={lastStripPosRef}
        getSleeveSlotRect={getSleeveSlotRect}
        onSelectStrip={(nextIdx) => {
          setStripFocusFrameId(null);
          setStripFocusSlotNumber(null);
          setStripInitialInspect24m(false);
          setStripIndex(nextIdx);
        }}
        onCloseStrip={closeStrip}
        showPrinterNote={showPrinterNote}
        onClosePrinterNote={() => setShowPrinterNote(false)}
        aiRecommendation={aiRecommendation}
        aiLoading={aiLoading}
        aiError={aiError}
        onRequestAiRecommendation={handleRequestAiRecommendation}
        onOpenTestStripFromNote={() => {
          setShowPrinterNote(false);
          setShowTestStrip(true);
        }}
        onPrinterNoteDevelop={handlePrinterNoteDevelop}
        showTestStrip={showTestStrip}
        testStripDeepLinkFrameId={testStripDeepLinkFrameId}
        onCloseTestStrip={() => {
          setTestStripDeepLinkFrameId(null);
          setShowTestStrip(false);
        }}
        stockDrawerMode={stockDrawerMode}
        stockDrawerPrefill={stockDrawerPrefill}
        onCloseStockDrawer={() => {
          setStockDrawerMode(null);
          setStockDrawerPrefill(null);
        }}
        onSubmitStockDrawer={handleStockDrawerSubmit}
        onToggleSelection={onToggleSelection}
        onReproofFrame={onReproofFrame}
        onPrintFrame={onPrintFrame}
        onSetFrameImmichEdition={onSetFrameImmichEdition}
        onApplyEvBracket={onApplyEvBracket}
        onLocalEvBracket={onLocalEvBracket}
        onLocalTestStrip={onLocalTestStrip}
        onDeleteFrame={onDeleteFrame}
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
        showServerVault={showServerVault}
        activeImportJob={activeImportJob}
        onStartImportJob={startImportJobTracking}
        onCloseServerVault={() => setShowServerVault(false)}
        notice={notice}
        onDismissNotice={() => setNotice(null)}
      />
    </section>
  );
}
