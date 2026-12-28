/**
 * Exact TypeScript port of `build_spektrafilm_runtime_params` & `resolve_paper_name`
 * from `modal_worker/pipeline.py` (ADR-049 Milestone 2).
 *
 * CRITICAL M0 DISCOVERY: Never emit `io.photo_long_side_px` for WASM renders —
 * `negs` (`crates/spektrafilm-core/src/pipeline.rs:1413`) silently falls back
 * from WebGPU to CPU when `photo_long_side_px` is set. Control output resolution
 * exclusively via the `maxDim` parameter of `engine.render()`.
 */

import {
  ColorTempFilterId,
  DarkroomParams,
  ExposureRating,
  ProcessMode,
  getStockMeta,
  normalizeDarkroomParams,
} from "../types/api";
import { RawWhiteBalanceSpec, applyMiredShift } from "./whiteBalance";

export const LOCKED_FILM_FORMAT_MM = 36.0;

export const INPUT_COLOUR_LINEAR_SRGB = JSON.stringify({
  source: "raw",
  encoding: "Linear sRGB (scene-referred)",
  summary: "Linear sRGB (1200px proxy)",
  automatic: "Linear sRGB (1200px proxy)",
  warning: null,
  scene_referred: true,
  linear_srgb: true,
});

export interface HouseCalibration {
  version: string;
  film_format_mm: number;
  raw_decode?: {
    wb_mode?: string;
    as_shot_fallback_kelvin?: number;
    wb_kelvin_min?: number;
    wb_kelvin_max?: number;
    lens_correction_enabled?: boolean;
    color_temp_filter_mired_shifts?: Record<string, number>;
    color_temp_filter_wb?: Record<string, { mode: string; temperature?: number; tint?: number } | null>;
  };
  stock_raw_wb_overrides?: Record<string, { mode: string; temperature?: number; tint?: number }>;
  default_negative_paper: string;
  stock_default_papers?: Record<string, string>;
  brand_default_papers?: Record<string, string>;
  negative_defaults: Record<string, unknown>;
  positive_defaults: Record<string, unknown>;
  stock_prep_exposure_offsets_ev?: Record<string, number>;
  stock_base_gamma_factors?: Record<string, number>;
  stock_rms_granularity?: Record<string, number | number[]>;
  exposure_rating_ev: Record<string, number>;
  exposure_rating_print_lift_ev?: Record<string, number>;
  process_mode_presets: Record<string, { morph_active?: boolean; gamma_factor?: number; rms_scale?: number }>;
  diffusion_filter_presets: Record<string, Record<string, unknown>>;
  stock_exposure_offsets_ev?: Record<string, number>;
  stock_enlarger_overrides?: Record<string, Record<string, unknown>>;
  stock_film_render_overrides?: Record<string, Record<string, unknown>>;
  stock_print_render_overrides?: Record<string, Record<string, unknown>>;
  stock_scanner_overrides?: Record<string, Record<string, unknown>>;
  stock_post_overrides?: Record<string, Record<string, number>>;
}

export interface BuiltWasmRenderSpec {
  filmName: string;
  paperName: string;
  runtimeParams: Record<string, unknown>;
  rawWhiteBalance: RawWhiteBalanceSpec;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function deepMerge(
  base: Record<string, unknown>,
  overrides: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base)) {
    merged[k] = isPlainObject(v) ? deepMerge({}, v) : Array.isArray(v) ? [...v] : v;
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (isPlainObject(v) && isPlainObject(merged[k])) {
      merged[k] = deepMerge(merged[k] as Record<string, unknown>, v);
    } else if (isPlainObject(v)) {
      merged[k] = deepMerge({}, v);
    } else if (Array.isArray(v)) {
      merged[k] = [...v];
    } else {
      merged[k] = v;
    }
  }
  return merged;
}

