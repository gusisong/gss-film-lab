import { RefObject, useEffect, useRef } from "react";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface UsePinchHierarchyOptions {
  targetRef: RefObject<HTMLElement | null>;
  enabled?: boolean;
  pinchInRatio?: number;
  pinchOutRatio?: number;
  onPinchIn?: () => void;
  onPinchOut?: () => void;
}

/**
 * Pure two-finger pinch spatial hierarchy detector (no React setState during move).
 * Fires once per pinch session when distance ratio crosses <0.78 (in) or >1.28 (out).
 */
export function usePinchHierarchy({
  targetRef,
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

    const getTouchDist = (e: TouchEvent): number => {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      return Math.hypot(dx, dy);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        startDist = getTouchDist(e);
        triggered = false;
      } else if (e.touches.length < 2) {
        startDist = 0;
        triggered = false;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || startDist <= 10 || triggered) return;
      const ratio = getTouchDist(e) / startDist;
      if (ratio < pinchInRatio && onPinchInRef.current) {
        triggered = true;
        if (e.cancelable) e.preventDefault();
        playMechanicalSound("detent");
        onPinchInRef.current();
      } else if (ratio > pinchOutRatio && onPinchOutRef.current) {
        triggered = true;
        if (e.cancelable) e.preventDefault();
        playMechanicalSound("detent");
        onPinchOutRef.current();
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        startDist = 0;
        triggered = false;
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
  }, [enabled, pinchInRatio, pinchOutRatio, targetRef]);
}
