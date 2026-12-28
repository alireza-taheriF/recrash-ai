import { detect as detectColor } from "./color.mjs";

const PINNED_MODEL_ID = "yolox-nano-0.1.1rc0";
const PINNED_MODEL_PATH = "/nano.onnx";
const PINNED_MODEL_SHA256 =
  "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d";
const PINNED_MODEL_BYTE_LENGTH = 3659407;
const ORT_VERSION = "1.31.1";
const MODEL_CACHE_NAME = "recrash-models-v1";

const INPUT_SIZE = 416;
const PAD_VALUE = 114;
const STRIDES = [8, 16, 32];
const ROW_LENGTH = 85;
const DEFAULT_SCORE_THRESHOLD = 0.25;
const DEFAULT_NMS_IOU_THRESHOLD = 0.45;
const VEHICLE_CLASS_IDS = [1, 2, 3, 5, 7];
const VEHICLE_LABELS = {
  1: "bike",
  2: "car",
  3: "motorcycle",
  5: "bus",
  7: "truck",
};

// Minimal valid WebAssembly module exercising a v128 SIMD instruction
const WASM_SIMD_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8,
  0, 65, 0, 253, 15, 253, 98, 11,
]);

const memoryModelCache = new Map();

let session = null;
let ortModule = null;
let activeBackend = null;
let activeProvider = null;
let activeSessionConfigKey = null;
let cachedCapabilities = null;
let lastTelemetry = null;

function nowMs() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function detectWasmSimd() {
  if (typeof WebAssembly !== "object" || typeof WebAssembly.validate !== "function") {
    return false;
  }
  try {
    return WebAssembly.validate(WASM_SIMD_PROBE_BYTES);
  } catch {
    return false;
  }
}

async function probeCapabilities(disableGpu = false) {
  const nav = typeof navigator !== "undefined" ? navigator : null;
  const hasWebGpuApi = !disableGpu && Boolean(nav && nav.gpu && nav.gpu.requestAdapter);
  let webgpuAdapter = false;
  let webgpuAdapterInfo = null;

  if (hasWebGpuApi) {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        webgpuAdapter = true;
        if (adapter.info) {
          const parts = [
            adapter.info.vendor,
            adapter.info.architecture,
            adapter.info.description,
          ].filter(Boolean);
          webgpuAdapterInfo = parts.length ? parts.join(" / ") : "available";
        } else {
          webgpuAdapterInfo = adapter.name || "available";
        }
      }
    } catch {
      webgpuAdapter = false;
      webgpuAdapterInfo = null;
    }
  }

  const wasm = typeof WebAssembly === "object" && WebAssembly !== null;
  const wasmSimd = detectWasmSimd();
  const isolated = Boolean(globalThis.crossOriginIsolated);
  const wasmThreads =
    wasm && isolated && typeof SharedArrayBuffer === "function";

  return {
    webgpu: hasWebGpuApi,
    webgpuAdapter,
    webgpuAdapterInfo,
    wasm,
    wasmSimd,
    wasmThreads,
    crossOriginIsolated: isolated,
    cacheStorage: typeof caches !== "undefined",
    subtleCrypto: Boolean(globalThis.crypto && globalThis.crypto.subtle && globalThis.crypto.subtle.digest),
    hardwareConcurrency: Math.max(1, Number(nav && nav.hardwareConcurrency) || 1),
  };
}

function classifyOrientation(w, h) {
  if (w > h) return "landscape";
  if (h > w) return "portrait";
  return "square";
}

