import {
  IconCloud,
  IconCloudOffline,
  IconLocalStorage,
  IconSync,
} from "../icons/EtchedIcons";

export type OfflineBadgeMode = "local" | "cloud" | "packing" | "offline" | "sync";

interface OfflineModeBadgeProps {
  mode: OfflineBadgeMode;
  variant?: "pill" | "glyph";
  count?: number;
  label?: string;
  compact?: boolean;
  size?: number;
  className?: string;
  testId?: string;
}

/**
 * Unified West German etched signifier (ADR-050):
 * - `variant="glyph"`: borderless, backgroundless pure icon micro-signifier for
 *   primary surfaces (Dry Cabinet canisters, TopBar, RollWorkspaceHeader).
 *   Only shows a tiny numeric superscript when `mode === "sync" && count > 0`.
 * - `variant="pill"`: full hairline badge reserved exclusively for spacious
 *   2nd-level drawers (`OfflineLabHydrator`, `RollDataSheet`, `OfflineSyncDock`).
 */
export function OfflineModeBadge({
  mode,
  variant = "pill",
  count,
  label,
  compact = false,
  size,
  className = "",
  testId,
}: OfflineModeBadgeProps) {
  if (variant === "glyph") {
    const iconSize = size ?? (compact ? 11 : 15);
    return (
      <span
        className={`offline-mode-glyph is-${mode} ${compact ? "is-compact" : ""} ${className}`}
        data-testid={testId}
        data-offline-mode={mode}
        aria-hidden="true"
      >
        {mode === "cloud" && <IconCloud size={iconSize} />}
        {mode === "local" && <IconLocalStorage size={iconSize} />}
        {mode === "offline" && <IconCloudOffline size={iconSize} />}
        {mode === "sync" && <IconSync size={iconSize} />}
        {mode === "packing" && <span className="offline-pack-pulse" />}
        {mode === "sync" && typeof count === "number" && count > 0 && (
          <span className="offline-glyph-count mono">{count > 99 ? "99" : count}</span>
        )}
      </span>
    );
  }

  const defaultLabel =
    mode === "local"
      ? "LOCAL"
      : mode === "cloud"
        ? "CLOUD"
        : mode === "offline"
          ? "OFFLINE"
          : mode === "sync"
            ? count && count > 0
              ? `SYNC ${count}`
              : "SYNC"
            : "SYNCING";

  const iconSize = size ?? (compact ? 10 : 12);

  return (
    <span
      className={`offline-mode-badge is-${mode} ${compact ? "is-compact" : ""} mono ${className}`}
      data-testid={testId}
      data-offline-mode={mode}
    >
      {mode === "cloud" && <IconCloud size={iconSize} />}
      {mode === "local" && <IconLocalStorage size={iconSize} />}
      {mode === "offline" && <IconCloudOffline size={iconSize} />}
      {mode === "sync" && <IconSync size={iconSize} />}
      {mode === "packing" && <span className="offline-pack-pulse" aria-hidden="true" />}
      <span>{label ?? defaultLabel}</span>
    </span>
  );
}
