/**
 * Client-side `PAPER` / `35MM` / `FULL` share-export compositor (ADR-049 / ADR-050).
 *
 * - Ordered source fallback chain (`[print_url, contact_url, contact_thumb_url]`)
 *   using Safari's native HTTP cache so share exports stay fast and crisp.
 * - iOS-safe 35MM SVG rasterization: strips `feTurbulence` grain filter (known
 *   WebKit canvas blank/fail trigger), inlines rebate font `@font-face`
 *   rules as base64 data URLs, and loads via `data:image/svg+xml;base64,...`.
 * - iOS standalone PWA share fallback returns `"needs_sheet"` when WebKit rejects
 *   async `navigator.share` or ignores `<a download>`.
 */

import { REBATE_GEOMETRY } from "../components/film/filmRebateSpec";
import { BorderMode, FrameRecord } from "../types/api";
import { isIosDevice, isStandalonePwa } from "./pushNotifications";

const REBATE_FONT_URLS = [
  "/fonts/rebate/Montserrat-Medium.otf",
  "/fonts/rebate/Montserrat-SemiBold.otf",
  "/fonts/rebate/LiberationSans-Regular.ttf",
  "/fonts/rebate/LiberationSans-Bold.ttf",
  "/fonts/rebate/ChakraPetch-Medium.ttf",
  "/fonts/rebate/ChakraPetch-SemiBold.ttf",
] as const;

