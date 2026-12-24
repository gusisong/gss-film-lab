import { RefObject, useEffect } from "react";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { computeReleaseVelocity, prefersReducedMotion } from "../utils/motionPhysics";

export type WorkspaceTab = "contact" | "prints";

interface UseWorkspaceSwipeGesturesOptions {
  workspaceRef: RefObject<HTMLElement | null>;
  sliderRef: RefObject<HTMLSpanElement | null>;
  lightboxPlateRef: RefObject<HTMLDivElement | null>;
  printBoxPanelRef: RefObject<HTMLDivElement | null>;
  activeTabRef: RefObject<WorkspaceTab>;
  overlayOpenRef: RefObject<boolean>;
  onBackRef: RefObject<() => void>;
  setActiveTab: (tab: WorkspaceTab) => void;
}

/**
 * Arbitrates horizontal touch gestures in the roll workspace:
 * - On prints tab: swipe right switches back to contact tab.
 * - On contact tab left edge (<= 28px): swipe right exits roll to Dry Cabinet.
 * - On contact tab (> 28px): swipe left switches to 24M prints tab.
 */
export function useWorkspaceSwipeGestures({
  workspaceRef,
  sliderRef,
  lightboxPlateRef,
  printBoxPanelRef,
  activeTabRef,
  overlayOpenRef,
  onBackRef,
  setActiveTab,
}: UseWorkspaceSwipeGesturesOptions): void {
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;

    let startX = 0;
    let startY = 0;
    let mode: "none" | "edge_back" | "tab_to_prints" | "tab_to_contact" | "ignore" = "none";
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
      const sliderEl = sliderRef.current;
      const plateEl = lightboxPlateRef.current;
      const printEl = printBoxPanelRef.current;

      if (mode === "edge_back" && wsEl) {
        wsEl.style.transform = `translate3d(${Math.max(0, latestDx).toFixed(2)}px, 0, 0)`;
      } else if (mode === "tab_to_prints") {
        const progress = Math.max(0, Math.min(1, -latestDx / 180));
        if (sliderEl) sliderEl.style.transform = `translate3d(${(progress * 100).toFixed(2)}%, 0, 0)`;
        if (plateEl) {
          plateEl.style.transform = `translate3d(${(-Math.min(72, -latestDx * 0.35)).toFixed(2)}px, 0, 0)`;
        }
      } else if (mode === "tab_to_contact") {
        const progress = Math.max(0, Math.min(1, 1 - latestDx / 180));
        if (sliderEl) sliderEl.style.transform = `translate3d(${(progress * 100).toFixed(2)}%, 0, 0)`;
        if (printEl) {
          printEl.style.transform = `translate3d(${Math.min(72, latestDx * 0.35).toFixed(2)}px, 0, 0)`;
        }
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
        const tab = activeTabRef.current;
        if (tab === "prints" && dx > 0) {
          mode = "tab_to_contact";
        } else if (tab === "contact" && startX <= 28 && dx > 0) {
          mode = "edge_back";
        } else if (tab === "contact" && startX > 28 && dx < 0) {
          mode = "tab_to_prints";
        } else {
          mode = "ignore";
          return;
        }

        if (sliderRef.current) sliderRef.current.style.transition = "none";
        if (mode === "edge_back" && workspaceRef.current) {
          workspaceRef.current.style.transition = "none";
          workspaceRef.current.style.willChange = "transform";
        }
        if (mode === "tab_to_prints" && lightboxPlateRef.current) {
          lightboxPlateRef.current.style.transition = "none";
        }
        if (mode === "tab_to_contact" && printBoxPanelRef.current) {
          printBoxPanelRef.current.style.transition = "none";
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
      if (curMode === "none" || curMode === "ignore") return;

      const vx = computeReleaseVelocity(samples);

      const sliderEl = sliderRef.current;
      const wsEl = workspaceRef.current;
      const plateEl = lightboxPlateRef.current;
      const printEl = printBoxPanelRef.current;

      if (sliderEl) sliderEl.style.transition = "";

      if (curMode === "edge_back") {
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
        return;
      }

      if (curMode === "tab_to_prints") {
        const shouldSwitch = -latestDx > 56 || -vx > 0.45;
        if (plateEl) {
          plateEl.style.transition = "transform 220ms cubic-bezier(0.2, 0, 0, 1)";
          plateEl.style.transform = "translate3d(0, 0, 0)";
        }
        if (shouldSwitch) {
          playMechanicalSound("detent");
          if (sliderEl) sliderEl.style.transform = "translate3d(100%, 0, 0)";
          setActiveTab("prints");
        } else if (sliderEl) {
          sliderEl.style.transform = "translate3d(0%, 0, 0)";
        }
        clearSettle();
        settleTimer = window.setTimeout(() => {
          if (lightboxPlateRef.current) {
            lightboxPlateRef.current.style.transform = "";
            lightboxPlateRef.current.style.transition = "";
          }
        }, 240);
        return;
      }

      if (curMode === "tab_to_contact") {
        const shouldSwitch = latestDx > 56 || vx > 0.45;
        if (printEl) {
          printEl.style.transition = "transform 220ms cubic-bezier(0.2, 0, 0, 1)";
          printEl.style.transform = "translate3d(0, 0, 0)";
        }
        if (shouldSwitch) {
          playMechanicalSound("detent");
          if (sliderEl) sliderEl.style.transform = "translate3d(0%, 0, 0)";
          setActiveTab("contact");
        } else if (sliderEl) {
          sliderEl.style.transform = "translate3d(100%, 0, 0)";
        }
        clearSettle();
        settleTimer = window.setTimeout(() => {
          if (printBoxPanelRef.current) {
            printBoxPanelRef.current.style.transform = "";
            printBoxPanelRef.current.style.transition = "";
          }
        }, 240);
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
  }, [
    activeTabRef,
    lightboxPlateRef,
    onBackRef,
    overlayOpenRef,
    printBoxPanelRef,
    setActiveTab,
    sliderRef,
    workspaceRef,
  ]);
}
