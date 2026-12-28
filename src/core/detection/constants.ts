import type { ModelManifest, VehicleClassId, VehicleLabel } from "./types";

export const PINNED_MODEL_ID = "yolox-nano-0.1.1rc0";
export const PINNED_MODEL_VERSION = "0.1.1rc0";
export const PINNED_MODEL_PATH = "/nano.onnx";
export const PINNED_MODEL_SHA256 =
  "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d";
export const PINNED_MODEL_BYTE_LENGTH = 3659407;

export const ORT_VERSION = "1.31.1";
export const MODEL_CACHE_NAME = "recrash-models-v1";

export const YOLOX_INPUT_SIZE = 416;
export const YOLOX_PAD_VALUE = 114;
export const YOLOX_STRIDES: readonly number[] = [8, 16, 32];
export const YOLOX_NUM_CLASSES = 80;
export const YOLOX_ROW_LENGTH = 5 + YOLOX_NUM_CLASSES;
export const YOLOX_SCORE_THRESHOLD = 0.25;
export const YOLOX_NMS_IOU_THRESHOLD = 0.45;
export const ANALYSIS_RASTER_WIDTH = 480;

export const VEHICLE_CLASS_IDS: readonly VehicleClassId[] = [1, 2, 3, 5, 7];

export const VEHICLE_CLASS_LABELS: Record<VehicleClassId, VehicleLabel> = {
  1: "bike",
  2: "car",
  3: "motorcycle",
  5: "bus",
  7: "truck",
};

export const PINNED_MODEL_MANIFEST: ModelManifest = {
  schemaVersion: "1.0.0",
  modelId: PINNED_MODEL_ID,
  version: PINNED_MODEL_VERSION,
  path: PINNED_MODEL_PATH,
  sha256: PINNED_MODEL_SHA256,
  byteLength: PINNED_MODEL_BYTE_LENGTH,
  license: "Apache-2.0",
  licensePath: "/LICENSE-YOLOX",
  upstreamUrl:
    "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_nano.onnx",
  runtime: {
    name: "onnxruntime-web",
    version: ORT_VERSION,
    license: "MIT",
    licensePath: "/LICENSE-ORT",
    wasmEntry: "/ort.wasm.min.mjs",
    wasmBinary: "/ort-wasm-simd-threaded.wasm",
    wasmGlue: "/ort-wasm-simd-threaded.mjs",
  },
  preprocess: {
    inputSize: YOLOX_INPUT_SIZE,
    colorOrder: "BGR",
    layout: "NCHW",
    dtype: "float32",
    alignment: "top-left",
    resizeMode: "nearest",
    padValue: YOLOX_PAD_VALUE,
  },
  postprocess: {
    strides: YOLOX_STRIDES,
    numClasses: YOLOX_NUM_CLASSES,
    scoreThreshold: YOLOX_SCORE_THRESHOLD,
    nmsIouThreshold: YOLOX_NMS_IOU_THRESHOLD,
    classAgnosticNms: true,
    supportedClasses: {
      "1": "bike",
      "2": "car",
      "3": "motorcycle",
      "5": "bus",
      "7": "truck",
    },
  },
};
