/**
 * Isomorphic SSOT 35mm film perforation & rebate geometry/encoding module (ADR-047 v2).
 * Mirrors backend/app/services/border_35mm.py pixel-for-pixel from shared/film_rebate_specs.json
 * (dual-layer schema v2.0.0: family `templates` + per-stock `overrides`).
 */

import rawSpecs from "../../../../shared/film_rebate_specs.json";

export type PerfType = "ks" | "bh";
export type RebateFontStyle =
  | "kodak_still"
  | "fuji_pixel_led"
  | "ilford_grotesque"
  | "cine_keykode"
  | "cinestill_clean";
export type RebateBarcodeType =
  | "kodak_dx"
  | "fuji_dx"
  | "ilford_dx"
  | "keykode"
  | "none";
export type RebateArrowStyle = "none" | "fuji_pentagon" | "kodak_under_arrow";
export type CalibrationTier =
  | "tier1_user_anchor"
  | "tier2_public_photo"
  | "tier3_family_inferred";

export interface StockRebateSpec {
  template: string;
  family: string;
  calibration_tier: CalibrationTier;
  calibration_anchor: string;
  perf_type: PerfType;
  is_positive: boolean;
  base_rgb: [number, number, number];
  text_rgb: [number, number, number];
  glow_alpha: number;
  font_style: RebateFontStyle;
  top_weight: number;
  num_weight: number;
  top_scale_x: number;
  top_size_mm: number;
  num_size_mm: number;
  half_size_mm: number;
  frame_number_style: string;
  show_top_frame_number: boolean;
  frame_num_align: "left" | "right";
  top_cycle_period: number;
  top_cycle_phase: number;
  top_alternating: boolean;
  top_text: string;
  top_alt_text: string | null;
  top_emulsion_code: string | null;
  arrow_style: RebateArrowStyle;
  show_roll_subscript: boolean;
  roll_subscript: string | null;
  barcode_type: RebateBarcodeType;
  dx_code: string | null;
  keykode_prefix: string | null;
  keykode_emulsion: string | null;
  keykode_base_foot: number | null;
  keykode_min_year?: number | null;
  dust_intensity: number;
}

export interface RebateGeometry {
  slot_width_mm: number;
  strip_height_mm: number;
  gate_x_mm: number;
  gate_y_mm: number;
  gate_w_mm: number;
  gate_h_mm: number;
  gate_corner_radius_mm: number;
  perfs_per_slot: number;
  perf_pitch_mm: number;
  ks: {
    width_mm: number;
    height_mm: number;
    radius_mm: number;
    top_y_mm: number;
    bottom_y_mm: number;
  };
  bh: {
    width_mm: number;
    height_mm: number;
    arc_sagitta_mm: number;
    corner_radius_mm: number;
    top_y_mm: number;
    bottom_y_mm: number;
  };
  hole_d50_neg_rgb: [number, number, number];
  hole_d50_slide_rgb: [number, number, number];
  hole_d50_unexposed_rgb: [number, number, number];
}

interface RawStockEntry {
  template: string;
  calibration_tier?: CalibrationTier;
  calibration_anchor?: string;
  overrides?: Record<string, unknown>;
}

const MATCH_CHECK_SYMBOLS = ["▽", "#", "*", "$", "[", "↑"] as const;

export const REBATE_GEOMETRY: RebateGeometry = rawSpecs.geometry as RebateGeometry;
export const KEYKODE_PIXEL_GLYPHS_5X7: Record<string, string[]> =
  (rawSpecs.keykode_pixel_glyphs_5x7 as Record<string, string[]>) ?? {};
export const FUJI_LED_THIN_7R: Record<string, string[]> =
  (rawSpecs.fuji_led_thin_7r as Record<string, string[]>) ?? {};
export const FUJI_LED_BOLD_10R: Record<string, string[]> =
  (rawSpecs.fuji_led_bold_10r as Record<string, string[]>) ?? {};
export const FUJI_LED_ARROW_22X11: string[] =
  (rawSpecs.fuji_led_arrow_22x11 as string[]) ?? [];

