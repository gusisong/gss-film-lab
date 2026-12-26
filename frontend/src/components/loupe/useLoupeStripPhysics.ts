import { MutableRefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import {
  computeReleaseVelocity,
  prefersReducedMotion,
  rubberBand,
} from "../../utils/motionPhysics";
import { StripSlot, computeAnchorDelta } from "./loupeStripGeometry";

interface UseLoupeStripPhysicsOptions {
  strips: StripSlot[][];
  stripIndex: number;
  initialFrameId: string | null;
  initialSlotNumber: number | null;
  originRect: DOMRect | null;
  getSlotRect?: (slotNumber: number) => DOMRect | null;
  onFocusChange?: (stripIdx: number, frameId: string | null, slotNumber: number) => void;
  onSelectStrip: (idx: number) => void;
  onClose: () => void;
  activeOffset: number;
  activeOffsetRef: MutableRefObject<number>;
  setActiveOffset: (next: number) => void;
  desiredColRef: MutableRefObject<number>;
  canCompareAB: boolean;
  canInspectActiveFrame: boolean;
  onSetComparingAB: (next: boolean) => void;
  onOpenInspectLayer: () => void;
  backdropRef: MutableRefObject<HTMLDivElement | null>;
  topbarRef: MutableRefObject<HTMLDivElement | null>;
  viewportRef: MutableRefObject<HTMLDivElement | null>;
  dockRef: MutableRefObject<HTMLDivElement | null>;
  verticalTrackRef: MutableRefObject<HTMLDivElement | null>;
  magVerticalTrackRef: MutableRefObject<HTMLDivElement | null>;
  loupeOverlayRef: MutableRefObject<HTMLDivElement | null>;
  minimapDotRef: MutableRefObject<HTMLSpanElement | null>;
  stageRefs: MutableRefObject<Array<HTMLDivElement | null>>;
  stripRefs: MutableRefObject<Array<HTMLDivElement | null>>;
  magStripRefs: MutableRefObject<Array<HTMLDivElement | null>>;
}

/**
 * 120Hz rAF synchronous dual-layer (tabletop + 1.28x magnifier) film strip physics:
 * metrics caching, minimap amber-dot DOM tracking, enter/exit WAAPI choreography,
 * horizontal/vertical inertia drag, pinch dive/close, long-press A/B, and wheel snap.
 */
export function useLoupeStripPhysics({
  strips,
  stripIndex,
  initialFrameId,
  initialSlotNumber,
  originRect,
  getSlotRect,
  onFocusChange,
  onSelectStrip,
  onClose,
  activeOffsetRef,
  setActiveOffset,
  desiredColRef,
  canCompareAB,
  canInspectActiveFrame,
  onSetComparingAB,
  onOpenInspectLayer,
  backdropRef,
  topbarRef,
  viewportRef,
  dockRef,
  verticalTrackRef,
  magVerticalTrackRef,
  loupeOverlayRef,
  minimapDotRef,
  stageRefs,
  stripRefs,
  magStripRefs,
}: UseLoupeStripPhysicsOptions) {
  const totalStrips = strips.length;
  const activeStripSlots = strips[stripIndex] ?? [];

  const hasPlayedEnterFlipRef = useRef(false);
  const isClosingRef = useRef(false);
  const closeFallbackTimerRef = useRef<number | null>(null);
  const horizRafRef = useRef<number | null>(null);
  const vertRafRef = useRef<number | null>(null);
  const vertDragYRef = useRef<number>(0);
  const appliedInitialRef = useRef<string | null>(null);
  const abTimerRef = useRef<number | null>(null);
  const abTriggeredDuringPressRef = useRef(false);
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const stripPosRef = useRef<Record<number, number>>({});
  const stripTxRef = useRef<Record<number, number>>({});
  const stripMetricsRef = useRef<
    Record<number, { stageW: number; outerBayW: number; magBayW: number; slotCount: number }>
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
    [minimapDotRef]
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
      if (!stageEl || !outerStrip || !magStrip || rowSlots.length === 0) return null;
      const slotCount = Math.max(1, rowSlots.length);
      const stageW = stageEl.clientWidth;
      const outerBayW = outerStrip.offsetWidth / slotCount;
      const magBayW = magStrip.offsetWidth / slotCount;
      if (stageW <= 0 || outerBayW <= 0 || magBayW <= 0) return null;
      const metrics = { stageW, outerBayW, magBayW, slotCount };
      stripMetricsRef.current[sIdx] = metrics;
      return metrics;
    },
    [magStripRefs, stageRefs, stripRefs, strips]
  );

  const applyStripPosition = useCallback(
    (sIdx: number, u: number, animateMs = 0, forceRefresh = false) => {
      const metrics = getStripMetrics(sIdx, forceRefresh);
      const outerStrip = stripRefs.current[sIdx];
      const magStrip = magStripRefs.current[sIdx];
      const rowSlots = strips[sIdx] ?? [];
      if (!metrics || !outerStrip || !magStrip || rowSlots.length === 0) return;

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
          metrics.slotCount > 1 ? Math.max(0, Math.min(1, u / (metrics.slotCount - 1))) : 0;
        updateMinimapDotDom(rowSlots, physRow, progress);
      }
    },
    [getStripMetrics, magStripRefs, stripIndex, stripRefs, strips, updateMinimapDotDom]
  );

  const findOffsetForDesiredCol = useCallback((rowSlots: StripSlot[], desiredCol: number): number => {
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
  }, []);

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
    [activeOffsetRef, applyStripPosition, desiredColRef, onFocusChange, setActiveOffset, stripIndex, strips]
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
              { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.86)`, opacity: 0 },
              { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
            ],
            { duration: 300, easing: enterEase }
          );
          viewportEl.animate([{ filter: "blur(2.2px)" }, { filter: "blur(0px)" }], {
            duration: 180,
            easing: "ease-out",
          });
        }
        if (loupeEl && typeof loupeEl.animate === "function") {
          loupeEl.animate(
            [
              { transform: "scale(1.08)", opacity: 0 },
              { transform: "scale(1)", opacity: 1 },
            ],
            { duration: 300, easing: enterEase }
          );
        }
        if (topbarEl && typeof topbarEl.animate === "function") {
          topbarEl.animate(
            [
              { transform: "translate3d(0, -10px, 0)", opacity: 0 },
              { transform: "translate3d(0, 0, 0)", opacity: 1 },
            ],
            { duration: 220, easing: enterEase }
          );
        }
        if (dockEl && typeof dockEl.animate === "function") {
          dockEl.animate(
            [
              { transform: "translate3d(0, 14px, 0)", opacity: 0 },
              { transform: "translate3d(0, 0, 0)", opacity: 1 },
            ],
            { duration: 240, easing: enterEase }
          );
        }
      }
    }
  }, [
    activeOffsetRef,
    applyStripPosition,
    backdropRef,
    desiredColRef,
    dockRef,
    findOffsetForDesiredCol,
    initialFrameId,
    initialSlotNumber,
    loupeOverlayRef,
    magVerticalTrackRef,
    onFocusChange,
    originRect,
    setActiveOffset,
    stripIndex,
    strips,
    topbarRef,
    verticalTrackRef,
    viewportRef,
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
      if (wheelAccumRef.current.timer !== null) window.clearTimeout(wheelAccumRef.current.timer);
      if (abTimerRef.current !== null) window.clearTimeout(abTimerRef.current);
      if (closeFallbackTimerRef.current !== null) window.clearTimeout(closeFallbackTimerRef.current);
    };
  }, [activeOffsetRef, applyStripPosition, desiredColRef, findOffsetForDesiredCol, stripIndex, strips]);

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
        { duration: 200, easing: exitEase, fill: "forwards" }
      );
    }
    if (topbarEl && typeof topbarEl.animate === "function") {
      topbarEl.animate(
        [
          { transform: "translate3d(0, 0, 0)", opacity: 1 },
          { transform: "translate3d(0, -8px, 0)", opacity: 0 },
        ],
        { duration: 180, easing: exitEase, fill: "forwards" }
      );
    }
    if (dockEl && typeof dockEl.animate === "function") {
      dockEl.animate(
        [
          { transform: "translate3d(0, 0, 0)", opacity: 1 },
          { transform: "translate3d(0, 10px, 0)", opacity: 0 },
        ],
        { duration: 180, easing: exitEase, fill: "forwards" }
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
        { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.88)`, opacity: 0 },
      ],
      { duration: 220, easing: exitEase, fill: "forwards" }
    );
    viewportEl.animate([{ filter: "blur(0px)" }, { filter: "blur(1.6px)" }], {
      duration: 160,
      easing: "ease-out",
      fill: "forwards",
    });
    viewportAnim.onfinish = finish;
    viewportAnim.oncancel = finish;
    closeFallbackTimerRef.current = window.setTimeout(finish, 260);
  }, [activeOffsetRef, activeStripSlots, backdropRef, dockRef, getSlotRect, loupeOverlayRef, onClose, topbarRef, viewportRef]);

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
  }, [magVerticalTrackRef, stripIndex, verticalTrackRef]);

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
    onOpenInspectLayer,
    onSetComparingAB,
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
    onOpenInspectLayer,
    onSetComparingAB,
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
        deps.onSetComparingAB(false);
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
            gestureDepsRef.current.onSetComparingAB(true);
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
            deps.onOpenInspectLayer();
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

      if (dist >= 6) deps.clearAbTimer();

      if (state.mode === "none") {
        if (dist < 9) return;
        deps.onSetComparingAB(false);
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
        if (rawU < 0) dragU = rubberBand(rawU, 0.35, 0.8);
        else if (rawU > maxU) dragU = maxU + rubberBand(rawU - maxU, 0.35, 0.8);
        state.dragU = dragU;

        if (horizRafRef.current === null) {
          horizRafRef.current = requestAnimationFrame(deps.applyHorizontalDrag);
        }
      }
    };

    const onTouchEnd = () => {
      const deps = gestureDepsRef.current;
      deps.clearAbTimer();
      deps.onSetComparingAB(false);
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
        if (nextOffset !== activeOffsetRef.current) playMechanicalSound("detent");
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
            if (deps.canInspectActiveFrame) deps.onOpenInspectLayer();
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
  }, [activeOffsetRef, desiredColRef, magVerticalTrackRef, verticalTrackRef, viewportRef]);

  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const delta =
      Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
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

  return {
    abTimerRef,
    abTriggeredDuringPressRef,
    clearAbTimer,
    findOffsetForDesiredCol,
    snapToSlotOffset,
    handleAnimatedClose,
    handleViewportWheel,
  };
}
