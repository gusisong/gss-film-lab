/**
 * Main-thread WebGPU singleton controller powered by Vogel (`fotufilm-engine`).
 *
 * Uses Emscripten Asyncify `ccall(..., { async: true })`, zero-readback WebGPU
 * texture presentation (`WebGpuPhotoPresenter` with Tier 1 OLED EDR), and
 * Latest-Value Coalescing so EV/filter drags stay ~16-22ms on iPhone 17 Pro.
 */

import { DarkroomParams } from "../types/api";
import { decodeFlp1, flpToRec2020Rgba32f } from "./flpCodec";
import {
  DEFAULT_VOGEL_CONFIG,
  VOGEL_SLOT,
  VogelDefaultsConfig,
  buildVogelSlots,
} from "./vogelSlots";

export interface EngineManifest {
  engine?: string;
  engine_version?: string;
  fotufilm_commit?: string;
  negs_commit: string;
  calibration_version: string;
  profile_count: number;
  wgsl_count?: number;
  total_bytes: number;
  files: Array<{ url: string; bytes: number }>;
}

export interface LocalEngineStatus {
  packInstalled: boolean;
  initialized: boolean;
  backend: string | null;
  calibrationVersion: string | null;
  negsCommit: string | null;
  supportsEdr: boolean;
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

interface VogelWasmModule {
  HEAPU8: Uint8Array;
  HEAPF32: Float32Array;
  HEAPF64: Float64Array;
  _malloc(size: number): number;
  _free(ptr: number): void;
  lengthBytesUTF8(str: string): number;
  stringToUTF8(str: string, ptr: number, maxBytes: number): void;
  UTF8ToString(ptr: number): string;
  _vogel_create(packPtr: number, packBytes: number): number;
  _vogel_load_reflectance_prior(handle: number, priorPtr: number, priorBytes: number): number;
  _vogel_slot_count?: () => number;
  _vogel_set_input_rgba32f(
    handle: number,
    ptr: number,
    w: number,
    h: number,
    hashLo: number,
    hashHi: number
  ): number;
  _vogel_desc_reset(handle: number): void;
  _vogel_desc_set_strings(handle: number, stockPtr: number, printPtr: number): void;
  _vogel_desc_apply_slots(handle: number, slotPtr: number, count: number): void;
  _vogel_last_error(): number;
  ccall(
    ident: string,
    returnType: string,
    argTypes: string[],
    args: unknown[],
    opts?: { async?: boolean }
  ): Promise<number>;
  _vogelGpu?: {
    device: GPUDevice;
    deviceName: string;
    wgslSources: Map<string, string>;
    modules: Map<string, unknown>;
    computePipelines: Map<string, unknown>;
    computeByKey: Map<string, unknown>;
    renderPipelines: Map<string, unknown>;
    renderByKey: Map<string, unknown>;
    textures: Map<number, { tex: GPUTexture }>;
    buffers: Map<number, { buf: GPUBuffer; size: number }>;
    samplers: Map<number, unknown>;
    nextId: number;
    enc: GPUCommandEncoder | null;
    uboAlign: number;
    uboArenaSize: number;
    uboArena: GPUBuffer | null;
    uboArenaCap: number;
    uboOffset: number;
    retiredUbos: GPUBuffer[];
    texReadbackStaging: GPUBuffer | null;
    bufReadbackStaging: GPUBuffer | null;
    hadError: boolean;
    lastError: string;
    submitStartMs: number;
    copyBufToTexAligned?: (
      srcRec: { buf: GPUBuffer; size: number },
      offset: number,
      bpr: number,
      bpi: number,
      dstRec: { tex: GPUTexture },
      w: number,
      h: number,
      d: number
    ) => void;
    _repackPipe?: GPUComputePipeline | null;
    _repackBuf?: GPUBuffer | null;
    _repackBufSize?: number;
    _repackUboRing?: GPUBuffer | null;
    _repackUboSlot?: number;
  };
}

const ENGINE_CACHE_PREFIX = "filmlab-engine-";

async function fetchEngineAssetCached(cacheName: string, url: string): Promise<ArrayBuffer> {
  let cache: Cache | null = null;
  if (typeof caches !== "undefined" && typeof caches.open === "function") {
    try {
      cache = await caches.open(cacheName);
      const hit = await cache.match(url);
      if (hit) {
        const ab = await hit.arrayBuffer();
        if (ab.byteLength > 0) return ab;
      }
    } catch {
      cache = null;
    }
  }
  const resp = await fetch(url, { credentials: "same-origin" });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${url}`);
  const ab = await resp.arrayBuffer();
  if (cache && ab.byteLength > 0) {
    try {
      await cache.put(
        url,
        new Response(ab.slice(0), {
          headers: {
            "Content-Type": resp.headers.get("Content-Type") || "application/octet-stream",
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        })
      );
    } catch {
      // Ignore quota errors cleanly.
    }
  }
  return ab;
}

async function cleanupOldEngineCaches(keepName: string): Promise<void> {
  if (typeof caches === "undefined" || typeof caches.keys !== "function") return;
  try {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((n) => n.startsWith(ENGINE_CACHE_PREFIX) && n !== keepName)
        .map((n) => caches.delete(n))
    );
  } catch {
    // Ignore
  }
}

export const VOGEL_REPACK_3D_WGSL = /* wgsl */ `
struct RepackParams {
  srcOffW: u32,
  bprW: u32,
  sliceStrideW: u32,
  alignedBprW: u32,
  h: u32,
  d: u32,
  totalWords: u32,
  _pad: u32,
};
@group(0) @binding(0) var<uniform> p: RepackParams;
@group(0) @binding(1) var<storage, read> srcBuf: array<u32>;
@group(0) @binding(2) var<storage, read_write> dstBuf: array<u32>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= p.totalWords) { return; }
  let xw = idx % p.bprW;
  let rowIdx = idx / p.bprW;
  let y = rowIdx % p.h;
  let z = rowIdx / p.h;
  let srcIdx = p.srcOffW + z * p.sliceStrideW + y * p.bprW + xw;
  let dstIdx = (z * p.h + y) * p.alignedBprW + xw;
  dstBuf[dstIdx] = srcBuf[srcIdx];
}
`;

export function installAlignedCopyBufToTex(
  gpuState: NonNullable<VogelWasmModule["_vogelGpu"]>
): void {
  const UBO_RING_SLOTS = 64;
  const UBO_STRIDE = 256;
  const paramsScratch = new Uint32Array(8);

  gpuState.copyBufToTexAligned = (srcRec, offset, bpr, bpi, dstRec, w, h, d) => {
    const enc = gpuState.enc;
    if (!enc || gpuState.hadError) return;
    const sliceStride = d > 1 ? bpi : 0;

    // Fast path: already 256B-aligned row pitch, offset, and contiguous slices
    if ((bpr & 255) === 0 && (offset & 255) === 0 && (d === 1 || bpi === bpr * h)) {
      enc.copyBufferToTexture(
        { buffer: srcRec.buf, offset, bytesPerRow: bpr, rowsPerImage: h },
        { texture: dstRec.tex },
        [w, h, d]
      );
      return;
    }

    // Fallback for rare non-4B-aligned byte pitches
    if ((bpr & 3) !== 0 || (offset & 3) !== 0 || (sliceStride & 3) !== 0) {
      for (let z = 0; z < d; z += 1) {
        for (let y = 0; y < h; y += 1) {
          enc.copyBufferToTexture(
            { buffer: srcRec.buf, offset: offset + z * sliceStride + y * bpr },
            { texture: dstRec.tex, origin: [0, y, z] },
            [w, 1, 1]
          );
        }
      }
      return;
    }

    // GPU compute repack into a single 256B-aligned staging buffer so Metal never
    // truncates unaligned 3D copyBufferToTexture sourceOffset to 64B boundaries.
    const device = gpuState.device;
    const alignedBpr = (bpr + 255) & ~255;
    const totalBytes = alignedBpr * h * d;
    const bprW = bpr >>> 2;
    const totalWords = bprW * h * d;
    if (totalWords === 0 || totalBytes === 0) return;

    if (!gpuState._repackPipe) {
      const mod = device.createShaderModule({
        label: "VogelRepack3D_WGSL",
        code: VOGEL_REPACK_3D_WGSL,
      });
      gpuState._repackPipe = device.createComputePipeline({
        label: "VogelRepack3D_PSO",
        layout: "auto",
        compute: { module: mod, entryPoint: "main" },
      });
    }

    if (!gpuState._repackBuf || (gpuState._repackBufSize ?? 0) < totalBytes) {
      if (gpuState._repackBuf) {
        gpuState.retiredUbos.push(gpuState._repackBuf);
      }
      const nextSize = Math.max(totalBytes, 4 * 1024 * 1024);
      gpuState._repackBuf = device.createBuffer({
        label: "VogelRepack3D_Staging",
        size: nextSize,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      gpuState._repackBufSize = nextSize;
    }

    if (!gpuState._repackUboRing) {
      gpuState._repackUboRing = device.createBuffer({
        label: "VogelRepack3D_UboRing",
        size: UBO_RING_SLOTS * UBO_STRIDE,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      gpuState._repackUboSlot = 0;
    }

    const slot = ((gpuState._repackUboSlot ?? 0) + 1) & (UBO_RING_SLOTS - 1);
    gpuState._repackUboSlot = slot;
    const uboOff = slot * UBO_STRIDE;

    paramsScratch[0] = offset >>> 2;
    paramsScratch[1] = bprW;
    paramsScratch[2] = sliceStride >>> 2;
    paramsScratch[3] = alignedBpr >>> 2;
    paramsScratch[4] = h;
    paramsScratch[5] = d;
    paramsScratch[6] = totalWords;
    paramsScratch[7] = 0;
    device.queue.writeBuffer(
      gpuState._repackUboRing,
      uboOff,
      paramsScratch.buffer,
      paramsScratch.byteOffset,
      paramsScratch.byteLength
    );

    const bindGroup = device.createBindGroup({
      layout: gpuState._repackPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: gpuState._repackUboRing, offset: uboOff, size: 32 } },
        { binding: 1, resource: { buffer: srcRec.buf } },
        { binding: 2, resource: { buffer: gpuState._repackBuf } },
      ],
    });

    const pass = enc.beginComputePass({ label: "VogelRepack3D_Pass" });
    pass.setPipeline(gpuState._repackPipe);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(totalWords / 256));
    pass.end();

    enc.copyBufferToTexture(
      { buffer: gpuState._repackBuf, offset: 0, bytesPerRow: alignedBpr, rowsPerImage: h },
      { texture: dstRec.tex },
      [w, h, d]
    );
  };
}

interface VogelPresenterInstance {
  capabilities: { supportsExtendedToneMapping: boolean };
  attachCanvas(layerName: string, canvas: HTMLCanvasElement, token?: number): void;
  detachCanvas(layerName: string, token?: number): void;
  captureTexture(opts: {
    layer: string;
    tex: GPUTexture;
    width: number;
    height: number;
    format: string;
    isLinear: boolean;
    wantsExtended: boolean;
    colorSpace: string;
    bypassEncode: boolean;
  }): number;
  show(frameId: number, originalId?: number): unknown;
}

interface PendingLiveRequest {
  frameId: string;
  flpBuffer: ArrayBuffer | null;
  params: DarkroomParams;
  layers: string[];
  onDone?: (info: { elapsedMs: number; wantsExtended: boolean }) => void;
  onError?: (err: Error) => void;
}

interface CachedProxy {
  frameId: string;
  width: number;
  height: number;
  hashLo: number;
  hashHi: number;
  rgba32f: Float32Array;
}

function hashStringPair(input: string): [number, number] {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return [h1 >>> 0, h2 >>> 0];
}

function getNavigatorGpu(): GPU | null {
  if (typeof navigator === "undefined") return null;
  const g = (navigator as Navigator & { gpu?: GPU }).gpu;
  return g && typeof g.requestAdapter === "function" ? g : null;
}

class LocalDarkroomEngineClient {
  private manifestCache: EngineManifest | null = null;
  private defaultsConfig: VogelDefaultsConfig = DEFAULT_VOGEL_CONFIG;
  private slideHdrOutputDefault = true;
  private device: GPUDevice | null = null;
  private mod: VogelWasmModule | null = null;
  private presenter: VogelPresenterInstance | null = null;
  private handle = 0;
  private slotPtr = 0;
  private slotCount: number = VOGEL_SLOT.COUNT;
  private initPromise: Promise<LocalEngineStatus> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private attachedCanvases = new Map<string, HTMLCanvasElement>();
  private cachedProxy: CachedProxy | null = null;
  private uploadedKey: string | null = null;
  private liveInFlight = false;
  private pendingLive: PendingLiveRequest | null = null;
  private readbackCanvas: HTMLCanvasElement | null = null;

  private status: LocalEngineStatus = {
    packInstalled: false,
    initialized: false,
    backend: null,
    calibrationVersion: null,
    negsCommit: null,
    supportsEdr: false,
    memoryMiB: 0,
  };

  getStatus(): LocalEngineStatus {
    return { ...this.status };
  }

  getGpuDevice(): GPUDevice | null {
    return this.device;
  }

  setHdrOverrides(cfg: {
    hdr_specular_expand?: number;
    hdr_headroom_stops?: number;
    slide_hdr_output_default?: boolean;
  }): void {
    const nextDefaults: VogelDefaultsConfig = { ...this.defaultsConfig };
    if (typeof cfg.hdr_specular_expand === "number" && Number.isFinite(cfg.hdr_specular_expand)) {
      nextDefaults.hdr_specular_expand = Math.max(0, Math.min(1.5, cfg.hdr_specular_expand));
    }
    if (typeof cfg.hdr_headroom_stops === "number" && Number.isFinite(cfg.hdr_headroom_stops)) {
      nextDefaults.hdr_headroom_stops = Math.max(0.5, Math.min(3.0, cfg.hdr_headroom_stops));
    }
    if (typeof cfg.slide_hdr_output_default === "boolean") {
      this.slideHdrOutputDefault = cfg.slide_hdr_output_default;
    }
    this.defaultsConfig = nextDefaults;
  }

  async checkEnginePack(force = false): Promise<EngineManifest | null> {
    if (this.manifestCache && !force) return this.manifestCache;
    let res: Response | null = null;
    try {
      res = await fetch("/engine/engine-manifest.json", {
        credentials: "same-origin",
        cache: "no-cache",
      });
    } catch {
      res = null;
    }
    if (!res || !res.ok) {
      this.status.packInstalled = false;
      return null;
    }
    try {
      const manifest = (await res.json()) as EngineManifest;
      if (!manifest?.negs_commit || !Array.isArray(manifest.files)) {
        this.status.packInstalled = false;
        return null;
      }
      this.manifestCache = manifest;
      this.status.packInstalled = true;
      this.status.negsCommit = manifest.fotufilm_commit ?? manifest.negs_commit;
      this.status.calibrationVersion = manifest.calibration_version;
      return manifest;
    } catch {
      this.status.packInstalled = false;
      return null;
    }
  }

  private resetRuntime(): void {
    const gpuState = this.mod?._vogelGpu;
    if (gpuState) {
      try {
        gpuState._repackBuf?.destroy();
      } catch {
        // Ignore teardown errors
      }
      try {
        gpuState._repackUboRing?.destroy();
      } catch {
        // Ignore teardown errors
      }
      gpuState._repackBuf = null;
      gpuState._repackBufSize = 0;
      gpuState._repackUboRing = null;
      gpuState._repackPipe = null;
    }
    this.handle = 0;
    this.slotPtr = 0;
    this.mod = null;
    this.presenter = null;
    this.device = null;
    this.uploadedKey = null;
    this.initPromise = null;
    this.status.initialized = false;
    this.status.backend = null;
    this.status.supportsEdr = false;
    this.status.memoryMiB = 0;
  }

  private withCString<T>(str: string, fn: (ptr: number) => T): T {
    const mod = this.mod!;
    const s = str || "";
    const len = mod.lengthBytesUTF8(s) + 1;
    const ptr = mod._malloc(len);
    if (!ptr) throw new Error("Vogel WASM malloc failed for string.");
    try {
      mod.stringToUTF8(s, ptr, len);
      return fn(ptr);
    } finally {
      mod._free(ptr);
    }
  }

  private estimateMemoryMiB(): number {
    if (!this.mod?.HEAPU8) return 0;
    return Math.round(this.mod.HEAPU8.buffer.byteLength / (1024 * 1024));
  }

  private enginePrewarmStarted = false;

  async prewarmEngineCache(): Promise<void> {
    if (this.enginePrewarmStarted) return;
    this.enginePrewarmStarted = true;
    try {
      const manifest = await this.checkEnginePack();
      if (!manifest) return;
      const versionKey = manifest.fotufilm_commit ?? manifest.negs_commit ?? "v1";
      const cacheName = `${ENGINE_CACHE_PREFIX}${versionKey}`;
      void cleanupOldEngineCaches(cacheName);
      const base = "/engine/vogel";
      await Promise.all([
        fetchEngineAssetCached(cacheName, `${base}/vogel.wasm`),
        fetchEngineAssetCached(cacheName, `${base}/full_catalog.ffpack`),
        fetchEngineAssetCached(cacheName, `${base}/rec2020-reflectance-prior.coeff`),
        fetchEngineAssetCached(cacheName, `${base}/wgsl-bundle.json`),
      ]);
    } catch {
      // Best-effort idle prewarm only.
      this.enginePrewarmStarted = false;
    }
  }

  async init(_preferGpu = true): Promise<LocalEngineStatus> {
    if (this.status.initialized && this.handle && this.mod && this.device) {
      return this.getStatus();
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const manifest = await this.checkEnginePack();
      if (!manifest) {
        throw new Error("Vogel engine pack not installed.");
      }
      const gpu = getNavigatorGpu();
      if (!gpu) {
        throw new Error("WebGPU is unavailable in this browser.");
      }
      const adapter = await gpu.requestAdapter();
      if (!adapter) {
        throw new Error("WebGPU requestAdapter() returned null.");
      }
      const device = await adapter.requestDevice({ requiredFeatures: [] });
      device.addEventListener("uncapturederror", (ev) => {
        console.warn("[Vogel WebGPU]", ev.error?.message || "uncapturederror");
      });
      void device.lost.then((info) => {
        console.warn("[Vogel WebGPU] device lost:", info.reason, info.message);
        if (this.device === device) this.resetRuntime();
      });

      const vogelBase = "/engine/vogel";
      const engineVersionKey = manifest.fotufilm_commit ?? manifest.negs_commit ?? "v1";
      const engineCacheName = `${ENGINE_CACHE_PREFIX}${engineVersionKey}`;
      void cleanupOldEngineCaches(engineCacheName);

      const [vogelMod, presenterMod, wasmAb, packAb, priorAb, bundleAb, defaultsResp] =
        await Promise.all([
          import(/* @vite-ignore */ `${vogelBase}/vogel.mjs`) as Promise<{
            default: (opts?: Record<string, unknown>) => Promise<VogelWasmModule>;
          }>,
          import(/* @vite-ignore */ `${vogelBase}/vogel-webgpu-presenter.js`) as Promise<{
            WebGpuPhotoPresenter: new (dev: GPUDevice) => VogelPresenterInstance;
          }>,
          fetchEngineAssetCached(engineCacheName, `${vogelBase}/vogel.wasm`),
          fetchEngineAssetCached(engineCacheName, `${vogelBase}/full_catalog.ffpack`),
          fetchEngineAssetCached(engineCacheName, `${vogelBase}/rec2020-reflectance-prior.coeff`),
          fetchEngineAssetCached(engineCacheName, `${vogelBase}/wgsl-bundle.json`),
          fetch("/engine/vogel_defaults.json", { credentials: "same-origin", cache: "no-cache" }),
        ]);

      const packBytes = new Uint8Array(packAb);
      const priorBytes = new Uint8Array(priorAb);
      const bundleJson = JSON.parse(new TextDecoder().decode(bundleAb)) as Record<string, unknown>;
      if (defaultsResp.ok) {
        try {
          const parsed = (await defaultsResp.json()) as Partial<VogelDefaultsConfig>;
          this.defaultsConfig = { ...DEFAULT_VOGEL_CONFIG, ...parsed };
        } catch {
          this.defaultsConfig = DEFAULT_VOGEL_CONFIG;
        }
      }
      // Best-effort merge of persisted backend HDR gain config (silently ignored in offline/demo mode).
      try {
        const hdrResp = await fetch("/api/v1/system/hdr-config", {
          credentials: "same-origin",
          cache: "no-cache",
        });
        if (hdrResp.ok) {
          const hdrCfg = (await hdrResp.json()) as {
            hdr_specular_expand?: number;
            hdr_headroom_stops?: number;
            slide_hdr_output_default?: boolean;
          };
          this.setHdrOverrides(hdrCfg);
        }
      } catch {
        // Keep vogel_defaults.json (+0.8 EV) when backend is unreachable.
      }

      const mod = await vogelMod.default({
        wasmBinary: new Uint8Array(wasmAb),
        locateFile: (name: string) => `${vogelBase}/${name}`,
      });
      const wgslSources = new Map<string, string>(
        Object.entries(bundleJson).filter((e): e is [string, string] => typeof e[1] === "string")
      );
      const uboAlign = Math.max(
        device.limits?.minUniformBufferOffsetAlignment || 256,
        device.limits?.minStorageBufferOffsetAlignment || 256,
        256
      );
      const adapterInfo = adapter.info
        ? `${adapter.info.vendor || ""} ${adapter.info.architecture || ""}`.trim()
        : "WebGPU";
      mod._vogelGpu = {
        device,
        deviceName: adapterInfo || "WebGPU",
        wgslSources,
        modules: new Map(),
        computePipelines: new Map(),
        computeByKey: new Map(),
        renderPipelines: new Map(),
        renderByKey: new Map(),
        textures: new Map(),
        buffers: new Map(),
        samplers: new Map(),
        nextId: 1,
        enc: null,
        uboAlign,
        uboArenaSize: 2 * 1024 * 1024,
        uboArena: null,
        uboArenaCap: 0,
        uboOffset: 0,
        retiredUbos: [],
        texReadbackStaging: null,
        bufReadbackStaging: null,
        hadError: false,
        lastError: "",
        submitStartMs: 0,
      };
      installAlignedCopyBufToTex(mod._vogelGpu);

      const packPtr = mod._malloc(packBytes.byteLength);
      mod.HEAPU8.set(packBytes, packPtr);
      const handle = mod._vogel_create(packPtr, packBytes.byteLength);
      mod._free(packPtr);
      if (!handle) {
        throw new Error(`vogel_create failed: ${mod.UTF8ToString(mod._vogel_last_error())}`);
      }

      const priorPtr = mod._malloc(priorBytes.byteLength);
      mod.HEAPU8.set(priorBytes, priorPtr);
      const priorOk = mod._vogel_load_reflectance_prior(handle, priorPtr, priorBytes.byteLength);
      mod._free(priorPtr);
      if (!priorOk) {
        throw new Error(
          `vogel_load_reflectance_prior failed: ${mod.UTF8ToString(mod._vogel_last_error())}`
        );
      }

      const slotCount = Math.max(
        VOGEL_SLOT.COUNT,
        mod._vogel_slot_count ? mod._vogel_slot_count() : VOGEL_SLOT.COUNT
      );
      const presenter = new presenterMod.WebGpuPhotoPresenter(device);
      for (const [layerName, canvas] of this.attachedCanvases) {
        presenter.attachCanvas(layerName, canvas);
      }

      this.device = device;
      this.mod = mod;
      this.presenter = presenter;
      this.handle = handle;
      this.slotCount = slotCount;
      this.slotPtr = mod._malloc(slotCount * 8);
      this.uploadedKey = null;

      this.status = {
        ...this.status,
        packInstalled: true,
        initialized: true,
        backend: "WebGPU (Vogel)",
        calibrationVersion: manifest.calibration_version,
        negsCommit: manifest.fotufilm_commit ?? manifest.negs_commit,
        supportsEdr: Boolean(presenter.capabilities?.supportsExtendedToneMapping),
        memoryMiB: this.estimateMemoryMiB(),
      };
      return this.getStatus();
    })().catch((err) => {
      this.initPromise = null;
      throw err;
    });

    return this.initPromise;
  }

  attachLiveCanvas(layerName: string, canvas: HTMLCanvasElement): void {
    this.attachedCanvases.set(layerName, canvas);
    if (this.presenter) {
      this.presenter.attachCanvas(layerName, canvas);
    }
  }

  detachLiveCanvas(layerName: string): void {
    this.attachedCanvases.delete(layerName);
    if (this.presenter) {
      try {
        this.presenter.detachCanvas(layerName);
      } catch {
        // Ignore teardown errors on unmounted canvases.
      }
    }
  }

  private async ensureProxyUploaded(
    frameId: string,
    flpBuffer: ArrayBuffer | null
  ): Promise<CachedProxy> {
    if (flpBuffer && (!this.cachedProxy || this.cachedProxy.frameId !== frameId)) {
      const decoded = await decodeFlp1(flpBuffer);
      const rgba32f = flpToRec2020Rgba32f(decoded);
      const [hashLo, hashHi] = hashStringPair(`${frameId}:${decoded.width}x${decoded.height}`);
      this.cachedProxy = {
        frameId,
        width: decoded.width,
        height: decoded.height,
        hashLo,
        hashHi,
        rgba32f,
      };
    }
    const proxy = this.cachedProxy;
    if (!proxy || proxy.frameId !== frameId) {
      throw new Error(`No cached linear proxy loaded for frame ${frameId}.`);
    }

    const key = `${proxy.frameId}:${proxy.hashLo}:${proxy.hashHi}`;
    if (this.uploadedKey !== key) {
      const mod = this.mod!;
      const ptr = mod._malloc(proxy.rgba32f.byteLength);
      if (!ptr) throw new Error("Vogel malloc failed for Rec.2020 proxy.");
      try {
        mod.HEAPF32.set(proxy.rgba32f, ptr >> 2);
        const ok = mod._vogel_set_input_rgba32f(
          this.handle,
          ptr,
          proxy.width,
          proxy.height,
          proxy.hashLo,
          proxy.hashHi
        );
        if (!ok) {
          throw new Error(
            `vogel_set_input_rgba32f failed: ${mod.UTF8ToString(mod._vogel_last_error())}`
          );
        }
        this.uploadedKey = key;
      } finally {
        mod._free(ptr);
      }
    }
    return proxy;
  }

  private applyDescriptor(
    params: DarkroomParams,
    w: number,
    h: number,
    forPresenter: boolean
  ) {
    const built = buildVogelSlots(params, w, h, {
      defaults: this.defaultsConfig,
      forPresenter,
      enableHdr:
        forPresenter &&
        this.slideHdrOutputDefault &&
        Boolean(this.presenter?.capabilities?.supportsExtendedToneMapping),
      slotCount: this.slotCount,
    });
    const mod = this.mod!;
    mod._vogel_desc_reset(this.handle);
    this.withCString(built.stockId, (sp) =>
      this.withCString(built.printOrPaper, (pp) =>
        mod._vogel_desc_set_strings(this.handle, sp, pp)
      )
    );
    mod.HEAPF64.set(built.slots, this.slotPtr >> 3);
    mod._vogel_desc_apply_slots(this.handle, this.slotPtr, this.slotCount);
    return built;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  scheduleLiveCanvasRender(
    frameId: string,
    flpBuffer: ArrayBuffer | null,
    params: DarkroomParams,
    layers: string[],
    onDone?: (info: { elapsedMs: number; wantsExtended: boolean }) => void,
    onError?: (err: Error) => void
  ): void {
    const req: PendingLiveRequest = { frameId, flpBuffer, params, layers, onDone, onError };
    if (this.liveInFlight) {
      this.pendingLive = req;
      return;
    }
    void this.runCoalescedLiveLoop(req);
  }

  private async runCoalescedLiveLoop(first: PendingLiveRequest): Promise<void> {
    this.liveInFlight = true;
    let next: PendingLiveRequest | null = first;
    try {
      while (next) {
        const current = next;
        next = null;
        try {
          await this.init(true);
          const t0 = performance.now();
          const proxy = await this.ensureProxyUploaded(current.frameId, current.flpBuffer);
          const built = this.applyDescriptor(current.params, proxy.width, proxy.height, true);

          const mod = this.mod!;
          const texId = await mod.ccall(
            "vogel_render_still_gpu",
            "number",
            ["number", "number", "number", "number", "number", "number", "number"],
            [this.handle, 0, 0, 0, proxy.width, proxy.height, 1],
            { async: true }
          );
          if (!texId) {
            const capiErr = mod.UTF8ToString(mod._vogel_last_error());
            const gpuErr = mod._vogelGpu?.lastError || "";
            throw new Error(`vogel_render_still_gpu failed: ${capiErr || gpuErr || "unknown"}`);
          }
          const texRec = mod._vogelGpu?.textures.get(texId);
          if (!texRec?.tex) throw new Error(`Missing Vogel GPU texture ${texId}`);

          const presenter = this.presenter!;
          const wantsExtended =
            built.wantsExtended && Boolean(presenter.capabilities?.supportsExtendedToneMapping);
          for (const layerName of current.layers) {
            if (!this.attachedCanvases.has(layerName)) continue;
            const fid = presenter.captureTexture({
              layer: layerName,
              tex: texRec.tex,
              width: proxy.width,
              height: proxy.height,
              format: "rgba16float",
              isLinear: true,
              wantsExtended,
              colorSpace: "display-p3",
              bypassEncode: false,
            });
            presenter.show(fid);
          }
          await this.device!.queue.onSubmittedWorkDone();
          const elapsedMs = Number((performance.now() - t0).toFixed(1));
          this.status.memoryMiB = this.estimateMemoryMiB();
          current.onDone?.({ elapsedMs, wantsExtended });
        } catch (err) {
          current.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
        next = this.pendingLive;
        this.pendingLive = null;
      }
    } finally {
      this.liveInFlight = false;
    }
  }

  /**
   * Render a zero-CPU-readback linear Display-P3 `rgba16float` texture owned by
   * the caller (for M3.1 WebGPU 3D Slide Mount). Caller MUST call `texture.destroy()`.
   */
  async renderLinearP3TextureForSlide(
    frameId: string,
    flpBuffer: ArrayBuffer | null,
    params: DarkroomParams
  ): Promise<{
    device: GPUDevice;
    texture: GPUTexture;
    width: number;
    height: number;
    wantsExtended: boolean;
  }> {
    return this.enqueue(async () => {
      await this.init(true);
      const proxy = await this.ensureProxyUploaded(frameId, flpBuffer);
      const built = this.applyDescriptor(params, proxy.width, proxy.height, true);

      const mod = this.mod!;
      const texId = await mod.ccall(
        "vogel_render_still_gpu",
        "number",
        ["number", "number", "number", "number", "number", "number", "number"],
        [this.handle, 0, 0, 0, proxy.width, proxy.height, 1],
        { async: true }
      );
      if (!texId) {
        const capiErr = mod.UTF8ToString(mod._vogel_last_error());
        const gpuErr = mod._vogelGpu?.lastError || "";
        throw new Error(`vogel_render_still_gpu failed: ${capiErr || gpuErr || "unknown"}`);
      }
      const texRec = mod._vogelGpu?.textures.get(texId);
      if (!texRec?.tex) throw new Error(`Missing Vogel GPU texture ${texId}`);

      const device = this.device!;
      const outTex = device.createTexture({
        label: "SlideMount3D_LinearP3",
        size: [proxy.width, proxy.height, 1],
        format: "rgba16float",
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.RENDER_ATTACHMENT,
      });
      const enc = device.createCommandEncoder({ label: "SlideMount3D_CopyEnc" });
      enc.copyTextureToTexture(
        { texture: texRec.tex },
        { texture: outTex },
        { width: proxy.width, height: proxy.height, depthOrArrayLayers: 1 }
      );
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();

      const wantsExtended =
        built.wantsExtended &&
        Boolean(this.presenter?.capabilities?.supportsExtendedToneMapping) &&
        this.slideHdrOutputDefault;
      return {
        device,
        texture: outTex,
        width: proxy.width,
        height: proxy.height,
        wantsExtended,
      };
    });
  }

  async renderFrameFromFlp(
    frameId: string,
    flpBuffer: ArrayBuffer | null,
    params: DarkroomParams,
    options?: { maxDim?: number; interactive?: boolean; jpegQuality?: number }
  ): Promise<LocalRenderOutput> {
    return this.enqueue(async () => {
      await this.init(true);
      const t0 = performance.now();
      const proxy = await this.ensureProxyUploaded(frameId, flpBuffer);
      this.applyDescriptor(params, proxy.width, proxy.height, false);

      const mod = this.mod!;
      const byteLen = proxy.width * proxy.height * 4;
      const outPtr = mod._malloc(byteLen);
      if (!outPtr) throw new Error("Vogel WASM malloc failed for RGBA8 readback.");
      let rgbaCopy: Uint8ClampedArray;
      try {
        const ok = await mod.ccall(
          "vogel_render_still",
          "number",
          ["number", "number", "number", "number", "number", "number", "number"],
          [this.handle, 0, 0, proxy.width, proxy.height, 8, outPtr],
          { async: true }
        );
        if (!ok) {
          throw new Error(
            `vogel_render_still failed: ${mod.UTF8ToString(mod._vogel_last_error())}`
          );
        }
        rgbaCopy = new Uint8ClampedArray(mod.HEAPU8.slice(outPtr, outPtr + byteLen).buffer);
      } finally {
        mod._free(outPtr);
      }

      const canvas = this.readbackCanvas ?? document.createElement("canvas");
      this.readbackCanvas = canvas;
      const maxDim = options?.maxDim ?? 1200;
      const scale = Math.min(1, maxDim / Math.max(proxy.width, proxy.height));
      const outW = Math.max(1, Math.round(proxy.width * scale));
      const outH = Math.max(1, Math.round(proxy.height * scale));
      if (canvas.width !== proxy.width || canvas.height !== proxy.height) {
        canvas.width = proxy.width;
        canvas.height = proxy.height;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2D canvas context unavailable.");
      ctx.putImageData(new ImageData(rgbaCopy as ImageDataArray, proxy.width, proxy.height), 0, 0);

      let encodeCanvas = canvas;
      if (outW !== proxy.width || outH !== proxy.height) {
        const scaled = document.createElement("canvas");
        scaled.width = outW;
        scaled.height = outH;
        const sctx = scaled.getContext("2d");
        if (!sctx) throw new Error("2D canvas context unavailable.");
        sctx.drawImage(canvas, 0, 0, outW, outH);
        encodeCanvas = scaled;
      }

      const quality = options?.jpegQuality ?? 0.88;
      const blob = await new Promise<Blob>((resolve, reject) => {
        encodeCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Canvas JPEG encoding returned empty blob."))),
          "image/jpeg",
          quality
        );
      });

      const elapsedMs = Number((performance.now() - t0).toFixed(1));
      this.status.memoryMiB = this.estimateMemoryMiB();
      return {
        blob,
        width: outW,
        height: outH,
        backend: "WebGPU (Vogel)",
        elapsedMs,
        memoryMiB: this.status.memoryMiB,
        calibrationVersion: this.status.calibrationVersion ?? "vogel-1.0.0-hdr0p8",
      };
    });
  }
}

export const localDarkroomEngine = new LocalDarkroomEngineClient();
