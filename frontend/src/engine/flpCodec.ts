/**
 * Pure-browser `FLP1`/`FLP2`/`FLP3` (Film Lab Linear Proxy v1/v2/v3) codec (ADR-049 / ADR-054 / ADR-058).
 *   - FLP1: 32-byte LE header `<4sHHBBHf16s` + packed uint16 LE linear sRGB pixels.
 *   - FLP2: 64-byte LE header `<4sHHBBHf9f12s` + packed uint16 LE linear sRGB + 3x3 `as_shot_to_daylight`.
 *   - FLP3: 64-byte LE header `<4sHHBBHf9f12s` + packed uint16 LE linear Rec.2020 pixels.
 */

export type Matrix3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

export const FLP1_HEADER_SIZE = 32;
export const FLP2_HEADER_SIZE = 64;
export const FLP3_HEADER_SIZE = 64;
export const FLP1_FLAG_MONOCHROME = 0x0001;
export const FLP2_FLAG_HAS_DAYLIGHT_MATRIX = 0x0002;
export const FLP3_FLAG_REC2020 = 0x0004;

export interface DecodedFlp1 {
  width: number;
  height: number;
  channels: number;
  isMonochrome: boolean;
  asShotKelvin: number;
  formatVersion: 1 | 2 | 3;
  asShotToDaylight: Matrix3 | null;
  pixelsF32: Float32Array;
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
  let formatVersion: 1 | 2 | 3 = 1;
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
  if ((formatVersion === 2 || formatVersion === 3) && (flags & FLP2_FLAG_HAS_DAYLIGHT_MATRIX) !== 0) {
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

  if (bitDepth !== 16) {
    throw new Error(`Unsupported FLP bit depth: ${bitDepth}`);
  }
  if (channels !== 1 && channels !== 3) {
    throw new Error(`Unsupported FLP channel count: ${channels}`);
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
  const isRec2020 = formatVersion === 3;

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