function computePreprocessGeometry(sourceWidth, sourceHeight) {
  if (
    !Number.isInteger(sourceWidth) ||
    !Number.isInteger(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    throw new RangeError(`Invalid frame dimensions: ${sourceWidth}x${sourceHeight}`);
  }
  const scale = INPUT_SIZE / Math.max(sourceWidth, sourceHeight);
  const resizedWidth = Math.min(INPUT_SIZE, Math.floor(sourceWidth * scale));
  const resizedHeight = Math.min(INPUT_SIZE, Math.floor(sourceHeight * scale));
  return {
    sourceWidth,
    sourceHeight,
    orientation: classifyOrientation(sourceWidth, sourceHeight),
    inputSize: INPUT_SIZE,
    scale,
    resizedWidth,
    resizedHeight,
    padRight: INPUT_SIZE - resizedWidth,
    padBottom: INPUT_SIZE - resizedHeight,
    padValue: PAD_VALUE,
  };
}

function preprocessRgbaToBgr(rgba, w, h) {
  const geometry = computePreprocessGeometry(w, h);
  if (!rgba || rgba.length < w * h * 4) {
    throw new RangeError(
      `RGBA buffer too short: got ${rgba ? rgba.length : 0}, expected at least ${w * h * 4}`,
    );
  }
  const planeSize = INPUT_SIZE * INPUT_SIZE;
  const tensorData = new Float32Array(3 * planeSize).fill(PAD_VALUE);
  const { scale, resizedWidth, resizedHeight } = geometry;
  const maxSrcX = w - 1;
  const maxSrcY = h - 1;

  for (let y = 0; y < resizedHeight; y++) {
    const srcY = Math.min(maxSrcY, Math.floor(y / scale));
    const srcRow = srcY * w;
    const dstRow = y * INPUT_SIZE;
    for (let x = 0; x < resizedWidth; x++) {
      const srcX = Math.min(maxSrcX, Math.floor(x / scale));
      const j = (srcRow + srcX) * 4;
      const dst = dstRow + x;
      tensorData[dst] = rgba[j + 2];
      tensorData[planeSize + dst] = rgba[j + 1];
      tensorData[2 * planeSize + dst] = rgba[j];
    }
  }
  return { tensorData, geometry };
}

function computeIoU(a, b) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  if (union <= 0 || !Number.isFinite(union)) return 0;
  return inter / union;
}

function postprocessYolox(out, geometry, scoreThreshold, nmsIouThreshold) {
  const { inputSize, scale, sourceWidth, sourceHeight } = geometry;
  const candidates = [];
  let rawCandidateCount = 0;
  let droppedByBoundsCount = 0;
  let offset = 0;

  for (const stride of STRIDES) {
    const grid = inputSize / stride;
    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++, offset += ROW_LENGTH) {
        let bestClassId = VEHICLE_CLASS_IDS[0];
        let bestClassScore = out[offset + 5 + bestClassId];
        for (let k = 1; k < VEHICLE_CLASS_IDS.length; k++) {
          const cid = VEHICLE_CLASS_IDS[k];
          const clsScore = out[offset + 5 + cid];
          if (clsScore > bestClassScore) {
            bestClassScore = clsScore;
            bestClassId = cid;
          }
        }
        const objectness = out[offset + 4];
        const score = objectness * bestClassScore;
        if (!Number.isFinite(score) || score < scoreThreshold) continue;

        rawCandidateCount++;

        const rawW = (Math.exp(out[offset + 2]) * stride) / scale;
        const rawH = (Math.exp(out[offset + 3]) * stride) / scale;
        const cx = ((out[offset] + gx) * stride) / scale;
        const cy = ((out[offset + 1] + gy) * stride) / scale;

        if (
          !Number.isFinite(rawW) ||
          !Number.isFinite(rawH) ||
          !Number.isFinite(cx) ||
          !Number.isFinite(cy) ||
          rawW <= 0 ||
          rawH <= 0
        ) {
          droppedByBoundsCount++;
          continue;
        }

        const x1 = Math.max(0, Math.min(sourceWidth, cx - rawW / 2));
        const y1 = Math.max(0, Math.min(sourceHeight, cy - rawH / 2));
        const x2 = Math.max(0, Math.min(sourceWidth, cx + rawW / 2));
        const y2 = Math.max(0, Math.min(sourceHeight, cy + rawH / 2));
        const bw = x2 - x1;
        const bh = y2 - y1;
        if (bw <= 0 || bh <= 0) {
          droppedByBoundsCount++;
          continue;
        }

        candidates.push({
          x: x1,
          y: y1,
          w: bw,
          h: bh,
          score,
          objectness,
          classScore: bestClassScore,
          classId: bestClassId,
          label: VEHICLE_LABELS[bestClassId],
          provenance: "neural-onnx-detection",
        });
      }
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.x !== b.x) return a.x - b.x;
    if (a.y !== b.y) return a.y - b.y;
    if (a.w !== b.w) return a.w - b.w;
    return a.h - b.h;
  });

  const keep = [];
  for (const candidate of candidates) {
    let suppressed = false;
    for (const kept of keep) {
      if (computeIoU(kept, candidate) > nmsIouThreshold) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) keep.push(candidate);
  }

  return {
    boxes: keep,
    rawCandidateCount,
    postNmsCount: keep.length,
    droppedByBoundsCount,
  };
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

