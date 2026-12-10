import type { RefObject } from "react";

interface WestGermanLoupe4xOverlayProps {
  overlayRef?: RefObject<HTMLDivElement | null>;
}

/**
 * Fixed 4x West German optical loupe overlay (Level 2 only).
 * All circles and directional arcs share exact center (260, 260) via strokeDasharray
 * so the stepped barrel and outward-flaring conical acrylic skirt stay 100% concentric.
 */
export function WestGermanLoupe4xOverlay({ overlayRef }: WestGermanLoupe4xOverlayProps) {
  return (
    <div ref={overlayRef} className="l2-loupe-4x-layer" aria-hidden="true">
      <div className="l2-loupe-skirt" />
      <svg
        className="l2-loupe-ring-svg"
        viewBox="0 0 520 520"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <radialGradient id="l2LoupeAnodizedGrad" cx="50%" cy="50%" r="50%">
            <stop offset="73.5%" stopColor="#0d0c0b" />
            <stop offset="75.2%" stopColor="#1e1c18" />
            <stop offset="76.5%" stopColor="#0e0d0c" />
          </radialGradient>

          <linearGradient id="l2LoupeShoulderGrad" x1="15%" y1="15%" x2="85%" y2="85%">
            <stop offset="0%" stopColor="rgba(234, 227, 210, 0.24)" />
            <stop offset="32%" stopColor="rgba(54, 49, 43, 0.94)" />
            <stop offset="68%" stopColor="rgba(20, 18, 16, 0.96)" />
            <stop offset="100%" stopColor="rgba(8, 7, 6, 0.98)" />
          </linearGradient>

          <radialGradient id="l2LoupeFlaredBodyGrad" cx="46%" cy="44%" r="54%">
            <stop offset="79%" stopColor="rgba(22, 20, 18, 0.78)" />
            <stop offset="88%" stopColor="rgba(16, 15, 13, 0.62)" />
            <stop offset="95%" stopColor="rgba(14, 13, 12, 0.48)" />
            <stop offset="96.5%" stopColor="rgba(234, 227, 210, 0.14)" />
            <stop offset="98.5%" stopColor="rgba(6, 5, 4, 0.74)" />
            <stop offset="100%" stopColor="rgba(0, 0, 0, 0)" />
          </radialGradient>
        </defs>

        {/* Outward-flaring translucent smoked-acrylic conical skirt body (r = 208..252) */}
        <circle
          cx="260"
          cy="260"
          r="230"
          stroke="url(#l2LoupeFlaredBodyGrad)"
          strokeWidth="44"
        />

        {/* Strictly concentric directional specular sheen on flared acrylic cone */}
        <circle
          cx="260"
          cy="260"
          r="224"
          stroke="rgba(242, 236, 224, 0.055)"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray="175 1235"
          transform="rotate(-145 260 260)"
        />
        <circle
          cx="260"
          cy="260"
          r="224"
          stroke="rgba(242, 236, 224, 0.032)"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray="120 1290"
          transform="rotate(35 260 260)"
        />

        {/* Stepped machined aluminum outer shoulder (r = 199..208) */}
        <circle
          cx="260"
          cy="260"
          r="203.5"
          stroke="url(#l2LoupeShoulderGrad)"
          strokeWidth="9"
        />

        {/* Matte-black anodized aluminum optical inner barrel (r = 191..199, inner dia = 382) */}
        <circle
          cx="260"
          cy="260"
          r="195"
          stroke="url(#l2LoupeAnodizedGrad)"
          strokeWidth="8"
        />

        {/* 3 ultra-fine concentric anti-reflection light-baffle grooves */}
        <circle
          cx="260"
          cy="260"
          r="192.4"
          stroke="rgba(234, 227, 210, 0.08)"
          strokeWidth="0.6"
        />
        <circle
          cx="260"
          cy="260"
          r="194.6"
          stroke="rgba(234, 227, 210, 0.075)"
          strokeWidth="0.55"
        />
        <circle
          cx="260"
          cy="260"
          r="196.8"
          stroke="rgba(234, 227, 210, 0.08)"
          strokeWidth="0.6"
        />

        {/* Concentric chamfer hairlines (shoulder step + flared acrylic base rim) */}
        <circle
          cx="260"
          cy="260"
          r="199.2"
          stroke="rgba(194, 166, 121, 0.28)"
          strokeWidth="0.9"
        />
        <circle
          cx="260"
          cy="260"
          r="208"
          stroke="rgba(194, 166, 121, 0.14)"
          strokeWidth="0.8"
        />
        <circle
          cx="260"
          cy="260"
          r="248"
          stroke="rgba(234, 227, 210, 0.13)"
          strokeWidth="0.8"
        />

        {/* Strictly concentric 10-o'clock multicoating glint outside perforation track */}
        <circle
          cx="260"
          cy="260"
          r="189.2"
          stroke="rgba(218, 230, 255, 0.05)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray="96 1094"
          transform="rotate(-160 260 260)"
        />
      </svg>
    </div>
  );
}
