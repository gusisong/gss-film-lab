import { RefObject, useEffect } from "react";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { computeReleaseVelocity, prefersReducedMotion } from "../utils/motionPhysics";

interface UseWorkspaceSwipeGesturesOptions {
  workspaceRef: RefObject<HTMLElement | null>;
  overlayOpenRef: RefObject<boolean>;
  onBackRef: RefObject<() => void>;
}

/**
 * Arbitrates horizontal edge-back swipe gesture in the single-surface PrintFile workspace:
 * - Left edge (<= 28px) swipe right exits roll back to Dry Cabinet with 1:1 tracking.
 */
export function useWorkspaceSwipeGestures({
  workspaceRef,
  overlayOpenRef,
  onBackRef,
}: UseWorkspaceSwipeGesturesOptions): void {
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;

    let startX = 0;
    let startY = 0;
    let mode: "none" | "edge_back" | "ignore" = "none";
    let latestDx = 0;
    let rafId: number | null = null;
    let settleTimer: number | null = null;
    let samples: Array<{ v: number; t: number }> = [];

    const clearSettle = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    const applyVisual = () => {
      rafId = null;
      const wsEl = workspaceRef.current;
      if (mode === "edge_back" && wsEl) {
        wsEl.style.transform = `translate3d(${Math.max(0, latestDx).toFixed(2)}px, 0, 0)`;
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
      samples = [{ v: t.clientX, t: performance.now() }];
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
        if (startX <= 28 && dx > 0) {
          mode = "edge_back";
        } else {
          mode = "ignore";
          return;
        }

        if (workspaceRef.current) {
          workspaceRef.current.style.transition = "none";
          workspaceRef.current.style.willChange = "transform";
        }
      }

      if (e.cancelable) e.preventDefault();
      latestDx = dx;
      samples.push({ v: t.clientX, t: performance.now() });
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
      if (curMode !== "edge_back") return;

      const vx = computeReleaseVelocity(samples);
      const wsEl = workspaceRef.current;
      const shouldExit = latestDx > 84 || vx > 0.5;

      if (shouldExit) {
        playMechanicalSound("detent");
        if (wsEl && !prefersReducedMotion()) {
          wsEl.style.transition =
            "transform 200ms cubic-bezier(0.2, 0, 0, 1), opacity 180ms ease-out";
          wsEl.style.transform = "translate3d(100%, 0, 0)";
          wsEl.style.opacity = "0";
          clearSettle();
          settleTimer = window.setTimeout(() => {
            onBackRef.current();
          }, 190);
          return;
        }
        if (wsEl) {
          wsEl.style.transform = "";
          wsEl.style.transition = "";
          wsEl.style.willChange = "";
        }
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
  }, [onBackRef, overlayOpenRef, workspaceRef]);
}
