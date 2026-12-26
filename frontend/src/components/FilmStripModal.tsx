import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getFilmBaseColor, getRebateStyle, parseFrameNumberParts } from "../config/rebateStyles";
import { filmLabApi } from "../api/client";
import {
  BackgroundJobRecord,
  DarkroomParams,
  DiffusionFilterId,
  EvBracketApplyInput,
  EvBracketResponse,
  FrameRecord,
  ImmichEditionKind,
  ImmichLinkResponse,
  getStockMeta,
  isFrameAdjusted,
  normalizeDarkroomParams,
} from "../types/api";
import { ChinaRedSlash } from "./ChinaRedSlash";
import { KnurledEvWheel, paramsEqual } from "./DarkroomControls";
import { DevelopingOverlay } from "./DevelopingOverlay";
import { EvBracketModal } from "./EvBracketModal";
import { HoldToEnlargeButton } from "./HoldToEnlargeButton";
import { LoupeEnlargerInspectLayer } from "./LoupeEnlargerInspectLayer";
import { LoupeOpticalState, WestGermanLoupe4xOverlay } from "./WestGermanLoupe4xOverlay";
import {
  IconBracket,
  IconCrayonSlash,
  IconImmichJump,
  IconLightSource,
  IconMore,
  IconTrash,
  IconZoomInspect,
} from "./icons/EtchedIcons";
import { formatExifSummary, formatFrameDateTimeShort } from "../utils/dateFormat";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import {
  computeReleaseVelocity,
  prefersReducedMotion,
  rubberBand,
} from "../utils/motionPhysics";
import { isImageDecoded, markImageDecoded, preloadImage } from "../utils/imagePreload";

export interface StripSlot {
  slotNumber: number;
  frame: FrameRecord | null;
  isCutout: boolean;
}

interface FilmStripModalProps {
  frames: FrameRecord[];
  strips: StripSlot[][];
  stripIndex: number;
  isDemoMode?: boolean;
  isUnexposed?: boolean;
  rawPurged?: boolean;
  initialFrameId?: string | null;
  initialSlotNumber?: number | null;
  initialInspect24m?: boolean;
  originRect?: DOMRect | null;
  getSlotRect?: (slotNumber: number) => DOMRect | null;
  onFocusChange?: (stripIdx: number, frameId: string | null, slotNumber: number) => void;
  onSelectStrip: (idx: number) => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onReproof: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onPrintFrame?: (frame: FrameRecord) => Promise<void>;
  onSetFrameImmichEdition?: (
    frame: FrameRecord,
    edition: ImmichEditionKind,
    enabled: boolean
  ) => Promise<void>;
  onStartEvBracketJob?: (
    frameId: string,
    opts?: { ev_stops?: number[]; diffusion?: DiffusionFilterId }
  ) => Promise<BackgroundJobRecord<EvBracketResponse>>;
  onGetLatestEvBracketJob?: (
    frameId: string
  ) => Promise<BackgroundJobRecord<EvBracketResponse> | null>;
  onGetBackgroundJob?: (
    jobId: string,
    signal?: AbortSignal
  ) => Promise<BackgroundJobRecord<EvBracketResponse>>;
  onApplyEvBracket?: (frame: FrameRecord, payload: EvBracketApplyInput) => Promise<void>;
  onDeleteFrame: (frame: FrameRecord) => Promise<void>;
  onClose: () => void;
}

