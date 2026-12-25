import { RefObject, useCallback, useEffect, useRef } from "react";
import {
  computeReleaseVelocity,
  computeVelocityExitDuration,
  prefersReducedMotion,
  rubberBand,
  sampleSpring1D,
} from "../utils/motionPhysics";

interface UseBottomDrawerDragOptions {
  open: boolean;
  sheetRef: RefObject<HTMLElement | null>;
  backdropRef?: RefObject<HTMLElement | null>;
  scrollRef?: RefObject<HTMLElement | null>;
  disabled?: boolean;
  onClose: () => void;
}

const DISMISS_DISTANCE_PX = 88;
const DISMISS_VELOCITY_PX_MS = 0.55;
const HANDLE_ZONE_PX = 44;
const DEADZONE_PX = 8;
const UPWARD_RUBBER_LIMIT_PX = 10;
const UPWARD_RUBBER_K = 48;

/**
 * Pure useRef + single rAF pull-down-to-dismiss gesture for bottom drawers.
 * - Activates on the top 44px handle zone or when scrollRef is scrolled to top (<= 0).
 * - Smoothly dims backdropRef in sync with drag distance.
 * - Uses velocity-inherited WAAPI spring-back (interruptible mid-flight) and velocity-aware exit.
 * - Exposes dismissAnimated() so backdrop clicks & Escape share the exact same exit motion.
 */
