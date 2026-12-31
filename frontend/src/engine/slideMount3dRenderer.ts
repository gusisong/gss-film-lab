/**
 * Zero-Three.js WebGPU 3D Reversal Slide Mount renderer (M3.1).
 *
 * Physical geometry: 50 × 50 × 1.8 mm beveled mount with 36 × 24 mm recessed
 * aperture (or 24 × 36 mm portrait), Beer-Lambert oblique optical density shift,
 * D50 uniform lightbox / directional Sunlight Cone toggle, inner-aperture soft
 * shadow, and Schlick Fresnel film-base specular reflection.
 *
 * Supports:
 * - Zero-copy Vogel `rgba16float` Linear Display-P3 texture (Tier 1 OLED EDR).
 * - 24MP ISO 21496-1 / Ultra HDR Gain Map reconstruction inside WGSL.
 * - Standard SDR fallback with gentle highlight shoulder rolloff.
 */

import { getStockMeta, StockId } from "../types/api";
import { DecodedGainMapPayload } from "./gainmapClientDecoder";

export type SlideBacklightMode = "d50" | "sunlight";
export type SlideSourceKind = "linear_p3" | "gainmap" | "sdr";

export interface SlideMountRenderState {
  yawRad: number;
  pitchRad: number;
  backlightMode: SlideBacklightMode;
  hdrWeight?: number;
}

export interface SlideMountRenderer {
  readonly isExtendedEdr: boolean;
  readonly sourceKind: SlideSourceKind;
  setLinearP3Texture(tex: GPUTexture, ownsTexture: boolean): void;
  setGainMapPayload(payload: DecodedGainMapPayload): void;
  setSdrBitmap(bitmap: ImageBitmap): void;
  render(state: SlideMountRenderState): void;
  resize(): void;
  destroy(): void;
}

