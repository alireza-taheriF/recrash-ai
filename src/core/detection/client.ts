import type {
  ColorSegmentationResult,
  DetectOptions,
  DetectionResult,
  InitOptions,
  InitResult,
  ProgressEvent,
  RuntimeCapabilities,
  WorkerErrorResult,
  WorkerRequest,
  WorkerResponse,
} from "./types";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

export class DetectionWorkerError extends Error {
  readonly code: WorkerErrorResult["code"];
  readonly telemetry?: WorkerErrorResult["telemetry"];

  constructor(err: WorkerErrorResult) {
    super(err.message);
    this.name = "DetectionWorkerError";
    this.code = err.code;
    this.telemetry = err.telemetry;
  }
}

export interface ClientCallOptions {
  signal?: AbortSignal;
  onProgress?: (event: ProgressEvent) => void;
}

/**
 * Typed client for the vehicle detection worker (/worker.mjs v2 protocol).
 * Supports capability probing, streaming progress, backend selection,
 * WebGPU-to-WASM recovery, CPU mode, and explicitly separate color mode.
 */
export class DetectionWorkerClient {
  private readonly worker: Worker;
  private nextId = 1;
  private disposed = false;

  constructor(workerUrl = "/worker.mjs") {
    this.worker = new Worker(workerUrl, { type: "module" });
  }

  private send<T extends { ok: true }>(
    requestWithoutId: DistributiveOmit<WorkerRequest, "requestId">,
    transfer: Transferable[] = [],
    callOptions: ClientCallOptions = {},
  ): Promise<T> {
    if (this.disposed) {
      return Promise.reject(
        new DetectionWorkerError({
          ok: false,
          code: "ABORTED",
          message: "DetectionWorkerClient has been terminated",
        }),
      );
    }

    const requestId = `det-${this.nextId++}`;
    const payload = { ...requestWithoutId, requestId } as WorkerRequest;

    return new Promise<T>((resolve, reject) => {
      const { signal, onProgress } = callOptions;

      const cleanup = () => {
        this.worker.removeEventListener("message", handleMessage);
        this.worker.removeEventListener("error", handleError);
        signal?.removeEventListener("abort", handleAbort);
      };

      const handleAbort = () => {
        cleanup();
        reject(
          new DetectionWorkerError({
            ok: false,
            code: "ABORTED",
            message: "Cancelled",
          }),
        );
      };

      const handleError = (event: ErrorEvent) => {
        cleanup();
        reject(
          new DetectionWorkerError({
            ok: false,
            code: "INFERENCE_ERROR",
            message: event.message || "Worker execution error",
          }),
        );
      };

      const handleMessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        if (!msg || typeof msg !== "object" || msg.requestId !== requestId) {
          return;
        }
        if (msg.type === "progress") {
          onProgress?.(msg.event);
          return;
        }
        if (msg.type === "result") {
          cleanup();
          if (msg.payload && msg.payload.ok === true) {
            resolve(msg.payload as unknown as T);
          } else {
            reject(
              new DetectionWorkerError(
                (msg.payload as WorkerErrorResult) ?? {
                  ok: false,
                  code: "INFERENCE_ERROR",
                  message: "Unknown worker failure",
                },
              ),
            );
          }
        }
      };

      if (signal?.aborted) {
        handleAbort();
        return;
      }

      signal?.addEventListener("abort", handleAbort, { once: true });
      this.worker.addEventListener("message", handleMessage);
      this.worker.addEventListener("error", handleError);
      this.worker.postMessage(payload, transfer);
    });
  }

  async probe(
    disableGpu = false,
    callOptions?: ClientCallOptions,
  ): Promise<RuntimeCapabilities> {
    const res = await this.send<{ ok: true; capabilities: RuntimeCapabilities }>(
      { type: "probe", disableGpu },
      [],
      callOptions,
    );
    return res.capabilities;
  }

  init(
    options: InitOptions = {},
    callOptions?: ClientCallOptions,
  ): Promise<InitResult> {
    return this.send<InitResult>(
      { type: "init", options },
      [],
      callOptions,
    );
  }

  detectFrame(
    data: Uint8ClampedArray,
    w: number,
    h: number,
    options: DetectOptions = {},
    callOptions?: ClientCallOptions,
    transferBuffer = true,
  ): Promise<DetectionResult> {
    const transfer: Transferable[] = transferBuffer ? [data.buffer] : [];
    return this.send<DetectionResult>(
      { type: "detect", w, h, data, options },
      transfer,
      callOptions,
    );
  }

  detectColorProxy(
    data: Uint8ClampedArray,
    w: number,
    h: number,
    callOptions?: ClientCallOptions,
    transferBuffer = true,
  ): Promise<ColorSegmentationResult> {
    const transfer: Transferable[] = transferBuffer ? [data.buffer] : [];
    return this.send<ColorSegmentationResult>(
      { type: "color", w, h, data },
      transfer,
      callOptions,
    );
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    try {
      await this.send<{ ok: true; disposed: true }>({ type: "dispose" });
    } finally {
      this.disposed = true;
      this.worker.terminate();
    }
  }
}
