import { StockId, StockMeta } from "../types/api";

export type RebateFamily =
  | "fuji"
  | "kodak_still"
  | "kodak_cine"
  | "bw"
  | "cinestill"
  | "harman"
  | "unexposed";

export type RebateFontStyle = "fuji-sans" | "optical-mono" | "cine-mono" | "bw-sans";

export interface RebateStyle {
  family: RebateFamily;
  color: string;
  rgb: string;
  topLabel: string;
  arrowSymbol: string;
  showHalfFrame: boolean;
  showSparseDx: boolean;
  showKeykode: boolean;
  keykodePrefix?: string;
  fontStyle: RebateFontStyle;
}

const FUJI_BASE: Omit<RebateStyle, "topLabel"> = {
  family: "fuji",
  color: "#D8A648",
  rgb: "216, 166, 72",
  arrowSymbol: "▷",
  showHalfFrame: true,
  showSparseDx: false,
  showKeykode: false,
  fontStyle: "fuji-sans",
};

const KODAK_STILL_BASE: Omit<RebateStyle, "topLabel"> = {
  family: "kodak_still",
  color: "#D48832",
  rgb: "212, 136, 50",
  arrowSymbol: "▶",
  showHalfFrame: false,
  showSparseDx: true,
  showKeykode: false,
  fontStyle: "optical-mono",
};

const KODAK_CINE_BASE: Omit<RebateStyle, "topLabel" | "keykodePrefix"> = {
  family: "kodak_cine",
  color: "#A9A489",
  rgb: "169, 164, 137",
  arrowSymbol: "",
  showHalfFrame: false,
  showSparseDx: false,
  showKeykode: true,
  fontStyle: "cine-mono",
};

const BW_BASE: Omit<RebateStyle, "topLabel"> = {
  family: "bw",
  color: "#B8B4A8",
  rgb: "184, 180, 168",
  arrowSymbol: "▷",
  showHalfFrame: false,
  showSparseDx: false,
  showKeykode: false,
  fontStyle: "bw-sans",
};

