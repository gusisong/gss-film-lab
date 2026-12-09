import { useCallback, useEffect, useRef, useState } from "react";
import { IconBackspace } from "./icons/EtchedIcons";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface PinLockScreenProps {
  onVerifyPin: (pin: string) => Promise<boolean>;
}

const PIN_LENGTH = 4;

export function PinLockScreen({ onVerifyPin }: PinLockScreenProps) {
  const [digits, setDigits] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorShake, setErrorShake] = useState<boolean>(false);
  const resetTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const submitPin = useCallback(
    async (candidate: string) => {
      if (submitting) return;
      setSubmitting(true);
      try {
        const ok = await onVerifyPin(candidate);
        if (!ok) {
          setErrorShake(true);
          if (typeof navigator !== "undefined" && navigator.vibrate) {
            navigator.vibrate([24, 36, 24]);
          }
          clearTimers();
          resetTimerRef.current = window.setTimeout(() => {
            setErrorShake(false);
            setDigits("");
            setSubmitting(false);
          }, 420);
        }
      } catch {
        setErrorShake(true);
        clearTimers();
        resetTimerRef.current = window.setTimeout(() => {
          setErrorShake(false);
          setDigits("");
          setSubmitting(false);
        }, 420);
      }
    },
    [clearTimers, onVerifyPin, submitting]
  );

  const pushDigit = useCallback(
    (d: string) => {
      if (submitting || errorShake) return;
      playMechanicalSound("switch");
      setDigits((prev) => {
        if (prev.length >= PIN_LENGTH) return prev;
        const next = prev + d;
        if (next.length === PIN_LENGTH) {
          void submitPin(next);
        }
        return next;
      });
    },
    [errorShake, submitPin, submitting]
  );

  const popDigit = useCallback(() => {
    if (submitting || errorShake) return;
    playMechanicalSound("switch");
    setDigits((prev) => prev.slice(0, -1));
  }, [errorShake, submitting]);

  const clearDigits = useCallback(() => {
    if (submitting || errorShake) return;
    playMechanicalSound("switch");
    setDigits("");
  }, [errorShake, submitting]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        pushDigit(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        popDigit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        clearDigits();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clearDigits, popDigit, pushDigit]);

  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "CLR", "0", "DEL"] as const;

  return (
    <div className="pin-screen">
      <div className="pin-chassis">
        <div className="pin-header">
          <svg
            className="pin-rangefinder-icon"
            viewBox="0 0 36 24"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="1.5"
              y="1.5"
              width="33"
              height="21"
              rx="2.5"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <path
              d="M6.5 9V6.5H10M26 6.5H29.5V9M6.5 15V17.5H10M26 17.5H29.5V15"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="square"
            />
            <rect x="15.5" y="10" width="5" height="4" rx="0.6" fill="#D98A2B" />
          </svg>
          <span className="pin-brand mono">FILM LAB</span>
        </div>

        <div
          className={`pin-dots ${errorShake ? "is-error" : ""}`}
          role="status"
          aria-label={`PIN ${digits.length} of ${PIN_LENGTH}`}
        >
          {Array.from({ length: PIN_LENGTH }, (_, idx) => {
            const filled = idx < digits.length;
            return (
              <span
                key={idx}
                className={`pin-dot ${filled ? "filled" : ""} ${errorShake ? "error" : ""}`}
              />
            );
          })}
        </div>

        <div className="pin-keypad" role="group" aria-label="PIN Keypad">
          {keys.map((key) => {
            if (key === "CLR") {
              return (
                <button
                  key={key}
                  type="button"
                  className="pin-key pin-key-fn mono"
                  onClick={clearDigits}
                  disabled={submitting || digits.length === 0}
                  aria-label="Clear PIN"
                >
                  CLR
                </button>
              );
            }
            if (key === "DEL") {
              return (
                <button
                  key={key}
                  type="button"
                  className="pin-key pin-key-fn"
                  onClick={popDigit}
                  disabled={submitting || digits.length === 0}
                  aria-label="Backspace"
                >
                  <IconBackspace size={18} />
                </button>
              );
            }
            return (
              <button
                key={key}
                type="button"
                className="pin-key mono"
                onClick={() => pushDigit(key)}
                disabled={submitting}
              >
                {key}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
