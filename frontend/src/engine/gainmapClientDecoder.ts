/**
 * Pure-TypeScript ISO 21496-1 / Ultra HDR Gain Map JPEG slicer and decoder
 * for WebGPU 3D Slide Mount reconstruction (zero external dependencies).
 */

export interface DecodedGainMapPayload {
  primaryBitmap: ImageBitmap;
  gainmapBitmap: ImageBitmap;
  gainMapMin: number;
  gainMapMax: number;
  gamma: number;
  offsetSdr: number;
  offsetHdr: number;
  hdrCapacityMax: number;
}

const XMP_PREFIX = "http://ns.adobe.com/xap/1.0/\0";
const MPF_PREFIX = "MPF\0";

function asciiMatches(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function readU16BE(bytes: Uint8Array, off: number): number {
  return (bytes[off] << 8) | bytes[off + 1];
}

function readU32(bytes: Uint8Array, off: number, littleEndian: boolean): number {
  if (littleEndian) {
    return (
      (bytes[off] |
        (bytes[off + 1] << 8) |
        (bytes[off + 2] << 16) |
        (bytes[off + 3] << 24)) >>>
      0
    );
  }
  return (
    ((bytes[off] << 24) |
      (bytes[off + 1] << 16) |
      (bytes[off + 2] << 8) |
      bytes[off + 3]) >>>
    0
  );
}

function readU16(bytes: Uint8Array, off: number, littleEndian: boolean): number {
  if (littleEndian) return bytes[off] | (bytes[off + 1] << 8);
  return (bytes[off] << 8) | bytes[off + 1];
}

function parseMpfSecondaryRange(
  bytes: Uint8Array,
  payloadStart: number,
  payloadLen: number
): [number, number] | null {
  if (payloadLen < 16 || !asciiMatches(bytes, payloadStart, MPF_PREFIX)) return null;
  const tiffOff = payloadStart + 4;
  const isLE = bytes[tiffOff] === 0x49 && bytes[tiffOff + 1] === 0x49;
  const isBE = bytes[tiffOff] === 0x4d && bytes[tiffOff + 1] === 0x4d;
  if (!isLE && !isBE) return null;
  if (readU16(bytes, tiffOff + 2, isLE) !== 42) return null;
  const ifdOff = readU32(bytes, tiffOff + 4, isLE);
  const absIfd = tiffOff + ifdOff;
  if (absIfd + 2 > bytes.length) return null;

  const entryCount = readU16(bytes, absIfd, isLE);
  let numImages = 0;
  let mpEntryRelOff: number | null = null;
  for (let i = 0; i < entryCount; i += 1) {
    const base = absIfd + 2 + i * 12;
    if (base + 12 > bytes.length) break;
    const tag = readU16(bytes, base, isLE);
    const typ = readU16(bytes, base + 2, isLE);
    const count = readU32(bytes, base + 4, isLE);
    const valOff = readU32(bytes, base + 8, isLE);
    if (tag === 0xb001) {
      numImages = typ === 3 && !isLE ? readU16(bytes, base + 8, false) : valOff;
    } else if (tag === 0xb002 && count >= 32) {
      mpEntryRelOff = valOff;
    }
  }
  if (numImages < 2 || mpEntryRelOff === null) return null;

  const secondEntry = tiffOff + mpEntryRelOff + 16;
  if (secondEntry + 16 > bytes.length) return null;
  const gmSize = readU32(bytes, secondEntry + 4, isLE);
  const gmOffset = readU32(bytes, secondEntry + 8, isLE);
  if (gmSize <= 0 || gmOffset <= 0) return null;

  const absStart = tiffOff + gmOffset;
  const absEnd = absStart + gmSize;
  if (absStart > 0 && absEnd <= bytes.length) {
    return [absStart, absEnd];
  }
  return null;
}

function findSecondSoi(bytes: Uint8Array): number | null {
  for (let i = 2; i < bytes.length - 3; i += 1) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
      for (let j = i + 2; j < bytes.length - 1; j += 1) {
        if (bytes[j] === 0xff && bytes[j + 1] === 0xd8) {
          return j;
        }
      }
      return null;
    }
  }
  return null;
}

function parseXmpFloat(xml: string, key: string): number | null {
  const attrRe = new RegExp(`hdrgm:${key}="([^"]+)"`);
  const attrMatch = attrRe.exec(xml);
  if (attrMatch) {
    const val = Number.parseFloat(attrMatch[1].trim().split(/\s+/)[0]);
    if (Number.isFinite(val)) return val;
  }
  const elemRe = new RegExp(`<hdrgm:${key}[^>]*>\\s*([^<]+?)\\s*</hdrgm:${key}>`);
  const elemMatch = elemRe.exec(xml);
  if (elemMatch) {
    const inner = elemMatch[1].trim();
    const liMatch = /<rdf:li[^>]*>\s*([^<]+?)\s*<\/rdf:li>/.exec(inner);
    const val = Number.parseFloat((liMatch ? liMatch[1] : inner).trim().split(/\s+/)[0]);
    if (Number.isFinite(val)) return val;
  }
  return null;
}