async function readResponseWithProgress(response, fallbackTotal, cacheState, emitProgress) {
  const headerLen = Number(response.headers && response.headers.get("content-length")) || 0;
  const totalBytes = headerLen > 0 ? headerLen : fallbackTotal;

  if (!response.body || typeof response.body.getReader !== "function") {
    const buffer = await response.arrayBuffer();
    emitProgress({
      stage: "downloading",
      loadedBytes: buffer.byteLength,
      totalBytes: totalBytes || buffer.byteLength,
      ratio: 1,
      cacheState,
      integrityState: "pending",
      message: `Loaded ${buffer.byteLength} bytes`,
    });
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let loadedBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      loadedBytes += value.byteLength;
      const denom = totalBytes > 0 ? totalBytes : loadedBytes;
      emitProgress({
        stage: "downloading",
        loadedBytes,
        totalBytes: denom,
        ratio: Math.min(1, denom > 0 ? loadedBytes / denom : 0),
        cacheState,
        integrityState: "pending",
        message: `Loading model (${loadedBytes} / ${denom} bytes)`,
      });
    }
  }

  const merged = new Uint8Array(loadedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

async function loadVerifiedModel(options, emitProgress) {
  const modelPath = options.modelPath || PINNED_MODEL_PATH;
  const expectedSha256 = options.expectedSha256 || PINNED_MODEL_SHA256;
  const expectedByteLength =
    options.expectedByteLength === undefined
      ? PINNED_MODEL_BYTE_LENGTH
      : options.expectedByteLength;
  const bypassCache = Boolean(options.bypassCache);
  const cacheKey = `${modelPath}#${expectedSha256}`;

  const loadStart = nowMs();

  if (!bypassCache && memoryModelCache.has(cacheKey)) {
    const cached = memoryModelCache.get(cacheKey);
    const verifyStart = nowMs();
    const digest = await sha256Hex(cached);
    const verifyTimeMs = nowMs() - verifyStart;
    if (
      (expectedByteLength === null || cached.byteLength === expectedByteLength) &&
      digest === expectedSha256
    ) {
      emitProgress({
        stage: "verifying",
        loadedBytes: cached.byteLength,
        totalBytes: cached.byteLength,
        ratio: 1,
        cacheState: "memory-hit",
        integrityState: "verified",
        message: "Verified pinned model from memory cache",
      });
      return {
        bytes: cached,
        cacheState: "memory-hit",
        integrityState: "verified",
        loadTimeMs: nowMs() - loadStart,
        verifyTimeMs,
        modelPath,
        expectedSha256,
      };
    }
    memoryModelCache.delete(cacheKey);
  }

  let cacheHandle = null;
  let cacheState = bypassCache
    ? "bypass"
    : typeof caches !== "undefined"
      ? "network-fetch"
      : "unavailable";

  if (!bypassCache && typeof caches !== "undefined") {
    try {
      cacheHandle = await caches.open(MODEL_CACHE_NAME);
      const cachedRes = await cacheHandle.match(modelPath);
      if (cachedRes && cachedRes.ok) {
        const bytes = await readResponseWithProgress(
          cachedRes,
          expectedByteLength || 0,
          "cache-storage-hit",
          emitProgress,
        );
        const verifyStart = nowMs();
        const digest = await sha256Hex(bytes);
        const verifyTimeMs = nowMs() - verifyStart;
        if (
          (expectedByteLength === null || bytes.byteLength === expectedByteLength) &&
          digest === expectedSha256
        ) {
          memoryModelCache.set(cacheKey, bytes);
          emitProgress({
            stage: "verifying",
            loadedBytes: bytes.byteLength,
            totalBytes: bytes.byteLength,
            ratio: 1,
            cacheState: "cache-storage-hit",
            integrityState: "verified",
            message: "Verified pinned model from Cache Storage",
          });
          return {
            bytes,
            cacheState: "cache-storage-hit",
            integrityState: "verified",
            loadTimeMs: nowMs() - loadStart,
            verifyTimeMs,
            modelPath,
            expectedSha256,
          };
        }
        await cacheHandle.delete(modelPath);
      }
    } catch {
      cacheHandle = null;
      cacheState = "unavailable";
    }
  }

  const response = await fetch(modelPath, {
    method: "GET",
    cache: bypassCache ? "no-store" : "force-cache",
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch model ${modelPath}: HTTP ${response.status}`);
  }

  const bytes = await readResponseWithProgress(
    response,
    expectedByteLength || 0,
    cacheState,
    emitProgress,
  );
  const loadTimeMs = nowMs() - loadStart;

  emitProgress({
    stage: "verifying",
    loadedBytes: bytes.byteLength,
    totalBytes: bytes.byteLength,
    ratio: 1,
    cacheState,
    integrityState: "pending",
    message: "Verifying SHA-256 model integrity",
  });

  const verifyStart = nowMs();
  if (expectedByteLength !== null && bytes.byteLength !== expectedByteLength) {
    const err = new Error(
      `Model integrity error: byte length mismatch (expected ${expectedByteLength}, got ${bytes.byteLength})`,
    );
    err.code = "INTEGRITY_ERROR";
    throw err;
  }
  const digest = await sha256Hex(bytes);
  const verifyTimeMs = nowMs() - verifyStart;
  if (digest !== expectedSha256) {
    const err = new Error("Model integrity error");
    err.code = "INTEGRITY_ERROR";
    throw err;
  }

  if (!bypassCache && cacheHandle) {
    try {
      await cacheHandle.put(
        modelPath,
        new Response(bytes.slice(0), {
          status: 200,
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(bytes.byteLength),
          },
        }),
      );
    } catch {
      // Cache write failure is non-fatal
    }
  }

  memoryModelCache.set(cacheKey, bytes);

  emitProgress({
    stage: "verifying",
    loadedBytes: bytes.byteLength,
    totalBytes: bytes.byteLength,
    ratio: 1,
    cacheState,
    integrityState: "verified",
    message: "SHA-256 integrity verified",
  });

  return {
    bytes,
    cacheState,
    integrityState: "verified",
    loadTimeMs,
    verifyTimeMs,
    modelPath,
    expectedSha256,
  };
}

async function loadOrtRuntime(provider = activeProvider) {
  if (!ortModule || provider !== activeProvider) {
    ortModule = provider === "webgpu"
      ? await import("./ort.webgpu.min.mjs")
      : await import("./ort.wasm.min.mjs");
  }
  return ortModule;
}

async function disposeSession() {
  if (session && typeof session.release === "function") {
    try {
      await session.release();
    } catch {
      // ignore release failure
    }
  }
  session = null;
  activeBackend = null;
  activeProvider = null;
  activeSessionConfigKey = null;
}

async function initializeInference(options = {}, emitProgress = () => {}) {
  const requestedBackend = options.backend || "auto";
  const allowFallback = options.allowFallback !== false;
  const disableGpu = Boolean(options.disableGpu);
  const forceProviderFailure = new Set(options.forceProviderFailure || []);
  const forceInitFailure = Boolean(options.forceInitFailure);

  emitProgress({
    stage: "probing",
    loadedBytes: 0,
    totalBytes: PINNED_MODEL_BYTE_LENGTH,
    ratio: 0,
    cacheState: "unavailable",
    integrityState: "pending",
    message: "Probing WebGPU and WebAssembly capabilities",
  });

  const capabilities = await probeCapabilities(disableGpu);
  cachedCapabilities = capabilities;

  if (forceInitFailure) {
    const err = new Error("Forced inference initialization failure");
    err.code = "INIT_ERROR";
    err.telemetry = {
      mode: "yolox-onnx",
      provenance: "neural-onnx-detection",
      requestedBackend,
      activeBackend: null,
      executionProvider: null,
      executionProvidersTried: [],
      fallbackOccurred: false,
      fallbackReason: "Forced initialization failure",
      wasmNumThreads: 1,
      ortVersion: ORT_VERSION,
      modelId: PINNED_MODEL_ID,
      modelPath: options.modelPath || PINNED_MODEL_PATH,
      modelSha256: options.expectedSha256 || PINNED_MODEL_SHA256,
      modelByteLength: PINNED_MODEL_BYTE_LENGTH,
      cacheState: "unavailable",
      integrityState: "pending",
    };
    throw err;
  }

  const configKey = JSON.stringify({
    requestedBackend,
    disableGpu,
    modelPath: options.modelPath || PINNED_MODEL_PATH,
    expectedSha256: options.expectedSha256 || PINNED_MODEL_SHA256,
    forceProviderFailure: Array.from(forceProviderFailure).sort(),
  });

  if (session && activeSessionConfigKey === configKey && lastTelemetry) {
    return {
      capabilities,
      telemetry: { ...lastTelemetry, cacheState: "memory-hit" },
    };
  }

  await disposeSession();

  const modelLoad = await loadVerifiedModel(options, emitProgress);

  emitProgress({
    stage: "initializing",
    loadedBytes: modelLoad.bytes.byteLength,
    totalBytes: modelLoad.bytes.byteLength,
    ratio: 1,
    cacheState: modelLoad.cacheState,
    integrityState: modelLoad.integrityState,
    message: `Initializing ONNX Runtime (${requestedBackend})`,
  });

  const initStart = nowMs();
  const preferCpuMode = requestedBackend === "cpu";
  const wasmNumThreads = preferCpuMode
    ? 1
    : capabilities.wasmThreads
      ? Math.min(4, capabilities.hardwareConcurrency)
      : 1;



  const providersToTry = [];
  let fallbackOccurred = false;
  let fallbackReason = null;

  if (requestedBackend === "cpu" || requestedBackend === "wasm") {
    providersToTry.push("wasm");
  } else {
    const canTryWebGpu =
      !disableGpu && capabilities.webgpu && capabilities.webgpuAdapter;
    if (canTryWebGpu) {
      providersToTry.push("webgpu");
    } else {
      fallbackOccurred = true;
      fallbackReason = disableGpu
        ? "GPU disabled; using WASM"
        : !capabilities.webgpu
          ? "WebGPU API unavailable; recovered to WASM"
          : "No WebGPU adapter available; recovered to WASM";
    }
    if (requestedBackend === "auto" || allowFallback) {
      providersToTry.push("wasm");
    }
  }

  if (!providersToTry.length) {
    const err = new Error(
      fallbackReason || `Requested backend "${requestedBackend}" is unavailable`,
    );
    err.code = "INIT_ERROR";
    throw err;
  }

  const executionProvidersTried = [];
  let created = null;
  let chosenProvider = null;
  let lastErr = null;

  for (const provider of providersToTry) {
    executionProvidersTried.push(provider);
    try {
      if (forceProviderFailure.has(provider)) {
        throw new Error(`Forced ${provider} execution provider failure`);
      }
      const ort = await loadOrtRuntime(provider);
      ort.env.wasm.numThreads = wasmNumThreads;
      ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;
      created = await ort.InferenceSession.create(modelLoad.bytes, {
        executionProviders: [provider],
      });
      chosenProvider = provider;
      break;
    } catch (err) {
      lastErr = err;
      if (provider === "webgpu") {
        fallbackOccurred = true;
        fallbackReason = `WebGPU initialization failed (${err instanceof Error ? err.message : String(err)}); recovered to WASM`;
      }
    }
  }

  if (!created || !chosenProvider) {
    const err = new Error(
      `Failed to initialize ONNX Runtime session: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
    );
    err.code = "INIT_ERROR";
    throw err;
  }

  session = created;
  activeProvider = chosenProvider;
  activeBackend =
    chosenProvider === "webgpu"
      ? "webgpu"
      : preferCpuMode
        ? "cpu"
        : "wasm";
  activeSessionConfigKey = configKey;

  const initTimeMs = nowMs() - initStart;
  const telemetry = {
    mode: "yolox-onnx",
    provenance: "neural-onnx-detection",
    requestedBackend,
    activeBackend,
    executionProvider: activeProvider,
    executionProvidersTried,
    fallbackOccurred,
    fallbackReason,
    wasmNumThreads,
    ortVersion: ORT_VERSION,
    modelId: PINNED_MODEL_ID,
    modelPath: modelLoad.modelPath,
    modelSha256: modelLoad.expectedSha256,
    modelByteLength: modelLoad.bytes.byteLength,
    cacheState: modelLoad.cacheState,
    integrityState: modelLoad.integrityState,
    loadTimeMs: modelLoad.loadTimeMs,
    verifyTimeMs: modelLoad.verifyTimeMs,
    initTimeMs,
    preprocessMs: 0,
    inferenceMs: 0,
    postprocessMs: 0,
    totalMs: modelLoad.loadTimeMs + modelLoad.verifyTimeMs + initTimeMs,
    rawCandidateCount: 0,
    postNmsCount: 0,
    droppedByBoundsCount: 0,
    geometry: null,
  };
  lastTelemetry = telemetry;

  emitProgress({
    stage: "ready",
    loadedBytes: modelLoad.bytes.byteLength,
    totalBytes: modelLoad.bytes.byteLength,
    ratio: 1,
    cacheState: modelLoad.cacheState,
    integrityState: modelLoad.integrityState,
    message: `Detector ready (${activeBackend})`,
  });

  return { capabilities, telemetry };
}

async function runNeuralDetection(rgba, w, h, options = {}, emitProgress = () => {}) {
  const totalStart = nowMs();
  if (!session || options.backend || options.forceInitFailure || options.forceProviderFailure) {
    await initializeInference(options, emitProgress);
  }

  const scoreThreshold =
    options.scoreThreshold === undefined
      ? DEFAULT_SCORE_THRESHOLD
      : options.scoreThreshold;
  const nmsIouThreshold =
    options.nmsIouThreshold === undefined
      ? DEFAULT_NMS_IOU_THRESHOLD
      : options.nmsIouThreshold;

  const preStart = nowMs();
  const { tensorData, geometry } = preprocessRgbaToBgr(rgba, w, h);
  const preprocessMs = nowMs() - preStart;

  const infStart = nowMs();
  let outputData;
  try {
    const ort = await loadOrtRuntime();
    const result = await session.run({
      [session.inputNames[0]]: new ort.Tensor("float32", tensorData, [
        1,
        3,
        INPUT_SIZE,
        INPUT_SIZE,
      ]),
    });
    outputData = result[session.outputNames[0]].data;
  } catch (err) {
    // Runtime recovery: if WebGPU fails mid-inference, fall back to WASM once
    if (activeProvider === "webgpu" && options.allowFallback !== false) {
      await initializeInference(
        {
          ...options,
          backend: "wasm",
          disableGpu: true,
        },
        emitProgress,
      );
      if (lastTelemetry) {
        lastTelemetry.fallbackOccurred = true;
        lastTelemetry.fallbackReason = `WebGPU runtime inference failed (${err instanceof Error ? err.message : String(err)}); recovered to WASM`;
      }
      const ort = await loadOrtRuntime();
      const result = await session.run({
        [session.inputNames[0]]: new ort.Tensor("float32", tensorData, [
          1,
          3,
          INPUT_SIZE,
          INPUT_SIZE,
        ]),
      });
      outputData = result[session.outputNames[0]].data;
    } else {
      throw err;
    }
  }
  const inferenceMs = nowMs() - infStart;

  const postStart = nowMs();
  const { boxes, rawCandidateCount, postNmsCount, droppedByBoundsCount } =
    postprocessYolox(outputData, geometry, scoreThreshold, nmsIouThreshold);
  const postprocessMs = nowMs() - postStart;

  const telemetry = {
    ...(lastTelemetry || {}),
    mode: "yolox-onnx",
    provenance: "neural-onnx-detection",
    preprocessMs,
    inferenceMs,
    postprocessMs,
    totalMs: nowMs() - totalStart,
    rawCandidateCount,
    postNmsCount,
    droppedByBoundsCount,
    geometry,
  };
  lastTelemetry = telemetry;

  return {
    ok: true,
    mode: "yolox-onnx",
    provenance: "neural-onnx-detection",
    boxes,
    geometry,
    telemetry,
  };
}

function runExplicitColorMode(rgba, w, h) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
    throw new RangeError(`Invalid frame dimensions for color mode: ${w}x${h}`);
  }
  const start = nowMs();
  const raw = detectColor(rgba, w, h);
  const boxes = raw.map((b) => ({
    ...b,
    provenance: "synthetic-color-proxy",
  }));
  return {
    ok: true,
    mode: "color-segmentation",
    provenance: "synthetic-color-proxy",
    boxes,
    sourceWidth: w,
    sourceHeight: h,
    totalMs: nowMs() - start,
  };
}

