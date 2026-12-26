import { PointerEvent as ReactPointerEvent, useEffect, useRef } from "react";
import { IconEnlarger } from "./icons/EtchedIcons";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface HoldToEnlargeButtonProps {
  count: number;
  label?: string;
  className?: string;
  disabled?: boolean;
  onTrigger: () => void;
}

const HOLD_DURATION_MS = 800;

export function HoldToEnlargeButton({
  count,
  label,
  className = "",
  disabled = false,
  onTrigger,
}: HoldToEnlargeButtonProps) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const holdingRef = useRef(false);
  const startTimeRef = useRef(0);
  const detentStageRef = useRef(0);

  const stopHold = (retract: boolean) => {
    holdingRef.current = false;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (btnRef.current) {
      btnRef.current.removeAttribute("data-holding");
    }
    if (retract && fillRef.current) {
      fillRef.current.style.transition = "transform 160ms var(--ease-mechanical)";
      fillRef.current.style.transform = "scaleX(0)";
    }
  };

  useEffect(() => () => stopHold(false), []);

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || holdingRef.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore environments without pointer capture
    }

    holdingRef.current = true;
    startTimeRef.current = performance.now();
    detentStageRef.current = 0;
    btnRef.current?.setAttribute("data-holding", "true");
    playMechanicalSound("detent");

    if (fillRef.current) {
      fillRef.current.style.transition = "none";
      fillRef.current.style.transform = "scaleX(0)";
    }

    const tick = (now: number) => {
      if (!holdingRef.current) return;
      const elapsed = now - startTimeRef.current;
      const p = Math.min(1, elapsed / HOLD_DURATION_MS);

      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${p.toFixed(4)})`;
      }

      if (p >= 0.33 && detentStageRef.current < 1) {
        detentStageRef.current = 1;
        playMechanicalSound("detent");
      } else if (p >= 0.66 && detentStageRef.current < 2) {
        detentStageRef.current = 2;
        playMechanicalSound("detent");
      }

      if (p >= 1) {
        stopHold(true);
        playMechanicalSound("switch");
        if (typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate(18);
        }
        onTrigger();
        return;
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  };

  const handlePointerRelease = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!holdingRef.current) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    stopHold(true);
  };

  const resolvedLabel = label ?? `ENLARGE · ${count}`;

  return (
    <button
      ref={btnRef}
      type="button"
      className={`btn btn-primary hold-enlarge-btn mono ${className}`.trim()}
      disabled={disabled}
      aria-label={`Hold to Enlarge · ${resolvedLabel}`}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerRelease}
      onPointerCancel={handlePointerRelease}
    >
      <span ref={fillRef} className="hold-enlarge-fill" aria-hidden="true" />
      <span className="hold-enlarge-label">
        <IconEnlarger size={16} />
        <span>{resolvedLabel}</span>
      </span>
    </button>
  );
}
