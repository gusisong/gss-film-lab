/**
 * Exact CAT02 white-balance matrix port of `negs/crates/spektrafilm-io/src/white_balance.rs`
 * plus Mired shift logic from `modal_worker/pipeline.py` (ADR-049 Path A).
 *
 * Applied on the client in <0.5 ms to the single As-Shot linear sRGB proxy before
 * calling `engine.loadDecoded()`, avoiding duplicate per-WB proxies on mac-server.
 */

export type Matrix3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

export interface RawWhiteBalanceSpec {
  mode: "as_shot" | "daylight" | "tungsten" | "custom";
  temperature: number;
  tint: number;
}

const IDENTITY: Matrix3 = [
  [1.0, 0.0, 0.0],
  [0.0, 1.0, 0.0],
  [0.0, 0.0, 1.0],
];

const CAT02: Matrix3 = [
  [0.7328, 0.4296, -0.1624],
  [-0.7036, 1.6975, 0.0061],
  [0.003, 0.0136, 0.9834],
];

const SRGB_TO_XYZ: Matrix3 = [
  [0.4124, 0.3576, 0.1805],
  [0.2126, 0.7152, 0.0722],
  [0.0193, 0.1192, 0.9505],
];

const ACES_TO_XYZ: Matrix3 = [
  [0.9525523959, 0.0, 0.0000936786],
  [0.3439664498, 0.7281660966, -0.0721325464],
  [0.0, 0.0, 1.0088251844],
];

function mv(m: Matrix3, v: [number, number, number]): [number, number, number] {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

function mm(a: Matrix3, b: Matrix3): Matrix3 {
  const out: Matrix3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return out;
}

function inverse3(m: Matrix3): Matrix3 {
  const c: Matrix3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      c[i][j] =
        m[(i + 1) % 3][(j + 1) % 3] * m[(i + 2) % 3][(j + 2) % 3] -
        m[(i + 1) % 3][(j + 2) % 3] * m[(i + 2) % 3][(j + 1) % 3];
    }
  }
  const det = m[0][0] * c[0][0] + m[0][1] * c[0][1] + m[0][2] * c[0][2];
  return [
    [c[0][0] / det, c[1][0] / det, c[2][0] / det],
    [c[0][1] / det, c[1][1] / det, c[2][1] / det],
    [c[0][2] / det, c[1][2] / det, c[2][2] / det],
  ];
}

/** CIE daylight locus >= 4000 K; Kang 2002 Planckian locus below (matches negs Rust impl). */
export function whitepoint(t: number): [number, number, number] {
  let x: number;
  if (t >= 4000.0) {
    if (t <= 7000.0) {
      x = -4.607e9 / (t * t * t) + 2.9678e6 / (t * t) + 99.11 / t + 0.244063;
    } else {
      x = -2.0064e9 / (t * t * t) + 1.9018e6 / (t * t) + 247.48 / t + 0.23704;
    }
  } else {
    x = -0.2661239e9 / (t * t * t) - 0.2343589e6 / (t * t) + 0.8776956e3 / t + 0.17991;
  }
  let y: number;
  if (t >= 4000.0) {
    y = -3.0 * x * x + 2.87 * x - 0.275;
  } else if (t <= 2222.0) {
    y = -1.1063814 * (x * x * x) - 1.3481102 * (x * x) + 2.18555832 * x - 0.20219683;
  } else {
    y = -0.9549476 * (x * x * x) - 1.37418593 * (x * x) + 2.09137015 * x - 0.16748867;
  }
  return [x / y, 1.0, (1.0 - x - y) / y];
}

function adaptation(
  source: [number, number, number],
  target: [number, number, number]
): Matrix3 {
  if (source[0] === target[0] && source[1] === target[1] && source[2] === target[2]) {
    return IDENTITY;
  }
  const s = mv(CAT02, source);
  const t = mv(CAT02, target);
  const scale: Matrix3 = [
    [t[0] / s[0], 0, 0],
    [0, t[1] / s[1], 0],
    [0, 0, t[2] / s[2]],
  ];
  return mm(inverse3(CAT02), mm(scale, CAT02));
}

