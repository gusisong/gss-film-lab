import { RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import {
  computeReleaseVelocity,
  prefersReducedMotion,
  rubberBand,
  sampleInertiaPan2D,
  sampleSpring1D,
} from "../utils/motionPhysics";

export interface ZoomPanTransformState {
  scale: number;
  panX: number;
  panY: number;
}

interface UseZoomPanLightboxOptions {
  enabled?: boolean;
  viewportRef: RefObject<HTMLElement | null>;
  targetRef: RefObject<HTMLElement | null>;
  swipeTrackRef?: RefObject<HTMLElement | null>;
  swipeSlideGapPx?: number;
  backdropRef?: RefObject<HTMLElement | null>;
  minScale?: number;
  maxScale?: number;
  zoomSteps?: readonly number[];
  canSwipePrev?: boolean;
  canSwipeNext?: boolean;
  enablePullDismiss?: boolean;
  enableOpticalBlurPulse?: boolean;
  resetKey?: string | number;
  getBaseSize?: () => { w: number; h: number } | null;
  getSettledScale?: () => number;
  onCaptureBaseSize?: () => void;
  onScaleChange?: (scale: number) => void;
  onZoomSettled?: (scale: number) => void;
  onSingleTap?: () => void;
  onSwipePrev?: () => void;
  onSwipeNext?: () => void;
  onPullDismiss?: () => void;
}

const DEFAULT_ZOOM_STEPS = [2.4] as const;
const DOUBLE_TAP_WINDOW_MS = 230;
const DOUBLE_TAP_DIST_PX = 28;
const DEADZONE_PX = 8;
const PAN_EDGE_RUBBER_LIMIT = 64;
const PAN_EDGE_RUBBER_K = 140;
const SWIPE_COMMIT_DIST_PX = 48;
const SWIPE_COMMIT_VEL_PX_MS = 0.38;
const DISMISS_COMMIT_DIST_PX = 76;
const DISMISS_COMMIT_VEL_PX_MS = 0.42;

/**
 * Unified native-grade zoom / pan / swipe / pull-to-dismiss gesture engine for lightboxes.
 * - Live focal-point 2-finger pinch with symmetric rubber-band scale bounds.
 * - Seamless 2-finger -> 1-finger handoff into inertial pan without jumps.
 * - dt-normalized 120Hz pan inertia & rubber-band edge spring-back.
 * - Two-phase smooth double-tap zoom (GPU transform first, then onZoomSettled for Retina resample).
 * - Desktop mouse drag, double-click zoom, and ctrl+wheel / pinch-trackpad zoom.
 */
export function useZoomPanLightbox({
  enabled = true,
  viewportRef,
  targetRef,
  swipeTrackRef,
  swipeSlideGapPx = 24,
  backdropRef,
  minScale = 1,
  maxScale = 8,
  zoomSteps = DEFAULT_ZOOM_STEPS,
  canSwipePrev = false,
  canSwipeNext = false,
  enablePullDismiss = false,
  enableOpticalBlurPulse = false,
  resetKey,
  getBaseSize,
  getSettledScale,
  onCaptureBaseSize,
  onScaleChange,
  onZoomSettled,
  onSingleTap,
  onSwipePrev,
  onSwipeNext,
  onPullDismiss,
}: UseZoomPanLightboxOptions): {
  getTransformState: () => ZoomPanTransformState;
  resetTransform: (animate?: boolean) => void;
  syncTargetTransform: () => void;
  animateSwipeBy: (
    dir: "prev" | "next",
    onCommit: () => void,
    releaseVx?: number,
    startTx?: number
  ) => void;
} {
  const scaleRef = useRef(minScale);
  const panXRef = useRef(0);
  const panYRef = useRef(0);
  const animRafRef = useRef<number | null>(null);
  const panAnimRef = useRef<Animation | null>(null);
  const trackAnimRef = useRef<Animation | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const navTimerRef = useRef<number | null>(null);
  const swipeCommitTimerRef = useRef<number | null>(null);
  const pendingSwipeCommitRef = useRef<(() => void) | null>(null);

  const optsRef = useRef({
    minScale,
    maxScale,
    zoomSteps,
    swipeSlideGapPx,
    canSwipePrev,
    canSwipeNext,
    enablePullDismiss,
    enableOpticalBlurPulse,
    getBaseSize,
    getSettledScale,
    onCaptureBaseSize,
    onScaleChange,
    onZoomSettled,
    onSingleTap,
    onSwipePrev,
    onSwipeNext,
    onPullDismiss,
  });
  optsRef.current = {
    minScale,
    maxScale,
    zoomSteps,
    swipeSlideGapPx,
    canSwipePrev,
    canSwipeNext,
    enablePullDismiss,
    enableOpticalBlurPulse,
    getBaseSize,
    getSettledScale,
    onCaptureBaseSize,
    onScaleChange,
    onZoomSettled,
    onSingleTap,
    onSwipePrev,
    onSwipeNext,
    onPullDismiss,
  };

  const cancelTrackAnim = useCallback(() => {
    if (trackAnimRef.current) {
      trackAnimRef.current.cancel();
      trackAnimRef.current = null;
    }
  }, []);

  const cancelPanAnimAndSync = useCallback(() => {
    const anim = panAnimRef.current;
    const el = targetRef.current;
    if (!anim) return;
    if (el && typeof DOMMatrixReadOnly !== "undefined") {
      const t = getComputedStyle(el).transform;
      if (t && t !== "none") {
        const m = new DOMMatrixReadOnly(t);
        panXRef.current = m.m41;
        panYRef.current = m.m42;
      }
      const settled = Math.max(1, optsRef.current.getSettledScale?.() ?? 1);
      const relScale = scaleRef.current / settled;
      el.style.transition = "none";
      el.style.transform = `translate3d(${panXRef.current.toFixed(2)}px, ${panYRef.current.toFixed(2)}px, 0) scale(${relScale.toFixed(4)})`;
    }
    anim.cancel();
    panAnimRef.current = null;
  }, [targetRef]);

  const clearTimers = useCallback(() => {
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    cancelPanAnimAndSync();
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (navTimerRef.current !== null) {
      window.clearTimeout(navTimerRef.current);
      navTimerRef.current = null;
    }
  }, [cancelPanAnimAndSync]);

  const clearSwipeCommit = useCallback(() => {
    if (swipeCommitTimerRef.current !== null) {
      window.clearTimeout(swipeCommitTimerRef.current);
      swipeCommitTimerRef.current = null;
    }
    pendingSwipeCommitRef.current = null;
  }, []);

  const flushPendingSwipeCommit = useCallback(() => {
    const fn = pendingSwipeCommitRef.current;
    if (swipeCommitTimerRef.current !== null) {
      window.clearTimeout(swipeCommitTimerRef.current);
      swipeCommitTimerRef.current = null;
    }
    pendingSwipeCommitRef.current = null;
    if (fn) fn();
  }, []);

  const getPanBounds = useCallback((totalScale: number) => {
    const vp = viewportRef.current;
    const el = targetRef.current;
    if (!vp || !el || totalScale <= 1.001) {
      return { maxX: 0, maxY: 0 };
    }
    const vpRect = vp.getBoundingClientRect();
    const settled = Math.max(1, optsRef.current.getSettledScale?.() ?? 1);
    const base = optsRef.current.getBaseSize?.() ?? null;
    const baseW = base?.w ?? el.offsetWidth / settled;
    const baseH = base?.h ?? el.offsetHeight / settled;
    return {
      maxX: Math.max(0, (baseW * totalScale - vpRect.width) / 2 + 24),
      maxY: Math.max(0, (baseH * totalScale - vpRect.height) / 2 + 24),
    };
  }, [targetRef, viewportRef]);

  const clampPan = useCallback(
    (x: number, y: number, totalScale: number) => {
      const { maxX, maxY } = getPanBounds(totalScale);
      return {
        x: Math.max(-maxX, Math.min(maxX, x)),
        y: Math.max(-maxY, Math.min(maxY, y)),
      };
    },
    [getPanBounds]
  );

  const rubberPan = useCallback(
    (x: number, y: number, totalScale: number) => {
      const { maxX, maxY } = getPanBounds(totalScale);
      const rx =
        x > maxX
          ? maxX + rubberBand(x - maxX, PAN_EDGE_RUBBER_LIMIT, PAN_EDGE_RUBBER_K)
          : x < -maxX
            ? -maxX + rubberBand(x + maxX, PAN_EDGE_RUBBER_LIMIT, PAN_EDGE_RUBBER_K)
            : x;
      const ry =
        y > maxY
          ? maxY + rubberBand(y - maxY, PAN_EDGE_RUBBER_LIMIT, PAN_EDGE_RUBBER_K)
          : y < -maxY
            ? -maxY + rubberBand(y + maxY, PAN_EDGE_RUBBER_LIMIT, PAN_EDGE_RUBBER_K)
            : y;
      return { x: rx, y: ry };
    },
    [getPanBounds]
  );

  const writeTransform = useCallback(
    (
      x: number,
      y: number,
      totalScale: number,
      animateMs = 0,
      easing = "cubic-bezier(0.22, 1, 0.36, 1)"
    ) => {
      const el = targetRef.current;
      if (!el) return;
      const settled = Math.max(1, optsRef.current.getSettledScale?.() ?? 1);
      const relScale = totalScale / settled;
      el.style.transition =
        animateMs > 0 && !prefersReducedMotion()
          ? `transform ${animateMs}ms ${easing}`
          : "none";
      el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${relScale.toFixed(4)})`;
    },
    [targetRef]
  );

  const writeBackdropOpacity = useCallback(
    (opacity: number | null, animateMs = 0) => {
      const bd = backdropRef?.current;
      if (!bd) return;
      if (opacity === null) {
        bd.style.transition = "";
        bd.style.opacity = "";
        return;
      }
      bd.style.animation = "none";
      bd.style.transition =
        animateMs > 0 && !prefersReducedMotion()
          ? `opacity ${animateMs}ms ease-out`
          : "none";
      bd.style.opacity = opacity.toFixed(3);
    },
    [backdropRef]
  );

  const writeTrackTransform = useCallback(
    (
      tx: number,
      animateMs = 0,
      easing = "cubic-bezier(0.22, 1, 0.36, 1)"
    ) => {
      const track = swipeTrackRef?.current;
      if (!track) {
        writeTransform(tx, 0, optsRef.current.minScale, animateMs, easing);
        return;
      }
      track.style.transition =
        animateMs > 0 && !prefersReducedMotion()
          ? `transform ${animateMs}ms ${easing}`
          : "none";
      track.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0)`;
    },
    [swipeTrackRef, writeTransform]
  );

  const runTrackSpring = useCallback(
    (
      fromX: number,
      toX: number,
      velocityPxMs: number,
      stiffness = 380,
      damping = 38,
      maxDurationMs = 280
    ): number => {
      const track = swipeTrackRef?.current;
      if (!track || prefersReducedMotion() || typeof track.animate !== "function") {
        writeTrackTransform(toX, prefersReducedMotion() ? 0 : 220);
        return prefersReducedMotion() ? 0 : 220;
      }
      cancelTrackAnim();
      const { values, durationMs } = sampleSpring1D({
        from: fromX,
        to: toX,
        velocity: velocityPxMs,
        stiffness,
        damping,
        maxDurationMs,
        samples: 20,
      });
      track.style.transition = "none";
      track.style.transform = `translate3d(${toX.toFixed(2)}px, 0, 0)`;
      const anim = track.animate(
        values.map((x) => ({ transform: `translate3d(${x.toFixed(2)}px, 0, 0)` })),
        { duration: durationMs, easing: "linear" }
      );
      trackAnimRef.current = anim;
      const clear = () => {
        if (trackAnimRef.current === anim) trackAnimRef.current = null;
      };
      anim.onfinish = clear;
      anim.oncancel = clear;
      return durationMs;
    },
    [cancelTrackAnim, swipeTrackRef, writeTrackTransform]
  );

  const animateSwipeBy = useCallback(
    (dir: "prev" | "next", onCommit: () => void, releaseVx = 0, startTx = 0) => {
      const track = swipeTrackRef?.current;
      if (!track || prefersReducedMotion()) {
        onCommit();
        return;
      }
      if (pendingSwipeCommitRef.current) {
        flushPendingSwipeCommit();
      }
      clearTimers();
      const stride =
        (viewportRef.current?.clientWidth || window.innerWidth || 390) +
        optsRef.current.swipeSlideGapPx;
      const destX = dir === "prev" ? stride : -stride;
      pendingSwipeCommitRef.current = onCommit;
      const durationMs = runTrackSpring(startTx, destX, releaseVx, 360, 38, 280);
      swipeCommitTimerRef.current = window.setTimeout(() => {
        swipeCommitTimerRef.current = null;
        const fn = pendingSwipeCommitRef.current;
        pendingSwipeCommitRef.current = null;
        fn?.();
      }, durationMs + 6);
    },
    [clearTimers, flushPendingSwipeCommit, runTrackSpring, swipeTrackRef, viewportRef]
  );

  const syncTargetTransform = useCallback(() => {
    writeTransform(panXRef.current, panYRef.current, scaleRef.current, 0);
  }, [writeTransform]);

  const resetTransform = useCallback(
    (animate = false) => {
      clearTimers();
      clearSwipeCommit();
      scaleRef.current = optsRef.current.minScale;
      panXRef.current = 0;
      panYRef.current = 0;
      writeTransform(0, 0, optsRef.current.minScale, animate ? 240 : 0);
      if (swipeTrackRef?.current) {
        writeTrackTransform(0, animate ? 240 : 0);
      }
      writeBackdropOpacity(null);
      optsRef.current.onScaleChange?.(optsRef.current.minScale);
      optsRef.current.onZoomSettled?.(optsRef.current.minScale);
    },
    [clearSwipeCommit, clearTimers, swipeTrackRef, writeBackdropOpacity, writeTrackTransform, writeTransform]
  );

  const getTransformState = useCallback(
    (): ZoomPanTransformState => ({
      scale: scaleRef.current,
      panX: panXRef.current,
      panY: panYRef.current,
    }),
    []
  );

  const performDoubleTapZoom = useCallback(
    (clientX: number, clientY: number) => {
      const vp = viewportRef.current;
      if (!vp) return;
      clearTimers();
      const {
        minScale: minS,
        maxScale: maxS,
        zoomSteps: steps,
        onCaptureBaseSize: capture,
        onScaleChange: emitScale,
        onZoomSettled: emitSettled,
      } = optsRef.current;
      capture?.();

      const curS = scaleRef.current;
      const lastStep = steps[steps.length - 1] ?? 2.4;
      let nextS: number;
      if (curS >= lastStep - 0.5) {
        nextS = minS;
      } else {
        nextS = steps.find((s) => s > curS + 0.15) ?? lastStep;
        nextS = Math.min(maxS, nextS);
      }

      if (nextS <= minS + 0.01) {
        scaleRef.current = minS;
        panXRef.current = 0;
        panYRef.current = 0;
        writeTransform(0, 0, minS, 260);
        emitScale?.(minS);
        if (prefersReducedMotion()) {
          emitSettled?.(minS);
        } else {
          settleTimerRef.current = window.setTimeout(() => {
            settleTimerRef.current = null;
            emitSettled?.(minS);
          }, 270);
        }
        return;
      }

      const r = vp.getBoundingClientRect();
      const cx = clientX - (r.left + r.width / 2);
      const cy = clientY - (r.top + r.height / 2);
      const k = nextS / Math.max(0.5, curS);
      const rawX = cx - (cx - panXRef.current) * k;
      const rawY = cy - (cy - panYRef.current) * k;
      const clamped = clampPan(rawX, rawY, nextS);

      scaleRef.current = nextS;
      panXRef.current = clamped.x;
      panYRef.current = clamped.y;
      writeTransform(clamped.x, clamped.y, nextS, 260);
      emitScale?.(nextS);

      const el = targetRef.current;
      if (
        optsRef.current.enableOpticalBlurPulse &&
        !prefersReducedMotion() &&
        el &&
        typeof el.animate === "function"
      ) {
        el.animate(
          [
            { filter: "blur(0px)" },
            { filter: "blur(1.3px)", offset: 0.42 },
            { filter: "blur(0px)" },
          ],
          { duration: 140, easing: "ease-out" }
        );
      }

      if (prefersReducedMotion()) {
        emitSettled?.(nextS);
      } else {
        settleTimerRef.current = window.setTimeout(() => {
          settleTimerRef.current = null;
          emitSettled?.(nextS);
        }, 270);
      }
    },
    [clampPan, clearTimers, viewportRef, writeTransform]
  );

  // Reset synchronously before paint when resetKey changes (prevents 1-frame track jump)
  const prevResetKeyRef = useRef<string | number | undefined>(resetKey);
  useLayoutEffect(() => {
    if (prevResetKeyRef.current === resetKey) return;
    prevResetKeyRef.current = resetKey;
    clearTimers();
    clearSwipeCommit();
    cancelTrackAnim();
    scaleRef.current = optsRef.current.minScale;
    panXRef.current = 0;
    panYRef.current = 0;
    if (swipeTrackRef?.current) {
      writeTrackTransform(0, 0);
    }
    writeTransform(0, 0, optsRef.current.minScale, 0);
    writeBackdropOpacity(null);
    optsRef.current.onScaleChange?.(optsRef.current.minScale);
    optsRef.current.onZoomSettled?.(optsRef.current.minScale);
  }, [cancelTrackAnim, clearSwipeCommit, clearTimers, resetKey, swipeTrackRef, writeBackdropOpacity, writeTrackTransform, writeTransform]);

  useEffect(() => {
    if (!enabled) return;
    const vp = viewportRef.current;
    if (!vp) return;

    let mode: "none" | "pinch" | "pan" | "swipe_frame" | "pull_exit" = "none";
    let startX = 0;
    let startY = 0;
    let latestDx = 0;
    let latestDy = 0;
    let startPanX = 0;
    let startPanY = 0;
    let startScale = 1;
    let startPinchDist = 1;
    let startPinchMidX = 0;
    let startPinchMidY = 0;
    let lastTapInfo: { x: number; y: number; t: number } | null = null;
    let singleTapTimer: number | null = null;
    let rafId: number | null = null;
    let pendingRender: (() => void) | null = null;
    let samplesX: Array<{ v: number; t: number }> = [];
    let samplesY: Array<{ v: number; t: number }> = [];
    let mouseDrag: {
      x: number;
      y: number;
      startPanX: number;
      startPanY: number;
      moved: boolean;
    } | null = null;
    let wheelSettleTimer: number | null = null;

    const clearSingleTap = () => {
      if (singleTapTimer !== null) {
        window.clearTimeout(singleTapTimer);
        singleTapTimer = null;
      }
    };

    const scheduleRender = (fn: () => void) => {
      pendingRender = fn;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const job = pendingRender;
        pendingRender = null;
        job?.();
      });
    };

    const flushPendingRender = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      pendingRender = null;
    };

    const handleTapCommit = (tapX: number, tapY: number) => {
      const now = performance.now();
      if (
        lastTapInfo &&
        now - lastTapInfo.t < DOUBLE_TAP_WINDOW_MS &&
        Math.hypot(tapX - lastTapInfo.x, tapY - lastTapInfo.y) < DOUBLE_TAP_DIST_PX
      ) {
        lastTapInfo = null;
        clearSingleTap();
        performDoubleTapZoom(tapX, tapY);
        return;
      }
      lastTapInfo = { x: tapX, y: tapY, t: now };
      clearSingleTap();
      singleTapTimer = window.setTimeout(() => {
        singleTapTimer = null;
        lastTapInfo = null;
        optsRef.current.onSingleTap?.();
      }, DOUBLE_TAP_WINDOW_MS + 10);
    };

    const settlePinch = () => {
      const { minScale: minS, maxScale: maxS, onScaleChange: emitScale, onZoomSettled: emitSettled } =
        optsRef.current;
      const raw = scaleRef.current;
      const clampedScale = raw <= minS + 0.03 ? minS : Math.min(maxS, raw);
      const changed = Math.abs(clampedScale - raw) > 0.001;
      scaleRef.current = clampedScale;

      if (clampedScale <= minS + 0.001) {
        panXRef.current = 0;
        panYRef.current = 0;
        writeTransform(0, 0, minS, changed ? 220 : 0);
      } else {
        const clamped = clampPan(panXRef.current, panYRef.current, clampedScale);
        const needSpring =
          changed ||
          Math.abs(clamped.x - panXRef.current) > 0.5 ||
          Math.abs(clamped.y - panYRef.current) > 0.5;
        panXRef.current = clamped.x;
        panYRef.current = clamped.y;
        writeTransform(clamped.x, clamped.y, clampedScale, needSpring ? 220 : 0);
      }

      emitScale?.(clampedScale);
      if (prefersReducedMotion()) {
        emitSettled?.(clampedScale);
      } else {
        settleTimerRef.current = window.setTimeout(() => {
          settleTimerRef.current = null;
          emitSettled?.(clampedScale);
        }, changed ? 230 : 20);
      }
    };

    const startPanInertia = (vxMs: number, vyMs: number) => {
      const speed = Math.hypot(vxMs, vyMs);
      const curScale = scaleRef.current;
      const clamped = clampPan(panXRef.current, panYRef.current, curScale);
      const outAtRelease =
        Math.abs(clamped.x - panXRef.current) > 0.5 ||
        Math.abs(clamped.y - panYRef.current) > 0.5;
      const el = targetRef.current;

      if (
        (speed < 0.14 && !outAtRelease) ||
        prefersReducedMotion() ||
        !el ||
        typeof el.animate !== "function"
      ) {
        panXRef.current = clamped.x;
        panYRef.current = clamped.y;
        if (outAtRelease) {
          writeTransform(clamped.x, clamped.y, curScale, 260);
        }
        return;
      }

      const { maxX, maxY } = getPanBounds(curScale);
      const traj = sampleInertiaPan2D({
        startX: panXRef.current,
        startY: panYRef.current,
        vx: vxMs,
        vy: vyMs,
        maxX,
        maxY,
        rubberLimit: PAN_EDGE_RUBBER_LIMIT,
        rubberK: PAN_EDGE_RUBBER_K,
        maxDurationMs: 950,
        samples: 24,
      });

      const settled = Math.max(1, optsRef.current.getSettledScale?.() ?? 1);
      const relScale = curScale / settled;
      panXRef.current = traj.endX;
      panYRef.current = traj.endY;
      el.style.transition = "none";
      el.style.transform = `translate3d(${traj.endX.toFixed(2)}px, ${traj.endY.toFixed(2)}px, 0) scale(${relScale.toFixed(4)})`;

      const anim = el.animate(
        traj.points.map((p) => ({
          transform: `translate3d(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px, 0) scale(${relScale.toFixed(4)})`,
        })),
        { duration: traj.durationMs, easing: "linear" }
      );
      panAnimRef.current = anim;
      const clear = () => {
        if (panAnimRef.current === anim) panAnimRef.current = null;
      };
      anim.onfinish = clear;
      anim.oncancel = clear;
    };

    const initPinch = (t0: Touch, t1: Touch) => {
      const r = vp.getBoundingClientRect();
      startPinchDist = Math.max(10, Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY));
      startScale = scaleRef.current;
      startPanX = panXRef.current;
      startPanY = panYRef.current;
      startPinchMidX = (t0.clientX + t1.clientX) / 2 - (r.left + r.width / 2);
      startPinchMidY = (t0.clientY + t1.clientY) / 2 - (r.top + r.height / 2);
      mode = "pinch";
    };

    const onTouchStart = (e: TouchEvent) => {
      if (pendingSwipeCommitRef.current) {
        flushPendingSwipeCommit();
      }
      if (e.touches.length === 2) {
        clearTimers();
        clearSingleTap();
        optsRef.current.onCaptureBaseSize?.();
        initPinch(e.touches[0], e.touches[1]);
        return;
      }
      if (e.touches.length !== 1) return;
      clearTimers();
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      latestDx = 0;
      latestDy = 0;
      startPanX = panXRef.current;
      startPanY = panYRef.current;
      const now = performance.now();
      samplesX = [{ v: t.clientX, t: now }];
      samplesY = [{ v: t.clientY, t: now }];
      mode = scaleRef.current > optsRef.current.minScale + 0.02 ? "pan" : "none";
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        if (mode !== "pinch") {
          clearTimers();
          clearSingleTap();
          optsRef.current.onCaptureBaseSize?.();
          initPinch(e.touches[0], e.touches[1]);
        }
        if (e.cancelable) e.preventDefault();
        const [t0, t1] = [e.touches[0], e.touches[1]];
        const r = vp.getBoundingClientRect();
        const dist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
        const curMidX = (t0.clientX + t1.clientX) / 2 - (r.left + r.width / 2);
        const curMidY = (t0.clientY + t1.clientY) / 2 - (r.top + r.height / 2);

        const { minScale: minS, maxScale: maxS, onScaleChange: emitScale } = optsRef.current;
        const rawScale = startScale * (dist / startPinchDist);
        let visualScale = rawScale;
        if (rawScale < minS) {
          visualScale = Math.max(0.82, minS - rubberBand(minS - rawScale, 0.18, 0.35));
        } else if (rawScale > maxS) {
          visualScale = maxS + rubberBand(rawScale - maxS, maxS * 0.15, maxS * 0.35);
        }

        const k = visualScale / Math.max(0.5, startScale);
        const rawX = curMidX - (startPinchMidX - startPanX) * k;
        const rawY = curMidY - (startPinchMidY - startPanY) * k;
        const visualPan =
          visualScale <= minS + 0.005
            ? { x: curMidX - startPinchMidX, y: curMidY - startPinchMidY }
            : rubberPan(rawX, rawY, visualScale);

        scaleRef.current = visualScale;
        panXRef.current = visualPan.x;
        panYRef.current = visualPan.y;
        emitScale?.(Math.max(minS, Math.min(maxS, visualScale)));
        scheduleRender(() => writeTransform(visualPan.x, visualPan.y, visualScale, 0));
        return;
      }

      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      latestDx = dx;
      latestDy = dy;
      const now = performance.now();
      samplesX.push({ v: t.clientX, t: now });
      samplesY.push({ v: t.clientY, t: now });
      if (samplesX.length > 5) samplesX.shift();
      if (samplesY.length > 5) samplesY.shift();

      if (mode === "pan") {
        if (e.cancelable) e.preventDefault();
        const curScale = scaleRef.current;
        const visual = rubberPan(startPanX + dx, startPanY + dy, curScale);
        panXRef.current = visual.x;
        panYRef.current = visual.y;
        scheduleRender(() => writeTransform(visual.x, visual.y, curScale, 0));
        return;
      }

      if (mode === "none") {
        if (Math.hypot(dx, dy) < DEADZONE_PX) return;
        clearSingleTap();
        const { enablePullDismiss: canPull, canSwipePrev: hasPrev, canSwipeNext: hasNext } =
          optsRef.current;
        if (canPull && dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.2) {
          mode = "pull_exit";
        } else if (Math.abs(dx) >= Math.abs(dy) * 0.9 && (hasPrev || hasNext)) {
          mode = "swipe_frame";
        } else if (canPull && dy > 0) {
          mode = "pull_exit";
        } else {
          mode = "swipe_frame";
        }
      }

      if (mode === "swipe_frame") {
        if (e.cancelable) e.preventDefault();
        const atEdge =
          (dx > 0 && !optsRef.current.canSwipePrev) ||
          (dx < 0 && !optsRef.current.canSwipeNext);
        const visualDx = atEdge ? rubberBand(dx, 72, 160) : dx;
        panXRef.current = visualDx;
        panYRef.current = 0;
        scheduleRender(() => writeTrackTransform(visualDx, 0));
      } else if (mode === "pull_exit") {
        if (e.cancelable) e.preventDefault();
        const clampedDy = Math.max(0, dy);
        const s = Math.max(0.86, 1 - clampedDy / 900);
        const opacity = Math.max(0.18, 1 - clampedDy / 420);
        panXRef.current = 0;
        panYRef.current = clampedDy;
        scaleRef.current = s;
        scheduleRender(() => {
          writeTransform(0, clampedDy, s, 0);
          writeBackdropOpacity(opacity, 0);
        });
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      flushPendingRender();

      // Seamless 2-finger -> 1-finger handoff without jumping!
      if (mode === "pinch" && e.touches.length === 1) {
        const { minScale: minS, maxScale: maxS, onScaleChange: emitScale } = optsRef.current;
        const clampedScale = Math.max(minS, Math.min(maxS, scaleRef.current));
        scaleRef.current = clampedScale;
        emitScale?.(clampedScale);
        if (clampedScale > minS + 0.02) {
          const t = e.touches[0];
          const clampedPan = clampPan(panXRef.current, panYRef.current, clampedScale);
          panXRef.current = clampedPan.x;
          panYRef.current = clampedPan.y;
          startX = t.clientX;
          startY = t.clientY;
          startPanX = clampedPan.x;
          startPanY = clampedPan.y;
          latestDx = 0;
          latestDy = 0;
          const now = performance.now();
          samplesX = [{ v: t.clientX, t: now }];
          samplesY = [{ v: t.clientY, t: now }];
          mode = "pan";
        }
        return;
      }

      if (mode === "pinch") {
        if (e.touches.length === 0) {
          mode = "none";
          settlePinch();
        }
        return;
      }

      if (e.touches.length > 0) return;
      const curMode = mode;
      mode = "none";

      if (curMode === "pan") {
        if (Math.hypot(latestDx, latestDy) < DEADZONE_PX) {
          handleTapCommit(startX, startY);
          return;
        }
        const vx = computeReleaseVelocity(samplesX);
        const vy = computeReleaseVelocity(samplesY);
        startPanInertia(vx, vy);
        return;
      }

      if (curMode === "swipe_frame") {
        const vx = computeReleaseVelocity(samplesX);
        const startTx = panXRef.current;
        const goPrev =
          (latestDx > SWIPE_COMMIT_DIST_PX || vx > SWIPE_COMMIT_VEL_PX_MS) &&
          optsRef.current.canSwipePrev;
        const goNext =
          (latestDx < -SWIPE_COMMIT_DIST_PX || vx < -SWIPE_COMMIT_VEL_PX_MS) &&
          optsRef.current.canSwipeNext;
        if (goPrev && optsRef.current.onSwipePrev) {
          animateSwipeBy("prev", optsRef.current.onSwipePrev, vx, startTx);
          return;
        }
        if (goNext && optsRef.current.onSwipeNext) {
          animateSwipeBy("next", optsRef.current.onSwipeNext, vx, startTx);
          return;
        }
        panXRef.current = 0;
        panYRef.current = 0;
        runTrackSpring(startTx, 0, vx, 420, 36, 260);
        return;
      }

      if (curMode === "pull_exit") {
        const vy = computeReleaseVelocity(samplesY);
        if (
          optsRef.current.enablePullDismiss &&
          optsRef.current.onPullDismiss &&
          (latestDy > DISMISS_COMMIT_DIST_PX || vy > DISMISS_COMMIT_VEL_PX_MS)
        ) {
          optsRef.current.onPullDismiss();
          return;
        }
        scaleRef.current = optsRef.current.minScale;
        panXRef.current = 0;
        panYRef.current = 0;
        writeTransform(0, 0, optsRef.current.minScale, 260);
        writeBackdropOpacity(null, 220);
        return;
      }

      if (curMode === "none") {
        handleTapCommit(startX, startY);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "touch" || e.button !== 0) return;
      clearTimers();
      mouseDrag = {
        x: e.clientX,
        y: e.clientY,
        startPanX: panXRef.current,
        startPanY: panYRef.current,
        moved: false,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch" || !mouseDrag) return;
      const dx = e.clientX - mouseDrag.x;
      const dy = e.clientY - mouseDrag.y;
      if (Math.hypot(dx, dy) > 5) mouseDrag.moved = true;
      if (scaleRef.current <= optsRef.current.minScale + 0.02) return;
      const clamped = clampPan(
        mouseDrag.startPanX + dx,
        mouseDrag.startPanY + dy,
        scaleRef.current
      );
      panXRef.current = clamped.x;
      panYRef.current = clamped.y;
      scheduleRender(() => writeTransform(clamped.x, clamped.y, scaleRef.current, 0));
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === "touch" || !mouseDrag) return;
      const moved = mouseDrag.moved;
      mouseDrag = null;
      if (!moved) {
        handleTapCommit(e.clientX, e.clientY);
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      mouseDrag = null;
    };

    const onWheel = (e: WheelEvent) => {
      const { minScale: minS, maxScale: maxS, onCaptureBaseSize: capture, onScaleChange: emitScale, onZoomSettled: emitSettled } =
        optsRef.current;
      const isZoomGesture = e.ctrlKey || e.metaKey;
      if (!isZoomGesture && scaleRef.current <= minS + 0.02) return;
      e.preventDefault();
      clearTimers();

      if (isZoomGesture) {
        capture?.();
        const r = vp.getBoundingClientRect();
        const cx = e.clientX - (r.left + r.width / 2);
        const cy = e.clientY - (r.top + r.height / 2);
        const curS = scaleRef.current;
        const factor = Math.exp(-e.deltaY * 0.008);
        const nextS = Math.max(minS, Math.min(maxS, curS * factor));
        const k = nextS / Math.max(0.5, curS);
        const nextPan =
          nextS <= minS + 0.01
            ? { x: 0, y: 0 }
            : clampPan(cx - (cx - panXRef.current) * k, cy - (cy - panYRef.current) * k, nextS);
        scaleRef.current = nextS;
        panXRef.current = nextPan.x;
        panYRef.current = nextPan.y;
        emitScale?.(nextS);
        writeTransform(nextPan.x, nextPan.y, nextS, 0);
        if (wheelSettleTimer !== null) window.clearTimeout(wheelSettleTimer);
        wheelSettleTimer = window.setTimeout(() => {
          wheelSettleTimer = null;
          emitSettled?.(scaleRef.current);
        }, 180);
      } else {
        const nextPan = clampPan(
          panXRef.current - e.deltaX,
          panYRef.current - e.deltaY,
          scaleRef.current
        );
        panXRef.current = nextPan.x;
        panYRef.current = nextPan.y;
        writeTransform(nextPan.x, nextPan.y, scaleRef.current, 0);
      }
    };

    vp.addEventListener("touchstart", onTouchStart, { passive: true });
    vp.addEventListener("touchmove", onTouchMove, { passive: false });
    vp.addEventListener("touchend", onTouchEnd, { passive: true });
    vp.addEventListener("touchcancel", onTouchEnd, { passive: true });
    vp.addEventListener("pointerdown", onPointerDown);
    vp.addEventListener("pointermove", onPointerMove);
    vp.addEventListener("pointerup", onPointerUp);
    vp.addEventListener("pointercancel", onPointerCancel);
    vp.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      clearSingleTap();
      flushPendingRender();
      clearTimers();
      clearSwipeCommit();
      if (wheelSettleTimer !== null) window.clearTimeout(wheelSettleTimer);
      vp.removeEventListener("touchstart", onTouchStart);
      vp.removeEventListener("touchmove", onTouchMove);
      vp.removeEventListener("touchend", onTouchEnd);
      vp.removeEventListener("touchcancel", onTouchEnd);
      vp.removeEventListener("pointerdown", onPointerDown);
      vp.removeEventListener("pointermove", onPointerMove);
      vp.removeEventListener("pointerup", onPointerUp);
      vp.removeEventListener("pointercancel", onPointerCancel);
      vp.removeEventListener("wheel", onWheel);
    };
  }, [
    animateSwipeBy,
    clampPan,
    clearSwipeCommit,
    clearTimers,
    enabled,
    flushPendingSwipeCommit,
    getPanBounds,
    performDoubleTapZoom,
    rubberPan,
    runTrackSpring,
    targetRef,
    viewportRef,
    writeBackdropOpacity,
    writeTrackTransform,
    writeTransform,
  ]);

  return { getTransformState, resetTransform, syncTargetTransform, animateSwipeBy };
}
