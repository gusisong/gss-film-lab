import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getFilmBaseColor, getRebateStyle, parseFrameNumberParts } from "../config/rebateStyles";
import { FrameRecord, getStockMeta } from "../types/api";
import { ChinaRedSlash } from "./ChinaRedSlash";
import { DevelopingOverlay } from "./DevelopingOverlay";
import { WestGermanLoupe4xOverlay } from "./WestGermanLoupe4xOverlay";
import { IconCrayonSlash, IconLoupe10x } from "./icons/EtchedIcons";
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
  initialFrameId?: string | null;
  initialSlotNumber?: number | null;
  originRect?: DOMRect | null;
  getSlotRect?: (slotNumber: number) => DOMRect | null;
  onFocusChange?: (stripIdx: number, frameId: string | null, slotNumber: number) => void;
  onSelectStrip: (idx: number) => void;
  onOpenLoupe: (frame: FrameRecord) => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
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
  destRect: DOMRect
): { origin: string; transform: string } | null {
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
    transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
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

function getOffsetLeftInContainer(el: HTMLElement, container: HTMLElement): number {
  let left = 0;
  let cur: HTMLElement | null = el;
  while (cur && cur !== container) {
    left += cur.offsetLeft;
    cur = cur.offsetParent as HTMLElement | null;
  }
  return left;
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

export function FilmStripModal({
  frames,
  strips,
  stripIndex,
  isUnexposed = false,
  initialFrameId = null,
  initialSlotNumber = null,
  originRect = null,
  getSlotRect,
  onFocusChange,
  onSelectStrip,
  onOpenLoupe,
  onToggleSelection,
  onClose,
}: FilmStripModalProps) {
  const totalStrips = strips.length;
  const activeStripSlots = strips[stripIndex] ?? [];
  const firstFrameInActive = activeStripSlots.find((s) => s.frame !== null)?.frame ?? null;
  const firstMeta = firstFrameInActive ? getStockMeta(firstFrameInActive.params.stock) : null;

  const [activeOffset, setActiveOffset] = useState(0);
  const activeOffsetRef = useRef(0);
  activeOffsetRef.current = activeOffset;

  const verticalTrackRef = useRef<HTMLDivElement | null>(null);
  const loupeOverlayRef = useRef<HTMLDivElement | null>(null);
  const magClipRef = useRef<HTMLDivElement | null>(null);
  const magStageRef = useRef<HTMLDivElement | null>(null);
  const magStripRef = useRef<HTMLDivElement | null>(null);
  const minimapDotRef = useRef<HTMLSpanElement | null>(null);
  const stageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const stripRefs = useRef<Array<HTMLDivElement | null>>([]);
  const bayRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const hasPlayedEnterFlipRef = useRef(false);
  const isClosingRef = useRef(false);
  const closeFallbackTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const vertRafRef = useRef<number | null>(null);
  const vertDragYRef = useRef<number>(0);
  const desiredColRef = useRef<number>(0);
  const appliedInitialRef = useRef<string | null>(null);
  const lastFocusedTapRef = useRef<{ frameId: string; t: number } | null>(null);
  const layoutCacheRef = useRef<{
    sIdx: number;
    clientW: number;
    maxScroll: number;
    outerOffsetLeft: number;
    outerW: number;
    magW: number;
    vpCenter: number;
    bayCenters: number[];
  } | null>(null);

  const touchStateRef = useRef<{
    mode: "none" | "vertical" | "horizontal" | "pinch";
    startX: number;
    startY: number;
    lastY: number;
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

  const refreshLayoutCache = useCallback(
    (sIdx: number) => {
      const container = stageRefs.current[sIdx];
      const outerStrip = stripRefs.current[sIdx];
      const magStage = magStageRef.current;
      const magStrip = magStripRef.current;
      const rowSlots = strips[sIdx] ?? [];
      if (!container || !outerStrip || !magStage || !magStrip || rowSlots.length === 0) {
        return null;
      }
      const bayCenters = rowSlots.map((s) => {
        const bayEl = bayRefs.current[s.slotNumber];
        if (!bayEl) return 0;
        return getOffsetLeftInContainer(bayEl, container) + bayEl.offsetWidth / 2;
      });
      const cache = {
        sIdx,
        clientW: container.clientWidth,
        maxScroll: Math.max(0, container.scrollWidth - container.clientWidth),
        outerOffsetLeft: outerStrip.offsetLeft,
        outerW: outerStrip.offsetWidth,
        magW: magStrip.offsetWidth,
        vpCenter: magStage.clientWidth / 2,
        bayCenters,
      };
      layoutCacheRef.current = cache;
      return cache;
    },
    [strips]
  );

  const syncMagnifierLayer = useCallback(
    (sIdx: number, scrollLeftOverride?: number) => {
      if (sIdx !== stripIndex) return;
      const scrollEl = stageRefs.current[sIdx];
      const magStrip = magStripRef.current;
      if (!scrollEl || !magStrip) return;

      const cache =
        layoutCacheRef.current && layoutCacheRef.current.sIdx === sIdx
          ? layoutCacheRef.current
          : refreshLayoutCache(sIdx);
      if (!cache || cache.outerW <= 0 || cache.magW <= 0) return;

      const scrollLeft = scrollLeftOverride ?? scrollEl.scrollLeft;
      const centerOnTable = scrollLeft + cache.clientW / 2 - cache.outerOffsetLeft;
      const u = centerOnTable / cache.outerW;
      const tx = cache.vpCenter - u * cache.magW;
      magStrip.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0)`;
    },
    [refreshLayoutCache, stripIndex]
  );

  const scrollToSlotOffset = useCallback(
    (sIdx: number, offset: number, behavior: ScrollBehavior = "auto") => {
      const container = stageRefs.current[sIdx];
      const rowSlots = strips[sIdx] ?? [];
      const targetSlot = rowSlots[offset];
      if (!container || !targetSlot) return;
      const cache = refreshLayoutCache(sIdx);
      const bayCenter = cache?.bayCenters[offset];
      let targetLeft: number;
      let maxScroll: number;
      if (cache && bayCenter !== undefined) {
        targetLeft = bayCenter - cache.clientW / 2;
        maxScroll = cache.maxScroll;
      } else {
        const bayEl = bayRefs.current[targetSlot.slotNumber];
        if (!bayEl) return;
        const bayLeft = getOffsetLeftInContainer(bayEl, container);
        targetLeft = bayLeft + bayEl.offsetWidth / 2 - container.clientWidth / 2;
        maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
      }
      const clampedLeft = Math.max(0, Math.min(maxScroll, targetLeft));
      container.scrollTo({ left: clampedLeft, behavior });
      if (behavior === "auto") {
        syncMagnifierLayer(sIdx, clampedLeft);
      } else {
        syncMagnifierLayer(sIdx);
      }
      const physRow = rowSlots[0] ? Math.floor((rowSlots[0].slotNumber - 1) / 6) : sIdx;
      const ratio = maxScroll > 0 ? Math.max(0, Math.min(1, clampedLeft / maxScroll)) : 0;
      updateMinimapDotDom(rowSlots, physRow, ratio);
    },
    [refreshLayoutCache, strips, syncMagnifierLayer, updateMinimapDotDom]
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

  const syncScrollAndMinimap = useCallback(
    (sIdx: number) => {
      const container = stageRefs.current[sIdx];
      const rowSlots = strips[sIdx] ?? [];
      if (!container || rowSlots.length === 0) return;

      const cache =
        layoutCacheRef.current && layoutCacheRef.current.sIdx === sIdx
          ? layoutCacheRef.current
          : refreshLayoutCache(sIdx);
      if (!cache) return;

      const scrollLeft = container.scrollLeft;
      syncMagnifierLayer(sIdx, scrollLeft);

      const ratio = cache.maxScroll > 0 ? Math.max(0, Math.min(1, scrollLeft / cache.maxScroll)) : 0;
      const physRow = rowSlots[0] ? Math.floor((rowSlots[0].slotNumber - 1) / 6) : sIdx;
      updateMinimapDotDom(rowSlots, physRow, ratio);

      const centerX = scrollLeft + cache.clientW / 2;
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let idx = 0; idx < cache.bayCenters.length; idx += 1) {
        const dist = Math.abs(centerX - cache.bayCenters[idx]);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      }
      if (bestIdx !== activeOffsetRef.current) {
        activeOffsetRef.current = bestIdx;
        setActiveOffset(bestIdx);
      }
      const bestSlot = rowSlots[bestIdx];
      if (bestSlot) {
        desiredColRef.current = (bestSlot.slotNumber - 1) % 6;
        onFocusChange?.(sIdx, bestSlot.frame?.id ?? null, bestSlot.slotNumber);
      }
    },
    [onFocusChange, refreshLayoutCache, strips, syncMagnifierLayer, updateMinimapDotDom]
  );

  useLayoutEffect(() => {
    vertDragYRef.current = 0;
    if (verticalTrackRef.current) {
      verticalTrackRef.current.style.transition = "transform 360ms var(--ease-mechanical)";
      verticalTrackRef.current.style.transform = `translate3d(0, ${-stripIndex * 100}%, 0)`;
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

    setActiveOffset(targetOffset);
    scrollToSlotOffset(stripIndex, targetOffset, "auto");
    const targetSlot = rowSlots[targetOffset];
    if (targetSlot) {
      onFocusChange?.(stripIndex, targetSlot.frame?.id ?? null, targetSlot.slotNumber);
    }

    if (magStageRef.current) {
      magStageRef.current.style.transition = "transform 280ms var(--ease-mechanical)";
      magStageRef.current.style.transform = "translate3d(0, 0, 0)";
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
              duration: 300,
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
              duration: 260,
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
          const flip = computeSlotFlip(slotEl, stripEl, originRect);
          if (flip) {
            stripEl.style.transformOrigin = flip.origin;
            const anim = stripEl.animate(
              [
                { transform: flip.transform, opacity: 0.72 },
                { transform: "translate3d(0, 0, 0) scale(1, 1)", opacity: 1 },
              ],
              {
                duration: 320,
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
    findOffsetForDesiredCol,
    initialFrameId,
    initialSlotNumber,
    onFocusChange,
    originRect,
    scrollToSlotOffset,
    stripIndex,
    strips,
  ]);

  useEffect(() => {
    const onResize = () => {
      refreshLayoutCache(stripIndex);
      syncMagnifierLayer(stripIndex);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (vertRafRef.current !== null) cancelAnimationFrame(vertRafRef.current);
      if (closeFallbackTimerRef.current !== null) {
        window.clearTimeout(closeFallbackTimerRef.current);
      }
    };
  }, [refreshLayoutCache, stripIndex, syncMagnifierLayer]);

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
        duration: 100,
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
          duration: 220,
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

    const flip = slotEl && destRect ? computeSlotFlip(slotEl, stripEl, destRect) : null;
    if (flip) {
      stripEl.style.transformOrigin = flip.origin;
      const anim = stripEl.animate(
        [
          { transform: "translate3d(0, 0, 0) scale(1, 1)", opacity: 1 },
          { transform: flip.transform, opacity: 0.2 },
        ],
        {
          duration: 280,
          easing: "cubic-bezier(0.22, 1.03, 0.36, 1)",
          fill: "forwards",
        }
      );
      anim.onfinish = finish;
      anim.oncancel = finish;
      closeFallbackTimerRef.current = window.setTimeout(finish, 320);
      return;
    }

    const fadeAnim = stripEl.animate(
      [
        { transform: "scale(1)", opacity: 1 },
        { transform: "scale(0.92)", opacity: 0 },
      ],
      {
        duration: 220,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
        fill: "forwards",
      }
    );
    fadeAnim.onfinish = finish;
    fadeAnim.oncancel = finish;
    closeFallbackTimerRef.current = window.setTimeout(finish, 260);
  }, [activeStripSlots, getSlotRect, onClose, stripIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleAnimatedClose();
      if (e.key === "ArrowUp" && stripIndex > 0) onSelectStrip(stripIndex - 1);
      if (e.key === "ArrowDown" && stripIndex < totalStrips - 1) onSelectStrip(stripIndex + 1);
      if (e.key === "ArrowLeft" && activeOffset > 0) {
        const next = activeOffset - 1;
        setActiveOffset(next);
        const slot = activeStripSlots[next];
        if (slot) {
          desiredColRef.current = (slot.slotNumber - 1) % 6;
          scrollToSlotOffset(stripIndex, next, "smooth");
        }
      }
      if (e.key === "ArrowRight" && activeOffset < activeStripSlots.length - 1) {
        const next = activeOffset + 1;
        setActiveOffset(next);
        const slot = activeStripSlots[next];
        if (slot) {
          desiredColRef.current = (slot.slotNumber - 1) % 6;
          scrollToSlotOffset(stripIndex, next, "smooth");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeOffset,
    activeStripSlots,
    handleAnimatedClose,
    onSelectStrip,
    scrollToSlotOffset,
    stripIndex,
    totalStrips,
  ]);

  const handleStageScroll = (sIdx: number) => {
    if (sIdx !== stripIndex) return;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      syncScrollAndMinimap(sIdx);
    });
  };

  const activeSlot =
    activeStripSlots[Math.min(activeOffset, Math.max(0, activeStripSlots.length - 1))] ?? null;
  const activeFrame = activeSlot?.frame ?? null;
  const activeStatus = activeFrame ? frameStatusBadge(activeFrame) : null;

  const applyVerticalTrackDrag = () => {
    vertRafRef.current = null;
    if (verticalTrackRef.current) {
      verticalTrackRef.current.style.transition = "none";
      verticalTrackRef.current.style.transform = `translate3d(0, calc(${-stripIndex * 100}% + ${vertDragYRef.current.toFixed(2)}px), 0)`;
    }
    if (magStageRef.current) {
      magStageRef.current.style.transition = "none";
      magStageRef.current.style.transform = `translate3d(0, ${vertDragYRef.current.toFixed(2)}px, 0)`;
    }
  };

  const handleViewportTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchStateRef.current = {
        mode: "pinch",
        startX: 0,
        startY: 0,
        lastY: 0,
        startPinchDist: Math.hypot(dx, dy),
        pinchTriggered: false,
      };
      return;
    }
    if (e.touches.length === 1) {
      touchStateRef.current = {
        mode: "none",
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        lastY: e.touches[0].clientY,
        startPinchDist: 0,
        pinchTriggered: false,
      };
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
        } else if (ratio > 1.28 && activeFrame) {
          state.pinchTriggered = true;
          playMechanicalSound("detent");
          onOpenLoupe(activeFrame);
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
      state.mode = Math.abs(dy) > Math.abs(dx) * 1.25 ? "vertical" : "horizontal";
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
    }
  };

  const handleViewportTouchEnd = () => {
    if (vertRafRef.current !== null) {
      cancelAnimationFrame(vertRafRef.current);
      vertRafRef.current = null;
    }
    const state = touchStateRef.current;
    touchStateRef.current = null;
    vertDragYRef.current = 0;

    if (!state || state.mode !== "vertical") {
      if (verticalTrackRef.current) {
        verticalTrackRef.current.style.transition = "transform 360ms var(--ease-mechanical)";
        verticalTrackRef.current.style.transform = `translate3d(0, ${-stripIndex * 100}%, 0)`;
      }
      if (magStageRef.current) {
        magStageRef.current.style.transition = "transform 360ms var(--ease-mechanical)";
        magStageRef.current.style.transform = "translate3d(0, 0, 0)";
      }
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
      if (verticalTrackRef.current) {
        verticalTrackRef.current.style.transition = "transform 360ms var(--ease-mechanical)";
        verticalTrackRef.current.style.transform = `translate3d(0, ${-stripIndex * 100}%, 0)`;
      }
      if (magStageRef.current) {
        magStageRef.current.style.transition = "transform 360ms var(--ease-mechanical)";
        magStageRef.current.style.transform = "translate3d(0, 0, 0)";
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
    const totalPerfs = slotCount * ISO_PERFS_PER_SLOT;
    const maskId = `iso-ks-mask-${variant}-${sIdx}`;

    return (
      <div
        ref={(el) => {
          if (isMag) {
            magStripRef.current = el;
          } else {
            stripRefs.current[sIdx] = el;
          }
        }}
        className={`iso-film-strip ${isSlide ? "is-slide" : "is-negative"}`}
        style={
          {
            "--slot-count": slotCount,
            "--rebate-color": stripStyle.color,
            "--rebate-rgb": stripStyle.rgb,
          } as React.CSSProperties
        }
      >
        {/* Strip-level continuous ISO 1007 celluloid base & 8-per-slot KS perforations */}
        <svg
          className="iso-strip-base-svg"
          viewBox={`0 0 ${stripWidthMm} ${ISO_STRIP_HEIGHT_MM}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <mask id={maskId}>
              <rect
                x={0}
                y={0}
                width={stripWidthMm}
                height={ISO_STRIP_HEIGHT_MM}
                fill="#ffffff"
              />
              {Array.from({ length: totalPerfs }, (_, hIdx) => {
                const hx = (hIdx + 0.5) * ISO_PERF_PITCH_MM - ISO_PERF_WIDTH_MM / 2;
                return (
                  <g key={hIdx}>
                    <rect
                      x={hx}
                      y={ISO_PERF_TOP_Y_MM}
                      width={ISO_PERF_WIDTH_MM}
                      height={ISO_PERF_HEIGHT_MM}
                      rx={ISO_PERF_RADIUS_MM}
                      fill="#000000"
                    />
                    <rect
                      x={hx}
                      y={ISO_PERF_BOTTOM_Y_MM}
                      width={ISO_PERF_WIDTH_MM}
                      height={ISO_PERF_HEIGHT_MM}
                      rx={ISO_PERF_RADIUS_MM}
                      fill="#000000"
                    />
                  </g>
                );
              })}
            </mask>
          </defs>

          <rect
            x={0}
            y={0}
            width={stripWidthMm}
            height={ISO_STRIP_HEIGHT_MM}
            rx={0.28}
            fill={isUnexposed ? "#161412" : getFilmBaseColor(meta)}
            mask={`url(#${maskId})`}
          />
        </svg>

        {/* Slots track aligned 1:1 over the continuous SVG base (0 extra gap between bays) */}
        <div className="iso-slots-track">
          {stripSlots.map((slot, offset) => {
            const frame = slot.frame;
            const isFocused = sIdx === stripIndex && offset === activeOffset;
            const slotRebate = getRebateStyle(
              isUnexposed ? null : frame?.params.stock ?? rowFirstFrame?.params.stock ?? null
            );
            const numParts = parseFrameNumberParts(frame?.frame_number, slot.slotNumber);

            if (!frame) {
              const slotLabel = formatSlotNumber(slot.slotNumber);
              return (
                <div
                  key={`cut-${variant}-${slot.slotNumber}`}
                  ref={(el) => {
                    if (!isMag) bayRefs.current[slot.slotNumber] = el;
                  }}
                  className={`iso-frame-bay is-cutout-bay ${isFocused ? "is-focused" : ""}`}
                >
                  {!isUnexposed && (
                    <div
                      className={`iso-rebate-top is-muted ${slotRebate.fontStyle}`}
                      aria-hidden="true"
                    >
                      <span className="iso-rebate-emulsion">{slotRebate.topLabel}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    tabIndex={isMag ? -1 : 0}
                    className="celluloid-cutout-window iso-cutout-aperture"
                    onClick={
                      isMag
                        ? undefined
                        : () => {
                            if (sIdx === stripIndex && offset === activeOffset) {
                              playMechanicalSound("detent");
                            } else {
                              onSelectStrip(sIdx);
                              setActiveOffset(offset);
                              desiredColRef.current = (slot.slotNumber - 1) % 6;
                              scrollToSlotOffset(sIdx, offset, "smooth");
                            }
                          }
                    }
                    aria-label={isMag ? undefined : `EMPTY CUT SLOT ${slotLabel}`}
                  >
                    <span className="cutout-slot-code mono">{slotLabel}</span>
                    <span className="cutout-slot-sub mono">CUT</span>
                  </button>

                  {!isUnexposed && (
                    <div
                      className={`iso-rebate-bottom is-muted ${slotRebate.fontStyle}`}
                      aria-hidden="true"
                    >
                      <span className="iso-rebate-frame">{slotLabel}</span>
                    </div>
                  )}
                </div>
              );
            }

            const isCulled = !frame.selected_for_print;
            const isReDeveloping =
              frame.status === "uploading" ||
              frame.status === "latent_ready" ||
              frame.status === "contact_queued";
            const hideSlotRebate =
              isUnexposed || frame.status === "uploading" || frame.status === "latent_ready";
            const imgUrl = isReDeveloping
              ? frame.latent_url ?? frame.contact_url ?? ""
              : frame.contact_url ?? frame.latent_url ?? "";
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
                          if (sIdx === stripIndex && offset === activeOffset) {
                            const now = performance.now();
                            const prev = lastFocusedTapRef.current;
                            if (prev && prev.frameId === frame.id && now - prev.t < 280) {
                              lastFocusedTapRef.current = null;
                              playMechanicalSound("switch");
                              onOpenLoupe(frame);
                            } else {
                              lastFocusedTapRef.current = { frameId: frame.id, t: now };
                            }
                          } else {
                            lastFocusedTapRef.current = null;
                            onSelectStrip(sIdx);
                            setActiveOffset(offset);
                            desiredColRef.current = (slot.slotNumber - 1) % 6;
                            scrollToSlotOffset(sIdx, offset, "smooth");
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

      {/* l2-middle-viewport: Tabletop 0.78x Strip + Synchronized 1.28x Lens Aperture + 3D Flared 4x Loupe */}
      <div
        className={`l2-middle-viewport ${isActiveSlide ? "is-slide" : "is-negative"}`}
        onTouchStart={handleViewportTouchStart}
        onTouchMove={handleViewportTouchMove}
        onTouchEnd={handleViewportTouchEnd}
        onTouchCancel={handleViewportTouchEnd}
        onClick={(e) => {
          if (e.target === e.currentTarget) handleAnimatedClose();
        }}
      >
        <div
          ref={verticalTrackRef}
          className="l2-vertical-track"
          style={{
            transform: `translate3d(0, ${-stripIndex * 100}%, 0)`,
            transition: "transform 360ms var(--ease-mechanical)",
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
                onScroll={() => handleStageScroll(sIdx)}
                onClick={(e) => {
                  if (e.target === e.currentTarget) handleAnimatedClose();
                }}
              >
                <div className="strip-edge-spacer" aria-hidden="true" />
                {renderIsoStrip(stripSlots, sIdx, "table")}
                <div className="strip-edge-spacer" aria-hidden="true" />
              </div>
            </div>
          ))}
        </div>

        {/* Synchronized 1.28x Magnified Inner Aperture Layer (120Hz rAF GPU-driven) */}
        <div ref={magClipRef} className="l2-loupe-magnifier-clip" aria-hidden="true">
          <div ref={magStageRef} className="l2-mag-strip-stage">
            {renderIsoStrip(activeStripSlots, stripIndex, "mag")}
          </div>
        </div>

        {/* Fixed 4x West German Optical Loupe (Level 2 only) */}
        <WestGermanLoupe4xOverlay overlayRef={loupeOverlayRef} />
      </div>

      {/* External Active-Frame Metadata & Thumb-Zone Dock (Strictly Outside Film Strip) */}
      <div className="strip-external-dock">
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
                    className="btn btn-primary strip-loupe-btn mono"
                    aria-label="Open 10x Loupe"
                    onClick={() => {
                      playMechanicalSound("switch");
                      onOpenLoupe(activeFrame);
                    }}
                  >
                    <IconLoupe10x size={17} />
                    <span>10×</span>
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
    </div>
  );
}