export const REBATE_STYLES: Record<StockId | "unexposed_black", RebateStyle> = {
  // 1. Fujifilm (E-6 & C-41)
  fuji_provia_100f: { ...FUJI_BASE, topLabel: "FUJI  RDPIII" },
  fuji_velvia_50: { ...FUJI_BASE, topLabel: "FUJI  RVP50" },
  fuji_velvia_100: { ...FUJI_BASE, topLabel: "FUJI  RVP100" },
  fuji_pro_400h: { ...FUJI_BASE, topLabel: "FUJI  PRO 400H" },
  fuji_superia_xtra_400: { ...FUJI_BASE, topLabel: "FUJI  SUPERIA 400" },
  fuji_c200: { ...FUJI_BASE, topLabel: "FUJI  C200" },

  // 2. Kodak Pro / Consumer (C-41 & E-6)
  kodak_portra_160: { ...KODAK_STILL_BASE, topLabel: "KODAK PORTRA 160" },
  kodak_portra_400: { ...KODAK_STILL_BASE, topLabel: "KODAK PORTRA 400" },
  kodak_portra_800: { ...KODAK_STILL_BASE, topLabel: "KODAK PORTRA 800" },
  kodak_ektar_100: { ...KODAK_STILL_BASE, topLabel: "KODAK EKTAR 100" },
  kodak_ektachrome_e100: { ...KODAK_STILL_BASE, topLabel: "KODAK E100" },
  kodak_gold_200: { ...KODAK_STILL_BASE, topLabel: "KODAK GOLD 200" },
  kodak_ultramax_400: { ...KODAK_STILL_BASE, topLabel: "KODAK ULTRAMAX 400" },
  kodak_aerocolor_iv_2460: { ...KODAK_STILL_BASE, topLabel: "KODAK 2460" },

  // 3. Kodak Cinema (ECN-2 Keykode)
  kodak_vision3_50d: { ...KODAK_CINE_BASE, topLabel: "EASTMAN 5203", keykodePrefix: "KJ 14" },
  kodak_vision3_250d: { ...KODAK_CINE_BASE, topLabel: "EASTMAN 5207", keykodePrefix: "KJ 27" },
  kodak_vision3_200t: { ...KODAK_CINE_BASE, topLabel: "KODAK 5213", keykodePrefix: "KJ 13" },
  kodak_vision3_500t: { ...KODAK_CINE_BASE, topLabel: "KODAK 5219", keykodePrefix: "KJ 19" },

  // 4. B&W Silver (strictly silver-gray #B8B4A8, no bright orange)
  ilford_hp5_plus: { ...BW_BASE, topLabel: "ILFORD HP5 PLUS" },
  ilford_fp4_plus: { ...BW_BASE, topLabel: "ILFORD FP4 PLUS" },
  ilford_delta_3200: { ...BW_BASE, topLabel: "ILFORD DELTA 3200" },
  kodak_trix_400: { ...BW_BASE, topLabel: "KODAK 400TX", arrowSymbol: "▶" },
  kodak_tmax_100: { ...BW_BASE, topLabel: "KODAK 100TMX", arrowSymbol: "▶" },
  kodak_double_x_5222: { ...BW_BASE, topLabel: "EASTMAN 5222", arrowSymbol: "▶" },
  fuji_acros_100_ii: { ...BW_BASE, topLabel: "FUJI ACROS 100 II", arrowSymbol: "▷" },

  // 5. CineStill & Harman
  cinestill_800t: {
    family: "cinestill",
    color: "#D67C3E",
    rgb: "214, 124, 62",
    topLabel: "CINESTILL 800T",
    arrowSymbol: "▶",
    showHalfFrame: false,
    showSparseDx: false,
    showKeykode: false,
    fontStyle: "optical-mono",
  },
  cinestill_50d: {
    family: "cinestill",
    color: "#D67C3E",
    rgb: "214, 124, 62",
    topLabel: "CINESTILL 50D",
    arrowSymbol: "▶",
    showHalfFrame: false,
    showSparseDx: false,
    showKeykode: false,
    fontStyle: "optical-mono",
  },
  cinestill_400d: {
    family: "cinestill",
    color: "#D67C3E",
    rgb: "214, 124, 62",
    topLabel: "CINESTILL 400D",
    arrowSymbol: "▶",
    showHalfFrame: false,
    showSparseDx: false,
    showKeykode: false,
    fontStyle: "optical-mono",
  },
  harman_phoenix_200: {
    family: "harman",
    color: "#C86A42",
    rgb: "200, 106, 66",
    topLabel: "HARMAN PHOENIX 200",
    arrowSymbol: "▷",
    showHalfFrame: false,
    showSparseDx: false,
    showKeykode: false,
    fontStyle: "bw-sans",
  },

  unexposed_black: {
    family: "unexposed",
    color: "#6E6A63",
    rgb: "110, 106, 99",
    topLabel: "SAFETY FILM",
    arrowSymbol: "▷",
    showHalfFrame: false,
    showSparseDx: false,
    showKeykode: false,
    fontStyle: "optical-mono",
  },
};

export function getRebateStyle(stockId?: StockId | null): RebateStyle {
  if (!stockId) return REBATE_STYLES.unexposed_black;
  return REBATE_STYLES[stockId] ?? REBATE_STYLES.unexposed_black;
}

export function getFilmBaseColor(meta: StockMeta | null): string {
  if (!meta) return "#161412";
  if (meta.category === "positive") return "#0D0C0B";
  if (meta.isBw) return "#1B1C1E";
  return "#1E150F";
}

/**
 * Parse immutable physical `frame.frame_number` (e.g. "03A", "3", "12") into
 * canonical plain frame label ("03"), half-frame label ("03A"), and full label.
 */
export function parseFrameNumberParts(
  frameNumber: string | null | undefined,
  fallbackIndex: number
): { plain: string; half: string; main: string; numeric: number } {
  const raw = (frameNumber ?? "").trim().toUpperCase();
  const match = raw.match(/^0*(\d+)([A-Z]?)$/);
  if (match) {
    const num = Math.max(0, Number.parseInt(match[1], 10));
    const padded = String(num).padStart(2, "0");
    const suffix = match[2] || "A";
    return {
      plain: padded,
      half: `${padded}${suffix}`,
      main: `${padded}${suffix}`,
      numeric: num,
    };
  }
  const safeNum = Math.max(1, fallbackIndex);
  const padded = String(safeNum).padStart(2, "0");
  return {
    plain: padded,
    half: raw || `${padded}A`,
    main: raw || `${padded}A`,
    numeric: safeNum,
  };
}
