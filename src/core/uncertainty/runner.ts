import { createUncertaintySession } from "./engine";
import type {
  UncertaintyInput,
  UncertaintyResult,
  UncertaintyWorkerRequest,
  UncertaintyWorkerResponse,
} from "./types";

export class UncertaintyCancelledError extends Error {
  constructor(message = "Uncertainty sampling cancelled") {
    super(message);
    this.name = "UncertaintyCancelledError";
  }
}

export interface WorkerLike {
  postMessage(message: UncertaintyWorkerRequest): void;
  terminate(): void;
  onmessage: ((ev: { data: UncertaintyWorkerResponse }) => void) | null;
  onerror: ((ev: { message?: string }) => void) | null;
}

export interface RunUncertaintyOptions {
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number) => void;
  chunkSize?: number;
  /** Optional custom Worker factory for tests or non-standard bundlers. */
  createWorker?: () => WorkerLike;
}

function createDefaultBrowserWorker(): WorkerLike | null {
  if (typeof Worker === "undefined") return null;
  try {
    return new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
    }) as unknown as WorkerLike;
  } catch {
    return null;
  }
}

/**
 * Cancellable client manager for background uncertainty sampling.
 * Automatically supersedes in-flight runs when a new run starts.
 */
export class UncertaintyRunner {
  private worker: WorkerLike | null = null;
  private nextRequestId = 1;
  private activeRequestId: number | null = null;
  private activeReject: ((err: Error) => void) | null = null;
  private activeCleanup: (() => void) | null = null;
  private readonly createWorkerFn: () => WorkerLike | null;

  constructor(createWorker?: () => WorkerLike | null) {
    this.createWorkerFn = createWorker ?? createDefaultBrowserWorker;
  }

  private ensureWorker(): WorkerLike | null {
    if (!this.worker) {
      this.worker = this.createWorkerFn();
    }
    return this.worker;
  }

  /** Cancels any active run without destroying the worker. */
  cancel(): void {
    if (this.activeRequestId !== null && this.worker) {
      this.worker.postMessage({
        type: "cancel",
        requestId: this.activeRequestId,
      });
    }
    const reject = this.activeReject;
    const cleanup = this.activeCleanup;
    this.activeRequestId = null;
    this.activeReject = null;
    this.activeCleanup = null;
    cleanup?.();
    reject?.(new UncertaintyCancelledError());
  }

  /** Terminates the underlying worker and rejects any active run. */
  dispose(): void {
    this.cancel();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  run(
    input: UncertaintyInput,
    options: RunUncertaintyOptions = {},
  ): Promise<UncertaintyResult> {
    if (options.signal?.aborted) {
      return Promise.reject(new UncertaintyCancelledError());
    }

    // Cancel any previous in-flight run
    if (this.activeRequestId !== null) {
      this.cancel();
    }

    const requestId = this.nextRequestId++;
    const worker = this.ensureWorker();

    if (!worker) {
      return this.runFallbackChunked(requestId, input, options);
    }

    return new Promise<UncertaintyResult>((resolve, reject) => {
      this.activeRequestId = requestId;
      this.activeReject = reject;

      const onAbort = () => {
        if (this.activeRequestId === requestId) {
          this.cancel();
        }
      };

      const cleanup = () => {
        options.signal?.removeEventListener("abort", onAbort);
        if (worker.onmessage === onMessage) worker.onmessage = null;
        if (worker.onerror === onError) worker.onerror = null;
      };
      this.activeCleanup = cleanup;

      const onMessage = (ev: { data: UncertaintyWorkerResponse }) => {
        const msg = ev.data;
        if (msg.requestId !== requestId) return;
        if (msg.type === "progress") {
          options.onProgress?.(msg.completed, msg.total);
        } else if (msg.type === "result") {
          cleanup();
          this.activeRequestId = null;
          this.activeReject = null;
          this.activeCleanup = null;
          resolve(msg.result);
        } else if (msg.type === "cancelled") {
          cleanup();
          this.activeRequestId = null;
          this.activeReject = null;
          this.activeCleanup = null;
          reject(new UncertaintyCancelledError());
        } else if (msg.type === "error") {
          cleanup();
          this.activeRequestId = null;
          this.activeReject = null;
          this.activeCleanup = null;
          reject(new Error(msg.message));
        }
      };

      const onError = (ev: { message?: string }) => {
        cleanup();
        this.activeRequestId = null;
        this.activeReject = null;
        this.activeCleanup = null;
        reject(new Error(ev.message || "Uncertainty worker failed"));
      };

      worker.onmessage = onMessage;
      worker.onerror = onError;
      options.signal?.addEventListener("abort", onAbort, { once: true });

      worker.postMessage({
        type: "run",
        requestId,
        input,
        chunkSize: options.chunkSize,
      });
    });
  }

  private runFallbackChunked(
    requestId: number,
    input: UncertaintyInput,
    options: RunUncertaintyOptions,
  ): Promise<UncertaintyResult> {
    const chunkSize = Math.max(1, options.chunkSize ?? 25);
    return new Promise<UncertaintyResult>((resolve, reject) => {
      let aborted = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const session = createUncertaintySession(input);

      const cleanup = () => {
        aborted = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        options.signal?.removeEventListener("abort", onAbort);
      };

      const onAbort = () => {
        if (this.activeRequestId === requestId) {
          this.cancel();
        }
      };

      this.activeRequestId = requestId;
      this.activeReject = reject;
      this.activeCleanup = cleanup;
      options.signal?.addEventListener("abort", onAbort, { once: true });

      const tick = () => {
        timer = null;
        if (aborted || this.activeRequestId !== requestId) return;
        try {
          const completed = session.step(chunkSize);
          options.onProgress?.(completed, session.totalDraws);
          if (aborted || this.activeRequestId !== requestId) return;
          if (!session.isDone()) {
            timer = setTimeout(tick, 0);
            return;
          }
          const result = session.finalize();
          if (aborted || this.activeRequestId !== requestId) return;
          cleanup();
          this.activeRequestId = null;
          this.activeReject = null;
          this.activeCleanup = null;
          resolve(result);
        } catch (err) {
          cleanup();
          this.activeRequestId = null;
          this.activeReject = null;
          this.activeCleanup = null;
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      };

      timer = setTimeout(tick, 0);
    });
  }
}

/**
 * Convenience one-shot async helper that runs uncertainty propagation in a worker
 * (or chunked fallback) and cleans up automatically.
 */
export async function runUncertaintyAsync(
  input: UncertaintyInput,
  options: RunUncertaintyOptions = {},
): Promise<UncertaintyResult> {
  const runner = new UncertaintyRunner(options.createWorker);
  try {
    return await runner.run(input, options);
  } finally {
    runner.dispose();
  }
}
