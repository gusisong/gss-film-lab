import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  RollSummary,
  UNEXPOSED_CANISTER_IMAGE,
  UNEXPOSED_CANISTER_THUMB,
  getStockMeta,
} from "../types/api";
import { formatRollMonthDay } from "../utils/dateFormat";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { peekCachedObjectUrl, resolveCachedImageUrl } from "../utils/persistentMediaCache";
import { RollTaskIndicators } from "../utils/taskIndicators";

interface CanisterCardProps {
  roll: RollSummary;
  indicators?: RollTaskIndicators | null;
  onOpenRoll: (rollId: string) => void;
  onLongPress?: (roll: RollSummary, anchorEl: HTMLElement) => void;
  isQuickMenuOpen?: boolean;
  edgeSide?: "left" | "right" | "both" | null;
  transferProgress?: { done: number; total: number; label: string } | null;
}

export function isRollUndeveloped(roll: RollSummary): boolean {
  return !roll.stock_locked || (roll.total_frames === 0 && !roll.raw_purged);
}

function getActivityState(roll: RollSummary): {
  mode: "developing" | "printing";
  done: number;
  total: number;
  fillPct: number;
  stepRoom: number;
} | null {
  if (roll.printing_count > 0) {
    const total = Math.max(1, roll.selected_count || roll.total_frames);
    const done = Math.min(total, roll.print_ready_count);
    const rawPct = (done / total) * 100;
    return {
      mode: "printing",
      done,
      total,
      fillPct: done === 0 ? 4 : Math.round(Math.min(98, Math.max(6, rawPct))),
      stepRoom: Math.max(2, Math.round((0.82 / total) * 100)),
    };
  }
  if (roll.developing_count > 0) {
    const total = Math.max(1, roll.total_frames);
    const done = Math.min(total, roll.contact_ready_count);
    const rawPct = (done / total) * 100;
    return {
      mode: "developing",
      done,
      total,
      fillPct: done === 0 ? 4 : Math.round(Math.min(98, Math.max(6, rawPct))),
      stepRoom: Math.max(2, Math.round((0.82 / total) * 100)),
    };
  }
  return null;
}

const CANISTER_RETRY_DELAYS_MS = [400, 1200];

