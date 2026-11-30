/**
 * Procedural HTML5 Canvas renderer for Demo Mode (zero cloud cost).
 * Produces 8 Leica M10-inspired scenes and applies distinct film-stock curves,
 * EV, CC temp/tint shifts, subtle halation, and fine grain.
 */

import { DarkroomParams, StockId } from "../types/api";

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
  kodak_ektachrome_e100: {
    contrast: 1.1,
    saturation: 1.04,
    rMul: 0.96,
    gMul: 0.99,
    bMul: 1.07,
    shadowTint: [0, 2, 10],
    highlightRoll: 0.94,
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
  kodak_ektar_100: {
    contrast: 1.15,
    saturation: 1.22,
    rMul: 1.08,
    gMul: 0.99,
    bMul: 0.93,
    shadowTint: [5, 2, 0],
    highlightRoll: 0.94,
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

      // Vermilion torii pillars & lintels
      ctx.fillStyle = "#ba3224";
      ctx.fillRect(w * 0.28, h * 0.24, w * 0.065, h * 0.76);
      ctx.fillRect(w * 0.655, h * 0.24, w * 0.065, h * 0.76);
      ctx.fillStyle = "#d43d2b";
      ctx.fillRect(w * 0.17, h * 0.21, w * 0.66, h * 0.055);
      ctx.fillRect(w * 0.23, h * 0.34, w * 0.54, h * 0.036);
      ctx.fillStyle = "#19181d";
      ctx.fillRect(w * 0.15, h * 0.19, w * 0.7, h * 0.025);

      // Warm twilight lantern glow
      const glow = ctx.createRadialGradient(w * 0.5, h * 0.58, 4, w * 0.5, h * 0.58, w * 0.22);
      glow.addColorStop(0, "rgba(255, 198, 118, 0.92)");
      glow.addColorStop(0.4, "rgba(235, 132, 54, 0.35)");
      glow.addColorStop(1, "rgba(235, 132, 54, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      break;
    }
    case "rain_alley": {
      sky.addColorStop(0, "#151a22");
      sky.addColorStop(0.55, "#232a35");
      sky.addColorStop(1, "#0d1016");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Narrow alley walls
      ctx.fillStyle = "#111419";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w * 0.38, h * 0.22);
      ctx.lineTo(w * 0.38, h * 0.78);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(w, 0);
      ctx.lineTo(w * 0.62, h * 0.22);
      ctx.lineTo(w * 0.62, h * 0.78);
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();

      // Warm neon signage + wet pavement reflection
      ctx.fillStyle = "rgba(240, 146, 54, 0.85)";
      ctx.fillRect(w * 0.26, h * 0.34, w * 0.05, h * 0.15);
      ctx.fillStyle = "rgba(74, 178, 194, 0.78)";
      ctx.fillRect(w * 0.67, h * 0.28, w * 0.04, h * 0.18);

      const refl = ctx.createLinearGradient(0, h * 0.66, 0, h);
      refl.addColorStop(0, "rgba(235, 152, 72, 0.36)");
      refl.addColorStop(1, "rgba(38, 92, 112, 0.12)");
      ctx.fillStyle = refl;
      ctx.fillRect(w * 0.3, h * 0.66, w * 0.4, h * 0.34);
      break;
    }
    case "concrete_shadow": {
      sky.addColorStop(0, "#75889c");
      sky.addColorStop(1, "#435160");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Sunlit architectural concrete wall & harsh diagonal shadow
      ctx.fillStyle = "#c8c2b8";
      ctx.fillRect(0, h * 0.18, w, h * 0.82);

      ctx.fillStyle = "#2b2f36";
      ctx.beginPath();
      ctx.moveTo(0, h * 0.35);
      ctx.lineTo(w * 0.72, h * 0.86);
      ctx.lineTo(w * 0.72, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      // Sunlit warm pillar highlight
      ctx.fillStyle = "#e6dfd3";
      ctx.fillRect(w * 0.62, h * 0.18, w * 0.14, h * 0.65);
      break;
    }
    case "pacific_horizon": {
      sky.addColorStop(0, "#243b5c");
      sky.addColorStop(0.48, "#cc7a54");
      sky.addColorStop(0.62, "#f0b97a");
      sky.addColorStop(0.63, "#1b3347");
      sky.addColorStop(1, "#0d1a26");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Sun orb on horizon
      const sun = ctx.createRadialGradient(w * 0.62, h * 0.56, 4, w * 0.62, h * 0.56, w * 0.25);
      sun.addColorStop(0, "rgba(255, 240, 200, 0.96)");
      sun.addColorStop(0.25, "rgba(247, 166, 94, 0.55)");
      sun.addColorStop(1, "rgba(247, 166, 94, 0)");
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, w, h);

      // Shimmering ocean path
      ctx.fillStyle = "rgba(250, 198, 128, 0.38)";
      for (let i = 0; i < 8; i++) {
        const y = h * (0.64 + i * 0.042);
        const span = w * (0.16 - i * 0.012);
        ctx.fillRect(w * 0.62 - span / 2, y, span, 3);
      }
      break;
    }
    case "cafe_silhouette": {
      sky.addColorStop(0, "#1c1512");
      sky.addColorStop(1, "#0c0908");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Warm window light square
      const win = ctx.createLinearGradient(w * 0.18, h * 0.14, w * 0.68, h * 0.72);
      win.addColorStop(0, "#f2cf9b");
      win.addColorStop(1, "#c7884b");
      ctx.fillStyle = win;
      ctx.fillRect(w * 0.2, h * 0.15, w * 0.45, h * 0.58);

      // Window mullion & cup silhouette
      ctx.fillStyle = "#15100e";
      ctx.fillRect(w * 0.41, h * 0.15, w * 0.025, h * 0.58);
      ctx.fillRect(w * 0.2, h * 0.42, w * 0.45, h * 0.025);
      ctx.fillRect(0, h * 0.72, w, h * 0.28);
      ctx.beginPath();
      ctx.arc(w * 0.52, h * 0.65, w * 0.045, 0, Math.PI, false);
      ctx.fill();
      break;
    }
    case "shinjuku_rain": {
      sky.addColorStop(0, "#0b111e");
      sky.addColorStop(0.6, "#171f33");
      sky.addColorStop(1, "#090b12");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Bokeh neon circles
      const lights: [number, number, number, string][] = [
        [0.24, 0.3, 28, "rgba(232, 62, 74, 0.8)"],
        [0.36, 0.24, 22, "rgba(72, 206, 214, 0.78)"],
        [0.54, 0.36, 32, "rgba(244, 178, 72, 0.85)"],
        [0.72, 0.28, 26, "rgba(232, 62, 74, 0.7)"],
        [0.64, 0.48, 18, "rgba(116, 220, 165, 0.7)"],
      ];
      for (const [cx, cy, r, col] of lights) {
        const g = ctx.createRadialGradient(w * cx, h * cy, 2, w * cx, h * cy, r * 1.4);
        g.addColorStop(0, col);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(w * cx, h * cy, r * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      // Umbrella pedestrian silhouette
      ctx.fillStyle = "#08090d";
      ctx.beginPath();
      ctx.arc(w * 0.48, h * 0.62, w * 0.13, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(w * 0.465, h * 0.62, w * 0.03, h * 0.26);
      break;
    }
    case "crimson_maple": {
      sky.addColorStop(0, "#1c332d");
      sky.addColorStop(1, "#121f1c");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Emerald moss temple roof & maple foliage clusters
      ctx.fillStyle = "#26473d";
      ctx.fillRect(0, h * 0.68, w, h * 0.32);

      const foliage: [number, number, number, string][] = [
        [0.25, 0.32, 0.22, "#b83124"],
        [0.52, 0.26, 0.25, "#cf4428"],
        [0.75, 0.38, 0.2, "#9e251d"],
        [0.42, 0.44, 0.18, "#e0662e"],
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

      // Crisp snow bank + dark cedar shrine gate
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

export function renderDemoScene(
  scene: DemoSceneKey,
  params: DarkroomParams,
  width: number,
  height: number
): string {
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
  const evGain = Math.pow(2, params.exposure_ev);
  const tempGainR = Math.exp(params.temp_shift * 0.012);
  const tempGainB = Math.exp(-params.temp_shift * 0.012);
  const tintGainG = Math.exp(-params.tint_shift * 0.01);

  const paperWarm =
    params.paper === "kodak_endura"
      ? [1.02, 1.0, 0.97]
      : params.paper === "fuji_crystal_archive"
        ? [0.98, 1.01, 1.02]
        : [1.0, 1.0, 1.0];

  const grainSigma = params.grain === "off" ? 0 : params.grain === "fine" ? 4.2 : 9.5;
  let seed = 1337;

  for (let i = 0; i < data.length; i += 4) {
    let r = (data[i] / 255) * evGain * grade.rMul * tempGainR * paperWarm[0];
    let g = (data[i + 1] / 255) * evGain * grade.gMul * tintGainG * paperWarm[1];
    let b = (data[i + 2] / 255) * evGain * grade.bMul * tempGainB * paperWarm[2];

    // Soft highlight shoulder roll-off
    r = r / (1 + r * (1 - grade.highlightRoll) * 0.45);
    g = g / (1 + g * (1 - grade.highlightRoll) * 0.45);
    b = b / (1 + b * (1 - grade.highlightRoll) * 0.45);

    // S-curve contrast around mid-gray
    r = (r - 0.5) * grade.contrast + 0.5;
    g = (g - 0.5) * grade.contrast + 0.5;
    b = (b - 0.5) * grade.contrast + 0.5;

    // Saturation
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = luma + (r - luma) * grade.saturation;
    g = luma + (g - luma) * grade.saturation;
    b = luma + (b - luma) * grade.saturation;

    // Shadow tint
    const shadowWeight = Math.max(0, 1 - luma * 2.4);
    r += (grade.shadowTint[0] / 255) * shadowWeight;
    g += (grade.shadowTint[1] / 255) * shadowWeight;
    b += (grade.shadowTint[2] / 255) * shadowWeight;

    // Halation red-orange bloom in bright highlights
    if (params.halation !== "off" && luma > 0.72) {
      const haloAmt = params.halation === "light" ? 0.09 : 0.2;
      r += (luma - 0.72) * haloAmt * 1.4;
      g += (luma - 0.72) * haloAmt * 0.45;
    }

    // Deterministic fast grain
    if (grainSigma > 0) {
      seed = (seed * 1664525 + 1013904223) | 0;
      const noise = (((seed >>> 16) & 0xff) / 255 - 0.5) * (grainSigma / 255);
      r += noise;
      g += noise * 0.92;
      b += noise * 1.05;
    }

    data[i] = Math.max(0, Math.min(255, Math.round(r * 255)));
    data[i + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
    data[i + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
  }

  ctx.putImageData(imgData, 0, 0);
  const url = canvas.toDataURL("image/jpeg", 0.88);
  renderCache.set(key, url);
  return url;
}
