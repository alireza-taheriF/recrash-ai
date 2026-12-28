import { Box, track } from "./math";
import {
  AnalysisFrameRecord,
  AnalysisResult,
  CANONICAL_ANALYSIS_WIDTH_PX,
  DecodeBackend,
  DecodedFrame,
  MediaResourceRegistry,
  MediaValidationError,
  SamplingConfig,
  TimingSource,
  VideoTrackInfo,
  decodeFramesNative,
  decodeFramesWithWebCodecs,
  estimateWorkload,
  formatTimingLabel,
  hasRequestVideoFrameCallback,
  isWebCodecsSupported,
  parseVideoContainer,
} from "./video";

export interface WorkerLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onmessage: ((ev: any) => void) | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onerror: ((ev: any) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface AnalyzeDetailedOptions {
  cpuOnly?: boolean;
  cameraScreen?: ReturnType<
    typeof import("./camera/screen").createCameraScreen
  >;
  video?: HTMLVideoElement | null;
  /** Optional raw MP4/WebM bytes to enable WebCodecs decode and exact container PTS indexing. */
  sourceBuffer?: ArrayBuffer | Uint8Array | null;
  color: boolean;
  config: SamplingConfig;
  signal: AbortSignal;
  progress: (status: string) => void;
  /** Prefer WebCodecs when supported and sourceBuffer is supplied (default true). */
  preferWebCodecs?: boolean;
  /** Optional resource registry to verify zero retained resources across runs. */
  registry?: MediaResourceRegistry;
  /** Optional worker factory for deterministic testing while preserving the /worker.mjs protocol. */
  workerFactory?: () => WorkerLike;
}

function runWorkerWithAbort(
  worker: WorkerLike,
  payload: { w: number; h: number; data: Uint8ClampedArray; color: boolean },
  signal: AbortSignal,
  typed?: {
    cpuOnly: boolean;
    progress: (message: string) => void;
    report: (info: AnalysisResult["inference"]) => void;
  },
): Promise<Box[]> {
  return new Promise<Box[]>((resolve, reject) => {
    if (signal.aborted) {
      reject(new MediaValidationError("CANCELLED", "Cancelled"));
      return;
    }
    let settled = false;
    const timeout = setTimeout(() => {
      settled = true;
      cleanup();
      reject(new Error("Detector timed out. Retry in CPU mode."));
    }, 90_000);
    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", onAbort);
      worker.onmessage = null;
      worker.onerror = null;
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new MediaValidationError("CANCELLED", "Cancelled"));
    };

    signal.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (e) => {
      if (settled) return;
      if (e.data?.type === "progress") {
        typed?.progress(e.data.event.message);
        return;
      }
      settled = true;
      cleanup();
      if (e.data?.type === "result") {
        const result = e.data.payload;
        if (!result.ok) return reject(new Error(result.message));
        typed?.report(result.telemetry);
        resolve(result.boxes);
      } else if (typeof e.data === "string") {
        reject(new Error(e.data));
      } else {
        resolve(e.data as Box[]);
      }
    };
    worker.onerror = (e) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(e.message || "Worker execution error"));
    };

    // Injected and RGB workers keep their legacy message protocol.
    try {
      worker.postMessage(
        typed
          ? {
              ...payload,
              type: "detect",
              requestId: 1,
              options: typed.cpuOnly
                ? { backend: "cpu", disableGpu: true }
                : {},
            }
          : payload,
        [payload.data.buffer],
      );
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

/**
 * Runs bounded frame extraction and detection using the existing /worker.mjs
 * message protocol ({ w, h, data, color } -> Box[] | string), returning both
 * tracked boxes and explicit per-frame timing provenance (separate requested
 * and presentation timestamps).
 */
export async function analyzeDetailed(
  options: AnalyzeDetailedOptions,
): Promise<AnalysisResult> {
  const {
    video = null,
    sourceBuffer = null,
    color,
    config,
    signal,
    progress,
    preferWebCodecs = true,
  } = options;
  const registry = options.registry ?? new MediaResourceRegistry();

  if (signal.aborted) {
    throw new MediaValidationError("CANCELLED", "Cancelled");
  }

  let trackInfo: VideoTrackInfo | null = null;
  if (sourceBuffer) {
    try {
      trackInfo = parseVideoContainer(sourceBuffer);
      // A rotated or edited container may not match the visible native timeline.
      if (
        video &&
        video.readyState >= 1 &&
        (trackInfo.widthPx !== video.videoWidth ||
          trackInfo.heightPx !== video.videoHeight ||
          (Math.abs(trackInfo.durationSec - video.duration) > 0.01 &&
            Math.abs(
              (trackInfo.frames.at(-1)?.presentationTimeSec ?? -1) -
                video.duration,
            ) > 0.001))
      ) {
        trackInfo = null;
      }
    } catch (error) {
      if (!video || video.readyState < 1) throw error;
      // Fragmented MP4 and other browser-readable formats need no custom demux.
    }
  }

  const canUseWebCodecs = Boolean(
    preferWebCodecs && sourceBuffer && trackInfo && isWebCodecsSupported(),
  );

  if (!canUseWebCodecs && !video) {
    throw new MediaValidationError(
      "DECODE_FAILED",
      "No video element or WebCodecs-decodable source buffer was provided.",
    );
  }

  const durationSec = trackInfo?.durationSec ?? video?.duration ?? 0;
  const videoWidthPx = trackInfo?.widthPx ?? video?.videoWidth ?? 0;
  const videoHeightPx = trackInfo?.heightPx ?? video?.videoHeight ?? 0;
  const plannedBackend: DecodeBackend = canUseWebCodecs
    ? "webcodecs"
    : "native";
  const plannedTimingSource: TimingSource = canUseWebCodecs
    ? "webcodecs"
    : hasRequestVideoFrameCallback(video)
      ? "rvfc"
      : "seek-approximate";

  const workload = estimateWorkload({
    config,
    durationSec,
    videoWidthPx,
    videoHeightPx,
    decodeBackend: plannedBackend,
    timingSource: plannedTimingSource,
    trackInfo,
  });

  const worker = registry.trackWorker(
    options.workerFactory
      ? options.workerFactory()
      : new Worker("/worker.mjs", { type: "module" }),
  );

  let inference: AnalysisResult["inference"];
  let detectorFailed = false;
  const rows: Box[] = [];
  const frames: AnalysisFrameRecord[] = [];
  let actualBackend: DecodeBackend = plannedBackend;
  let actualTimingSource: TimingSource = plannedTimingSource;

  const runWorkerOnFrame = async (
    frame: DecodedFrame,
    index: number,
    total: number,
  ) => {
    if (signal.aborted) {
      throw new MediaValidationError("CANCELLED", "Cancelled");
    }
    const last = frames.at(-1);
    if (
      last &&
      last.timestamp.presentationTimeSec >= frame.timestamp.presentationTimeSec
    )
      return;
    progress(
      `${index ? "Processing" : "Loading detector"} · ${index} / ${total} · ${formatTimingLabel(frame.timestamp.timingSource)}`,
    );

    const finishScreen = options.cameraScreen?.capture(frame, index, total);
    const boxes = await runWorkerWithAbort(
      worker,
      {
        w: frame.widthPx,
        h: frame.heightPx,
        data: frame.data,
        color,
      },
      signal,
      color || options.workerFactory
        ? undefined
        : {
            cpuOnly: !!options.cpuOnly && !inference,
            progress,
            report: (info) => {
              inference = info;
            },
          },
    ).catch((error) => {
      detectorFailed = true;
      throw error;
    });
    if (signal.aborted) {
      throw new MediaValidationError("CANCELLED", "Cancelled");
    }

    const scale = CANONICAL_ANALYSIS_WIDTH_PX / frame.widthPx;
    const sampleTimeSec = frame.timestamp.presentationTimeSec;
    for (const b of boxes) {
      b.t = sampleTimeSec;
      for (const key of ["x", "y", "w", "h"] as const) {
        b[key] *= scale;
      }
    }
    finishScreen?.(boxes);
    if (!color) track(rows, boxes, sampleTimeSec);
    rows.push(...boxes);
    frames.push({
      timestamp: frame.timestamp,
      decodeBackend: frame.decodeBackend,
      boxCount: boxes.length,
    });
  };

  try {
    let usedWebCodecs = false;
    if (canUseWebCodecs && sourceBuffer) {
      try {
        const res = await decodeFramesWithWebCodecs({
          buffer: sourceBuffer,
          config,
          signal,
          registry,
          onFrame: runWorkerOnFrame,
        });
        actualBackend = res.decodeBackend;
        actualTimingSource = res.timingSource;
        usedWebCodecs = true;
      } catch (err) {
        if (err instanceof MediaValidationError && err.code === "CANCELLED") {
          throw err;
        }
        if (!video || detectorFailed || signal.aborted) throw err;
        rows.length = 0;
        frames.length = 0;
      }
    }

    if (!usedWebCodecs) {
      const res = await decodeFramesNative({
        video: video!,
        config,
        signal,
        trackInfo,
        registry,
        onFrame: runWorkerOnFrame,
      });
      actualBackend = res.decodeBackend;
      actualTimingSource = res.timingSource;
    }

    return {
      inference,
      variableFrameRate: trackInfo?.isVariableFrameRate,
      rows,
      frames,
      timingSource: actualTimingSource,
      isApproximateTiming: actualTimingSource === "seek-approximate",
      decodeBackend: actualBackend,
      workload: {
        ...workload,
        decodeBackend: actualBackend,
        timingSource: actualTimingSource,
        isApproximateTiming: actualTimingSource === "seek-approximate",
      },
    };
  } finally {
    worker.onmessage = null;
    worker.onerror = null;
    registry.releaseWorker(worker);
  }
}

/**
 * Backwards-compatible entry point preserved for src/App.tsx and existing callers.
 * Uses bounded frame access with actual presentation timestamps where available
 * (rVFC or seek-approximate fallback) and deterministic worker/canvas cleanup.
 */
export async function analyze(
  video: HTMLVideoElement,
  color: boolean,
  hz: number,
  start: number,
  end: number,
  width: number,
  signal: AbortSignal,
  progress: (s: string) => void,
): Promise<Box[]> {
  const result = await analyzeDetailed({
    video,
    color,
    config: {
      startSec: start,
      endSec: end,
      hz,
      widthPx: width,
    },
    signal,
    progress,
  });
  return result.rows;
}