export function adjustmentMatrix(temperature: number, tint = 1.0): Matrix3 {
  if (temperature === 6504.0 && tint === 1.0) {
    return IDENTITY;
  }
  const temperatureAdjust = adaptation(whitepoint(temperature), whitepoint(6504.0));
  const d65: [number, number, number] = [
    0.3127 / 0.329,
    1.0,
    (1.0 - 0.3127 - 0.329) / 0.329,
  ];
  const d60: [number, number, number] = [
    0.32168 / 0.33767,
    1.0,
    (1.0 - 0.32168 - 0.33767) / 0.33767,
  ];
  const toAcesXyz = adaptation(d65, d60);
  const tintScale: Matrix3 = [
    [1, 0, 0],
    [0, tint, 0],
    [0, 0, 1],
  ];
  const tintXyz = mm(ACES_TO_XYZ, mm(tintScale, inverse3(ACES_TO_XYZ)));
  return mm(
    inverse3(SRGB_TO_XYZ),
    mm(
      inverse3(toAcesXyz),
      mm(tintXyz, mm(temperatureAdjust, mm(toAcesXyz, SRGB_TO_XYZ)))
    )
  );
}

/** Exact port of `apply_mired_shift` from `modal_worker/pipeline.py`. */
export function applyMiredShift(
  baseKelvin: number,
  miredDelta: number,
  minK = 1800.0,
  maxK = 25000.0
): number {
  const clampedBase = Math.max(minK, Math.min(maxK, baseKelvin));
  if (Math.abs(miredDelta) < 1e-6) {
    return Math.round(clampedBase * 10) / 10;
  }
  const baseMired = 1_000_000.0 / clampedBase;
  const targetMired = Math.max(
    1_000_000.0 / maxK,
    Math.min(1_000_000.0 / minK, baseMired + miredDelta)
  );
  return Math.round((1_000_000.0 / targetMired) * 10) / 10;
}

export function resolveEffectiveWb(wb: RawWhiteBalanceSpec): [number, number] | null {
  if (wb.mode === "as_shot" || wb.mode === "daylight") return null;
  if (wb.mode === "tungsten") return [2850.0, 1.0];
  if (wb.temperature === 6504.0 && wb.tint === 1.0) return null;
  return [wb.temperature, wb.tint];
}

export interface WbComposeOptions {
  asShotKelvin?: number;
  asShotToDaylight?: Matrix3 | null;
}

/**
 * Compose the exact single-pass 3x3 linear sRGB transform matching upstream `noahhaasis/negs`:
 *   - `as_shot`: identity passthrough (`null`).
 *   - `daylight` / `tungsten` / `custom`: Step 1 (`as_shot -> daylight`) via exact `FLP2` camera
 *     calibration matrix (or legacy `FLP1` CAT02 fallback from `asShotKelvin`), followed by
 *     Step 2 (`adjustmentMatrix(temp, tint)`).
 */
export function composeWbMatrix(
  wb: RawWhiteBalanceSpec,
  options?: WbComposeOptions
): Matrix3 | null {
  if (wb.mode === "as_shot") return null;

  let asToDay: Matrix3;
  if (options?.asShotToDaylight) {
    asToDay = options.asShotToDaylight;
  } else {
    const rawK = options?.asShotKelvin;
    const baseK = rawK !== undefined && Number.isFinite(rawK) && rawK > 0 ? rawK : 5500.0;
    // Exact inverse of adapting baseK -> 6504K in the same ACES/sRGB basis.
    asToDay = inverse3(adjustmentMatrix(baseK, 1.0));
  }

  let finishAdj: Matrix3;
  if (wb.mode === "daylight") {
    finishAdj = IDENTITY;
  } else if (wb.mode === "tungsten") {
    finishAdj = adjustmentMatrix(2850.0, 1.0);
  } else {
    finishAdj = adjustmentMatrix(wb.temperature, wb.tint);
  }
  return mm(finishAdj, asToDay);
}

/**
 * Returns a new Float32Array with the composed white balance matrix applied to As-Shot linear sRGB.
 * When no adjustment is required (or image is monochrome), returns the input buffer directly.
 */
export function applyWbMatrixToLinearRgb(
  src: Float32Array,
  wb: RawWhiteBalanceSpec,
  isMonochrome = false,
  options?: WbComposeOptions
): Float32Array {
  if (isMonochrome) return src;
  const m = composeWbMatrix(wb, options);
  if (!m) return src;
  const out = new Float32Array(src.length);
  const m00 = m[0][0], m01 = m[0][1], m02 = m[0][2];
  const m10 = m[1][0], m11 = m[1][1], m12 = m[1][2];
  const m20 = m[2][0], m21 = m[2][1], m22 = m[2][2];

  for (let i = 0; i < src.length; i += 3) {
    const r = src[i];
    const g = src[i + 1];
    const b = src[i + 2];
    const or = m00 * r + m01 * g + m02 * b;
    const og = m10 * r + m11 * g + m12 * b;
    const ob = m20 * r + m21 * g + m22 * b;
    out[i] = or > 0 ? or : 0;
    out[i + 1] = og > 0 ? og : 0;
    out[i + 2] = ob > 0 ? ob : 0;
  }
  return out;
}
