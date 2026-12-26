import { ReactNode } from "react";

export interface ChipItem<T extends string> {
  id: T;
  label: ReactNode;
  count?: number;
  active?: boolean;
  highlight?: boolean;
  title?: string;
  testId?: string;
  disabled?: boolean;
}

export interface ChipStripProps<T extends string> {
  items: readonly ChipItem<T>[];
  onSelect: (id: T) => void;
  variant?: "rect" | "pill";
  ariaLabel?: string;
  role?: "tablist" | "group";
  mono?: boolean;
  noDrawerDrag?: boolean;
  className?: string;
}

export function ChipStrip<T extends string>({
  items,
  onSelect,
  variant = "rect",
  ariaLabel,
  role = "group",
  mono = true,
  noDrawerDrag = true,
  className = "",
}: ChipStripProps<T>) {
  const classes = ["ui-chip-strip", mono ? "mono" : "", className].filter(Boolean).join(" ");

  return (
    <div
      className={classes}
      role={role}
      aria-label={ariaLabel}
      data-no-drawer-drag={noDrawerDrag ? "true" : undefined}
    >
      {items.map((item) => {
        const isActive = Boolean(item.active);
        const chipClasses = [
          "ui-chip",
          variant === "pill" ? "is-pill" : "",
          item.highlight ? "is-highlight" : "",
          isActive ? "is-active" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <button
            key={item.id || "__empty__"}
            type="button"
            role={role === "tablist" ? "tab" : undefined}
            aria-selected={role === "tablist" ? isActive : undefined}
            aria-pressed={role === "group" ? isActive : undefined}
            title={item.title}
            data-testid={item.testId}
            disabled={item.disabled}
            className={chipClasses}
            onClick={() => onSelect(item.id)}
          >
            <span>{item.label}</span>
            {item.count !== undefined && <span className="ui-chip-count">{item.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
