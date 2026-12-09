import { RefObject, useEffect, useRef } from "react";

interface UseBottomDrawerDragOptions {
  open: boolean;
  sheetRef: RefObject<HTMLElement | null>;
  scrollRef?: RefObject<HTMLElement | null>;
  disabled?: boolean;
  onClose: () => void;
}

const DISMISS_DISTANCE_PX = 88;
const DISMISS_VELOCITY_PX_MS = 0.55;
const HANDLE_ZONE_PX = 44;
const DEADZONE_PX = 8;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Pure useRef + single rAF pull-down-to-dismiss gesture for bottom drawers.
 * Activates on the top 44px handle zone or when scrollRef is scrolled to top (<= 0).
 */
export function useBottomDrawerDrag({
  open,
  sheetRef,
  scrollRef,
  disabled = false,
  onClose,
}: UseBottomDrawerDragOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  useEffect(() => {
    if (!open) return;
    const sheet = sheetRef.current;
    if (!sheet) return;

    let startX = 0;
    let startY = 0;
    let lock: "none" | "drag" | "ignore" = "none";
    let latestDy = 0;
    let rafId: number | null = null;
    let settleTimer: number | null = null;
    let samples: Array<{ y: number; t: number }> = [];

    const clearSettle = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    const applyTransform = () => {
      rafId = null;
      const el = sheetRef.current;
      if (el) {
        el.style.transform = `translate3d(0, ${latestDy.toFixed(2)}px, 0)`;
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (disabledRef.current || e.touches.length !== 1) {
        lock = "ignore";
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-no-drawer-drag]")) {
        lock = "ignore";
        return;
      }

      const touch = e.touches[0];
      const rect = sheet.getBoundingClientRect();
      const inHandleZone = touch.clientY - rect.top <= HANDLE_ZONE_PX;
      const scrollEl = scrollRef?.current;
      const atScrollTop = !scrollEl || scrollEl.scrollTop <= 0;
      if (!inHandleZone && !atScrollTop) {
        lock = "ignore";
        return;
      }

      clearSettle();
      startX = touch.clientX;
      startY = touch.clientY;
      lock = "none";
      latestDy = 0;
      samples = [{ y: touch.clientY, t: performance.now() }];
    };

    const onTouchMove = (e: TouchEvent) => {
      if (lock === "ignore" || disabledRef.current) return;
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
        if (dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.25 && (inHandleZone || atScrollTop)) {
          lock = "drag";
          sheet.style.animation = "none";
          sheet.style.transition = "none";
          sheet.style.willChange = "transform";
        } else {
          lock = "ignore";
          return;
        }
      }

      if (lock === "drag") {
        if (e.cancelable) e.preventDefault();
        latestDy = Math.max(0, dy);
        const now = performance.now();
        samples.push({ y: touch.clientY, t: now });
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

      let vy = 0;
      if (samples.length >= 2) {
        const recent = samples.slice(-3);
        const dt = recent[recent.length - 1].t - recent[0].t;
        const sinceLast = performance.now() - recent[recent.length - 1].t;
        if (dt > 0 && sinceLast < 90) {
          vy = (recent[recent.length - 1].y - recent[0].y) / dt;
        }
      }

      const shouldClose = latestDy > DISMISS_DISTANCE_PX || vy > DISMISS_VELOCITY_PX_MS;
      const reduced = prefersReducedMotion();
      latestDy = 0;

      if (shouldClose) {
        if (reduced) {
          onCloseRef.current();
          return;
        }
        sheet.style.transition = "transform 220ms cubic-bezier(0.2, 0, 0, 1)";
        sheet.style.transform = "translate3d(0, 100%, 0)";
        clearSettle();
        settleTimer = window.setTimeout(() => {
          onCloseRef.current();
        }, 210);
        return;
      }

      sheet.style.transition = reduced
        ? "none"
        : "transform 320ms cubic-bezier(0.22, 1.04, 0.36, 1)";
      sheet.style.transform = "translate3d(0, 0, 0)";
      clearSettle();
      settleTimer = window.setTimeout(() => {
        const el = sheetRef.current;
        if (el) {
          el.style.transform = "";
          el.style.transition = "";
          el.style.willChange = "";
        }
      }, reduced ? 20 : 340);
    };

    sheet.addEventListener("touchstart", onTouchStart, { passive: true });
    sheet.addEventListener("touchmove", onTouchMove, { passive: false });
    sheet.addEventListener("touchend", finishDrag, { passive: true });
    sheet.addEventListener("touchcancel", finishDrag, { passive: true });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      clearSettle();
      sheet.removeEventListener("touchstart", onTouchStart);
      sheet.removeEventListener("touchmove", onTouchMove);
      sheet.removeEventListener("touchend", finishDrag);
      sheet.removeEventListener("touchcancel", finishDrag);
    };
  }, [open, scrollRef, sheetRef]);
}
