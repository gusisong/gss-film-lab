/**
 * Client-side `PAPER` / `35MM` / `FULL` share-export compositor (ADR-049 / ADR-050).
 *
 * - Ordered source fallback chain (`[print_url, contact_url, contact_thumb_url]`)
 *   with Cache Storage first reads so Airplane Mode exports always succeed using
 *   local 1200px renders even when 24MP masters are uncached.
 * - iOS-safe 35MM SVG rasterization: strips `feTurbulence` grain filter (known
 *   WebKit canvas blank/fail trigger), inlines cached rebate font `@font-face`
 *   rules as base64 data URLs, and loads via `data:image/svg+xml;base64,...`.
 * - iOS standalone PWA share fallback returns `"needs_sheet"` when WebKit rejects
 *   async `navigator.share` or ignores `<a download>`.
 */

import { REBATE_GEOMETRY } from "../components/film/filmRebateSpec";
import { REBATE_FONT_URLS } from "../offline/offlineManager";
import { BorderMode, FrameRecord } from "../types/api";
import { isIosDevice, isStandalonePwa } from "./pushNotifications";

export const PAPER_BG_HEX = "#F6F4EE";
export const PAPER_HAIRLINE_HEX = "#E2DED5";
export const FILM_BASE_FALLBACK_HEX = "#0A0A0A";
export const DEFAULT_SHARE_MAX_LONG_EDGE = 3000;

export interface ShareExportResult {
  blob: Blob;
  filename: string;
  width: number;
  height: number;
  borderMode: BorderMode;
  elapsedMs: number;
  usedFallbackSource: boolean;
}

const REBATE_FONT_FACES: Array<{
  family: string;
  weight: string;
  url: string;
  format: string;
  mime: string;
}> = [
  {
    family: "RebateFuji",
    weight: "500",
    url: REBATE_FONT_URLS[0],
    format: "opentype",
    mime: "font/otf",
  },
  {
    family: "RebateFuji",
    weight: "600",
    url: REBATE_FONT_URLS[1],
    format: "opentype",
    mime: "font/otf",
  },
  {
    family: "RebateIlford",
    weight: "400",
    url: REBATE_FONT_URLS[2],
    format: "truetype",
    mime: "font/ttf",
  },
  {
    family: "RebateIlford",
    weight: "700",
    url: REBATE_FONT_URLS[3],
    format: "truetype",
    mime: "font/ttf",
  },
  {
    family: "RebateKodak",
    weight: "400",
    url: REBATE_FONT_URLS[2],
    format: "truetype",
    mime: "font/ttf",
  },
  {
    family: "RebateKodak",
    weight: "700",
    url: REBATE_FONT_URLS[3],
    format: "truetype",
    mime: "font/ttf",
  },
  {
    family: "RebateMono",
    weight: "400",
    url: REBATE_FONT_URLS[4],
    format: "opentype",
    mime: "font/otf",
  },
  {
    family: "RebateMono",
    weight: "500",
    url: REBATE_FONT_URLS[5],
    format: "opentype",
    mime: "font/otf",
  },
  {
    family: "RebateMono",
    weight: "600",
    url: REBATE_FONT_URLS[6],
    format: "opentype",
    mime: "font/otf",
  },
];

let cachedFontStyleCss: string | null = null;
const fontDataUriCache = new Map<string, string>();

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  return arrayBufferToBase64(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}

async function fetchWithCacheFirst(url: string): Promise<Response | null> {
  if (typeof window !== "undefined" && "caches" in window) {
    try {
      const hit = await window.caches.match(url);
      if (hit && hit.ok) return hit;
    } catch {
      // Fall through to network fetch.
    }
  }
  try {
    const res = await fetch(url, { credentials: "include" });
    return res.ok ? res : null;
  } catch {
    return null;
  }
}

async function getInlineRebateFontStyle(): Promise<string> {
  if (cachedFontStyleCss !== null) return cachedFontStyleCss;
  const rules: string[] = [];
  for (const face of REBATE_FONT_FACES) {
    let dataUri = fontDataUriCache.get(face.url);
    if (!dataUri) {
      const res = await fetchWithCacheFirst(face.url);
      if (res) {
        try {
          const ab = await res.arrayBuffer();
          dataUri = `data:${face.mime};base64,${arrayBufferToBase64(ab)}`;
          fontDataUriCache.set(face.url, dataUri);
        } catch {
          // Skip unreadable font.
        }
      }
    }
    if (dataUri) {
      rules.push(
        `@font-face{font-family:"${face.family}";src:url("${dataUri}") format("${face.format}");font-weight:${face.weight};font-style:normal;}`
      );
    }
  }
  if (rules.length > 0) {
    cachedFontStyleCss = rules.join("");
    return cachedFontStyleCss;
  }
  return "";
}

