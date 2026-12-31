import { MutableRefObject, useEffect, useState } from "react";
import {
  isGyroPerspectiveEnabled,
  isGyroSupported,
  subscribeGyroPrefChange,
  subscribeGyroTilt,
} from "../utils/gyroscope";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { decayAt60Hz, prefersReducedMotion } from "../utils/motionPhysics";

const PULL_THRESHOLD = 68;
const PULL_LIMIT = 96;
const PULL_DAMPING_K = 140;
const BOTTOM_FELT_LIMIT = 56;
const BOTTOM_FELT_K = 120;
const BACKPLATE_TILE_PX = 280;

export function clampNumber(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function getShelfColumns(): number {
  if (typeof window === "undefined") return 6;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const isPortrait = h >= w;
  if (isPortrait) {
    if (w <= 599) return 3;
    if (w <= 1024) return w >= 820 ? 5 : 4;
    return 6;
  }
  if (h <= 500) return 5;
  if (w <= 1024) return 5;
  return 6;
}

interface UseDryCabinetParallaxOptions {
  isActive?: boolean;
  rootRef: MutableRefObject<HTMLElement | null>;
  scrollRef: MutableRefObject<HTMLDivElement | null>;
  backplateRef: MutableRefObject<HTMLDivElement | null>;
  lightConeRef?: MutableRefObject<HTMLDivElement | null>;
  leftWallRef?: MutableRefObject<HTMLDivElement | null>;
  rightWallRef?: MutableRefObject<HTMLDivElement | null>;
  contentWrapRef: MutableRefObject<HTMLDivElement | null>;
  slotRef: MutableRefObject<HTMLDivElement | null>;
  slotInnerRef: MutableRefObject<HTMLDivElement | null>;
  tierRefs: MutableRefObject<Array<HTMLDivElement | null>>;
  plankRefs: MutableRefObject<Array<HTMLDivElement | null>>;
  gridRefs: MutableRefObject<Array<HTMLDivElement | null>>;
  shadeRefs: MutableRefObject<Array<HTMLDivElement | null>>;
  modalOpenRef: MutableRefObject<boolean>;
  groupKey: string;
  onPullTrigger: () => void;
}

/**
 * Encapsulates responsive shelf column tracking, 120Hz rAF 2.5D diorama
 * parallax, and zero-reflow Pull-to-Load + bottom felt-stop touch gestures.
 */
export function useDryCabinetParallax({
  isActive = true,
  rootRef,
  scrollRef,
  backplateRef,
  lightConeRef,
  leftWallRef,
  rightWallRef,
  contentWrapRef,
  slotRef,
  slotInnerRef,
  tierRefs,
  plankRefs,
  gridRefs,
  shadeRefs,
  modalOpenRef,
  groupKey,
  onPullTrigger,
}: UseDryCabinetParallaxOptions) {
  const [cols, setCols] = useState<number>(() => getShelfColumns());
  const [pullReady, setPullReady] = useState(false);
  const [gyroEnabled, setGyroEnabled] = useState<boolean>(() => isGyroPerspectiveEnabled());

  useEffect(() => {
    return subscribeGyroPrefChange(() => {
      setGyroEnabled(isGyroPerspectiveEnabled());
    });
  }, []);

  useEffect(() => {
    const onResize = () => setCols(getShelfColumns());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // 120Hz GPU pure rAF 2.5D diorama shelf parallax (0.65x backplate + leaf-node deck breathing)
  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;

    let rafId: number | null = null;
    let prevScrollTop = scrollEl.scrollTop;
    let lastFrameTime = performance.now();
    let vel = 0;
    let gyroTargetX = 0;
    let gyroTargetY = 0;
    let gyroX = 0;
    let gyroY = 0;
    let vpHeight = Math.max(1, scrollEl.clientHeight || window.innerHeight || 844);
    let tierMetrics: Array<{ top: number; height: number } | null> = [];

    const measureTiers = () => {
      const vpEl = rootRef.current ?? scrollEl;
      const vpRect = vpEl.getBoundingClientRect();
      const winH = typeof window !== "undefined" ? window.innerHeight : vpRect.height;
      vpHeight = Math.max(1, Math.min(vpRect.height || winH, winH || vpRect.height));
      const baseTop = vpRect.top - scrollEl.scrollTop;
      tierMetrics = tierRefs.current.map((el) => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return {
          top: rect.top - baseTop,
          height: Math.max(120, rect.height || 160),
        };
      });
    };

    const clearTierVisuals = (idx: number) => {
      const plank = plankRefs.current[idx];
      if (plank) {
        plank.style.removeProperty("--shelf-deck-tilt");
        plank.style.removeProperty("--shelf-deck-scale");
        plank.style.removeProperty("--shelf-gyro-x");
      }
      const grid = gridRefs.current[idx];
      if (grid && grid.style.transform !== "") {
        grid.style.transform = "";
      }
      const shade = shadeRefs.current[idx];
      if (shade && shade.style.opacity !== "") {
        shade.style.opacity = "";
      }
    };

    const tick = (now: number) => {
      rafId = null;
      const scroller = scrollRef.current;
      if (!scroller) return;

      const dtMs = Math.min(48, Math.max(1, now - lastFrameTime));
      lastFrameTime = now;

      const scrollTop = scroller.scrollTop;
      const dyScroll = scrollTop - prevScrollTop;
      prevScrollTop = scrollTop;

      const reduced = prefersReducedMotion();
      if (reduced) {
        vel = 0;
        gyroX = 0;
        gyroY = 0;
        gyroTargetX = 0;
        gyroTargetY = 0;
      } else {
        if (Math.abs(dyScroll) > 0.1) {
          vel = clampNumber(dyScroll * 0.22 * (16.6667 / dtMs), -6, 6);
        } else {
          vel = decayAt60Hz(vel, 0.85, dtMs);
          if (Math.abs(vel) < 0.015) vel = 0;
        }
        // dt-normalized smooth gyro tracking for identical feel on 60Hz & 120Hz
        const gTargetX = modalOpenRef.current ? 0 : gyroTargetX;
        const gTargetY = modalOpenRef.current ? 0 : gyroTargetY;
        const gAlpha = 1 - Math.exp(-(dtMs / 1000) / 0.09);
        gyroX += (gTargetX - gyroX) * gAlpha;
        gyroY += (gTargetY - gyroY) * gAlpha;
        if (Math.abs(gyroX) < 0.002 && Math.abs(gTargetX) < 0.002) gyroX = 0;
        if (Math.abs(gyroY) < 0.002 && Math.abs(gTargetY) < 0.002) gyroY = 0;
      }

      const backplate = backplateRef.current;
      if (backplate) {
        const offsetY = -((scrollTop * 0.65) % BACKPLATE_TILE_PX) - gyroY * 14;
        const offsetX = -gyroX * 22;
        backplate.style.transform = `translate3d(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px, 0)`;
      }

      const leftWall = leftWallRef?.current;
      if (leftWall) {
        leftWall.style.transform = `translate3d(${(-gyroX * 6.5).toFixed(2)}px, 0, 0)`;
      }
      const rightWall = rightWallRef?.current;
      if (rightWall) {
        rightWall.style.transform = `translate3d(${(-gyroX * 6.5).toFixed(2)}px, 0, 0)`;
      }
      const lightCone = lightConeRef?.current;
      if (lightCone) {
        lightCone.style.transform = `translate3d(${(gyroX * 24).toFixed(2)}px, ${(gyroY * 14).toFixed(2)}px, 0)`;
      }

      const rootEl = rootRef.current;
      if (rootEl) {
        const shadowX = clampNumber(51.4 - gyroX * 6.5, 42, 61);
        const specX = clampNumber(50 + gyroX * 30, 14, 86);
        rootEl.style.setProperty("--cabinet-shadow-x", `${shadowX.toFixed(2)}%`);
        rootEl.style.setProperty("--canister-spec-x", `${specX.toFixed(1)}%`);
      }

      const y0 = 0.34 * vpHeight;
      const halfVp = 0.5 * vpHeight;

      for (let i = 0; i < tierMetrics.length; i += 1) {
        const m = tierMetrics[i];
        if (!m) continue;
        const rowH = m.height;
        const relTop = m.top - scrollTop;
        const relBottom = relTop + rowH;

        if (relBottom < -rowH || relTop > vpHeight + rowH) {
          clearTierVisuals(i);
          continue;
        }

        const yCenter = (relTop + relBottom) * 0.5;
        const d = clampNumber((yCenter - y0) / halfVp, -1, 1);
        const normY = clampNumber(yCenter / Math.max(1, vpHeight), 0, 1);

        const deckTilt = clampNumber(63 - d * 5 - vel * 0.25 + gyroY * 5.2, 54, 71);
        const deckScale = clampNumber(1.0 + d * 0.14 + vel * 0.008, 0.84, 1.16);
        // Ground canisters firmly on shelf (reduced self-parallax eliminates paper-cutout feel)
        const canisterParallaxY = clampNumber(d * -2.0 + vel * 0.18 + gyroY * 1.6, -4.5, 4.5);
        const canisterParallaxX = clampNumber(gyroX * 1.8, -2.0, 2.0);
        const tierShade = clampNumber(normY * 0.36 - gyroY * 0.07, 0, 0.44);
        const specPosPct = clampNumber(50 + gyroX * 32, 18, 82);

        const plank = plankRefs.current[i];
        if (plank) {
          plank.style.setProperty("--shelf-deck-tilt", `${deckTilt.toFixed(2)}deg`);
          plank.style.setProperty("--shelf-deck-scale", deckScale.toFixed(3));
          plank.style.setProperty("--shelf-gyro-x", `${specPosPct.toFixed(1)}%`);
        }
        const grid = gridRefs.current[i];
        if (grid) {
          grid.style.transform = `translate3d(${canisterParallaxX.toFixed(2)}px, ${canisterParallaxY.toFixed(2)}px, 0)`;
        }
        const shade = shadeRefs.current[i];
        if (shade) {
          shade.style.opacity = tierShade.toFixed(3);
        }
      }

      const gyroSettling =
        Math.abs(gyroX - (modalOpenRef.current ? 0 : gyroTargetX)) > 0.002 ||
        Math.abs(gyroY - (modalOpenRef.current ? 0 : gyroTargetY)) > 0.002;
      if (vel !== 0 || Math.abs(dyScroll) > 0.1 || gyroSettling) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const schedule = () => {
      if (rafId === null) {
        lastFrameTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const onResize = () => {
      measureTiers();
      schedule();
    };

    const gyroSub =
      isActive && gyroEnabled && isGyroSupported() && !prefersReducedMotion()
        ? subscribeGyroTilt({ clampDeg: 11 }, (sample) => {
            gyroTargetX = sample.active ? sample.x : 0;
            gyroTargetY = sample.active ? sample.y : 0;
            schedule();
          })
        : null;

    measureTiers();
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            measureTiers();
            schedule();
          })
        : null;
    ro?.observe(scrollEl);
    if (contentWrapRef.current) ro?.observe(contentWrapRef.current);

    schedule();
    scrollEl.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", onResize);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      gyroSub?.unsubscribe();
      ro?.disconnect();
      scrollEl.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", onResize);
      if (leftWallRef?.current) leftWallRef.current.style.transform = "";
      if (rightWallRef?.current) rightWallRef.current.style.transform = "";
      if (lightConeRef?.current) lightConeRef.current.style.transform = "";
      if (rootRef.current) {
        rootRef.current.style.removeProperty("--cabinet-shadow-x");
        rootRef.current.style.removeProperty("--canister-spec-x");
      }
    };
  }, [
    backplateRef,
    cols,
    contentWrapRef,
    gridRefs,
    groupKey,
    gyroEnabled,
    isActive,
    leftWallRef,
    lightConeRef,
    modalOpenRef,
    plankRefs,
    rightWallRef,
    rootRef,
    scrollRef,
    shadeRefs,
    tierRefs,
  ]);

  // Unified 120fps Pull-to-Load + Bottom Felt Stop
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;

    let startX = 0;
    let startY = 0;
    let lock: "none" | "pull_top" | "pull_bottom" | "ignore" = "none";
    let crossed = false;
    let latestVisualY = 0;
    let rafId: number | null = null;
    let settleTimer: number | null = null;

    const clearSettleTimer = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    const applyVisualTransform = () => {
      rafId = null;
      const wrap = contentWrapRef.current;
      const slot = slotRef.current;
      const inner = slotInnerRef.current;
      if (wrap) {
        wrap.style.transform = `translate3d(0, ${latestVisualY.toFixed(2)}px, 0)`;
      }
      if (latestVisualY > 0) {
        const progress = Math.min(1, latestVisualY / PULL_THRESHOLD);
        if (slot) {
          slot.style.opacity = latestVisualY > 1 ? String(Math.min(1, progress * 1.15)) : "0";
        }
        if (inner) {
          const scale = 0.94 + progress * 0.06;
          inner.style.transform = `scale(${scale.toFixed(3)})`;
        }
      } else {
        if (slot) slot.style.opacity = "0";
        if (inner) inner.style.transform = "";
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (modalOpenRef.current || e.touches.length !== 1) {
        lock = "ignore";
        return;
      }
      clearSettleTimer();
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      lock = "none";
      crossed = false;
      latestVisualY = 0;

      const wrap = contentWrapRef.current;
      if (wrap) {
        wrap.style.transition = "none";
        wrap.style.willChange = "transform";
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (lock === "ignore" || modalOpenRef.current) return;
      if (e.touches.length !== 1) {
        if (lock === "pull_top" || lock === "pull_bottom") finishPull();
        lock = "ignore";
        return;
      }

      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;

      if (lock === "none") {
        if (Math.hypot(dx, dy) < 6) return;
        const st = scroller.scrollTop;
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        const atTop = st <= 1;
        const atBottom = maxScroll > 2 && st >= maxScroll - 2;
        if (atTop && dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          lock = "pull_top";
        } else if (atBottom && dy < 0 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          lock = "pull_bottom";
        } else {
          lock = "ignore";
          return;
        }
      }

      if (lock === "pull_top") {
        if (e.cancelable) e.preventDefault();
        const clampedTouch = Math.max(0, dy);
        latestVisualY = PULL_LIMIT * Math.tanh(clampedTouch / PULL_DAMPING_K);

        const isOver = latestVisualY >= PULL_THRESHOLD;
        if (isOver !== crossed) {
          crossed = isOver;
          setPullReady(isOver);
          if (isOver) {
            playMechanicalSound("latch");
            if (typeof navigator !== "undefined" && navigator.vibrate) {
              navigator.vibrate(10);
            }
          }
        }

        if (rafId === null) rafId = requestAnimationFrame(applyVisualTransform);
      } else if (lock === "pull_bottom") {
        if (e.cancelable) e.preventDefault();
        const clampedPullUp = Math.max(0, -dy);
        latestVisualY = -BOTTOM_FELT_LIMIT * Math.tanh(clampedPullUp / BOTTOM_FELT_K);
        if (rafId === null) rafId = requestAnimationFrame(applyVisualTransform);
      }
    };

    const finishPull = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      const wasTopPull = lock === "pull_top";
      const shouldTrigger = wasTopPull && crossed;
      lock = "none";
      crossed = false;
      latestVisualY = 0;
      setPullReady(false);

      const wrap = contentWrapRef.current;
      const slot = slotRef.current;
      const inner = slotInnerRef.current;
      const reduced = prefersReducedMotion();

      if (wrap) {
        wrap.style.transition = reduced
          ? "none"
          : "transform 360ms cubic-bezier(0.22, 1.04, 0.36, 1)";
        wrap.style.transform = "translate3d(0, 0, 0)";
        clearSettleTimer();
        settleTimer = window.setTimeout(
          () => {
            if (contentWrapRef.current) {
              contentWrapRef.current.style.transform = "";
              contentWrapRef.current.style.transition = "";
              contentWrapRef.current.style.willChange = "";
            }
          },
          reduced ? 20 : 380
        );
      }
      if (slot) slot.style.opacity = "0";
      if (inner) inner.style.transform = "";

      if (shouldTrigger) onPullTrigger();
    };

    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("touchend", finishPull, { passive: true });
    scroller.addEventListener("touchcancel", finishPull, { passive: true });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      clearSettleTimer();
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchmove", onTouchMove);
      scroller.removeEventListener("touchend", finishPull);
      scroller.removeEventListener("touchcancel", finishPull);
    };
  }, [contentWrapRef, modalOpenRef, onPullTrigger, scrollRef, slotInnerRef, slotRef]);

  return { cols, pullReady };
}
