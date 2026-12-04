/**
 * Decoupled 35mm Canister display for the de-carded Roll Shelf (ADR-015 & PWA Guide §2.1).
 * Uses <picture> with companion .webp + fallback .png, shelf hairline, contact shadow, and 4px LED.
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
  return iso.slice(0, 10).replace(/-/g, ".");
}

export function CanisterCard({ roll, onOpenRoll }: CanisterCardProps) {
  const undeveloped = isRollUndeveloped(roll);
  const stockMeta = getStockMeta(roll.default_stock);
  const canisterPng = undeveloped ? UNEXPOSED_CANISTER_IMAGE : stockMeta.canisterImage;
  const canisterWebp = canisterPng.replace(/\.png$/i, ".webp");

  const ledClass = roll.raw_purged
    ? "purged"
    : undeveloped
      ? "latent"
      : roll.print_ready_count > 0
        ? "printed"
        : roll.contact_ready_count > 0
          ? "contact"
          : "empty";

  const statusText = roll.raw_purged
    ? "原片已清"
    : undeveloped
      ? `潜影 ${roll.latent_count}`
      : roll.print_ready_count > 0
        ? `已精冲 ${roll.print_ready_count}`
        : roll.total_frames === 0
          ? "空暗盒"
          : `小样 ${roll.contact_ready_count}`;

  return (
    <button
      type="button"
      className="canister-card"
      onClick={() => onOpenRoll(roll.id)}
      aria-label={`${roll.title} · ${undeveloped ? "未定卷潜影" : stockMeta.shortName}`}
    >
      <div className="canister-stage">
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
        {undeveloped && <span className="canister-unexposed-tag mono">待指定胶卷</span>}
        <span className="canister-contact-shadow" aria-hidden="true" />
      </div>

      <div className="canister-caption mono">
        <div className="canister-line-title" title={roll.title}>
          {roll.title}
        </div>
        <div className="canister-line-stock">
          <span>{undeveloped ? "UNEXPOSED" : stockMeta.shortName.toUpperCase()}</span>
          <span>
            {roll.total_frames}/{roll.max_frames}
          </span>
        </div>
        <div className="canister-line-status">
          <span>{formatRollDate(roll.created_at)}</span>
          <span className="canister-led-group">
            <i className={`shelf-led ${ledClass}`} aria-hidden="true" />
            <span>{statusText}</span>
          </span>
        </div>
      </div>
    </button>
  );
}
