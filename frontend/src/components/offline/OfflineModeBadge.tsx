import { IconCloud, IconLocalStorage, IconSync } from "../icons/EtchedIcons";

export type OfflineBadgeMode = "local" | "cloud" | "packing" | "offline" | "sync";

interface OfflineModeBadgeProps {
  mode: OfflineBadgeMode;
  label?: string;
  compact?: boolean;
  className?: string;
  testId?: string;
}

/**
 * Etched West German micro-badge signaling LOCAL (offline-ready) vs CLOUD (online-only)
 * availability across TopBar, Dry Cabinet canisters, Roll Workspace, and Hydrator (ADR-049).
 */
export function OfflineModeBadge({
  mode,
  label,
  compact = false,
  className = "",
  testId,
}: OfflineModeBadgeProps) {
  const defaultLabel =
    mode === "local"
      ? "LOCAL"
      : mode === "cloud"
        ? "CLOUD"
        : mode === "offline"
          ? "OFFLINE"
          : mode === "sync"
            ? "SYNC"
            : "PACK";

  const iconSize = compact ? 10 : 12;

  return (
    <span
      className={`offline-mode-badge is-${mode} ${compact ? "is-compact" : ""} mono ${className}`}
      data-testid={testId}
      data-offline-mode={mode}
    >
      {mode === "cloud" && <IconCloud size={iconSize} />}
      {(mode === "local" || mode === "offline") && <IconLocalStorage size={iconSize} />}
      {mode === "sync" && <IconSync size={iconSize} />}
      {mode === "packing" && <span className="offline-pack-pulse" aria-hidden="true" />}
      <span>{label ?? defaultLabel}</span>
    </span>
  );
}
