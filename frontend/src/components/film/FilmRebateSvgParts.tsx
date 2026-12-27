import { useMemo } from "react";
import {
  FUJI_LED_ARROW_22X11,
  FUJI_LED_BOLD_10R,
  FUJI_LED_THIN_7R,
  PerfType,
  REBATE_GEOMETRY,
  StockRebateSpec,
  buildBhPerfPath,
  buildCinemaSlotLayout,
  buildPixelBitmapPathD,
  buildPixelGridTextPathD,
  buildSolidPixelPathD,
  generateDxBits,
  generateMicroDust,
  getHoleD50Rgb,
  measurePixelGridTextWidthMm,
  parseAuthenticFrameNumber,
  resolveTopText,
  rgbTupleToHex,
} from "./filmRebateSpec";

interface PerforationPatternDefsProps {
  patternId: string;
  gradId: string;
  perfType: PerfType;
  spec: StockRebateSpec;
}

/**
 * Zero-<mask> ISO 1007 (KS-1870) / SMPTE 93 (BH-1866) D50 backlit perforation pattern
 * with soft film-thickness bevel edge shared by Level 2 Loupe & Z-4 24MP preview.
 */
export function PerforationPatternDefs({
  patternId,
  gradId,
  perfType,
  spec,
}: PerforationPatternDefsProps) {
  const holeRgb = getHoleD50Rgb(spec);
  const rimRgb: [number, number, number] = [
    Math.round(holeRgb[0] * 0.9 + spec.base_rgb[0] * 0.1),
    Math.round(holeRgb[1] * 0.9 + spec.base_rgb[1] * 0.1),
    Math.round(holeRgb[2] * 0.9 + spec.base_rgb[2] * 0.1),
  ];
  const holeHex = rgbTupleToHex(holeRgb);
  const rimHex = rgbTupleToHex(rimRgb);
  const isUnexposed = spec.template === "unexposed";
  const pitch = REBATE_GEOMETRY.perf_pitch_mm;
  const stripH = REBATE_GEOMETRY.strip_height_mm;

  const ks = REBATE_GEOMETRY.ks;
  const bh = REBATE_GEOMETRY.bh;
  const ksX = (pitch - ks.width_mm) / 2;
  const bhX = (pitch - bh.width_mm) / 2;

  const bhTopD = buildBhPerfPath(bhX, bh.top_y_mm, bh.width_mm, bh.height_mm, bh.arc_sagitta_mm);
  const bhBotD = buildBhPerfPath(
    bhX,
    bh.bottom_y_mm,
    bh.width_mm,
    bh.height_mm,
    bh.arc_sagitta_mm
  );

  // Zero-<filter>, zero-<mask> D50 outward light scatter via 3 concentric translucent strokes
  const scatterLayers = [
    { strokeWidth: 0.44, strokeOpacity: 0.075 },
    { strokeWidth: 0.22, strokeOpacity: 0.14 },
    { strokeWidth: 0.09, strokeOpacity: 0.26 },
  ];

  return (
    <>
      <radialGradient id={gradId} cx="50%" cy="50%" r="68%" fx="46%" fy="44%">
        <stop offset="0%" stopColor={holeHex} />
        <stop offset="86%" stopColor={holeHex} />
        <stop offset="100%" stopColor={rimHex} />
      </radialGradient>
      <pattern
        id={patternId}
        width={pitch}
        height={stripH}
        patternUnits="userSpaceOnUse"
      >
        {perfType === "bh" ? (
          <>
            {!isUnexposed &&
              scatterLayers.map((sl, i) => (
                <g
                  key={`bhs${i}`}
                  fill="none"
                  stroke={holeHex}
                  strokeWidth={sl.strokeWidth}
                  strokeOpacity={sl.strokeOpacity}
                  strokeLinejoin="round"
                >
                  <path d={bhTopD} />
                  <path d={bhBotD} />
                </g>
              ))}
            <path
              d={bhTopD}
              fill={`url(#${gradId})`}
              stroke={isUnexposed ? "rgba(0,0,0,0.32)" : "none"}
              strokeWidth={isUnexposed ? 0.065 : 0}
            />
            <path
              d={bhBotD}
              fill={`url(#${gradId})`}
              stroke={isUnexposed ? "rgba(0,0,0,0.32)" : "none"}
              strokeWidth={isUnexposed ? 0.065 : 0}
            />
          </>
        ) : (
          <>
            {!isUnexposed &&
              scatterLayers.map((sl, i) => (
                <g
                  key={`kss${i}`}
                  fill="none"
                  stroke={holeHex}
                  strokeWidth={sl.strokeWidth}
                  strokeOpacity={sl.strokeOpacity}
                  strokeLinejoin="round"
                >
                  <rect
                    x={ksX}
                    y={ks.top_y_mm}
                    width={ks.width_mm}
                    height={ks.height_mm}
                    rx={ks.radius_mm}
                  />
                  <rect
                    x={ksX}
                    y={ks.bottom_y_mm}
                    width={ks.width_mm}
                    height={ks.height_mm}
                    rx={ks.radius_mm}
                  />
                </g>
              ))}
            <rect
              x={ksX}
              y={ks.top_y_mm}
              width={ks.width_mm}
              height={ks.height_mm}
              rx={ks.radius_mm}
              fill={`url(#${gradId})`}
              stroke={isUnexposed ? "rgba(0,0,0,0.32)" : "none"}
              strokeWidth={isUnexposed ? 0.065 : 0}
            />
            <rect
              x={ksX}
              y={ks.bottom_y_mm}
              width={ks.width_mm}
              height={ks.height_mm}
              rx={ks.radius_mm}
              fill={`url(#${gradId})`}
              stroke={isUnexposed ? "rgba(0,0,0,0.32)" : "none"}
              strokeWidth={isUnexposed ? 0.065 : 0}
            />
          </>
        )}
      </pattern>
    </>
  );
}

