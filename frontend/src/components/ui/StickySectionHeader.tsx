import { ReactNode } from "react";

export interface StickySectionHeaderProps {
  label: ReactNode;
  count?: ReactNode;
  collapsible?: boolean;
  collapsed?: boolean;
  onClick?: () => void;
  action?: ReactNode;
  variant?: "frosted" | "cabinet";
  ariaLabel?: string;
  className?: string;
  labelClassName?: string;
  countClassName?: string;
}

export function StickySectionHeader({
  label,
  count,
  collapsible = false,
  collapsed = false,
  onClick,
  action,
  variant = "frosted",
  ariaLabel,
  className = "",
  labelClassName = "",
  countClassName = "",
}: StickySectionHeaderProps) {
  const isCabinet = variant === "cabinet";
  const classes = ["ui-sticky-header mono", isCabinet ? "is-cabinet" : "", className]
    .filter(Boolean)
    .join(" ");
  const lblClasses = ["ui-sticky-label", labelClassName].filter(Boolean).join(" ");
  const cntClasses = ["ui-sticky-count", countClassName].filter(Boolean).join(" ");

  if (isCabinet) {
    return (
      <button type="button" className={classes} onClick={onClick} aria-label={ariaLabel}>
        <span className={lblClasses}>{label}</span>
        {count !== undefined && count !== null && <span className={cntClasses}>{count}</span>}
      </button>
    );
  }

  return (
    <div className={classes}>
      <button
        type="button"
        className="ui-sticky-toggle"
        aria-expanded={collapsible ? !collapsed : undefined}
        aria-label={ariaLabel}
        onClick={onClick}
      >
        {collapsible && (
          <span className={`ui-sticky-caret ${collapsed ? "is-collapsed" : ""}`} aria-hidden="true">
            ▾
          </span>
        )}
        <span className={lblClasses}>{label}</span>
        {count !== undefined && count !== null && <span className={cntClasses}>{count}</span>}
      </button>
      {action}
    </div>
  );
}