const REBATE_TEMPLATES = rawSpecs.templates as unknown as Record<
  string,
  Partial<StockRebateSpec>
>;
const RAW_STOCKS = rawSpecs.stocks as Record<string, RawStockEntry>;

export const STOCK_REBATE_SPECS: Record<string, StockRebateSpec> = Object.fromEntries(
  Object.entries(RAW_STOCKS).map(([stockId, entry]) => {
    const template = REBATE_TEMPLATES[entry.template] ?? {};
    const merged = {
      ...template,
      ...(entry.overrides ?? {}),
      template: entry.template,
      family: entry.template,
      calibration_tier: entry.calibration_tier ?? "tier3_family_inferred",
      calibration_anchor: entry.calibration_anchor ?? "",
    } as StockRebateSpec;
    return [stockId, merged];
  })
);

export function rgbTupleToHex(rgb: readonly [number, number, number]): string {
  return (
    "#" +
    rgb
      .map((c) =>
        Math.max(0, Math.min(255, Math.round(c)))
          .toString(16)
          .padStart(2, "0")
      )
      .join("")
  );
}

export function getFilmRebateSpec(stockId?: string | null): StockRebateSpec {
  const clean = (stockId ?? "").trim();
  if (clean && STOCK_REBATE_SPECS[clean]) {
    return STOCK_REBATE_SPECS[clean];
  }
  return STOCK_REBATE_SPECS.unexposed_black;
}

export function getFilmBaseHex(stockId?: string | null): string {
  return rgbTupleToHex(getFilmRebateSpec(stockId).base_rgb);
}

export function getHoleD50Rgb(spec: StockRebateSpec): [number, number, number] {
  if (spec.template === "unexposed") return REBATE_GEOMETRY.hole_d50_unexposed_rgb;
  if (spec.is_positive) return REBATE_GEOMETRY.hole_d50_slide_rgb;
  return REBATE_GEOMETRY.hole_d50_neg_rgb;
}

export function parseAuthenticFrameNumber(
  frameNumber: string | null | undefined,
  fallbackIndex = 1
): { plain: string; half: string; main: string; numeric: number } {
  const raw = (frameNumber ?? "").trim().toUpperCase();
  const match = raw.match(/^0*(\d+)([A-Z]?)$/);
  if (match) {
    const num = Math.max(1, Number.parseInt(match[1], 10));
    const suffix = match[2] || "A";
    return {
      plain: String(num),
      half: `${num}${suffix}`,
      main: `${num}${suffix}`,
      numeric: num,
    };
  }
  const safe = Math.max(1, fallbackIndex);
  return {
    plain: String(safe),
    half: `${safe}A`,
    main: `${safe}A`,
    numeric: safe,
  };
}

export function resolveTopText(
  spec: StockRebateSpec,
  frameNum: number,
  stockId?: string | null,
  rollSeed?: string | null
): string {
  const baseText = spec.top_text || "";
  const altText = spec.top_alt_text || "";
  if (!altText) return baseText;
  let useAlt = false;
  if (spec.top_cycle_period > 0 && frameNum % spec.top_cycle_period === spec.top_cycle_phase) {
    useAlt = true;
  } else if (spec.top_alternating && frameNum % 2 === 0) {
    useAlt = true;
  }
  if (!useAlt) return baseText;

  const cleanSeed = (rollSeed ?? "").trim();
  if (cleanSeed && /-\d{3}$/.test(altText)) {
    const seedKey = `FUJI_ROLL:${(stockId ?? "").trim() || spec.template}:${cleanSeed}`;
    const rng = mulberry32(fnv1a32(seedKey));
    const batch = 1 + Math.floor(rng() * 99);
    return altText.replace(/-\d{3}$/, `-${String(batch).padStart(3, "0")}`);
  }
  return altText;
}

