/**
 * Strictly locked domain types & RESTful API v1 contract (docs/PRD.md §2, §6 & Stage 1/2 baseline).
 */

export type StockId =
  | "fuji_provia_100f"
  | "kodak_ektachrome_e100"
  | "fuji_velvia_50"
  | "fuji_velvia_100"
  | "kodak_portra_160"
  | "kodak_portra_400"
  | "kodak_portra_800"
  | "kodak_ektar_100"
  | "kodak_gold_200"
  | "kodak_ultramax_400"
  | "kodak_aerocolor_iv_2460"
  | "fuji_pro_400h"
  | "fuji_superia_xtra_400"
  | "fuji_c200"
  | "harman_phoenix_200"
  | "cinestill_50d"
  | "cinestill_400d"
  | "cinestill_800t"
  | "kodak_vision3_50d"
  | "kodak_vision3_250d"
  | "kodak_vision3_200t"
  | "kodak_vision3_500t"
  | "ilford_fp4_plus"
  | "ilford_hp5_plus"
  | "ilford_delta_3200"
  | "kodak_tmax_100"
  | "kodak_trix_400"
  | "kodak_double_x_5222"
  | "fuji_acros_100_ii";

export type ExposureRating = "box" | "over_2_3" | "over_1";
export type ProcessMode = "normal" | "push_1" | "push_2";
export type DiffusionFilterId = "none" | "bpm_1_8" | "bpm_1_4";
export type ColorTempFilterId = "none" | "80a" | "80b" | "85" | "85b";
export type BorderMode = "35mm" | "paper" | "none";

export type FrameStatus =
  | "uploading"
  | "latent_ready"
  | "contact_queued"
  | "contact_ready"
  | "print_queued"
  | "print_ready"
  | "print_dirty"
  | "failed"
  | "halted";

export type ModalHealthState = "ready" | "active" | "degraded" | "halted";

export interface StockMeta {
  id: StockId;
  displayName: string;
  shortName: string;
  category: "positive" | "negative";
  brand: "fuji" | "kodak" | "cinestill" | "ilford" | "harman";
  isBw: boolean;
  isCinema: boolean;
  emulsionCode?: string;
  processLabel: "E-6" | "C-41" | "ECN-2" | "B&W";
  edgeMark: string;
  badgeVar: string;
  canisterImage: string;
  canisterThumbImage: string;
  shortNote: string;
  supportsOverexposureRating: boolean;
  supportsPushProcess: boolean;
  supportsColorTempFilter: boolean;
}

export const CANISTER_ASSET_VERSION = "2";
export const UNEXPOSED_CANISTER_IMAGE = `/canisters/unexposed_black.png?v=${CANISTER_ASSET_VERSION}`;
export const UNEXPOSED_CANISTER_THUMB = `/canisters/thumbs/unexposed_black.webp?v=${CANISTER_ASSET_VERSION}`;

