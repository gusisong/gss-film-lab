import type { RefObject } from "react";

interface WestGermanLoupe4xOverlayProps {
  overlayRef?: RefObject<HTMLDivElement | null>;
}

/**
 * Fixed 4x West German optical loupe overlay (Level 2 only).
 * - Inner aperture (r < D/2): 100% optically pure, zero vignette/distortion.
 * - Anodized matte-black aluminum barrel ring with concentric light-baffle grooves.
 * - Outer smoked-acrylic skirt via pure GPU radial-gradient (zero backdrop-filter).
 */
export function WestGermanLoupe4xOverlay({ overlayRef }: WestGermanLoupe4xOverlayProps) {
  return (
    <div ref={overlayRef} className="l2-loupe-4x-layer" aria-hidden="true">
      <div className="l2-loupe-skirt" />
      <svg
        className="l2-loupe-ring-svg"
        viewBox="0 0 400 400"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <radialGradient id="l2LoupeAnodizedGrad" cx="50%" cy="50%" r="50%">
            <stop offset="94.5%" stopColor="#0e0d0c" />
            <stop offset="97%" stopColor="#1b1916" />
            <stop offset="99%" stopColor="#12100e" />
            <stop offset="100%" stopColor="#090807" />
          </radialGradient>
        </defs>

        {/* Matte-black anodized aluminum barrel inner wall (r = 191..199, inner dia = 382) */}
        <circle
          cx="200"
          cy="200"
          r="195"
          stroke="url(#l2LoupeAnodizedGrad)"
          strokeWidth="8"
        />

        {/* 3 ultra-fine concentric anti-reflection light-baffle grooves */}
        <circle
          cx="200"
          cy="200"
          r="192.4"
          stroke="rgba(234, 227, 210, 0.08)"
          strokeWidth="0.6"
        />
        <circle
          cx="200"
          cy="200"
          r="194.6"
          stroke="rgba(234, 227, 210, 0.075)"
          strokeWidth="0.55"
        />
        <circle
          cx="200"
          cy="200"
          r="196.8"
          stroke="rgba(234, 227, 210, 0.08)"
          strokeWidth="0.6"
        />

        {/* Restrained warm-champagne outer chamfer hairline */}
        <circle
          cx="200"
          cy="200"
          r="199.1"
          stroke="rgba(194, 166, 121, 0.24)"
          strokeWidth="0.9"
        />

        {/* 10-o'clock curved multicoating glint strictly outside perforation track */}
        <path
          d="M 19.8 141.5 A 189.2 189.2 0 0 1 68.6 63.9"
          stroke="rgba(218, 230, 255, 0.048)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