function fnv1a32(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1) >>> 0;
    t = (t ^ (t + Math.imul(t ^ (t >>> 7), t | 61))) >>> 0;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDxBits(
  dxCode: string,
  frameNum: number,
  half: number,
  count: number
): number[] {
  const seed = fnv1a32(`DX:${dxCode}:${frameNum}:${half}`);
  const bits: number[] = [1, 0, 1];
  const digits = dxCode
    .split("")
    .filter((c) => c >= "0" && c <= "9")
    .map((c) => Number.parseInt(c, 10));
  const safeDigits = digits.length > 0 ? digits : [0, 1, 7, 5, 3, 4];
  let payloadVal = 0;
  for (const d of safeDigits) {
    payloadVal = (Math.imul(payloadVal, 10) + d) >>> 0;
  }
  payloadVal = (payloadVal ^ (((frameNum * 37 + half * 13) & 0xff) << 12)) >>> 0;
  const rng = mulberry32((seed ^ payloadVal) >>> 0);
  while (bits.length < count - 3) {
    const bitIdx = bits.length - 3;
    if (bitIdx < 20) {
      bits.push((payloadVal >>> (bitIdx % 20)) & 1);
    } else {
      bits.push(rng() > 0.44 ? 1 : 0);
    }
  }
  bits.push(1, 0, 1);
  return bits.slice(0, count);
}

export function generateKeykodeBars(
  emulsion: string,
  footageStr: string,
  xStartMm: number,
  widthMm = 50.5
): Array<{ x: number; w: number }> {
  const rng = mulberry32(fnv1a32(`KK:${emulsion}:${footageStr}`));
  const bars: Array<{ x: number; w: number }> = [];
  let x = xStartMm;
  const xEnd = xStartMm + widthMm;
  const pattern: Array<[number, number]> = [
    [0.24, 0.16],
    [0.14, 0.22],
    [0.32, 0.16],
    [0.14, 0.18],
  ];
  let i = 0;
  while (x < xEnd - 0.35) {
    let bw: number;
    let gap: number;
    if (i < pattern.length) {
      [bw, gap] = pattern[i];
    } else if (x > xEnd - 1.4) {
      bw = i % 2 === 0 ? 0.28 : 0.18;
      gap = 0.16;
    } else {
      bw = 0.14 + rng() * 0.26;
      gap = 0.14 + rng() * 0.22;
    }
    if (x + bw > xEnd) break;
    bars.push({ x: Number(x.toFixed(4)), w: Number(bw.toFixed(4)) });
    x += bw + gap;
    i += 1;
  }
  return bars;
}

export function parseYearFromTimestamp(raw?: string | null): number | null {
  if (!raw) return null;
  const m = String(raw).match(/\b((?:19|20)\d{2})\b/);
  return m ? Number.parseInt(m[1], 10) : null;
}

/**
 * Deterministically derive per-roll cinema Keykode prefix, EASTMAN serial line & base foot.
 * Exact 1:1 mirror of backend `resolve_cinema_roll_identity` in border_35mm.py.
 */
