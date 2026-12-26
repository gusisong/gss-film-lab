/**
 * Isomorphic SSOT 35mm film perforation & rebate geometry/encoding module (ADR-047 v2).
 * Mirrors backend/app/services/border_35mm.py pixel-for-pixel from shared/film_rebate_specs.json
 * (dual-layer schema v2.0.0: family `templates` + per-stock `overrides`).
 */

import rawSpecs from "../../../../shared/film_rebate_specs.json";

export type PerfType = "ks" | "bh";
export type RebateFontStyle =
  | "kodak_still"
  | "fuji_wide"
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

export function resolveTopText(spec: StockRebateSpec, frameNum: number): string {
  const baseText = spec.top_text || "";
  const altText = spec.top_alt_text || "";
  if (!altText) return baseText;
  if (spec.top_cycle_period > 0 && frameNum % spec.top_cycle_period === spec.top_cycle_phase) {
    return altText;
  }
  if (spec.top_alternating && frameNum % 2 === 0) {
    return altText;
  }
  return baseText;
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

export interface CinemaSlotLayout {
  slotIdx: number;
  footNum: number;
  texts: Array<{ text: string; x: number; sizeMm: number; weight: number }>;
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
  frameNum: number
): CinemaSlotLayout {
  const prefix = spec.keykode_prefix ?? "EJ  05  9548";
  const emulsion = spec.keykode_emulsion ?? "EASTMAN  5219 456  01801 28 177 2022";
  const baseFoot = spec.keykode_base_foot ?? 4749;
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
    clipBars(generateKeykodeBars(emulsion, `${prefix} ${footNum}`, 21.0, 50.5));
  }
  if (slotIdx === 4 || slotIdx === 5) {
    clipBars(generateKeykodeBars(emulsion, `${prefix} ${footNum}+32`, 172.6, 50.5));
  }

  const symAt = (salt: number) =>
    MATCH_CHECK_SYMBOLS[(footNum * 3 + salt) % MATCH_CHECK_SYMBOLS.length];

  if (slotIdx === 0) {
    texts.push({
      text: `${prefix}  ${footNum}`,
      x: 1.2,
      sizeMm: spec.num_size_mm || 1.24,
      weight: spec.num_weight || 500,
    });
    dots.push({ cx: 19.6, r: 0.23 });
  } else if (slotIdx === 1) {
    hyphens.push(36.0);
  } else if (slotIdx === 2) {
    hyphens.push(17.0, 36.0);
    symbols.push({ symbol: symAt(1), x: 27.5 });
  } else if (slotIdx === 3) {
    texts.push({
      text: emulsion,
      x: 2.5,
      sizeMm: spec.half_size_mm || 0.74,
      weight: 400,
    });
  } else if (slotIdx === 4) {
    texts.push({
      text: `${compactPrefix} ${footNum}+32`,
      x: 1.2,
      sizeMm: spec.half_size_mm || 0.74,
      weight: 400,
    });
    dots.push({ cx: 19.2, r: 0.19 });
  } else if (slotIdx === 5) {
    hyphens.push(36.0);
  } else if (slotIdx === 6) {
    hyphens.push(17.0, 36.0);
    symbols.push({ symbol: symAt(2), x: 26.0 });
  } else if (slotIdx === 7) {
    hyphens.push(17.0, 36.0);
    symbols.push({ symbol: symAt(3), x: 27.5 });
  }

  return { slotIdx, footNum, texts, dots, bars, hyphens, symbols };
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