const SLIDE_WGSL = /* wgsl */ `
struct Uniforms {
  mvp: mat4x4<f32>,
  model: mat4x4<f32>,
  camAndMode: vec4<f32>,   // xyz = camera pos, w = backlightMode (0=D50, 1=sunlight)
  tiltAndFlags: vec4<f32>, // xy = yaw/pitch rad, z = sourceMode (0=linP3,1=sdr,2=gm), w = isExtended
  gmParams: vec4<f32>,     // x = min, y = max, z = gamma, w = offsetSdr
  gmExtra: vec4<f32>,      // x = offsetHdr, y = hdrWeight, z = isPortrait, w = timeSec
};

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var filmTex: texture_2d<f32>;
@group(0) @binding(2) var gainTex: texture_2d<f32>;
@group(0) @binding(3) var skinTex: texture_2d<f32>;
@group(0) @binding(4) var linearSamp: sampler;

struct VsIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) matId: f32,
};

struct VsOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) localPos: vec3<f32>,
  @location(4) @interpolate(flat) matId: f32,
};

@vertex
fn vs_main(v: VsIn) -> VsOut {
  var o: VsOut;
  let wp = u.model * vec4<f32>(v.pos, 1.0);
  o.clipPos = u.mvp * vec4<f32>(v.pos, 1.0);
  o.worldPos = wp.xyz;
  o.worldNormal = normalize((u.model * vec4<f32>(v.normal, 0.0)).xyz);
  o.uv = v.uv;
  o.localPos = v.pos;
  o.matId = v.matId;
  return o;
}

fn srgbToLinear(c: vec3<f32>) -> vec3<f32> {
  let lo = c / 12.92;
  let hi = pow(max((c + 0.055) / 1.055, vec3<f32>(0.0)), vec3<f32>(2.4));
  return select(hi, lo, c <= vec3<f32>(0.04045));
}

fn linearToSrgb(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x * 12.92;
  let hi = 1.055 * pow(max(x, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.4)) - 0.055;
  return select(hi, lo, x <= vec3<f32>(0.0031308));
}

fn softShoulder(c: vec3<f32>) -> vec3<f32> {
  let pos = max(c, vec3<f32>(0.0));
  return pos / (vec3<f32>(1.0) + 0.28 * pos);
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let N = normalize(in.worldNormal);
  let V = normalize(u.camAndMode.xyz - in.worldPos);
  let NdotV = clamp(abs(dot(N, V)), 0.001, 1.0);
  let backlightMode = u.camAndMode.w;
  let sourceMode = u.tiltAndFlags.z;
  let isExtended = u.tiltAndFlags.w > 0.5;

  // Front glossy specular key light positioned slightly above-left
  let keyDir = normalize(vec3<f32>(-0.32, 0.52, 0.79));
  let H = normalize(keyDir + V);
  let specTight = pow(max(dot(N, H), 0.0), 110.0);
  let specSoft = pow(max(dot(N, H), 0.0), 18.0);
  let fresnel = 0.042 + (1.0 - 0.042) * pow(1.0 - NdotV, 5.0);

  // Sample all textures in uniform control flow before non-uniform matId branching
  let filmSample = textureSample(filmTex, linearSamp, in.uv).rgb;
  let gmCode = clamp(textureSample(gainTex, linearSamp, in.uv).r, 0.0, 1.0);
  let skinUv = vec2<f32>(in.localPos.x + 0.5, 0.5 - in.localPos.y);
  let skinSample = textureSample(skinTex, linearSamp, skinUv).rgb;

  var outRgb: vec3<f32>;

  if (in.matId > 2.5) {
    // === EMULSION PLANE (36x24mm reversal film transmittance) ===
    var linRgb: vec3<f32>;
    if (sourceMode < 0.5) {
      linRgb = max(filmSample, vec3<f32>(0.0));
    } else if (sourceMode < 1.5) {
      linRgb = srgbToLinear(clamp(filmSample, vec3<f32>(0.0), vec3<f32>(1.0)));
    } else {
      let sdr = srgbToLinear(clamp(filmSample, vec3<f32>(0.0), vec3<f32>(1.0)));
      let gmMin = u.gmParams.x;
      let gmMax = u.gmParams.y;
      let gmGamma = max(u.gmParams.z, 0.01);
      let offSdr = u.gmParams.w;
      let offHdr = u.gmExtra.x;
      let weight = select(0.0, u.gmExtra.y, isExtended);
      let logGain = mix(gmMin, gmMax, pow(gmCode, gmGamma));
      linRgb = max((sdr + vec3<f32>(offSdr)) * exp2(logGain * weight) - vec3<f32>(offHdr), vec3<f32>(0.0));
    }

    // Beer-Lambert oblique optical density shift (longer light path through dye layers)
    let cosT = clamp(NdotV, 0.32, 1.0);
    let pathLen = 1.0 + 0.16 * (1.0 / cosT - 1.0);
    linRgb = pow(max(linRgb, vec3<f32>(0.0001)), vec3<f32>(pathLen));

    // Backlight illumination: D50 museum lightbox vs directional sunlight cone
    let centered = in.uv - vec2<f32>(0.5, 0.5);
    let r2 = dot(centered, centered);
    var lightFactor: vec3<f32>;
    if (backlightMode < 0.5) {
      let vig = 1.0 - 0.14 * r2;
      lightFactor = vec3<f32>(1.01, 0.995, 0.975) * (vig * (select(1.02, 1.18, isExtended)));
    } else {
      let coneShift = vec2<f32>(-u.tiltAndFlags.x * 0.55, u.tiltAndFlags.y * 0.55);
      let dSun = centered - coneShift;
      let cone = exp(-dot(dSun, dSun) * 5.2);
      let directAlign = pow(clamp(cosT, 0.0, 1.0), 0.7);
      let strength = 0.62 + 1.15 * cone * directAlign;
      lightFactor = vec3<f32>(1.05, 1.01, 0.93) * strength * (select(0.95, 1.32, isExtended));
    }

    // Soft inner-aperture contact shadow from recessed bevel thickness
    let edgeX = min(in.uv.x, 1.0 - in.uv.x);
    let edgeY = min(in.uv.y, 1.0 - in.uv.y);
    let edgeDist = min(edgeX, edgeY);
    let innerAo = smoothstep(0.0, 0.022, edgeDist) * 0.22 + 0.78;

    let transmitted = linRgb * lightFactor * innerAo;
    // Glossy acetate/polyester base Fresnel reflection + crisp studio highlight
    let envRefl = vec3<f32>(0.86, 0.91, 1.0) * (fresnel * 0.34 + specTight * 0.26);
    outRgb = transmitted + envRefl;
  } else {
    // === 50x50x1.8mm SLIDE MOUNT BODY ===
    let skin = srgbToLinear(skinSample);
    let diff = max(dot(N, keyDir), 0.0);
    let ambient = 0.30;

    if (in.matId > 1.5) {
      // Recessed aperture bevel catches subtle warm D50 lightbox bounce
      let bounce = select(0.28, 0.42, backlightMode > 0.5);
      outRgb = skin * (ambient + diff * 0.48) + vec3<f32>(0.98, 0.95, 0.88) * bounce * 0.32;
    } else if (in.matId > 0.5) {
      // Outer chamfer & 1.8mm edge wall
      outRgb = skin * (ambient * 0.82 + diff * 0.62) + vec3<f32>(1.0, 0.96, 0.90) * specSoft * 0.09;
    } else {
      // Front matte plastic/cardboard face
      outRgb = skin * (ambient + diff * 0.56) + vec3<f32>(0.98, 0.96, 0.92) * (specSoft * 0.045 + fresnel * 0.06);
    }
  }

  if (isExtended) {
    return vec4<f32>(clamp(outRgb, vec3<f32>(0.0), vec3<f32>(3.2)), 1.0);
  }
  return vec4<f32>(linearToSrgb(softShoulder(outRgb)), 1.0);
}
`;

