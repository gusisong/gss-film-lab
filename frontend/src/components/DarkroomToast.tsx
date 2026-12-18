import { CSSProperties, useEffect, useRef, useState } from "react";

export interface DarkroomToastMessage {
  kind: "info" | "warn";
  text: string;
}

interface DarkroomToastProps {
  message: DarkroomToastMessage | null;
  durationMs?: number;
  bottomOffset?: string;
  onDismiss?: () => void;
}

export function DarkroomToast({
  message,
  durationMs,
  bottomOffset = "calc(76px + var(--safe-bottom))",
  onDismiss,
}: DarkroomToastProps) {
  const [rendered, setRendered] = useState<DarkroomToastMessage | null>(message);
  const [phase, setPhase] = useState<"in" | "out">("in");
  const fadeTimerRef = useRef<number | null>(null);
  const clearTimerRef = useRef<number | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const clearTimers = () => {
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
  };

  useEffect(() => {
    clearTimers();
    if (!message) {
      if (rendered) {
        setPhase("out");
        clearTimerRef.current = window.setTimeout(() => {
          setRendered(null);
        }, 240);
      }
      return;
    }

    setRendered(message);
    setPhase("in");

    const isStickyHint =
      message.kind === "warn" || /\b(TAP|READY|BATCHES)\b/i.test(message.text);
    const holdMs = durationMs ?? (isStickyHint ? 4200 : 2400);

    if (holdMs > 0) {
      fadeTimerRef.current = window.setTimeout(() => {
        setPhase("out");
        clearTimerRef.current = window.setTimeout(() => {
          setRendered(null);
          onDismissRef.current?.();
        }, 260);
      }, holdMs);
    }

    return () => clearTimers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message?.kind, message?.text, durationMs]);

  if (!rendered) return null;

  const style = {
    "--toast-bottom": bottomOffset,
  } as CSSProperties;

  return (
    <button
      type="button"
      className={`darkroom-toast mono is-${rendered.kind} is-${phase}`}
      style={style}
      role="status"
      aria-live="polite"
      onClick={() => {
        clearTimers();
        setPhase("out");
        clearTimerRef.current = window.setTimeout(() => {
          setRendered(null);
          onDismissRef.current?.();
        }, 220);
      }}
    >
      <span className="darkroom-toast-dot" aria-hidden="true" />
      <span className="darkroom-toast-text">{rendered.text}</span>
    </button>
  );
}
