/**
 * Pure-browser `FLP1`/`FLP2`/`FLP3`/`FLP4` (Film Lab Linear Proxy v1..v4) codec (ADR-049 / ADR-054 / ADR-058).
 *   - FLP1: 32-byte LE header `<4sHHBBHf16s` + packed uint16 LE linear sRGB pixels.
 *   - FLP2: 64-byte LE header `<4sHHBBHf9f12s` + packed uint16 LE linear sRGB + 3x3 `as_shot_to_daylight`.
 *   - FLP3: 64-byte LE header `<4sHHBBHf9f12s` + packed uint16 LE linear Rec.2020 pixels.
 *   - FLP4: 64-byte LE header `<4sHHBBHf9f12s` + 10-bit Log (K=1023) Rec.2020 + RCT + MED 2D delta + split-escape.
 */

export type Matrix3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

export const FLP1_HEADER_SIZE = 32;
export const FLP2_HEADER_SIZE = 64;
export const FLP3_HEADER_SIZE = 64;
export const FLP4_HEADER_SIZE = 64;
export const FLP1_FLAG_MONOCHROME = 0x0001;
export const FLP2_FLAG_HAS_DAYLIGHT_MATRIX = 0x0002;
export const FLP3_FLAG_REC2020 = 0x0004;
export const FLP4_FLAG_LOG10_RCT = 0x0008;

export interface DecodedFlp1 {
  width: number;
  height: number;
  channels: number;
  isMonochrome: boolean;
  asShotKelvin: number;
  formatVersion: 1 | 2 | 3 | 4;
  asShotToDaylight: Matrix3 | null;
  pixelsF32: Float32Array;
}

const flp4LutCache = new Map<number, Float32Array>();

function getFlp4Lut(logK: number): Float32Array {
  const cached = flp4LutCache.get(logK);
  if (cached) return cached;
  const lut = new Float32Array(1024);
  const logScale = Math.log2(1.0 + logK);
  for (let i = 0; i < 1024; i += 1) {
    lut[i] = (Math.pow(2.0, (i / 1023.0) * logScale) - 1.0) / logK;
  }
  lut[0] = 0.0;
  lut[1023] = 1.0;
  flp4LutCache.set(logK, lut);
  return lut;
}

function decodeFlp4Plane(
  raw: Uint8Array,
  view: DataView,
  offset: number,
  width: number,
  height: number
): { plane: Int32Array; nextOffset: number } {
  const n = width * height;
  const escCnt = view.getUint32(offset, true);
  const mainStart = offset + 4;
  const escStart = mainStart + n;
  const escEnd = escStart + escCnt * 2;
  if (escEnd > raw.byteLength) {
    throw new Error("FLP4 plane truncated.");
  }
  const plane = new Int32Array(n);
  let escOff = escStart;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const upRow = row - width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const mv = raw[mainStart + idx];
      let d: number;
      if (mv === 0) {
        d = view.getInt16(escOff, true);
        escOff += 2;
      } else {
        d = mv - 128;
      }
      const a = x > 0 ? plane[idx - 1] : 0;
      const b = y > 0 ? plane[upRow + x] : 0;
      const c = x > 0 && y > 0 ? plane[upRow + x - 1] : 0;
      const mn = a < b ? a : b;
      const mx = a < b ? b : a;
      const pred = c >= mx ? mn : c <= mn ? mx : a + b - c;
      plane[idx] = pred + d;
    }
  }
  return { plane, nextOffset: escEnd };
}