function sanitizeToken(raw: string | null | undefined, fallback: string): string {
  const clean = (raw ?? "").trim().replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return clean || fallback;
}

export function buildExportFilename(frame: FrameRecord, borderMode: BorderMode): string {
  const num = sanitizeToken(frame.frame_number, "01A");
  const stock = sanitizeToken(frame.params.stock, "film");
  if (borderMode === "paper") return `${num}_${stock}_paper.jpg`;
  if (borderMode === "35mm") return `${num}_${stock}_35mm.jpg`;
  return `${num}_${stock}.jpg`;
}

function decodeImageUrl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image for export."));
    img.src = src;
  });
}

export async function loadImageElement(url: string): Promise<HTMLImageElement> {
  if (url.startsWith("data:") || url.startsWith("blob:")) {
    return decodeImageUrl(url);
  }
  const res = await fetchWithCacheFirst(url);
  if (!res) {
    throw new Error(`Image unavailable offline: ${url}`);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  try {
    return await decodeImageUrl(objUrl);
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

export async function loadImageElementWithFallback(
  urls: Array<string | null | undefined>
): Promise<{ img: HTMLImageElement; usedIndex: number }> {
  const unique: string[] = [];
  for (const raw of urls) {
    if (raw && !unique.includes(raw)) unique.push(raw);
  }
  if (unique.length === 0) {
    throw new Error("No cached source image available for export.");
  }
  let lastErr: unknown = null;
  for (let i = 0; i < unique.length; i += 1) {
    try {
      const img = await loadImageElement(unique[i]);
      return { img, usedIndex: i };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Failed to load source image for export.");
}

export async function rasterizeSvgOverlay(
  svgEl: SVGSVGElement,
  targetW: number,
  targetH: number
): Promise<HTMLImageElement> {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("width", String(targetW));
  clone.setAttribute("height", String(targetH));

  // Strip feTurbulence grain filters (WebKit SVG->Canvas can blank/fail on turbulence).
  const grainFilterIds = new Set<string>();
  clone.querySelectorAll("filter").forEach((filterEl) => {
    if (filterEl.querySelector("feTurbulence")) {
      if (filterEl.id) grainFilterIds.add(filterEl.id);
      filterEl.remove();
    }
  });
  if (grainFilterIds.size > 0) {
    clone.querySelectorAll("[filter]").forEach((el) => {
      const attr = el.getAttribute("filter") || "";
      for (const id of grainFilterIds) {
        if (attr.includes(`#${id}`)) {
          el.remove();
          break;
        }
      }
    });
  }

  // Inline cached rebate fonts so Kodak/Fuji/Ilford/Cine typography renders offline.
  const fontCss = await getInlineRebateFontStyle();
  if (fontCss) {
    let defs = clone.querySelector("defs");
    if (!defs) {
      defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
      clone.insertBefore(defs, clone.firstChild);
    }
    const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style");
    styleEl.textContent = fontCss;
    defs.insertBefore(styleEl, defs.firstChild);
  }

  const xml = new XMLSerializer().serializeToString(clone);
  const dataUrl = `data:image/svg+xml;base64,${utf8ToBase64(xml)}`;
  return await decodeImageUrl(dataUrl);
}

function drawFitted(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  const srcRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const dstRatio = dw / Math.max(1, dh);
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (Math.abs(srcRatio - dstRatio) > 0.005) {
    if (srcRatio > dstRatio) {
      sw = Math.round(sh * dstRatio);
      sx = Math.round((img.naturalWidth - sw) / 2);
    } else {
      sh = Math.round(sw / dstRatio);
      sy = Math.round((img.naturalHeight - sh) / 2);
    }
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

export async function compositeFrameForShare(options: {
  imageUrl?: string;
  imageUrls?: Array<string | null | undefined>;
  borderMode: BorderMode;
  frame: FrameRecord;
  overlaySvgEl?: SVGSVGElement | null;
  maxLongEdge?: number;
  quality?: number;
}): Promise<ShareExportResult> {
  const t0 = performance.now();
  const maxLongEdge = options.maxLongEdge ?? DEFAULT_SHARE_MAX_LONG_EDGE;
  const quality = options.quality ?? 0.94;
  const candidates = options.imageUrls?.length
    ? options.imageUrls
    : options.imageUrl
      ? [options.imageUrl]
      : [];
  const { img, usedIndex } = await loadImageElementWithFallback(candidates);

  const srcW = Math.max(1, img.naturalWidth || options.frame.width || 1200);
  const srcH = Math.max(1, img.naturalHeight || options.frame.height || 800);
  const scale = Math.min(1, maxLongEdge / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const isPortrait = h > w;

  const canvas = document.createElement("canvas");
  let ctx: CanvasRenderingContext2D | null = null;

  if (options.borderMode === "none") {
    canvas.width = w;
    canvas.height = h;
    ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable.");
    ctx.drawImage(img, 0, 0, w, h);
  } else if (options.borderMode === "paper") {
    const shortSide = Math.min(w, h);
    const marginSide = Math.max(12, Math.round(shortSide * 0.06));
    const marginTop = marginSide;
    const marginBottom = Math.max(16, Math.round(shortSide * 0.08));

    canvas.width = w + marginSide * 2;
    canvas.height = h + marginTop + marginBottom;
    ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable.");

    ctx.fillStyle = PAPER_BG_HEX;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = PAPER_HAIRLINE_HEX;
    ctx.lineWidth = 1;
    ctx.strokeRect(marginSide - 0.5, marginTop - 0.5, w + 1, h + 1);
    ctx.drawImage(img, marginSide, marginTop, w, h);
  } else {
    const {
      slot_width_mm: slotW,
      strip_height_mm: stripH,
      gate_x_mm: gx,
      gate_y_mm: gy,
      gate_w_mm: gw,
      gate_h_mm: gh,
    } = REBATE_GEOMETRY;

    if (!isPortrait) {
      const pxPerMm = w / gw;
      const canvasW = Math.round(slotW * pxPerMm);
      const canvasH = Math.round(stripH * pxPerMm);
      canvas.width = canvasW;
      canvas.height = canvasH;
      ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2D canvas context unavailable.");

      ctx.fillStyle = FILM_BASE_FALLBACK_HEX;
      ctx.fillRect(0, 0, canvasW, canvasH);

      drawFitted(
        ctx,
        img,
        Math.round(gx * pxPerMm),
        Math.round(gy * pxPerMm),
        Math.round(gw * pxPerMm),
        Math.round(gh * pxPerMm)
      );

      if (options.overlaySvgEl) {
        try {
          const overlayImg = await rasterizeSvgOverlay(options.overlaySvgEl, canvasW, canvasH);
          ctx.drawImage(overlayImg, 0, 0, canvasW, canvasH);
        } catch {
          // Keep clean base frame if SVG overlay rasterization is blocked by browser.
        }
      }
    } else {
      const pxPerMm = h / gw;
      const canvasW = Math.round(stripH * pxPerMm);
      const canvasH = Math.round(slotW * pxPerMm);
      const stripPxW = Math.round(slotW * pxPerMm);
      const stripPxH = Math.round(stripH * pxPerMm);
      canvas.width = canvasW;
      canvas.height = canvasH;
      ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2D canvas context unavailable.");

      ctx.fillStyle = FILM_BASE_FALLBACK_HEX;
      ctx.fillRect(0, 0, canvasW, canvasH);

      drawFitted(
        ctx,
        img,
        Math.round(gy * pxPerMm),
        Math.round(gx * pxPerMm),
        Math.round(gh * pxPerMm),
        Math.round(gw * pxPerMm)
      );

      if (options.overlaySvgEl) {
        try {
          const overlayImg = await rasterizeSvgOverlay(options.overlaySvgEl, stripPxW, stripPxH);
          ctx.save();
          ctx.translate(canvasW / 2, canvasH / 2);
          ctx.rotate(Math.PI / 2);
          ctx.drawImage(overlayImg, -stripPxW / 2, -stripPxH / 2, stripPxW, stripPxH);
          ctx.restore();
        } catch {
          // Keep clean base frame if SVG overlay rasterization is blocked.
        }
      }
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b && b.size > 0 ? resolve(b) : reject(new Error("Canvas JPEG encoding failed."))),
      "image/jpeg",
      quality
    );
  });

  return {
    blob,
    filename: buildExportFilename(options.frame, options.borderMode),
    width: canvas.width,
    height: canvas.height,
    borderMode: options.borderMode,
    elapsedMs: performance.now() - t0,
    usedFallbackSource: usedIndex > 0,
  };
}

export async function shareOrDownloadBlob(
  blob: Blob,
  filename: string
): Promise<"shared" | "downloaded" | "cancelled" | "needs_sheet"> {
  const ios = isIosDevice() || isStandalonePwa();
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const file = new File([blob], filename, { type: "image/jpeg" });
      if (typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return "shared";
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "cancelled";
      }
      if (ios) {
        return "needs_sheet";
      }
    }
  }

  if (ios) {
    return "needs_sheet";
  }

  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
  return "downloaded";
}
