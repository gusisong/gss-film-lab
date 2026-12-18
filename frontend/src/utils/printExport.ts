import { BorderMode, FrameRecord } from "../types/api";

export type ShareFilesOutcome =
  | { status: "shared" | "cancelled" | "needs_gesture" | "fallback_download" }
  | { status: "failed"; message: string };

export const MAX_CACHED_PRINT_FILES = 3;
export const BATCH_EXPORT_CHUNK_SIZE = 8;
export const BATCH_FETCH_CONCURRENCY = 4;

/** Trigger a local browser download fallback when navigator.share is unavailable. */
export function triggerBrowserDownload(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);
}

/** Build a stable cache key for a single 24MP print download under a given border mode. */
export function getPrintFileCacheKey(frame: FrameRecord, border: BorderMode): string {
  return `${frame.id}:${border}:${frame.print_url ?? ""}`;
}

/** Build a signature identifying the exact set of prints and borders queued for batch save. */
export function buildBatchExportSignature(
  frames: FrameRecord[],
  printBorders: Record<string, BorderMode>,
  defaultBorder: BorderMode
): string {
  return frames
    .map((f) => `${f.id}:${printBorders[f.id] ?? defaultBorder}:${f.print_url ?? ""}`)
    .join("|");
}

/** Split a list into fixed-size batches for iOS Share Sheet reliability. */
export function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/** Invoke Web Share API synchronously on tap or fall back cleanly to file downloads. */
export function tryShareFilesSyncStart(files: File[], title: string): Promise<ShareFilesOutcome> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  const canUseShare =
    typeof navigator.share === "function" && (!nav.canShare || nav.canShare({ files }));
  if (!canUseShare) {
    for (const file of files) triggerBrowserDownload(file);
    return Promise.resolve({ status: "fallback_download" });
  }
  try {
    return navigator
      .share({ files, title })
      .then((): ShareFilesOutcome => ({ status: "shared" }))
      .catch((err: unknown): ShareFilesOutcome => {
        if (err instanceof Error) {
          if (err.name === "AbortError") return { status: "cancelled" };
          if (err.name === "NotAllowedError") return { status: "needs_gesture" };
          return { status: "failed", message: err.message };
        }
        return { status: "failed", message: String(err) };
      });
  } catch (err) {
    if (err instanceof Error && err.name === "NotAllowedError") {
      return Promise.resolve({ status: "needs_gesture" });
    }
    return Promise.resolve({
      status: "failed",
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Format chemical bath temperature telemetry string from a process label. */
export function getProcessTelemetry(processLabel: string): string {
  if (processLabel === "E-6") return "E-6 · 38.0°C";
  if (processLabel === "B&W") return "B&W · 20.0°C";
  if (processLabel === "ECN-2") return "ECN-2 · 41.1°C";
  return "C-41 · 38.0°C";
}