interface DxBarcodeSvgProps {
  xStartMm: number;
  widthMm: number;
  bandTopMm: number;
  bandHeightMm: number;
  color: string;
  barcodeType: "kodak_dx" | "fuji_dx" | "ilford_dx";
  dxCode: string;
  frameNum: number;
  half: number;
  count: number;
}

/**
 * Authentic ISO 1007 connected comb / castellated DX barcode:
 * solid top clock spine with downward half-height (0) and full-height (1) teeth.
 */
function DxBarcodeSvg({
  xStartMm,
  widthMm,
  bandTopMm,
  bandHeightMm,
  color,
  barcodeType,
  dxCode,
  frameNum,
  half,
  count,
}: DxBarcodeSvgProps) {
  const layout = useMemo(() => {
    const yTopLocal = Math.min(0.36, bandHeightMm * 0.175);
    const yBotLocal = bandHeightMm - 0.17;
    const totalH = Math.max(0.8, yBotLocal - yTopLocal);
    const spineH = totalH * 0.24;
    const halfToothH = totalH * 0.56;
    const step = widthMm / count;
    const toothW = step * (barcodeType === "fuji_dx" ? 0.58 : 0.62);
    const bits = generateDxBits(dxCode, frameNum, half, count);
    const spineW = widthMm - step + toothW;
    return {
      yTop: bandTopMm + yTopLocal,
      spineH,
      spineW,
      halfToothH,
      totalH,
      step,
      toothW,
      bits,
    };
  }, [bandHeightMm, bandTopMm, barcodeType, count, dxCode, frameNum, half, widthMm]);

  return (
    <g fill={color}>
      <rect x={xStartMm} y={layout.yTop} width={layout.spineW} height={layout.spineH} />
      {layout.bits.map((bit, i) => {
        const bx = xStartMm + i * layout.step;
        const th = bit === 1 ? layout.totalH : layout.halfToothH;
        return (
          <rect
            key={i}
            x={bx}
            y={layout.yTop + layout.spineH - 0.02}
            width={layout.toothW}
            height={Math.max(0.1, th - layout.spineH + 0.02)}
          />
        );
      })}
    </g>
  );
}

function KodakUnderArrowSvg({
  xStart,
  y,
  color,
}: {
  xStart: number;
  y: number;
  color: string;
}) {
  const xEnd = xStart + 2.9;
  const barbX = xStart + 2.52;
  const barbH = 0.22;
  return (
    <g stroke={color} strokeWidth={0.085} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <line x1={xStart} y1={y} x2={xEnd} y2={y} />
      <polyline
        points={`${barbX.toFixed(3)},${(y - barbH).toFixed(3)} ${xEnd.toFixed(3)},${y.toFixed(3)} ${barbX.toFixed(3)},${(y + barbH).toFixed(3)}`}
      />
    </g>
  );
}