function computeAnchorDelta(
  slotRect: DOMRect | null,
  vpRect: DOMRect | null
): { dx: number; dy: number } {
  if (!slotRect || !vpRect || slotRect.width <= 0 || slotRect.height <= 0) {
    return { dx: 0, dy: 0 };
  }
  const slotCx = slotRect.left + slotRect.width / 2;
  const slotCy = slotRect.top + slotRect.height / 2;
  const vpCx = vpRect.left + vpRect.width / 2;
  const vpCy = vpRect.top + vpRect.height / 2;
  const dx = Math.max(-90, Math.min(90, (slotCx - vpCx) * 0.42));
  const dy = Math.max(-90, Math.min(90, (slotCy - vpCy) * 0.42));
  return { dx, dy };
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

function resolveOpticalState(frame: FrameRecord | null): LoupeOpticalState {
  if (!frame) return "empty";
  if (frame.status === "failed" || frame.status === "halted") return "failed";
  if (frame.status === "uploading" || frame.status === "contact_queued" || frame.status === "print_queued") {
    return "active";
  }
  if (frame.status === "latent_ready") return "latent";
  if (frame.print_dirty || frame.status === "print_dirty") return "dirty";
  if (frame.status === "print_ready") return "printed";
  return "proofed";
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

export function FilmStripModal({
  frames,
  strips,
  stripIndex,
  isDemoMode = false,
  isUnexposed = false,
  rawPurged = false,
  initialFrameId = null,
  initialSlotNumber = null,
  initialInspect24m = false,
  originRect = null,
  getSlotRect,
  onFocusChange,
  onSelectStrip,
  onToggleSelection,
  onReproof,
  onPrintFrame,
  onSetFrameImmichEdition,
  onStartEvBracketJob,
  onGetLatestEvBracketJob,
  onGetBackgroundJob,
  onApplyEvBracket,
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

  const [showBracketModal, setShowBracketModal] = useState(false);
  const [inspectOpen, setInspectOpen] = useState(initialInspect24m);
  const [isSinglePrinting, setIsSinglePrinting] = useState(false);
  const [immichLink, setImmichLink] = useState<ImmichLinkResponse | null>(null);
  const [showOverflow, setShowOverflow] = useState(false);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [isReproofing, setIsReproofing] = useState(false);
  const [isComparingAB, setIsComparingAB] = useState(false);
  const [, setDecodedTick] = useState(0);
  const [draft, setDraft] = useState<DarkroomParams>(() =>
    normalizeDarkroomParams(firstFrameInActive?.params ?? FALLBACK_DRAFT_PARAMS)
  );
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const topbarRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const overflowWrapRef = useRef<HTMLDivElement | null>(null);
  const isComparingABRef = useRef(false);
  const verticalTrackRef = useRef<HTMLDivElement | null>(null);
  const magVerticalTrackRef = useRef<HTMLDivElement | null>(null);
  const loupeOverlayRef = useRef<HTMLDivElement | null>(null);
  const magClipRef = useRef<HTMLDivElement | null>(null);
  const minimapDotRef = useRef<HTMLSpanElement | null>(null);
  const stageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const stripRefs = useRef<Array<HTMLDivElement | null>>([]);
  const magStripRefs = useRef<Array<HTMLDivElement | null>>([]);
  const hasPlayedEnterFlipRef = useRef(false);
  const isClosingRef = useRef(false);
  const closeFallbackTimerRef = useRef<number | null>(null);
  const horizRafRef = useRef<number | null>(null);
  const vertRafRef = useRef<number | null>(null);
  const vertDragYRef = useRef<number>(0);
  const desiredColRef = useRef<number>(0);
  const appliedInitialRef = useRef<string | null>(null);
  const abTimerRef = useRef<number | null>(null);
  const abTriggeredDuringPressRef = useRef(false);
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
    samplesX: Array<{ v: number; t: number }>;
    samplesY: Array<{ v: number; t: number }>;
    startU: number;
    dragU: number;
    startPinchDist: number;
    pinchTriggered: boolean;
  } | null>(null);

  // Build 6x6 slot occupancy, culled, adjusted, printed & dirty maps for the top-right minimap
  const { occupiedSlots, culledSlots, adjustedSlots, printedSlots, dirtySlots } = useMemo(() => {
    const occ = new Set<number>();
    const culled = new Set<number>();
    const adj = new Set<number>();
    const printed = new Set<number>();
    const dirty = new Set<number>();
    for (const f of frames) {
      occ.add(f.frame_index);
      if (!f.selected_for_print) culled.add(f.frame_index);
      if (isFrameAdjusted(f)) adj.add(f.frame_index);
      if (f.print_dirty || f.status === "print_dirty") {
        dirty.add(f.frame_index);
      } else if (f.status === "print_ready") {
        printed.add(f.frame_index);
      }
    }
    return {
      occupiedSlots: occ,
      culledSlots: culled,
      adjustedSlots: adj,
      printedSlots: printed,
      dirtySlots: dirty,
    };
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
      const xPx = ((dotCol + 0.5) / 6) * 42;
      const yPx = ((physRow + 0.5) / 6) * 30;
      dot.style.transform = `translate3d(${xPx.toFixed(2)}px, ${yPx.toFixed(2)}px, 0) translate(-50%, -50%)`;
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
      applyStripPosition(sIdx, clamped, animate ? 280 : 0, forceRefresh);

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
      verticalTrackRef.current.style.transition = "transform 340ms var(--ease-mechanical)";
      verticalTrackRef.current.style.transform = vertTransform;
    }
    if (magVerticalTrackRef.current) {
      magVerticalTrackRef.current.style.transition = "transform 340ms var(--ease-mechanical)";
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

    // Position mounted nearby strips synchronously so both vertical settle and horizontal loupe alignment never desync
    strips.forEach((slots, sIdx) => {
      if (slots.length === 0 || Math.abs(sIdx - stripIndex) > 1) return;
      const offsetForStrip =
        sIdx === stripIndex ? targetOffset : findOffsetForDesiredCol(slots, desiredColRef.current);
      applyStripPosition(sIdx, offsetForStrip, 0, false);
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
        const backdropEl = backdropRef.current;
        const topbarEl = topbarRef.current;
        const viewportEl = viewportRef.current;
        const dockEl = dockRef.current;
        const loupeEl = loupeOverlayRef.current;
        const enterEase = "cubic-bezier(0.22, 1, 0.36, 1)";
        const vpRect = viewportEl ? viewportEl.getBoundingClientRect() : null;
        const { dx, dy } = computeAnchorDelta(originRect, vpRect);

        if (backdropEl && typeof backdropEl.animate === "function") {
          backdropEl.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 220,
            easing: "ease-out",
          });
        }

        if (viewportEl && typeof viewportEl.animate === "function") {
          viewportEl.animate(
            [
              {
                transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.86)`,
                opacity: 0,
              },
              {
                transform: "translate3d(0, 0, 0) scale(1)",
                opacity: 1,
              },
            ],
            {
              duration: 300,
              easing: enterEase,
            }
          );
          viewportEl.animate(
            [{ filter: "blur(2.2px)" }, { filter: "blur(0px)" }],
            {
              duration: 180,
              easing: "ease-out",
            }
          );
        }

        if (loupeEl && typeof loupeEl.animate === "function") {
          loupeEl.animate(
            [
              { transform: "scale(1.08)", opacity: 0 },
              { transform: "scale(1)", opacity: 1 },
            ],
            {
              duration: 300,
              easing: enterEase,
            }
          );
        }

        if (topbarEl && typeof topbarEl.animate === "function") {
          topbarEl.animate(
            [
              { transform: "translate3d(0, -10px, 0)", opacity: 0 },
              { transform: "translate3d(0, 0, 0)", opacity: 1 },
            ],
            {
              duration: 220,
              easing: enterEase,
            }
          );
        }

        if (dockEl && typeof dockEl.animate === "function") {
          dockEl.animate(
            [
              { transform: "translate3d(0, 14px, 0)", opacity: 0 },
              { transform: "translate3d(0, 0, 0)", opacity: 1 },
            ],
            {
              duration: 240,
              easing: enterEase,
            }
          );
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
    const backdropEl = backdropRef.current;
    const topbarEl = topbarRef.current;
    const viewportEl = viewportRef.current;
    const dockEl = dockRef.current;
    const loupeEl = loupeOverlayRef.current;

    if (prefersReducedMotion() || !viewportEl || typeof viewportEl.animate !== "function") {
      onClose();
      return;
    }

    const exitEase = "cubic-bezier(0.2, 0, 0, 1)";
    const destRect = currentSlot ? getSlotRect?.(currentSlot.slotNumber) ?? null : null;
    const vpRect = viewportEl.getBoundingClientRect();
    const { dx, dy } = computeAnchorDelta(destRect, vpRect);

    if (backdropEl && typeof backdropEl.animate === "function") {
      backdropEl.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 220,
        easing: "ease-out",
        fill: "forwards",
      });
    }

    if (loupeEl && typeof loupeEl.animate === "function") {
      loupeEl.animate(
        [
          { transform: "scale(1)", opacity: 1 },
          { transform: "scale(1.06)", opacity: 0 },
        ],
        {
          duration: 200,
          easing: exitEase,
          fill: "forwards",
        }
      );
    }

    if (topbarEl && typeof topbarEl.animate === "function") {
      topbarEl.animate(
        [
          { transform: "translate3d(0, 0, 0)", opacity: 1 },
          { transform: "translate3d(0, -8px, 0)", opacity: 0 },
        ],
        {
          duration: 180,
          easing: exitEase,
          fill: "forwards",
        }
      );
    }

    if (dockEl && typeof dockEl.animate === "function") {
      dockEl.animate(
        [
          { transform: "translate3d(0, 0, 0)", opacity: 1 },
          { transform: "translate3d(0, 10px, 0)", opacity: 0 },
        ],
        {
          duration: 180,
          easing: exitEase,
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

    const viewportAnim = viewportEl.animate(
      [
        { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
        {
          transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.88)`,
          opacity: 0,
        },
      ],
      {
        duration: 220,
        easing: exitEase,
        fill: "forwards",
      }
    );
    viewportEl.animate(
      [{ filter: "blur(0px)" }, { filter: "blur(1.6px)" }],
      {
        duration: 160,
        easing: "ease-out",
        fill: "forwards",
      }
    );
    viewportAnim.onfinish = finish;
    viewportAnim.oncancel = finish;
    closeFallbackTimerRef.current = window.setTimeout(finish, 260);
  }, [activeStripSlots, getSlotRect, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showBracketModal || inspectOpen) return;
      if (e.key === "Escape") {
        if (showRemoveConfirm) {
          if (!isRemoving) setShowRemoveConfirm(false);
        } else if (showOverflow) {
          setShowOverflow(false);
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
    handleAnimatedClose,
    inspectOpen,
    isRemoving,
    onSelectStrip,
    showBracketModal,
    showOverflow,
    showRemoveConfirm,
    snapToSlotOffset,
    stripIndex,
    totalStrips,
  ]);

  const activeSlot =
    activeStripSlots[Math.min(activeOffset, Math.max(0, activeStripSlots.length - 1))] ?? null;
  const activeFrame = activeSlot?.frame ?? null;
  const activeOpticalState = resolveOpticalState(activeFrame);
  const canInspectActiveFrame = Boolean(
    activeFrame &&
      !isUnexposed &&
      activeFrame.status !== "uploading" &&
      activeFrame.status !== "latent_ready"
  );
  const inspectFrames = useMemo(
    () =>
      frames.filter(
        (f) => f.status !== "uploading" && f.status !== "latent_ready"
      ),
    [frames]
  );
  const inspectActiveIndex = useMemo(() => {
    if (!activeFrame) return 0;
    const idx = inspectFrames.findIndex((f) => f.id === activeFrame.id);
    return idx >= 0 ? idx : 0;
  }, [activeFrame, inspectFrames]);

  const openInspectLayer = useCallback(() => {
    if (!canInspectActiveFrame || inspectFrames.length === 0) return;
    playMechanicalSound("detent");
    setInspectOpen(true);
  }, [canInspectActiveFrame, inspectFrames.length]);

  const handleSelectInspectIndex = useCallback(
    (nextIdx: number) => {
      const target = inspectFrames[nextIdx];
      if (!target) return;
      for (let sIdx = 0; sIdx < strips.length; sIdx += 1) {
        const slotOff = strips[sIdx].findIndex((s) => s.frame?.id === target.id);
        if (slotOff >= 0) {
          desiredColRef.current = (strips[sIdx][slotOff].slotNumber - 1) % 6;
          if (sIdx !== stripIndex) {
            onSelectStrip(sIdx);
          }
          snapToSlotOffset(sIdx, slotOff, false);
          break;
        }
      }
    },
    [inspectFrames, onSelectStrip, snapToSlotOffset, stripIndex, strips]
  );

  // Pre-resolve synchronous immich:// link for the active frame in Loupe Row 2
  useEffect(() => {
    if (!activeFrame || !activeFrame.print_url) {
      setImmichLink(null);
      return;
    }
    let cancelled = false;
    void filmLabApi
      .getFrameImmichLink(activeFrame.id, "none")
      .then((res) => {
        if (!cancelled) setImmichLink(res);
      })
      .catch(() => {
        if (!cancelled) setImmichLink(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFrame?.id, activeFrame?.print_url, activeFrame?.status]);

  useEffect(() => {
    if (!showOverflow) return;
    const onPointerDown = (e: PointerEvent) => {
      const wrap = overflowWrapRef.current;
      if (wrap && !wrap.contains(e.target as Node)) {
        setShowOverflow(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [showOverflow]);

  const setComparingAB = useCallback((next: boolean) => {
    if (isComparingABRef.current === next) return;
    isComparingABRef.current = next;
    setIsComparingAB(next);
  }, []);

  useEffect(() => {
    setShowOverflow(false);
    setShowRemoveConfirm(false);
    setComparingAB(false);
    if (activeFrame) {
      setDraft(normalizeDarkroomParams(activeFrame.params));
    }
  }, [activeFrame?.id, activeFrame?.params, setComparingAB]);

  // Quietly preload persistent A/B baseline image for zero-flash hold switching.
  useEffect(() => {
    const baseUrl = activeFrame?.baseline_contact_url;
    if (!baseUrl) return;
    void preloadImage(baseUrl, "low");
  }, [activeFrame?.baseline_contact_url]);

  // Strict P0 -> P1 bandwidth scheduler so focused frame never fights distant frames on cellular.
  useEffect(() => {
    let cancelled = false;
    const p0Url = activeFrame?.contact_url ?? null;

    const p1Urls: string[] = [];
    const seen = new Set<string>();
    if (p0Url) seen.add(p0Url);
    const pushP1 = (url?: string | null) => {
      if (!url || seen.has(url) || isImageDecoded(url)) return;
      seen.add(url);
      p1Urls.push(url);
    };

    const curSlots = strips[stripIndex] ?? [];
    pushP1(curSlots[activeOffset + 1]?.frame?.contact_url);
    pushP1(curSlots[activeOffset - 1]?.frame?.contact_url);

    [stripIndex + 1, stripIndex - 1].forEach((adjIdx) => {
      const adjSlots = strips[adjIdx];
      if (!adjSlots || adjSlots.length === 0) return;
      const colOffset = findOffsetForDesiredCol(adjSlots, desiredColRef.current);
      pushP1(adjSlots[colOffset]?.frame?.contact_url);
    });

    const run = async () => {
      if (p0Url && !isImageDecoded(p0Url)) {
        await preloadImage(p0Url, "high");
        if (cancelled) return;
        setDecodedTick((n) => n + 1);
      }
      if (cancelled || p1Urls.length === 0) return;
      // Preload P1 neighbors at max 2 concurrent
      for (let i = 0; i < p1Urls.length; i += 2) {
        if (cancelled) return;
        const batch = p1Urls.slice(i, i + 2);
        await Promise.all(batch.map((u) => preloadImage(u, "low")));
        if (!cancelled) {
          setDecodedTick((n) => n + 1);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [activeFrame?.contact_url, activeOffset, findOffsetForDesiredCol, stripIndex, strips]);

  const activeIsAdjusted = activeFrame ? isFrameAdjusted(activeFrame) : false;
  const activeBaselineUrl = activeFrame?.baseline_contact_url ?? null;
  const activeIsReDeveloping = activeFrame
    ? activeFrame.status === "uploading" ||
      activeFrame.status === "latent_ready" ||
      activeFrame.status === "contact_queued"
    : false;
  const canCompareAB = Boolean(
    activeFrame && activeBaselineUrl && activeIsAdjusted && !activeIsReDeveloping
  );

  const hasPendingChanges = activeFrame ? !paramsEqual(draft, activeFrame.params) : false;

  const handleReproofClick = async () => {
    if (!activeFrame || !hasPendingChanges || rawPurged || isReproofing) return;
    playMechanicalSound("switch");
    setIsReproofing(true);
    try {
      await onReproof(activeFrame, {
        ...draft,
        lens_filter: {
          diffusion: activeFrame.params.lens_filter.diffusion,
          color_temp: "none",
        },
      });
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
    } finally {
      setIsRemoving(false);
    }
  };

  const clearAbTimer = useCallback(() => {
    if (abTimerRef.current !== null) {
      window.clearTimeout(abTimerRef.current);
      abTimerRef.current = null;
    }
  }, []);

  const applyVerticalTrackDrag = useCallback(() => {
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
  }, [stripIndex]);

  const applyHorizontalDrag = useCallback(() => {
    horizRafRef.current = null;
    const state = touchStateRef.current;
    if (!state || state.mode !== "horizontal") return;
    applyStripPosition(stripIndex, state.dragU, 0);
  }, [applyStripPosition, stripIndex]);

  const gestureDepsRef = useRef({
    activeStripSlots,
    applyHorizontalDrag,
    applyStripPosition,
    applyVerticalTrackDrag,
    canCompareAB,
    canInspectActiveFrame,
    clearAbTimer,
    findOffsetForDesiredCol,
    getStripMetrics,
    handleAnimatedClose,
    onSelectStrip,
    openInspectLayer,
    setComparingAB,
    snapToSlotOffset,
    stripIndex,
    strips,
    totalStrips,
  });
  gestureDepsRef.current = {
    activeStripSlots,
    applyHorizontalDrag,
    applyStripPosition,
    applyVerticalTrackDrag,
    canCompareAB,
    canInspectActiveFrame,
    clearAbTimer,
    findOffsetForDesiredCol,
    getStripMetrics,
    handleAnimatedClose,
    onSelectStrip,
    openInspectLayer,
    setComparingAB,
    snapToSlotOffset,
    stripIndex,
    strips,
    totalStrips,
  };

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const pushSample = (arr: Array<{ v: number; t: number }>, v: number, t: number) => {
      arr.push({ v, t });
      if (arr.length > 5) arr.shift();
    };

    const onTouchStart = (e: TouchEvent) => {
      const deps = gestureDepsRef.current;
      deps.clearAbTimer();
      const now = performance.now();
      if (e.touches.length === 2) {
        deps.setComparingAB(false);
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const curU = stripPosRef.current[deps.stripIndex] ?? activeOffsetRef.current;
        touchStateRef.current = {
          mode: "pinch",
          startX: 0,
          startY: 0,
          lastX: 0,
          lastY: 0,
          samplesX: [],
          samplesY: [],
          startU: curU,
          dragU: curU,
          startPinchDist: Math.hypot(dx, dy),
          pinchTriggered: false,
        };
        return;
      }
      if (e.touches.length === 1) {
        const cx = e.touches[0].clientX;
        const cy = e.touches[0].clientY;
        const curU = stripPosRef.current[deps.stripIndex] ?? activeOffsetRef.current;
        touchStateRef.current = {
          mode: "none",
          startX: cx,
          startY: cy,
          lastX: cx,
          lastY: cy,
          samplesX: [{ v: cx, t: now }],
          samplesY: [{ v: cy, t: now }],
          startU: curU,
          dragU: curU,
          startPinchDist: 0,
          pinchTriggered: false,
        };
        if (deps.canCompareAB) {
          abTriggeredDuringPressRef.current = false;
          abTimerRef.current = window.setTimeout(() => {
            abTimerRef.current = null;
            abTriggeredDuringPressRef.current = true;
            gestureDepsRef.current.setComparingAB(true);
            playMechanicalSound("detent");
          }, 200);
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      const state = touchStateRef.current;
      if (!state) return;
      const deps = gestureDepsRef.current;

      if (e.touches.length === 2 && state.mode === "pinch") {
        if (e.cancelable) e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        if (!state.pinchTriggered && state.startPinchDist > 10) {
          const ratio = dist / state.startPinchDist;
          if (ratio < 0.78) {
            state.pinchTriggered = true;
            playMechanicalSound("detent");
            deps.handleAnimatedClose();
          } else if (ratio > 1.22 && deps.canInspectActiveFrame) {
            state.pinchTriggered = true;
            deps.openInspectLayer();
          }
        }
        return;
      }

      if (e.touches.length !== 1) return;
      const cx = e.touches[0].clientX;
      const cy = e.touches[0].clientY;
      const dx = cx - state.startX;
      const dy = cy - state.startY;
      const dist = Math.hypot(dx, dy);
      const now = performance.now();

      if (dist >= 6) {
        deps.clearAbTimer();
      }

      if (state.mode === "none") {
        if (dist < 9) return;
        deps.setComparingAB(false);
        state.mode = Math.abs(dy) > Math.abs(dx) * 1.25 ? "vertical" : "horizontal";
        if (state.mode === "vertical") {
          [deps.stripIndex - 1, deps.stripIndex + 1].forEach((adj) => {
            const adjSlots = deps.strips[adj];
            if (adjSlots && adjSlots.length > 0) {
              deps.applyStripPosition(
                adj,
                deps.findOffsetForDesiredCol(adjSlots, desiredColRef.current),
                0
              );
            }
          });
          state.samplesY = [{ v: cy, t: now }];
        } else {
          const curU = stripPosRef.current[deps.stripIndex] ?? activeOffsetRef.current;
          state.startX = cx;
          state.lastX = cx;
          state.samplesX = [{ v: cx, t: now }];
          state.startU = curU;
          state.dragU = curU;
        }
      }

      if (e.cancelable) e.preventDefault();

      if (state.mode === "vertical") {
        state.lastY = cy;
        pushSample(state.samplesY, cy, now);
        let damped = dy;
        if (
          (deps.stripIndex === 0 && dy > 0) ||
          (deps.stripIndex === deps.totalStrips - 1 && dy < 0)
        ) {
          damped = rubberBand(dy, 72, 140);
        }
        vertDragYRef.current = damped;
        if (vertRafRef.current === null) {
          vertRafRef.current = requestAnimationFrame(deps.applyVerticalTrackDrag);
        }
        return;
      }

      if (state.mode === "horizontal") {
        const metrics = deps.getStripMetrics(deps.stripIndex);
        if (!metrics) return;
        state.lastX = cx;
        pushSample(state.samplesX, cx, now);

        const rawU = state.startU + (state.startX - cx) / metrics.magBayW;
        const maxU = Math.max(0, metrics.slotCount - 1);
        let dragU = rawU;
        if (rawU < 0) {
          dragU = rubberBand(rawU, 0.35, 0.8);
        } else if (rawU > maxU) {
          dragU = maxU + rubberBand(rawU - maxU, 0.35, 0.8);
        }
        state.dragU = dragU;

        if (horizRafRef.current === null) {
          horizRafRef.current = requestAnimationFrame(deps.applyHorizontalDrag);
        }
      }
    };

    const onTouchEnd = () => {
      const deps = gestureDepsRef.current;
      deps.clearAbTimer();
      deps.setComparingAB(false);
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
      const now = performance.now();

      if (state.mode === "horizontal") {
        const maxIdx = Math.max(0, deps.activeStripSlots.length - 1);
        let nextOffset = Math.round(state.dragU);
        const vx = computeReleaseVelocity(state.samplesX, now);
        if (nextOffset === Math.round(state.startU) && Math.abs(vx) > 0.28) {
          nextOffset += vx < 0 ? 1 : -1;
        }
        nextOffset = Math.max(0, Math.min(maxIdx, nextOffset));
        if (nextOffset !== activeOffsetRef.current) {
          playMechanicalSound("detent");
        }
        deps.snapToSlotOffset(deps.stripIndex, nextOffset, true);
        return;
      }

      if (state.mode !== "vertical") {
        if (state.mode === "none" && !abTriggeredDuringPressRef.current) {
          const prevTap = lastTapRef.current;
          if (
            prevTap &&
            now - prevTap.t < 300 &&
            Math.hypot(state.startX - prevTap.x, state.startY - prevTap.y) < 24
          ) {
            lastTapRef.current = null;
            if (deps.canInspectActiveFrame) {
              deps.openInspectLayer();
            }
          } else {
            lastTapRef.current = { t: now, x: state.startX, y: state.startY };
          }
        }
        return;
      }

      const dy = state.lastY - state.startY;
      const vy = computeReleaseVelocity(state.samplesY, now);
      if ((dy < -42 || vy < -0.35) && deps.stripIndex < deps.totalStrips - 1) {
        playMechanicalSound("detent");
        deps.onSelectStrip(deps.stripIndex + 1);
      } else if ((dy > 42 || vy > 0.35) && deps.stripIndex > 0) {
        playMechanicalSound("detent");
        deps.onSelectStrip(deps.stripIndex - 1);
      } else {
        const vertTransform = `translate3d(0, ${-deps.stripIndex * 100}%, 0)`;
        if (verticalTrackRef.current) {
          verticalTrackRef.current.style.transition = "transform 340ms var(--ease-mechanical)";
          verticalTrackRef.current.style.transform = vertTransform;
        }
        if (magVerticalTrackRef.current) {
          magVerticalTrackRef.current.style.transition = "transform 340ms var(--ease-mechanical)";
          magVerticalTrackRef.current.style.transform = vertTransform;
        }
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, []);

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
  const initialDotTransform = `translate3d(${(((initialDotCol + 0.5) / 6) * 42).toFixed(2)}px, ${(((activePhysicalRow + 0.5) / 6) * 30).toFixed(2)}px, 0) translate(-50%, -50%)`;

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
              activeFrame?.id === frame.id && isComparingAB && canCompareAB
                ? activeBaselineUrl
                : null;
            const thumbUrl = isReDeveloping
              ? frame.latent_thumb_url ?? frame.latent_url ?? ""
              : frame.contact_thumb_url ?? frame.latent_thumb_url ?? "";
            const hiResUrl =
              baselineUrl ??
              (isReDeveloping
                ? frame.latent_url ?? frame.contact_url ?? ""
                : frame.contact_url ?? frame.latent_url ?? "");
            const hasDistinctBase = Boolean(thumbUrl && hiResUrl && thumbUrl !== hiResUrl);
            const shouldMountHiRes =
              Boolean(hiResUrl) &&
              (isFocused ||
                (sIdx === stripIndex && Math.abs(offset - activeOffset) <= 1) ||
                Boolean(baselineUrl) ||
                isImageDecoded(hiResUrl));
            const hiResReady = Boolean(baselineUrl) || isImageDecoded(hiResUrl);
            const isQueued =
              frame.status === "contact_queued" || frame.status === "print_queued";
            const isPortrait = frame.height > frame.width;
            const keykodeFootage = `${slotRebate.keykodePrefix ?? "KJ 27"}  ${String(
              1000 + numParts.numeric * 15
            ).padStart(4, "0")}+00`;

            const markDecoded = (el: HTMLImageElement | null, url: string) => {
              if (!el || isImageDecoded(url)) return;
              const commit = () => {
                if (isImageDecoded(url)) return;
                markImageDecoded(url);
                setDecodedTick((n) => n + 1);
              };
              if (typeof el.decode === "function") {
                el.decode().catch(() => undefined).finally(commit);
              } else {
                commit();
              }
            };

            return (
              <div
                key={`${variant}-${frame.id}`}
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
                  {hasDistinctBase ? (
                    <>
                      <img
                        src={thumbUrl}
                        alt={isMag ? "" : frame.original_filename}
                        className={`celluloid-photo celluloid-photo-base ${
                          isPortrait ? "is-portrait-ccw" : ""
                        } ${isReDeveloping ? "is-latent-preview" : ""}`}
                        draggable={false}
                      />
                      {shouldMountHiRes && (
                        <img
                          ref={(el) => {
                            if (el && el.complete && el.naturalWidth > 0 && !hiResReady) {
                              markDecoded(el, hiResUrl);
                            }
                          }}
                          src={hiResUrl}
                          alt=""
                          aria-hidden="true"
                          className={`celluloid-photo celluloid-photo-hires ${
                            isPortrait ? "is-portrait-ccw" : ""
                          } ${isReDeveloping ? "is-latent-preview" : ""} ${
                            hiResReady ? "is-loaded" : ""
                          }`}
                          fetchPriority={isFocused ? "high" : "auto"}
                          decoding="async"
                          draggable={false}
                          onLoad={(e) => markDecoded(e.currentTarget, hiResUrl)}
                        />
                      )}
                    </>
                  ) : hiResUrl || thumbUrl ? (
                    <img
                      src={hiResUrl || thumbUrl}
                      alt={isMag ? "" : frame.original_filename}
                      className={`celluloid-photo ${isPortrait ? "is-portrait-ccw" : ""} ${
                        isReDeveloping ? "is-latent-preview" : ""
                      }`}
                      decoding="async"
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

  const modalNode = (
    <div
      ref={backdropRef}
      className="strip-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`STRIP ${stripIndex + 1}/${totalStrips}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleAnimatedClose();
      }}
    >
      {/* Top Bar: 2-line Leica Engraving Header (Strictly Outside the Celluloid Strip) */}
      <div ref={topbarRef} className="strip-modal-topbar">
        {(() => {
          const activeMeta = activeFrame ? getStockMeta(activeFrame.params.stock) : firstMeta;
          const frameCode = activeFrame
            ? activeFrame.frame_number
            : activeSlot
              ? formatSlotNumber(activeSlot.slotNumber)
              : "";
          const capturedShort = activeFrame
            ? formatFrameDateTimeShort(activeFrame.captured_at)
            : "";
          const topExifText = activeFrame
            ? formatExifSummary([
                activeFrame.aperture,
                activeFrame.shutter_speed,
                activeFrame.iso ? `ISO ${activeFrame.iso}` : null,
              ])
            : "";
          return (
            <div className="l2-top-engraving">
              <div className="l2-top-line-primary mono">
                <span className="l2-top-stock-name">
                  {isUnexposed
                    ? "UNEXPOSED"
                    : activeMeta
                      ? activeMeta.shortName.toUpperCase()
                      : "FILM"}
                </span>
                {frameCode && (
                  <>
                    <span className="l2-top-sep">·</span>
                    <span className="l2-top-frame-num">{frameCode}</span>
                  </>
                )}
                {capturedShort && (
                  <>
                    <span className="l2-top-sep">·</span>
                    <span className="l2-top-datetime">{capturedShort}</span>
                  </>
                )}
              </div>
              <div className="l2-top-line-exif mono">
                {activeFrame ? topExifText || "—" : activeSlot ? "CUT SLOT" : ""}
              </div>
            </div>
          );
        })()}

        <div className="l2-topbar-actions">
          {activeFrame && !isUnexposed && (
            <div ref={overflowWrapRef} className="overflow-menu-wrap">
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
                const isAdjustedSlot = adjustedSlots.has(slotNum);
                const isPrintedSlot = printedSlots.has(slotNum);
                const isDirtySlot = dirtySlots.has(slotNum);
                const isRowActive = rowIdx === activePhysicalRow;
                return (
                  <span
                    key={slotNum}
                    className={`l2-minimap-cell ${isOccupied ? "is-occupied" : ""} ${
                      isCulledSlot ? "is-culled" : ""
                    } ${isPrintedSlot ? "is-printed" : ""} ${
                      isDirtySlot ? "is-dirty" : ""
                    } ${isAdjustedSlot ? "is-adjusted" : ""} ${
                      isRowActive ? "is-active-row" : ""
                    }`}
                  />
                );
              })}
              <span
                ref={minimapDotRef}
                className="l2-minimap-amber-dot"
                style={{ transform: initialDotTransform }}
              />
            </div>
          </button>
        </div>
      </div>

      {/* l2-middle-viewport: Tabletop 0.78x Strip + Synchronized 1.28x Lens Aperture + 3D Flared 4x Loupe */}
      <div
        ref={viewportRef}
        className={`l2-middle-viewport ${isActiveSlide ? "is-slide" : "is-negative"}`}
        onMouseDown={(e) => {
          if (e.button !== 0 || !canCompareAB) return;
          clearAbTimer();
          abTriggeredDuringPressRef.current = false;
          abTimerRef.current = window.setTimeout(() => {
            abTimerRef.current = null;
            abTriggeredDuringPressRef.current = true;
            setComparingAB(true);
            playMechanicalSound("detent");
          }, 200);
        }}
        onMouseUp={() => {
          clearAbTimer();
          setComparingAB(false);
        }}
        onMouseLeave={() => {
          clearAbTimer();
          setComparingAB(false);
        }}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={handleViewportWheel}
        onDoubleClick={() => {
          if (canInspectActiveFrame) {
            openInspectLayer();
          }
        }}
        onClick={(e) => {
          if (abTriggeredDuringPressRef.current) {
            abTriggeredDuringPressRef.current = false;
            return;
          }
          if (e.target === e.currentTarget) handleAnimatedClose();
        }}
      >
        <div
          ref={verticalTrackRef}
          className="l2-vertical-track"
          style={{
            transform: `translate3d(0, ${-stripIndex * 100}%, 0)`,
            transition: "transform 340ms var(--ease-mechanical)",
          }}
        >
          {strips.map((stripSlots, sIdx) => {
            const isNearby = Math.abs(sIdx - stripIndex) <= 1;
            return (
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
                  {isNearby ? renderIsoStrip(stripSlots, sIdx, "table") : null}
                </div>
              </div>
            );
          })}
        </div>

        {/* Synchronized 1.28x Magnified Inner Aperture Layer (120Hz rAF GPU-driven, locked vertical & horizontal tracks) */}
        <div ref={magClipRef} className="l2-loupe-magnifier-clip" aria-hidden="true">
          <div
            ref={magVerticalTrackRef}
            className="l2-mag-vertical-track"
            style={{
              transform: `translate3d(0, ${-stripIndex * 100}%, 0)`,
              transition: "transform 340ms var(--ease-mechanical)",
            }}
          >
            {strips.map((stripSlots, sIdx) => (
              <div key={`l2-mag-strip-${sIdx}`} className="l2-mag-strip-page">
                {Math.abs(sIdx - stripIndex) <= 1
                  ? renderIsoStrip(stripSlots, sIdx, "mag")
                  : null}
              </div>
            ))}
          </div>
        </div>

        {/* Fixed 4x West German Optical Loupe (Level 2 only) */}
        <WestGermanLoupe4xOverlay
          overlayRef={loupeOverlayRef}
          opticalState={activeOpticalState}
        />
      </div>

      {/* Embedded Anodized Black-Chrome Darkroom Control Deck (zero popup overlay) */}
      <div ref={dockRef} className="strip-external-dock">
        {activeFrame ? (
          (() => {
            const showFullDeck = !isUnexposed && !rawPurged;
            const savedEv = activeFrame.params.exposure_ev;
            const savedEvLabel =
              Math.abs(savedEv) < 0.05
                ? "0.0"
                : savedEv > 0
                  ? `+${savedEv.toFixed(1)}`
                  : savedEv.toFixed(1);
            const draftEvLabel =
              Math.abs(draft.exposure_ev) < 0.05
                ? "0.0"
                : draft.exposure_ev > 0
                  ? `+${draft.exposure_ev.toFixed(1)}`
                  : draft.exposure_ev.toFixed(1);
            const isCulled = !activeFrame.selected_for_print;
            const isPrintReady =
              activeFrame.status === "print_ready" && !activeFrame.print_dirty;
            const isDirty = Boolean(
              activeFrame.print_dirty || activeFrame.status === "print_dirty"
            );
            const isPrintQueued = activeFrame.status === "print_queued";
            const immichUrl = immichLink?.asset_url || immichLink?.album_url || null;

            return (
              <>
                <div className="strip-external-exif mono">
                  {isComparingAB && canCompareAB ? (
                    <span className="l2-before-pill" data-testid="loupe-before-pill">
                      BEFORE · ORIG (0.0 EV)
                    </span>
                  ) : hasPendingChanges ? (
                    <span className="l2-adj-badge is-draft" data-testid="loupe-ev-delta">
                      {savedEvLabel} → {draftEvLabel} EV
                    </span>
                  ) : Math.abs(savedEv) >= 0.05 ? (
                    <>
                      <span className="l2-adj-badge" data-testid="loupe-adj-badge">
                        {savedEvLabel} EV
                      </span>
                      {canCompareAB && (
                        <>
                          <span>·</span>
                          <span className="l2-ab-hint">HOLD A/B</span>
                        </>
                      )}
                    </>
                  ) : (
                    <span className="l2-ev-zero">0.0 EV</span>
                  )}
                </div>

                {showFullDeck ? (
                  <div className="l2-embedded-deck" aria-label="Darkroom Frame Controls">
                    {/* Row 1: EV readout · Leica rolling knurled wheel · EV Bracket */}
                    <div className="l2-deck-row">
                      <button
                        type="button"
                        className={`l2-deck-ev-readout mono ${
                          Math.abs(draft.exposure_ev) >= 0.05 ? "is-nonzero" : ""
                        }`}
                        aria-label="Reset EV to 0"
                        title="Double-tap wheel or tap to zero EV"
                        onClick={() => {
                          if (Math.abs(draft.exposure_ev) >= 0.05) {
                            playMechanicalSound("detent");
                            setDraft((prev) => ({ ...prev, exposure_ev: 0.0 }));
                          }
                        }}
                      >
                        <span className="l2-deck-ev-tag">EV</span>
                        <span className="l2-deck-ev-val">{draftEvLabel}</span>
                      </button>

                      <KnurledEvWheel
                        value={draft.exposure_ev}
                        disabled={rawPurged}
                        onChange={(ev) => setDraft((prev) => ({ ...prev, exposure_ev: ev }))}
                      />

                      <button
                        type="button"
                        className="l2-deck-hw-btn mono"
                        aria-label="EV Exposure Bracket"
                        disabled={!onStartEvBracketJob || activeIsReDeveloping}
                        onClick={() => {
                          playMechanicalSound("detent");
                          setShowBracketModal(true);
                        }}
                      >
                        <IconBracket size={16} />
                        <span>BRK</span>
                      </button>
                    </div>

                    {/* Row 2: Context-aware decision bar */}
                    <div className="l2-deck-actions">
                      <button
                        type="button"
                        className={`btn strip-crayon-btn mono ${isCulled ? "is-culled" : ""}`}
                        aria-label={isCulled ? "Restore Frame" : "Cull Frame"}
                        aria-pressed={isCulled}
                        onClick={() => {
                          playMechanicalSound("switch");
                          void onToggleSelection(activeFrame);
                        }}
                      >
                        <IconCrayonSlash size={16} />
                        <span>{isCulled ? "CULLED" : "CULL"}</span>
                      </button>

                      {hasPendingChanges ? (
                        <button
                          type="button"
                          className="btn btn-primary l2-deck-proof-btn mono"
                          disabled={rawPurged || isReproofing}
                          onClick={() => void handleReproofClick()}
                        >
                          <IconLightSource size={16} />
                          <span>
                            {isReproofing ? "PROOF..." : `PROOF ${draftEvLabel}`}
                          </span>
                        </button>
                      ) : isPrintReady ? (
                        <div className="l2-deck-inspect-group">
                          <button
                            type="button"
                            className="btn btn-primary l2-deck-inspect-btn mono"
                            data-testid="loupe-inspect-24m-btn"
                            onClick={openInspectLayer}
                          >
                            <IconZoomInspect size={15} />
                            <span>1:1 INSPECT</span>
                          </button>
                          {immichUrl && (
                            <a
                              href={immichUrl}
                              className="btn l2-deck-immich-btn mono"
                              data-testid="loupe-immich-link"
                              aria-label={immichLink?.asset_url ? "Open asset in Immich" : "Open album in Immich"}
                              onClick={() => playMechanicalSound("detent")}
                            >
                              <IconImmichJump size={15} />
                            </a>
                          )}
                        </div>
                      ) : !activeIsReDeveloping && !isPrintQueued && onPrintFrame ? (
                        <HoldToEnlargeButton
                          count={1}
                          label={isSinglePrinting ? "QUEUEING..." : isDirty ? "RE-ENLARGE" : "ENLARGE 24M"}
                          className="l2-deck-enlarge-btn"
                          disabled={isSinglePrinting}
                          onTrigger={() => {
                            if (isSinglePrinting) return;
                            setIsSinglePrinting(true);
                            void onPrintFrame(activeFrame).finally(() => setIsSinglePrinting(false));
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="btn l2-deck-inspect-btn mono"
                          disabled={!canInspectActiveFrame}
                          onClick={openInspectLayer}
                        >
                          <IconZoomInspect size={15} />
                          <span>1:1</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="strip-external-actions-minimal">
                    <button
                      type="button"
                      className={`btn strip-crayon-btn mono ${isCulled ? "is-culled" : ""}`}
                      aria-label={isCulled ? "Restore Frame" : "Cull Frame"}
                      aria-pressed={isCulled}
                      onClick={() => {
                        playMechanicalSound("switch");
                        void onToggleSelection(activeFrame);
                      }}
                    >
                      <IconCrayonSlash size={16} />
                      <span>{isCulled ? "CULLED" : "CULL"}</span>
                    </button>
                    {rawPurged && activeFrame.print_url && (
                      <>
                        <button
                          type="button"
                          className="btn btn-primary l2-deck-inspect-btn mono"
                          data-testid="loupe-inspect-24m-btn"
                          onClick={openInspectLayer}
                        >
                          <IconZoomInspect size={15} />
                          <span>1:1 INSPECT</span>
                        </button>
                        {immichUrl && (
                          <a
                            href={immichUrl}
                            className="btn l2-deck-immich-btn mono"
                            data-testid="loupe-immich-link"
                            aria-label={immichLink?.asset_url ? "Open asset in Immich" : "Open album in Immich"}
                            onClick={() => playMechanicalSound("detent")}
                          >
                            <IconImmichJump size={15} />
                          </a>
                        )}
                      </>
                    )}
                  </div>
                )}
              </>
            );
          })()
        ) : activeSlot ? (
          <>
            <div className="strip-external-exif mono">
              <span className="l2-ev-zero">CUT SLOT</span>
            </div>
            <div style={{ height: 48 }} aria-hidden="true" />
          </>
        ) : null}
      </div>

      {/* Embedded Z-4 1:1 24MP Enlarger Inspection Layer */}
      {inspectOpen && inspectFrames.length > 0 && (
        <LoupeEnlargerInspectLayer
          frames={inspectFrames}
          activeIndex={inspectActiveIndex}
          isDemoMode={isDemoMode}
          rawPurged={rawPurged}
          onSelectIndex={handleSelectInspectIndex}
          onPrintFrame={onPrintFrame}
          onSetFrameImmichEdition={onSetFrameImmichEdition}
          onClose={() => setInspectOpen(false)}
        />
      )}

      {/* EV Exposure Bracket Comparator (6+1 stops, $0 instant apply) */}
      {showBracketModal &&
        activeFrame &&
        onStartEvBracketJob &&
        onGetLatestEvBracketJob &&
        onGetBackgroundJob &&
        onApplyEvBracket && (
          <EvBracketModal
            open={showBracketModal}
            frame={activeFrame}
            diffusion={draft.lens_filter.diffusion}
            rawPurged={rawPurged}
            onStartJob={onStartEvBracketJob}
            onGetLatestJob={onGetLatestEvBracketJob}
            onGetBackgroundJob={onGetBackgroundJob}
            onApplyVariant={onApplyEvBracket}
            onClose={() => setShowBracketModal(false)}
          />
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

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
