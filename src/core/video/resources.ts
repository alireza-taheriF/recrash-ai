import type { ResourceMetrics } from "./types";

interface Closable {
  close(): void;
}

interface Terminable {
  terminate(): void;
}

interface CanvasLike {
  width: number;
  height: number;
}

interface UrlProvider {
  createObjectURL(obj: Blob): string;
  revokeObjectURL(url: string): void;
}

/**
 * Tracks browser media resources (object URLs, workers, WebCodecs decoders/frames,
 * scratch canvases, abort controllers, and event listeners) so repeated source
 * changes and cancellations release all retained handles deterministically.
 */
export class MediaResourceRegistry {
  private readonly objectUrls = new Set<string>();
  private readonly workers = new Set<Terminable>();
  private readonly decoders = new Set<Closable>();
  private readonly frames = new Set<Closable>();
  private readonly canvases = new Set<CanvasLike>();
  private readonly abortControllers = new Set<AbortController>();
  private readonly listeners = new Set<() => void>();
  private readonly urlProvider: UrlProvider;
  private totalCreated = 0;
  private totalDisposed = 0;

  constructor(urlProvider?: UrlProvider) {
    this.urlProvider = urlProvider ?? {
      createObjectURL: (obj: Blob) => URL.createObjectURL(obj),
      revokeObjectURL: (url: string) => URL.revokeObjectURL(url),
    };
  }

  createObjectUrl(blob: Blob): string {
    const url = this.urlProvider.createObjectURL(blob);
    this.objectUrls.add(url);
    this.totalCreated++;
    return url;
  }

  revokeObjectUrl(url: string): void {
    if (!this.objectUrls.delete(url)) return;
    try {
      this.urlProvider.revokeObjectURL(url);
    } finally {
      this.totalDisposed++;
    }
  }

  trackWorker<T extends Terminable>(worker: T): T {
    this.workers.add(worker);
    this.totalCreated++;
    return worker;
  }

  releaseWorker(worker: Terminable): void {
    if (!this.workers.delete(worker)) return;
    try {
      worker.terminate();
    } finally {
      this.totalDisposed++;
    }
  }

  trackDecoder<T extends Closable>(decoder: T): T {
    this.decoders.add(decoder);
    this.totalCreated++;
    return decoder;
  }

  releaseDecoder(decoder: Closable): void {
    if (!this.decoders.delete(decoder)) return;
    try {
      decoder.close();
    } catch {
      // Ignore already-closed decoder state during teardown.
    } finally {
      this.totalDisposed++;
    }
  }

  trackFrame<T extends Closable>(frame: T): T {
    this.frames.add(frame);
    this.totalCreated++;
    return frame;
  }

  releaseFrame(frame: Closable): void {
    if (!this.frames.delete(frame)) return;
    try {
      frame.close();
    } catch {
      // Ignore already-closed frame state during teardown.
    } finally {
      this.totalDisposed++;
    }
  }

  trackCanvas<T extends CanvasLike>(canvas: T): T {
    this.canvases.add(canvas);
    this.totalCreated++;
    return canvas;
  }

  releaseCanvas(canvas: CanvasLike): void {
    if (!this.canvases.delete(canvas)) return;
    try {
      canvas.width = 0;
      canvas.height = 0;
    } finally {
      this.totalDisposed++;
    }
  }

  trackAbortController(controller: AbortController): AbortController {
    this.abortControllers.add(controller);
    this.totalCreated++;
    return controller;
  }

  releaseAbortController(controller: AbortController, abort = false): void {
    if (!this.abortControllers.delete(controller)) return;
    try {
      if (abort && !controller.signal.aborted) {
        controller.abort(new Error("Disposed"));
      }
    } finally {
      this.totalDisposed++;
    }
  }

  trackListener(cleanup: () => void): () => void {
    this.listeners.add(cleanup);
    this.totalCreated++;
    return () => this.releaseListener(cleanup);
  }

  releaseListener(cleanup: () => void): void {
    if (!this.listeners.delete(cleanup)) return;
    try {
      cleanup();
    } finally {
      this.totalDisposed++;
    }
  }

  disposeAll(): void {
    for (const controller of [...this.abortControllers]) {
      this.releaseAbortController(controller, true);
    }
    for (const cleanup of [...this.listeners]) {
      this.releaseListener(cleanup);
    }
    for (const frame of [...this.frames]) {
      this.releaseFrame(frame);
    }
    for (const decoder of [...this.decoders]) {
      this.releaseDecoder(decoder);
    }
    for (const worker of [...this.workers]) {
      this.releaseWorker(worker);
    }
    for (const canvas of [...this.canvases]) {
      this.releaseCanvas(canvas);
    }
    for (const url of [...this.objectUrls]) {
      this.revokeObjectUrl(url);
    }
  }

  getMetrics(): ResourceMetrics {
    return {
      activeObjectUrls: this.objectUrls.size,
      activeWorkers: this.workers.size,
      activeDecoders: this.decoders.size,
      activeFrames: this.frames.size,
      activeCanvases: this.canvases.size,
      activeAbortControllers: this.abortControllers.size,
      activeListeners: this.listeners.size,
      totalCreated: this.totalCreated,
      totalDisposed: this.totalDisposed,
    };
  }

  getActiveCount(): number {
    return (
      this.objectUrls.size +
      this.workers.size +
      this.decoders.size +
      this.frames.size +
      this.canvases.size +
      this.abortControllers.size +
      this.listeners.size
    );
  }
}
