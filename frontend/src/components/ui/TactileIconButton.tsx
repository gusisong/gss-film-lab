import { ButtonHTMLAttributes } from "react";

export interface TactileIconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "hardware" | "surface";
  active?: boolean;
}

export function TactileIconButton({
  variant = "hardware",
  active = false,
  type = "button",
  className = "",
  ...rest
}: TactileIconButtonProps) {
  const classes = [
    "ui-tactile-btn",
    variant === "surface" ? "is-surface" : "",
    active ? "is-active" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return <button type={type} className={classes} {...rest} />;
}
