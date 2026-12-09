import { useEffect, useRef, useState } from "react";
import {
  RollSummary,
  UNEXPOSED_CANISTER_IMAGE,
  getStockMeta,
} from "../types/api";
import { BorosilicateTankOverlay } from "./BorosilicateTankOverlay";
import { formatRollMonthDay } from "../utils/dateFormat";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface CanisterCardProps {
  roll: RollSummary;
  onOpenRoll: (rollId: string) => void;
  onLongPress?: (roll: RollSummary, anchorEl: HTMLElement) => void;
  isQuickMenuOpen?: boolean;
}

export function isRollUndeveloped(roll: RollSummary): boolean {
  return !roll.stock_locked || (roll.total_frames === 0 && !roll.raw_purged);
}

function getTankState(roll: RollSummary): {
  mode: "developing" | "printing";
  fillPct: number;
} | null {
  if (roll.printing_count > 0) {
    const denom = Math.max(1, roll.selected_count || roll.total_frames);
    const ratio = roll.print_ready_count / denom;
    return {
      mode: "printing",
      fillPct: Math.round(Math.min(92, Math.max(22, 22 + ratio * 70))),
    };
  }
  if (roll.developing_count > 0) {
    const denom = Math.max(1, roll.total_frames);
    const ratio = roll.contact_ready_count / denom;
    return {
      mode: "developing",
      fillPct: Math.round(Math.min(92, Math.max(22, 22 + ratio * 70))),
    };
  }
  return null;
}

export function CanisterCard({
  roll,
  onOpenRoll,
  onLongPress,
  isQuickMenuOpen = false,
}: CanisterCardProps) {
  const unexposed = isRollUndeveloped(roll);
  const stockMeta = getStockMeta(roll.default_stock);
  const canisterPng = unexposed ? UNEXPOSED_CANISTER_IMAGE : stockMeta.canisterImage;
  const [imgFallback, setImgFallback] = useState(false);
  const [isPressingLong, setIsPressingLong] = useState(false);

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const startCoordRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    setImgFallback(false);
  }, [canisterPng]);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    startCoordRef.current = null;
    setIsPressingLong(false);
  };

  useEffect(() => () => cancelLongPress(), []);

  const resolvedPng = imgFallback ? UNEXPOSED_CANISTER_IMAGE : canisterPng;
  const resolvedWebp = resolvedPng.replace(/\.png$/i, ".webp");
  const tank = getTankState(roll);
  const dateLabel = formatRollMonthDay(roll.captured_at, roll.created_at);

  return (
    <button
      ref={btnRef}
      type="button"
      className={`canister-card ${isPressingLong || isQuickMenuOpen ? "is-long-pressed" : ""}`}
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
        <span className="canister-contact-shadow" aria-hidden="true" />
        <picture className="canister-picture">
          <source srcSet={resolvedWebp} type="image/webp" />
          <img
            src={resolvedPng}
            alt={unexposed ? "Unexposed 35mm Canister" : stockMeta.displayName}
            className="canister-asset"
            data-roll-canister={roll.id}
            loading="lazy"
            draggable={false}
            onError={() => {
              if (!unexposed && !imgFallback) setImgFallback(true);
            }}
          />
        </picture>

        {tank && <BorosilicateTankOverlay mode={tank.mode} fillPct={tank.fillPct} />}
      </div>

      <div className="canister-caption">
        <div className="canister-line-title" title={roll.title}>
          {roll.title}
        </div>
        <div className={`canister-line-meta mono ${unexposed ? "is-unexposed" : ""}`}>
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
      </div>
    </button>
  );
}
