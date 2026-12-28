import { detectExportCapabilities, type ExportCapabilities } from "./types";

export type RecordingState = "idle" | "recording" | "stopped" | "cancelled";

export type CanvasRecorderHandle =
  | {
      supported: false;
      reason: string;
    }
  | {
      supported: true;
      mimeType: string;
      getState(): RecordingState;
      start(): void;
      stop(): Promise<Blob>;
      cancel(): void;
    };

export type CanvasRecorderOptions = {
  fps?: number;
  maxDurationMs?: number;
  videoBitsPerSecond?: number;
  capabilities?: ExportCapabilities;
  /** Optional custom MediaRecorder constructor for testing */
  mediaRecorderFactory?: (
    stream: MediaStream,
    options: MediaRecorderOptions,
  ) => MediaRecorder;
};

/**
 * Capability-gated local canvas recorder using MediaRecorder + captureStream.
 * Never transfers frames over the network; produces a local Blob on stop().
 */
export function createCanvasRecorder(
  canvas: HTMLCanvasElement | null,
  options?: CanvasRecorderOptions,
): CanvasRecorderHandle {
  const caps = options?.capabilities ?? detectExportCapabilities();
  if (!caps.recording.supported || !caps.recording.preferredMimeType) {
    return {
      supported: false,
      reason:
        caps.recording.reason ??
        "Local video recording is unsupported in this browser.",
    };
  }
  if (!canvas || typeof canvas.captureStream !== "function") {
    return {
      supported: false,
      reason: "A canvas element with captureStream() support is required.",
    };
  }

  const mimeType = caps.recording.preferredMimeType;
  const fps = Math.max(1, Math.min(60, options?.fps ?? 30));
  const maxDurationMs = Math.max(1000, options?.maxDurationMs ?? 120_000);

  let state: RecordingState = "idle";
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let chunks: BlobPart[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopPromise: Promise<Blob> | null = null;

  const cleanupTracks = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      stream = null;
    }
  };

  return {
    supported: true,
    mimeType,
    getState: () => state,
    start() {
      if (state === "recording") return;
      chunks = [];
      stream = canvas.captureStream(fps);
      const recorderOpts: MediaRecorderOptions = {
        mimeType,
        videoBitsPerSecond: options?.videoBitsPerSecond ?? 2_500_000,
      };
      recorder = options?.mediaRecorderFactory
        ? options.mediaRecorderFactory(stream, recorderOpts)
        : new MediaRecorder(stream, recorderOpts);

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      stopPromise = new Promise<Blob>((resolve, reject) => {
        if (!recorder) return reject(new Error("Recorder not initialized."));
        recorder.onstop = () => {
          cleanupTracks();
          if (state === "cancelled") {
            reject(new Error("Recording cancelled."));
            return;
          }
          state = "stopped";
          resolve(new Blob(chunks, { type: mimeType }));
        };
        recorder.onerror = () => {
          cleanupTracks();
          state = "cancelled";
          reject(new Error("MediaRecorder encountered an error."));
        };
      });

      void stopPromise.catch(() => {}); // Cancellation can precede a stop() consumer.
      state = "recording";
      recorder.start(250);
      timer = setTimeout(() => {
        if (recorder && recorder.state === "recording") {
          recorder.stop();
        }
      }, maxDurationMs);
    },
    async stop(): Promise<Blob> {
      if (!recorder || !stopPromise) {
        throw new Error("Recording has not been started.");
      }
      if (recorder.state === "recording") {
        recorder.stop();
      }
      return await stopPromise;
    },
    cancel() {
      state = "cancelled";
      if (recorder && recorder.state === "recording") {
        recorder.stop();
      }
      cleanupTracks();
      chunks = [];
    },
  };
}
