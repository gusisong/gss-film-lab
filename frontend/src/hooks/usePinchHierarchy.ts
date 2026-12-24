import { RefObject, useEffect, useRef } from "react";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { prefersReducedMotion, rubberBand } from "../utils/motionPhysics";

interface UsePinchHierarchyOptions {
  targetRef: RefObject<HTMLElement | null>;
  feedbackRef?: RefObject<HTMLElement | null>;
  enabled?: boolean;
  pinchInRatio?: number;
  pinchOutRatio?: number;
  onPinchIn?: () => void;
  onPinchOut?: () => void;
}

/**
 * Pure two-finger pinch spatial hierarchy detector (no React setState during move).
 * Provides live GPU rubber-band scale feedback before crossing threshold (<0.78 / >1.28).
 */
export function usePinchHierarchy({
  targetRef,
  feedbackRef,
  enabled = true,
  pinchInRatio = 0.78,
  pinchOutRatio = 1.28,
  onPinchIn,
  onPinchOut,
}: UsePinchHierarchyOptions): void {
  const onPinchInRef = useRef(onPinchIn);
  const onPinchOutRef = useRef(onPinchOut);
  onPinchInRef.current = onPinchIn;
  onPinchOutRef.current = onPinchOut;

  useEffect(() => {
    if (!enabled) return;
    const el = targetRef.current;
    if (!el) return;

    let startDist = 0;
    let triggered = false;
    let activeScale = 1;
    let rafId: number | null = null;
    let resetTimer: number | null = null;

    const getFeedbackEl = () => feedbackRef?.current ?? targetRef.current;

    const clearResetTimer = () => {
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
      }
    };

    const getTouchDist = (e: TouchEvent): number => {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      return Math.hypot(dx, dy);
    };

    const applyScale = () => {
      rafId = null;
      const fb = getFeedbackEl();
      if (!fb) return;
      fb.style.transition = "none";
      fb.style.willChange = "transform";
      fb.style.transform = `scale(${activeScale.toFixed(4)})`;
    };

    const restoreFeedback = (animate: boolean) => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      const fb = getFeedbackEl();
      activeScale = 1;
      if (!fb || !fb.style.transform) return;
      if (!animate || prefersReducedMotion()) {
        fb.style.transform = "";
        fb.style.transition = "";
        fb.style.willChange = "";
        return;
      }
      fb.style.transition = "transform 220ms cubic-bezier(0.22, 1.03, 0.36, 1)";
      fb.style.transform = "scale(1)";
      clearResetTimer();
      resetTimer = window.setTimeout(() => {
        resetTimer = null;
        const cur = getFeedbackEl();
        if (cur) {
          cur.style.transform = "";
          cur.style.transition = "";
          cur.style.willChange = "";
        }
      }, 235);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        clearResetTimer();
        startDist = getTouchDist(e);
        triggered = false;
        activeScale = 1;
      } else if (e.touches.length < 2) {
        startDist = 0;
        triggered = false;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || startDist <= 10 || triggered) return;
      const ratio = getTouchDist(e) / startDist;

      const allowIn = Boolean(onPinchInRef.current);
      const allowOut = Boolean(onPinchOutRef.current);
      if (!prefersReducedMotion() && ((ratio < 1 && allowIn) || (ratio > 1 && allowOut))) {
        if (e.cancelable) e.preventDefault();
        activeScale = 1 + rubberBand(ratio - 1, 0.07, 0.28);
        if (rafId === null) {
          rafId = requestAnimationFrame(applyScale);
        }
      }

      if (ratio < pinchInRatio && onPinchInRef.current) {
        triggered = true;
        if (e.cancelable) e.preventDefault();
        restoreFeedback(false);
        playMechanicalSound("detent");
        onPinchInRef.current();
      } else if (ratio > pinchOutRatio && onPinchOutRef.current) {
        triggered = true;
        if (e.cancelable) e.preventDefault();
        restoreFeedback(false);
        playMechanicalSound("detent");
        onPinchOutRef.current();
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        if (startDist > 0 && !triggered) {
          restoreFeedback(true);
        }
        startDist = 0;
        triggered = false;
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      clearResetTimer();
      restoreFeedback(false);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [enabled, feedbackRef, pinchInRatio, pinchOutRatio, targetRef]);
}
