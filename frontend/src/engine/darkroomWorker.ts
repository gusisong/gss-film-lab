/// <reference lib="webworker" />
/**
 * Dedicated Module Worker wrapping `noahhaasis/negs` `spektrafilm-wasm` (ADR-049 Milestone 2).
 *
 * Uses WebGPU resident execution when available, with automatic fallback to single-threaded
 * CPU WASM. Keeps a 1-frame linear cache so repeated EV / stock / filter tweaks stay sub-second
 * and memory stays flat (~72-98 MiB across a full 36-frame roll).
 */

import { DarkroomParams } from "../types/api";
import { decodeFlp1 } from "./flpCodec";
import {
  HouseCalibration,
  INPUT_COLOUR_LINEAR_SRGB,
  buildWasmRenderSpec,
} from "./runtimeParams";
import { applyWbMatrixToLinearRgb } from "./whiteBalance";

interface WasmRenderResult {
  width: number;
  height: number;
  rgba: Uint8Array;
  backend: string;
  elapsedMs: number;
  missing: string[];
  free(): void;
}

interface WasmEngineInstance {
  backend(): string;
  loadDecoded(pixels: Float32Array, width: number, height: number, colour: string): void;
  render(
    film: string,
    paper: string,
    paramsJson: string,
    maxDim: number,
    interactive: boolean,
    present: boolean
  ): Promise<WasmRenderResult>;
  free(): void;
}

interface WasmModule {
  default(input?: unknown): Promise<unknown>;
  registerData(path: string, bytes: Uint8Array): void;
  memoryBytes(): number;
  Engine: {
    newGpu(): Promise<WasmEngineInstance>;
    newCpu(): WasmEngineInstance;
  };
}

interface InitRequest {
  id: number;
  type: "init";
  preferGpu?: boolean;
}

interface RenderRequest {
  id: number;
  type: "render";
  frameId: string;
  flpBuffer?: ArrayBuffer;
  params: DarkroomParams;
  maxDim?: number;
  interactive?: boolean;
  jpegQuality?: number;
}

type WorkerRequest = InitRequest | RenderRequest;

let wasm: WasmModule | null = null;
let engine: WasmEngineInstance | null = null;
let calibration: HouseCalibration | null = null;
let backendName = "";
const registeredPaths = new Set<string>();

// 1-frame decoded cache so EV / stock tweaks skip gunzip + header decode
let cachedFrame: {
  frameId: string;
  width: number;
  height: number;
  isMonochrome: boolean;
  asShotKelvin: number;
  basePixels: Float32Array;
  lastWbKey: string;
} | null = null;

