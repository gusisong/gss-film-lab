/**
 * Vogel WASM flat double-slot mapping (`vogel_wasm.cpp` ParamSlot 0..188)
 * with explicit M0.3 negative/unit sentinel defaults so film gate, halation,
 * grain, print finish, and HDR EDR match Path C backend renders.
 */

import {
  DarkroomParams,
  OutputMediumId,
  getOutputMediumMeta,
  getStockMeta,
  normalizeDarkroomParams,
  resolveOutputMediumForStock,
} from "../types/api";

export const VOGEL_SLOT = {
  MEDIUM: 0,
  EXPOSURE_EV: 1,
  PUSH_PULL_STOPS: 2,
  ENABLE_MTF: 3,
  ENABLE_HALATION: 4,
  ENABLE_DIR: 5,
  ENABLE_GRAIN: 6,
  BLEACH_BYPASS: 7,
  FRAME_SEED: 8,
  PRINT_EXPOSURE_EV: 9,
  PRINTER_LIGHTS_R: 10,
  PRINTER_LIGHTS_G: 11,
  PRINTER_LIGHTS_B: 12,
  DIGITAL_PAPER_GRADE: 16,
  AUTO_EXPOSE: 17,
  ENABLE_OUTPUT_GRADE: 18,
  GRADE_CONTRAST: 19,
  GRADE_SATURATION: 20,
  DISPLAY_GAMUT: 21,
  DISPLAY_TRANSFER: 22,
  GATE_WIDTH_MM: 24,
  GATE_HEIGHT_MM: 25,
  WB_R: 26,
  WB_G: 27,
  WB_B: 28,
  GRAIN_SCALE: 29,
  HALATION_SCALE: 30,
  DIR_SCALE: 31,
  DIGITAL_REF_STYLE: 32,
  HDR_HEADROOM: 34,
  HDR_RANGE: 35,
  HDR_ROLLOFF: 36,
  GRAIN_MOTTLE_SHARE: 37,
  GRAIN_MOTTLE_RATIO: 38,
  GRAIN_SIZE_SCALE: 39,
  GRAIN_LUMA_CORR: 40,
  GRAIN_LAYER_R: 41,
  GRAIN_LAYER_G: 42,
  GRAIN_LAYER_B: 43,
  GRAIN_SOFTNESS: 44,
  GRAIN_COLOUR_SCALE: 45,
  HALATION_RETURN_RATIO: 46,
  HALATION_RGB_R: 49,
  HALATION_RGB_G: 50,
  HALATION_RGB_B: 51,
  ANTI_HALATION_SCALE: 52,
  BASE_THICKNESS_SCALE: 53,
  COUPLER_SELF_SCALE: 55,
  COUPLER_REACH_SCALE: 56,
  COUPLER_RG_SCALE: 57,
  COUPLER_GB_SCALE: 58,
  PRINT_CORRECTION: 67,
  GRADE_GAMMA_R: 80,
  GRADE_GAMMA_G: 81,
  GRADE_GAMMA_B: 82,
  GRADE_GAIN_R: 83,
  GRADE_GAIN_G: 84,
  GRADE_GAIN_B: 85,
  GATE_RECT_L: 86,
  GATE_RECT_T: 87,
  GATE_RECT_R: 88,
  GATE_RECT_B: 89,
  GATE_RADIUS_PX: 90,
  CARRIER_SHADOW_PX: 97,
  CARRIER_CELL_PX: 99,
  VC_MAGENTA: 104,
  VC_YELLOW: 105,
  LAB_SCAN_LOOK: 110,
  LAB_SCAN_SCALE_R: 111,
  LAB_SCAN_SCALE_G: 112,
  LAB_SCAN_SCALE_B: 113,
  DISPLAY_SHOULDER_KNEE: 120,
  PRINT_TONE_MODE: 158,
  PRINT_TONE_SHOULDER_PROTECT: 160,
  PRINT_TONE_SHADOW_OPEN: 161,
  PRINT_TONE_BPC_MODE: 162,
  DELIVERY_INTENT: 168,
  DELIVERY_FLAGS: 170,
  DELIVERY_CODE_LO: 171,
  DELIVERY_CODE_HI: 172,
  PRINT_FINISH_GAIN_R: 174,
  PRINT_FINISH_GAIN_G: 175,
  PRINT_FINISH_GAIN_B: 176,
  PRINT_FINISH_SATURATION: 179,
  PRINT_HDR_HEADROOM_STOPS: 182,
  PRINT_HDR_SHOULDER: 183,
  PRINT_HDR_SPECULAR_EXPAND: 184,
  PRINT_HDR_HIGHLIGHT_CHROMA: 185,
  EMULSION_GLOW_SCALE: 186,
  OUTPUT_SOFTNESS_SCALE: 187,
  LENS_OPTICS_PRESET: 188,
  COUNT: 189,
} as const;

