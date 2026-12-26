import { CSSProperties, ReactNode } from "react";
import { playMechanicalSound } from "../../utils/mechanicalAudio";

export interface SegmentedOption<T extends string> {
  id: T;
  label?: ReactNode;
  count?: number;
  icon?: ReactNode;
  ariaLabel?: string;
  title?: string;
  testId?: string;
  disabled?: boolean;
}

export interface SegmentedSwitchProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  size?: "sm" | "md";
  variant?: "text" | "icon";
  fullWidth?: boolean;
  brassActive?: boolean;
  mono?: boolean;
  disabled?: boolean;
  role?: "tablist" | "group";
  ariaLabel?: string;
  sound?: boolean;
  className?: string;
}

export function SegmentedSwitch<T extends string>({
  options,
  value,
  onChange,
  size = "sm",
  variant = "text",
  fullWidth = false,
  brassActive = false,
  mono = true,
  disabled = false,
  role = "group",
  ariaLabel,
  sound = true,
  className = "",
}: SegmentedSwitchProps<T>) {
  const activeIdx = Math.max(
    0,
    options.findIndex((opt) => opt.id === value)
  );
  const style = {
    "--seg-count": options.length,
    "--seg-index": activeIdx,
  } as CSSProperties;

  const containerClasses = [
    "ui-seg",
    size === "md" ? "is-md" : "",
    variant === "icon" ? "is-icon" : "",
    fullWidth ? "is-full" : "",
    brassActive ? "is-brass-active" : "",
    mono ? "mono" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={containerClasses} style={style} role={role} aria-label={ariaLabel}>
      <span className="ui-seg-thumb" aria-hidden="true" />
      {options.map((opt) => {
        const isActive = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role={role === "tablist" ? "tab" : undefined}
            aria-selected={role === "tablist" ? isActive : undefined}
            aria-pressed={role === "group" ? isActive : undefined}
            aria-label={opt.ariaLabel}
            title={opt.title}
            data-testid={opt.testId}
            disabled={disabled || opt.disabled}
            className={`ui-seg-btn ${isActive ? "is-active" : ""}`}
            onClick={() => {
              if (!isActive && sound) playMechanicalSound("detent");
              onChange(opt.id);
            }}
          >
            {opt.icon}
            {opt.label !== undefined && <span>{opt.label}</span>}
            {opt.count !== undefined && <span className="ui-seg-count">{opt.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
