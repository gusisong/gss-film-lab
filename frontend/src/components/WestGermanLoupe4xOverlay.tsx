import type { RefObject } from "react";

export type LoupeOpticalState =
  | "empty"
  | "latent"
  | "active"
  | "proofed"
  | "printed"
  | "dirty"
  | "failed";

interface WestGermanLoupe4xOverlayProps {
  overlayRef?: RefObject<HTMLDivElement | null>;
  opticalState?: LoupeOpticalState;
}

/**
 * Fixed 4x West German optical loupe overlay (Level 2 only).
 * - Pure CSS GPU-composited stepped housing + flared smoked-acrylic rim (zero heavy SVG filter).
 * - Lightweight concentric SVG barrel (anodized inner wall, baffle grooves, 10-o'clock glint,
 *   and recessed 12-o'clock optical state jewel).
 */
export function WestGermanLoupe4xOverlay({
  overlayRef,
  opticalState = "empty",
}: WestGermanLoupe4xOverlayProps) {
  return (
    <div
      ref={overlayRef}
      className={`l2-loupe-4x-layer is-jewel-${opticalState}`}
      data-optical-state={opticalState}
      aria-hidden="true"
    >
      <div className="l2-loupe-skirt" />
      <div className="l2-loupe-housing" />
      <svg
        className="l2-loupe-ring-svg"
        viewBox="0 0 400 400"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Matte-black anodized aluminum inner optical barrel (r = 191..199, inner dia = 382) */}
        <circle
          cx="200"
          cy="200"
          r="195"
          stroke="#12100e"
          strokeWidth="8"
        />

        {/* 3 ultra-fine concentric anti-reflection light-baffle grooves */}
        <circle
          cx="200"
          cy="200"
          r="192.4"
          stroke="rgba(234, 227, 210, 0.085)"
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
          stroke="rgba(234, 227, 210, 0.085)"
          strokeWidth="0.6"
        />

        {/* Warm-champagne outer chamfer hairline */}
        <circle
          cx="200"
          cy="200"
          r="199.1"
          stroke="rgba(194, 166, 121, 0.28)"
          strokeWidth="0.9"
        />

        {/* Strictly concentric 10-o'clock multicoating glint outside perforation track */}
        <circle
          cx="200"
          cy="200"
          r="189.2"
          stroke="rgba(218, 230, 255, 0.05)"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeDasharray="92 1098"
          transform="rotate(-160 200 200)"
        />

        {/* Recessed 12-o'clock optical state jewel */}
        <circle cx="200" cy="10.5" r="4.2" fill="#0d0c0a" stroke="rgba(194, 166, 121, 0.34)" strokeWidth="0.7" />
        <circle cx="200" cy="10.5" r="2.4" className="l2-loupe-jewel-core" />
      </svg>
    </div>
  );
}
