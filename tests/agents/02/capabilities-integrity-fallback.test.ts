import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ModelIntegrityError,
  PINNED_MODEL_BYTE_LENGTH,
  PINNED_MODEL_MANIFEST,
  PINNED_MODEL_PATH,
  PINNED_MODEL_SHA256,
  detectCapabilities,
  loadModelBytesWithProgress,
  resolveBackendPlan,
  sha256Hex,
  verifyModelIntegrity,
} from "../../../src/core/detection";
import type { ProgressEvent } from "../../../src/core/detection";

function makeInMemoryCacheStorage() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const map = stores.get(name)!;
      return {
        async match(key: string) {
          const res = map.get(key);
          return res ? res.clone() : undefined;
        },
        async put(key: string, value: Response) {
          map.set(key, value.clone());
        },
        async delete(key: string) {
          return map.delete(key);
        },
      } as unknown as Cache;
    },
  } as unknown as CacheStorage;
}

describe("Pinned model manifest and integrity verification", () => {
  it("matches public/models/manifest.json and the real public/nano.onnx SHA-256 and size", async () => {
    const manifestJson = JSON.parse(
      readFileSync("public/models/manifest.json", "utf8"),
    );
    expect(manifestJson.sha256).toBe(PINNED_MODEL_SHA256);
    expect(manifestJson.byteLength).toBe(PINNED_MODEL_BYTE_LENGTH);
    expect(manifestJson.path).toBe(PINNED_MODEL_PATH);
    expect(manifestJson.modelId).toBe(PINNED_MODEL_MANIFEST.modelId);

    const fileBuf = readFileSync("public/nano.onnx");
    const arrayBuffer = fileBuf.buffer.slice(
      fileBuf.byteOffset,
      fileBuf.byteOffset + fileBuf.byteLength,
    );
    const check = await verifyModelIntegrity(
      arrayBuffer,
      PINNED_MODEL_SHA256,
      PINNED_MODEL_BYTE_LENGTH,
    );
    expect(check.ok).toBe(true);
    expect(check.integrityState).toBe("verified");
    expect(check.actualSha256).toBe(PINNED_MODEL_SHA256);
    expect(check.actualByteLength).toBe(PINNED_MODEL_BYTE_LENGTH);
  });

  it("streams download progress, populates Cache Storage, hits memory cache, and evicts corrupted cache entries", async () => {
    const payload = new Uint8Array(1024 * 64);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 31) & 0xff;
    const expectedHash = await sha256Hex(payload);
    const cacheStorage = makeInMemoryCacheStorage();
    const memoryCache = new Map<string, ArrayBuffer>();

    let fetchCount = 0;
    const chunkedFetch: typeof fetch = async () => {
      fetchCount++;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(payload.slice(0, 16384));
          controller.enqueue(payload.slice(16384, 49152));
          controller.enqueue(payload.slice(49152));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Length": String(payload.byteLength) },
      });
    };

    const progressEvents: ProgressEvent[] = [];
    const first = await loadModelBytesWithProgress({
      modelPath: "/nano.onnx",
      expectedSha256: expectedHash,
      expectedByteLength: payload.byteLength,
      memoryCache,
      cacheStorage,
      fetchImpl: chunkedFetch,
      onProgress: (ev) => progressEvents.push(ev),
    });

    expect(fetchCount).toBe(1);
    expect(first.cacheState).toBe("network-fetch");
    expect(first.integrity.ok).toBe(true);
    expect(
      progressEvents.filter((e) => e.stage === "downloading").length,
    ).toBeGreaterThanOrEqual(3);
    expect(progressEvents.at(-1)?.integrityState).toBe("verified");

    // Second load hits worker memory cache without fetching
    const second = await loadModelBytesWithProgress({
      modelPath: "/nano.onnx",
      expectedSha256: expectedHash,
      expectedByteLength: payload.byteLength,
      memoryCache,
      cacheStorage,
      fetchImpl: chunkedFetch,
    });
    expect(fetchCount).toBe(1);
    expect(second.cacheState).toBe("memory-hit");

    // Third load with empty memory cache hits Cache Storage
    const third = await loadModelBytesWithProgress({
      modelPath: "/nano.onnx",
      expectedSha256: expectedHash,
      expectedByteLength: payload.byteLength,
      memoryCache: new Map(),
      cacheStorage,
      fetchImpl: chunkedFetch,
    });
    expect(fetchCount).toBe(1);
    expect(third.cacheState).toBe("cache-storage-hit");

    // Corrupt Cache Storage entry -> automatically evicted and re-fetched cleanly
    const cache = await cacheStorage.open("recrash-models-v1");
    await cache.put("/nano.onnx", new Response(new Uint8Array(payload.byteLength).fill(9)));
    const recovered = await loadModelBytesWithProgress({
      modelPath: "/nano.onnx",
      expectedSha256: expectedHash,
      expectedByteLength: payload.byteLength,
      memoryCache: new Map(),
      cacheStorage,
      fetchImpl: chunkedFetch,
    });
    expect(fetchCount).toBe(2);
    expect(recovered.integrity.ok).toBe(true);

    // Tampered network response -> throws ModelIntegrityError
    await expect(
      loadModelBytesWithProgress({
        modelPath: "/nano.onnx",
        expectedSha256: expectedHash,
        expectedByteLength: payload.byteLength,
        bypassCache: true,
        fetchImpl: async () =>
          new Response(new Uint8Array(payload.byteLength).fill(7), {
            status: 200,
          }),
      }),
    ).rejects.toThrow(ModelIntegrityError);
  });
});