export const VOGEL_MEDIUM_ENUM: Record<string, number> = {
  direct: 0,
  digital: 1,
  print: 2,
  ra4: 3,
  paper: 3,
  vc: 4,
  "lab-scan": 5,
  lab_scan: 5,
};

export interface VogelDefaultsConfig {
  film_format_mm?: number;
  direct_view_exposure_ev: number;
  sdr_shoulder_knee: number;
  hdr_headroom_stops: number;
  hdr_shoulder: number;
  hdr_specular_expand: number;
  hdr_highlight_chroma?: number;
  vc_default_grade_magenta: number;
  vc_default_grade_yellow: number;
  exposure_rating_ev?: Record<string, number>;
  push_pull_stops?: Record<string, number>;
}

export const DEFAULT_VOGEL_CONFIG: VogelDefaultsConfig = {
  film_format_mm: 36.0,
  direct_view_exposure_ev: 0.2,
  sdr_shoulder_knee: 0.85,
  hdr_headroom_stops: 1.75,
  hdr_shoulder: 0.5,
  hdr_specular_expand: 0.8,
  hdr_highlight_chroma: 0.5,
  vc_default_grade_magenta: 0.25,
  vc_default_grade_yellow: 0.25,
  exposure_rating_ev: { box: 0.0, over_2_3: 0.67, over_1: 1.0 },
  push_pull_stops: { normal: 0.0, push_1: 1.0, push_2: 2.0 },
};

const COLOR_TEMP_REC2020_WB: Record<string, [number, number, number]> = {
  none: [1.0, 1.0, 1.0],
  "80a": [0.68, 0.96, 1.48],
  "80b": [0.76, 0.98, 1.32],
  "85": [1.3, 0.98, 0.72],
  "85b": [1.46, 0.96, 0.62],
};

const BW_CONTRAST_REC2020_WB: Record<string, [number, number, number]> = {
  none: [1.0, 1.0, 1.0],
  y8: [1.28, 1.15, 0.2],
  g11: [0.68, 1.52, 0.48],
  o15: [1.65, 0.85, 0.08],
  o21: [1.95, 0.58, 0.04],
  r25: [2.45, 0.22, 0.02],
  r29: [2.85, 0.1, 0.01],
};

export interface BuiltVogelSlots {
  stockId: string;
  printOrPaper: string;
  slots: Float64Array;
  wantsExtended: boolean;
  mediumId: OutputMediumId;
}

