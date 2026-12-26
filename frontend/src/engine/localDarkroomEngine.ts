/**
 * Main-thread singleton controller for the Local-First `negs-wasm` Darkroom Worker
 * (ADR-049 Milestone 2).
 */

import {
  DarkroomParams,
  ExposureRating,
  ProcessMode,
  StockId,
} from "../types/api";

export interface EngineManifest {
  negs_commit: string;
  calibration_version: string;
  profile_count: number;
  total_bytes: number;
  files: Array<{ url: string; bytes: number }>;
}

export interface LocalEngineStatus {
  packInstalled: boolean;
  initialized: boolean;
  backend: string | null;
  calibrationVersion: string | null;
  negsCommit: string | null;
  memoryMiB: number;
}

export interface LocalRenderOutput {
  blob: Blob;
  width: number;
  height: number;
  backend: string;
  elapsedMs: number;
  memoryMiB: number;
  calibrationVersion: string;
}

export interface LocalBracketVariant {
  exposure_ev: number;
  blob: Blob;
  width: number;
  height: number;
  elapsedMs: number;
}

export interface LocalTestStripItemInput {
  stock: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
}

export interface LocalTestStripVariant {
  stock: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  blob: Blob;
  width: number;
  height: number;
  elapsedMs: number;
}

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

async function rgbaToJpegBlob(
  rgbaBuffer: ArrayBuffer,
  width: number,
  height: number,
  quality: number
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable.");
  const clamped = new Uint8ClampedArray(rgbaBuffer);
  ctx.putImageData(new ImageData(clamped as ImageDataArray, width, height), 0, 0);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas JPEG encoding returned empty blob."))),
      "image/jpeg",
      quality
    );
  });
}

class LocalDarkroomEngineClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, PendingRequest>();
  private queue: Promise<unknown> = Promise.resolve();
  private manifestCache: EngineManifest | null = null;
  private status: LocalEngineStatus = {
    packInstalled: false,
    initialized: false,
    backend: null,
    calibrationVersion: null,
    negsCommit: null,
    memoryMiB: 0,
  };

  getStatus(): LocalEngineStatus {
    return { ...this.status };
  }

  async checkEnginePack(force = false): Promise<EngineManifest | null> {
    if (this.manifestCache && !force) return this.manifestCache;
    try {
      const res = await fetch("/engine/engine-manifest.json", { credentials: "same-origin" });
      if (!res.ok) {
        this.status.packInstalled = false;
        return null;
      }
      const manifest = (await res.json()) as EngineManifest;
      if (!manifest?.negs_commit || !Array.isArray(manifest.files)) {
        this.status.packInstalled = false;
        return null;
      }
      this.manifestCache = manifest;
      this.status.packInstalled = true;
      this.status.negsCommit = manifest.negs_commit;
      this.status.calibrationVersion = manifest.calibration_version;
      return manifest;
    } catch {
      this.status.packInstalled = false;
      return null;
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./darkroomWorker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (event: MessageEvent<Record<string, unknown>>) => {
      const data = event.data;
      const id = Number(data?.id);
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (data.ok) entry.resolve(data);
      else entry.reject(new Error(String(data.error ?? "Local WASM render failed.")));
    };
    worker.onerror = (err) => {
      const error = new Error(err.message || "Darkroom worker crashed.");
      for (const [, p] of this.pending) p.reject(error);
      this.pending.clear();
      this.worker = null;
      this.status.initialized = false;
    };
    this.worker = worker;
    return worker;
  }

  private send<T extends Record<string, unknown>>(
    payload: Record<string, unknown>,
    transfer: Transferable[] = []
  ): Promise<T> {
    const worker = this.ensureWorker();
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
      });
      worker.postMessage({ ...payload, id }, transfer);
    });
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async init(preferGpu = true): Promise<LocalEngineStatus> {
    return this.enqueue(async () => {
      const manifest = await this.checkEnginePack();
      if (!manifest) {
        throw new Error("Engine pack not installed.");
      }
      const res = await this.send<{
        backend: string;
        calibrationVersion: string;
        memoryMiB: number;
      }>({ type: "init", preferGpu });
      this.status = {
        ...this.status,
        packInstalled: true,
        initialized: true,
        backend: res.backend,
        calibrationVersion: res.calibrationVersion,
        memoryMiB: res.memoryMiB,
      };
      return this.getStatus();
    });
  }

  async renderFrameFromFlp(
    frameId: string,
    flpBuffer: ArrayBuffer | null,
    params: DarkroomParams,
    options?: { maxDim?: number; interactive?: boolean; jpegQuality?: number }
  ): Promise<LocalRenderOutput> {
    return this.enqueue(async () => {
      const payload: Record<string, unknown> = {
        type: "render",
        frameId,
        params,
        maxDim: options?.maxDim ?? 1200,
        interactive: Boolean(options?.interactive),
        jpegQuality: options?.jpegQuality ?? 0.88,
      };
      const transfer: Transferable[] = [];
      if (flpBuffer) {
        // Clone so callers retaining a source buffer don't lose ownership unexpectedly.
        const copy = flpBuffer.slice(0);
        payload.flpBuffer = copy;
        transfer.push(copy);
      }
      const res = await this.send<{
        width: number;
        height: number;
        backend: string;
        elapsedMs: number;
        memoryMiB: number;
        calibrationVersion: string;
        jpegBlob?: Blob;
        rgbaBuffer?: ArrayBuffer;
      }>(payload, transfer);

      this.status.initialized = true;
      this.status.backend = res.backend;
      this.status.calibrationVersion = res.calibrationVersion;
      this.status.memoryMiB = res.memoryMiB;

      const blob =
        res.jpegBlob ??
        (res.rgbaBuffer
          ? await rgbaToJpegBlob(res.rgbaBuffer, res.width, res.height, options?.jpegQuality ?? 0.88)
          : (() => {
              throw new Error("Worker returned neither JPEG blob nor RGBA buffer.");
            })());

      return {
        blob,
        width: res.width,
        height: res.height,
        backend: res.backend,
        elapsedMs: res.elapsedMs,
        memoryMiB: res.memoryMiB,
        calibrationVersion: res.calibrationVersion,
      };
    });
  }

  async renderEvBracketFromFlp(
    frameId: string,
    flpBuffer: ArrayBuffer,
    baseParams: DarkroomParams,
    evStops: number[],
    onStep?: (done: number, total: number, variant: LocalBracketVariant) => void
  ): Promise<LocalBracketVariant[]> {
    const out: LocalBracketVariant[] = [];
    for (let i = 0; i < evStops.length; i += 1) {
      const ev = Number(evStops[i].toFixed(1));
      const rendered = await this.renderFrameFromFlp(
        frameId,
        i === 0 ? flpBuffer : null,
        { ...baseParams, exposure_ev: ev },
        { maxDim: 960, interactive: false, jpegQuality: 0.85 }
      );
      const variant: LocalBracketVariant = {
        exposure_ev: ev,
        blob: rendered.blob,
        width: rendered.width,
        height: rendered.height,
        elapsedMs: rendered.elapsedMs,
      };
      out.push(variant);
      onStep?.(i + 1, evStops.length, variant);
    }
    return out;
  }

  async renderTestStripFromFlp(
    frameId: string,
    flpBuffer: ArrayBuffer,
    baseParams: DarkroomParams,
    items: LocalTestStripItemInput[],
    onStep?: (done: number, total: number, variant: LocalTestStripVariant) => void
  ): Promise<LocalTestStripVariant[]> {
    const out: LocalTestStripVariant[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const rendered = await this.renderFrameFromFlp(
        frameId,
        i === 0 ? flpBuffer : null,
        {
          ...baseParams,
          stock: item.stock,
          exposure_rating: item.exposure_rating,
          process_mode: item.process_mode,
          exposure_ev: 0.0,
        },
        { maxDim: 960, interactive: false, jpegQuality: 0.85 }
      );
      const variant: LocalTestStripVariant = {
        ...item,
        blob: rendered.blob,
        width: rendered.width,
        height: rendered.height,
        elapsedMs: rendered.elapsedMs,
      };
      out.push(variant);
      onStep?.(i + 1, items.length, variant);
    }
    return out;
  }
}

export const localDarkroomEngine = new LocalDarkroomEngineClient();