async function registerDataPaths(paths: string[]): Promise<void> {
  if (!wasm) return;
  await Promise.all(
    paths.map(async (relPath) => {
      if (registeredPaths.has(relPath)) return;
      const res = await fetch(`/engine/data/${relPath}`, { credentials: "same-origin" });
      if (!res.ok) {
        throw new Error(`Missing engine data ${relPath}: HTTP ${res.status}`);
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      wasm!.registerData(relPath, buf);
      registeredPaths.add(relPath);
    })
  );
}

async function ensureInitialized(preferGpu = true): Promise<{
  backend: string;
  calibrationVersion: string;
  memoryMiB: number;
}> {
  if (!wasm) {
    // Load generated engine pack from /engine/pkg at runtime so Vite doesn't bundle the 10 MiB WASM.
    const wasmUrl = "/engine/pkg/spektrafilm_wasm.js";
    const mod = (await import(/* @vite-ignore */ wasmUrl)) as WasmModule;
    await mod.default({ module_or_path: "/engine/pkg/spektrafilm_wasm_bg.wasm" });
    wasm = mod;
  }

  if (!calibration) {
    const calRes = await fetch("/engine/house_calibration.json", { credentials: "same-origin" });
    if (!calRes.ok) {
      throw new Error(`Missing /engine/house_calibration.json: HTTP ${calRes.status}`);
    }
    calibration = (await calRes.json()) as HouseCalibration;
  }

  if (!engine) {
    if (preferGpu) {
      try {
        engine = await wasm.Engine.newGpu();
      } catch {
        engine = wasm.Engine.newCpu();
      }
    } else {
      engine = wasm.Engine.newCpu();
    }
    backendName = engine.backend();

    // Warm shared spectral LUT & neutral print filter DB once per session
    await registerDataPaths([
      "luts/spectral_upsampling/hanatos2025_irradiance_xy_tc.npy",
      "luts/spectral_upsampling/hanatos2025_irradiance_xy_tc.toml",
      "filters/neutral_print_filters.json",
    ]);
  }

  return {
    backend: backendName,
    calibrationVersion: calibration.version,
    memoryMiB: Math.round(wasm.memoryBytes() / (1024 * 1024)),
  };
}

async function encodeJpegOrRaw(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  quality: number
): Promise<{ jpegBlob?: Blob; rgbaBuffer?: ArrayBuffer }> {
  if (typeof OffscreenCanvas !== "undefined") {
    try {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.putImageData(new ImageData(rgba as ImageDataArray, width, height), 0, 0);
        const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
        if (blob && blob.size > 0) {
          return { jpegBlob: blob };
        }
      }
    } catch {
      // Fallback to transferring RGBA buffer for main-thread <canvas> encoding.
    }
  }
  const copy = new Uint8ClampedArray(rgba);
  return { rgbaBuffer: copy.buffer };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === "init") {
      const info = await ensureInitialized(req.preferGpu !== false);
      self.postMessage({ id: req.id, ok: true, ...info });
      return;
    }

    if (req.type === "render") {
      await ensureInitialized(true);
      if (!engine || !calibration || !wasm) {
        throw new Error("Local darkroom engine failed to initialize.");
      }

      if (req.flpBuffer) {
        const decoded = await decodeFlp1(req.flpBuffer);
        cachedFrame = {
          frameId: req.frameId,
          width: decoded.width,
          height: decoded.height,
          isMonochrome: decoded.isMonochrome,
          asShotKelvin: decoded.asShotKelvin,
          basePixels: decoded.pixelsF32,
          lastWbKey: "",
        };
      }

      if (!cachedFrame || cachedFrame.frameId !== req.frameId) {
        throw new Error(`No cached linear proxy loaded for frame ${req.frameId}.`);
      }

      const spec = buildWasmRenderSpec(req.params, calibration, {
        asShotKelvin: cachedFrame.asShotKelvin,
        useLuts: true,
      });

      const wbKey = `${spec.rawWhiteBalance.mode}:${spec.rawWhiteBalance.temperature}:${spec.rawWhiteBalance.tint}`;
      if (cachedFrame.lastWbKey !== wbKey) {
        const wbPixels = applyWbMatrixToLinearRgb(
          cachedFrame.basePixels,
          spec.rawWhiteBalance,
          cachedFrame.isMonochrome
        );
        engine.loadDecoded(
          wbPixels,
          cachedFrame.width,
          cachedFrame.height,
          INPUT_COLOUR_LINEAR_SRGB
        );
        cachedFrame.lastWbKey = wbKey;
      }

      const paramsJson = JSON.stringify(spec.runtimeParams);
      const maxDim = req.maxDim ?? 1200;
      const interactive = Boolean(req.interactive);

      for (let attempt = 0; attempt < 6; attempt += 1) {
        const result = await engine.render(
          spec.filmName,
          spec.paperName,
          paramsJson,
          maxDim,
          interactive,
          false
        );
        try {
          if (result.missing && result.missing.length > 0) {
            await registerDataPaths(result.missing);
            continue;
          }
          const rgba = new Uint8ClampedArray(result.rgba);
          const { width, height, backend, elapsedMs } = result;
          const memoryMiB = Math.round(wasm.memoryBytes() / (1024 * 1024));
          const encoded = await encodeJpegOrRaw(rgba, width, height, req.jpegQuality ?? 0.88);
          if (encoded.jpegBlob) {
            self.postMessage({
              id: req.id,
              ok: true,
              width,
              height,
              backend,
              elapsedMs,
              memoryMiB,
              calibrationVersion: calibration.version,
              jpegBlob: encoded.jpegBlob,
            });
          } else {
            self.postMessage(
              {
                id: req.id,
                ok: true,
                width,
                height,
                backend,
                elapsedMs,
                memoryMiB,
                calibrationVersion: calibration.version,
                rgbaBuffer: encoded.rgbaBuffer,
              },
              [encoded.rgbaBuffer!]
            );
          }
          return;
        } finally {
          result.free();
        }
      }
      throw new Error("Exceeded maximum missing-data fetch retries in WASM engine.");
    }
  } catch (err) {
    self.postMessage({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
