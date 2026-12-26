import { ReactNode } from "react";

export interface DrawerHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  leadingIcon?: ReactNode;
  showDot?: boolean;
  showHandle?: boolean;
  actions?: ReactNode;
  className?: string;
  titleClassName?: string;
  subtitleClassName?: string;
  children?: ReactNode;
}

export function DrawerHeader({
  title,
  subtitle,
  leadingIcon,
  showDot = true,
  showHandle = true,
  actions,
  className = "",
  titleClassName = "",
  subtitleClassName = "",
  children,
}: DrawerHeaderProps) {
  const headClasses = ["drawer-head-bar", className].filter(Boolean).join(" ");
  const titleClasses = ["drawer-title-row mono", titleClassName].filter(Boolean).join(" ");
  const subClasses = ["drawer-subtitle mono", subtitleClassName].filter(Boolean).join(" ");

  const titleContent = (
    <div className="drawer-title-stack">
      <div className={titleClasses}>
        {showDot && <span className="drawer-title-dot" aria-hidden="true" />}
        <span>{title}</span>
      </div>
      {subtitle !== undefined && subtitle !== null && <div className={subClasses}>{subtitle}</div>}
    </div>
  );

  const headBar = (
    <div className={headClasses}>
      {leadingIcon ? (
        <div className="ui-drawer-header-lead">
          {leadingIcon}
          {titleContent}
        </div>
      ) : (
        titleContent
      )}
      {actions && <div className="ui-drawer-header-actions">{actions}</div>}
    </div>
  );

  if (!children) {
    return (
      <>
        {showHandle && <div className="drawer-handle-bar" aria-hidden="true" />}
        {headBar}
      </>
    );
  }

  return (
    <>
      {showHandle && <div className="drawer-handle-bar" aria-hidden="true" />}
      <header className="ui-drawer-header-wrap">
        {headBar}
        {children}
      </header>
    </>
  );
}
