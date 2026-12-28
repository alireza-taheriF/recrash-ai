export type BackendMode = "auto" | "webgpu" | "wasm" | "cpu";
export type ActiveBackend = "webgpu" | "wasm" | "cpu";
export type ExecutionProviderName = "webgpu" | "wasm";

export type CacheState =
  | "memory-hit"
  | "cache-storage-hit"
  | "network-fetch"
  | "bypass"
  | "unavailable";

export type IntegrityState = "pending" | "verified" | "mismatch" | "error";

export type DetectionMode = "yolox-onnx" | "color-segmentation";

export type DetectionProvenance =
  | "neural-onnx-detection"
  | "synthetic-color-proxy";

export type VehicleLabel = "bike" | "car" | "motorcycle" | "bus" | "truck";

export type VehicleClassId = 1 | 2 | 3 | 5 | 7;

export type FrameOrientation = "landscape" | "portrait" | "square";

export interface ModelManifest {
  schemaVersion: string;
  modelId: string;
  version: string;
  path: string;
  sha256: string;
  byteLength: number;
  license: string;
  licensePath: string;
  upstreamUrl: string;
  runtime: {
    name: string;
    version: string;
    license: string;
    licensePath: string;
    wasmEntry: string;
    wasmBinary: string;
    wasmGlue: string;
  };
  preprocess: {
    inputSize: number;
    colorOrder: "BGR";
    layout: "NCHW";
    dtype: "float32";
    alignment: "top-left";
    resizeMode: "nearest";
    padValue: number;
  };
  postprocess: {
    strides: readonly number[];
    numClasses: number;
    scoreThreshold: number;
    nmsIouThreshold: number;
    classAgnosticNms: boolean;
    supportedClasses: Record<string, VehicleLabel>;
  };
}

export interface PreprocessGeometry {
  sourceWidth: number;
  sourceHeight: number;
  orientation: FrameOrientation;
  inputSize: number;
  scale: number;
  resizedWidth: number;
  resizedHeight: number;
  padRight: number;
  padBottom: number;
  padValue: number;
}

export interface PreprocessOutput {
  tensorData: Float32Array;
  shape: readonly [1, 3, number, number];
  geometry: PreprocessGeometry;
}

export interface RawDetectionBox {
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
  objectness: number;
  classScore: number;
  classId: VehicleClassId;
  label: VehicleLabel;
  provenance: "neural-onnx-detection";
}

export interface ColorProxyBox {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  label: "blue" | "red";
  provenance: "synthetic-color-proxy";
}

export interface PostprocessOptions {
  scoreThreshold?: number;
  nmsIouThreshold?: number;
  strides?: readonly number[];
  clampToFrame?: boolean;
}

export interface DecodeResult {
  candidates: RawDetectionBox[];
  rawCandidateCount: number;
  droppedByBoundsCount: number;
}

export interface PostprocessResult {
  boxes: RawDetectionBox[];
  rawCandidateCount: number;
  postNmsCount: number;
  droppedByBoundsCount: number;
}

export interface RuntimeCapabilities {
  webgpu: boolean;
  webgpuAdapter: boolean;
  webgpuAdapterInfo: string | null;
  wasm: boolean;
  wasmSimd: boolean;
  wasmThreads: boolean;
  crossOriginIsolated: boolean;
  cacheStorage: boolean;
  subtleCrypto: boolean;
  hardwareConcurrency: number;
}

export interface BackendPlan {
  requestedBackend: BackendMode;
  executionProviders: ExecutionProviderName[];
  preferCpuMode: boolean;
  wasmNumThreads: number;
  wasmSimd: boolean;
  skippedProviders: Array<{
    provider: ExecutionProviderName;
    reason: string;
  }>;
}

export type ProgressStage =
  | "probing"
  | "downloading"
  | "verifying"
  | "initializing"
  | "ready"
  | "error";