// Minimal 4x4 column-major matrix helpers
function mat4Identity(): Float32Array {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

function mat4Multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function mat4Perspective(fovYRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1.0 / Math.tan(fovYRad / 2);
  const m = new Float32Array(16);
  m[0] = f / Math.max(0.1, aspect);
  m[5] = f;
  m[10] = far / (near - far);
  m[11] = -1;
  m[14] = (far * near) / (near - far);
  return m;
}

function mat4Translate(x: number, y: number, z: number): Float32Array {
  const m = mat4Identity();
  m[12] = x;
  m[13] = y;
  m[14] = z;
  return m;
}

function mat4RotateX(rad: number): Float32Array {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = mat4Identity();
  m[5] = c;
  m[6] = s;
  m[9] = -s;
  m[10] = c;
  return m;
}

function mat4RotateY(rad: number): Float32Array {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = mat4Identity();
  m[0] = c;
  m[2] = -s;
  m[8] = s;
  m[10] = c;
  return m;
}

function buildSlideMountGeometry(isPortrait: boolean): {
  vertices: Float32Array;
  indices: Uint16Array;
} {
  // Normalized to 50mm = 1.0 unit (thickness 1.8mm = 0.036, aperture 36x24mm)
  const oh = 0.5;
  const zF = 0.018;
  const zB = -0.018;
  const bevelDepth = 0.009;
  const apW = isPortrait ? 0.24 : 0.36;
  const apH = isPortrait ? 0.36 : 0.24;
  const iw = apW * 0.5;
  const ih = apH * 0.5;
  const bw = iw + 0.018; // inner recessed lip outer edge
  const bh = ih + 0.018;

  const verts: number[] = [];
  const inds: number[] = [];

  const pushVert = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    matId: number
  ) => {
    const idx = verts.length / 9;
    verts.push(x, y, z, nx, ny, nz, u, v, matId);
    return idx;
  };

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    n: [number, number, number],
    uvs: [[number, number], [number, number], [number, number], [number, number]],
    matId: number
  ) => {
    const a = pushVert(p0[0], p0[1], p0[2], n[0], n[1], n[2], uvs[0][0], uvs[0][1], matId);
    const b = pushVert(p1[0], p1[1], p1[2], n[0], n[1], n[2], uvs[1][0], uvs[1][1], matId);
    const c = pushVert(p2[0], p2[1], p2[2], n[0], n[1], n[2], uvs[2][0], uvs[2][1], matId);
    const d = pushVert(p3[0], p3[1], p3[2], n[0], n[1], n[2], uvs[3][0], uvs[3][1], matId);
    inds.push(a, b, c, a, c, d);
  };

  const u0: [[number, number], [number, number], [number, number], [number, number]] = [
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
  ];

  // 1. Front 4 border strips around recessed window (matId = 0)
  pushQuad([-oh, bh, zF], [oh, bh, zF], [oh, oh, zF], [-oh, oh, zF], [0, 0, 1], u0, 0);
  pushQuad([-oh, -oh, zF], [oh, -oh, zF], [oh, -bh, zF], [-oh, -bh, zF], [0, 0, 1], u0, 0);
  pushQuad([-oh, -bh, zF], [-bw, -bh, zF], [-bw, bh, zF], [-oh, bh, zF], [0, 0, 1], u0, 0);
  pushQuad([bw, -bh, zF], [oh, -bh, zF], [oh, bh, zF], [bw, bh, zF], [0, 0, 1], u0, 0);

  // 2. Back 4 border strips (matId = 0)
  pushQuad([oh, bh, zB], [-oh, bh, zB], [-oh, oh, zB], [oh, oh, zB], [0, 0, -1], u0, 0);
  pushQuad([oh, -oh, zB], [-oh, -oh, zB], [-oh, -bh, zB], [oh, -bh, zB], [0, 0, -1], u0, 0);
  pushQuad([-bw, -bh, zB], [-oh, -bh, zB], [-oh, bh, zB], [-bw, bh, zB], [0, 0, -1], u0, 0);
  pushQuad([oh, -bh, zB], [bw, -bh, zB], [bw, bh, zB], [oh, bh, zB], [0, 0, -1], u0, 0);

  // 3. Outer 1.8mm edge walls (matId = 1)
  pushQuad([-oh, oh, zF], [oh, oh, zF], [oh, oh, zB], [-oh, oh, zB], [0, 1, 0], u0, 1);
  pushQuad([-oh, -oh, zB], [oh, -oh, zB], [oh, -oh, zF], [-oh, -oh, zF], [0, -1, 0], u0, 1);
  pushQuad([-oh, -oh, zB], [-oh, -oh, zF], [-oh, oh, zF], [-oh, oh, zB], [-1, 0, 0], u0, 1);
  pushQuad([oh, -oh, zF], [oh, -oh, zB], [oh, oh, zB], [oh, oh, zF], [1, 0, 0], u0, 1);

  // 4. Inner recessed chamfered aperture bevels (front, matId = 2)
  const zLipF = zF - bevelDepth;
  const inv = Math.SQRT1_2;
  pushQuad([-bw, bh, zF], [bw, bh, zF], [iw, ih, zLipF], [-iw, ih, zLipF], [0, -inv, inv], u0, 2);
  pushQuad([-iw, -ih, zLipF], [iw, -ih, zLipF], [bw, -bh, zF], [-bw, -bh, zF], [0, inv, inv], u0, 2);
  pushQuad([-bw, -bh, zF], [-iw, -ih, zLipF], [-iw, ih, zLipF], [-bw, bh, zF], [inv, 0, inv], u0, 2);
  pushQuad([iw, -ih, zLipF], [bw, -bh, zF], [bw, bh, zF], [iw, ih, zLipF], [-inv, 0, inv], u0, 2);

  // Inner aperture sidewalls (connecting front lip to back lip, matId = 2)
  pushQuad([-iw, ih, zLipF], [iw, ih, zLipF], [iw, ih, zB], [-iw, ih, zB], [0, -1, 0], u0, 2);
  pushQuad([-iw, -ih, zB], [iw, -ih, zB], [iw, -ih, zLipF], [-iw, -ih, zLipF], [0, 1, 0], u0, 2);
  pushQuad([-iw, -ih, zB], [-iw, -ih, zLipF], [-iw, ih, zLipF], [-iw, ih, zB], [1, 0, 0], u0, 2);
  pushQuad([iw, -ih, zLipF], [iw, -ih, zB], [iw, ih, zB], [iw, ih, zLipF], [-1, 0, 0], u0, 2);

  // 5. Film emulsion plane recessed inside mount (matId = 3, front & back)
  pushQuad([-iw, -ih, 0.0005], [iw, -ih, 0.0005], [iw, ih, 0.0005], [-iw, ih, 0.0005], [0, 0, 1], u0, 3);
  pushQuad([iw, -ih, -0.0005], [-iw, -ih, -0.0005], [-iw, ih, -0.0005], [iw, ih, -0.0005], [0, 0, -1], u0, 3);

  return {
    vertices: new Float32Array(verts),
    indices: new Uint16Array(inds),
  };
}

