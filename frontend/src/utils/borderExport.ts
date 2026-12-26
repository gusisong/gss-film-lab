/**
 * Client-side `PAPER` / `35MM` / `FULL` share-export compositor (ADR-049 Milestone 3).
 *
 * Uses the live SSOT 35mm SVG overlay (`FilmFrameBorderOverlay`) and matches
 * `backend/app/services/border.py` cotton paper proportions (`6%` / `8%`, `#F6F4EE`,
 * `1px #E2DED5` hairline). Capped at 3000px long edge to stay safely inside iOS Safari's
 * 16MP Canvas ceiling while preserving crisp sharing quality via Web Share API Level 2.
 */

import { REBATE_GEOMETRY } from "../components/film/filmRebateSpec";
import { BorderMode, FrameRecord } from "../types/api";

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
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) {
    throw new Error(`Failed to fetch source image: HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  try {
    return await decodeImageUrl(objUrl);
  } finally {
    URL.revokeObjectURL(objUrl);
  }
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

  const xml = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    return await decodeImageUrl(svgUrl);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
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
  imageUrl: string;
  borderMode: BorderMode;
  frame: FrameRecord;
  overlaySvgEl?: SVGSVGElement | null;
  maxLongEdge?: number;
  quality?: number;
}): Promise<ShareExportResult> {
  const t0 = performance.now();
  const maxLongEdge = options.maxLongEdge ?? DEFAULT_SHARE_MAX_LONG_EDGE;
  const quality = options.quality ?? 0.94;
  const img = await loadImageElement(options.imageUrl);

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
        const overlayImg = await rasterizeSvgOverlay(options.overlaySvgEl, canvasW, canvasH);
        ctx.drawImage(overlayImg, 0, 0, canvasW, canvasH);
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
        const overlayImg = await rasterizeSvgOverlay(options.overlaySvgEl, stripPxW, stripPxH);
        ctx.save();
        ctx.translate(canvasW / 2, canvasH / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(overlayImg, -stripPxW / 2, -stripPxH / 2, stripPxW, stripPxH);
        ctx.restore();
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
  };
}

export async function shareOrDownloadBlob(
  blob: Blob,
  filename: string
): Promise<"shared" | "downloaded" | "cancelled"> {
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
      // Fall through to anchor download if Web Share rejects for non-cancel reason.
    }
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
