/**
 * Procedural HTML5 Canvas renderer for Demo Mode (zero cloud cost).
 * Supports all 27 locked stocks, 5 physical darkroom parameters, and Option B safelight latent previews.
 */

import { DarkroomParams, StockId, getStockMeta, normalizeDarkroomParams } from "../types/api";

export type DemoSceneKey =
  | "kyoto_torii"
  | "rain_alley"
  | "concrete_shadow"
  | "pacific_horizon"
  | "cafe_silhouette"
  | "shinjuku_rain"
  | "crimson_maple"
  | "snow_shrine";

interface StockGrade {
  contrast: number;
  saturation: number;
  rMul: number;
  gMul: number;
  bMul: number;
  shadowTint: [number, number, number];
  highlightRoll: number;
  isBw?: boolean;
}

const STOCK_GRADES: Record<StockId, StockGrade> = {
  fuji_provia_100f: {
    contrast: 1.08,
    saturation: 1.06,
    rMul: 0.97,
    gMul: 1.01,
    bMul: 1.04,
    shadowTint: [0, 4, 8],
    highlightRoll: 0.95,
  },
  fuji_provia_400x: {
    contrast: 1.12,
    saturation: 1.08,
    rMul: 0.96,
    gMul: 1.0,
    bMul: 1.06,
    shadowTint: [2, 3, 10],
    highlightRoll: 0.94,
  },
  kodak_ektachrome_e100: {
    contrast: 1.1,
    saturation: 1.04,
    rMul: 0.96,
    gMul: 0.99,
    bMul: 1.07,
    shadowTint: [0, 2, 10],
    highlightRoll: 0.94,
  },
  kodak_kodachrome_64: {
    contrast: 1.18,
    saturation: 1.14,
    rMul: 1.08,
    gMul: 0.99,
    bMul: 0.93,
    shadowTint: [8, 2, 0],
    highlightRoll: 0.93,
  },
  fuji_velvia_50: {
    contrast: 1.24,
    saturation: 1.32,
    rMul: 1.06,
    gMul: 1.03,
    bMul: 0.96,
    shadowTint: [8, 0, 10],
    highlightRoll: 0.92,
  },
  fuji_velvia_100: {
    contrast: 1.22,
    saturation: 1.28,
    rMul: 1.05,
    gMul: 1.02,
    bMul: 0.97,
    shadowTint: [7, 0, 9],
    highlightRoll: 0.92,
  },
  fuji_velvia_100f: {
    contrast: 1.16,
    saturation: 1.18,
    rMul: 1.02,
    gMul: 1.01,
    bMul: 0.98,
    shadowTint: [4, 1, 7],
    highlightRoll: 0.93,
  },
  fuji_astia_100f: {
    contrast: 1.02,
    saturation: 1.0,
    rMul: 1.01,
    gMul: 1.0,
    bMul: 1.01,
    shadowTint: [3, 2, 5],
    highlightRoll: 0.96,
  },
  kodak_portra_160: {
    contrast: 0.96,
    saturation: 0.94,
    rMul: 1.04,
    gMul: 1.01,
    bMul: 0.94,
    shadowTint: [6, 4, 0],
    highlightRoll: 0.98,
  },
  kodak_portra_400: {
    contrast: 0.98,
    saturation: 0.98,
    rMul: 1.06,
    gMul: 1.01,
    bMul: 0.92,
    shadowTint: [8, 5, 1],
    highlightRoll: 0.97,
  },
  kodak_portra_400nc: {
    contrast: 0.94,
    saturation: 0.9,
    rMul: 1.03,
    gMul: 1.01,
    bMul: 0.95,
    shadowTint: [5, 4, 2],
    highlightRoll: 0.98,
  },
  kodak_portra_400vc: {
    contrast: 1.06,
    saturation: 1.14,
    rMul: 1.07,
    gMul: 1.0,
    bMul: 0.91,
    shadowTint: [9, 4, 0],
    highlightRoll: 0.95,
  },
  kodak_portra_800: {
    contrast: 1.01,
    saturation: 1.02,
    rMul: 1.07,
    gMul: 1.01,
    bMul: 0.91,
    shadowTint: [9, 5, 1],
    highlightRoll: 0.96,
  },
  kodak_ektar_100: {
    contrast: 1.15,
    saturation: 1.22,
    rMul: 1.08,
    gMul: 0.99,
    bMul: 0.93,
    shadowTint: [5, 2, 0],
    highlightRoll: 0.94,
  },
  kodak_kodacolor_100: {
    contrast: 1.06,
    saturation: 1.1,
    rMul: 1.07,
    gMul: 1.02,
    bMul: 0.9,
    shadowTint: [8, 5, 0],
    highlightRoll: 0.96,
  },
  kodak_gold_200: {
    contrast: 1.04,
    saturation: 1.08,
    rMul: 1.09,
    gMul: 1.03,
    bMul: 0.88,
    shadowTint: [10, 6, 0],
    highlightRoll: 0.96,
  },
  kodak_ultramax_400: {
    contrast: 1.1,
    saturation: 1.12,
    rMul: 1.07,
    gMul: 1.0,
    bMul: 0.93,
    shadowTint: [6, 3, 2],
    highlightRoll: 0.95,
  },
  kodak_aerocolor_iv_2460: {
    contrast: 1.06,
    saturation: 1.14,
    rMul: 1.05,
    gMul: 1.0,
    bMul: 0.96,
    shadowTint: [4, 2, 3],
    highlightRoll: 0.96,
  },
  fuji_pro_160ns: {
    contrast: 0.92,
    saturation: 0.92,
    rMul: 0.99,
    gMul: 1.02,
    bMul: 1.01,
    shadowTint: [2, 5, 6],
    highlightRoll: 0.99,
  },
  fuji_pro_400h: {
    contrast: 0.95,
    saturation: 0.95,
    rMul: 0.97,
    gMul: 1.04,
    bMul: 1.02,
    shadowTint: [0, 7, 6],
    highlightRoll: 0.98,
  },
  fuji_reala_ace: {
    contrast: 1.04,
    saturation: 1.03,
    rMul: 0.99,
    gMul: 1.03,
    bMul: 1.0,
    shadowTint: [1, 5, 5],
    highlightRoll: 0.97,
  },
  fuji_superia_xtra_400: {
    contrast: 1.07,
    saturation: 1.08,
    rMul: 0.98,
    gMul: 1.05,
    bMul: 0.98,
    shadowTint: [0, 8, 5],
    highlightRoll: 0.95,
  },
  fuji_superia_1600: {
    contrast: 1.12,
    saturation: 1.06,
    rMul: 0.98,
    gMul: 1.04,
    bMul: 1.0,
    shadowTint: [2, 7, 6],
    highlightRoll: 0.94,
  },
  fuji_c200: {
    contrast: 1.03,
    saturation: 1.04,
    rMul: 0.99,
    gMul: 1.04,
    bMul: 0.97,
    shadowTint: [1, 6, 4],
    highlightRoll: 0.96,
  },
  harman_phoenix_200: {
    contrast: 1.25,
    saturation: 1.18,
    rMul: 1.1,
    gMul: 0.96,
    bMul: 0.9,
    shadowTint: [10, 2, 0],
    highlightRoll: 0.9,
  },
  cinestill_50d: {
    contrast: 1.07,
    saturation: 1.08,
    rMul: 1.03,
    gMul: 1.01,
    bMul: 0.99,
    shadowTint: [2, 3, 5],
    highlightRoll: 0.96,
  },
  cinestill_400d: {
    contrast: 1.04,
    saturation: 1.06,
    rMul: 1.05,
    gMul: 1.01,
    bMul: 0.95,
    shadowTint: [6, 3, 2],
    highlightRoll: 0.95,
  },
  cinestill_800t: {
    contrast: 1.06,
    saturation: 1.08,
    rMul: 0.94,
    gMul: 1.01,
    bMul: 1.12,
    shadowTint: [0, 8, 12],
    highlightRoll: 0.95,
  },
  kodak_vision3_250d: {
    contrast: 0.97,
    saturation: 1.02,
    rMul: 1.04,
    gMul: 1.02,
    bMul: 0.95,
    shadowTint: [4, 5, 2],
    highlightRoll: 0.98,
  },
  kodak_vision3_200t: {
    contrast: 1.0,
    saturation: 1.02,
    rMul: 0.95,
    gMul: 1.01,
    bMul: 1.09,
    shadowTint: [1, 5, 10],
    highlightRoll: 0.97,
  },
  kodak_vision3_500t: {
    contrast: 1.02,
    saturation: 1.04,
    rMul: 0.93,
    gMul: 1.0,
    bMul: 1.11,
    shadowTint: [1, 6, 11],
    highlightRoll: 0.97,
  },
  kodak_vision3_50d: {
    contrast: 1.04,
    saturation: 1.06,
    rMul: 1.05,
    gMul: 1.02,
    bMul: 0.94,
    shadowTint: [5, 4, 0],
    highlightRoll: 0.97,
  },
  ilford_fp4_plus: {
    contrast: 1.08,
    saturation: 0.0,
    rMul: 1.0,
    gMul: 1.0,
    bMul: 1.0,
    shadowTint: [1, 1, 1],
    highlightRoll: 0.97,
    isBw: true,
  },
  ilford_hp5_plus: {
    contrast: 1.05,
    saturation: 0.0,
    rMul: 1.0,
    gMul: 1.0,
    bMul: 1.0,
    shadowTint: [2, 2, 2],
    highlightRoll: 0.97,
    isBw: true,
  },
  ilford_delta_3200: {
    contrast: 1.12,
    saturation: 0.0,
    rMul: 1.0,
    gMul: 1.0,
    bMul: 1.0,
    shadowTint: [3, 3, 3],
    highlightRoll: 0.95,
    isBw: true,
  },
  kodak_tmax_100: {
    contrast: 1.14,
    saturation: 0.0,
    rMul: 1.0,
    gMul: 1.0,
    bMul: 1.0,
    shadowTint: [0, 0, 0],
    highlightRoll: 0.96,
    isBw: true,
  },
  kodak_trix_400: {
    contrast: 1.22,
    saturation: 0.0,
    rMul: 1.0,
    gMul: 1.0,
    bMul: 1.0,
    shadowTint: [0, 0, 0],
    highlightRoll: 0.94,
    isBw: true,
  },
  kodak_double_x_5222: {
    contrast: 1.18,
    saturation: 0.0,
    rMul: 1.0,
    gMul: 1.0,
    bMul: 1.0,
    shadowTint: [2, 1, 0],
    highlightRoll: 0.95,
    isBw: true,
  },
  fuji_acros_100_ii: {
    contrast: 1.12,
    saturation: 0.0,
    rMul: 1.0,
    gMul: 1.0,
    bMul: 1.0,
    shadowTint: [0, 2, 1],
    highlightRoll: 0.96,
    isBw: true,
  },
};

