import type {
  BackendMode,
  BackendPlan,
  ExecutionProviderName,
  RuntimeCapabilities,
} from "./types";

// Minimal valid WebAssembly module exercising a v128 SIMD instruction
const WASM_SIMD_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8,
  0, 65, 0, 253, 15, 253, 98, 11,
]);

export interface CapabilityEnvironment {
  navigator?: {
    gpu?: {
      requestAdapter?: () => Promise<{
        name?: string;
        info?: { vendor?: string; architecture?: string; description?: string };
      } | null>;
    };
    hardwareConcurrency?: number;
  };
  WebAssembly?: typeof WebAssembly;
  SharedArrayBuffer?: typeof SharedArrayBuffer;
  crossOriginIsolated?: boolean;
  caches?: unknown;
  crypto?: { subtle?: { digest?: unknown } };
  disableGpu?: boolean;
}

export function detectWasmSimd(wasmObj: typeof WebAssembly | undefined = globalThis.WebAssembly): boolean {
  if (!wasmObj || typeof wasmObj.validate !== "function") return false;
  try {
    return wasmObj.validate(WASM_SIMD_PROBE_BYTES);
  } catch {
    return false;
  }
}

export async function detectCapabilities(
  env: CapabilityEnvironment = {},
): Promise<RuntimeCapabilities> {
  const nav = env.navigator ?? (globalThis.navigator as CapabilityEnvironment["navigator"]);
  const wasmObj = env.WebAssembly ?? globalThis.WebAssembly;
  const crossOriginIsolated =
    env.crossOriginIsolated ?? Boolean(globalThis.crossOriginIsolated);
  const sab =
    env.SharedArrayBuffer ??
    (typeof SharedArrayBuffer !== "undefined" ? SharedArrayBuffer : undefined);
  const cachesObj =
    env.caches !== undefined
      ? env.caches
      : typeof globalThis.caches !== "undefined"
        ? globalThis.caches
        : undefined;
  const cryptoObj = env.crypto ?? globalThis.crypto;

  const hasWebGpuApi = !env.disableGpu && Boolean(nav?.gpu?.requestAdapter);
  let webgpuAdapter = false;
  let webgpuAdapterInfo: string | null = null;

  if (hasWebGpuApi && nav?.gpu?.requestAdapter) {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        webgpuAdapter = true;
        const info = adapter.info;
        if (info) {
          const parts = [info.vendor, info.architecture, info.description].filter(
            Boolean,
          );
          webgpuAdapterInfo = parts.length ? parts.join(" / ") : "available";
        } else {
          webgpuAdapterInfo = adapter.name ?? "available";
        }
      }
    } catch {
      webgpuAdapter = false;
      webgpuAdapterInfo = null;
    }
  }

  const wasm = typeof wasmObj === "object" && wasmObj !== null;
  const wasmSimd = detectWasmSimd(wasmObj);
  const wasmThreads = wasm && crossOriginIsolated && typeof sab === "function";
  const hardwareConcurrency = Math.max(
    1,
    Number(nav?.hardwareConcurrency) || 1,
  );

  return {
    webgpu: hasWebGpuApi,
    webgpuAdapter,
    webgpuAdapterInfo,
    wasm,
    wasmSimd,
    wasmThreads,
    crossOriginIsolated,
    cacheStorage: Boolean(cachesObj),
    subtleCrypto: typeof cryptoObj?.subtle?.digest === "function",
    hardwareConcurrency,
  };
}

export interface ResolveBackendPlanOptions {
  allowFallback?: boolean;
  disableGpu?: boolean;
  webgpuRuntimeAvailable?: boolean;
}

export function resolveBackendPlan(
  requestedBackend: BackendMode,
  capabilities: RuntimeCapabilities,
  options: ResolveBackendPlanOptions = {},
): BackendPlan {
  const allowFallback = options.allowFallback ?? true;
  const disableGpu = options.disableGpu ?? false;
  const webgpuRuntimeAvailable = options.webgpuRuntimeAvailable ?? true;
  const skippedProviders: Array<{
    provider: ExecutionProviderName;
    reason: string;
  }> = [];

  if (requestedBackend === "cpu") {
    return {
      requestedBackend,
      executionProviders: ["wasm"],
      preferCpuMode: true,
      wasmNumThreads: 1,
      wasmSimd: capabilities.wasmSimd,
      skippedProviders: [
        { provider: "webgpu", reason: "Explicit CPU mode requested" },
      ],
    };
  }

  if (requestedBackend === "wasm") {
    return {
      requestedBackend,
      executionProviders: ["wasm"],
      preferCpuMode: false,
      wasmNumThreads: capabilities.wasmThreads
        ? Math.min(4, capabilities.hardwareConcurrency)
        : 1,
      wasmSimd: capabilities.wasmSimd,
      skippedProviders: [
        { provider: "webgpu", reason: "Explicit WASM mode requested" },
      ],
    };
  }

  const executionProviders: ExecutionProviderName[] = [];

  const canTryWebGpu =
    !disableGpu &&
    webgpuRuntimeAvailable &&
    capabilities.webgpu &&
    capabilities.webgpuAdapter;

  if (canTryWebGpu) {
    executionProviders.push("webgpu");
  } else {
    const reason = disableGpu
      ? "GPU explicitly disabled"
      : !capabilities.webgpu
        ? "WebGPU API unavailable"
        : !capabilities.webgpuAdapter
          ? "No WebGPU adapter available"
          : "WebGPU ONNX Runtime bundle not present";
    skippedProviders.push({ provider: "webgpu", reason });
  }

  if (requestedBackend === "auto" || allowFallback) {
    executionProviders.push("wasm");
  }

  return {
    requestedBackend,
    executionProviders,
    preferCpuMode: false,
    wasmNumThreads: capabilities.wasmThreads
      ? Math.min(4, capabilities.hardwareConcurrency)
      : 1,
    wasmSimd: capabilities.wasmSimd,
    skippedProviders,
  };
}
