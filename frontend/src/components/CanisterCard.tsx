/**
 * 35mm Canister display inside the Dry-Cabinet Roll Shelf (ADR-015 & "Less is More").
 * Features:
 * - Zero rectangular card borders; canister stands directly on the continuous cabinet shelf
 * - Back-peeking masking-tape status sticker behind upper-right shoulder (never occludes front)
 * - Frame count (e.g. 14/36) tucked cleanly at bottom-right above the shelf edge
 * - Minimalist 2-line inscription below the shelf
 */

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
  return roll.total_frames > 0 && roll.contact_ready_count === 0 && roll.latent_count > 0;
}

function formatRollDate(iso: string): string {
  return iso.slice(5, 10).replace(/-/g, ".");
}

function getTapeSticker(
  roll: RollSummary,
  undeveloped: boolean
): { label: string; tone: "latent" | "contact" | "printed" | "purged" } | null {
  if (roll.total_frames === 0) return null;
  if (roll.raw_purged) return { label: "已归档", tone: "purged" };
  if (undeveloped) return { label: "潜影", tone: "latent" };
  if (roll.print_ready_count > 0) return { label: "已精冲", tone: "printed" };
  if (roll.contact_ready_count > 0) return { label: "小样", tone: "contact" };
  return null;
}

export function CanisterCard({ roll, onOpenRoll }: CanisterCardProps) {
  const undeveloped = isRollUndeveloped(roll);
  const stockMeta = getStockMeta(roll.default_stock);
  const canisterPng = undeveloped ? UNEXPOSED_CANISTER_IMAGE : stockMeta.canisterImage;
  const canisterWebp = canisterPng.replace(/\.png$/i, ".webp");
  const tape = getTapeSticker(roll, undeveloped);

  return (
    <button
      type="button"
      className="canister-card"
      onClick={() => onOpenRoll(roll.id)}
      aria-label={`${roll.title} · ${undeveloped ? "未定卷潜影" : stockMeta.shortName}`}
    >
      <div className="canister-stage">
        {tape && (
          <span className={`canister-tape-sticker mono ${tape.tone}`} aria-hidden="true">
            {tape.label}
          </span>
        )}
        <picture className="canister-picture">
          <source srcSet={canisterWebp} type="image/webp" />
          <img
            src={canisterPng}
            alt={undeveloped ? "未定卷纯黑分装暗盒" : stockMeta.displayName}
            className="canister-asset"
            loading="lazy"
            draggable={false}
          />
        </picture>
        <span className="canister-contact-shadow" aria-hidden="true" />
        <span className="canister-frame-badge mono">
          {roll.total_frames}/{roll.max_frames}
        </span>
      </div>

      <div className="canister-caption">
        <div className="canister-line-title" title={roll.title}>
          {roll.title}
        </div>
        <div className="canister-line-meta mono">
          <span>{undeveloped ? "UNEXPOSED" : stockMeta.shortName.toUpperCase()}</span>
          <span>·</span>
          <span>{formatRollDate(roll.created_at)}</span>
        </div>
      </div>
    </button>
  );
}
