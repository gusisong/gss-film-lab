import { useId } from "react";

interface BorosilicateTankOverlayProps {
  mode: "developing" | "printing";
  fillPct: number;
}

/**
 * Pure SVG 20-degree top-down cylindrical borosilicate developing tank (Option A).
 * Zero backdrop-filter so 120fps Dry Cabinet scrolling stays frame-locked.
 */
export function BorosilicateTankOverlay({
  mode,
  fillPct,
}: BorosilicateTankOverlayProps) {
  const uid = useId().replace(/:/g, "");
  const clampedPct = Math.max(18, Math.min(94, fillPct));
  const yTopMax = 26;
  const fluidTravelPx = Number((((100 - clampedPct) / 100) * 108).toFixed(2));

  const isDev = mode === "developing";
  const fluidTopColor = isDev ? "rgba(217, 138, 43, 0.44)" : "rgba(216, 222, 232, 0.36)";
  const fluidBottomColor = isDev ? "rgba(154, 82, 16, 0.64)" : "rgba(148, 158, 174, 0.52)";
  const meniscusFill = isDev ? "rgba(235, 162, 68, 0.36)" : "rgba(234, 240, 248, 0.30)";
  const meniscusRim = isDev ? "rgba(255, 228, 184, 0.66)" : "rgba(255, 255, 255, 0.58)";

  const bodyClipId = `tank-clip-${uid}`;
  const glassTintId = `tank-glass-${uid}`;
  const fluidGradId = `tank-fluid-${uid}`;
  const meniscusGradId = `tank-meniscus-${uid}`;
  const specLeftId = `tank-spec-l-${uid}`;
  const specRightId = `tank-spec-r-${uid}`;

  return (
    <svg
      className="borosilicate-tank-svg"
      viewBox="0 0 120 148"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={bodyClipId}>
          <path d="M 14 18 A 46 9.5 0 0 1 106 18 L 106 134 A 46 9.5 0 0 1 14 134 Z" />
        </clipPath>

        <linearGradient id={glassTintId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="rgba(210, 225, 238, 0.14)" />
          <stop offset="18%" stopColor="rgba(255, 255, 255, 0.03)" />
          <stop offset="50%" stopColor="rgba(16, 15, 13, 0.08)" />
          <stop offset="82%" stopColor="rgba(255, 255, 255, 0.03)" />
          <stop offset="100%" stopColor="rgba(210, 225, 238, 0.14)" />
        </linearGradient>

        <linearGradient id={fluidGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={fluidTopColor} />
          <stop offset="100%" stopColor={fluidBottomColor} />
        </linearGradient>

        <radialGradient id={meniscusGradId} cx="50%" cy="42%" r="55%">
          <stop offset="0%" stopColor={meniscusFill} />
          <stop offset="78%" stopColor={fluidTopColor} />
          <stop offset="100%" stopColor={fluidBottomColor} />
        </radialGradient>

        <linearGradient id={specLeftId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="rgba(234, 227, 210, 0.34)" />
          <stop offset="45%" stopColor="rgba(234, 227, 210, 0.10)" />
          <stop offset="100%" stopColor="rgba(234, 227, 210, 0.22)" />
        </linearGradient>

        <linearGradient id={specRightId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="rgba(234, 227, 210, 0.26)" />
          <stop offset="55%" stopColor="rgba(234, 227, 210, 0.08)" />
          <stop offset="100%" stopColor="rgba(234, 227, 210, 0.18)" />
        </linearGradient>
      </defs>

      {/* Subtle back-wall glass tint & base elliptical rim */}
      <path
        d="M 14 18 A 46 9.5 0 0 1 106 18 L 106 134 A 46 9.5 0 0 1 14 134 Z"
        fill={`url(#${glassTintId})`}
      />
      <ellipse
        cx="60"
        cy="134"
        rx="46"
        ry="9.5"
        fill="rgba(0, 0, 0, 0.22)"
        stroke="rgba(234, 227, 210, 0.14)"
        strokeWidth="1"
      />

      {/* Clipped liquid column + hydraulic glide + meniscus wave + micro-bubbles */}
      <g clipPath={`url(#${bodyClipId})`}>
        <g
          className="tank-fluid-group"
          style={{ transform: `translateY(${fluidTravelPx}px)` }}
        >
          <rect
            x="13"
            y={yTopMax}
            width="94"
            height="120"
            fill={`url(#${fluidGradId})`}
          />
          <g className="tank-meniscus-wave">
            <ellipse
              cx="60"
              cy={yTopMax}
              rx="45.6"
              ry="9.0"
              fill={`url(#${meniscusGradId})`}
            />
            <path
              d={`M 14.5 ${yTopMax} Q 37 ${yTopMax - 2.2} 60 ${yTopMax} T 105.5 ${yTopMax}`}
              fill="none"
              stroke={meniscusRim}
              strokeOpacity="0.46"
              strokeWidth="1.0"
            />
            <path
              d={`M 15 ${yTopMax} A 45 9.0 0 0 0 105 ${yTopMax}`}
              fill="none"
              stroke={meniscusRim}
              strokeWidth="1.35"
            />
          </g>
        </g>

        {/* Subtle rising developer bubbles inside fluid */}
        <circle cx="34" cy="126" r="1.35" fill={meniscusRim} className="tank-bubble b1" />
        <circle cx="52" cy="130" r="1.0" fill={meniscusRim} className="tank-bubble b2" />
        <circle cx="71" cy="124" r="1.5" fill={meniscusRim} className="tank-bubble b3" />
        <circle cx="86" cy="129" r="1.15" fill={meniscusRim} className="tank-bubble b4" />

        {/* Symmetric left & right curved refraction highlight columns (wall thickness) */}
        <rect x="17.5" y="20" width="5.5" height="114" rx="2.5" fill={`url(#${specLeftId})`} opacity="0.45" />
        <rect x="19.5" y="22" width="1.6" height="110" rx="0.8" fill="rgba(255, 252, 245, 0.42)" />

        <rect x="97" y="20" width="5.5" height="114" rx="2.5" fill={`url(#${specRightId})`} opacity="0.4" />
        <rect x="98.9" y="22" width="1.4" height="110" rx="0.7" fill="rgba(255, 252, 245, 0.34)" />
      </g>

      {/* Outer cylinder silhouette edges */}
      <path
        d="M 14 18 L 14 134 A 46 9.5 0 0 0 106 134 L 106 18"
        fill="none"
        stroke="#EAE3D2"
        strokeOpacity="0.18"
        strokeWidth="1.15"
      />

      {/* Top double-layer elliptical borosilicate glass mouth rim */}
      <ellipse
        cx="60"
        cy="18"
        rx="44.2"
        ry="8.4"
        fill="none"
        stroke="rgba(0, 0, 0, 0.55)"
        strokeWidth="1.4"
      />
      <ellipse
        cx="60"
        cy="18"
        rx="46"
        ry="9.5"
        fill="none"
        stroke="#EAE3D2"
        strokeOpacity="0.22"
        strokeWidth="1.4"
      />
    </svg>
  );
}