export interface ProgressEvent {
  stage: ProgressStage;
  loadedBytes: number;
  totalBytes: number;
  ratio: number;
  cacheState: CacheState;
  integrityState: IntegrityState;
  message: string;
}

export interface IntegrityCheckResult {
  ok: boolean;
  integrityState: IntegrityState;
  actualSha256: string | null;
  expectedSha256: string;
  actualByteLength: number;
  expectedByteLength: number | null;
  error?: string;
}

export interface BackendTelemetry {
  mode: DetectionMode;
  provenance: DetectionProvenance;
  requestedBackend: BackendMode;
  activeBackend: ActiveBackend | null;
  executionProvider: ExecutionProviderName | null;
  executionProvidersTried: ExecutionProviderName[];
  fallbackOccurred: boolean;
  fallbackReason: string | null;
  wasmNumThreads: number;
  ortVersion: string;
  modelId: string;
  modelPath: string;
  modelSha256: string;
  modelByteLength: number;
  cacheState: CacheState;
  integrityState: IntegrityState;
  loadTimeMs: number;
  verifyTimeMs: number;
  initTimeMs: number;
  preprocessMs: number;
  inferenceMs: number;
  postprocessMs: number;
  totalMs: number;
  rawCandidateCount: number;
  postNmsCount: number;
  droppedByBoundsCount: number;
  geometry: PreprocessGeometry | null;
}

export interface InitOptions {
  backend?: BackendMode;
  modelPath?: string;
  expectedSha256?: string;
  expectedByteLength?: number;
  bypassCache?: boolean;
  allowFallback?: boolean;
  disableGpu?: boolean;
  forceProviderFailure?: ExecutionProviderName[];
  forceInitFailure?: boolean;
}

export interface DetectOptions extends InitOptions {
  scoreThreshold?: number;
  nmsIouThreshold?: number;
  targetAnalysisWidth?: number;
}

export interface InitResult {
  ok: true;
  capabilities: RuntimeCapabilities;
  telemetry: BackendTelemetry;
}

export interface DetectionResult {
  ok: true;
  mode: "yolox-onnx";
  provenance: "neural-onnx-detection";
  boxes: RawDetectionBox[];
  geometry: PreprocessGeometry;
  telemetry: BackendTelemetry;
}

export interface ColorSegmentationResult {
  ok: true;
  mode: "color-segmentation";
  provenance: "synthetic-color-proxy";
  boxes: ColorProxyBox[];
  sourceWidth: number;
  sourceHeight: number;
  totalMs: number;
}

export interface WorkerErrorResult {
  ok: false;
  code:
    | "INTEGRITY_ERROR"
    | "INIT_ERROR"
    | "INFERENCE_ERROR"
    | "INVALID_INPUT"
    | "UNSUPPORTED_MODE"
    | "ABORTED";
  message: string;
  telemetry?: Partial<BackendTelemetry>;
}

export type WorkerRequest =
  | {
      type: "probe";
      requestId: string;
      disableGpu?: boolean;
    }
  | {
      type: "init";
      requestId: string;
      options?: InitOptions;
    }
  | {
      type: "detect";
      requestId: string;
      w: number;
      h: number;
      data: Uint8ClampedArray;
      options?: DetectOptions;
    }
  | {
      type: "color";
      requestId: string;
      w: number;
      h: number;
      data: Uint8ClampedArray;
    }
  | {
      type: "status";
      requestId: string;
    }
  | {
      type: "dispose";
      requestId: string;
    };

export type WorkerResponse =
  | {
      type: "progress";
      requestId: string;
      event: ProgressEvent;
    }
  | {
      type: "result";
      requestId: string;
      payload:
        | { ok: true; capabilities: RuntimeCapabilities }
        | InitResult
        | DetectionResult
        | ColorSegmentationResult
        | {
            ok: true;
            initialized: boolean;
            capabilities: RuntimeCapabilities | null;
            telemetry: BackendTelemetry | null;
          }
        | { ok: true; disposed: true }
        | WorkerErrorResult;
    };
