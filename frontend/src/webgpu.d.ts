// Minimal ambient WebGPU type declarations for strict `tsc -b` builds
// without adding `@webgpu/types` to package-lock.json.

type GPUTextureFormat =
  | "rgba8unorm"
  | "rgba8unorm-srgb"
  | "bgra8unorm"
  | "bgra8unorm-srgb"
  | "rgba16float"
  | "depth24plus"
  | (string & {});

interface GPUAdapterInfo {
  readonly vendor?: string;
  readonly architecture?: string;
  readonly device?: string;
  readonly description?: string;
}

interface GPUSupportedLimits {
  readonly minUniformBufferOffsetAlignment?: number;
  readonly minStorageBufferOffsetAlignment?: number;
}

interface GPUDeviceLostInfo {
  readonly reason: string;
  readonly message: string;
}

interface GPUUncapturedErrorEvent extends Event {
  readonly error?: { readonly message?: string };
}

interface GPUTextureView {}

interface GPUTexture {
  createView(descriptor?: Record<string, unknown>): GPUTextureView;
  destroy(): void;
}

interface GPUBuffer {
  destroy(): void;
}

interface GPUSampler {}

interface GPUBindGroupLayout {}

interface GPUBindGroup {}

interface GPUCompilationMessage {
  readonly message: string;
  readonly type: "error" | "warning" | "info";
  readonly lineNum: number;
  readonly linePos: number;
}

interface GPUCompilationInfo {
  readonly messages: ReadonlyArray<GPUCompilationMessage>;
}

interface GPUShaderModule {
  getCompilationInfo?(): Promise<GPUCompilationInfo>;
}

interface GPURenderPipeline {
  getBindGroupLayout(index: number): GPUBindGroupLayout;
}

interface GPUComputePipeline {
  getBindGroupLayout(index: number): GPUBindGroupLayout;
}

interface GPUCommandBuffer {}

interface GPUComputePassEncoder {
  setPipeline(pipeline: GPUComputePipeline): void;
  setBindGroup(index: number, bindGroup: GPUBindGroup): void;
  dispatchWorkgroups(workgroupCountX: number, workgroupCountY?: number, workgroupCountZ?: number): void;
  end(): void;
}

interface GPURenderPassEncoder {
  setPipeline(pipeline: GPURenderPipeline): void;
  setBindGroup(index: number, bindGroup: GPUBindGroup): void;
  setVertexBuffer(slot: number, buffer: GPUBuffer): void;
  setIndexBuffer(buffer: GPUBuffer, indexFormat: "uint16" | "uint32"): void;
  drawIndexed(indexCount: number): void;
  end(): void;
}

interface GPUCommandEncoder {
  copyTextureToTexture(
    source: { texture: GPUTexture },
    destination: { texture: GPUTexture },
    copySize:
      | readonly [number, number?, number?]
      | { width: number; height?: number; depthOrArrayLayers?: number }
  ): void;
  copyBufferToTexture(
    source: { buffer: GPUBuffer; offset?: number; bytesPerRow?: number; rowsPerImage?: number },
    destination: { texture: GPUTexture; origin?: readonly [number, number?, number?] },
    copySize:
      | readonly [number, number?, number?]
      | { width: number; height?: number; depthOrArrayLayers?: number }
  ): void;
  beginComputePass(descriptor?: { label?: string }): GPUComputePassEncoder;
  beginRenderPass(descriptor: {
    colorAttachments: Array<{
      view: GPUTextureView;
      loadOp: "clear" | "load";
      storeOp: "store" | "discard";
      clearValue?: { r: number; g: number; b: number; a: number };
    }>;
    depthStencilAttachment?: {
      view: GPUTextureView;
      depthLoadOp: "clear" | "load";
      depthStoreOp: "store" | "discard";
      depthClearValue?: number;
    };
  }): GPURenderPassEncoder;
  finish(): GPUCommandBuffer;
}