function withRetryParam(url: string, retry: number): string {
  if (retry <= 0 || !url) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}r=${retry}`;
}

export function CanisterCard({
  roll,
  indicators = null,
  onOpenRoll,
  onLongPress,
  isQuickMenuOpen = false,
  edgeSide = null,
  transferProgress = null,
}: CanisterCardProps) {
  const unexposed = isRollUndeveloped(roll);
  const stockMeta = getStockMeta(roll.default_stock);
  const canisterPng = unexposed ? UNEXPOSED_CANISTER_IMAGE : stockMeta.canisterImage;
  const [imgStage, setImgStage] = useState<"webp" | "png" | "unexposed">("webp");
  const [imgRetry, setImgRetry] = useState(0);
  const [reflectionHidden, setReflectionHidden] = useState(false);
  const [reflectionRetry, setReflectionRetry] = useState(0);
  const [isPressingLong, setIsPressingLong] = useState(false);

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const startCoordRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);
  const mainRetryTimerRef = useRef<number | null>(null);
  const reflRetryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (mainRetryTimerRef.current !== null) {
      window.clearTimeout(mainRetryTimerRef.current);
      mainRetryTimerRef.current = null;
    }
    if (reflRetryTimerRef.current !== null) {
      window.clearTimeout(reflRetryTimerRef.current);
      reflRetryTimerRef.current = null;
    }
    setImgStage("webp");
    setImgRetry(0);
    setReflectionHidden(false);
    setReflectionRetry(0);
  }, [canisterPng]);

  useEffect(() => {
    return () => {
      if (mainRetryTimerRef.current !== null) window.clearTimeout(mainRetryTimerRef.current);
      if (reflRetryTimerRef.current !== null) window.clearTimeout(reflRetryTimerRef.current);
    };
  }, []);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    startCoordRef.current = null;
    setIsPressingLong(false);
  };

  useEffect(() => () => cancelLongPress(), []);

  const isUnexposedAsset = unexposed || imgStage === "unexposed";
  const resolvedPng = isUnexposedAsset ? UNEXPOSED_CANISTER_IMAGE : canisterPng;
  const resolvedWebp = resolvedPng.replace(/\.png(?=$|\?)/i, ".webp");
  const resolvedThumbWebp = isUnexposedAsset
    ? UNEXPOSED_CANISTER_THUMB
    : stockMeta.canisterThumbImage;
  const activeCanisterRawSrc = withRetryParam(
    imgStage === "png" ? resolvedPng : resolvedWebp,
    imgRetry
  );
  const activeReflectionRawSrc = withRetryParam(resolvedThumbWebp, reflectionRetry);
  const [cachedMainSrc, setCachedMainSrc] = useState<string | null>(() =>
    peekCachedObjectUrl(activeCanisterRawSrc)
  );
  const [cachedReflSrc, setCachedReflSrc] = useState<string | null>(() =>
    peekCachedObjectUrl(activeReflectionRawSrc)
  );

  useEffect(() => {
    const hit = peekCachedObjectUrl(activeCanisterRawSrc);
    if (hit) {
      setCachedMainSrc(hit);
      return;
    }
    let cancelled = false;
    void resolveCachedImageUrl(activeCanisterRawSrc).then((objUrl) => {
      if (!cancelled) setCachedMainSrc(objUrl ?? activeCanisterRawSrc);
    });
    return () => {
      cancelled = true;
    };
  }, [activeCanisterRawSrc]);

  useEffect(() => {
    if (reflectionHidden) return;
    const hit = peekCachedObjectUrl(activeReflectionRawSrc);
    if (hit) {
      setCachedReflSrc(hit);
      return;
    }
    let cancelled = false;
    void resolveCachedImageUrl(activeReflectionRawSrc).then((objUrl) => {
      if (!cancelled) setCachedReflSrc(objUrl ?? activeReflectionRawSrc);
    });
    return () => {
      cancelled = true;
    };
  }, [activeReflectionRawSrc, reflectionHidden]);

  const activeCanisterSrc = cachedMainSrc ?? activeCanisterRawSrc;
  const activeReflectionSrc = cachedReflSrc ?? activeReflectionRawSrc;
  const edgeClass =
    edgeSide === "both"
      ? "is-edge-left is-edge-right"
      : edgeSide === "left"
        ? "is-edge-left"
        : edgeSide === "right"
          ? "is-edge-right"
          : "";
  const activity = getActivityState(roll);
  const [creepPct, setCreepPct] = useState<number>(activity?.fillPct ?? 0);
  const activityMode = activity?.mode ?? null;
  const activityFillPct = activity?.fillPct ?? 0;
  const activityStepRoom = activity?.stepRoom ?? 0;

  useEffect(() => {
    if (!activityMode) {
      setCreepPct(0);
      return;
    }
    setCreepPct((prev) => (prev > activityFillPct + activityStepRoom || prev < activityFillPct ? activityFillPct : prev));
    const ceiling = Math.min(96, activityFillPct + activityStepRoom);
    const id = window.setInterval(() => {
      setCreepPct((prev) => {
        const base = Math.max(prev, activityFillPct);
        if (base >= ceiling) return base;
        const delta = Math.max(0.35, (ceiling - base) * 0.14);
        return Math.min(ceiling, Number((base + delta).toFixed(2)));
      });
    }, 450);
    return () => window.clearInterval(id);
  }, [activityMode, activityFillPct, activityStepRoom]);

  const dateLabel = formatRollMonthDay(roll.captured_at, roll.created_at);
  const dirtyCount = roll.dirty_print_count ?? 0;
  const printReadyCount = roll.print_ready_count ?? 0;
  const selectedDenom = Math.max(1, roll.selected_count || roll.total_frames);
  const shelfInlayState = (() => {
    if (roll.total_frames === 0 && !roll.raw_purged) return { kind: "empty" as const, pct: 0, hasDirty: false };
    if (!roll.stock_locked && roll.total_frames > 0) return { kind: "latent" as const, pct: 0, hasDirty: false };
    if (activity) return { kind: "active" as const, pct: 0, hasDirty: false };
    if (roll.raw_purged) return { kind: "purged" as const, pct: 100, hasDirty: false };
    if (printReadyCount === 0 && dirtyCount === 0) return { kind: "proofed" as const, pct: 0, hasDirty: false };
    const cleanPct = Math.min(100, Math.round((printReadyCount / selectedDenom) * 100));
    if (dirtyCount === 0 && printReadyCount >= selectedDenom) {
      return { kind: "completed" as const, pct: 100, hasDirty: false };
    }
    return {
      kind: "partial" as const,
      pct: Math.max(14, cleanPct),
      hasDirty: dirtyCount > 0,
    };
  })();

  return (
    <button
      ref={btnRef}
      type="button"
      data-roll-state={shelfInlayState.kind}
      className={`canister-card is-state-${shelfInlayState.kind} ${activity ? `is-${activity.mode}` : ""} ${
        isPressingLong || isQuickMenuOpen ? "is-long-pressed" : ""
      }`}
      onContextMenu={(e) => e.preventDefault()}
      onTouchStart={(e) => {
        if (!onLongPress || e.touches.length !== 1) {
          cancelLongPress();
          return;
        }
        const t = e.touches[0];
        startCoordRef.current = { x: t.clientX, y: t.clientY };
        suppressNextClickRef.current = false;
        longPressTimerRef.current = window.setTimeout(() => {
          longPressTimerRef.current = null;
          suppressNextClickRef.current = true;
          setIsPressingLong(true);
          playMechanicalSound("latch");
          if (typeof navigator !== "undefined" && navigator.vibrate) {
            navigator.vibrate(12);
          }
          if (btnRef.current) {
            onLongPress(roll, btnRef.current);
          }
        }, 400);
      }}
      onTouchMove={(e) => {
        if (!startCoordRef.current) return;
        if (e.touches.length !== 1) {
          cancelLongPress();
          return;
        }
        const t = e.touches[0];
        if (Math.hypot(t.clientX - startCoordRef.current.x, t.clientY - startCoordRef.current.y) >= 8) {
          cancelLongPress();
        }
      }}
      onTouchEnd={() => {
        cancelLongPress();
      }}
      onTouchCancel={() => {
        cancelLongPress();
      }}
      onClick={() => {
        if (suppressNextClickRef.current) {
          suppressNextClickRef.current = false;
          return;
        }
        onOpenRoll(roll.id);
      }}
      aria-label={`${roll.title} · ${unexposed ? "UNEXPOSED" : stockMeta.shortName} · ${roll.total_frames}/${roll.max_frames}`}
    >
      <div className="canister-stage">
        <span className="canister-cast-shadow" aria-hidden="true" />
        <span className="canister-contact-ao" aria-hidden="true" />
        {(activity || indicators?.activeBackgroundLabel) && (
          <span
            className={`canister-optical-spill is-${activity?.mode ?? "developing"}`}
            aria-hidden="true"
          />
        )}
        {indicators?.canisterLamp &&
          (indicators.canisterLamp !== "running" ||
            (!activity && !indicators.activeBackgroundLabel)) && (
            <span
              className={`canister-pilot-lamp pilot-lamp is-${indicators.canisterLamp}`}
              data-testid={`canister-lamp-${roll.id}`}
              aria-hidden="true"
            />
          )}
        {!reflectionHidden && (
          <img
            src={activeReflectionSrc}
            alt=""
            aria-hidden="true"
            className="canister-deck-reflection"
            loading="eager"
            decoding="async"
            draggable={false}
            onError={() => {
              if (reflectionRetry < CANISTER_RETRY_DELAYS_MS.length) {
                const delay = CANISTER_RETRY_DELAYS_MS[reflectionRetry];
                reflRetryTimerRef.current = window.setTimeout(() => {
                  reflRetryTimerRef.current = null;
                  setReflectionRetry((r) => r + 1);
                }, delay);
              } else {
                setReflectionHidden(true);
              }
            }}
          />
        )}
        <div key={resolvedWebp} className="canister-picture">
          <img
            src={activeCanisterSrc}
            alt={unexposed ? "Unexposed 35mm Canister" : stockMeta.displayName}
            className={`canister-asset ${isUnexposedAsset ? "is-unexposed-asset" : ""}`}
            data-roll-canister={roll.id}
            loading="eager"
            decoding="async"
            draggable={false}
            onError={() => {
              if (imgStage === "webp") {
                if (imgRetry < CANISTER_RETRY_DELAYS_MS.length) {
                  const delay = CANISTER_RETRY_DELAYS_MS[imgRetry];
                  mainRetryTimerRef.current = window.setTimeout(() => {
                    mainRetryTimerRef.current = null;
                    setImgRetry((r) => r + 1);
                  }, delay);
                } else {
                  setImgRetry(0);
                  setImgStage("png");
                }
              } else if (imgStage === "png" && !unexposed) {
                setImgRetry(0);
                setImgStage("unexposed");
              }
            }}
          />
          <span
            className={`canister-ambient-mask ${edgeClass}`}
            style={{ "--canister-mask-url": `url("${resolvedWebp}")` } as CSSProperties}
            aria-hidden="true"
          />
          {!unexposed && roll.donor_shell?.peel_available && (
            <svg
              className="peel-corner-cue"
              viewBox="0 0 28 28"
              fill="none"
              aria-hidden="true"
            >
              <path d="M12 1L27 1L27 16Z" fill="#0B0A08" fillOpacity="0.9" />
              <path
                d="M12 1C15.2 6.8 17.1 10.6 18 14C21.4 14.9 24.4 15.6 27 16L12 1Z"
                fill="#EAE2D0"
              />
              <path
                d="M12 1L18 14L27 16"
                stroke="rgba(165, 148, 120, 0.72)"
                strokeWidth="0.7"
              />
            </svg>
          )}
        </div>
        {shelfInlayState.kind !== "empty" &&
          shelfInlayState.kind !== "proofed" &&
          shelfInlayState.kind !== "active" && (
            <span
              className={`canister-shelf-inlay is-${shelfInlayState.kind} ${
                shelfInlayState.hasDirty ? "has-dirty" : ""
              }`}
              data-testid={`canister-inlay-${roll.id}`}
              aria-hidden="true"
            >
              {shelfInlayState.kind === "latent" && <span className="inlay-latent-pip" />}
              {(shelfInlayState.kind === "partial" ||
                shelfInlayState.kind === "completed" ||
                shelfInlayState.kind === "purged") && (
                <span
                  className="inlay-fill-bar"
                  style={{ width: `${shelfInlayState.pct}%` }}
                />
              )}
              {shelfInlayState.hasDirty && <span className="inlay-dirty-tip" />}
            </span>
          )}
      </div>

      <div className="canister-caption">
        <div className="canister-line-title" title={roll.title}>
          {roll.title}
        </div>
        {transferProgress && transferProgress.total > 0 ? (
          <div className="canister-telemetry-strip is-transfer" aria-live="polite">
            <div className="canister-telemetry-row mono">
              <span className="canister-telemetry-dot" aria-hidden="true" />
              <span className="canister-telemetry-label">
                {transferProgress.label} {transferProgress.done}/{transferProgress.total}
              </span>
            </div>
            <div className="canister-telemetry-track" aria-hidden="true">
              <span
                className="canister-telemetry-fill is-brass"
                style={{
                  transform: `scaleX(${Math.max(
                    0.04,
                    Math.min(1, transferProgress.done / transferProgress.total)
                  ).toFixed(4)})`,
                }}
              />
            </div>
          </div>
        ) : activity ? (
          <div
            className={`canister-telemetry-strip is-${activity.mode}`}
            aria-live="polite"
          >
            <div className="canister-telemetry-row mono">
              <span className="canister-telemetry-dot" aria-hidden="true" />
              <span className="canister-telemetry-label">
                {activity.done}/{activity.total}
              </span>
            </div>
            <div className="canister-telemetry-track" aria-hidden="true">
              <span
                className="canister-telemetry-fill"
                style={{
                  transform: `scaleX(${(
                    Math.min(100, Math.max(4, Math.max(activity.fillPct, creepPct))) / 100
                  ).toFixed(4)})`,
                }}
              />
            </div>
          </div>
        ) : indicators?.activeBackgroundLabel ? (
          <div className="canister-telemetry-strip is-developing" aria-live="polite">
            <div className="canister-telemetry-row mono">
              <span className="canister-telemetry-dot" aria-hidden="true" />
              <span className="canister-telemetry-label">
                {indicators.activeBackgroundLabel}
              </span>
            </div>
          </div>
        ) : (
          <div className={`canister-line-meta ${unexposed ? "is-unexposed" : ""}`}>
            {unexposed ? (
              <span>
                UNEXPOSED · {roll.total_frames}/{roll.max_frames}
              </span>
            ) : (
              <span>
                {dateLabel} · {roll.total_frames}/{roll.max_frames}
              </span>
            )}
          </div>
        )}
      </div>
    </button>
  );
}