function isGzipBuffer(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

async function gunzipBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream('gzip') unavailable in this browser.");
  }
  const stream = new Blob([compressed as unknown as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export async function decodeFlp1(buffer: ArrayBuffer): Promise<DecodedFlp1> {
  const incoming = new Uint8Array(buffer);
  const raw = isGzipBuffer(incoming) ? await gunzipBytes(incoming) : incoming;
  if (raw.byteLength < FLP1_HEADER_SIZE) {
    throw new Error("FLP payload shorter than 32-byte header.");
  }

  const magic = String.fromCharCode(raw[0], raw[1], raw[2], raw[3]);
  let headerSize = FLP1_HEADER_SIZE;
  let formatVersion: 1 | 2 | 3 | 4 = 1;
  if (magic === "FLP1") {
    headerSize = FLP1_HEADER_SIZE;
    formatVersion = 1;
  } else if (magic === "FLP2") {
    if (raw.byteLength < FLP2_HEADER_SIZE) {
      throw new Error("FLP2 payload shorter than 64-byte header.");
    }
    headerSize = FLP2_HEADER_SIZE;
    formatVersion = 2;
  } else if (magic === "FLP3") {
    if (raw.byteLength < FLP3_HEADER_SIZE) {
      throw new Error("FLP3 payload shorter than 64-byte header.");
    }
    headerSize = FLP3_HEADER_SIZE;
    formatVersion = 3;
  } else if (magic === "FLP4") {
    if (raw.byteLength < FLP4_HEADER_SIZE) {
      throw new Error("FLP4 payload shorter than 64-byte header.");
    }
    headerSize = FLP4_HEADER_SIZE;
    formatVersion = 4;
  } else {
    throw new Error(`Invalid FLP magic header: ${magic}`);
  }

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const width = view.getUint16(4, true);
  const height = view.getUint16(6, true);
  const channels = view.getUint8(8);
  const bitDepth = view.getUint8(9);
  const flags = view.getUint16(10, true);
  const asShotKelvin = view.getFloat32(12, true);

  let asShotToDaylight: Matrix3 | null = null;
  if (
    (formatVersion === 2 || formatVersion === 3 || formatVersion === 4) &&
    (flags & FLP2_FLAG_HAS_DAYLIGHT_MATRIX) !== 0
  ) {
    const vals: number[] = [];
    for (let i = 0; i < 9; i += 1) {
      vals.push(view.getFloat32(16 + i * 4, true));
    }
    if (!vals.every((v) => Number.isFinite(v))) {
      throw new Error("FLP daylight matrix contains non-finite values.");
    }
    asShotToDaylight = [
      [vals[0], vals[1], vals[2]],
      [vals[3], vals[4], vals[5]],
      [vals[6], vals[7], vals[8]],
    ];
  }

  if (channels !== 1 && channels !== 3) {
    throw new Error(`Unsupported FLP channel count: ${channels}`);
  }

  if (formatVersion === 4) {
    if (bitDepth !== 10) {
      throw new Error(`Unsupported FLP4 bit depth: ${bitDepth}`);
    }
    const rawLogK = view.getFloat32(52, true);
    const logK = Number.isFinite(rawLogK) && rawLogK > 0 ? rawLogK : 1023.0;
    const lut = getFlp4Lut(logK);
    const count = width * height;
    const pixelsF32 = new Float32Array(count * channels);
    if (channels === 3) {
      const pY = decodeFlp4Plane(raw, view, headerSize, width, height);
      const pU = decodeFlp4Plane(raw, view, pY.nextOffset, width, height);
      const pV = decodeFlp4Plane(raw, view, pU.nextOffset, width, height);
      const Y = pY.plane;
      const U = pU.plane;
      const V = pV.plane;
      for (let i = 0; i < count; i += 1) {
        const y = Y[i];
        const u = U[i];
        const v = V[i];
        let g = y - ((u + v) >> 2);
        let r = v + g;
        let b = u + g;
        if (r < 0) r = 0;
        else if (r > 1023) r = 1023;
        if (g < 0) g = 0;
        else if (g > 1023) g = 1023;
        if (b < 0) b = 0;
        else if (b > 1023) b = 1023;
        const o = i * 3;
        pixelsF32[o] = lut[r];
        pixelsF32[o + 1] = lut[g];
        pixelsF32[o + 2] = lut[b];
      }
    } else {
      const pY = decodeFlp4Plane(raw, view, headerSize, width, height);
      const Y = pY.plane;
      for (let i = 0; i < count; i += 1) {
        let y = Y[i];
        if (y < 0) y = 0;
        else if (y > 1023) y = 1023;
        pixelsF32[i] = lut[y];
      }
    }
    return {
      width,
      height,
      channels,
      isMonochrome: (flags & FLP1_FLAG_MONOCHROME) !== 0,
      asShotKelvin: Number.isFinite(asShotKelvin) && asShotKelvin > 0 ? asShotKelvin : 5500.0,
      formatVersion,
      asShotToDaylight,
      pixelsF32,
    };
  }

  if (bitDepth !== 16) {
    throw new Error(`Unsupported FLP bit depth: ${bitDepth}`);
  }

  const sampleCount = width * height * channels;
  const expectedBytes = sampleCount * 2;
  const pixelBytes = raw.byteLength - headerSize;
  if (pixelBytes !== expectedBytes) {
    throw new Error(`FLP pixel size mismatch: got ${pixelBytes}, expected ${expectedBytes}`);
  }

  const inv = 1.0 / 65535.0;
  const pixelsF32 = new Float32Array(sampleCount);
  let off = headerSize;
  for (let i = 0; i < sampleCount; i += 1) {
    pixelsF32[i] = view.getUint16(off, true) * inv;
    off += 2;
  }

  return {
    width,
    height,
    channels,
    isMonochrome: (flags & FLP1_FLAG_MONOCHROME) !== 0,
    asShotKelvin: Number.isFinite(asShotKelvin) && asShotKelvin > 0 ? asShotKelvin : 5500.0,
    formatVersion,
    asShotToDaylight,
    pixelsF32,
  };
}

/**
 * Convert any decoded FLP1/FLP2 (linear sRGB) or FLP3 (linear Rec.2020) buffer into
 * packed linear Rec.2020 RGBA32F suitable for `vogel_set_input_rgba32f`.
 */
export function flpToRec2020Rgba32f(decoded: DecodedFlp1): Float32Array {
  const { width, height, channels, formatVersion, pixelsF32 } = decoded;
  const count = width * height;
  const out = new Float32Array(count * 4);
  const isRec2020 = formatVersion === 3 || formatVersion === 4;

  if (channels === 1) {
    for (let i = 0; i < count; i += 1) {
      const y = pixelsF32[i];
      const o = i * 4;
      out[o] = y;
      out[o + 1] = y;
      out[o + 2] = y;
      out[o + 3] = 1.0;
    }
    return out;
  }

  if (isRec2020) {
    for (let i = 0; i < count; i += 1) {
      const s = i * 3;
      const o = i * 4;
      out[o] = pixelsF32[s];
      out[o + 1] = pixelsF32[s + 1];
      out[o + 2] = pixelsF32[s + 2];
      out[o + 3] = 1.0;
    }
    return out;
  }

  // Exact D65 linear sRGB -> linear Rec.2020 transform
  for (let i = 0; i < count; i += 1) {
    const s = i * 3;
    const o = i * 4;
    const r = pixelsF32[s];
    const g = pixelsF32[s + 1];
    const b = pixelsF32[s + 2];
    out[o] = Math.max(0.0, 0.627404 * r + 0.329282 * g + 0.0433136 * b);
    out[o + 1] = Math.max(0.0, 0.069097 * r + 0.91954 * g + 0.0113612 * b);
    out[o + 2] = Math.max(0.0, 0.0163916 * r + 0.0880132 * g + 0.895595 * b);
    out[o + 3] = 1.0;
  }
  return out;
}

export function encodeFlp1Raw(
  width: number,
  height: number,
  pixelsU16: Uint16Array,
  options?: {
    asShotKelvin?: number;
    isMonochrome?: boolean;
    channels?: 1 | 3;
    asShotToDaylight?: Matrix3 | null;
  }
): ArrayBuffer {
  const channels = options?.channels ?? 3;
  const expectedSamples = width * height * channels;
  if (pixelsU16.length !== expectedSamples) {
    throw new Error(
      `FLP encode sample mismatch: got ${pixelsU16.length}, expected ${expectedSamples}`
    );
  }
  const hasMatrix = Boolean(options?.asShotToDaylight);
  const headerSize = hasMatrix ? FLP2_HEADER_SIZE : FLP1_HEADER_SIZE;
  const buf = new ArrayBuffer(headerSize + expectedSamples * 2);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  bytes[0] = 0x46; // F
  bytes[1] = 0x4c; // L
  bytes[2] = 0x50; // P
  bytes[3] = hasMatrix ? 0x32 : 0x31; // 2 or 1
  view.setUint16(4, width, true);
  view.setUint16(6, height, true);
  view.setUint8(8, channels);
  view.setUint8(9, 16);
  const flags =
    (options?.isMonochrome ? FLP1_FLAG_MONOCHROME : 0) |
    (hasMatrix ? FLP2_FLAG_HAS_DAYLIGHT_MATRIX : 0);
  view.setUint16(10, flags, true);
  view.setFloat32(12, options?.asShotKelvin ?? 5500.0, true);
  if (hasMatrix && options?.asShotToDaylight) {
    const m = options.asShotToDaylight;
    const flat = [
      m[0][0], m[0][1], m[0][2],
      m[1][0], m[1][1], m[1][2],
      m[2][0], m[2][1], m[2][2],
    ];
    for (let i = 0; i < 9; i += 1) {
      view.setFloat32(16 + i * 4, flat[i], true);
    }
  }

  let off = headerSize;
  for (let i = 0; i < expectedSamples; i += 1) {
    view.setUint16(off, pixelsU16[i], true);
    off += 2;
  }
  return buf;
}
