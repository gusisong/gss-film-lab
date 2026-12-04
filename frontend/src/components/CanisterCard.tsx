/**
 * Decoupled 35mm Canister Card component for the Roll Shelf.
 * P2 extension boundary: keep canister visual & route invocation isolated here.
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
  const d = iso.slice(0, 10);
  return d.replace(/-/g, ".");
}

export function CanisterCard({ roll, onOpenRoll }: CanisterCardProps) {
  const undeveloped = isRollUndeveloped(roll);
  const stockMeta = getStockMeta(roll.default_stock);
  const canisterSrc = undeveloped ? UNEXPOSED_CANISTER_IMAGE : stockMeta.canisterImage;

  const statusText = roll.raw_purged
    ? "原片已清"
    : undeveloped
      ? `潜影 ${roll.latent_count}`
      : roll.print_ready_count > 0
        ? `已精冲 ${roll.print_ready_count}`
        : roll.total_frames === 0
          ? "空暗盒"
          : `小样 ${roll.contact_ready_count}`;

  const statusTone = roll.raw_purged
    ? "var(--text-muted)"
    : undeveloped
      ? "var(--accent-safelight-bright)"
      : roll.print_ready_count > 0
        ? "var(--state-ready)"
        : "var(--text-secondary)";

  return (
    <button
      type="button"
      className="canister-card"
      onClick={() => onOpenRoll(roll.id)}
      aria-label={`${roll.title} · ${undeveloped ? "未定卷潜影" : stockMeta.shortName}`}
    >
      <div className="canister-stage">
        <img
          src={canisterSrc}
          alt={undeveloped ? "未定卷纯黑分装暗盒" : stockMeta.displayName}
          className="canister-asset"
          loading="lazy"
          draggable={false}
        />
      </div>

      <div className="canister-caption mono">
        <div className="canister-line-title" title={roll.title}>
          {roll.title}
        </div>
        <div className="canister-line-stock">
          <span>{undeveloped ? "未定卷 · 潜影" : stockMeta.shortName}</span>
          <span>
            {roll.total_frames}/{roll.max_frames}
          </span>
        </div>
        <div className="canister-line-status">
          <span>{formatRollDate(roll.created_at)}</span>
          <span style={{ color: statusTone }}>{statusText}</span>
        </div>
      </div>
    </button>
  );
}