export const STOCK_CATALOG: readonly StockMeta[] = [
  // E-6 · SLIDE (4)
  {
    id: "fuji_provia_100f",
    displayName: "Fujifilm Provia 100F",
    shortName: "Provia 100F",
    category: "positive",
    brand: "fuji",
    isBw: false,
    isCinema: false,
    processLabel: "E-6",
    edgeMark: "FUJICHROME RDP III 100F",
    badgeVar: "var(--stock-provia)",
    canisterImage: "/canisters/fuji_provia_100f.png?v=2",
    canisterThumbImage: "/canisters/thumbs/fuji_provia_100f.webp?v=2",
    shortNote: "E-6 · D50",
    supportsOverexposureRating: false,
    supportsPushProcess: false,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_ektachrome_e100",
    displayName: "Kodak E100",
    shortName: "E100",
    category: "positive",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "E-6",
    edgeMark: "KODAK EKTACHROME E100",
    badgeVar: "var(--stock-e100)",
    canisterImage: "/canisters/kodak_ektachrome_e100.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_ektachrome_e100.webp?v=2",
    shortNote: "E-6 · D50",
    supportsOverexposureRating: false,
    supportsPushProcess: false,
    supportsColorTempFilter: true,
  },
  {
    id: "fuji_velvia_50",
    displayName: "Fujifilm Velvia 50",
    shortName: "Velvia 50",
    category: "positive",
    brand: "fuji",
    isBw: false,
    isCinema: false,
    processLabel: "E-6",
    edgeMark: "FUJICHROME RVP 50",
    badgeVar: "var(--stock-velvia50)",
    canisterImage: "/canisters/fuji_velvia_50.png?v=2",
    canisterThumbImage: "/canisters/thumbs/fuji_velvia_50.webp?v=2",
    shortNote: "E-6 · RVP 50",
    supportsOverexposureRating: false,
    supportsPushProcess: false,
    supportsColorTempFilter: true,
  },
  {
    id: "fuji_velvia_100",
    displayName: "Fujifilm Velvia 100",
    shortName: "Velvia 100",
    category: "positive",
    brand: "fuji",
    isBw: false,
    isCinema: false,
    processLabel: "E-6",
    edgeMark: "FUJICHROME RVP 100",
    badgeVar: "var(--stock-velvia100)",
    canisterImage: "/canisters/fuji_velvia_100.png?v=2",
    canisterThumbImage: "/canisters/thumbs/fuji_velvia_100.webp?v=2",
    shortNote: "E-6 · RVP 100",
    supportsOverexposureRating: false,
    supportsPushProcess: false,
    supportsColorTempFilter: true,
  },
  // C-41 · NEG (11)
  {
    id: "kodak_portra_160",
    displayName: "Kodak Portra 160",
    shortName: "Portra 160",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "KODAK PORTRA 160",
    badgeVar: "var(--stock-portra160)",
    canisterImage: "/canisters/kodak_portra_160.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_portra_160.webp?v=2",
    shortNote: "C-41 · NEG",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_portra_400",
    displayName: "Kodak Portra 400",
    shortName: "Portra 400",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "KODAK PORTRA 400",
    badgeVar: "var(--stock-portra400)",
    canisterImage: "/canisters/kodak_portra_400.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_portra_400.webp?v=2",
    shortNote: "C-41 · NEG",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_portra_800",
    displayName: "Kodak Portra 800",
    shortName: "Portra 800",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "KODAK PORTRA 800",
    badgeVar: "var(--stock-portra800)",
    canisterImage: "/canisters/kodak_portra_800.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_portra_800.webp?v=2",
    shortNote: "C-41 · ISO 800",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_ektar_100",
    displayName: "Kodak Ektar 100",
    shortName: "Ektar 100",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "KODAK EKTAR 100",
    badgeVar: "var(--stock-ektar100)",
    canisterImage: "/canisters/kodak_ektar_100.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_ektar_100.webp?v=2",
    shortNote: "C-41 · NEG",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_gold_200",
    displayName: "Kodak Gold 200",
    shortName: "Gold 200",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "KODAK GOLD 200",
    badgeVar: "var(--stock-gold200)",
    canisterImage: "/canisters/kodak_gold_200.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_gold_200.webp?v=2",
    shortNote: "C-41 · ISO 200",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_ultramax_400",
    displayName: "Kodak Ultramax 400",
    shortName: "Ultramax 400",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "KODAK ULTRAMAX 400",
    badgeVar: "var(--stock-ultramax400)",
    canisterImage: "/canisters/kodak_ultramax_400.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_ultramax_400.webp?v=2",
    shortNote: "C-41 · ISO 400",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_aerocolor_iv_2460",
    displayName: "Kodak Aerocolor 100",
    shortName: "Aerocolor 100",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    emulsionCode: "2460",
    processLabel: "C-41",
    edgeMark: "KODAK AEROCOLOR 2460",
    badgeVar: "var(--stock-aerocolor100)",
    canisterImage: "/canisters/kodak_aerocolor_iv_2460.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_aerocolor_iv_2460.webp?v=2",
    shortNote: "C-41 · 2460",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "fuji_pro_400h",
    displayName: "Fujifilm Pro 400H",
    shortName: "Pro 400H",
    category: "negative",
    brand: "fuji",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "FUJI PRO 400H",
    badgeVar: "var(--stock-pro400h)",
    canisterImage: "/canisters/fuji_pro_400h.png?v=2",
    canisterThumbImage: "/canisters/thumbs/fuji_pro_400h.webp?v=2",
    shortNote: "C-41 · ISO 400",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "fuji_superia_xtra_400",
    displayName: "Fujifilm Superia 400",
    shortName: "Superia 400",
    category: "negative",
    brand: "fuji",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "FUJI SUPERIA X-TRA 400",
    badgeVar: "var(--stock-superia400)",
    canisterImage: "/canisters/fuji_superia_xtra_400.png?v=2",
    canisterThumbImage: "/canisters/thumbs/fuji_superia_xtra_400.webp?v=2",
    shortNote: "C-41 · ISO 400",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "fuji_c200",
    displayName: "Fujifilm C200",
    shortName: "Fuji C200",
    category: "negative",
    brand: "fuji",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "FUJICOLOR C200",
    badgeVar: "var(--stock-c200)",
    canisterImage: "/canisters/fuji_c200.png?v=2",
    canisterThumbImage: "/canisters/thumbs/fuji_c200.webp?v=2",
    shortNote: "C-41 · ISO 200",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "harman_phoenix_200",
    displayName: "Harman Phoenix 200",
    shortName: "Phoenix 200",
    category: "negative",
    brand: "harman",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "HARMAN PHOENIX 200",
    badgeVar: "var(--stock-phoenix200)",
    canisterImage: "/canisters/harman_phoenix_200.png?v=2",
    canisterThumbImage: "/canisters/thumbs/harman_phoenix_200.webp?v=2",
    shortNote: "C-41 · ISO 200",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  // CINE · MOTION (7)
  {
    id: "cinestill_50d",
    displayName: "CineStill 50D",
    shortName: "CineStill 50D",
    category: "negative",
    brand: "cinestill",
    isBw: false,
    isCinema: true,
    processLabel: "C-41",
    edgeMark: "CINESTILL 50D",
    badgeVar: "var(--stock-cinestill50d)",
    canisterImage: "/canisters/cinestill_50d.png?v=2",
    canisterThumbImage: "/canisters/thumbs/cinestill_50d.webp?v=2",
    shortNote: "C-41 · 5500K",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "cinestill_400d",
    displayName: "CineStill 400D",
    shortName: "CineStill 400D",
    category: "negative",
    brand: "cinestill",
    isBw: false,
    isCinema: true,
    processLabel: "C-41",
    edgeMark: "CINESTILL 400D",
    badgeVar: "var(--stock-cinestill400d)",
    canisterImage: "/canisters/cinestill_400d.png?v=2",
    canisterThumbImage: "/canisters/thumbs/cinestill_400d.webp?v=2",
    shortNote: "C-41 · 5500K",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "cinestill_800t",
    displayName: "CineStill 800T",
    shortName: "CineStill 800T",
    category: "negative",
    brand: "cinestill",
    isBw: false,
    isCinema: true,
    processLabel: "C-41",
    edgeMark: "CINESTILL 800T",
    badgeVar: "var(--stock-cinestill800t)",
    canisterImage: "/canisters/cinestill_800t.png?v=2",
    canisterThumbImage: "/canisters/thumbs/cinestill_800t.webp?v=2",
    shortNote: "C-41 · 3200K",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_vision3_50d",
    displayName: "Kodak Vision3 50D",
    shortName: "Vision3 50D",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: true,
    emulsionCode: "5203",
    processLabel: "ECN-2",
    edgeMark: "KODAK 5203 50D",
    badgeVar: "var(--stock-vision50d)",
    canisterImage: "/canisters/kodak_vision3_50d.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_vision3_50d.webp?v=2",
    shortNote: "ECN-2 · 5203",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_vision3_250d",
    displayName: "Kodak Vision3 250D",
    shortName: "Vision3 250D",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: true,
    emulsionCode: "5207",
    processLabel: "ECN-2",
    edgeMark: "KODAK 5207 250D",
    badgeVar: "var(--stock-vision250d)",
    canisterImage: "/canisters/kodak_vision3_250d.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_vision3_250d.webp?v=2",
    shortNote: "ECN-2 · 5207",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_vision3_200t",
    displayName: "Kodak Vision3 200T",
    shortName: "Vision3 200T",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: true,
    emulsionCode: "5213",
    processLabel: "ECN-2",
    edgeMark: "KODAK 5213 200T",
    badgeVar: "var(--stock-vision200t)",
    canisterImage: "/canisters/kodak_vision3_200t.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_vision3_200t.webp?v=2",
    shortNote: "ECN-2 · 5213",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_vision3_500t",
    displayName: "Kodak Vision3 500T",
    shortName: "Vision3 500T",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: true,
    emulsionCode: "5219",
    processLabel: "ECN-2",
    edgeMark: "KODAK 5219 500T",
    badgeVar: "var(--stock-vision500t)",
    canisterImage: "/canisters/kodak_vision3_500t.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_vision3_500t.webp?v=2",
    shortNote: "ECN-2 · 5219",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  // B&W · SILVER (7)
  {
    id: "ilford_fp4_plus",
    displayName: "Ilford FP4 Plus",
    shortName: "FP4 Plus",
    category: "negative",
    brand: "ilford",
    isBw: true,
    isCinema: false,
    processLabel: "B&W",
    edgeMark: "ILFORD FP4 PLUS 125",
    badgeVar: "var(--stock-fp4)",
    canisterImage: "/canisters/ilford_fp4_plus.png?v=2",
    canisterThumbImage: "/canisters/thumbs/ilford_fp4_plus.webp?v=2",
    shortNote: "B&W · ISO 125",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: false,
  },
  {
    id: "ilford_hp5_plus",
    displayName: "Ilford HP5 Plus",
    shortName: "HP5 Plus",
    category: "negative",
    brand: "ilford",
    isBw: true,
    isCinema: false,
    processLabel: "B&W",
    edgeMark: "ILFORD HP5 PLUS 400",
    badgeVar: "var(--stock-hp5)",
    canisterImage: "/canisters/ilford_hp5_plus.png?v=2",
    canisterThumbImage: "/canisters/thumbs/ilford_hp5_plus.webp?v=2",
    shortNote: "B&W · ISO 400",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: false,
  },
  {
    id: "ilford_delta_3200",
    displayName: "Ilford Delta 3200",
    shortName: "Delta 3200",
    category: "negative",
    brand: "ilford",
    isBw: true,
    isCinema: false,
    processLabel: "B&W",
    edgeMark: "ILFORD DELTA 3200",
    badgeVar: "var(--stock-delta3200)",
    canisterImage: "/canisters/ilford_delta_3200.png?v=2",
    canisterThumbImage: "/canisters/thumbs/ilford_delta_3200.webp?v=2",
    shortNote: "B&W · ISO 3200",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: false,
  },
  {
    id: "kodak_tmax_100",
    displayName: "Kodak T-MAX 100",
    shortName: "T-MAX 100",
    category: "negative",
    brand: "kodak",
    isBw: true,
    isCinema: false,
    emulsionCode: "100TMX",
    processLabel: "B&W",
    edgeMark: "KODAK 100TMX",
    badgeVar: "var(--stock-tmax100)",
    canisterImage: "/canisters/kodak_tmax_100.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_tmax_100.webp?v=2",
    shortNote: "B&W · 100TMX",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: false,
  },
  {
    id: "kodak_trix_400",
    displayName: "Kodak Tri-X 400",
    shortName: "Tri-X 400",
    category: "negative",
    brand: "kodak",
    isBw: true,
    isCinema: false,
    emulsionCode: "400TX",
    processLabel: "B&W",
    edgeMark: "KODAK 400TX",
    badgeVar: "var(--stock-trix400)",
    canisterImage: "/canisters/kodak_trix_400.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_trix_400.webp?v=2",
    shortNote: "B&W · 400TX",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: false,
  },
  {
    id: "kodak_double_x_5222",
    displayName: "Kodak Double-X 5222",
    shortName: "Double-X 5222",
    category: "negative",
    brand: "kodak",
    isBw: true,
    isCinema: true,
    emulsionCode: "5222",
    processLabel: "B&W",
    edgeMark: "KODAK 5222 DOUBLE-X",
    badgeVar: "var(--stock-doublex5222)",
    canisterImage: "/canisters/kodak_double_x_5222.png?v=2",
    canisterThumbImage: "/canisters/thumbs/kodak_double_x_5222.webp?v=2",
    shortNote: "B&W · 5222",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: false,
  },
  {
    id: "fuji_acros_100_ii",
    displayName: "Fujifilm Acros 100 II",
    shortName: "Acros 100 II",
    category: "negative",
    brand: "fuji",
    isBw: true,
    isCinema: false,
    processLabel: "B&W",
    edgeMark: "FUJI NEOPAN 100 ACROS II",
    badgeVar: "var(--stock-acros100ii)",
    canisterImage: "/canisters/fuji_acros_100_ii.png?v=2",
    canisterThumbImage: "/canisters/thumbs/fuji_acros_100_ii.webp?v=2",
    shortNote: "B&W · ISO 100",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: false,
  },
] as const;

export function getStockMeta(stock: StockId): StockMeta {
  return STOCK_CATALOG.find((s) => s.id === stock) ?? STOCK_CATALOG[3];
}

export function normalizeDarkroomParams(params: DarkroomParams): DarkroomParams {
  const meta = getStockMeta(params.stock);
  return {
    stock: params.stock,
    exposure_rating: meta.supportsOverexposureRating ? params.exposure_rating : "box",
    process_mode: meta.supportsPushProcess ? params.process_mode : "normal",
    lens_filter: {
      diffusion: params.lens_filter.diffusion,
      color_temp: meta.supportsColorTempFilter ? params.lens_filter.color_temp : "none",
    },
    exposure_ev: Math.round(params.exposure_ev * 100) / 100,
    ...(typeof params.auto_exposure === "boolean"
      ? { auto_exposure: params.auto_exposure }
      : {}),
  };
}

export const EXPOSURE_RATING_OPTIONS: readonly {
  id: ExposureRating;
  label: string;
  note: string;
}[] = [
  { id: "box", label: "0", note: "EI BOX" },
  { id: "over_2_3", label: "+⅔", note: "EI +2/3" },
  { id: "over_1", label: "+1", note: "EI +1" },
];

export const PROCESS_MODE_OPTIONS: readonly {
  id: ProcessMode;
  label: string;
  note: string;
}[] = [
  { id: "normal", label: "N", note: "STD" },
  { id: "push_1", label: "+1", note: "PUSH +1" },
  { id: "push_2", label: "+2", note: "PUSH +2" },
];

export const DIFFUSION_FILTER_OPTIONS: readonly {
  id: DiffusionFilterId;
  label: string;
  note: string;
}[] = [
  { id: "none", label: "OFF", note: "BPM OFF" },
  { id: "bpm_1_8", label: "1/8", note: "BPM 1/8" },
  { id: "bpm_1_4", label: "1/4", note: "BPM 1/4" },
];

export const COLOR_TEMP_FILTER_OPTIONS: readonly {
  id: ColorTempFilterId;
  label: string;
  note: string;
}[] = [
  { id: "none", label: "AS", note: "AS-SHOT" },
  { id: "80a", label: "80A", note: "80A" },
  { id: "80b", label: "80B", note: "80B" },
  { id: "85", label: "85", note: "85" },
  { id: "85b", label: "85B", note: "85B" },
];

export interface LensFilterParams {
  diffusion: DiffusionFilterId;
  color_temp: ColorTempFilterId;
}

export interface DarkroomParams {
  stock: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  lens_filter: LensFilterParams;
  exposure_ev: number;
  auto_exposure?: boolean;
}

export interface FrameRecord {
  id: string;
  roll_id: string;
  frame_index: number;
  frame_number: string;
  original_filename: string;
  camera_model: string;
  lens_model: string;
  lens_code_6bit: string;
  shutter_speed: string;
  aperture: string;
  iso: number;
  captured_at: string;
  width: number;
  height: number;
  selected_for_print: boolean;
  params: DarkroomParams;
  status: FrameStatus;
  render_generation: number;
  border_35mm_status: string;
  latent_url: string | null;
  latent_thumb_url: string | null;
  contact_url: string | null;
  contact_thumb_url: string | null;
  baseline_contact_url?: string | null;
  is_adjusted?: boolean;
  print_url: string | null;
  print_dirty: boolean;
  immich_paper_enabled?: boolean;
  immich_35mm_enabled?: boolean;
  last_compute_seconds: number | null;
  last_error: string | null;
  developing_message?: string;
}

export const EV_THIRD_STOP_TICKS: readonly number[] = [
  -2.0, -1.7, -1.3, -1.0, -0.7, -0.3, 0.0, 0.3, 0.7, 1.0, 1.3, 1.7, 2.0,
];

export const DEFAULT_EV_BRACKET_STOPS: readonly number[] = [
  -1.0, -0.7, -0.3, 0.3, 0.7, 1.0,
];

export function isFrameParamsAdjusted(params: DarkroomParams): boolean {
  return (
    Math.abs(params.exposure_ev) >= 0.05 ||
    params.lens_filter.diffusion !== "none" ||
    params.lens_filter.color_temp !== "none"
  );
}

export function isFrameAdjusted(frame: FrameRecord): boolean {
  if (typeof frame.is_adjusted === "boolean") {
    return frame.is_adjusted;
  }
  return isFrameParamsAdjusted(frame.params);
}

export interface EvBracketVariantResult {
  exposure_ev: number;
  diffusion: DiffusionFilterId;
  is_baseline: boolean;
  variant_key: string;
  image_url: string;
  cached: boolean;
  compute_seconds: number;
}

export interface EvBracketResponse {
  frame_id: string;
  frame_number: string;
  stock: StockId;
  diffusion: DiffusionFilterId;
  width: number;
  height: number;
  variants: EvBracketVariantResult[];
}

export interface EvBracketApplyInput {
  exposure_ev: number;
  diffusion: DiffusionFilterId;
  variant_key?: string;
}

export interface RollSummary {
  id: string;
  slug: string;
  title: string;
  default_stock: StockId;
  stock_locked: boolean;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  auto_exposure?: boolean;
  auto_created: boolean;
  raw_purged: boolean;
  created_at: string;
  captured_at: string | null;
  sort_timestamp: string;
  year_month: string;
  total_frames: number;
  max_frames: number;
  is_full: boolean;
  selected_count: number;
  latent_count: number;
  developing_count: number;
  contact_ready_count: number;
  printing_count: number;
  print_ready_count: number;
  dirty_print_count?: number;
  preview_urls: string[];
  donor_shell?: RollDonorShellSummary | null;
}

export type ShellTier = "standard" | "uncommon" | "discontinued" | "chrome" | "grail";

export interface RollDonorShellSummary {
  peel_available: boolean;
  peeled: boolean;
  shell_id: string | null;
  dx_mismatch: boolean;
  peeled_at: string | null;
}

export interface DonorShellMeta {
  shell_id: string;
  display_name: string;
  short_name: string;
  brand: string;
  iso_dx: number | null;
  process_label: string;
  tier: ShellTier;
  is_bonus_asset: boolean;
  introduced_year: string;
  discontinued_year: string | null;
  status_badge: string;
  history_zh: string;
  wikipedia_title: string;
  badge_color: string;
  image_url: string | null;
  thumb_url: string | null;
}

export interface RollDonorShellInspectResponse {
  roll_id: string;
  roll_title: string;
  source_stock: StockId;
  peeled: boolean;
  dx_mismatch: boolean;
  peeled_at: string | null;
  shell: DonorShellMeta;
}

export interface PeelDonorShellResponse {
  roll: RollDetail;
  shell: DonorShellMeta;
  dx_mismatch: boolean;
  is_first_discovery: boolean;
  total_collected_count: number;
}

export interface ShellCollectionRollRef {
  roll_id: string | null;
  roll_title: string;
  source_stock: StockId;
  dx_mismatch: boolean;
  peeled_at: string;
}

export interface ShellCollectionEntry {
  shell_id: string;
  unlocked: boolean;
  count: number;
  dx_mismatch_count: number;
  first_peeled_at: string | null;
  latest_peeled_at: string | null;
  shell: DonorShellMeta;
  rolls: ShellCollectionRollRef[];
}

export interface ShellCollectionStatsResponse {
  total_available_shells: number;
  unlocked_shell_count: number;
  total_peeled_count: number;
  non_dx_mix_count: number;
  pending_bonus_shells: number;
  shells: ShellCollectionEntry[];
}

export type AiRecommendationTier = "primary" | "character" | "alternate";

export interface AiStockRecommendationItem {
  tier: AiRecommendationTier;
  stock_id: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  note_en: string;
  note_zh: string;
}

export interface AiFrameAdjustmentNote {
  frame_number: string;
  exposure_ev: number;
  diffusion: DiffusionFilterId;
  color_temp: ColorTempFilterId;
  reason_zh: string;
}

export interface AiMasterJournal {
  itinerary_and_light: string;
  exposure_assessment?: string;
  visual_notes: string;
  selection_logic: string;
  frame_notes?: AiFrameAdjustmentNote[];
}

export interface AiRollRecommendation {
  generated_at: string;
  provider_used: string;
  model_used: string;
  fallback_used: boolean;
  sheet_count: number;
  frame_count: number;
  master_journal?: AiMasterJournal | null;
  recommendations: AiStockRecommendationItem[];
}

export interface RollDetail extends RollSummary {
  frames: FrameRecord[];
  ai_recommendation?: AiRollRecommendation | null;
}

export interface ArchiveStockStat {
  stock_id: StockId;
  display_name: string;
  short_name: string;
  roll_count: number;
  frame_count: number;
  print_count?: number;
  keeper_rate?: number;
}

export interface ArchiveApertureBucket {
  label: string;
  count: number;
}

export interface ArchiveLensTopStock {
  stock_id: StockId;
  short_name: string;
  frame_count: number;
}

export interface ArchiveLensStat {
  lens_key: string;
  lens_label: string;
  lens_code_6bit: string;
  frame_count: number;
  print_count: number;
  keeper_rate: number;
  aperture_histogram: ArchiveApertureBucket[];
  top_stocks: ArchiveLensTopStock[];
}

export interface ArchiveStatsResponse {
  valid_roll_count: number;
  total_frame_count: number;
  total_print_count?: number;
  overall_keeper_rate?: number;
  earliest_captured_at: string | null;
  latest_captured_at: string | null;
  stocks: ArchiveStockStat[];
  lenses?: ArchiveLensStat[];
}

export type ImmichEditionKind = "paper" | "35mm";

export interface ImmichLinkResponse {
  configured: boolean;
  status: "indexed" | "pending" | "unconfigured";
  album_url: string | null;
  asset_url: string | null;
  edition: BorderMode;
}

export interface ModalStatusResponse {
  health_state: ModalHealthState;
  active_containers: number;
  max_containers: number;
  billing_month: string;
  monthly_budget_usd: number;
  estimated_used_usd: number;
  calibrated_used_usd: number;
  remaining_usd: number;
  warn_80_triggered: boolean;
  halted_90_triggered: boolean;
  circuit_breaker_unlocked: boolean;
  queue_halted?: boolean;
  halt_reason?: string | null;
  contact_count_month: number;
  print_count_month: number;
  avg_cost_per_print_usd: number;
  billing_dashboard_url?: string;
  last_probe_at: string | null;
  last_probe_latency_ms: number | null;
  last_telemetry: {
    job_id: string;
    hardware_profile: string;
    compute_seconds: number;
    cold_start_seconds: number;
    output_mode: "contact" | "print";
  } | null;
}

export interface StorageStatusResponse {
  data_root: string;
  total_gb: number;
  free_gb: number;
  min_free_gb: number;
  low_disk_halted: boolean;
}

export interface TestStripItemInput {
  stock: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  tier?: string;
}

export interface TestStripVariantResult {
  tier: string;
  stock: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  variant_key: string;
  image_url: string;
  cached: boolean;
  compute_seconds: number;
}

export interface TestStripResponse {
  frame_id: string;
  frame_number: string;
  width: number;
  height: number;
  variants: TestStripVariantResult[];
}

export function getBorder35mmImage(stockId: StockId | null | undefined): string {
  if (!stockId) return "/borders/35mm/generic.webp";
  return `/borders/35mm/${stockId}.webp`;
}

export interface VaultRootRecord {
  id: string;
  label: string;
  writable: boolean;
  free_gb: number;
  total_gb: number;
}

export interface VaultBreadcrumb {
  label: string;
  relpath: string;
}

export interface VaultDirEntry {
  name: string;
  relpath: string;
  item_count: number;
  is_empty: boolean;
}

export interface VaultFileEntry {
  name: string;
  relpath: string;
  ext: string;
  size_bytes: number;
  mtime_ns: number;
  importable: boolean;
  unsupported_reason: string | null;
  camera_model: string;
  camera_label?: string;
  captured_at: string;
  capture_date?: string;
  sha256?: string | null;
  has_preview: boolean;
  thumb_url: string | null;
  preview_url: string | null;
  imported_in_roll: boolean;
  imported_in_other_roll: boolean;
}

export interface VaultCameraOption {
  id: string;
  label: string;
  count: number;
  importable: boolean;
}

export interface VaultBrowseResponse {
  root_id: string;
  root_label: string;
  writable: boolean;
  current_path: string;
  parent_path: string | null;
  breadcrumbs: VaultBreadcrumb[];
  dirs: VaultDirEntry[];
  files: VaultFileEntry[];
  cameras?: VaultCameraOption[];
  total_importable: number;
  total_unsupported: number;
}

export interface VaultTimelineDayGroup {
  date_key: string;
  files: VaultFileEntry[];
  importable_count: number;
  new_importable_count: number;
}

export interface VaultTimelineResponse {
  root_label: string;
  inbox_pending_count: number;
  archived_on_sync: number;
  duplicates_dropped_on_sync: number;
  total_files: number;
  total_importable: number;
  total_unsupported: number;
  cameras?: VaultCameraOption[];
  days: VaultTimelineDayGroup[];
}

export interface VaultImportItemResult {
  relpath: string;
  name: string;
  status: "imported" | "duplicate" | "rejected";
  frame_id: string | null;
  frame_number: string | null;
  target_roll_id: string | null;
  target_roll_title: string | null;
  hardlinked: boolean;
  reason: string | null;
}

export interface VaultImportResponse {
  imported: number;
  skipped_duplicates: number;
  rejected: number;
  hardlinked_count: number;
  target_roll_ids: string[];
  overflow_created: boolean;
  items: VaultImportItemResult[];
}

export type PushEventKey =
  | "roll_develop"
  | "roll_print"
  | "frame_print"
  | "ai_note"
  | "test_strip"
  | "system_alert";

export interface PushEventPreferences {
  roll_develop: boolean;
  roll_print: boolean;
  frame_print: boolean;
  ai_note: boolean;
  test_strip: boolean;
  system_alert: boolean;
}

export interface PushConfigResponse {
  enabled: boolean;
  vapid_public_key: string;
  subscription_count: number;
  default_preferences: PushEventPreferences;
}

export interface PushSubscriptionStatusResponse {
  subscribed: boolean;
  enabled: boolean;
  device_label: string;
  subscription_count: number;
  preferences: PushEventPreferences;
  last_success_at: string | null;
  last_error: string | null;
}

export interface PushTestResponse {
  attempted: number;
  delivered: number;
  expired_removed: number;
  errors: string[];
}

export type BackgroundJobKind = "ai_recommend" | "test_strip" | "vault_import" | "ev_bracket";
export type BackgroundJobStatus = "queued" | "running" | "succeeded" | "failed";

export interface BackgroundJobRecord<T = Record<string, unknown>> {
  id: string;
  kind: BackgroundJobKind;
  roll_id: string;
  frame_id: string | null;
  status: BackgroundJobStatus;
  progress_done: number;
  progress_total: number;
  result: T | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface ImmichStatusResponse {
  configured: boolean;
  reachable: boolean;
  server_version: string | null;
  library_id: string | null;
  album_configured: boolean;
  sync_ready: boolean;
  granted_permissions: string[];
  missing_permissions: string[];
  error: string | null;
}

export interface ImmichBackfillResponse {
  total_frames: number;
  synced_frames: number;
  stacked_frames: number;
  skipped_unindexed: number;
  errors: number;
}