export function useBottomDrawerDrag({
  open,
  sheetRef,
  backdropRef,
  scrollRef,
  disabled = false,
  onClose,
}: UseBottomDrawerDragOptions): { dismissAnimated: () => void } {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const isDismissingRef = useRef(false);
  const dismissTimerRef = useRef<number | null>(null);
  const activeAnimRef = useRef<Animation | null>(null);

  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const dismissAnimated = useCallback(() => {
    if (disabledRef.current || isDismissingRef.current) return;
    const sheet = sheetRef.current;
    const backdrop = backdropRef?.current ?? null;
    if (activeAnimRef.current) {
      activeAnimRef.current.cancel();
      activeAnimRef.current = null;
    }
    if (!sheet || prefersReducedMotion()) {
      isDismissingRef.current = false;
      onCloseRef.current();
      return;
    }

    isDismissingRef.current = true;
    sheet.style.animation = "none";
    sheet.style.willChange = "transform";
    sheet.style.transition = "transform 220ms cubic-bezier(0.2, 0, 0, 1)";
    sheet.style.transform = "translate3d(0, 100%, 0)";

    if (backdrop) {
      backdrop.style.animation = "none";
      backdrop.style.transition = "opacity 200ms ease-out";
      backdrop.style.opacity = "0";
    }

    clearDismissTimer();
    dismissTimerRef.current = window.setTimeout(() => {
      dismissTimerRef.current = null;
      isDismissingRef.current = false;
      onCloseRef.current();
    }, 215);
  }, [backdropRef, clearDismissTimer, sheetRef]);

  useEffect(() => {
    if (!open) {
      isDismissingRef.current = false;
      if (activeAnimRef.current) {
        activeAnimRef.current.cancel();
        activeAnimRef.current = null;
      }
      clearDismissTimer();
      return;
    }
    isDismissingRef.current = false;

    const sheet = sheetRef.current;
    const backdrop = backdropRef?.current ?? null;
    if (sheet) {
      sheet.style.transform = "";
      sheet.style.transition = "";
      sheet.style.animation = "";
      sheet.style.willChange = "";
    }
    if (backdrop) {
      backdrop.style.opacity = "";
      backdrop.style.transition = "";
      backdrop.style.animation = "";
    }
    if (!sheet) return;

    let startX = 0;
    let startY = 0;
    let baseDy = 0;
    let lock: "none" | "drag" | "ignore" = "none";
    let latestDy = 0;
    let rafId: number | null = null;
    let settleTimer: number | null = null;
    let samples: Array<{ v: number; t: number }> = [];

    const clearSettle = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    const applyTransform = () => {
      rafId = null;
      const el = sheetRef.current;
      const bd = backdropRef?.current ?? null;
      if (el) {
        el.style.transform = `translate3d(0, ${latestDy.toFixed(2)}px, 0)`;
      }
      if (bd) {
        const opacity = latestDy <= 0 ? 1 : Math.max(0.08, 1 - latestDy / 360);
        bd.style.opacity = opacity.toFixed(3);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (disabledRef.current || isDismissingRef.current || e.touches.length !== 1) {
        lock = "ignore";
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-no-drawer-drag]")) {
        lock = "ignore";
        return;
      }

      // Catch a rebounding drawer smoothly mid-flight without visual snap.
      baseDy = 0;
      if (activeAnimRef.current) {
        if (typeof DOMMatrixReadOnly !== "undefined") {
          const t = getComputedStyle(sheet).transform;
          if (t && t !== "none") {
            baseDy = Math.max(0, new DOMMatrixReadOnly(t).m42);
          }
        }
        sheet.style.transition = "none";
        sheet.style.transform = `translate3d(0, ${baseDy.toFixed(2)}px, 0)`;
        activeAnimRef.current.cancel();
        activeAnimRef.current = null;
      }

      const touch = e.touches[0];
      const rect = sheet.getBoundingClientRect();
      const inHandleZone = touch.clientY - rect.top <= HANDLE_ZONE_PX;
      const scrollEl = scrollRef?.current;
      const atScrollTop = !scrollEl || scrollEl.scrollTop <= 0;
      if (!inHandleZone && !atScrollTop && baseDy <= 1) {
        lock = "ignore";
        return;
      }

      clearSettle();
      startX = touch.clientX;
      startY = touch.clientY;
      lock = baseDy > 1 ? "drag" : "none";
      latestDy = baseDy;
      samples = [{ v: touch.clientY, t: performance.now() }];
    };

    const onTouchMove = (e: TouchEvent) => {
      if (lock === "ignore" || disabledRef.current || isDismissingRef.current) return;
      if (e.touches.length !== 1) {
        if (lock === "drag") finishDrag();
        lock = "ignore";
        return;
      }

      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (lock === "none") {
        if (Math.hypot(dx, dy) < DEADZONE_PX) return;
        const scrollEl = scrollRef?.current;
        const rect = sheet.getBoundingClientRect();
        const inHandleZone = startY - rect.top <= HANDLE_ZONE_PX;
        const atScrollTop = !scrollEl || scrollEl.scrollTop <= 0;
        const isVertical = Math.abs(dy) > Math.abs(dx) * 1.25;
        const canPullDown = dy > 0 && isVertical && (inHandleZone || atScrollTop);
        const canRubberUp = dy < 0 && isVertical && inHandleZone;
        if (canPullDown || canRubberUp) {
          lock = "drag";
          sheet.style.animation = "none";
          sheet.style.transition = "none";
          sheet.style.willChange = "transform";
          const bd = backdropRef?.current ?? null;
          if (bd) {
            bd.style.animation = "none";
            bd.style.transition = "none";
          }
        } else {
          lock = "ignore";
          return;
        }
      }

      if (lock === "drag") {
        if (e.cancelable) e.preventDefault();
        const rawDy = baseDy + dy;
        latestDy =
          rawDy >= 0 ? rawDy : rubberBand(rawDy, UPWARD_RUBBER_LIMIT_PX, UPWARD_RUBBER_K);
        samples.push({ v: touch.clientY, t: performance.now() });
        if (samples.length > 5) samples.shift();

        if (rafId === null) {
          rafId = requestAnimationFrame(applyTransform);
        }
      }
    };

    const finishDrag = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (lock !== "drag") {
        lock = "none";
        return;
      }
      lock = "none";

      const vy = computeReleaseVelocity(samples);
      const dragDist = latestDy;
      const shouldClose =
        dragDist > DISMISS_DISTANCE_PX || (dragDist > 20 && vy > DISMISS_VELOCITY_PX_MS);
      const reduced = prefersReducedMotion();
      latestDy = 0;
      baseDy = 0;

      if (shouldClose) {
        if (reduced) {
          onCloseRef.current();
          return;
        }
        isDismissingRef.current = true;
        const remPx = Math.max(40, (sheet.offsetHeight || 360) - dragDist);
        const exitMs = computeVelocityExitDuration(remPx, vy, 130, 230);
        sheet.style.transition = `transform ${exitMs}ms cubic-bezier(0.2, 0, 0, 1)`;
        sheet.style.transform = "translate3d(0, 100%, 0)";
        const bd = backdropRef?.current ?? null;
        if (bd) {
          bd.style.transition = `opacity ${Math.max(120, exitMs - 20)}ms ease-out`;
          bd.style.opacity = "0";
        }
        clearDismissTimer();
        dismissTimerRef.current = window.setTimeout(() => {
          dismissTimerRef.current = null;
          isDismissingRef.current = false;
          onCloseRef.current();
        }, Math.max(120, exitMs - 10));
        return;
      }

      const bd = backdropRef?.current ?? null;
      if (!reduced && typeof sheet.animate === "function") {
        const { values, durationMs } = sampleSpring1D({
          from: dragDist,
          to: 0,
          velocity: vy,
          stiffness: 420,
          damping: 36,
          maxDurationMs: 320,
          samples: 20,
        });
        sheet.style.transition = "none";
        sheet.style.transform = "translate3d(0, 0, 0)";
        const anim = sheet.animate(
          values.map((y) => ({ transform: `translate3d(0, ${y.toFixed(2)}px, 0)` })),
          { duration: durationMs, easing: "linear" }
        );
        activeAnimRef.current = anim;
        anim.onfinish = () => {
          if (activeAnimRef.current === anim) activeAnimRef.current = null;
          const el = sheetRef.current;
          if (el && !isDismissingRef.current) {
            el.style.transform = "";
            el.style.transition = "";
            el.style.willChange = "";
          }
          const curBd = backdropRef?.current ?? null;
          if (curBd && !isDismissingRef.current) {
            curBd.style.opacity = "";
            curBd.style.transition = "";
          }
        };
        anim.oncancel = () => {
          if (activeAnimRef.current === anim) activeAnimRef.current = null;
        };
        if (bd) {
          bd.style.transition = `opacity ${Math.min(260, durationMs)}ms ease-out`;
          bd.style.opacity = "1";
        }
        return;
      }

      sheet.style.transition = "none";
      sheet.style.transform = "translate3d(0, 0, 0)";
      if (bd) {
        bd.style.transition = "none";
        bd.style.opacity = "1";
      }
      clearSettle();
      settleTimer = window.setTimeout(() => {
        const el = sheetRef.current;
        if (el && !isDismissingRef.current) {
          el.style.transform = "";
          el.style.transition = "";
          el.style.willChange = "";
        }
        const curBd = backdropRef?.current ?? null;
        if (curBd && !isDismissingRef.current) {
          curBd.style.opacity = "";
          curBd.style.transition = "";
        }
      }, 20);
    };

    sheet.addEventListener("touchstart", onTouchStart, { passive: true });
    sheet.addEventListener("touchmove", onTouchMove, { passive: false });
    sheet.addEventListener("touchend", finishDrag, { passive: true });
    sheet.addEventListener("touchcancel", finishDrag, { passive: true });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (activeAnimRef.current) {
        activeAnimRef.current.cancel();
        activeAnimRef.current = null;
      }
      clearSettle();
      clearDismissTimer();
      sheet.removeEventListener("touchstart", onTouchStart);
      sheet.removeEventListener("touchmove", onTouchMove);
      sheet.removeEventListener("touchend", finishDrag);
      sheet.removeEventListener("touchcancel", finishDrag);
    };
  }, [backdropRef, clearDismissTimer, open, scrollRef, sheetRef]);

  return { dismissAnimated };
}
