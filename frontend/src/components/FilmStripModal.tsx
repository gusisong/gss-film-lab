import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getFilmBaseColor, getRebateStyle, parseFrameNumberParts } from "../config/rebateStyles";
import {
  AiFrameAdjustmentNote,
  COLOR_TEMP_FILTER_OPTIONS,
  ColorTempFilterId,
  DIFFUSION_FILTER_OPTIONS,
  DarkroomParams,
  DiffusionFilterId,
  FrameRecord,
  getStockMeta,
  normalizeDarkroomParams,
} from "../types/api";
import { ChinaRedSlash } from "./ChinaRedSlash";
import { SegmentedDetentControl, VernierEvDial, paramsEqual } from "./DarkroomControls";
import { DevelopingOverlay } from "./DevelopingOverlay";
import { WestGermanLoupe4xOverlay } from "./WestGermanLoupe4xOverlay";
import {
  IconChevronUp,
  IconCrayonSlash,
  IconDarkroomSliders,
  IconLightSource,
  IconMore,
  IconReset,
  IconTrash,
} from "./icons/EtchedIcons";
import { formatExifSummary } from "../utils/dateFormat";
import { playMechanicalSound } from "../utils/mechanicalAudio";

export interface StripSlot {
  slotNumber: number;
  frame: FrameRecord | null;
  isCutout: boolean;
}