export function buildVogelSlots(
  rawParams: DarkroomParams,
  width: number,
  height: number,
  options: {
    defaults?: VogelDefaultsConfig;
    forPresenter: boolean;
    enableHdr: boolean;
    slotCount?: number;
  }
): BuiltVogelSlots {
  const defaults = options.defaults ?? DEFAULT_VOGEL_CONFIG;
  const params = normalizeDarkroomParams(rawParams);
  const stockMeta = getStockMeta(params.stock);
  const mediumId = resolveOutputMediumForStock(params.stock, params.output_medium);
  const mediumMeta = getOutputMediumMeta(mediumId);
  const mediumEnum = VOGEL_MEDIUM_ENUM[mediumMeta.vogelMedium] ?? VOGEL_MEDIUM_ENUM["lab-scan"];
  const isDirect = mediumEnum === VOGEL_MEDIUM_ENUM.direct;
  const isLabScan = mediumEnum === VOGEL_MEDIUM_ENUM.lab_scan;
  const isPrintOrPaper =
    mediumEnum === VOGEL_MEDIUM_ENUM.print || mediumEnum === VOGEL_MEDIUM_ENUM.paper;
  const isVc = mediumEnum === VOGEL_MEDIUM_ENUM.vc;
  const isDigital = mediumEnum === VOGEL_MEDIUM_ENUM.digital;

  const slotLen = Math.max(VOGEL_SLOT.COUNT, options.slotCount ?? VOGEL_SLOT.COUNT);
  const s = new Float64Array(slotLen);
  s.fill(0);

  // Exposure & Push/Pull
  const ratingEv = defaults.exposure_rating_ev?.[params.exposure_rating] ?? 0.0;
  const pushStops = defaults.push_pull_stops?.[params.process_mode] ?? 0.0;
  const baseEv = isDirect ? defaults.direct_view_exposure_ev : 0.0;
  const totalEv = baseEv + ratingEv + params.exposure_ev;

  s[VOGEL_SLOT.MEDIUM] = mediumEnum;
  s[VOGEL_SLOT.EXPOSURE_EV] = totalEv;
  s[VOGEL_SLOT.PUSH_PULL_STOPS] = pushStops;
  s[VOGEL_SLOT.ENABLE_MTF] = 1;
  s[VOGEL_SLOT.ENABLE_HALATION] = 1;
  s[VOGEL_SLOT.ENABLE_DIR] = 1;
  s[VOGEL_SLOT.ENABLE_GRAIN] = 1;
  s[VOGEL_SLOT.FRAME_SEED] = 42;
  s[VOGEL_SLOT.PRINTER_LIGHTS_R] = 25;
  s[VOGEL_SLOT.PRINTER_LIGHTS_G] = 25;
  s[VOGEL_SLOT.PRINTER_LIGHTS_B] = 25;
  s[VOGEL_SLOT.DIGITAL_PAPER_GRADE] = 1;
  s[VOGEL_SLOT.AUTO_EXPOSE] = params.auto_exposure && !isDirect ? 1 : 0;

  // Display space: linear P3 for HDR WebGPU presenter, sRGB for JPEG readback
  s[VOGEL_SLOT.DISPLAY_GAMUT] = options.forPresenter ? 1 : 0;
  s[VOGEL_SLOT.DISPLAY_TRANSFER] = options.forPresenter ? 1 : 0;

  // Physical 35mm gate geometry (36x24mm)
  s[VOGEL_SLOT.GATE_WIDTH_MM] = 36.0;
  s[VOGEL_SLOT.GATE_HEIGHT_MM] = 24.0;

  // Optical lens filters (color temp / B&W contrast / diffusion)
  let wb: [number, number, number] = [1.0, 1.0, 1.0];
  if (stockMeta.isBw) {
    wb = BW_CONTRAST_REC2020_WB[params.lens_filter.bw_contrast ?? "none"] ?? wb;
  } else if (stockMeta.supportsColorTempFilter) {
    wb = COLOR_TEMP_REC2020_WB[params.lens_filter.color_temp] ?? wb;
  }
  s[VOGEL_SLOT.WB_R] = wb[0];
  s[VOGEL_SLOT.WB_G] = wb[1];
  s[VOGEL_SLOT.WB_B] = wb[2];

  // Critical M0.3 negative/unit sentinels (zero-fill breaks film gate & emulsion math)
  s[VOGEL_SLOT.GRAIN_SCALE] = 1;
  s[VOGEL_SLOT.HALATION_SCALE] = 1;
  s[VOGEL_SLOT.DIR_SCALE] = 1;
  s[VOGEL_SLOT.HDR_HEADROOM] = 1;
  s[VOGEL_SLOT.HDR_RANGE] = 1;
  s[VOGEL_SLOT.HDR_ROLLOFF] = 1;
  s[VOGEL_SLOT.GRAIN_MOTTLE_SHARE] = -1;
  s[VOGEL_SLOT.GRAIN_MOTTLE_RATIO] = -1;
  s[VOGEL_SLOT.GRAIN_SIZE_SCALE] = 1;
  s[VOGEL_SLOT.GRAIN_LUMA_CORR] = -1;
  s[VOGEL_SLOT.GRAIN_LAYER_R] = 1;
  s[VOGEL_SLOT.GRAIN_LAYER_G] = 1;
  s[VOGEL_SLOT.GRAIN_LAYER_B] = 1;
  s[VOGEL_SLOT.GRAIN_SOFTNESS] = 1;
  s[VOGEL_SLOT.GRAIN_COLOUR_SCALE] = 1;
  s[VOGEL_SLOT.HALATION_RETURN_RATIO] = -1.0;
  s[VOGEL_SLOT.HALATION_RGB_R] = 1;
  s[VOGEL_SLOT.HALATION_RGB_G] = 1;
  s[VOGEL_SLOT.HALATION_RGB_B] = 1;
  s[VOGEL_SLOT.ANTI_HALATION_SCALE] = 1;
  s[VOGEL_SLOT.BASE_THICKNESS_SCALE] = 1;
  s[VOGEL_SLOT.COUPLER_SELF_SCALE] = 1;
  s[VOGEL_SLOT.COUPLER_REACH_SCALE] = 1;
  s[VOGEL_SLOT.COUPLER_RG_SCALE] = 1;
  s[VOGEL_SLOT.COUPLER_GB_SCALE] = 1;
  s[VOGEL_SLOT.PRINT_CORRECTION] = 0;
  s[VOGEL_SLOT.GRADE_GAMMA_R] = 1;
  s[VOGEL_SLOT.GRADE_GAMMA_G] = 1;
  s[VOGEL_SLOT.GRADE_GAMMA_B] = 1;
  s[VOGEL_SLOT.GRADE_GAIN_R] = 1;
  s[VOGEL_SLOT.GRADE_GAIN_G] = 1;
  s[VOGEL_SLOT.GRADE_GAIN_B] = 1;
  s[VOGEL_SLOT.GATE_RECT_L] = 0;
  s[VOGEL_SLOT.GATE_RECT_T] = 0;
  s[VOGEL_SLOT.GATE_RECT_R] = width;
  s[VOGEL_SLOT.GATE_RECT_B] = height;
  s[VOGEL_SLOT.GATE_RADIUS_PX] = -1.0;
  s[VOGEL_SLOT.CARRIER_SHADOW_PX] = -1.0;
  s[VOGEL_SLOT.CARRIER_CELL_PX] = 1.0;
  s[VOGEL_SLOT.PRINT_TONE_SHOULDER_PROTECT] = 1.0;
  s[VOGEL_SLOT.PRINT_TONE_SHADOW_OPEN] = 1.0;
  s[VOGEL_SLOT.PRINT_TONE_BPC_MODE] = -1;
  s[VOGEL_SLOT.DELIVERY_FLAGS] = 7;
  s[VOGEL_SLOT.DELIVERY_CODE_LO] = -1;
  s[VOGEL_SLOT.DELIVERY_CODE_HI] = -1;
  s[VOGEL_SLOT.PRINT_FINISH_GAIN_R] = 1;
  s[VOGEL_SLOT.PRINT_FINISH_GAIN_G] = 1;
  s[VOGEL_SLOT.PRINT_FINISH_GAIN_B] = 1;
  s[VOGEL_SLOT.PRINT_FINISH_SATURATION] = 1;
  s[VOGEL_SLOT.EMULSION_GLOW_SCALE] = 1;
  s[VOGEL_SLOT.OUTPUT_SOFTNESS_SCALE] = 1;
  s[VOGEL_SLOT.LENS_OPTICS_PRESET] = 0;

  if (params.lens_filter.diffusion === "bpm_1_8") {
    s[VOGEL_SLOT.EMULSION_GLOW_SCALE] = 1.6;
    s[VOGEL_SLOT.LENS_OPTICS_PRESET] = 2;
  } else if (params.lens_filter.diffusion === "bpm_1_4") {
    s[VOGEL_SLOT.EMULSION_GLOW_SCALE] = 2.4;
    s[VOGEL_SLOT.LENS_OPTICS_PRESET] = 3;
  }

  let wantsExtended = false;
  const knee = defaults.sdr_shoulder_knee;
  s[VOGEL_SLOT.DISPLAY_SHOULDER_KNEE] = knee;

  if (isDirect) {
    s[VOGEL_SLOT.DIGITAL_REF_STYLE] = 1; // ReferenceExposure => adapt_to_midgrey=true, normalize_to_clear_base=false
    if (options.forPresenter && options.enableHdr && mediumMeta.supportsHdr) {
      wantsExtended = true;
      s[VOGEL_SLOT.DELIVERY_INTENT] = 2; // FF_DELIVERY_HDR
      s[VOGEL_SLOT.PRINT_HDR_HEADROOM_STOPS] = defaults.hdr_headroom_stops;
      s[VOGEL_SLOT.PRINT_HDR_SHOULDER] = defaults.hdr_shoulder;
      s[VOGEL_SLOT.PRINT_HDR_SPECULAR_EXPAND] = defaults.hdr_specular_expand;
      s[VOGEL_SLOT.PRINT_HDR_HIGHLIGHT_CHROMA] = defaults.hdr_highlight_chroma ?? 0.5;
    } else {
      s[VOGEL_SLOT.DELIVERY_INTENT] = 0;
    }
  } else if (isLabScan) {
    s[VOGEL_SLOT.LAB_SCAN_LOOK] = 1.0;
    s[VOGEL_SLOT.LAB_SCAN_SCALE_R] = 1;
    s[VOGEL_SLOT.LAB_SCAN_SCALE_G] = 1;
    s[VOGEL_SLOT.LAB_SCAN_SCALE_B] = 1;
    s[VOGEL_SLOT.DELIVERY_INTENT] = options.forPresenter ? 1 : 0;
  } else if (isPrintOrPaper) {
    s[VOGEL_SLOT.PRINT_TONE_MODE] = 3;
    s[VOGEL_SLOT.DELIVERY_INTENT] = options.forPresenter ? 1 : 0;
  } else if (isVc) {
    s[VOGEL_SLOT.VC_MAGENTA] = defaults.vc_default_grade_magenta;
    s[VOGEL_SLOT.VC_YELLOW] = defaults.vc_default_grade_yellow;
    s[VOGEL_SLOT.DELIVERY_INTENT] = options.forPresenter ? 1 : 0;
  } else if (isDigital) {
    s[VOGEL_SLOT.DIGITAL_REF_STYLE] = 1;
    s[VOGEL_SLOT.DELIVERY_INTENT] = options.forPresenter ? 1 : 0;
  }

  return {
    stockId: stockMeta.upstreamName,
    printOrPaper: mediumMeta.printOrPaperId,
    slots: s,
    wantsExtended,
    mediumId,
  };
}