export const PAPER_BG_HEX = "#F6F4EE";
export const PAPER_HAIRLINE_HEX = "#E2DED5";
export const FILM_BASE_FALLBACK_HEX = "#0A0A0A";
// Safari WebKit canvas safe physical ceiling (< 16.7 MP hard wall, <= 4096 edge)
export const SAFARI_SAFE_MAX_CANVAS_EDGE = 4096;
export const SAFARI_SAFE_MAX_CANVAS_AREA = 14_800_000;
export const DEFAULT_SHARE_MAX_LONG_EDGE = SAFARI_SAFE_MAX_CANVAS_EDGE;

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
    family: "RebateCine",
    weight: "400",
    url: REBATE_FONT_URLS[4],
    format: "truetype",
    mime: "font/ttf",
  },
  {
    family: "RebateCine",
    weight: "500",
    url: REBATE_FONT_URLS[4],
    format: "truetype",
    mime: "font/ttf",
  },
  {
    family: "RebateCine",
    weight: "600",
    url: REBATE_FONT_URLS[5],
    format: "truetype",
    mime: "font/ttf",
  },
  {
    family: "RebateCine",
    weight: "700",
    url: REBATE_FONT_URLS[5],
    format: "truetype",
    mime: "font/ttf",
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

async function fetchAsset(url: string): Promise<Response | null> {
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
      const res = await fetchAsset(face.url);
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

export async function warmRebateFonts(): Promise<void> {
  await getInlineRebateFontStyle();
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
  const res = await fetchAsset(url);
  if (!res) {
    throw new Error(`Image unavailable: ${url}`);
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

function computeBorderedInnerSize(
  srcW: number,
  srcH: number,
  borderMode: BorderMode,
  maxEdge: number,
  maxArea: number
): { w: number; h: number } {
  const isPortrait = srcH > srcW;
  let widthFactor = 1;
  let heightFactor = 1;

  if (borderMode === "paper") {
    // marginSide = 0.06 * shortSide, marginTop = 0.06 * shortSide, marginBottom = 0.08 * shortSide
    const shortRatioW = Math.min(srcW, srcH) / srcW;
    const shortRatioH = Math.min(srcW, srcH) / srcH;
    widthFactor = 1 + 0.12 * shortRatioW;
    heightFactor = 1 + 0.14 * shortRatioH;
  } else if (borderMode === "35mm") {
    const {
      slot_width_mm: slotW,
      strip_height_mm: stripH,
      gate_w_mm: gw,
      gate_h_mm: gh,
    } = REBATE_GEOMETRY;
    if (!isPortrait) {
      widthFactor = slotW / gw;
      heightFactor = stripH / gh;
    } else {
      widthFactor = stripH / gh;
      heightFactor = slotW / gw;
    }
  }

  const outW = srcW * widthFactor;
  const outH = srcH * heightFactor;
  const edgeScale = maxEdge / Math.max(outW, outH);
  const areaScale = Math.sqrt(maxArea / Math.max(1, outW * outH));
  const scale = Math.min(1, edgeScale, areaScale);

  return {
    w: Math.max(1, Math.round(srcW * scale)),
    h: Math.max(1, Math.round(srcH * scale)),
  };
}

export async function compositeFrameForShare(options: {
  imageUrl?: string;
  imageUrls?: Array<string | null | undefined>;
  sourceImg?: HTMLImageElement | null;
  borderMode: BorderMode;
  frame: FrameRecord;
  overlaySvgEl?: SVGSVGElement | null;
  maxLongEdge?: number;
  maxArea?: number;
  quality?: number;
}): Promise<ShareExportResult> {
  const t0 = performance.now();
  const maxLongEdge = options.maxLongEdge ?? SAFARI_SAFE_MAX_CANVAS_EDGE;
  const maxArea = options.maxArea ?? SAFARI_SAFE_MAX_CANVAS_AREA;
  const quality = options.quality ?? 0.94;

  let img: HTMLImageElement;
  let usedIndex = 0;
  if (
    options.sourceImg &&
    options.sourceImg.complete &&
    options.sourceImg.naturalWidth > 0
  ) {
    img = options.sourceImg;
  } else {
    const candidates = options.imageUrls?.length
      ? options.imageUrls
      : options.imageUrl
        ? [options.imageUrl]
        : [];
    const loaded = await loadImageElementWithFallback(candidates);
    img = loaded.img;
    usedIndex = loaded.usedIndex;
  }

  const srcW = Math.max(1, img.naturalWidth || options.frame.width || 1200);
  const srcH = Math.max(1, img.naturalHeight || options.frame.height || 800);
  const isPortrait = srcH > srcW;

  const renderAtScale = async (scaleFactor: number): Promise<{ blob: Blob; width: number; height: number }> => {
    const { w, h } = computeBorderedInnerSize(
      srcW,
      srcH,
      options.borderMode,
      Math.max(640, Math.round(maxLongEdge * scaleFactor)),
      Math.max(500_000, Math.round(maxArea * scaleFactor * scaleFactor))
    );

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
            // Match live CSS `rotate(-90deg)` and backend Pillow `ROTATE_90` (both 90° CCW).
            ctx.rotate(-Math.PI / 2);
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
    const outW = canvas.width;
    const outH = canvas.height;
    // Help WebKit reclaim backing store immediately.
    canvas.width = 0;
    canvas.height = 0;
    return { blob, width: outW, height: outH };
  };

  let result: { blob: Blob; width: number; height: number };
  try {
    result = await renderAtScale(1);
  } catch {
    result = await renderAtScale(0.75);
  }

  return {
    blob: result.blob,
    filename: buildExportFilename(options.frame, options.borderMode),
    width: result.width,
    height: result.height,
    borderMode: options.borderMode,
    elapsedMs: performance.now() - t0,
    usedFallbackSource: usedIndex > 0,
  };
}

/**
 * Invoke native iOS Share Sheet synchronously from a click handler (zero await before share)
 * so WebKit keeps user-activation alive and shows "Save Image" directly without fallback modals.
 */
export async function shareFileSynchronously(
  file: File
): Promise<"shared" | "downloaded" | "cancelled" | "needs_tap"> {
  const ios = isIosDevice() || isStandalonePwa();
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const canShare =
        typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] });
      if (canShare) {
        await navigator.share({ files: [file], title: file.name });
        return "shared";
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "cancelled";
      }
      if (ios) {
        return "needs_tap";
      }
    }
  }

  if (ios) {
    return "needs_tap";
  }

  const objUrl = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = file.name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
  return "downloaded";
}

export async function shareOrDownloadBlob(
  blob: Blob,
  filename: string
): Promise<"shared" | "downloaded" | "cancelled" | "needs_sheet"> {
  const file = new File([blob], filename, { type: "image/jpeg" });
  const outcome = await shareFileSynchronously(file);
  return outcome === "needs_tap" ? "needs_sheet" : outcome;
}
