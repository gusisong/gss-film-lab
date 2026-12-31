import { TouchEvent as ReactTouchEvent, useCallback, useEffect, useRef, useState } from "react";
import { IconBackspace } from "./icons/EtchedIcons";
import {
  getGyroPermissionState,
  isGyroPerspectiveEnabled,
  requestGyroPermissionFromGesture,
} from "../utils/gyroscope";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { prefersReducedMotion } from "../utils/motionPhysics";

interface DryCabinetDoorOverlayProps {
  authenticated: boolean;
  loading: boolean;
  onVerifyPin: (pin: string) => Promise<boolean>;
  onDoorOpened: () => void;
}

const PIN_LENGTH = 4;

export function DryCabinetDoorOverlay({
  authenticated,
  loading,
  onVerifyPin,
  onDoorOpened,
}: DryCabinetDoorOverlayProps) {
  const [digits, setDigits] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorShake, setErrorShake] = useState<boolean>(false);
  const [isOpening, setIsOpening] = useState<boolean>(false);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const leafRef = useRef<HTMLDivElement | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const openFallbackTimerRef = useRef<number | null>(null);
  const openedOnceRef = useRef<boolean>(false);
  const swipeStartXRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    if (openFallbackTimerRef.current !== null) {
      window.clearTimeout(openFallbackTimerRef.current);
      openFallbackTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const triggerDoorOpen = useCallback(() => {
    if (openedOnceRef.current) return;
    openedOnceRef.current = true;
    setIsOpening(true);
    playMechanicalSound("detent");
    if (isGyroPerspectiveEnabled() && getGyroPermissionState() === "unknown") {
      void requestGyroPermissionFromGesture();
    }

    const leaf = leafRef.current;
    const backdrop = backdropRef.current;
    if (prefersReducedMotion() || !leaf || typeof leaf.animate !== "function") {
      onDoorOpened();
      return;
    }

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (openFallbackTimerRef.current !== null) {
        window.clearTimeout(openFallbackTimerRef.current);
        openFallbackTimerRef.current = null;
      }
      onDoorOpened();
    };

    if (backdrop && typeof backdrop.animate === "function") {
      backdrop.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 760,
        easing: "ease-out",
        fill: "forwards",
      });
    }

    const anim = leaf.animate(
      [
        { transform: "rotateY(0deg) translate3d(0, 0, 0)", opacity: 1 },
        { transform: "rotateY(-76deg) translate3d(-16%, 0, 0)", opacity: 0 },
      ],
      {
        duration: 880,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards",
      }
    );
    anim.onfinish = finish;
    anim.oncancel = finish;
    openFallbackTimerRef.current = window.setTimeout(finish, 940);
  }, [onDoorOpened]);

  const submitPin = useCallback(
    async (candidate: string) => {
      if (submitting || openedOnceRef.current) return;
      setSubmitting(true);
      try {
        const ok = await onVerifyPin(candidate);
        if (ok) {
          triggerDoorOpen();
          return;
        }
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
    [clearTimers, onVerifyPin, submitting, triggerDoorOpen]
  );

  const pushDigit = useCallback(
    (d: string) => {
      if (submitting || errorShake || authenticated || loading) return;
      playMechanicalSound("switch");
      setDigits((prev) => {
        if (prev.length >= PIN_LENGTH) return prev;
        const next = prev + d;
        if (next.length === PIN_LENGTH) {
          if (isGyroPerspectiveEnabled() && getGyroPermissionState() === "unknown") {
            void requestGyroPermissionFromGesture();
          }
          void submitPin(next);
        }
        return next;
      });
    },
    [authenticated, errorShake, loading, submitPin, submitting]
  );

  const popDigit = useCallback(() => {
    if (submitting || errorShake || authenticated || loading) return;
    playMechanicalSound("switch");
    setDigits((prev) => prev.slice(0, -1));
  }, [authenticated, errorShake, loading, submitting]);

  const clearDigits = useCallback(() => {
    if (submitting || errorShake || authenticated || loading) return;
    playMechanicalSound("switch");
    setDigits("");
  }, [authenticated, errorShake, loading, submitting]);

  useEffect(() => {
    if (loading || openedOnceRef.current) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!authenticated) {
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
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        triggerDoorOpen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [authenticated, clearDigits, loading, popDigit, pushDigit, triggerDoorOpen]);

  const handleDoorTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (!authenticated || loading || isOpening) return;
    if (e.touches.length === 1) {
      swipeStartXRef.current = e.touches[0].clientX;
    }
  };

  const handleDoorTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (!authenticated || loading || isOpening || swipeStartXRef.current === null) return;
    if (e.touches.length === 1) {
      const dx = e.touches[0].clientX - swipeStartXRef.current;
      if (dx < -44) {
        swipeStartXRef.current = null;
        triggerDoorOpen();
      }
    }
  };

  const handleDoorTouchEnd = () => {
    swipeStartXRef.current = null;
  };

  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "CLR", "0", "DEL"] as const;

  return (
    <div
      ref={backdropRef}
      className={`cabinet-door-overlay ${authenticated ? "is-unlocked" : "is-locked"} ${
        isOpening ? "is-opening" : ""
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={authenticated ? "OPEN DRY CABINET" : "UNLOCK DRY CABINET"}
    >
      <div
        ref={leafRef}
        className="cabinet-glass-door-leaf"
        onTouchStart={handleDoorTouchStart}
        onTouchMove={handleDoorTouchMove}
        onTouchEnd={handleDoorTouchEnd}
        onClick={() => {
          if (authenticated && !loading && !isOpening) {
            triggerDoorOpen();
          }
        }}
      >
        {/* Smoked glass red interior safelight glow & silhouette sheen */}
        <div className="cabinet-door-red-wash" aria-hidden="true" />
        <div className="cabinet-door-glass-glint" aria-hidden="true" />
        <span className="cabinet-safelight-led" aria-hidden="true" />

        {/* Aluminum left door hinge stile & right latch stile */}
        <span className="cabinet-door-hinge" aria-hidden="true" />
        <div className="cabinet-door-handle-bar" aria-hidden="true">
          <span className="cabinet-door-handle-grip" />
        </div>

        <div className="cabinet-door-center">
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
              <circle cx="14" cy="12" r="5" stroke="currentColor" strokeWidth="1.5" />
              <rect x="23" y="6" width="6" height="4" stroke="currentColor" strokeWidth="1.3" />
              <circle
                cx="26"
                cy="15"
                r="1.4"
                fill="var(--accent-china-red)"
                stroke="none"
              />
            </svg>
            <div className="pin-brand mono">DRY CABINET · 45% RH</div>
          </div>

          {loading ? (
            <div className="cabinet-door-open-cue mono">
              <span className="safelight-orb" />
            </div>
          ) : !authenticated ? (
            <div className="pin-chassis">
              <div
                className={`pin-dots ${errorShake ? "is-error" : ""}`}
                aria-label={`PIN ${digits.length} of ${PIN_LENGTH}`}
              >
                {Array.from({ length: PIN_LENGTH }, (_, idx) => (
                  <span
                    key={idx}
                    className={`pin-dot ${idx < digits.length ? "filled" : ""} ${
                      errorShake ? "error" : ""
                    }`}
                  />
                ))}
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
          ) : (
            <div className="cabinet-door-open-cue mono">
              <span className="cabinet-door-detent-mark" />
              <span>OPEN</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
