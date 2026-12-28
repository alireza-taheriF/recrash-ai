import {
  MODEL_CACHE_NAME,
  PINNED_MODEL_BYTE_LENGTH,
  PINNED_MODEL_PATH,
  PINNED_MODEL_SHA256,
} from "./constants";
import type {
  CacheState,
  IntegrityCheckResult,
  ProgressEvent,
} from "./types";

export class ModelIntegrityError extends Error {
  readonly actualSha256: string | null;
  readonly expectedSha256: string;
  readonly actualByteLength: number;
  readonly expectedByteLength: number | null;

  constructor(result: IntegrityCheckResult) {
    super(
      result.error ??
        `Model integrity mismatch: expected ${result.expectedSha256}, got ${result.actualSha256 ?? "none"}`,
    );
    this.name = "ModelIntegrityError";
    this.actualSha256 = result.actualSha256;
    this.expectedSha256 = result.expectedSha256;
    this.actualByteLength = result.actualByteLength;
    this.expectedByteLength = result.expectedByteLength;
  }
}

export async function sha256Hex(
  data: ArrayBuffer | ArrayBufferView,
): Promise<string> {
  if (!globalThis.crypto?.subtle?.digest) {
    throw new Error("Web Crypto subtle.digest is unavailable");
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(
    data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
  );
  const digestBuffer = await globalThis.crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digestBuffer), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function verifyModelIntegrity(
  bytes: ArrayBuffer,
  expectedSha256 = PINNED_MODEL_SHA256,
  expectedByteLength: number | null = PINNED_MODEL_BYTE_LENGTH,
): Promise<IntegrityCheckResult> {
  const actualByteLength = bytes.byteLength;
  if (
    expectedByteLength !== null &&
    actualByteLength !== expectedByteLength
  ) {
    return {
      ok: false,
      integrityState: "mismatch",
      actualSha256: null,
      expectedSha256,
      actualByteLength,
      expectedByteLength,
      error: `Model byte length mismatch: expected ${expectedByteLength}, got ${actualByteLength}`,
    };
  }

  try {
    const actualSha256 = await sha256Hex(bytes);
    if (actualSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
      return {
        ok: false,
        integrityState: "mismatch",
        actualSha256,
        expectedSha256,
        actualByteLength,
        expectedByteLength,
        error: `Model SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256}`,
      };
    }
    return {
      ok: true,
      integrityState: "verified",
      actualSha256,
      expectedSha256,
      actualByteLength,
      expectedByteLength,
    };
  } catch (err) {
    return {
      ok: false,
      integrityState: "error",
      actualSha256: null,
      expectedSha256,
      actualByteLength,
      expectedByteLength,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface LoadModelOptions {
  modelPath?: string;
  expectedSha256?: string;
  expectedByteLength?: number | null;
  bypassCache?: boolean;
  cacheName?: string;
  memoryCache?: Map<string, ArrayBuffer>;
  fetchImpl?: typeof fetch;
  cacheStorage?: CacheStorage | null;
  onProgress?: (event: ProgressEvent) => void;
}

export interface LoadModelResult {
  bytes: ArrayBuffer;
  cacheState: CacheState;
  integrity: IntegrityCheckResult;
  loadTimeMs: number;
  verifyTimeMs: number;
}

async function readResponseWithProgress(
  response: Response,
  fallbackTotalBytes: number,
  cacheState: CacheState,
  onProgress?: (event: ProgressEvent) => void,
): Promise<ArrayBuffer> {
  const headerLen = Number(response.headers?.get("content-length") ?? 0);
  const totalBytes =
    Number.isFinite(headerLen) && headerLen > 0
      ? headerLen
      : fallbackTotalBytes;

  if (!response.body || typeof response.body.getReader !== "function") {
    const buffer = await response.arrayBuffer();
    onProgress?.({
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
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      loadedBytes += value.byteLength;
      const denom = totalBytes > 0 ? totalBytes : loadedBytes;
      onProgress?.({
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

export async function loadModelBytesWithProgress(
  options: LoadModelOptions = {},
): Promise<LoadModelResult> {
  const modelPath = options.modelPath ?? PINNED_MODEL_PATH;
  const expectedSha256 = options.expectedSha256 ?? PINNED_MODEL_SHA256;
  const expectedByteLength =
    options.expectedByteLength === undefined
      ? PINNED_MODEL_BYTE_LENGTH
      : options.expectedByteLength;
  const bypassCache = options.bypassCache ?? false;
  const cacheName = options.cacheName ?? MODEL_CACHE_NAME;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const cacheStorage =
    options.cacheStorage === undefined
      ? typeof globalThis.caches !== "undefined"
        ? globalThis.caches
        : null
      : options.cacheStorage;
  const cacheKey = `${modelPath}#${expectedSha256}`;

  const loadStart = performance.now();

  if (!bypassCache && options.memoryCache?.has(cacheKey)) {
    const cached = options.memoryCache.get(cacheKey)!;
    const verifyStart = performance.now();
    const integrity = await verifyModelIntegrity(
      cached,
      expectedSha256,
      expectedByteLength,
    );
    const verifyTimeMs = performance.now() - verifyStart;
    if (integrity.ok) {
      options.onProgress?.({
        stage: "verifying",
        loadedBytes: cached.byteLength,
        totalBytes: cached.byteLength,
        ratio: 1,
        cacheState: "memory-hit",
        integrityState: "verified",
        message: "Verified pinned model from worker memory cache",
      });
      return {
        bytes: cached,
        cacheState: "memory-hit",
        integrity,
        loadTimeMs: performance.now() - loadStart,
        verifyTimeMs,
      };
    }
    options.memoryCache.delete(cacheKey);
  }

  let cacheHandle: Cache | null = null;
  let cacheState: CacheState = bypassCache
    ? "bypass"
    : cacheStorage
      ? "network-fetch"
      : "unavailable";

  if (!bypassCache && cacheStorage) {
    try {
      cacheHandle = await cacheStorage.open(cacheName);
      const cachedResponse = await cacheHandle.match(modelPath);
      if (cachedResponse && cachedResponse.ok) {
        const bytes = await readResponseWithProgress(
          cachedResponse,
          expectedByteLength ?? 0,
          "cache-storage-hit",
          options.onProgress,
        );
        const verifyStart = performance.now();
        const integrity = await verifyModelIntegrity(
          bytes,
          expectedSha256,
          expectedByteLength,
        );
        const verifyTimeMs = performance.now() - verifyStart;
        if (integrity.ok) {
          options.memoryCache?.set(cacheKey, bytes);
          options.onProgress?.({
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
            integrity,
            loadTimeMs: performance.now() - loadStart,
            verifyTimeMs,
          };
        }
        // Evict corrupted cache entry and fall through to network fetch
        await cacheHandle.delete(modelPath);
      }
    } catch {
      cacheHandle = null;
      cacheState = "unavailable";
    }
  }

  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is unavailable for model loading");
  }

  const response = await fetchImpl(modelPath, {
    method: "GET",
    cache: bypassCache ? "no-store" : "force-cache",
  });
  if (!response.ok) {
    throw new Error(
      `Failed to fetch model ${modelPath}: HTTP ${response.status}`,
    );
  }

  const bytes = await readResponseWithProgress(
    response,
    expectedByteLength ?? 0,
    cacheState,
    options.onProgress,
  );
  const loadTimeMs = performance.now() - loadStart;

  options.onProgress?.({
    stage: "verifying",
    loadedBytes: bytes.byteLength,
    totalBytes: bytes.byteLength,
    ratio: 1,
    cacheState,
    integrityState: "pending",
    message: "Verifying SHA-256 model integrity",
  });

  const verifyStart = performance.now();
  const integrity = await verifyModelIntegrity(
    bytes,
    expectedSha256,
    expectedByteLength,
  );
  const verifyTimeMs = performance.now() - verifyStart;

  if (!integrity.ok) {
    options.onProgress?.({
      stage: "error",
      loadedBytes: bytes.byteLength,
      totalBytes: bytes.byteLength,
      ratio: 1,
      cacheState,
      integrityState: integrity.integrityState,
      message: integrity.error ?? "Model integrity check failed",
    });
    throw new ModelIntegrityError(integrity);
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
      // Cache write failure is non-fatal; keep verified buffer in memory
    }
  }

  options.memoryCache?.set(cacheKey, bytes);

  options.onProgress?.({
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
    integrity,
    loadTimeMs,
    verifyTimeMs,
  };
}
