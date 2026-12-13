import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  RollSummary,
  UNEXPOSED_CANISTER_IMAGE,
  UNEXPOSED_CANISTER_THUMB,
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
  edgeSide?: "left" | "right" | "both" | null;
}

export function isRollUndeveloped(roll: RollSummary): boolean {
  return !roll.stock_locked || (roll.total_frames === 0 && !roll.raw_purged);
}

function getTankState(roll: RollSummary): {
  mode: "developing" | "printing";
  fillPct: number;
  stepRoom: number;
} | null {
  if (roll.printing_count > 0) {
    const denom = Math.max(1, roll.selected_count || roll.total_frames);
    const ratio = roll.print_ready_count / denom;
    return {
      mode: "printing",
      fillPct: Math.round(Math.min(92, Math.max(22, 22 + ratio * 70))),
      stepRoom: Math.max(6, Math.round(70 / denom)),
    };
  }
  if (roll.developing_count > 0) {
    const denom = Math.max(1, roll.total_frames);
    const ratio = roll.contact_ready_count / denom;
    return {
      mode: "developing",
      fillPct: Math.round(Math.min(92, Math.max(22, 22 + ratio * 70))),
      stepRoom: Math.max(6, Math.round(70 / denom)),
    };
  }
  return null;
}

export function CanisterCard({
  roll,
  onOpenRoll,
  onLongPress,
  isQuickMenuOpen = false,
  edgeSide = null,
}: CanisterCardProps) {
  const unexposed = isRollUndeveloped(roll);
  const stockMeta = getStockMeta(roll.default_stock);
  const canisterPng = unexposed ? UNEXPOSED_CANISTER_IMAGE : stockMeta.canisterImage;
  const [imgFallback, setImgFallback] = useState(false);
  const [reflectionHidden, setReflectionHidden] = useState(false);
  const [isPressingLong, setIsPressingLong] = useState(false);

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const startCoordRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    setImgFallback(false);
    setReflectionHidden(false);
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

  const isUnexposedAsset = unexposed || imgFallback;
  const resolvedPng = isUnexposedAsset ? UNEXPOSED_CANISTER_IMAGE : canisterPng;
  const resolvedWebp = resolvedPng.replace(/\.png$/i, ".webp");
  const resolvedThumbWebp = isUnexposedAsset
    ? UNEXPOSED_CANISTER_THUMB
    : stockMeta.canisterThumbImage;
  const edgeClass =
    edgeSide === "both"
      ? "is-edge-left is-edge-right"
      : edgeSide === "left"
        ? "is-edge-left"
        : edgeSide === "right"
          ? "is-edge-right"
          : "";
  const tank = getTankState(roll);
  const [creepPct, setCreepPct] = useState<number>(tank?.fillPct ?? 0);
  const tankMode = tank?.mode ?? null;
  const tankFillPct = tank?.fillPct ?? 0;
  const tankStepRoom = tank?.stepRoom ?? 0;

  useEffect(() => {
    if (!tankMode) {
      setCreepPct(0);
      return;
    }
    setCreepPct((prev) => Math.max(prev, tankFillPct));
    const ceiling = Math.min(94, tankFillPct + tankStepRoom);
    const id = window.setInterval(() => {
      setCreepPct((prev) => {
        const base = Math.max(prev, tankFillPct);
        if (base >= ceiling) return base;
        const delta = Math.max(0.4, (ceiling - base) * 0.14);
        return Math.min(ceiling, Number((base + delta).toFixed(2)));
      });
    }, 400);
    return () => window.clearInterval(id);
  }, [tankMode, tankFillPct, tankStepRoom]);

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
        <span className="canister-cast-shadow" aria-hidden="true" />
        <span className="canister-contact-ao" aria-hidden="true" />
        {!reflectionHidden && (
          <img
            src={resolvedThumbWebp}
            alt=""
            aria-hidden="true"
            className="canister-deck-reflection"
            loading="eager"
            draggable={false}
            onError={() => setReflectionHidden(true)}
          />
        )}
        <picture key={resolvedWebp} className="canister-picture">
          <source srcSet={resolvedWebp} type="image/webp" />
          <img
            src={resolvedPng}
            alt={unexposed ? "Unexposed 35mm Canister" : stockMeta.displayName}
            className={`canister-asset ${isUnexposedAsset ? "is-unexposed-asset" : ""}`}
            data-roll-canister={roll.id}
            loading="eager"
            draggable={false}
            onError={() => {
              if (!unexposed && !imgFallback) setImgFallback(true);
            }}
          />
          <span
            className={`canister-ambient-mask ${edgeClass}`}
            style={{ "--canister-mask-url": `url("${resolvedWebp}")` } as CSSProperties}
            aria-hidden="true"
          />
          {tank && (
            <BorosilicateTankOverlay
              mode={tank.mode}
              fillPct={Math.max(tank.fillPct, creepPct)}
            />
          )}
        </picture>
      </div>

      <div className="canister-caption">
        <div className="canister-line-title" title={roll.title}>
          {roll.title}
        </div>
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
      </div>
    </button>
  );
}
