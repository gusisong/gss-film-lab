import { useId } from "react";
import { StockId } from "../../types/api";
import {
  REBATE_GEOMETRY,
  getFilmRebateSpec,
  rgbTupleToHex,
} from "./filmRebateSpec";
import { PerforationPatternDefs, RebateFrameMarkingsSvg } from "./FilmRebateSvgParts";

interface FilmFrameBorderOverlayProps {
  stockId?: StockId | null;
  frameNumber?: string | null;
  frameSeed: string;
  rollSeed?: string | null;
  capturedAt?: string | null;
  isPortrait?: boolean;
}

/**
 * Single-frame vector 35mm film strip overlay for Z-4 24MP Enlarger Inspect.
 * Identical geometry, fonts, DX/Keykode barcodes, halation glow & micro-dust to
 * Level 2 Loupe (`IsoFilmStripSvg`) and backend 24MP compositor (`border_35mm.py`).
 * Infinitely sharp at 5.5x–8x zoom.
 */
export function FilmFrameBorderOverlay({
  stockId,
  frameNumber,
  frameSeed,
  rollSeed,
  capturedAt,
  isPortrait = false,
}: FilmFrameBorderOverlayProps) {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const spec = getFilmRebateSpec(stockId);
  const patId = `f35-pat-${rawId}`;
  const gradId = `f35-grad-${rawId}`;
  const glowId = `f35-glow-${rawId}`;
  const grainId = `f35-grain-${rawId}`;

  const {
    slot_width_mm: W,
    strip_height_mm: H,
    gate_x_mm: gx,
    gate_y_mm: gy,
    gate_w_mm: gw,
    gate_h_mm: gh,
    gate_corner_radius_mm: gr,
  } = REBATE_GEOMETRY;

  // Even-odd path: full 38x35 film strip minus machined rounded-corner 36x24 gate window
  const baseWithGatePath = [
    `M 0 0 H ${W} V ${H} H 0 Z`,
    `M ${gx + gr} ${gy}`,
    `H ${gx + gw - gr}`,
    `A ${gr} ${gr} 0 0 1 ${gx + gw} ${gy + gr}`,
    `V ${gy + gh - gr}`,
    `A ${gr} ${gr} 0 0 1 ${gx + gw - gr} ${gy + gh}`,
    `H ${gx + gr}`,
    `A ${gr} ${gr} 0 0 1 ${gx} ${gy + gh - gr}`,
    `V ${gy + gr}`,
    `A ${gr} ${gr} 0 0 1 ${gx + gr} ${gy} Z`,
  ].join(" ");

  const baseHex = rgbTupleToHex(spec.base_rgb);

  return (
    <svg
      className={`inspect-35mm-overlay ${isPortrait ? "is-portrait" : ""}`}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      <defs>
        <PerforationPatternDefs
          patternId={patId}
          gradId={gradId}
          perfType={spec.perf_type}
          spec={spec}
        />
        {spec.glow_alpha > 0.01 && (
          <filter id={glowId} x="-6%" y="-20%" width="112%" height="140%">
            <feGaussianBlur in="SourceGraphic" stdDeviation="0.085" result="blur" />
            <feComponentTransfer in="blur" result="dimBlur">
              <feFuncA type="linear" slope={spec.glow_alpha.toFixed(2)} />
            </feComponentTransfer>
            <feMerge>
              <feMergeNode in="dimBlur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        )}
        <filter id={grainId} x="0%" y="0%" width="100%" height="100%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="2.4"
            numOctaves="2"
            seed="7"
            result="noise"
          />
          <feColorMatrix
            in="noise"
            type="matrix"
            values="0 0 0 0 1  0 0 0 0 0.96  0 0 0 0 0.9  0 0 0 0.045 0"
            result="tintedNoise"
          />
          <feComposite in="tintedNoise" in2="SourceAlpha" operator="in" />
        </filter>
      </defs>

      {/* Celluloid base with transparent machined gate window */}
      <path d={baseWithGatePath} fill={baseHex} fillRule="evenodd" />

      {/* Ultra-subtle film substrate micro-grain strictly on base rebate */}
      <path
        d={baseWithGatePath}
        fill={baseHex}
        fillRule="evenodd"
        filter={`url(#${grainId})`}
        opacity={0.75}
      />

      {/* D50 backlit beveled KS/BH sprocket perforations (top & bottom rows) */}
      <rect x={0} y={0} width={W} height={5.4} fill={`url(#${patId})`} />
      <rect x={0} y={H - 5.4} width={W} height={5.4} fill={`url(#${patId})`} />

      {/* Brand-authentic edge markings, DX / Keykode barcode, halation glow & micro-dust */}
      <RebateFrameMarkingsSvg
        spec={spec}
        frameNumber={frameNumber}
        fallbackIndex={1}
        seed={frameSeed}
        stockId={stockId}
        rollSeed={rollSeed}
        capturedAt={capturedAt}
        xOffsetMm={0}
        glowFilterId={spec.glow_alpha > 0.01 ? glowId : undefined}
      />
    </svg>
  );
}
