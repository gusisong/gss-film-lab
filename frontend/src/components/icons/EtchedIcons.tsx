import { SVGProps } from "react";

interface EtchedIconProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

function baseProps(size: number, className?: string, rest?: SVGProps<SVGSVGElement>): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: "0 0 18 18",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "square",
    strokeLinejoin: "miter",
    "aria-hidden": true,
    className: className ? `etched-icon ${className}` : "etched-icon",
    ...rest,
  };
}

/** Tier 1: Back chevron (<) */
export function IconBack({ size = 18, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polyline points="11.5 3.5 6 9 11.5 14.5" />
    </svg>
  );
}

/** Tier 1: Next chevron (>) */
export function IconNext({ size = 18, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polyline points="6.5 3.5 12 9 6.5 14.5" />
    </svg>
  );
}

/** Tier 1: Tactile rounded-square select box (hollow or checked inside) */
export function IconSelectBox({
  size = 18,
  checked = false,
  className,
  ...rest
}: EtchedIconProps & { checked?: boolean }) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2.75" y="2.75" width="12.5" height="12.5" rx="2.25" />
      {checked && <polyline points="5.75 9.25 8.1 11.6 12.5 6.8" strokeWidth={1.85} />}
    </svg>
  );
}

/** Tier 1: Overflow menu (···) */
export function IconMore({ size = 18, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="3" y="8.25" width="1.5" height="1.5" fill="currentColor" stroke="none" />
      <rect x="8.25" y="8.25" width="1.5" height="1.5" fill="currentColor" stroke="none" />
      <rect x="13.5" y="8.25" width="1.5" height="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Tier 1: 6x6 PrintFile negative sleeve */
export function IconSleeve6x6({ size = 18, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2" y="2.5" width="14" height="13" />
      <line x1="2" y1="6.75" x2="16" y2="6.75" />
      <line x1="2" y1="11.25" x2="16" y2="11.25" />
      <line x1="6.75" y1="2.5" x2="6.75" y2="15.5" />
      <line x1="11.25" y1="2.5" x2="11.25" y2="15.5" />
    </svg>
  );
}

/** Tier 1: Optical cotton paper mat border (PAPER edition) */
export function IconBorderPaper({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2.25" y="2.25" width="13.5" height="13.5" />
      <rect x="5" y="4.75" width="8" height="7" />
    </svg>
  );
}

/** Tier 1: ISO 1007 35mm sprocket border (35MM edition) */
export function IconBorder35mm({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="1.75" y="3.25" width="14.5" height="11.5" />
      <line x1="1.75" y1="5.75" x2="16.25" y2="5.75" strokeDasharray="1.6 1.5" />
      <line x1="1.75" y1="12.25" x2="16.25" y2="12.25" strokeDasharray="1.6 1.5" />
    </svg>
  );
}

/** Tier 1: Authentic 5-blade rotational Immich vortex emblem (matches real Immich app logo) */
const IMMICH_PETAL_ANGLES = [0, 72, 144, 216, 288] as const;

export function IconImmichAlbum({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg
      {...baseProps(size, className, rest)}
      fill="currentColor"
      stroke="none"
    >
      {IMMICH_PETAL_ANGLES.map((deg) => (
        <g key={deg} transform={`rotate(${deg} 9 9)`}>
          <path d="M 6.55 4.25 C 6.85 1.35, 11.45 1.35, 11.60 4.45 C 11.66 5.55, 11.20 6.55, 10.22 7.28 C 9.36 5.80, 7.95 4.80, 6.55 4.25 Z" />
        </g>
      ))}
    </svg>
  );
}

/** Alias kept for backward compatibility; renders the new 5-blade Immich vortex emblem. */
export const IconImmichJump = IconImmichAlbum;

/** Tier 1: 1:1 optical grain-focuser crosshair (Inspect 24MP) */
export function IconZoomInspect({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2.75" y="2.75" width="12.5" height="12.5" />
      <line x1="9" y1="5.75" x2="9" y2="12.25" />
      <line x1="5.75" y1="9" x2="12.25" y2="9" />
    </svg>
  );
}

/** Tier 1: 10x Optical Loupe */
export function IconLoupe10x({ size = 18, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <circle cx="8" cy="8" r="5" />
      <line x1="8" y1="5.75" x2="8" y2="10.25" />
      <line x1="5.75" y1="8" x2="10.25" y2="8" />
      <line x1="12" y1="12" x2="15.75" y2="15.75" />
    </svg>
  );
}

/** Tier 1: China-Red wax crayon & diagonal slash mark */
export function IconCrayonSlash({ size = 18, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <line x1="3" y1="15" x2="15" y2="3" />
      <polygon points="10.5 3.5 14.5 7.5 7.25 14.75 3.25 14.75 3.25 10.75" />
    </svg>
  );
}

/** Tier 1: Exposure rating (± boxed emblem) for EI */
export function IconExposureRating({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2.25" y="2.25" width="13.5" height="13.5" />
      <line x1="6.25" y1="6.75" x2="11.75" y2="6.75" />
      <line x1="9" y1="4.25" x2="9" y2="9.25" />
      <line x1="6.25" y1="12.25" x2="11.75" y2="12.25" />
    </svg>
  );
}

/** Tier 1: Developing Erlenmeyer flask for PUSH */
export function IconPushFlask({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <line x1="6.25" y1="2.5" x2="11.75" y2="2.5" />
      <polygon points="7.25 2.5 10.75 2.5 10.75 6.75 14.5 14.5 3.5 14.5 7.25 6.75" />
      <line x1="5.75" y1="11" x2="12.25" y2="11" />
    </svg>
  );
}

/** Tier 1: Reset draft dial */
export function IconReset({ size = 15, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polyline points="4 4.5 4 8 7.5 8" />
      <path d="M4.4 7.75A5.25 5.25 0 1 1 5.25 12.75" />
    </svg>
  );
}

/** Tier 1: Rename pencil */
export function IconPencil({ size = 15, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polygon points="12.5 2.75 15.25 5.5 6.25 14.5 3.5 14.5 3.5 11.75" />
      <line x1="10.5" y1="4.75" x2="13.25" y2="7.5" />
    </svg>
  );
}

/** Tier 1: Upload DNG */
export function IconUpload({ size = 15, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polyline points="5.5 7 9 3.5 12.5 7" />
      <line x1="9" y1="4" x2="9" y2="12" />
      <line x1="3.5" y1="15" x2="14.5" y2="15" />
    </svg>
  );
}

/** Tier 1: E-6 Lock plate */
export function IconLock({ size = 15, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="4" y="8" width="10" height="7" />
      <path d="M6.25 8V5.5A2.75 2.75 0 0 1 11.75 5.5V8" />
    </svg>
  );
}

/** Tier 1: Caret Up */
export function IconChevronUp({ size = 14, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polyline points="4 11.5 9 6.5 14 11.5" />
    </svg>
  );
}

/** Tier 1: Plus */
export function IconPlus({ size = 20, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <line x1="9" y1="3.5" x2="9" y2="14.5" />
      <line x1="3.5" y1="9" x2="14.5" y2="9" />
    </svg>
  );
}

/** Tier 1: PIN Backspace */
export function IconBackspace({ size = 18, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polygon points="6.5 4 15.5 4 15.5 14 6.5 14 2.25 9" />
      <line x1="8.75" y1="7" x2="12.75" y2="11" />
      <line x1="12.75" y1="7" x2="8.75" y2="11" />
    </svg>
  );
}

/** Tier 1: Shield alert for read-only archive */
export function IconShieldAlert({ size = 15, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polygon points="9 2.25 15 4.75 15 9.75 9 15.5 3 9.75 3 4.75" />
      <line x1="9" y1="6.25" x2="9" y2="10" />
      <rect x="8.25" y="11.75" width="1.5" height="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Tier 1: Dismiss (only for inline alert banner) */
export function IconDismiss({ size = 14, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <line x1="4.5" y1="4.5" x2="13.5" y2="13.5" />
      <line x1="13.5" y1="4.5" x2="4.5" y2="13.5" />
    </svg>
  );
}

/** Tier 2: Paterson developing tank (DEV / DEV +N) */
export function IconDevTank({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="4" y="5.5" width="10" height="10" />
      <rect x="3" y="3" width="12" height="2.5" />
      <line x1="7" y1="1.75" x2="11" y2="1.75" />
      <line x1="6.5" y1="10.5" x2="11.5" y2="10.5" />
    </svg>
  );
}

/** Tier 2: Opposing double arrows (RE-ROLL) */
export function IconReRoll({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polyline points="11.5 3.5 14.5 6.5 11.5 9.5" />
      <line x1="3.5" y1="6.5" x2="14" y2="6.5" />
      <polyline points="6.5 8.5 3.5 11.5 6.5 14.5" />
      <line x1="14.5" y1="11.5" x2="4" y2="11.5" />
    </svg>
  );
}

/** Tier 2: Darkroom optical enlarger (24M print) */
export function IconEnlarger({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <line x1="4" y1="2.5" x2="4" y2="15.5" />
      <line x1="2.5" y1="15.5" x2="15.5" y2="15.5" />
      <rect x="7" y="3" width="6.5" height="4.5" />
      <polygon points="8 7.5 12.5 7.5 13.75 10.5 6.75 10.5" />
      <line x1="4" y1="5.25" x2="7" y2="5.25" />
    </svg>
  );
}

/** Tier 2: Enlarger light source / condenser lamp (PROOF) */
export function IconLightSource({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polygon points="5.5 3.5 12.5 3.5 14 7.5 4 7.5" />
      <line x1="9" y1="10.5" x2="9" y2="15" />
      <line x1="5.25" y1="10.25" x2="3.5" y2="14" />
      <line x1="12.75" y1="10.25" x2="14.5" y2="14" />
    </svg>
  );
}

/** Tier 3: Destructive danger action (REMOVE / DISCARD / DELETE ROLL / PURGE RAW) */
export function IconTrash({ size = 15, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <line x1="3" y1="4.75" x2="15" y2="4.75" />
      <rect x="6.75" y="2.25" width="4.5" height="2.5" />
      <polygon points="4.5 4.75 13.5 4.75 12.75 15.5 5.25 15.5" />
      <line x1="7.5" y1="7.75" x2="7.5" y2="12.5" />
      <line x1="10.5" y1="7.75" x2="10.5" y2="12.5" />
    </svg>
  );
}

/** Tier 2: Minimal 3-rail horizontal faders (ADJ darkroom drawer trigger) */
export function IconDarkroomSliders({ size = 17, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <line x1="2.75" y1="4.5" x2="15.25" y2="4.5" />
      <rect x="6" y="3" width="2.5" height="3" fill="currentColor" />
      <line x1="2.75" y1="9" x2="15.25" y2="9" />
      <rect x="10.25" y="7.5" width="2.5" height="3" fill="currentColor" />
      <line x1="2.75" y1="13.5" x2="15.25" y2="13.5" />
      <rect x="4.5" y="12" width="2.5" height="3" fill="currentColor" />
    </svg>
  );
}

/** Tier 2: Darkroom Printer's Note / fountain-pen slip */
export function IconPrinterNote({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <path d="M3.5 2.75 H11 L14.5 6.25 V15.25 H3.5 Z" />
      <polyline points="11 2.75 11 6.25 14.5 6.25" />
      <line x1="6" y1="9" x2="12" y2="9" />
      <line x1="6" y1="12" x2="10.5" y2="12" />
    </svg>
  );
}

/** Tier 1: Re-read / circular refresh arrow */
export function IconRefresh({ size = 14, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <path d="M14.25 8.5 A5.5 5.5 0 1 1 12.6 4.6" />
      <polyline points="10.5 2.75 13.75 3.25 13.25 6.5" />
    </svg>
  );
}

/** Tier 2: 3-frame darkroom test strip */
export function IconTestStrip({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2" y="4.25" width="14" height="9.5" />
      <line x1="6.75" y1="4.25" x2="6.75" y2="13.75" />
      <line x1="11.25" y1="4.25" x2="11.25" y2="13.75" />
      <line x1="3.5" y1="5.75" x2="5.25" y2="5.75" />
      <line x1="8.1" y1="5.75" x2="9.9" y2="5.75" />
      <line x1="12.75" y1="5.75" x2="14.5" y2="5.75" />
    </svg>
  );
}

/** Tier 2: Fold tri-fold stationery Print Log back into card deck */
export function IconFoldLetter({ size = 15, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2.75" y="2.25" width="12.5" height="13.5" />
      <line x1="2.75" y1="9" x2="15.25" y2="9" />
      <polyline points="6.25 4.75 9 7.25 11.75 4.75" />
      <polyline points="6.25 13.25 9 10.75 11.75 13.25" />
    </svg>
  );
}

/** Tier 1: Server Vault (mac-server stacked drive chassis) */
export function IconServerVault({ size = 18, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2.5" y="3" width="13" height="5" />
      <rect x="2.5" y="10" width="13" height="5" />
      <line x1="5" y1="5.5" x2="6.5" y2="5.5" />
      <line x1="5" y1="12.5" x2="6.5" y2="12.5" />
      <line x1="10" y1="5.5" x2="13" y2="5.5" />
      <line x1="10" y1="12.5" x2="13" y2="12.5" />
    </svg>
  );
}

/** Tier 1: SD card / local device import */
export function IconSdCard({ size = 18, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polygon points="4 2.5 11.5 2.5 14 5 14 15.5 4 15.5" />
      <line x1="6.75" y1="5" x2="6.75" y2="7.5" />
      <line x1="9" y1="5" x2="9" y2="7.5" />
      <line x1="11.25" y1="5" x2="11.25" y2="7.5" />
    </svg>
  );
}

/** Tier 1: Folder */
export function IconFolder({ size = 18, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <path d="M2.25 4.25H7.25L8.75 6H15.75V14.25H2.25Z" />
    </svg>
  );
}

/** Tier 1: New Folder */
export function IconFolderPlus({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <path d="M2.25 4.25H7.25L8.75 6H15.75V14.25H2.25Z" />
      <line x1="9" y1="8" x2="9" y2="12" />
      <line x1="7" y1="10" x2="11" y2="10" />
    </svg>
  );
}

/** Tier 1: Checkmark */
export function IconCheck({ size = 14, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polyline points="3.5 9.25 7.25 13 14.5 5.25" />
    </svg>
  );
}

/** Tier 1: Timeline grouped date grid */
export function IconTimeline({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <line x1="2.5" y1="3.5" x2="9.5" y2="3.5" />
      <rect x="2.5" y="6" width="3.5" height="3" />
      <rect x="7.25" y="6" width="3.5" height="3" />
      <rect x="12" y="6" width="3.5" height="3" />
      <line x1="2.5" y1="11.5" x2="8" y2="11.5" />
      <rect x="2.5" y="13.5" width="3.5" height="2" />
      <rect x="7.25" y="13.5" width="3.5" height="2" />
    </svg>
  );
}

/** Tier 1: Stepped EV Exposure Bracket (overlapping darkroom f-stop frames) */
export function IconBracket({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2.25" y="5.75" width="8.5" height="9.5" />
      <polyline points="5.25 5.75 5.25 3.75 13.5 3.75 13.5 12.25 10.75 12.25" />
      <polyline points="8.25 3.75 8.25 2 15.75 2 15.75 9.75 13.5 9.75" />
      <line x1="4.75" y1="10.5" x2="8.25" y2="10.5" />
      <line x1="6.5" y1="8.75" x2="6.5" y2="12.25" />
    </svg>
  );
}

/** Tier 1: Soft-diffusion Black Pro-Mist lens filter rings */
export function IconBpmFilter({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <circle cx="9" cy="9" r="6.25" />
      <circle cx="9" cy="9" r="3.1" strokeDasharray="1.6 1.8" />
      <rect x="8.25" y="8.25" width="1.5" height="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Tier 1: Split A/B baseline comparison emblem */
export function IconCompareAB({ size = 15, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2.5" y="3.5" width="13" height="11" />
      <line x1="9" y1="2" x2="9" y2="16" />
      <path d="M2.5 3.5H9V14.5H2.5Z" fill="currentColor" fillOpacity="0.28" stroke="none" />
    </svg>
  );
}

/** Tier 1: Peeled sticker corner emblem (donor shell reveal/inspect) */
export function IconPeelCorner({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <path d="M3.5 3.25H10.75L14.5 7V14.75H3.5Z" />
      <polyline points="10.75 3.25 10.75 7 14.5 7" />
      <line x1="5.75" y1="11.25" x2="10" y2="11.25" />
    </svg>
  );
}

/** Tier 1: Dual-state Shadowbox shell/label toggle emblem */
export function IconShellDisplayToggle({
  size = 18,
  showingLabels = false,
  className,
  ...rest
}: EtchedIconProps & { showingLabels?: boolean }) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="5" y="3.5" width="8" height="11.5" />
      <line x1="7" y1="1.75" x2="11" y2="1.75" />
      <line x1="3.5" y1="5.5" x2="3.5" y2="13" />
      {showingLabels ? (
        <path d="M5 7H13V11.5H5Z" fill="currentColor" fillOpacity="0.32" stroke="none" />
      ) : (
        <polyline points="9.25 6.5 13 6.5 9.25 10.25 9.25 6.5" fill="currentColor" fillOpacity="0.28" />
      )}
    </svg>
  );
}

/** Tier 1: Circular rewind/replay emblem for Donor Shell Peel Bench */
export function IconReplayPeel({ size = 16, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <path d="M4.2 6.7A5.25 5.25 0 1 1 3.75 9.8" />
      <polyline points="2.75 4.2 4.2 6.95 6.95 5.65" />
    </svg>
  );
}

/** Tier 1: Hollow cloud outline emblem (online/CLOUD-only availability) */
export function IconCloud({ size = 14, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <path d="M4.75 13.25H13.5a2.75 2.75 0 0 0 .32-5.48A4.25 4.25 0 0 0 5.65 6.9a3.25 3.25 0 0 0-.9 6.35Z" />
    </svg>
  );
}

/** Tier 1: Hollow cloud with crisp hairline slash (OFFLINE mode) */
export function IconCloudOffline({ size = 14, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <path d="M4.75 13.25H13.5a2.75 2.75 0 0 0 .32-5.48A4.25 4.25 0 0 0 5.65 6.9a3.25 3.25 0 0 0-.9 6.35Z" />
      <line x1="2.75" y1="2.75" x2="15.25" y2="15.25" />
    </svg>
  );
}

/** Tier 1: Crisp cartridge/drive storage emblem (LOCAL offline-ready availability) */
export function IconLocalStorage({ size = 14, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <rect x="2.75" y="3.5" width="12.5" height="11" rx="1.25" />
      <line x1="2.75" y1="10.25" x2="15.25" y2="10.25" />
      <rect x="5" y="11.75" width="2" height="1.2" fill="currentColor" stroke="none" />
      <line x1="9" y1="12.35" x2="13" y2="12.35" />
    </svg>
  );
}

/** Tier 1: Bidirectional sync arrows emblem (outbox batch sync) */
export function IconSync({ size = 14, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <polyline points="12.25 3.75 14.75 6.25 12.25 8.75" />
      <line x1="3.25" y1="6.25" x2="14.75" y2="6.25" />
      <polyline points="5.75 14.25 3.25 11.75 5.75 9.25" />
      <line x1="14.75" y1="11.75" x2="3.25" y2="11.75" />
    </svg>
  );
}

/** Tier 1: Downward pack tray emblem (cache roll locally for offline use) */
export function IconPackDownload({ size = 14, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <line x1="9" y1="2.75" x2="9" y2="11" />
      <polyline points="5.75 8 9 11.25 12.25 8" />
      <path d="M3.25 11.75v2.25a1 1 0 0 0 1 1h9.5a1 1 0 0 0 1-1v-2.25" />
    </svg>
  );
}

/** Tier 1: Upward etched share/export tray emblem (client-side share export) */
export function IconShareExport({ size = 14, className, ...rest }: EtchedIconProps) {
  return (
    <svg {...baseProps(size, className, rest)}>
      <line x1="9" y1="11" x2="9" y2="2.75" />
      <polyline points="5.75 6 9 2.75 12.25 6" />
      <path d="M3.25 11.75v2.25a1 1 0 0 0 1 1h9.5a1 1 0 0 0 1-1v-2.25" />
    </svg>
  );
}