export function resolveCinemaRollIdentity(
  spec: StockRebateSpec,
  stockId?: string | null,
  rollSeed?: string | null,
  capturedAt?: string | null
): { prefix: string; emulsion: string; baseFoot: number } {
  const defaultPrefix = spec.keykode_prefix ?? "EJ  05  9548";
  const defaultEmulsion = spec.keykode_emulsion ?? "EASTMAN  5219 456  01801 28 177 2022";
  const defaultBaseFoot = spec.keykode_base_foot ?? 4749;

  const prefTokens = defaultPrefix.trim().split(/\s+/);
  const filmCode = prefTokens[0] || "EJ";
  const emTokens = defaultEmulsion.trim().split(/\s+/);
  const productCode = emTokens.length >= 2 ? emTokens[1] : "5219";
  const lastTok = emTokens[emTokens.length - 1] ?? "";
  const defaultYear = /^\d{4}$/.test(lastTok) ? Number.parseInt(lastTok, 10) : 2024;
  const minYear = spec.keykode_min_year ?? (productCode === "5222" ? 1990 : 2008);

  const parsedYear = parseYearFromTimestamp(capturedAt);
  const year =
    parsedYear !== null ? Math.max(minYear, Math.min(2099, parsedYear)) : defaultYear;

  const cleanSeed = (rollSeed ?? "").trim();
  if (!cleanSeed) {
    if (parsedYear !== null && /^\d{4}$/.test(lastTok)) {
      return {
        prefix: defaultPrefix,
        emulsion: defaultEmulsion.replace(/\d{4}$/, String(year).padStart(4, "0")),
        baseFoot: defaultBaseFoot,
      };
    }
    return { prefix: defaultPrefix, emulsion: defaultEmulsion, baseFoot: defaultBaseFoot };
  }

  const seedKey = `CINE_ROLL:${(stockId ?? "").trim() || productCode}:${cleanSeed}`;
  const rng = mulberry32(fnv1a32(seedKey));
  const batch2 = 1 + Math.floor(rng() * 9);
  const roll4 = 1000 + Math.floor(rng() * 9000);
  const baseFoot = 1200 + Math.floor(rng() * 8200);
  const emulsion3 = 101 + Math.floor(rng() * 599);
  const rollPart5 = 1001 + Math.floor(rng() * 8999);
  const strip2 = 1 + Math.floor(rng() * 38);
  const printer3 = 101 + Math.floor(rng() * 199);

  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  return {
    prefix: `${filmCode}  ${pad(batch2, 2)}  ${pad(roll4, 4)}`,
    emulsion: `EASTMAN  ${productCode} ${pad(emulsion3, 3)}  ${pad(rollPart5, 5)} ${pad(strip2, 2)} ${pad(printer3, 3)} ${pad(year, 4)}`,
    baseFoot,
  };
}

/**
 * Tokenize uppercase text into glyph keys, optionally folding 'III' into 'Ⅲ'.
 * Identical to backend `_tokenize_pixel_text` in border_35mm.py.
 */
export function tokenizePixelText(
  text: string,
  glyphs: Record<string, string[]>,
  tokenizeRomanIii = false
): string[] {
  const upper = text.toUpperCase();
  if (!tokenizeRomanIii || !("Ⅲ" in glyphs)) {
    return upper.split("");
  }
  const tokens: string[] = [];
  let i = 0;
  while (i < upper.length) {
    if (upper.slice(i, i + 3) === "III") {
      tokens.push("Ⅲ");
      i += 3;
    } else {
      tokens.push(upper[i]);
      i += 1;
    }
  }
  return tokens;
}

/**
 * Measure exact width in mm for a solid-pixel string (supports variable glyph widths).
 * Identical to backend `_measure_solid_pixel_width_mm` in border_35mm.py.
 */
export function measurePixelGridTextWidthMm(
  glyphs: Record<string, string[]>,
  text: string,
  heightMm: number,
  aspectX = 0.88,
  charGapCells = 1.25,
  tokenizeRomanIii = false
): number {
  const keys = Object.keys(glyphs);
  if (!text || keys.length === 0) return 0;
  const rows = glyphs[keys[0]].length;
  const cellH = heightMm / rows;
  const cellW = cellH * aspectX;
  const spaceGrid = glyphs[" "] ?? Array(rows).fill("...");
  const tokens = tokenizePixelText(text, glyphs, tokenizeRomanIii);
  let totalCells = 0;
  for (const tok of tokens) {
    const grid = glyphs[tok] ?? spaceGrid;
    const cols = grid[0]?.length ?? 3;
    totalCells += cols + charGapCells;
  }
  if (tokens.length > 0) {
    totalCells -= charGapCells;
  }
  return totalCells * cellW;
}

/**
 * Build a single merged SVG `<path d="..." />` string for any solid-pixel glyph table.
 * Identical geometry to backend `_draw_solid_pixel_text` in border_35mm.py.
 */
