import { RefObject, useEffect } from "react";

/**
 * Drives damped 120Hz scroll-impulse sway & cord sag CSS variables on the 24MP drying rack.
 */
export function useDryingLineSway(
  dryingLinesRef: RefObject<HTMLDivElement | null>,
  enabled: boolean
): void {
  useEffect(() => {
    const el = dryingLinesRef.current;
    if (!enabled || !el) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    let angle = 0;
    let vel = 0;
    let sag = 0;
    let sagVel = 0;
    let lastScrollY = window.scrollY;
    let lastEventT = performance.now();
    let lastFrameT = 0;
    let rafId: number | null = null;

    const writeVars = (a: number, s: number) => {
      el.style.setProperty("--sway-deg", `${a.toFixed(3)}deg`);
      el.style.setProperty("--cord-sag-y", `${s.toFixed(2)}px`);
      el.style.setProperty("--cord-sag-abs", Math.abs(s).toFixed(2));
    };

    const tick = (now: number) => {
      if (lastFrameT === 0) lastFrameT = now;
      const dtSec = Math.min(0.032, Math.max(0.004, (now - lastFrameT) / 1000));
      lastFrameT = now;

      const acc = -95 * angle - 7.5 * vel;
      vel += acc * dtSec;
      angle = Math.max(-3.5, Math.min(3.5, angle + vel * dtSec));

      const sagAcc = -130 * sag - 10 * sagVel;
      sagVel += sagAcc * dtSec;
      sag = Math.max(-2.2, Math.min(2.2, sag + sagVel * dtSec));

      writeVars(angle, sag);

      if (
        Math.abs(angle) < 0.02 &&
        Math.abs(vel) < 0.02 &&
        Math.abs(sag) < 0.02 &&
        Math.abs(sagVel) < 0.02
      ) {
        angle = 0;
        vel = 0;
        sag = 0;
        sagVel = 0;
        writeVars(0, 0);
        rafId = null;
        lastFrameT = 0;
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    const onScroll = () => {
      const now = performance.now();
      const y = window.scrollY;
      const dy = y - lastScrollY;
      const dt = Math.max(8, Math.min(50, now - lastEventT));
      lastScrollY = y;
      lastEventT = now;
      if (Math.abs(dy) < 0.5) return;

      const rate = dy / dt;
      vel = Math.max(-28, Math.min(28, vel + Math.max(-14, Math.min(14, -rate * 3.8))));
      sagVel = Math.max(-18, Math.min(18, sagVel + Math.max(-10, Math.min(10, -rate * 2.1))));

      if (rafId === null) {
        lastFrameT = now;
        rafId = requestAnimationFrame(tick);
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
      writeVars(0, 0);
    };
  }, [dryingLinesRef, enabled]);
}