function getFontFamily(fontStyle: StockRebateSpec["font_style"]): string {
  if (fontStyle === "ilford_grotesque") return '"RebateIlford", sans-serif';
  if (fontStyle === "cine_keykode") return '"RebateCine", sans-serif';
  return '"RebateKodak", sans-serif';
}

interface RebateFrameMarkingsSvgProps {
  spec: StockRebateSpec;
  frameNumber: string | null | undefined;
  fallbackIndex: number;
  seed: string;
  stockId?: string | null;
  rollSeed?: string | null;
  capturedAt?: string | null;
  xOffsetMm?: number;
  glowFilterId?: string;
}

/**
 * Single 38x35mm frame-bay edge markings (real-photo calibrated ADR-047 v2.1)
 * mirroring backend/app/services/border_35mm.py in physical mm units.
 * Strictly zero <mask> and zero <clipPath>.
 */
export function RebateFrameMarkingsSvg({
  spec,
  frameNumber,
  fallbackIndex,
  seed,
  stockId,
  rollSeed,
  capturedAt,
  xOffsetMm = 0,
  glowFilterId,
}: RebateFrameMarkingsSvgProps) {
  const parts = useMemo(
    () => parseAuthenticFrameNumber(frameNumber, fallbackIndex),
    [frameNumber, fallbackIndex]
  );
  const dust = useMemo(
    () => generateMicroDust(seed || `${spec.family}:${parts.half}`, spec.dust_intensity),
    [seed, spec.family, spec.dust_intensity, parts.half]
  );

  const color = rgbTupleToHex(spec.text_rgb);
  const bandH = 2.05;
  const botBandTop = REBATE_GEOMETRY.strip_height_mm - bandH;
  const topY = bandH * 0.52;
  const botY = botBandTop + bandH * 0.5;
  const isCine = spec.barcode_type === "keykode";
  const isFujiPixel = spec.font_style === "fuji_pixel_led";
  const isLeftAligned = spec.frame_num_align === "left";
  const topText = useMemo(
    () => resolveTopText(spec, parts.numeric, stockId, rollSeed),
    [spec, parts.numeric, stockId, rollSeed]
  );
  const isBlank =
    !topText && spec.frame_number_style === "none" && spec.barcode_type === "none";

  const fontFamily = getFontFamily(spec.font_style);
  const topTracking = 0.025;
  const numTracking = 0.015;
  const topX = spec.font_style === "ilford_grotesque" ? 5.5 : 8.4;

  const fujiPaths = useMemo(() => {
    if (!isFujiPixel) return null;
    const numH = spec.num_size_mm || 1.62;
    const topH = spec.top_size_mm || 0.94;
    const halfH = spec.half_size_mm || 1.26;

    const topNumW = measurePixelGridTextWidthMm(FUJI_LED_BOLD_10R, parts.plain, numH, 1.06, 1.15);
    const topNumD =
      spec.show_top_frame_number && spec.frame_number_style !== "none"
        ? buildPixelGridTextPathD(
            FUJI_LED_BOLD_10R,
            parts.plain,
            8.0 - topNumW / 2,
            1.0,
            numH,
            1.06,
            1.15,
            1.02
          )
        : "";

    let topTextD = "";
    if (topText) {
      const topW = measurePixelGridTextWidthMm(
        FUJI_LED_THIN_7R,
        topText,
        topH,
        1.0,
        1.65,
        true
      );
      const topStartX = Math.max(11.5, 27.0 - topW / 2);
      topTextD = buildPixelGridTextPathD(
        FUJI_LED_THIN_7R,
        topText,
        topStartX,
        1.15,
        topH,
        1.0,
        1.65,
        0.98,
        true
      );
    }

    const botNumD =
      spec.frame_number_style !== "none"
        ? buildPixelGridTextPathD(
            FUJI_LED_BOLD_10R,
            parts.plain,
            8.0 - topNumW / 2,
            botBandTop + 1.04,
            numH,
            1.06,
            1.15,
            1.02
          )
        : "";

    const subD =
      spec.arrow_style === "fuji_pentagon" && spec.show_roll_subscript
        ? buildPixelGridTextPathD(
            FUJI_LED_THIN_7R,
            spec.roll_subscript ?? "36",
            22.3,
            botBandTop + 1.44,
            0.56,
            1.02,
            1.2,
            1.06
          )
        : "";
    const arrowD =
      spec.arrow_style === "fuji_pentagon"
        ? buildPixelBitmapPathD(FUJI_LED_ARROW_22X11, 23.65, botBandTop + 1.15, 2.52, 1.14, 1.04)
        : "";
    const halfD =
      spec.arrow_style === "fuji_pentagon"
        ? buildPixelGridTextPathD(
            FUJI_LED_BOLD_10R,
            parts.half,
            26.52,
            botBandTop + 1.12,
            halfH,
            0.96,
            1.15,
            1.02
          )
        : "";

    return { topNumD, topTextD, botNumD, subD, arrowD, halfD };
  }, [isFujiPixel, spec, parts.plain, parts.half, topText, botBandTop]);

  const cineLayout = useMemo(
    () =>
      isCine ? buildCinemaSlotLayout(spec, parts.numeric, stockId, rollSeed, capturedAt) : null,
    [isCine, spec, parts.numeric, stockId, rollSeed, capturedAt]
  );

  const dxCode = spec.dx_code ?? "017534";
  const filterAttr = glowFilterId && spec.glow_alpha > 0.01 ? `url(#${glowFilterId})` : undefined;
  const topScaleX = spec.top_scale_x || 1;

  return (
    <g transform={`translate(${xOffsetMm}, 0)`}>
      {!isBlank && (
        <g filter={filterAttr} opacity={0.96}>
          {isCine && cineLayout ? (
            <g fill={color}>
              {cineLayout.texts.map((item, idx) =>
                item.renderMode === "pixel_5x7" ? (
                  <path
                    key={`cp${idx}`}
                    d={buildSolidPixelPathD(item.text, item.x, botY, item.sizeMm)}
                  />
                ) : (
                  <text
                    key={`ct${idx}`}
                    x={item.x}
                    y={botY}
                    fontFamily='"RebateCine", sans-serif'
                    fontSize={item.sizeMm}
                    fontWeight={item.weight}
                    letterSpacing={item.trackingMm}
                    dominantBaseline="central"
                  >
                    {item.text}
                  </text>
                )
              )}
              {cineLayout.dots.map((dot, idx) => (
                <circle key={`cd${idx}`} cx={dot.cx} cy={botY} r={dot.r} />
              ))}
              {cineLayout.bars.map((b, idx) => (
                <rect
                  key={`cb${idx}`}
                  x={b.x}
                  y={botBandTop + 0.36}
                  width={b.w}
                  height={1.32}
                />
              ))}
              {cineLayout.hyphens.map((hx, idx) => (
                <rect
                  key={`ch${idx}`}
                  x={hx - 0.75}
                  y={botY - 0.065}
                  width={1.5}
                  height={0.13}
                />
              ))}
              {cineLayout.symbols.map((sym, idx) => (
                <text
                  key={`cs${idx}`}
                  x={sym.x}
                  y={botY}
                  fontFamily='"RebateCine", sans-serif'
                  fontSize={1.08}
                  fontWeight={500}
                  dominantBaseline="central"
                >
                  {sym.symbol}
                </text>
              ))}
            </g>
          ) : isFujiPixel && fujiPaths ? (
            <g fill={color}>
              {fujiPaths.topNumD && <path d={fujiPaths.topNumD} />}
              {fujiPaths.topTextD && <path d={fujiPaths.topTextD} />}
              {spec.barcode_type === "fuji_dx" && (
                <>
                  <DxBarcodeSvg
                    xStartMm={11.2}
                    widthMm={9.6}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="fuji_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={0}
                    count={18}
                  />
                  <DxBarcodeSvg
                    xStartMm={31.4}
                    widthMm={6.2}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="fuji_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={1}
                    count={12}
                  />
                  <DxBarcodeSvg
                    xStartMm={0.4}
                    widthMm={4.4}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="fuji_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={2}
                    count={8}
                  />
                </>
              )}
              {fujiPaths.botNumD && <path d={fujiPaths.botNumD} />}
              {fujiPaths.subD && <path d={fujiPaths.subD} />}
              {fujiPaths.arrowD && <path d={fujiPaths.arrowD} />}
              {fujiPaths.halfD && <path d={fujiPaths.halfD} />}
            </g>
          ) : isLeftAligned ? (
            <>
              {/* ISO 1007 left-aligned Kodak still & CineStill (N -> NA) */}
              {spec.show_top_frame_number && spec.frame_number_style !== "none" && (
                <text
                  x={7.5}
                  y={topY}
                  fill={color}
                  fontFamily={fontFamily}
                  fontSize={spec.num_size_mm}
                  fontWeight={spec.num_weight}
                  letterSpacing={topTracking * 0.35}
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {parts.plain}
                </text>
              )}
              {topText && (
                <text
                  x={(spec.top_emulsion_code ? 21.5 : 26.5) / topScaleX}
                  y={topY}
                  fill={color}
                  fontFamily={fontFamily}
                  fontSize={spec.top_size_mm}
                  fontWeight={spec.top_weight}
                  letterSpacing={topTracking}
                  textAnchor="middle"
                  dominantBaseline="central"
                  transform={topScaleX !== 1 ? `scale(${topScaleX}, 1)` : undefined}
                >
                  {topText}
                </text>
              )}
              {spec.top_emulsion_code && (
                <text
                  x={32.5 / topScaleX}
                  y={topY}
                  fill={color}
                  opacity={0.92}
                  fontFamily={fontFamily}
                  fontSize={spec.top_size_mm * 0.94}
                  fontWeight={spec.top_weight}
                  letterSpacing={topTracking}
                  textAnchor="middle"
                  dominantBaseline="central"
                  transform={topScaleX !== 1 ? `scale(${topScaleX}, 1)` : undefined}
                >
                  {spec.top_emulsion_code}
                </text>
              )}

              {spec.barcode_type === "kodak_dx" && (
                <>
                  <DxBarcodeSvg
                    xStartMm={10.6}
                    widthMm={13.2}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="kodak_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={0}
                    count={24}
                  />
                  <DxBarcodeSvg
                    xStartMm={29.4}
                    widthMm={8.2}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="kodak_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={1}
                    count={16}
                  />
                  <DxBarcodeSvg
                    xStartMm={0.4}
                    widthMm={4.4}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="kodak_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={2}
                    count={9}
                  />
                </>
              )}

              {spec.frame_number_style !== "none" && (
                <text
                  x={7.5}
                  y={botY}
                  fill={color}
                  fontFamily={fontFamily}
                  fontSize={spec.num_size_mm}
                  fontWeight={spec.num_weight}
                  letterSpacing={numTracking * 0.5}
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {parts.plain}
                </text>
              )}

              {spec.arrow_style === "kodak_under_arrow" ? (
                <>
                  <text
                    x={26.5}
                    y={botBandTop + 0.78}
                    fill={color}
                    fontFamily={fontFamily}
                    fontSize={spec.half_size_mm}
                    fontWeight={spec.num_weight}
                    letterSpacing={numTracking}
                    textAnchor="middle"
                    dominantBaseline="central"
                  >
                    {parts.half}
                  </text>
                  <KodakUnderArrowSvg xStart={25.05} y={botBandTop + 1.56} color={color} />
                </>
              ) : (
                spec.frame_number_style !== "none" && (
                  <text
                    x={26.5}
                    y={botY}
                    fill={color}
                    fontFamily={fontFamily}
                    fontSize={spec.half_size_mm}
                    fontWeight={spec.num_weight}
                    letterSpacing={numTracking}
                    textAnchor="middle"
                    dominantBaseline="central"
                  >
                    {parts.half}
                  </text>
                )
              )}
            </>
          ) : (
            <>
              {/* Ilford / Harman / fallback (right-aligned whole frame number) */}
              {topText && (
                <text
                  x={topX / topScaleX}
                  y={topY}
                  fill={color}
                  fontFamily={fontFamily}
                  fontSize={spec.top_size_mm}
                  fontWeight={spec.top_weight}
                  letterSpacing={topTracking}
                  dominantBaseline="central"
                  transform={topScaleX !== 1 ? `scale(${topScaleX}, 1)` : undefined}
                >
                  {topText}
                </text>
              )}

              {spec.top_emulsion_code && (
                <text
                  x={(spec.font_style === "ilford_grotesque" ? 24.8 : 24.2) / topScaleX}
                  y={topY}
                  fill={color}
                  opacity={0.92}
                  fontFamily={fontFamily}
                  fontSize={spec.top_size_mm * 0.94}
                  fontWeight={spec.top_weight}
                  letterSpacing={topTracking}
                  dominantBaseline="central"
                  transform={topScaleX !== 1 ? `scale(${topScaleX}, 1)` : undefined}
                >
                  {spec.top_emulsion_code}
                </text>
              )}

              {/* Top whole frame number (right-aligned near hole #7; omitted on Ilford) */}
              {spec.show_top_frame_number && spec.frame_number_style !== "none" && (
                <text
                  x={30.8}
                  y={topY}
                  fill={color}
                  fontFamily={fontFamily}
                  fontSize={spec.num_size_mm}
                  fontWeight={spec.num_weight}
                  letterSpacing={topTracking * 0.35}
                  dominantBaseline="central"
                >
                  {parts.plain}
                </text>
              )}

              {/* Connected comb ISO 1007 DX barcode tracks */}
              {spec.barcode_type === "kodak_dx" && (
                <>
                  <DxBarcodeSvg
                    xStartMm={1.4}
                    widthMm={13.2}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="kodak_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={0}
                    count={24}
                  />
                  <DxBarcodeSvg
                    xStartMm={22.0}
                    widthMm={8.6}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="kodak_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={1}
                    count={16}
                  />
                </>
              )}

              {spec.barcode_type === "fuji_dx" && (
                <>
                  <DxBarcodeSvg
                    xStartMm={1.4}
                    widthMm={8.4}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="fuji_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={0}
                    count={18}
                  />
                  <DxBarcodeSvg
                    xStartMm={20.6}
                    widthMm={10.0}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="fuji_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={1}
                    count={20}
                  />
                </>
              )}

              {spec.barcode_type === "ilford_dx" && (
                <>
                  <DxBarcodeSvg
                    xStartMm={1.8}
                    widthMm={12.6}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="ilford_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={0}
                    count={20}
                  />
                  <DxBarcodeSvg
                    xStartMm={21.8}
                    widthMm={8.4}
                    bandTopMm={botBandTop}
                    bandHeightMm={bandH}
                    color={color}
                    barcodeType="ilford_dx"
                    dxCode={dxCode}
                    frameNum={parts.numeric}
                    half={1}
                    count={14}
                  />
                </>
              )}

              {/* Bottom half-frame group + authentic arrow geometry */}
              {spec.arrow_style === "kodak_under_arrow" ? (
                <>
                  <text
                    x={16.6}
                    y={botBandTop + 0.78}
                    fill={color}
                    fontFamily={fontFamily}
                    fontSize={spec.half_size_mm}
                    fontWeight={spec.num_weight}
                    letterSpacing={numTracking}
                    dominantBaseline="central"
                  >
                    {parts.half}
                  </text>
                  <KodakUnderArrowSvg xStart={16.4} y={botBandTop + 1.56} color={color} />
                </>
              ) : (
                spec.frame_number_style !== "none" && (
                  <text
                    x={17.0}
                    y={botY}
                    fill={color}
                    fontFamily={fontFamily}
                    fontSize={spec.half_size_mm}
                    fontWeight={spec.num_weight}
                    letterSpacing={numTracking}
                    dominantBaseline="central"
                  >
                    {parts.half}
                  </text>
                )
              )}

              {/* Bottom right-aligned whole frame number */}
              {spec.frame_number_style !== "none" && (
                <text
                  x={30.8}
                  y={botY}
                  fill={color}
                  fontFamily={fontFamily}
                  fontSize={spec.num_size_mm}
                  fontWeight={spec.num_weight}
                  letterSpacing={numTracking * 0.5}
                  dominantBaseline="central"
                >
                  {parts.plain}
                </text>
              )}
            </>
          )}
        </g>
      )}

      {/* Restrained per-frame deterministic micro-dust (strictly outside holes & gate) */}
      {(dust.specks.length > 0 || dust.wisps.length > 0) && (
        <g pointerEvents="none">
          {dust.specks.map((s, idx) => (
            <circle
              key={`ds${idx}`}
              cx={s.x}
              cy={s.y}
              r={s.r}
              fill="#eee8da"
              opacity={s.alpha}
            />
          ))}
          {dust.wisps.map((w, idx) => (
            <line
              key={`dw${idx}`}
              x1={w.x0}
              y1={w.y0}
              x2={w.x1}
              y2={w.y1}
              stroke="#e8e2d4"
              strokeWidth={0.022}
              strokeLinecap="round"
              opacity={w.alpha}
            />
          ))}
        </g>
      )}
    </g>
  );
}
