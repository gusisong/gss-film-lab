import { useEffect, useState } from "react";
import {
  RollSummary,
  UNEXPOSED_CANISTER_IMAGE,
  getStockMeta,
} from "../types/api";

interface CanisterCardProps {
  roll: RollSummary;
  onOpenRoll: (rollId: string) => void;
}

export function isRollUndeveloped(roll: RollSummary): boolean {
  return !roll.stock_locked;
}

function formatRollMonthDay(iso: string): string {
  // Expected ISO like "2026-12-04T16:10:00..." or "2026-12-04 16:10:00"
  const m = iso.match(/^\d{4}-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}.${m[2]}`;
  return iso.slice(5, 10).replace(/-/g, ".");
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

export function CanisterCard({ roll, onOpenRoll }: CanisterCardProps) {
  const unexposed = !roll.stock_locked;
  const stockMeta = getStockMeta(roll.default_stock);
  const canisterPng = unexposed ? UNEXPOSED_CANISTER_IMAGE : stockMeta.canisterImage;
  const [imgFallback, setImgFallback] = useState(false);

  useEffect(() => {
    setImgFallback(false);
  }, [canisterPng]);

  const resolvedPng = imgFallback ? UNEXPOSED_CANISTER_IMAGE : canisterPng;
  const resolvedWebp = resolvedPng.replace(/\.png$/i, ".webp");
  const tank = getTankState(roll);
  const dateLabel = formatRollMonthDay(roll.captured_at ?? roll.created_at);

  return (
    <button
      type="button"
      className="canister-card"
      onClick={() => onOpenRoll(roll.id)}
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

        {tank && (
          <div
            className={`borosilicate-tank is-${tank.mode}`}
            aria-hidden="true"
          >
            <div
              className="borosilicate-fluid"
              style={{ height: `${tank.fillPct}%` }}
            >
              <svg
                className="borosilicate-meniscus"
                viewBox="0 0 120 14"
                preserveAspectRatio="none"
              >
                <path
                  d="M0 7 Q 30 2 60 7 T 120 7 L 120 14 L 0 14 Z"
                  fill="currentColor"
                />
                <path
                  d="M0 7 Q 30 2 60 7 T 120 7"
                  fill="none"
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth="1.2"
                />
              </svg>
            </div>
            <span className="borosilicate-specular" />
          </div>
        )}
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