export function resolvePaperName(params: DarkroomParams, calibration: HouseCalibration): string {
  const meta = getStockMeta(params.stock);
  if (meta.category === "positive") return "";
  const stockPapers = calibration.stock_default_papers;
  if (stockPapers && params.stock in stockPapers) {
    return stockPapers[params.stock];
  }
  const brandPapers = calibration.brand_default_papers;
  if (brandPapers && meta.brand in brandPapers) {
    return brandPapers[meta.brand];
  }
  return calibration.default_negative_paper;
}

export function buildWasmRenderSpec(
  rawParams: DarkroomParams,
  calibration: HouseCalibration,
  options?: { asShotKelvin?: number | null; useLuts?: boolean }
): BuiltWasmRenderSpec {
  const params = normalizeDarkroomParams(rawParams);
  const meta = getStockMeta(params.stock);
  const isPositive = meta.category === "positive";

  const configuredFormat = Number(calibration.film_format_mm ?? LOCKED_FILM_FORMAT_MM);
  if (Math.abs(configuredFormat - LOCKED_FILM_FORMAT_MM) > 1e-6) {
    throw new Error(`film_format_mm must be locked to ${LOCKED_FILM_FORMAT_MM}mm`);
  }

  const stockOffset = Number(calibration.stock_exposure_offsets_ev?.[params.stock] ?? 0.0);
  const diffusionPreset =
    calibration.diffusion_filter_presets[params.lens_filter.diffusion] ??
    calibration.diffusion_filter_presets.none ??
    { active: false };
  const diffusionCfg = deepMerge({}, diffusionPreset);

  const rawDecode = calibration.raw_decode ?? {};
  const effColorTemp: ColorTempFilterId = meta.supportsColorTempFilter
    ? params.lens_filter.color_temp
    : "none";
  const miredShifts = rawDecode.color_temp_filter_mired_shifts ?? {};
  const filterWbMap = rawDecode.color_temp_filter_wb ?? {};

  let rawWb: RawWhiteBalanceSpec;
  if (effColorTemp !== "none" && effColorTemp in miredShifts) {
    const baseK =
      options?.asShotKelvin != null && Number.isFinite(options.asShotKelvin)
        ? options.asShotKelvin
        : Number(rawDecode.as_shot_fallback_kelvin ?? 5500.0);
    const shiftedK = applyMiredShift(
      baseK,
      Number(miredShifts[effColorTemp]),
      Number(rawDecode.wb_kelvin_min ?? 1800.0),
      Number(rawDecode.wb_kelvin_max ?? 25000.0)
    );
    rawWb = { mode: "custom", temperature: shiftedK, tint: 1.0 };
  } else if (effColorTemp !== "none" && filterWbMap[effColorTemp]) {
    const entry = filterWbMap[effColorTemp]!;
    rawWb = {
      mode: (entry.mode as RawWhiteBalanceSpec["mode"]) || "custom",
      temperature: Number(entry.temperature ?? 5500.0),
      tint: Number(entry.tint ?? 1.0),
    };
  } else {
    const stockWb = calibration.stock_raw_wb_overrides?.[params.stock];
    if (stockWb?.mode) {
      rawWb = {
        mode: stockWb.mode as RawWhiteBalanceSpec["mode"],
        temperature: Number(stockWb.temperature ?? 5500.0),
        tint: Number(stockWb.tint ?? 1.0),
      };
    } else {
      rawWb = {
        mode: ((rawDecode.wb_mode as RawWhiteBalanceSpec["mode"]) || "as_shot"),
        temperature: 5500.0,
        tint: 1.0,
      };
    }
  }

  let cameraParams: Record<string, unknown>;
  let enlargerParams: Record<string, unknown>;
  let filmRender: Record<string, unknown>;
  let printRender: Record<string, unknown>;
  let scannerParams: Record<string, unknown>;
  let prepEv: number;

  if (!isPositive) {
    const negDefaults = calibration.negative_defaults;
    const effRating: ExposureRating = meta.supportsOverexposureRating
      ? params.exposure_rating
      : "box";
    const effProcess: ProcessMode = meta.supportsPushProcess ? params.process_mode : "normal";
    const ratingEv = Number(calibration.exposure_rating_ev[effRating] ?? 0.0);
    const ratingPrintLift = Number(
      calibration.exposure_rating_print_lift_ev?.[effRating] ?? 0.0
    );
    const effectivePrintEv = Number(params.exposure_ev) + ratingPrintLift;
    const autoExposure = Boolean(params.auto_exposure);
    if (autoExposure) {
      prepEv = Number(
        negDefaults.ae_prep_exposure_ev ?? negDefaults.prep_exposure_ev ?? 0.0
      );
    } else {
      prepEv =
        Number(negDefaults.prep_exposure_ev ?? 0.0) +
        Number(calibration.stock_prep_exposure_offsets_ev?.[params.stock] ?? 0.0);
    }
    const processCfg =
      calibration.process_mode_presets[effProcess] ??
      calibration.process_mode_presets.normal ??
      {};

    cameraParams = {
      exposure_compensation_ev: Number((ratingEv + stockOffset).toFixed(4)),
      auto_exposure: autoExposure,
      auto_exposure_method: String(negDefaults.auto_exposure_method ?? "center_weighted"),
      film_format_mm: LOCKED_FILM_FORMAT_MM,
      diffusion_filter: diffusionCfg,
    };

    enlargerParams = {
      print_exposure: Number((2.0 ** -effectivePrintEv).toFixed(6)),
      print_exposure_compensation: Boolean(negDefaults.print_exposure_compensation ?? true),
      normalize_print_exposure: Boolean(negDefaults.normalize_print_exposure ?? true),
    };
    const enlargerOverrides = calibration.stock_enlarger_overrides?.[params.stock];
    if (enlargerOverrides) {
      enlargerParams = deepMerge(enlargerParams, enlargerOverrides);
    }

    let grainCfg: Record<string, unknown> = { active: true };
    if (isPlainObject(negDefaults.grain)) {
      grainCfg = deepMerge(grainCfg, negDefaults.grain);
    }
    if (negDefaults.grain_blur !== undefined) {
      grainCfg.blur = Number(negDefaults.grain_blur);
    }
    const rawRms = calibration.stock_rms_granularity?.[params.stock];
    const rmsScale = Number(processCfg.rms_scale ?? 1.0);
    if (rawRms !== undefined) {
      const baseRgb =
        Array.isArray(rawRms) && rawRms.length === 3
          ? rawRms.map((v) => Number(v))
          : [Number(rawRms), Number(rawRms), Number(rawRms)];
      grainCfg.rms_granularity = baseRgb.map((v) => Number((v * rmsScale).toFixed(3)));
    } else if (processCfg.morph_active) {
      const val = Number((4.5 * rmsScale).toFixed(3));
      grainCfg.rms_granularity = [val, val, val];
    }

    const baseGamma = Number(calibration.stock_base_gamma_factors?.[params.stock] ?? 1.0);
    const procGamma = Number(processCfg.gamma_factor ?? 1.0);
    const effectiveGamma = Number((baseGamma * procGamma).toFixed(4));
    const morphActive = Boolean(processCfg.morph_active) || Math.abs(baseGamma - 1.0) > 1e-6;
    const morphCfg = morphActive
      ? { active: true, gamma_factor: effectiveGamma }
      : { active: false };

    filmRender = {
      grain: grainCfg,
      density_curves_morph: morphCfg,
      halation: isPlainObject(negDefaults.halation)
        ? deepMerge({}, negDefaults.halation)
        : { active: false },
    };
    printRender = isPlainObject(negDefaults.print_render)
      ? deepMerge({}, negDefaults.print_render)
      : {};
    const printRenderOverrides = calibration.stock_print_render_overrides?.[params.stock];
    if (printRenderOverrides) {
      printRender = deepMerge(printRender, printRenderOverrides);
    }
    scannerParams = isPlainObject(negDefaults.scanner)
      ? deepMerge({}, negDefaults.scanner)
      : {};
  } else {
    const posDefaults = calibration.positive_defaults;
    const autoExposure = Boolean(params.auto_exposure);
    if (autoExposure) {
      prepEv = Number(
        posDefaults.ae_prep_exposure_ev ?? posDefaults.prep_exposure_ev ?? 0.0
      );
    } else {
      prepEv =
        Number(posDefaults.prep_exposure_ev ?? 0.0) +
        Number(calibration.stock_prep_exposure_offsets_ev?.[params.stock] ?? 0.0);
    }

    cameraParams = {
      exposure_compensation_ev: Number((Number(params.exposure_ev) + stockOffset).toFixed(4)),
      auto_exposure: autoExposure,
      auto_exposure_method: String(posDefaults.auto_exposure_method ?? "center_weighted"),
      film_format_mm: LOCKED_FILM_FORMAT_MM,
      diffusion_filter: diffusionCfg,
    };
    enlargerParams = {};

    let posGrainCfg: Record<string, unknown> = { active: true };
    if (isPlainObject(posDefaults.grain)) {
      posGrainCfg = deepMerge(posGrainCfg, posDefaults.grain);
    }
    if (posDefaults.grain_blur !== undefined) {
      posGrainCfg.blur = Number(posDefaults.grain_blur);
    }
    const rawRms = calibration.stock_rms_granularity?.[params.stock];
    if (rawRms !== undefined) {
      const baseRgb =
        Array.isArray(rawRms) && rawRms.length === 3
          ? rawRms.map((v) => Number(v))
          : [Number(rawRms), Number(rawRms), Number(rawRms)];
      posGrainCfg.rms_granularity = baseRgb.map((v) => Number(v.toFixed(3)));
    }
    filmRender = {
      grain: posGrainCfg,
      density_curves_morph: { active: false },
      halation: isPlainObject(posDefaults.halation)
        ? deepMerge({}, posDefaults.halation)
        : { active: false },
      glare: isPlainObject(posDefaults.glare)
        ? deepMerge({}, posDefaults.glare)
        : { active: false },
    };
    printRender = {};
    scannerParams = isPlainObject(posDefaults.scanner)
      ? deepMerge({}, posDefaults.scanner)
      : {};
  }

  const filmOverrides = calibration.stock_film_render_overrides?.[params.stock];
  if (filmOverrides) {
    filmRender = deepMerge(filmRender, filmOverrides);
  }
  const scannerOverrides = calibration.stock_scanner_overrides?.[params.stock];
  if (scannerOverrides) {
    scannerParams = deepMerge(scannerParams, scannerOverrides);
  }
  // Always zero CNR for 1200px contact parity (matches modal_worker/pipeline.py).
  scannerParams.chroma_noise_reduction = 0.0;

  // NOTE: Intentionally omit `io.photo_long_side_px` so WebGPU resident execution stays active!
  const ioParams: Record<string, unknown> = {
    raw_white_balance: rawWb,
    lens_correction: { enabled: Boolean(rawDecode.lens_correction_enabled ?? false) },
    input_interpretation: { mode: "assume", color_space: "sRGB", linear: true },
    output_color_space: "sRGB",
    output_cctf_encoding: true,
    scan_film: isPositive,
  };

  const activeDefaults = isPositive
    ? calibration.positive_defaults
    : calibration.negative_defaults;
  let postParams: Record<string, unknown> = isPlainObject(activeDefaults.post)
    ? deepMerge({}, activeDefaults.post)
    : {};
  const postOverrides = calibration.stock_post_overrides?.[params.stock];
  if (postOverrides) {
    postParams = deepMerge(postParams, postOverrides);
  }

  const useLuts = options?.useLuts ?? true;
  return {
    filmName: meta.upstreamName,
    paperName: resolvePaperName(params, calibration),
    rawWhiteBalance: rawWb,
    runtimeParams: {
      prep: { exposure_ev: Number(prepEv.toFixed(4)) },
      camera: cameraParams,
      enlarger: enlargerParams,
      scanner: scannerParams,
      film_render: filmRender,
      print_render: printRender,
      io: ioParams,
      settings: {
        use_enlarger_lut: useLuts,
        use_scanner_lut: useLuts,
      },
      ...(Object.keys(postParams).length > 0 ? { post: postParams } : {}),
    },
  };
}