const renderCache = new Map<string, string>();

function paintBaseScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: DemoSceneKey
): void {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  switch (scene) {
    case "kyoto_torii": {
      sky.addColorStop(0, "#1d273b");
      sky.addColorStop(0.5, "#69454b");
      sky.addColorStop(1, "#181316");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = "#ba3224";
      ctx.fillRect(w * 0.28, h * 0.24, w * 0.065, h * 0.76);
      ctx.fillRect(w * 0.655, h * 0.24, w * 0.065, h * 0.76);
      ctx.fillStyle = "#d43d2b";
      ctx.fillRect(w * 0.17, h * 0.21, w * 0.66, h * 0.055);
      ctx.fillRect(w * 0.23, h * 0.34, w * 0.54, h * 0.036);
      ctx.fillStyle = "#19181d";
      ctx.fillRect(w * 0.15, h * 0.19, w * 0.7, h * 0.025);

      const glow = ctx.createRadialGradient(w * 0.5, h * 0.58, 4, w * 0.5, h * 0.58, w * 0.22);
      glow.addColorStop(0, "rgba(255, 198, 118, 0.92)");
      glow.addColorStop(0.4, "rgba(235, 132, 54, 0.35)");
      glow.addColorStop(1, "rgba(235, 132, 54, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case "rain_alley": {
      sky.addColorStop(0, "#101824");
      sky.addColorStop(1, "#221a1e");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#141821";
      ctx.fillRect(0, 0, w * 0.26, h);
      ctx.fillRect(w * 0.74, 0, w * 0.26, h);

      const neon1 = ctx.createRadialGradient(w * 0.28, h * 0.36, 4, w * 0.28, h * 0.36, w * 0.24);
      neon1.addColorStop(0, "rgba(255, 102, 74, 0.9)");
      neon1.addColorStop(1, "rgba(255, 102, 74, 0)");
      ctx.fillStyle = neon1;
      ctx.fillRect(0, 0, w, h);

      const neon2 = ctx.createRadialGradient(w * 0.72, h * 0.44, 4, w * 0.72, h * 0.44, w * 0.26);
      neon2.addColorStop(0, "rgba(64, 212, 218, 0.85)");
      neon2.addColorStop(1, "rgba(64, 212, 218, 0)");
      ctx.fillStyle = neon2;
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case "concrete_shadow": {
      sky.addColorStop(0, "#5e748b");
      sky.addColorStop(1, "#a9b7c4");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#b8b0a3";
      ctx.fillRect(w * 0.14, h * 0.18, w * 0.72, h * 0.82);
      ctx.fillStyle = "#2b2b30";
      ctx.beginPath();
      ctx.moveTo(w * 0.14, h * 0.48);
      ctx.lineTo(w * 0.86, h * 0.24);
      ctx.lineTo(w * 0.86, h);
      ctx.lineTo(w * 0.14, h);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "pacific_horizon": {
      sky.addColorStop(0, "#2b527a");
      sky.addColorStop(0.55, "#87adc9");
      sky.addColorStop(0.56, "#244963");
      sky.addColorStop(1, "#13293a");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      const sun = ctx.createRadialGradient(w * 0.66, h * 0.43, 6, w * 0.66, h * 0.43, w * 0.28);
      sun.addColorStop(0, "rgba(255, 236, 198, 0.96)");
      sun.addColorStop(0.35, "rgba(255, 190, 128, 0.48)");
      sun.addColorStop(1, "rgba(255, 190, 128, 0)");
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case "cafe_silhouette": {
      sky.addColorStop(0, "#1c1816");
      sky.addColorStop(1, "#0f0d0c");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#3c3127";
      ctx.fillRect(w * 0.2, h * 0.16, w * 0.6, h * 0.62);
      const lamp = ctx.createRadialGradient(w * 0.5, h * 0.4, 8, w * 0.5, h * 0.4, w * 0.3);
      lamp.addColorStop(0, "rgba(255, 212, 150, 0.9)");
      lamp.addColorStop(1, "rgba(255, 180, 96, 0)");
      ctx.fillStyle = lamp;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#121010";
      ctx.beginPath();
      ctx.arc(w * 0.48, h * 0.62, Math.min(w, h) * 0.14, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "shinjuku_rain": {
      sky.addColorStop(0, "#101420");
      sky.addColorStop(1, "#1e202c");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      const signs: Array<[number, number, number, string]> = [
        [0.24, 0.3, 0.22, "rgba(255, 92, 64, 0.8)"],
        [0.54, 0.4, 0.25, "rgba(246, 198, 92, 0.72)"],
        [0.78, 0.28, 0.2, "rgba(74, 198, 224, 0.78)"],
      ];
      for (const [sx, sy, sr, col] of signs) {
        const g = ctx.createRadialGradient(w * sx, h * sy, 4, w * sx, h * sy, w * sr);
        g.addColorStop(0, col);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
      break;
    }
    case "crimson_maple": {
      sky.addColorStop(0, "#8fa7b8");
      sky.addColorStop(1, "#5c6c78");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      const foliage: Array<[number, number, number, string]> = [
        [0.3, 0.35, 0.24, "#9e2d24"],
        [0.52, 0.3, 0.28, "#bf3b2b"],
        [0.72, 0.38, 0.22, "#cf5a2e"],
      ];
      for (const [fx, fy, fr, col] of foliage) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(w * fx, h * fy, Math.min(w, h) * fr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#191716";
      ctx.fillRect(w * 0.46, h * 0.48, w * 0.06, h * 0.52);
      break;
    }
    case "snow_shrine": {
      sky.addColorStop(0, "#9ab0c4");
      sky.addColorStop(0.6, "#d7dfe8");
      sky.addColorStop(1, "#e8edf2");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#f2f4f7";
      ctx.fillRect(0, h * 0.64, w, h * 0.36);
      ctx.fillStyle = "#2b2523";
      ctx.fillRect(w * 0.33, h * 0.28, w * 0.05, h * 0.48);
      ctx.fillRect(w * 0.62, h * 0.28, w * 0.05, h * 0.48);
      ctx.fillRect(w * 0.24, h * 0.25, w * 0.52, h * 0.045);
      ctx.fillRect(w * 0.29, h * 0.36, w * 0.42, h * 0.03);
      break;
    }
  }
}

export function renderDemoLatent(scene: DemoSceneKey, width: number, height: number): string {
  const key = `latent:${scene}:${width}x${height}`;
  const cached = renderCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  paintBaseScene(ctx, width, height, scene);
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
    const soft = Math.max(0, Math.min(1, (lum - 0.5) * 0.55 + 0.5)) * 0.45;
    d[i] = Math.round(13 + soft * (122 - 13));
    d[i + 1] = Math.round(11 + soft * (86 - 11));
    d[i + 2] = Math.round(9 + soft * (41 - 9));
  }
  ctx.putImageData(imgData, 0, 0);
  const url = canvas.toDataURL("image/jpeg", 0.82);
  renderCache.set(key, url);
  return url;
}

export function renderDemoScene(
  scene: DemoSceneKey,
  rawParams: DarkroomParams,
  width: number,
  height: number
): string {
  const params = normalizeDarkroomParams(rawParams);
  const key = JSON.stringify({ scene, params, width, height });
  const cached = renderCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  paintBaseScene(ctx, width, height, scene);

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const grade = STOCK_GRADES[params.stock];
  const meta = getStockMeta(params.stock);

  const ratingBoost =
    params.exposure_rating === "over_1" ? 0.12 : params.exposure_rating === "over_2_3" ? 0.07 : 0;
  const pushContrast =
    params.process_mode === "push_2" ? 1.18 : params.process_mode === "push_1" ? 1.09 : 1.0;
  const evGain = Math.pow(2, params.exposure_ev);

  // Relative color temp filter gains: 80A/80B cool, 85/85B warm
  let wbR = 1.0;
  let wbB = 1.0;
  if (params.lens_filter.color_temp === "80a") {
    wbR = 0.84;
    wbB = 1.22;
  } else if (params.lens_filter.color_temp === "80b") {
    wbR = 0.89;
    wbB = 1.14;
  } else if (params.lens_filter.color_temp === "85") {
    wbR = 1.15;
    wbB = 0.86;
  } else if (params.lens_filter.color_temp === "85b") {
    wbR = 1.22;
    wbB = 0.8;
  }

  const bpmAmt =
    params.lens_filter.diffusion === "bpm_1_4"
      ? 0.2
      : params.lens_filter.diffusion === "bpm_1_8"
        ? 0.09
        : 0;
  const grainSigma =
    (meta.isBw ? 6.5 : 3.5) *
    (params.process_mode === "push_2" ? 1.5 : params.process_mode === "push_1" ? 1.25 : 1.0);
  let seed = 1337;

  for (let i = 0; i < data.length; i += 4) {
    let r = (data[i] / 255) * evGain * grade.rMul * wbR;
    let g = (data[i + 1] / 255) * evGain * grade.gMul;
    let b = (data[i + 2] / 255) * evGain * grade.bMul * wbB;

    // Soft highlight shoulder (enhanced by negative overexposure rating)
    const roll = grade.highlightRoll - ratingBoost * 0.05;
    r = r / (1 + r * (1 - roll) * 0.45);
    g = g / (1 + g * (1 - roll) * 0.45);
    b = b / (1 + b * (1 - roll) * 0.45);

    const effContrast = grade.contrast * pushContrast;
    r = (r - 0.5) * effContrast + 0.5;
    g = (g - 0.5) * effContrast + 0.5;
    b = (b - 0.5) * effContrast + 0.5;

    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = luma + (r - luma) * grade.saturation;
    g = luma + (g - luma) * grade.saturation;
    b = luma + (b - luma) * grade.saturation;

    if (!grade.isBw) {
      const shadowWeight = Math.max(0, 1 - luma * 2.4);
      r += (grade.shadowTint[0] / 255) * shadowWeight;
      g += (grade.shadowTint[1] / 255) * shadowWeight;
      b += (grade.shadowTint[2] / 255) * shadowWeight;
    }

    if (bpmAmt > 0 && luma > 0.68) {
      const glow = (luma - 0.68) * bpmAmt;
      r += glow;
      g += glow * 0.96;
      b += glow * 0.9;
    }

    seed = (seed * 1664525 + 1013904223) | 0;
    const noise = (((seed >>> 16) & 0xff) / 255 - 0.5) * (grainSigma / 255);
    r += noise;
    g += noise * (grade.isBw ? 1.0 : 0.92);
    b += noise * (grade.isBw ? 1.0 : 1.05);

    data[i] = Math.max(0, Math.min(255, Math.round(r * 255)));
    data[i + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
    data[i + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
  }

  ctx.putImageData(imgData, 0, 0);
  const url = canvas.toDataURL("image/jpeg", 0.88);
  renderCache.set(key, url);
  return url;
}