self.onmessage = async (event) => {
  const msg = event.data;

  // Typed v2 protocol
  if (msg && typeof msg === "object" && typeof msg.type === "string") {
    const { type, requestId } = msg;
    const emitProgress = (progressEvent) => {
      postMessage({ type: "progress", requestId, event: progressEvent });
    };

    try {
      if (type === "probe") {
        const capabilities = await probeCapabilities(Boolean(msg.disableGpu));
        cachedCapabilities = capabilities;
        postMessage({
          type: "result",
          requestId,
          payload: { ok: true, capabilities },
        });
        return;
      }

      if (type === "init") {
        const { capabilities, telemetry } = await initializeInference(
          msg.options || {},
          emitProgress,
        );
        postMessage({
          type: "result",
          requestId,
          payload: { ok: true, capabilities, telemetry },
        });
        return;
      }

      if (type === "detect") {
        const result = await runNeuralDetection(
          msg.data,
          msg.w,
          msg.h,
          msg.options || {},
          emitProgress,
        );
        postMessage({ type: "result", requestId, payload: result });
        return;
      }

      if (type === "color") {
        const result = runExplicitColorMode(msg.data, msg.w, msg.h);
        postMessage({ type: "result", requestId, payload: result });
        return;
      }

      if (type === "status") {
        postMessage({
          type: "result",
          requestId,
          payload: {
            ok: true,
            initialized: Boolean(session),
            capabilities: cachedCapabilities,
            telemetry: lastTelemetry,
          },
        });
        return;
      }

      if (type === "dispose") {
        await disposeSession();
        postMessage({
          type: "result",
          requestId,
          payload: { ok: true, disposed: true },
        });
        return;
      }

      postMessage({
        type: "result",
        requestId,
        payload: {
          ok: false,
          code: "UNSUPPORTED_MODE",
          message: `Unsupported worker message type: ${type}`,
        },
      });
    } catch (err) {
      postMessage({
        type: "result",
        requestId,
        payload: {
          ok: false,
          code: (err && err.code) || "INFERENCE_ERROR",
          message: err instanceof Error ? err.message : String(err),
          telemetry: (err && err.telemetry) || lastTelemetry || undefined,
        },
      });
    }
    return;
  }

  // Legacy protocol: { data, w, h, color } -> Box[] | string
  try {
    const { data, w, h, color } = msg;
    if (color) {
      postMessage(detectColor(data, w, h));
      return;
    }
    const result = await runNeuralDetection(data, w, h, {});
    postMessage(
      result.boxes.map(({ x, y, w: bw, h: bh, score, label }) => ({
        x,
        y,
        w: bw,
        h: bh,
        score,
        label,
      })),
    );
  } catch (e) {
    postMessage(String(e));
  }
};