export function buildPixelGridTextPathD(
  glyphs: Record<string, string[]>,
  text: string,
  xMm: number,
  yCenterMm: number,
  heightMm: number,
  aspectX = 0.88,
  charGapCells = 1.25,
  overlap = 1.06,
  tokenizeRomanIii = false
): string {
  const keys = Object.keys(glyphs);
  if (!text || keys.length === 0) return "";
  const rows = glyphs[keys[0]].length;
  const cellH = heightMm / rows;
  const cellW = cellH * aspectX;
  const y0Mm = yCenterMm - heightMm / 2;
  const padX = cellW * (overlap - 1) * 0.5;
  const padY = cellH * (overlap - 1) * 0.5;
  const spaceGrid = glyphs[" "] ?? Array(rows).fill("...");
  const parts: string[] = [];
  let cx = xMm;
  const tokens = tokenizePixelText(text, glyphs, tokenizeRomanIii);
  for (const tok of tokens) {
    const grid = glyphs[tok] ?? spaceGrid;
    const cols = grid[0]?.length ?? 3;
    for (let r = 0; r < grid.length; r += 1) {
      const row = grid[r];
      let c = 0;
      while (c < cols) {
        if (row[c] === "#") {
          const c0 = c;
          while (c < cols && row[c] === "#") c += 1;
          const rx0 = cx + c0 * cellW - padX;
          const rx1 = cx + c * cellW + padX;
          const ry0 = y0Mm + r * cellH - padY;
          const ry1 = y0Mm + (r + 1) * cellH + padY;
          parts.push(
            `M${rx0.toFixed(3)} ${ry0.toFixed(3)}h${(rx1 - rx0).toFixed(3)}v${(ry1 - ry0).toFixed(3)}h-${(rx1 - rx0).toFixed(3)}Z`
          );
        } else {
          c += 1;
        }
      }
    }
    cx += (cols + charGapCells) * cellW;
  }
  return parts.join("");
}

/**
 * Build a single merged SVG `<path d="..." />` for a 2D pixel-LED bitmap (e.g. Fuji arrow).
 * Identical geometry to backend `_draw_solid_pixel_bitmap` in border_35mm.py.
 */
export function buildPixelBitmapPathD(
  grid: string[],
  xMm: number,
  yCenterMm: number,
  wMm: number,
  hMm: number,
  overlap = 1.04
): string {
  if (!grid || grid.length === 0) return "";
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  if (rows === 0 || cols === 0) return "";
  const cellW = wMm / cols;
  const cellH = hMm / rows;
  const y0Mm = yCenterMm - hMm / 2;
  const padX = cellW * (overlap - 1) * 0.5;
  const padY = cellH * (overlap - 1) * 0.5;
  const parts: string[] = [];
  for (let r = 0; r < rows; r += 1) {
    const row = grid[r];
    let c = 0;
    while (c < cols) {
      if (row[c] === "#") {
        const c0 = c;
        while (c < cols && row[c] === "#") c += 1;
        const rx0 = xMm + c0 * cellW - padX;
        const rx1 = xMm + c * cellW + padX;
        const ry0 = y0Mm + r * cellH - padY;
        const ry1 = y0Mm + (r + 1) * cellH + padY;
        parts.push(
          `M${rx0.toFixed(3)} ${ry0.toFixed(3)}h${(rx1 - rx0).toFixed(3)}v${(ry1 - ry0).toFixed(3)}h-${(rx1 - rx0).toFixed(3)}Z`
        );
      } else {
        c += 1;
      }
    }
  }
  return parts.join("");
}

/**
 * Build a single merged SVG `<path d="..." />` string for solid-pixel 5x7 Keykode text.
 * Identical geometry to backend `_draw_solid_pixel_text` in border_35mm.py.
 */
export function buildSolidPixelPathD(
  text: string,
  xMm: number,
  yCenterMm: number,
  heightMm: number,
  aspectX = 0.88,
  charGapCells = 1.25,
  overlap = 1.06
): string {
  return buildPixelGridTextPathD(
    KEYKODE_PIXEL_GLYPHS_5X7,
    text,
    xMm,
    yCenterMm,
    heightMm,
    aspectX,
    charGapCells,
    overlap,
    false
  );
}

export interface CinemaSlotLayout {
  slotIdx: number;
  footNum: number;
  prefix: string;
  emulsion: string;
  texts: Array<{
    text: string;
    x: number;
    sizeMm: number;
    weight: number;
    trackingMm: number;
    renderMode: "font" | "pixel_5x7";
  }>;
  dots: Array<{ cx: number; r: number }>;
  bars: Array<{ x: number; w: number }>;
  hyphens: number[];
  symbols: Array<{ symbol: string; x: number }>;
}