interface GPUQueue {
  submit(commandBuffers: Iterable<GPUCommandBuffer>): void;
  onSubmittedWorkDone(): Promise<void>;
  writeBuffer(
    buffer: GPUBuffer,
    bufferOffset: number,
    data: ArrayBufferLike | ArrayBufferView,
    dataOffset?: number,
    size?: number
  ): void;
  writeTexture(
    destination: { texture: GPUTexture },
    data: ArrayBufferLike | ArrayBufferView,
    dataLayout: { offset?: number; bytesPerRow?: number; rowsPerImage?: number },
    size: readonly [number, number?, number?]
  ): void;
  copyExternalImageToTexture(
    source: { source: ImageBitmap | HTMLCanvasElement | OffscreenCanvas },
    destination: { texture: GPUTexture },
    copySize: readonly [number, number?, number?]
  ): void;
}

interface GPUDevice extends EventTarget {
  readonly queue: GPUQueue;
  readonly limits?: GPUSupportedLimits;
  readonly lost: Promise<GPUDeviceLostInfo>;
  addEventListener(
    type: "uncapturederror",
    listener: (ev: GPUUncapturedErrorEvent) => void,
    options?: boolean | AddEventListenerOptions
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ): void;
  createTexture(descriptor: {
    label?: string;
    size: readonly [number, number?, number?];
    format: GPUTextureFormat;
    usage: number;
  }): GPUTexture;
  createBuffer(descriptor: {
    label?: string;
    size: number;
    usage: number;
  }): GPUBuffer;
  createSampler(descriptor?: {
    magFilter?: "nearest" | "linear";
    minFilter?: "nearest" | "linear";
    addressModeU?: "clamp-to-edge" | "repeat" | "mirror-repeat";
    addressModeV?: "clamp-to-edge" | "repeat" | "mirror-repeat";
  }): GPUSampler;
  createShaderModule(descriptor: { label?: string; code: string }): GPUShaderModule;
  createRenderPipeline(descriptor: Record<string, unknown>): GPURenderPipeline;
  createRenderPipelineAsync(descriptor: Record<string, unknown>): Promise<GPURenderPipeline>;
  createComputePipeline(descriptor: {
    label?: string;
    layout: "auto" | Record<string, unknown>;
    compute: { module: GPUShaderModule; entryPoint: string };
  }): GPUComputePipeline;
  createBindGroup(descriptor: {
    layout: GPUBindGroupLayout;
    entries: Array<{
      binding: number;
      resource:
        | { buffer: GPUBuffer; offset?: number; size?: number }
        | GPUTextureView
        | GPUSampler;
    }>;
  }): GPUBindGroup;
  createCommandEncoder(descriptor?: { label?: string }): GPUCommandEncoder;
}

interface GPUAdapter {
  readonly info?: GPUAdapterInfo;
  requestDevice(descriptor?: { requiredFeatures?: string[] }): Promise<GPUDevice>;
}

interface GPU {
  requestAdapter(options?: Record<string, unknown>): Promise<GPUAdapter | null>;
  getPreferredCanvasFormat(): GPUTextureFormat;
}

interface GPUCanvasConfiguration {
  device: GPUDevice;
  format: GPUTextureFormat;
  colorSpace?: string;
  alphaMode?: "opaque" | "premultiplied";
  toneMapping?: { mode: "standard" | "extended" };
}

interface GPUCanvasContext {
  configure(configuration: GPUCanvasConfiguration): void;
  unconfigure(): void;
  getCurrentTexture(): GPUTexture;
}

declare const GPUBufferUsage: {
  readonly MAP_READ: number;
  readonly MAP_WRITE: number;
  readonly COPY_SRC: number;
  readonly COPY_DST: number;
  readonly INDEX: number;
  readonly VERTEX: number;
  readonly UNIFORM: number;
  readonly STORAGE: number;
  readonly INDIRECT: number;
  readonly QUERY_RESOLVE: number;
};

declare const GPUTextureUsage: {
  readonly COPY_SRC: number;
  readonly COPY_DST: number;
  readonly TEXTURE_BINDING: number;
  readonly STORAGE_BINDING: number;
  readonly RENDER_ATTACHMENT: number;
};

interface Navigator {
  readonly gpu?: GPU;
}

interface HTMLCanvasElement {
  getContext(contextId: "webgpu"): GPUCanvasContext | null;
}