function extractHdrXmpTexts(bytes: Uint8Array, startOffset: number): string[] {
  const texts: string[] = [];
  if (startOffset + 4 > bytes.length || bytes[startOffset] !== 0xff || bytes[startOffset + 1] !== 0xd8) {
    return texts;
  }
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let pos = startOffset + 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) break;
    while (pos < bytes.length && bytes[pos] === 0xff) pos += 1;
    if (pos >= bytes.length) break;
    const marker = bytes[pos];
    pos += 1;
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 2 > bytes.length) break;
    const segLen = readU16BE(bytes, pos);
    if (segLen < 2 || pos + segLen > bytes.length) break;
    const payloadStart = pos + 2;
    const payloadEnd = pos + segLen;
    if (marker === 0xe1 && asciiMatches(bytes, payloadStart, XMP_PREFIX)) {
      const xml = decoder.decode(bytes.subarray(payloadStart + XMP_PREFIX.length, payloadEnd));
      if (xml.includes("hdrgm") || xml.includes("GContainer") || xml.includes("GainMap")) {
        texts.push(xml);
      }
    }
    pos = payloadEnd;
  }
  return texts;
}

export async function decodeGainMapJpeg(
  buffer: ArrayBuffer
): Promise<DecodedGainMapPayload | null> {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 8 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

  let hasHdrMarker = false;
  let mpfRange: [number, number] | null = null;
  let pos = 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) break;
    while (pos < bytes.length && bytes[pos] === 0xff) pos += 1;
    if (pos >= bytes.length) break;
    const marker = bytes[pos];
    pos += 1;
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 2 > bytes.length) break;
    const segLen = readU16BE(bytes, pos);
    if (segLen < 2 || pos + segLen > bytes.length) break;
    const payloadStart = pos + 2;
    const payloadLen = segLen - 2;
    if (marker === 0xe2 && asciiMatches(bytes, payloadStart, MPF_PREFIX)) {
      mpfRange = parseMpfSecondaryRange(bytes, payloadStart, payloadLen);
    } else if (marker === 0xe2 && asciiMatches(bytes, payloadStart, "urn:iso:std:iso:ts:21496\0")) {
      hasHdrMarker = true;
    } else if (marker === 0xe1 && asciiMatches(bytes, payloadStart, XMP_PREFIX)) {
      const snippet = new TextDecoder("utf-8", { fatal: false }).decode(
        bytes.subarray(payloadStart + XMP_PREFIX.length, pos + segLen)
      );
      if (snippet.includes("hdrgm") || snippet.includes("GContainer") || snippet.includes("GainMap")) {
        hasHdrMarker = true;
      }
    }
    pos += segLen;
  }

  if (!hasHdrMarker) return null;
  const secRange: [number, number] | null =
    mpfRange ??
    (() => {
      const soi = findSecondSoi(bytes);
      return soi !== null ? [soi, bytes.length] : null;
    })();
  if (!secRange) return null;

  const [secStart, secEnd] = secRange;
  if (secStart <= 4 || secEnd <= secStart + 4) return null;
  if (bytes[secStart] !== 0xff || bytes[secStart + 1] !== 0xd8) return null;

  const xmpTexts = [...extractHdrXmpTexts(bytes, secStart), ...extractHdrXmpTexts(bytes, 0)];
  let gainMapMin = 0.0;
  let gainMapMax = 1.75;
  let gamma = 1.0;
  let offsetSdr = 0.015625;
  let offsetHdr = 0.015625;
  let hdrCapacityMax = 1.75;

  for (const xml of xmpTexts) {
    const parsedMax = parseXmpFloat(xml, "GainMapMax");
    if (parsedMax !== null) {
      gainMapMax = parsedMax;
      gainMapMin = parseXmpFloat(xml, "GainMapMin") ?? 0.0;
      const g = parseXmpFloat(xml, "Gamma");
      gamma = g !== null && g > 0 ? g : 1.0;
      offsetSdr = parseXmpFloat(xml, "OffsetSDR") ?? 0.015625;
      offsetHdr = parseXmpFloat(xml, "OffsetHDR") ?? 0.015625;
      hdrCapacityMax = parseXmpFloat(xml, "HDRCapacityMax") ?? gainMapMax;
      break;
    }
  }

  const primaryBytes = bytes.slice(0, secStart);
  const gainmapBytes = bytes.slice(secStart, secEnd);
  const [primaryBitmap, gainmapBitmap] = await Promise.all([
    createImageBitmap(new Blob([primaryBytes], { type: "image/jpeg" })),
    createImageBitmap(new Blob([gainmapBytes], { type: "image/jpeg" })),
  ]);

  return {
    primaryBitmap,
    gainmapBitmap,
    gainMapMin,
    gainMapMax,
    gamma,
    offsetSdr,
    offsetHdr,
    hdrCapacityMax,
  };
}