function buildMountSkinCanvas(stockId: StockId, frameNumber: string): HTMLCanvasElement {
  const size = 512;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return c;

  const meta = getStockMeta(stockId);
  const isFuji = meta.brand.toLowerCase().includes("fuji");
  const isKodachrome = stockId === "kodak_kodachrome_64";

  // Classic archival cream/off-white plastic mount base
  const grad = ctx.createLinearGradient(0, 0, size, size);
  if (isKodachrome) {
    grad.addColorStop(0, "#ede4d0");
    grad.addColorStop(1, "#dad0b8");
  } else if (isFuji) {
    grad.addColorStop(0, "#f0eee8");
    grad.addColorStop(1, "#dedbd2");
  } else {
    grad.addColorStop(0, "#eeeae0");
    grad.addColorStop(1, "#dcd6c8");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle matte micro-plastic grain
  ctx.fillStyle = "rgba(40, 34, 26, 0.028)";
  for (let i = 0; i < 2200; i += 1) {
    const x = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    const y = (Math.sin(i * 78.233) * 43758.5453) % 1;
    ctx.fillRect(Math.abs(x) * size, Math.abs(y) * size, 1.5, 1.5);
  }

  // Brand stripe accent on top edge
  let accent = "#c98b2c";
  if (stockId === "fuji_provia_100f") accent = "#1f7a68";
  else if (stockId === "fuji_velvia_50") accent = "#9e2d4f";
  else if (stockId === "fuji_astia_100f") accent = "#5c4d8d";
  else if (stockId === "kodak_ektachrome_e100") accent = "#1d4f8a";
  else if (isKodachrome) accent = "#b83227";

  ctx.fillStyle = accent;
  ctx.fillRect(34, 22, 128, 7);

  // Top typography & frame stamp
  ctx.fillStyle = "rgba(46, 40, 34, 0.78)";
  ctx.font = "700 20px 'SF Mono', 'Liberation Sans', sans-serif";
  ctx.fillText(isFuji ? "FUJICHROME" : isKodachrome ? "KODACHROME" : "EKTACHROME", 34, 56);

  ctx.fillStyle = accent;
  ctx.font = "700 18px 'SF Mono', 'Liberation Mono', monospace";
  ctx.textAlign = "right";
  ctx.fillText(frameNumber.toUpperCase(), size - 36, 56);

  // Bottom engraved label
  ctx.textAlign = "left";
  ctx.fillStyle = "rgba(62, 54, 46, 0.62)";
  ctx.font = "600 15px 'SF Mono', 'Liberation Mono', monospace";
  ctx.fillText(meta.displayName.toUpperCase(), 34, size - 34);

  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(62, 54, 46, 0.48)";
  ctx.font = "600 13px 'SF Mono', 'Liberation Mono', monospace";
  ctx.fillText("50×50 MM · " + meta.processLabel, size - 36, size - 34);

  // Small embossed orientation triangle
  ctx.fillStyle = "rgba(62, 54, 46, 0.35)";
  ctx.beginPath();
  ctx.moveTo(size / 2, size - 54);
  ctx.lineTo(size / 2 - 7, size - 44);
  ctx.lineTo(size / 2 + 7, size - 44);
  ctx.closePath();
  ctx.fill();

  return c;
}

function makeDummyTexture(device: GPUDevice, format: GPUTextureFormat): GPUTexture {
  const tex = device.createTexture({
    size: [1, 1, 1],
    format,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  if (format === "rgba16float") {
    device.queue.writeTexture({ texture: tex }, new Uint16Array([0, 0, 0, 0x3c00]), { bytesPerRow: 8 }, [1, 1, 1]);
  } else {
    device.queue.writeTexture({ texture: tex }, new Uint8Array([0, 0, 0, 255]), { bytesPerRow: 4 }, [1, 1, 1]);
  }
  return tex;
}

function uploadBitmapTexture(device: GPUDevice, bitmap: ImageBitmap): GPUTexture {
  const tex = device.createTexture({
    size: [bitmap.width, bitmap.height, 1],
    format: "rgba8unorm",
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });
  device.queue.copyExternalImageToTexture(
    { source: bitmap },
    { texture: tex },
    [bitmap.width, bitmap.height]
  );
  return tex;
}

export async function createSlideMount3DRenderer(
  canvas: HTMLCanvasElement,
  opts: {
    device?: GPUDevice | null;
    stockId: StockId;
    frameNumber: string;
    isPortrait: boolean;
  }
): Promise<SlideMountRenderer> {
  if (typeof navigator === "undefined" || !navigator.gpu) {
    throw new Error("WebGPU unavailable");
  }
  const gpu = navigator.gpu;
  let device = opts.device ?? null;
  if (!device) {
    const adapter = await gpu.requestAdapter();
    if (!adapter) throw new Error("No WebGPU adapter");
    device = await adapter.requestDevice({ requiredFeatures: [] });
  }

  const ctx = canvas.getContext("webgpu");
  if (!ctx) throw new Error("WebGPU canvas context unavailable");

  // Detect Tier 1 OLED EDR (`rgba16float` + `display-p3-linear` + extended toneMapping)
  let isExtendedEdr = false;
  let canvasFormat: GPUTextureFormat = gpu.getPreferredCanvasFormat();
  try {
    ctx.configure({
      device,
      format: "rgba16float",
      colorSpace: "display-p3-linear",
      alphaMode: "premultiplied",
      toneMapping: { mode: "extended" },
    } as GPUCanvasConfiguration);
    isExtendedEdr = true;
    canvasFormat = "rgba16float";
  } catch {
    ctx.configure({
      device,
      format: canvasFormat,
      alphaMode: "premultiplied",
    });
    isExtendedEdr = false;
  }

  const shaderMod = device.createShaderModule({ label: "SlideMount3D_WGSL", code: SLIDE_WGSL });
  if (typeof shaderMod.getCompilationInfo === "function") {
    const info = await shaderMod.getCompilationInfo();
    const errs = info.messages.filter((m) => m.type === "error");
    if (errs.length > 0) {
      throw new Error(
        `SlideMount3D WGSL compile error: ${errs.map((e) => e.message).join("; ")}`
      );
    }
  }
  const pipeline = await device.createRenderPipelineAsync({
    label: "SlideMount3D_PSO",
    layout: "auto",
    vertex: {
      module: shaderMod,
      entryPoint: "vs_main",
      buffers: [
        {
          arrayStride: 9 * 4,
          attributes: [
            { shaderLocation: 0, offset: 0, format: "float32x3" },
            { shaderLocation: 1, offset: 12, format: "float32x3" },
            { shaderLocation: 2, offset: 24, format: "float32x2" },
            { shaderLocation: 3, offset: 32, format: "float32" },
          ],
        },
      ],
    },
    fragment: {
      module: shaderMod,
      entryPoint: "fs_main",
      targets: [{ format: canvasFormat }],
    },
    primitive: { topology: "triangle-list", cullMode: "back" },
    depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
  });

  const geom = buildSlideMountGeometry(opts.isPortrait);
  const vbo = device.createBuffer({
    size: geom.vertices.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vbo, 0, geom.vertices.buffer, geom.vertices.byteOffset, geom.vertices.byteLength);

  const ibo = device.createBuffer({
    size: Math.ceil(geom.indices.byteLength / 4) * 4,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(ibo, 0, geom.indices.buffer, geom.indices.byteOffset, geom.indices.byteLength);

  const uniformBuf = device.createBuffer({
    size: 48 * 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const sampler = device.createSampler({
    magFilter: "linear",
    minFilter: "linear",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  });

  const skinCanvas = buildMountSkinCanvas(opts.stockId, opts.frameNumber);
  const skinBitmap = await createImageBitmap(skinCanvas);
  const skinTex = uploadBitmapTexture(device, skinBitmap);
  skinBitmap.close();

  const dummyFilm = makeDummyTexture(device, "rgba8unorm");
  const dummyGain = makeDummyTexture(device, "rgba8unorm");

  let activeFilmTex: GPUTexture = dummyFilm;
  let ownsFilmTex = false;
  let activeGainTex: GPUTexture = dummyGain;
  let ownsGainTex = false;
  let sourceKind: SlideSourceKind = "sdr";
  let sourceModeNum = 1.0;
  let gmParams: [number, number, number, number] = [0.0, 1.75, 1.0, 0.015625];
  let gmOffsetHdr = 0.015625;

  let bindGroup: GPUBindGroup | null = null;
  const rebuildBindGroup = () => {
    bindGroup = device!.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniformBuf } },
        { binding: 1, resource: activeFilmTex.createView() },
        { binding: 2, resource: activeGainTex.createView() },
        { binding: 3, resource: skinTex.createView() },
        { binding: 4, resource: sampler },
      ],
    });
  };
  rebuildBindGroup();

  let depthTex: GPUTexture | null = null;
  let canvasW = 1;
  let canvasH = 1;

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width === w && canvas.height === h && depthTex) return;
    canvas.width = w;
    canvas.height = h;
    canvasW = w;
    canvasH = h;
    depthTex?.destroy();
    depthTex = device!.createTexture({
      size: [w, h, 1],
      format: "depth24plus",
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
  };
  resize();

  const uniforms = new Float32Array(48);

  return {
    get isExtendedEdr() {
      return isExtendedEdr;
    },
    get sourceKind() {
      return sourceKind;
    },
    setLinearP3Texture(tex: GPUTexture, ownsTexture: boolean) {
      if (ownsFilmTex && activeFilmTex !== tex) activeFilmTex.destroy();
      if (ownsGainTex) {
        activeGainTex.destroy();
        ownsGainTex = false;
      }
      activeFilmTex = tex;
      ownsFilmTex = ownsTexture;
      activeGainTex = dummyGain;
      sourceKind = "linear_p3";
      sourceModeNum = 0.0;
      rebuildBindGroup();
    },
    setGainMapPayload(payload: DecodedGainMapPayload) {
      const nextFilm = uploadBitmapTexture(device!, payload.primaryBitmap);
      const nextGain = uploadBitmapTexture(device!, payload.gainmapBitmap);
      if (ownsFilmTex) activeFilmTex.destroy();
      if (ownsGainTex) activeGainTex.destroy();
      activeFilmTex = nextFilm;
      ownsFilmTex = true;
      activeGainTex = nextGain;
      ownsGainTex = true;
      gmParams = [payload.gainMapMin, payload.gainMapMax, payload.gamma, payload.offsetSdr];
      gmOffsetHdr = payload.offsetHdr;
      sourceKind = "gainmap";
      sourceModeNum = 2.0;
      rebuildBindGroup();
    },
    setSdrBitmap(bitmap: ImageBitmap) {
      const nextFilm = uploadBitmapTexture(device!, bitmap);
      if (ownsFilmTex) activeFilmTex.destroy();
      if (ownsGainTex) {
        activeGainTex.destroy();
        ownsGainTex = false;
      }
      activeFilmTex = nextFilm;
      ownsFilmTex = true;
      activeGainTex = dummyGain;
      sourceKind = "sdr";
      sourceModeNum = 1.0;
      rebuildBindGroup();
    },
    render(state: SlideMountRenderState) {
      if (!depthTex || !bindGroup) return;
      const aspect = canvasW / Math.max(1, canvasH);
      const camZ = aspect < 0.85 ? 2.15 : 1.78;
      const proj = mat4Perspective((40 * Math.PI) / 180, aspect, 0.1, 12.0);
      const view = mat4Translate(0, 0, -camZ);
      const model = mat4Multiply(mat4RotateY(state.yawRad), mat4RotateX(state.pitchRad));
      const mvp = mat4Multiply(proj, mat4Multiply(view, model));

      uniforms.set(mvp, 0);
      uniforms.set(model, 16);
      uniforms[32] = 0;
      uniforms[33] = 0;
      uniforms[34] = camZ;
      uniforms[35] = state.backlightMode === "sunlight" ? 1.0 : 0.0;
      uniforms[36] = state.yawRad;
      uniforms[37] = state.pitchRad;
      uniforms[38] = sourceModeNum;
      uniforms[39] = isExtendedEdr ? 1.0 : 0.0;
      uniforms[40] = gmParams[0];
      uniforms[41] = gmParams[1];
      uniforms[42] = gmParams[2];
      uniforms[43] = gmParams[3];
      uniforms[44] = gmOffsetHdr;
      uniforms[45] = state.hdrWeight ?? 1.0;
      uniforms[46] = opts.isPortrait ? 1.0 : 0.0;
      uniforms[47] = 0;
      device!.queue.writeBuffer(uniformBuf, 0, uniforms);

      const enc = device!.createCommandEncoder({ label: "SlideMount3D_Frame" });
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: ctx.getCurrentTexture().createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
          },
        ],
        depthStencilAttachment: {
          view: depthTex.createView(),
          depthLoadOp: "clear",
          depthStoreOp: "store",
          depthClearValue: 1.0,
        },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.setVertexBuffer(0, vbo);
      pass.setIndexBuffer(ibo, "uint16");
      pass.drawIndexed(geom.indices.length);
      pass.end();
      device!.queue.submit([enc.finish()]);
    },
    resize,
    destroy() {
      if (ownsFilmTex) activeFilmTex.destroy();
      if (ownsGainTex) activeGainTex.destroy();
      dummyFilm.destroy();
      dummyGain.destroy();
      skinTex.destroy();
      depthTex?.destroy();
      vbo.destroy();
      ibo.destroy();
      uniformBuf.destroy();
    },
  };
}