/**
 * Slice Kodak 64-perf (8 still frames = 304.0mm = 1 ft) Keykode timeline for a frame.
 * Identical to backend `build_cinema_slot_layout` in border_35mm.py.
 */
export function buildCinemaSlotLayout(
  spec: StockRebateSpec,
  frameNum: number,
  stockId?: string | null,
  rollSeed?: string | null,
  capturedAt?: string | null
): CinemaSlotLayout {
  const { prefix, emulsion, baseFoot } = resolveCinemaRollIdentity(
    spec,
    stockId,
    rollSeed,
    capturedAt
  );
  const idx = Math.max(0, frameNum - 1);
  const slotIdx = idx % 8;
  const footNum = baseFoot + Math.floor(idx / 8);
  const compactPrefix = prefix.replace(/\s+/g, " ").trim();

  const winStart = slotIdx * 38.0;
  const winEnd = winStart + 38.0;

  const texts: CinemaSlotLayout["texts"] = [];
  const dots: CinemaSlotLayout["dots"] = [];
  const bars: CinemaSlotLayout["bars"] = [];
  const hyphens: number[] = [];
  const symbols: CinemaSlotLayout["symbols"] = [];

  const clipBars = (globalBars: Array<{ x: number; w: number }>) => {
    for (const b of globalBars) {
      if (b.x + b.w <= winStart || b.x >= winEnd) continue;
      const clippedX = Math.max(b.x, winStart);
      const clippedEnd = Math.min(b.x + b.w, winEnd);
      if (clippedEnd - clippedX >= 0.05) {
        bars.push({
          x: Number((clippedX - winStart).toFixed(4)),
          w: Number((clippedEnd - clippedX).toFixed(4)),
        });
      }
    }
  };

  if (slotIdx === 0 || slotIdx === 1) {
    clipBars(generateKeykodeBars(emulsion, `${prefix} ${footNum}`, 17.6, 52.0));
  }
  if (slotIdx === 4 || slotIdx === 5) {
    clipBars(generateKeykodeBars(emulsion, `${prefix} ${footNum}+32`, 165.8, 52.0));
  }

  const symAt = (salt: number) =>
    MATCH_CHECK_SYMBOLS[(footNum * 3 + salt) % MATCH_CHECK_SYMBOLS.length];

  if (slotIdx === 0) {
    texts.push({
      text: `${prefix}  ${footNum}`,
      x: 1.2,
      sizeMm: spec.num_size_mm || 1.36,
      weight: spec.num_weight || 600,
      trackingMm: 0.08,
      renderMode: "font",
    });
    dots.push({ cx: 16.0, r: 0.24 });
  } else if (slotIdx === 1) {
    hyphens.push(36.0);
  } else if (slotIdx === 2) {
    hyphens.push(17.0, 36.0);
    symbols.push({ symbol: symAt(1), x: 27.5 });
  } else if (slotIdx === 3) {
    texts.push({
      text: emulsion,
      x: 2.5,
      sizeMm: spec.half_size_mm || 0.76,
      weight: 500,
      trackingMm: 0,
      renderMode: "pixel_5x7",
    });
  } else if (slotIdx === 4) {
    texts.push({
      text: `${compactPrefix} ${footNum}+32`,
      x: 1.2,
      sizeMm: spec.half_size_mm || 0.76,
      weight: 500,
      trackingMm: 0,
      renderMode: "pixel_5x7",
    });
    dots.push({ cx: 12.2, r: 0.19 });
  } else if (slotIdx === 5) {
    hyphens.push(36.0);
  } else if (slotIdx === 6) {
    hyphens.push(17.0, 36.0);
    symbols.push({ symbol: symAt(2), x: 26.0 });
  } else if (slotIdx === 7) {
    hyphens.push(17.0, 36.0);
    symbols.push({ symbol: symAt(3), x: 27.5 });
  }

  return { slotIdx, footNum, prefix, emulsion, texts, dots, bars, hyphens, symbols };
}