interface FilmStripModalProps {
  frames: FrameRecord[];
  strips: StripSlot[][];
  stripIndex: number;
  isUnexposed?: boolean;
  rawPurged?: boolean;
  initialFrameId?: string | null;
  initialSlotNumber?: number | null;
  initialRxPrefill?: {
    frameId: string;
    nonce: number;
    note: AiFrameAdjustmentNote;
  } | null;
  rxNotesByFrameNumber?: Record<string, AiFrameAdjustmentNote>;
  originRect?: DOMRect | null;
  getSlotRect?: (slotNumber: number) => DOMRect | null;
  onFocusChange?: (stripIdx: number, frameId: string | null, slotNumber: number) => void;
  onSelectStrip: (idx: number) => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onReproof: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onDeleteFrame: (frame: FrameRecord) => Promise<void>;
  onClose: () => void;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function computeSlotFlip(
  slotEl: HTMLElement,
  stripEl: HTMLElement,
  destRect: DOMRect,
  baseTx: number
): { origin: string; fromTransform: string; toTransform: string } | null {
  const targetRect = slotEl.getBoundingClientRect();
  const stripRect = stripEl.getBoundingClientRect();
  if (
    targetRect.width <= 0 ||
    targetRect.height <= 0 ||
    destRect.width <= 0 ||
    destRect.height <= 0
  ) {
    return null;
  }
  const ox = targetRect.left + targetRect.width / 2 - stripRect.left;
  const oy = targetRect.top + targetRect.height / 2 - stripRect.top;
  const dx = destRect.left + destRect.width / 2 - (targetRect.left + targetRect.width / 2);
  const dy = destRect.top + destRect.height / 2 - (targetRect.top + targetRect.height / 2);
  const sx = destRect.width / targetRect.width;
  const sy = destRect.height / targetRect.height;
  return {
    origin: `${ox.toFixed(2)}px ${oy.toFixed(2)}px`,
    fromTransform: `translate3d(${(baseTx + dx).toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
    toTransform: `translate3d(${baseTx.toFixed(2)}px, 0, 0) scale(1, 1)`,
  };
}

const ISO_SLOT_WIDTH_MM = 38;
const ISO_STRIP_HEIGHT_MM = 35;
const ISO_PERFS_PER_SLOT = 8;
const ISO_PERF_PITCH_MM = ISO_SLOT_WIDTH_MM / ISO_PERFS_PER_SLOT; // 4.75mm
const ISO_PERF_WIDTH_MM = 1.98;
const ISO_PERF_HEIGHT_MM = 2.8;
const ISO_PERF_TOP_Y_MM = 2.05;
const ISO_PERF_BOTTOM_Y_MM = 30.15;
const ISO_PERF_RADIUS_MM = 0.5;

function frameStatusBadge(frame: FrameRecord): { text: string; tone: string } {
  if (frame.status === "latent_ready") {
    return { text: "LATENT", tone: "var(--accent-safelight-bright)" };
  }
  if (frame.status === "contact_queued" || frame.status === "print_queued") {
    return { text: "DEV", tone: "var(--accent-safelight-bright)" };
  }
  if (frame.print_dirty || frame.status === "print_dirty") {
    return { text: "RE-DEV", tone: "var(--accent-safelight-bright)" };
  }
  if (frame.status === "print_ready") {
    return { text: "24M", tone: "var(--state-ready)" };
  }
  if (frame.status === "failed" || frame.status === "halted") {
    return { text: "FAIL", tone: "var(--accent-china-red)" };
  }
  return { text: "PROOF", tone: "var(--text-secondary)" };
}

function formatSlotNumber(slotNumber: number): string {
  return `${String(slotNumber).padStart(2, "0")}A`;
}

function SparseDxTicks() {
  return (
    <svg className="iso-dx-ticks" viewBox="0 0 28 6" aria-hidden="true">
      <rect x="0" y="1" width="1.2" height="4" />
      <rect x="3.5" y="1" width="2.2" height="4" />
      <rect x="8.2" y="1" width="1.2" height="4" />
      <rect x="12" y="1" width="1.2" height="4" />
      <rect x="16.5" y="1" width="2.4" height="4" />
      <rect x="22" y="1" width="1.2" height="4" />
    </svg>
  );
}

const FALLBACK_DRAFT_PARAMS: DarkroomParams = {
  stock: "kodak_portra_160",
  exposure_rating: "box",
  process_mode: "normal",
  exposure_ev: 0,
  lens_filter: { diffusion: "none", color_temp: "none" },
};

function applyRxNoteToParams(
  baseParams: DarkroomParams,
  note: AiFrameAdjustmentNote
): DarkroomParams {
  const clampedEv = Math.max(-2.0, Math.min(2.0, note.exposure_ev));
  const roundedEv = Number((Math.round(clampedEv * 10) / 10).toFixed(1));
  return normalizeDarkroomParams({
    ...baseParams,
    exposure_ev: roundedEv,
    lens_filter: {
      diffusion: note.diffusion,
      color_temp: note.color_temp,
    },
  });
}

export function FilmStripModal({
  frames,
  strips,
  stripIndex,
  isUnexposed = false,
  rawPurged = false,
  initialFrameId = null,
  initialSlotNumber = null,
  initialRxPrefill = null,
  rxNotesByFrameNumber,
  originRect = null,
  getSlotRect,
  onFocusChange,
  onSelectStrip,
  onToggleSelection,
  onReproof,
  onDeleteFrame,
  onClose,
}: FilmStripModalProps) {
  const totalStrips = strips.length;
  const activeStripSlots = strips[stripIndex] ?? [];
  const firstFrameInActive = activeStripSlots.find((s) => s.frame !== null)?.frame ?? null;
  const firstMeta = firstFrameInActive ? getStockMeta(firstFrameInActive.params.stock) : null;

  const [activeOffset, setActiveOffset] = useState(0);
  const activeOffsetRef = useRef(0);
  activeOffsetRef.current = activeOffset;

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showOverflow, setShowOverflow] = useState(false);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [isReproofing, setIsReproofing] = useState(false);
  const [isComparingAB, setIsComparingAB] = useState(false);
  const [draft, setDraft] = useState<DarkroomParams>(() =>
    normalizeDarkroomParams(firstFrameInActive?.params ?? FALLBACK_DRAFT_PARAMS)
  );
  const consumedRxNonceRef = useRef<number | null>(null);

  const verticalTrackRef = useRef<HTMLDivElement | null>(null);
  const magVerticalTrackRef = useRef<HTMLDivElement | null>(null);
  const loupeOverlayRef = useRef<HTMLDivElement | null>(null);
  const magClipRef = useRef<HTMLDivElement | null>(null);
  const minimapDotRef = useRef<HTMLSpanElement | null>(null);
  const stageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const stripRefs = useRef<Array<HTMLDivElement | null>>([]);
  const magStripRefs = useRef<Array<HTMLDivElement | null>>([]);
  const bayRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const hasPlayedEnterFlipRef = useRef(false);
  const isClosingRef = useRef(false);
  const closeFallbackTimerRef = useRef<number | null>(null);
  const horizRafRef = useRef<number | null>(null);
  const vertRafRef = useRef<number | null>(null);
  const vertDragYRef = useRef<number>(0);
  const desiredColRef = useRef<number>(0);
  const appliedInitialRef = useRef<string | null>(null);
  const prevContactUrlsRef = useRef<Record<string, string>>({});
  const abTimerRef = useRef<number | null>(null);
  const dockTouchStartYRef = useRef<number | null>(null);
  const drawerTouchStartYRef = useRef<number | null>(null);
  const stripPosRef = useRef<Record<number, number>>({});
  const stripTxRef = useRef<Record<number, number>>({});
  const stripMetricsRef = useRef<
    Record<
      number,
      {
        stageW: number;
        outerBayW: number;
        magBayW: number;
        slotCount: number;
      }
    >
  >({});
  const wheelAccumRef = useRef<{ dx: number; timer: number | null }>({ dx: 0, timer: null });

  const touchStateRef = useRef<{
    mode: "none" | "vertical" | "horizontal" | "pinch";
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    lastT: number;
    vx: number;
    startU: number;
    dragU: number;
    startPinchDist: number;
    pinchTriggered: boolean;
  } | null>(null);

  // Build 6x6 slot occupancy & culled maps for the top-right minimap
  const { occupiedSlots, culledSlots } = useMemo(() => {
    const occ = new Set<number>();
    const culled = new Set<number>();
    for (const f of frames) {
      occ.add(f.frame_index);
      if (!f.selected_for_print) culled.add(f.frame_index);
    }
    return { occupiedSlots: occ, culledSlots: culled };
  }, [frames]);

  const activePhysicalRow = useMemo(() => {
    const s = activeStripSlots[0];
    return s ? Math.floor((s.slotNumber - 1) / 6) : stripIndex;
  }, [activeStripSlots, stripIndex]);

  const updateMinimapDotDom = useCallback(
    (rowSlots: StripSlot[], physRow: number, progress: number) => {
      const dot = minimapDotRef.current;
      if (!dot) return;
      const firstCol = rowSlots[0] ? (rowSlots[0].slotNumber - 1) % 6 : 0;
      const lastCol = rowSlots[rowSlots.length - 1]
        ? (rowSlots[rowSlots.length - 1].slotNumber - 1) % 6
        : firstCol;
      const dotCol = firstCol + progress * Math.max(0, lastCol - firstCol);
      dot.style.left = `${((dotCol + 0.5) / 6) * 100}%`;
      dot.style.top = `${((physRow + 0.5) / 6) * 100}%`;
    },
    []
  );

  const getStripMetrics = useCallback(
    (sIdx: number, forceRefresh = false) => {
      if (!forceRefresh && stripMetricsRef.current[sIdx]) {
        return stripMetricsRef.current[sIdx];
      }
      const stageEl = stageRefs.current[sIdx];
      const outerStrip = stripRefs.current[sIdx];
      const magStrip = magStripRefs.current[sIdx];
      const rowSlots = strips[sIdx] ?? [];
      if (!stageEl || !outerStrip || !magStrip || rowSlots.length === 0) {
        return null;
      }
      const slotCount = Math.max(1, rowSlots.length);
      const stageW = stageEl.clientWidth;
      const outerBayW = outerStrip.offsetWidth / slotCount;
      const magBayW = magStrip.offsetWidth / slotCount;
      if (stageW <= 0 || outerBayW <= 0 || magBayW <= 0) {
        return null;
      }
      const metrics = { stageW, outerBayW, magBayW, slotCount };
      stripMetricsRef.current[sIdx] = metrics;
      return metrics;
    },
    [strips]
  );

  const applyStripPosition = useCallback(
    (sIdx: number, u: number, animateMs = 0, forceRefresh = false) => {
      const metrics = getStripMetrics(sIdx, forceRefresh);
      const outerStrip = stripRefs.current[sIdx];
      const magStrip = magStripRefs.current[sIdx];
      const rowSlots = strips[sIdx] ?? [];
      if (!metrics || !outerStrip || !magStrip || rowSlots.length === 0) {
        return;
      }

      const txOuter = metrics.stageW / 2 - (u + 0.5) * metrics.outerBayW;
      const txMag = metrics.stageW / 2 - (u + 0.5) * metrics.magBayW;
      const transitionCss =
        animateMs > 0 ? `transform ${animateMs}ms var(--ease-mechanical)` : "none";

      outerStrip.style.transition = transitionCss;
      outerStrip.style.transform = `translate3d(${txOuter.toFixed(2)}px, 0, 0)`;

      magStrip.style.transition = transitionCss;
      magStrip.style.transform = `translate3d(${txMag.toFixed(2)}px, 0, 0)`;

      stripPosRef.current[sIdx] = u;
      stripTxRef.current[sIdx] = txOuter;

      if (sIdx === stripIndex) {
        const physRow = rowSlots[0] ? Math.floor((rowSlots[0].slotNumber - 1) / 6) : sIdx;
        const progress =
          metrics.slotCount > 1
            ? Math.max(0, Math.min(1, u / (metrics.slotCount - 1)))
            : 0;
        updateMinimapDotDom(rowSlots, physRow, progress);
      }
    },
    [getStripMetrics, stripIndex, strips, updateMinimapDotDom]
  );

  const findOffsetForDesiredCol = useCallback(
    (rowSlots: StripSlot[], desiredCol: number): number => {
      if (rowSlots.length === 0) return 0;
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      rowSlots.forEach((s, idx) => {
        const col = (s.slotNumber - 1) % 6;
        const dist = Math.abs(col - desiredCol);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });
      return bestIdx;
    },
    []
  );

  const snapToSlotOffset = useCallback(
    (sIdx: number, targetOffset: number, animate = true, forceRefresh = false) => {
      const rowSlots = strips[sIdx] ?? [];
      if (rowSlots.length === 0) return;
      const clamped = Math.max(0, Math.min(rowSlots.length - 1, Math.round(targetOffset)));
      applyStripPosition(sIdx, clamped, animate ? 480 : 0, forceRefresh);

      if (sIdx === stripIndex) {
        if (clamped !== activeOffsetRef.current) {
          activeOffsetRef.current = clamped;
          setActiveOffset(clamped);
        }
        const slot = rowSlots[clamped];
        if (slot) {
          desiredColRef.current = (slot.slotNumber - 1) % 6;
          onFocusChange?.(sIdx, slot.frame?.id ?? null, slot.slotNumber);
        }
      }
    },
    [applyStripPosition, onFocusChange, stripIndex, strips]
  );

  useLayoutEffect(() => {
    vertDragYRef.current = 0;
    const vertTransform = `translate3d(0, ${-stripIndex * 100}%, 0)`;
    if (verticalTrackRef.current) {
      verticalTrackRef.current.style.transition = "transform 560ms var(--ease-mechanical)";
      verticalTrackRef.current.style.transform = vertTransform;
    }
    if (magVerticalTrackRef.current) {
      magVerticalTrackRef.current.style.transition = "transform 560ms var(--ease-mechanical)";
      magVerticalTrackRef.current.style.transform = vertTransform;
    }

    const rowSlots = strips[stripIndex] ?? [];
    if (rowSlots.length === 0) return;

    const initialKey = initialFrameId
      ? `f:${initialFrameId}`
      : initialSlotNumber !== null
        ? `s:${initialSlotNumber}`
        : null;

    let targetOffset: number;
    if (initialKey && appliedInitialRef.current !== initialKey) {
      const idx = initialFrameId
        ? rowSlots.findIndex((s) => s.frame?.id === initialFrameId)
        : rowSlots.findIndex((s) => s.slotNumber === initialSlotNumber);
      if (idx >= 0) {
        appliedInitialRef.current = initialKey;
        desiredColRef.current = (rowSlots[idx].slotNumber - 1) % 6;
        targetOffset = idx;
      } else {
        targetOffset = findOffsetForDesiredCol(rowSlots, desiredColRef.current);
      }
    } else {
      targetOffset = findOffsetForDesiredCol(rowSlots, desiredColRef.current);
    }

    // Position all strips synchronously so both vertical settle and horizontal loupe alignment never desync
    strips.forEach((slots, sIdx) => {
      if (slots.length === 0) return;
      const offsetForStrip =
        sIdx === stripIndex ? targetOffset : findOffsetForDesiredCol(slots, desiredColRef.current);
      applyStripPosition(sIdx, offsetForStrip, 0, true);
    });

    activeOffsetRef.current = targetOffset;
    setActiveOffset(targetOffset);
    const targetSlot = rowSlots[targetOffset];
    if (targetSlot) {
      onFocusChange?.(stripIndex, targetSlot.frame?.id ?? null, targetSlot.slotNumber);
    }

    if (!hasPlayedEnterFlipRef.current) {
      hasPlayedEnterFlipRef.current = true;
      if (!prefersReducedMotion()) {
        const magClipEl = magClipRef.current;
        if (magClipEl && typeof magClipEl.animate === "function") {
          magClipEl.animate(
            [
              { opacity: 0 },
              { opacity: 0, offset: 0.55 },
              { opacity: 1 },
            ],
            {
              duration: 500,
              easing: "ease-out",
              fill: "both",
            }
          );
        }

        const loupeEl = loupeOverlayRef.current;
        if (loupeEl && typeof loupeEl.animate === "function") {
          loupeEl.animate(
            [
              { transform: "scale(1.16)", opacity: 0 },
              { transform: "scale(1)", opacity: 1 },
            ],
            {
              duration: 480,
              easing: "cubic-bezier(0.22, 1.03, 0.36, 1)",
              fill: "both",
            }
          );
        }

        const stripEl = stripRefs.current[stripIndex];
        const bayEl = targetSlot ? bayRefs.current[targetSlot.slotNumber] : null;
        const slotEl =
          bayEl?.querySelector<HTMLElement>(
            ".celluloid-picture-window, .iso-cutout-aperture"
          ) ?? null;
        if (
          originRect &&
          stripEl &&
          slotEl &&
          typeof stripEl.animate === "function"
        ) {
          const baseTx = stripTxRef.current[stripIndex] ?? 0;
          const flip = computeSlotFlip(slotEl, stripEl, originRect, baseTx);
          if (flip) {
            stripEl.style.transformOrigin = flip.origin;
            const anim = stripEl.animate(
              [
                { transform: flip.fromTransform, opacity: 0.72 },
                { transform: flip.toTransform, opacity: 1 },
              ],
              {
                duration: 540,
                easing: "cubic-bezier(0.22, 1.03, 0.36, 1)",
              }
            );
            const clearOrigin = () => {
              stripEl.style.transformOrigin = "";
            };
            anim.onfinish = clearOrigin;
            anim.oncancel = clearOrigin;
          }
        }
      }
    }
  }, [
    applyStripPosition,
    findOffsetForDesiredCol,
    initialFrameId,
    initialSlotNumber,
    onFocusChange,
    originRect,
    stripIndex,
    strips,
  ]);

  useEffect(() => {
    const onResize = () => {
      stripMetricsRef.current = {};
      strips.forEach((slots, sIdx) => {
        if (slots.length === 0) return;
        const pos =
          sIdx === stripIndex
            ? activeOffsetRef.current
            : findOffsetForDesiredCol(slots, desiredColRef.current);
        applyStripPosition(sIdx, pos, 0, true);
      });
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (horizRafRef.current !== null) cancelAnimationFrame(horizRafRef.current);
      if (vertRafRef.current !== null) cancelAnimationFrame(vertRafRef.current);
      if (wheelAccumRef.current.timer !== null) {
        window.clearTimeout(wheelAccumRef.current.timer);
      }
      if (abTimerRef.current !== null) {
        window.clearTimeout(abTimerRef.current);
      }
      if (closeFallbackTimerRef.current !== null) {
        window.clearTimeout(closeFallbackTimerRef.current);
      }
    };
  }, [applyStripPosition, findOffsetForDesiredCol, stripIndex, strips]);

  const handleAnimatedClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;

    const currentSlot =
      activeStripSlots[Math.min(activeOffsetRef.current, Math.max(0, activeStripSlots.length - 1))] ??
      null;
    const stripEl = stripRefs.current[stripIndex];
    const loupeEl = loupeOverlayRef.current;
    const magClipEl = magClipRef.current;

    if (prefersReducedMotion() || !stripEl || typeof stripEl.animate !== "function") {
      onClose();
      return;
    }

    if (magClipEl && typeof magClipEl.animate === "function") {
      magClipEl.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 200,
        easing: "ease-out",
        fill: "forwards",
      });
    }

    if (loupeEl && typeof loupeEl.animate === "function") {
      loupeEl.animate(
        [
          { transform: "scale(1)", opacity: 1 },
          { transform: "scale(1.16)", opacity: 0 },
        ],
        {
          duration: 380,
          easing: "cubic-bezier(0.2, 0, 0, 1)",
          fill: "forwards",
        }
      );
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (closeFallbackTimerRef.current !== null) {
        window.clearTimeout(closeFallbackTimerRef.current);
        closeFallbackTimerRef.current = null;
      }
      onClose();
    };

    const destRect = currentSlot ? getSlotRect?.(currentSlot.slotNumber) ?? null : null;
    const bayEl = currentSlot ? bayRefs.current[currentSlot.slotNumber] : null;
    const slotEl =
      bayEl?.querySelector<HTMLElement>(
        ".celluloid-picture-window, .iso-cutout-aperture"
      ) ?? null;

    const baseTx = stripTxRef.current[stripIndex] ?? 0;
    const flip = slotEl && destRect ? computeSlotFlip(slotEl, stripEl, destRect, baseTx) : null;
    if (flip) {
      stripEl.style.transformOrigin = flip.origin;
      const anim = stripEl.animate(
        [
          { transform: flip.toTransform, opacity: 1 },
          { transform: flip.fromTransform, opacity: 0.2 },
        ],
        {
          duration: 460,
          easing: "cubic-bezier(0.22, 1.03, 0.36, 1)",
          fill: "forwards",
        }
      );
      anim.onfinish = finish;
      anim.oncancel = finish;
      closeFallbackTimerRef.current = window.setTimeout(finish, 520);
      return;
    }

    const fadeAnim = stripEl.animate(
      [
        { transform: `translate3d(${baseTx.toFixed(2)}px, 0, 0) scale(1)`, opacity: 1 },
        { transform: `translate3d(${baseTx.toFixed(2)}px, 0, 0) scale(0.92)`, opacity: 0 },
      ],
      {
        duration: 360,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
        fill: "forwards",
      }
    );
    fadeAnim.onfinish = finish;
    fadeAnim.oncancel = finish;
    closeFallbackTimerRef.current = window.setTimeout(finish, 420);
  }, [activeStripSlots, getSlotRect, onClose, stripIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showRemoveConfirm) {
          if (!isRemoving) setShowRemoveConfirm(false);
        } else if (showOverflow) {
          setShowOverflow(false);
        } else if (drawerOpen) {
          setDrawerOpen(false);
        } else {
          handleAnimatedClose();
        }
        return;
      }
      if (showRemoveConfirm) return;
      if (e.key === "ArrowUp" && stripIndex > 0) onSelectStrip(stripIndex - 1);
      if (e.key === "ArrowDown" && stripIndex < totalStrips - 1) onSelectStrip(stripIndex + 1);
      if (e.key === "ArrowLeft" && activeOffset > 0) {
        snapToSlotOffset(stripIndex, activeOffset - 1, true);
      }
      if (e.key === "ArrowRight" && activeOffset < activeStripSlots.length - 1) {
        snapToSlotOffset(stripIndex, activeOffset + 1, true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeOffset,
    activeStripSlots.length,
    drawerOpen,
    handleAnimatedClose,
    isRemoving,
    onSelectStrip,
    showOverflow,
    showRemoveConfirm,
    snapToSlotOffset,
    stripIndex,
    totalStrips,
  ]);

  const activeSlot =
    activeStripSlots[Math.min(activeOffset, Math.max(0, activeStripSlots.length - 1))] ?? null;
  const activeFrame = activeSlot?.frame ?? null;
  const activeStatus = activeFrame ? frameStatusBadge(activeFrame) : null;
  const activeMeta = activeFrame ? getStockMeta(activeFrame.params.stock) : firstMeta;
  const activeFrameRx =
    activeFrame && rxNotesByFrameNumber
      ? rxNotesByFrameNumber[activeFrame.frame_number.trim().toUpperCase()] ?? null
      : null;

  useEffect(() => {
    setShowOverflow(false);
    setShowRemoveConfirm(false);
    setIsComparingAB(false);
    if (activeFrame) {
      if (
        initialRxPrefill &&
        initialRxPrefill.frameId === activeFrame.id &&
        consumedRxNonceRef.current !== initialRxPrefill.nonce
      ) {
        consumedRxNonceRef.current = initialRxPrefill.nonce;
        setDraft(applyRxNoteToParams(activeFrame.params, initialRxPrefill.note));
        if (!isUnexposed && !rawPurged) {
          setDrawerOpen(true);
        }
      } else {
        setDraft(normalizeDarkroomParams(activeFrame.params));
      }
    }
  }, [activeFrame?.id, activeFrame?.params, initialRxPrefill, isUnexposed, rawPurged]);

  const hasPendingChanges = activeFrame ? !paramsEqual(draft, activeFrame.params) : false;
  const isRxDraftActive =
    activeFrame && activeFrameRx
      ? paramsEqual(draft, applyRxNoteToParams(activeFrame.params, activeFrameRx))
      : false;
  const activePrevUrl = activeFrame ? prevContactUrlsRef.current[activeFrame.id] ?? null : null;

  const handleReproofClick = async () => {
    if (!activeFrame || !hasPendingChanges || rawPurged || isReproofing) return;
    playMechanicalSound("switch");
    if (activeFrame.contact_url) {
      prevContactUrlsRef.current[activeFrame.id] = activeFrame.contact_url;
    }
    setIsReproofing(true);
    try {
      await onReproof(activeFrame, draft);
    } finally {
      setIsReproofing(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!activeFrame || isRemoving) return;
    setIsRemoving(true);
    playMechanicalSound("switch");
    try {
      await onDeleteFrame(activeFrame);
      setShowRemoveConfirm(false);
      setDrawerOpen(false);
    } finally {
      setIsRemoving(false);
    }
  };

  const clearAbTimer = () => {
    if (abTimerRef.current !== null) {
      window.clearTimeout(abTimerRef.current);
      abTimerRef.current = null;
    }
  };

  const applyVerticalTrackDrag = () => {
    vertRafRef.current = null;
    const vertTransform = `translate3d(0, calc(${-stripIndex * 100}% + ${vertDragYRef.current.toFixed(2)}px), 0)`;
    if (verticalTrackRef.current) {
      verticalTrackRef.current.style.transition = "none";
      verticalTrackRef.current.style.transform = vertTransform;
    }
    if (magVerticalTrackRef.current) {
      magVerticalTrackRef.current.style.transition = "none";
      magVerticalTrackRef.current.style.transform = vertTransform;
    }
  };

  const applyHorizontalDrag = () => {
    horizRafRef.current = null;
    const state = touchStateRef.current;
    if (!state || state.mode !== "horizontal") return;
    applyStripPosition(stripIndex, state.dragU, 0);
  };

  const handleViewportTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    clearAbTimer();
    if (e.touches.length === 2) {
      setIsComparingAB(false);
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchStateRef.current = {
        mode: "pinch",
        startX: 0,
        startY: 0,
        lastX: 0,
        lastY: 0,
        lastT: performance.now(),
        vx: 0,
        startU: stripPosRef.current[stripIndex] ?? activeOffsetRef.current,
        dragU: stripPosRef.current[stripIndex] ?? activeOffsetRef.current,
        startPinchDist: Math.hypot(dx, dy),
        pinchTriggered: false,
      };
      return;
    }
    if (e.touches.length === 1) {
      const curU = stripPosRef.current[stripIndex] ?? activeOffsetRef.current;
      touchStateRef.current = {
        mode: "none",
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        lastX: e.touches[0].clientX,
        lastY: e.touches[0].clientY,
        lastT: performance.now(),
        vx: 0,
        startU: curU,
        dragU: curU,
        startPinchDist: 0,
        pinchTriggered: false,
      };
      if (activeFrame && prevContactUrlsRef.current[activeFrame.id]) {
        abTimerRef.current = window.setTimeout(() => {
          abTimerRef.current = null;
          setIsComparingAB(true);
          playMechanicalSound("detent");
        }, 300);
      }
    }
  };

  const handleViewportTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const state = touchStateRef.current;
    if (!state) return;

    if (e.touches.length === 2 && state.mode === "pinch") {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (!state.pinchTriggered && state.startPinchDist > 10) {
        const ratio = dist / state.startPinchDist;
        if (ratio < 0.78) {
          state.pinchTriggered = true;
          playMechanicalSound("detent");
          handleAnimatedClose();
        }
      }
      return;
    }

    if (e.touches.length !== 1) return;
    const cx = e.touches[0].clientX;
    const cy = e.touches[0].clientY;
    const dx = cx - state.startX;
    const dy = cy - state.startY;

    if (state.mode === "none") {
      if (Math.hypot(dx, dy) < 9) return;
      clearAbTimer();
      setIsComparingAB(false);
      state.mode = Math.abs(dy) > Math.abs(dx) * 1.25 ? "vertical" : "horizontal";
      if (state.mode === "vertical") {
        // Ensure immediately adjacent strips match current column before peeking
        [stripIndex - 1, stripIndex + 1].forEach((adj) => {
          const adjSlots = strips[adj];
          if (adjSlots && adjSlots.length > 0) {
            applyStripPosition(adj, findOffsetForDesiredCol(adjSlots, desiredColRef.current), 0);
          }
        });
      } else {
        const curU = stripPosRef.current[stripIndex] ?? activeOffsetRef.current;
        state.startX = cx;
        state.lastX = cx;
        state.lastT = performance.now();
        state.vx = 0;
        state.startU = curU;
        state.dragU = curU;
      }
    }

    if (state.mode === "vertical") {
      state.lastY = cy;
      let damped = dy;
      if ((stripIndex === 0 && dy > 0) || (stripIndex === totalStrips - 1 && dy < 0)) {
        damped = Math.sign(dy) * 72 * Math.tanh(Math.abs(dy) / 140);
      }
      vertDragYRef.current = damped;
      if (vertRafRef.current === null) {
        vertRafRef.current = requestAnimationFrame(applyVerticalTrackDrag);
      }
      return;
    }

    if (state.mode === "horizontal") {
      const metrics = getStripMetrics(stripIndex);
      if (!metrics) return;
      const now = performance.now();
      const dt = Math.max(1, now - state.lastT);
      const instVx = (cx - state.lastX) / dt;
      state.vx = state.vx * 0.55 + instVx * 0.45;
      state.lastX = cx;
      state.lastT = now;

      const rawU = state.startU + (state.startX - cx) / metrics.magBayW;
      const maxU = Math.max(0, metrics.slotCount - 1);
      let dragU = rawU;
      if (rawU < 0) {
        dragU = -0.35 * Math.tanh(Math.abs(rawU) / 0.8);
      } else if (rawU > maxU) {
        dragU = maxU + 0.35 * Math.tanh((rawU - maxU) / 0.8);
      }
      state.dragU = dragU;

      if (horizRafRef.current === null) {
        horizRafRef.current = requestAnimationFrame(applyHorizontalDrag);
      }
    }
  };

  const handleViewportTouchEnd = () => {
    clearAbTimer();
    setIsComparingAB(false);
    if (vertRafRef.current !== null) {
      cancelAnimationFrame(vertRafRef.current);
      vertRafRef.current = null;
    }
    if (horizRafRef.current !== null) {
      cancelAnimationFrame(horizRafRef.current);
      horizRafRef.current = null;
    }
    const state = touchStateRef.current;
    touchStateRef.current = null;
    vertDragYRef.current = 0;

    if (!state) return;

    if (state.mode === "horizontal") {
      const maxIdx = Math.max(0, activeStripSlots.length - 1);
      let nextOffset = Math.round(state.dragU);
      if (
        nextOffset === Math.round(state.startU) &&
        Math.abs(state.vx) > 0.3 &&
        performance.now() - state.lastT < 90
      ) {
        nextOffset += state.vx < 0 ? 1 : -1;
      }
      nextOffset = Math.max(0, Math.min(maxIdx, nextOffset));
      if (nextOffset !== activeOffsetRef.current) {
        playMechanicalSound("detent");
      }
      snapToSlotOffset(stripIndex, nextOffset, true);
      return;
    }

    if (state.mode !== "vertical") {
      return;
    }

    const dy = state.lastY - state.startY;
    if (dy < -54 && stripIndex < totalStrips - 1) {
      playMechanicalSound("detent");
      onSelectStrip(stripIndex + 1);
    } else if (dy > 54 && stripIndex > 0) {
      playMechanicalSound("detent");
      onSelectStrip(stripIndex - 1);
    } else {
      const vertTransform = `translate3d(0, ${-stripIndex * 100}%, 0)`;
      if (verticalTrackRef.current) {
        verticalTrackRef.current.style.transition = "transform 560ms var(--ease-mechanical)";
        verticalTrackRef.current.style.transform = vertTransform;
      }
      if (magVerticalTrackRef.current) {
        magVerticalTrackRef.current.style.transition = "transform 560ms var(--ease-mechanical)";
        magVerticalTrackRef.current.style.transform = vertTransform;
      }
    }
  };

  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const delta =
      Math.abs(e.deltaX) >= Math.abs(e.deltaY)
        ? e.deltaX
        : e.shiftKey
          ? e.deltaY
          : 0;
    if (Math.abs(delta) < 1) return;
    wheelAccumRef.current.dx += delta;
    if (wheelAccumRef.current.timer !== null) {
      window.clearTimeout(wheelAccumRef.current.timer);
    }
    wheelAccumRef.current.timer = window.setTimeout(() => {
      wheelAccumRef.current.dx = 0;
      wheelAccumRef.current.timer = null;
    }, 150);

    if (Math.abs(wheelAccumRef.current.dx) >= 42) {
      const step = wheelAccumRef.current.dx > 0 ? 1 : -1;
      wheelAccumRef.current.dx = 0;
      const next = Math.max(
        0,
        Math.min(activeStripSlots.length - 1, activeOffsetRef.current + step)
      );
      if (next !== activeOffsetRef.current) {
        playMechanicalSound("detent");
        snapToSlotOffset(stripIndex, next, true);
      }
    }
  };

  // Initial position for the amber dot on the 6x6 minimap (updated directly via rAF DOM ref during scroll)
  const initialDotCol = activeStripSlots[0] ? (activeStripSlots[0].slotNumber - 1) % 6 : 0;
  const initialDotLeftPct = ((initialDotCol + 0.5) / 6) * 100;
  const initialDotTopPct = ((activePhysicalRow + 0.5) / 6) * 100;

  const isActiveSlide = !isUnexposed && firstMeta?.category === "positive";

  const renderIsoStrip = (
    stripSlots: StripSlot[],
    sIdx: number,
    variant: "table" | "mag"
  ) => {
    const isMag = variant === "mag";
    const rowFirstFrame = stripSlots.find((s) => s.frame !== null)?.frame ?? null;
    const meta = !isUnexposed && rowFirstFrame ? getStockMeta(rowFirstFrame.params.stock) : null;
    const isSlide = meta?.category === "positive";
    const stripStyle = getRebateStyle(
      isUnexposed ? null : rowFirstFrame?.params.stock ?? null
    );
    const slotCount = Math.max(1, stripSlots.length);
    const stripWidthMm = slotCount * ISO_SLOT_WIDTH_MM;
    const perfX = (ISO_PERF_PITCH_MM - ISO_PERF_WIDTH_MM) / 2;
    const perfPatId = `iso-ks-pat-${variant}-${sIdx}`;
    const isNearbyStrip = Math.abs(sIdx - stripIndex) <= 1;
    const baseFill = isUnexposed ? "#161412" : getFilmBaseColor(meta);
    const perfFill = isUnexposed ? "#2B2722" : isSlide ? "#B5B0A2" : "#8A8374";
    const perfStroke = isUnexposed ? "rgba(255, 250, 238, 0.25)" : "rgba(255, 250, 238, 0.55)";

    // Split non-CUT slots into contiguous celluloid runs so CUT slots render as real physical scissors gaps
    const filmSegments: Array<{ startIdx: number; endIdx: number }> = [];
    let segStart: number | null = null;
    stripSlots.forEach((slot, idx) => {
      if (slot.frame !== null) {
        if (segStart === null) segStart = idx;
      } else if (segStart !== null) {
        filmSegments.push({ startIdx: segStart, endIdx: idx - 1 });
        segStart = null;
      }
    });
    if (segStart !== null) {
      filmSegments.push({ startIdx: segStart, endIdx: stripSlots.length - 1 });
    }

    return (
      <div
        ref={(el) => {
          if (isMag) {
            magStripRefs.current[sIdx] = el;
          } else {
            stripRefs.current[sIdx] = el;
          }
        }}
        className={`iso-film-strip ${isSlide ? "is-slide" : "is-negative"} ${
          isNearbyStrip ? "is-nearby-strip" : ""
        }`}
        style={
          {
            "--slot-count": slotCount,
            "--rebate-color": stripStyle.color,
            "--rebate-rgb": stripStyle.rgb,
          } as React.CSSProperties
        }
      >
        {/* Zero-<mask> segmented ISO 1007 celluloid base & direct backlit KS perforations */}
        <svg
          className="iso-strip-base-svg"
          viewBox={`0 0 ${stripWidthMm} ${ISO_STRIP_HEIGHT_MM}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <pattern
              id={perfPatId}
              width={ISO_PERF_PITCH_MM}
              height={ISO_STRIP_HEIGHT_MM}
              patternUnits="userSpaceOnUse"
            >
              <rect
                x={perfX}
                y={ISO_PERF_TOP_Y_MM}
                width={ISO_PERF_WIDTH_MM}
                height={ISO_PERF_HEIGHT_MM}
                rx={ISO_PERF_RADIUS_MM}
                fill={perfFill}
                stroke={perfStroke}
                strokeWidth={0.15}
              />
              <rect
                x={perfX}
                y={ISO_PERF_BOTTOM_Y_MM}
                width={ISO_PERF_WIDTH_MM}
                height={ISO_PERF_HEIGHT_MM}
                rx={ISO_PERF_RADIUS_MM}
                fill={perfFill}
                stroke={perfStroke}
                strokeWidth={0.15}
              />
            </pattern>
          </defs>

          {filmSegments.map((seg) => {
            const segX = seg.startIdx * ISO_SLOT_WIDTH_MM;
            const segW = (seg.endIdx - seg.startIdx + 1) * ISO_SLOT_WIDTH_MM;
            return (
              <g key={`seg-${variant}-${sIdx}-${seg.startIdx}`}>
                <rect
                  x={segX}
                  y={0}
                  width={segW}
                  height={ISO_STRIP_HEIGHT_MM}
                  rx={0.28}
                  fill={baseFill}
                />
                <rect
                  x={segX}
                  y={0}
                  width={segW}
                  height={ISO_STRIP_HEIGHT_MM}
                  fill={`url(#${perfPatId})`}
                />
              </g>
            );
          })}
        </svg>

        {/* Slots track aligned 1:1 over the segmented SVG base (CUT slots stay open physical gaps) */}
        <div className="iso-slots-track">
          {stripSlots.map((slot, offset) => {
            const frame = slot.frame;
            const isFocused = sIdx === stripIndex && offset === activeOffset;
            const slotRebate = getRebateStyle(
              isUnexposed ? null : frame?.params.stock ?? rowFirstFrame?.params.stock ?? null
            );
            const numParts = parseFrameNumberParts(frame?.frame_number, slot.slotNumber);

            if (!frame) {
              return (
                <div
                  key={`cut-${variant}-${slot.slotNumber}`}
                  ref={(el) => {
                    if (!isMag) bayRefs.current[slot.slotNumber] = el;
                  }}
                  className="iso-frame-bay is-cutout-gap"
                  aria-hidden="true"
                />
              );
            }

            const isCulled = !frame.selected_for_print;
            const isReDeveloping =
              frame.status === "uploading" ||
              frame.status === "latent_ready" ||
              frame.status === "contact_queued";
            const hideSlotRebate =
              isUnexposed || frame.status === "uploading" || frame.status === "latent_ready";
            const baselineUrl =
              activeFrame?.id === frame.id && isComparingAB
                ? prevContactUrlsRef.current[frame.id] ?? null
                : null;
            const imgUrl =
              baselineUrl ??
              (isReDeveloping
                ? frame.latent_url ?? frame.contact_url ?? ""
                : frame.contact_url ?? frame.latent_url ?? "");
            const isQueued =
              frame.status === "contact_queued" || frame.status === "print_queued";
            const isPortrait = frame.height > frame.width;
            const keykodeFootage = `${slotRebate.keykodePrefix ?? "KJ 27"}  ${String(
              1000 + numParts.numeric * 15
            ).padStart(4, "0")}+00`;

            return (
              <div
                key={`${variant}-${frame.id}`}
                ref={(el) => {
                  if (!isMag) bayRefs.current[slot.slotNumber] = el;
                }}
                className={`iso-frame-bay ${
                  isSlide ? "is-slide" : "is-negative"
                } ${isFocused ? "is-focused" : ""}`}
                style={
                  {
                    "--rebate-color": slotRebate.color,
                    "--rebate-rgb": slotRebate.rgb,
                  } as React.CSSProperties
                }
              >
                {!hideSlotRebate && (
                  <div className={`iso-rebate-top ${slotRebate.fontStyle}`} aria-hidden="true">
                    <span className="iso-rebate-emulsion">{slotRebate.topLabel}</span>
                    {slotRebate.family === "kodak_still" && (
                      <span className="iso-rebate-sub">{numParts.main}</span>
                    )}
                    {slotRebate.showKeykode && (
                      <span className="iso-rebate-sub">{keykodeFootage}</span>
                    )}
                  </div>
                )}

                {/* 36:24mm picture gate (94.7368% x 68.5714%) — portrait stays 90° horizontal */}
                <button
                  type="button"
                  tabIndex={isMag ? -1 : 0}
                  className={`celluloid-picture-window ${isCulled ? "culled" : ""}`}
                  onClick={
                    isMag
                      ? undefined
                      : () => {
                          if (sIdx !== stripIndex || offset !== activeOffset) {
                            if (sIdx !== stripIndex) onSelectStrip(sIdx);
                            desiredColRef.current = (slot.slotNumber - 1) % 6;
                            snapToSlotOffset(sIdx, offset, true);
                          }
                        }
                  }
                  aria-label={isMag ? undefined : `FRAME ${frame.frame_number}`}
                >
                  {imgUrl ? (
                    <img
                      src={imgUrl}
                      alt={isMag ? "" : frame.original_filename}
                      className={`celluloid-photo ${isPortrait ? "is-portrait-ccw" : ""} ${
                        isReDeveloping ? "is-latent-preview" : ""
                      }`}
                      draggable={false}
                    />
                  ) : null}
                  {isCulled && <ChinaRedSlash />}
                  {isQueued && (
                    <DevelopingOverlay
                      message={`${getStockMeta(frame.params.stock).processLabel} · DEV`}
                    />
                  )}
                </button>

                {!hideSlotRebate && (
                  <div className={`iso-rebate-bottom ${slotRebate.fontStyle}`} aria-hidden="true">
                    {slotRebate.family === "fuji" && (
                      <>
                        <span className="iso-rebate-frame">{numParts.plain}</span>
                        {slotRebate.showHalfFrame && (
                          <span className="iso-rebate-half">
                            {slotRebate.arrowSymbol}
                            {numParts.half}
                          </span>
                        )}
                      </>
                    )}

                    {slotRebate.family === "kodak_still" && (
                      <>
                        <span className="iso-rebate-frame">
                          {slotRebate.arrowSymbol}
                          {numParts.main}
                        </span>
                        {slotRebate.showSparseDx && <SparseDxTicks />}
                      </>
                    )}

                    {slotRebate.family === "kodak_cine" && (
                      <>
                        <span className="iso-rebate-frame">{numParts.main}</span>
                        <span className="iso-cine-sync" />
                      </>
                    )}

                    {(slotRebate.family === "bw" ||
                      slotRebate.family === "cinestill" ||
                      slotRebate.family === "harman" ||
                      slotRebate.family === "unexposed") && (
                      <span className="iso-rebate-frame">
                        {slotRebate.arrowSymbol}
                        {numParts.main}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div
      className="strip-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`STRIP ${stripIndex + 1}/${totalStrips}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleAnimatedClose();
      }}
    >
      {/* Top Bar (Strictly Outside the Celluloid Strip) */}
      <div className="strip-modal-topbar">
        <div className="strip-top-meta">
          <span className="mono strip-counter-engraving">
            STRIP {stripIndex + 1}/{totalStrips}
          </span>
          {isUnexposed ? (
            <span className="mono strip-stock-tag">UNEXPOSED</span>
          ) : firstMeta ? (
            <span className="mono strip-stock-tag">
              {firstMeta.edgeMark} · {firstMeta.processLabel}
            </span>
          ) : null}
        </div>

        <div className="l2-topbar-actions">
          {activeFrame && !isUnexposed && (
            <div className="overflow-menu-wrap">
              <button
                type="button"
                className="topbar-icon-btn"
                aria-label="Frame Menu"
                aria-expanded={showOverflow}
                onClick={() => setShowOverflow((v) => !v)}
              >
                <IconMore size={18} />
              </button>
              {showOverflow && (
                <div className="overflow-menu mono" role="menu">
                  <button
                    type="button"
                    className="overflow-item danger"
                    onClick={() => {
                      setShowOverflow(false);
                      setShowRemoveConfirm(true);
                    }}
                  >
                    <IconTrash size={14} />
                    <span>REMOVE</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 6x6 Etched Minimap with rAF Amber Dot (tap to exit) */}
          <button
            type="button"
            className="l2-minimap-btn"
            onClick={handleAnimatedClose}
            aria-label="Close Strip View"
            title="EXIT"
          >
            <div className="l2-minimap-grid" aria-hidden="true">
              {Array.from({ length: 36 }, (_, idx) => {
                const slotNum = idx + 1;
                const rowIdx = Math.floor(idx / 6);
                const isOccupied = occupiedSlots.has(slotNum);
                const isCulledSlot = culledSlots.has(slotNum);
                const isRowActive = rowIdx === activePhysicalRow;
                return (
                  <span
                    key={slotNum}
                    className={`l2-minimap-cell ${isOccupied ? "is-occupied" : ""} ${
                      isCulledSlot ? "is-culled" : ""
                    } ${isRowActive ? "is-active-row" : ""}`}
                  />
                );
              })}
              <span
                ref={minimapDotRef}
                className="l2-minimap-amber-dot"
                style={{ left: `${initialDotLeftPct}%`, top: `${initialDotTopPct}%` }}
              />
            </div>
          </button>
        </div>
      </div>

      {/* l2-middle-viewport: Tabletop 0.78x Strip + Synchronized 1.28x Lens Aperture + 3D Flared 4x Loupe */}
      <div
        className={`l2-middle-viewport ${isActiveSlide ? "is-slide" : "is-negative"}`}
        onTouchStart={handleViewportTouchStart}
        onTouchMove={handleViewportTouchMove}
        onTouchEnd={handleViewportTouchEnd}
        onTouchCancel={handleViewportTouchEnd}
        onWheel={handleViewportWheel}
        onClick={(e) => {
          if (e.target === e.currentTarget) handleAnimatedClose();
        }}
      >
        <div
          ref={verticalTrackRef}
          className="l2-vertical-track"
          style={{
            transform: `translate3d(0, ${-stripIndex * 100}%, 0)`,
            transition: "transform 560ms var(--ease-mechanical)",
          }}
        >
          {strips.map((stripSlots, sIdx) => (
            <div
              key={`l2-strip-${sIdx}`}
              className="l2-strip-page"
              onClick={(e) => {
                if (e.target === e.currentTarget) handleAnimatedClose();
              }}
            >
              <div
                className="strip-scroll-stage"
                ref={(el) => {
                  stageRefs.current[sIdx] = el;
                }}
                onClick={(e) => {
                  if (e.target === e.currentTarget) handleAnimatedClose();
                }}
              >
                {renderIsoStrip(stripSlots, sIdx, "table")}
              </div>
            </div>
          ))}
        </div>

        {/* Synchronized 1.28x Magnified Inner Aperture Layer (120Hz rAF GPU-driven, locked vertical & horizontal tracks) */}
        <div ref={magClipRef} className="l2-loupe-magnifier-clip" aria-hidden="true">
          <div
            ref={magVerticalTrackRef}
            className="l2-mag-vertical-track"
            style={{
              transform: `translate3d(0, ${-stripIndex * 100}%, 0)`,
              transition: "transform 560ms var(--ease-mechanical)",
            }}
          >
            {strips.map((stripSlots, sIdx) => (
              <div key={`l2-mag-strip-${sIdx}`} className="l2-mag-strip-page">
                {renderIsoStrip(stripSlots, sIdx, "mag")}
              </div>
            ))}
          </div>
        </div>

        {/* Fixed 4x West German Optical Loupe (Level 2 only) */}
        <WestGermanLoupe4xOverlay overlayRef={loupeOverlayRef} />
      </div>

      {/* External Active-Frame Metadata & Minimalist Thumb-Zone Dock (swipe up or tap ADJ for darkroom drawer) */}
      <div
        className="strip-external-dock"
        onTouchStart={(e) => {
          if (e.touches.length === 1) {
            dockTouchStartYRef.current = e.touches[0].clientY;
          }
        }}
        onTouchMove={(e) => {
          if (
            dockTouchStartYRef.current !== null &&
            e.touches.length === 1 &&
            activeFrame &&
            !isUnexposed &&
            !rawPurged
          ) {
            if (e.touches[0].clientY - dockTouchStartYRef.current < -24) {
              dockTouchStartYRef.current = null;
              playMechanicalSound("detent");
              setDrawerOpen(true);
            }
          }
        }}
        onTouchEnd={() => {
          dockTouchStartYRef.current = null;
        }}
      >
        {activeFrame && activeStatus ? (
          (() => {
            const exifText = formatExifSummary([
              activeFrame.aperture,
              activeFrame.shutter_speed,
              activeFrame.iso ? `ISO ${activeFrame.iso}` : null,
            ]);
            return (
              <>
                <div className="strip-external-exif mono">
                  <span className="frame-num">{activeFrame.frame_number}</span>
                  {exifText && (
                    <>
                      <span>·</span>
                      <span>{exifText}</span>
                    </>
                  )}
                  <span>·</span>
                  <span style={{ color: activeStatus.tone }}>{activeStatus.text}</span>
                  {isComparingAB && activePrevUrl && (
                    <span className="l2-before-pill">BEFORE</span>
                  )}
                </div>

                <div className="strip-external-actions">
                  <button
                    type="button"
                    className={`btn strip-crayon-btn ${!activeFrame.selected_for_print ? "is-culled" : ""}`}
                    aria-label={activeFrame.selected_for_print ? "Cull Frame" : "Restore Frame"}
                    aria-pressed={!activeFrame.selected_for_print}
                    onClick={() => {
                      playMechanicalSound("switch");
                      void onToggleSelection(activeFrame);
                    }}
                  >
                    <IconCrayonSlash size={18} />
                  </button>

                  <button
                    type="button"
                    className={`btn strip-adj-btn mono ${drawerOpen ? "is-open" : ""}`}
                    disabled={isUnexposed || rawPurged}
                    aria-label="Adjust Exposure and Lens Filters"
                    aria-expanded={drawerOpen}
                    onClick={() => {
                      playMechanicalSound("detent");
                      setDrawerOpen((v) => !v);
                    }}
                  >
                    {(hasPendingChanges || drawerOpen) && (
                      <span className="strip-adj-dot" aria-hidden="true" />
                    )}
                    <IconDarkroomSliders size={16} />
                    <span>ADJ</span>
                  </button>
                </div>
              </>
            );
          })()
        ) : activeSlot ? (
          <>
            <div className="strip-external-exif mono">
              <span className="frame-num">{formatSlotNumber(activeSlot.slotNumber)}</span>
              <span>·</span>
              <span>CUT SLOT</span>
            </div>
            <div className="strip-external-actions" aria-hidden="true" />
          </>
        ) : null}
      </div>

      {/* Collapsible Black-Chrome Darkroom Controls Drawer (EV + BPM + WB + PROOF) */}
      {activeFrame && activeMeta && (
        <div
          className={`l2-darkroom-drawer-backdrop ${drawerOpen ? "is-open" : ""}`}
          aria-hidden={!drawerOpen}
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <aside
            className={`l2-darkroom-drawer ${drawerOpen ? "is-open" : ""}`}
            aria-label="Darkroom Frame Controls"
          >
            <div
              className="l2-drawer-head"
              onTouchStart={(e) => {
                if (e.touches.length === 1) {
                  drawerTouchStartYRef.current = e.touches[0].clientY;
                }
              }}
              onTouchMove={(e) => {
                if (drawerTouchStartYRef.current !== null && e.touches.length === 1) {
                  if (e.touches[0].clientY - drawerTouchStartYRef.current > 44) {
                    drawerTouchStartYRef.current = null;
                    setDrawerOpen(false);
                  }
                }
              }}
              onTouchEnd={() => {
                drawerTouchStartYRef.current = null;
              }}
            >
              <div className="l2-drawer-head-meta mono">
                <span className="frame-num">{activeFrame.frame_number}</span>
                <span>·</span>
                <span>
                  {activeMeta.shortName.toUpperCase()} · {activeMeta.processLabel}
                </span>
              </div>

              <div className="roll-engraving-actions">
                <span
                  className={`ab-status-slot mono ${activePrevUrl ? "is-available" : ""} ${
                    isComparingAB && activePrevUrl ? "is-comparing" : ""
                  }`}
                >
                  {isComparingAB && activePrevUrl ? "BEFORE" : "A/B"}
                </span>

                {activeFrameRx && !isUnexposed && !rawPurged && (
                  <button
                    type="button"
                    className={`btn btn-sm mono l2-rx-pill ${isRxDraftActive ? "is-active" : ""}`}
                    onClick={() => {
                      playMechanicalSound("detent");
                      setDraft(applyRxNoteToParams(activeFrame.params, activeFrameRx));
                    }}
                    aria-label="Apply Printer's Note Prescription to Draft"
                  >
                    RX
                  </button>
                )}

                {hasPendingChanges && !rawPurged && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setDraft(normalizeDarkroomParams(activeFrame.params))}
                    aria-label="Reset Draft"
                  >
                    <IconReset size={14} />
                  </button>
                )}

                <button
                  type="button"
                  className="topbar-icon-btn l2-drawer-collapse-btn"
                  aria-label="Collapse Darkroom Controls"
                  onClick={() => setDrawerOpen(false)}
                >
                  <IconChevronUp size={15} />
                </button>
              </div>
            </div>

            <div className="l2-drawer-body">
              <div className="control-block">
                <div className="control-label mono">
                  <span>EV</span>
                  <span style={{ color: "var(--accent-safelight-bright)" }}>
                    {draft.exposure_ev > 0
                      ? `+${draft.exposure_ev.toFixed(1)}`
                      : draft.exposure_ev.toFixed(1)}
                  </span>
                </div>
                <VernierEvDial
                  value={draft.exposure_ev}
                  disabled={rawPurged}
                  onChange={(ev) => setDraft((prev) => ({ ...prev, exposure_ev: ev }))}
                />
              </div>

              <div className="control-block">
                <div className="control-label mono">
                  <span>BPM</span>
                </div>
                <SegmentedDetentControl<DiffusionFilterId>
                  options={DIFFUSION_FILTER_OPTIONS}
                  value={draft.lens_filter.diffusion}
                  disabled={rawPurged}
                  onChange={(next) =>
                    setDraft((prev) => ({
                      ...prev,
                      lens_filter: { ...prev.lens_filter, diffusion: next },
                    }))
                  }
                />
              </div>

              {activeMeta.supportsColorTempFilter && (
                <div className="control-block" data-testid="color-temp-control">
                  <div className="control-label mono">
                    <span>WB</span>
                  </div>
                  <SegmentedDetentControl<ColorTempFilterId>
                    options={COLOR_TEMP_FILTER_OPTIONS}
                    value={draft.lens_filter.color_temp}
                    disabled={rawPurged}
                    onChange={(next) =>
                      setDraft((prev) => ({
                        ...prev,
                        lens_filter: { ...prev.lens_filter, color_temp: next },
                      }))
                    }
                  />
                </div>
              )}
            </div>

            <div className="l2-drawer-footer">
              <button
                type="button"
                className={`btn loupe-crayon-btn ${!activeFrame.selected_for_print ? "is-culled" : ""}`}
                aria-label={activeFrame.selected_for_print ? "Cull Frame" : "Restore Frame"}
                aria-pressed={!activeFrame.selected_for_print}
                onClick={() => {
                  playMechanicalSound("switch");
                  void onToggleSelection(activeFrame);
                }}
              >
                <IconCrayonSlash size={18} />
              </button>

              <button
                type="button"
                className="btn btn-primary loupe-primary-key mono"
                disabled={!hasPendingChanges || rawPurged || isReproofing}
                onClick={() => void handleReproofClick()}
              >
                <IconLightSource size={16} />
                <span>{isReproofing ? "PROOF..." : "PROOF"}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Hard-Delete Single Frame Confirmation (REMOVE) */}
      {showRemoveConfirm && activeFrame && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="REMOVE FRAME"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isRemoving) setShowRemoveConfirm(false);
          }}
        >
          <div className="modal-card modal-card-compact">
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                REMOVE {activeFrame.frame_number}
              </span>
            </div>
            <p className="mono" style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.6 }}>
              PERMANENTLY DELETE {activeFrame.original_filename} · SURVIVING FRAME NUMBERS STAY FROZEN
            </p>
            <div className="modal-actions-row">
              <button
                type="button"
                className="btn mono"
                disabled={isRemoving}
                onClick={() => setShowRemoveConfirm(false)}
              >
                CANCEL
              </button>
              <button
                type="button"
                className="btn btn-danger mono"
                disabled={isRemoving}
                onClick={() => void handleConfirmRemove()}
              >
                <IconTrash size={14} />
                <span>{isRemoving ? "REMOVING..." : "REMOVE"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
