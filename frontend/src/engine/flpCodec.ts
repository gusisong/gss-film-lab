/**
 * Pure-browser `FLP1` (Film Lab Linear Proxy v1) codec (ADR-049 Path A).
 * Matches `backend/app/services/linear_proxy.py`:
 *   32-byte little-endian header `<4sHHBBHf16s` + packed uint16 LE linear sRGB pixels.
 */

export const FLP1_HEADER_SIZE = 32;
export const FLP1_FLAG_MONOCHROME = 0x0001;

export interface DecodedFlp1 {
  width: number;
  height: number;
  channels: number;
  isMonochrome: boolean;
  asShotKelvin: number;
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
    throw new Error("FLP1 payload shorter than 32-byte header.");
  }

  const magic = String.fromCharCode(raw[0], raw[1], raw[2], raw[3]);
  if (magic !== "FLP1") {
    throw new Error(`Invalid FLP1 magic header: ${magic}`);
  }

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const width = view.getUint16(4, true);
  const height = view.getUint16(6, true);
  const channels = view.getUint8(8);
  const bitDepth = view.getUint8(9);
  const flags = view.getUint16(10, true);
  const asShotKelvin = view.getFloat32(12, true);

  if (bitDepth !== 16) {
    throw new Error(`Unsupported FLP1 bit depth: ${bitDepth}`);
  }
  if (channels !== 1 && channels !== 3) {
    throw new Error(`Unsupported FLP1 channel count: ${channels}`);
  }

  const sampleCount = width * height * channels;
  const expectedBytes = sampleCount * 2;
  const pixelBytes = raw.byteLength - FLP1_HEADER_SIZE;
  if (pixelBytes !== expectedBytes) {
    throw new Error(`FLP1 pixel size mismatch: got ${pixelBytes}, expected ${expectedBytes}`);
  }

  const inv = 1.0 / 65535.0;
  const pixelsF32 = new Float32Array(sampleCount);
  let off = FLP1_HEADER_SIZE;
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
    pixelsF32,
  };
}

export function encodeFlp1Raw(
  width: number,
  height: number,
  pixelsU16: Uint16Array,
  options?: { asShotKelvin?: number; isMonochrome?: boolean; channels?: 1 | 3 }
): ArrayBuffer {
  const channels = options?.channels ?? 3;
  const expectedSamples = width * height * channels;
  if (pixelsU16.length !== expectedSamples) {
    throw new Error(
      `FLP1 encode sample mismatch: got ${pixelsU16.length}, expected ${expectedSamples}`
    );
  }
  const buf = new ArrayBuffer(FLP1_HEADER_SIZE + expectedSamples * 2);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  bytes[0] = 0x46; // F
  bytes[1] = 0x4c; // L
  bytes[2] = 0x50; // P
  bytes[3] = 0x31; // 1
  view.setUint16(4, width, true);
  view.setUint16(6, height, true);
  view.setUint8(8, channels);
  view.setUint8(9, 16);
  view.setUint16(10, options?.isMonochrome ? FLP1_FLAG_MONOCHROME : 0, true);
  view.setFloat32(12, options?.asShotKelvin ?? 5500.0, true);

  let off = FLP1_HEADER_SIZE;
  for (let i = 0; i < expectedSamples; i += 1) {
    view.setUint16(off, pixelsU16[i], true);
    off += 2;
  }
  return buf;
}
