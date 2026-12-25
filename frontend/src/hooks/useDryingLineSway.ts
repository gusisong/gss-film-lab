import { RefObject, useEffect } from "react";
import { prefersReducedMotion } from "../utils/motionPhysics";

interface CachedCard {
  el: HTMLElement;
  hangTilt: number;
  swayFactor: number;
  sagFactor: number;
}

interface CachedLineRow {
  top: number;
  bottom: number;
  cord: SVGElement | null;
  cards: CachedCard[];
}

/**
 * Drives damped scroll-impulse sway & cord sag directly on visible leaf elements
 * (zero container CSS variable cascade, zero per-frame layout reads).
 */
export function useDryingLineSway(
  dryingLinesRef: RefObject<HTMLDivElement | null>,
  enabled: boolean
): void {
  useEffect(() => {
    const el = dryingLinesRef.current;
    if (!enabled || !el || prefersReducedMotion()) return;

    let angle = 0;
    let vel = 0;
    let sag = 0;
    let sagVel = 0;
    let lastScrollY = window.scrollY;
    let lastEventT = performance.now();
    let lastFrameT = 0;
    let rafId: number | null = null;
    let rows: CachedLineRow[] = [];

    const parseVar = (node: HTMLElement, name: string, fallback: number): number => {
      const raw = node.style.getPropertyValue(name);
      const val = parseFloat(raw);
      return Number.isFinite(val) ? val : fallback;
    };

    const measureRows = () => {
      const sy = window.scrollY;
      const rowEls = Array.from(el.querySelectorAll<HTMLElement>(".drying-line-row"));
      rows = rowEls.map((rowEl) => {
        const rect = rowEl.getBoundingClientRect();
        const cord = rowEl.querySelector<SVGElement>(".drying-cord-svg");
        const cardEls = Array.from(rowEl.querySelectorAll<HTMLElement>(".drying-print-card"));
        const cards: CachedCard[] = cardEls.map((cardEl) => ({
          el: cardEl,
          hangTilt: parseVar(cardEl, "--hang-tilt", 0),
          swayFactor: parseVar(cardEl, "--sway-factor", 1),
          sagFactor: parseVar(cardEl, "--sag-factor", 1),
        }));
        return {
          top: rect.top + sy,
          bottom: rect.bottom + sy,
          cord,
          cards,
        };
      });
    };

    const clearInlineTransforms = () => {
      for (const row of rows) {
        if (row.cord) row.cord.style.transform = "";
        for (const c of row.cards) {
          c.el.style.transform = "";
        }
      }
    };

    const writeVisibleTransforms = (a: number, s: number) => {
      const sy = window.scrollY;
      const minY = sy - 240;
      const maxY = sy + window.innerHeight + 240;
      const cordY = (s * 0.55).toFixed(2);
      const cordScaleY = (1 + Math.abs(s) * 0.045).toFixed(4);
      const cordTransform = `translate3d(0, ${cordY}px, 0) scaleY(${cordScaleY})`;

      for (const row of rows) {
        if (row.bottom < minY || row.top > maxY) {
          continue;
        }
        if (row.cord) {
          row.cord.style.transform = cordTransform;
        }
        for (const c of row.cards) {
          const ty = (s * c.sagFactor).toFixed(2);
          const rot = (c.hangTilt + a * c.swayFactor).toFixed(3);
          c.el.style.transform = `translate3d(0, ${ty}px, 0) rotate(${rot}deg)`;
        }
      }
    };

    measureRows();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureRows) : null;
    ro?.observe(el);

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
        clearInlineTransforms();
        rafId = null;
        lastFrameT = 0;
        return;
      }

      writeVisibleTransforms(angle, sag);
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
    window.addEventListener("resize", measureRows);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", measureRows);
      ro?.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
      clearInlineTransforms();
    };
  }, [dryingLinesRef, enabled]);
}