describe("Capability detection and WebGPU-to-WASM/CPU backend planning", () => {
  it("detects WebGPU adapter when available and respects disableGpu", async () => {
    const withGpu = await detectCapabilities({
      navigator: {
        hardwareConcurrency: 8,
        gpu: {
          requestAdapter: async () => ({
            info: { vendor: "test-vendor", architecture: "gen-1" },
          }),
        },
      },
      crossOriginIsolated: true,
      SharedArrayBuffer,
      caches: {},
    });
    expect(withGpu.webgpu).toBe(true);
    expect(withGpu.webgpuAdapter).toBe(true);
    expect(withGpu.webgpuAdapterInfo).toBe("test-vendor / gen-1");
    expect(withGpu.wasm).toBe(true);
    expect(withGpu.wasmThreads).toBe(true);

    const disabledGpu = await detectCapabilities({
      disableGpu: true,
      navigator: {
        hardwareConcurrency: 4,
        gpu: {
          requestAdapter: async () => ({ name: "should-not-be-used" }),
        },
      },
      crossOriginIsolated: false,
    });
    expect(disabledGpu.webgpu).toBe(false);
    expect(disabledGpu.webgpuAdapter).toBe(false);
    expect(disabledGpu.wasmThreads).toBe(false);
  });

  it("handles null or throwing WebGPU adapter gracefully", async () => {
    const nullAdapter = await detectCapabilities({
      navigator: {
        gpu: { requestAdapter: async () => null },
      },
    });
    expect(nullAdapter.webgpu).toBe(true);
    expect(nullAdapter.webgpuAdapter).toBe(false);

    const throwingAdapter = await detectCapabilities({
      navigator: {
        gpu: {
          requestAdapter: async () => {
            throw new Error("GPU process crashed");
          },
        },
      },
    });
    expect(throwingAdapter.webgpu).toBe(true);
    expect(throwingAdapter.webgpuAdapter).toBe(false);
  });

  it("resolves auto, webgpu, wasm, and deterministic single-threaded cpu plans", async () => {
    const caps = await detectCapabilities({
      navigator: {
        hardwareConcurrency: 8,
        gpu: { requestAdapter: async () => ({ name: "mock-gpu" }) },
      },
      crossOriginIsolated: true,
      SharedArrayBuffer,
    });

    const autoPlan = resolveBackendPlan("auto", caps);
    expect(autoPlan.executionProviders).toEqual(["webgpu", "wasm"]);
    expect(autoPlan.preferCpuMode).toBe(false);

    const gpuDisabledPlan = resolveBackendPlan("auto", caps, {
      disableGpu: true,
    });
    expect(gpuDisabledPlan.executionProviders).toEqual(["wasm"]);
    expect(gpuDisabledPlan.skippedProviders[0]?.provider).toBe("webgpu");

    const cpuPlan = resolveBackendPlan("cpu", caps);
    expect(cpuPlan.executionProviders).toEqual(["wasm"]);
    expect(cpuPlan.preferCpuMode).toBe(true);
    expect(cpuPlan.wasmNumThreads).toBe(1);

    const strictWebGpuNoAdapter = resolveBackendPlan(
      "webgpu",
      { ...caps, webgpuAdapter: false },
      { allowFallback: false },
    );
    expect(strictWebGpuNoAdapter.executionProviders).toEqual([]);
  });
});

describe("Inference isolation and zero-upload guarantees", () => {
  it("contains zero references to ground-truth files or external upload endpoints", () => {
    const files = [
      "public/worker.mjs",
      "src/core/detection/types.ts",
      "src/core/detection/constants.ts",
      "src/core/detection/preprocess.ts",
      "src/core/detection/postprocess.ts",
      "src/core/detection/integrity.ts",
      "src/core/detection/capabilities.ts",
      "src/core/detection/color.ts",
      "src/core/detection/client.ts",
      "src/core/detection/index.ts",
    ];
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content.toLowerCase()).not.toContain("truth");
      expect(content).not.toMatch(/method:\s*["']POST["']/i);
      expect(content).not.toMatch(/method:\s*["']PUT["']/i);
    }
  });
});