function isInsideHole(xMm: number, yMm: number): boolean {
  const pitch = REBATE_GEOMETRY.perf_pitch_mm;
  for (let i = 0; i < REBATE_GEOMETRY.perfs_per_slot; i += 1) {
    const cx = (i + 0.5) * pitch;
    if (Math.abs(xMm - cx) <= 1.25) {
      if ((yMm >= 1.75 && yMm <= 5.15) || (yMm >= 29.85 && yMm <= 33.25)) {
        return true;
      }
    }
  }
  return false;
}

export interface MicroDustData {
  specks: Array<{ x: number; y: number; r: number; alpha: number }>;
  wisps: Array<{ x0: number; y0: number; x1: number; y1: number; alpha: number }>;
}

export function generateMicroDust(seedStr: string, intensity: number): MicroDustData {
  if (intensity <= 0) return { specks: [], wisps: [] };
  const rng = mulberry32(fnv1a32(`DUST:${seedStr}`));
  const speckCount = Math.max(2, Math.round(intensity * 36));
  const specks: MicroDustData["specks"] = [];
  let attempts = 0;
  while (specks.length < speckCount && attempts < speckCount * 6) {
    attempts += 1;
    const x = rng() * 38.0;
    const y = rng() < 0.5 ? 0.15 + rng() * 5.05 : 29.8 + rng() * 5.05;
    if (isInsideHole(x, y)) continue;
    const r = 0.014 + Math.pow(rng(), 2.8) * 0.036;
    const alpha = (0.08 + rng() * 0.18) * Math.min(1.0, intensity * 3.0);
    specks.push({
      x: Number(x.toFixed(4)),
      y: Number(y.toFixed(4)),
      r: Number(r.toFixed(4)),
      alpha: Number(alpha.toFixed(4)),
    });
  }

  const wispCount = intensity >= 0.12 && rng() < 0.45 ? 1 : 0;
  const wisps: MicroDustData["wisps"] = [];
  for (let i = 0; i < wispCount; i += 1) {
    const x0 = 0.4 + rng() * 35.5;
    const y0 = rng() < 0.5 ? 0.35 + rng() * 4.5 : 30.15 + rng() * 4.5;
    if (isInsideHole(x0, y0)) continue;
    const length = 0.25 + rng() * 0.65;
    const angle = (rng() - 0.5) * 0.9;
    const x1 = Math.min(37.7, Math.max(0.3, x0 + Math.cos(angle) * length));
    const y1 = y0 + Math.sin(angle) * length * 0.35;
    if (isInsideHole(x1, y1)) continue;
    const alpha = (0.07 + rng() * 0.11) * Math.min(1.0, intensity * 3.0);
    wisps.push({
      x0: Number(x0.toFixed(4)),
      y0: Number(y0.toFixed(4)),
      x1: Number(x1.toFixed(4)),
      y1: Number(y1.toFixed(4)),
      alpha: Number(alpha.toFixed(4)),
    });
  }
  return { specks, wisps };
}

/**
 * Build exact SMPTE 93 BH perforation SVG path for a horizontal 35mm strip:
 * straight vertical left/right sides, outward-curving circular top/bottom arcs.
 */
export function buildBhPerfPath(
  x: number,
  y: number,
  w: number,
  h: number,
  sagitta = REBATE_GEOMETRY.bh.arc_sagitta_mm
): string {
  const halfW = w / 2;
  const sag = Math.max(0.05, Math.min(sagitta, h * 0.22));
  const r = (sag * sag + halfW * halfW) / (2 * sag);
  const topCornerY = y + sag;
  const botCornerY = y + h - sag;
  const fmt = (n: number) => n.toFixed(4);
  return [
    `M ${fmt(x)} ${fmt(topCornerY)}`,
    `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x + w)} ${fmt(topCornerY)}`,
    `L ${fmt(x + w)} ${fmt(botCornerY)}`,
    `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x)} ${fmt(botCornerY)}`,
    "Z",
  ].join(" ");
}
