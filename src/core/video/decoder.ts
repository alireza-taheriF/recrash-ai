import { parseVideoContainer } from "./container";
import { MediaResourceRegistry } from "./resources";
import {
  DecodeBackend,
  DecodedFrame,
  FrameTimestamp,
  IndexedFrame,
  MediaValidationError,
  SamplingConfig,
  TimingSource,
  VideoTrackInfo,
} from "./types";
import {
  buildSampleSchedule,
  resolveNearestIndexedFrame,
  validateTrimAndSampling,
} from "./workload";

export interface VideoFrameCallbackMetadataLike {
  presentationTime: number;
  expectedDisplayTime: number;
  width: number;
  height: number;
  mediaTime: number;
  presentedFrames: number;
  processingDuration?: number;
}

export type VideoElementWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback(
    callback: (now: number, metadata: VideoFrameCallbackMetadataLike) => void,
  ): number;
  cancelVideoFrameCallback(handle: number): void;
};

export function isWebCodecsSupported(): boolean {
  return (
    typeof globalThis !== "undefined" &&
    typeof (globalThis as Record<string, unknown>).VideoDecoder ===
      "function" &&
    typeof (globalThis as Record<string, unknown>).EncodedVideoChunk ===
      "function"
  );
}

export function hasRequestVideoFrameCallback(
  video: HTMLVideoElement | null | undefined,
): boolean {
  return (
    !!video &&
    typeof (video as VideoElementWithRvfc).requestVideoFrameCallback ===
      "function"
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new MediaValidationError("CANCELLED", "Cancelled");
  }
}

function createAbortPromise(signal?: AbortSignal): {
  promise: Promise<never>;
  cleanup: () => void;
} {
  if (!signal) {
    return {
      promise: new Promise<never>(() => {}),
      cleanup: () => {},
    };
  }
  let onAbort: (() => void) | null = null;
  const promise = new Promise<never>((_, reject) => {
    if (signal.aborted) {
      reject(new MediaValidationError("CANCELLED", "Cancelled"));
      return;
    }
    onAbort = () => reject(new MediaValidationError("CANCELLED", "Cancelled"));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  return {
    promise,
    cleanup: () => {
      if (onAbort) {
        signal.removeEventListener("abort", onAbort);
        onAbort = null;
      }
    },
  };
}

export interface NativeSeekResult {
  requestedTimeSec: number;
  presentationTimeSec: number;
  timingSource: TimingSource;
  isApproximate: boolean;
  driftSec: number;
}

/**
 * Seeks an HTMLVideoElement to requestedTimeSec and resolves with actual
 * presentation mediaTime via requestVideoFrameCallback when available, or
 * falls back to seek-only approximate timing.
 */
export async function seekNativeVideoFrame(
  video: HTMLVideoElement,
  requestedTimeSec: number,
  signal?: AbortSignal,
  registry?: MediaResourceRegistry,
): Promise<NativeSeekResult> {
  throwIfAborted(signal);
  const clampedReq = Math.max(
    0,
    Number.isFinite(video.duration) && video.duration > 0
      ? Math.min(requestedTimeSec, video.duration)
      : requestedTimeSec,
  );
  const { promise: abortPromise, cleanup: cleanupAbort } =
    createAbortPromise(signal);
  const useRvfc = hasRequestVideoFrameCallback(video);
  let rvfcHandle: number | null = null;
  let releaseTracked: () => void = () => {};

  const seekPromise = new Promise<NativeSeekResult>((resolve, reject) => {
    let settled = false;
    let seekTimeout: ReturnType<typeof setTimeout> | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const detach = () => {
      if (seekTimeout !== null) clearTimeout(seekTimeout);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (
        rvfcHandle !== null &&
        hasRequestVideoFrameCallback(video) &&
        typeof (video as VideoElementWithRvfc).cancelVideoFrameCallback ===
          "function"
      ) {
        (video as VideoElementWithRvfc).cancelVideoFrameCallback(rvfcHandle);
        rvfcHandle = null;
      }
    };

    const finish = (result: NativeSeekResult) => {
      if (settled) return;
      settled = true;
      releaseTracked();
      resolve(result);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      releaseTracked();
      reject(err);
    };

    const onError = () => {
      fail(
        new MediaValidationError(
          "DECODE_FAILED",
          "Cannot decode video frame. Input may be corrupted or unsupported.",
        ),
      );
    };

    const resolveApproximate = () => {
      const pts = Number.isFinite(video.currentTime)
        ? video.currentTime
        : clampedReq;
      finish({
        requestedTimeSec: clampedReq,
        presentationTimeSec: pts,
        timingSource: "seek-approximate",
        isApproximate: true,
        driftSec: pts - clampedReq,
      });
    };

    const onSeeked = () => {
      if (!useRvfc) {
        resolveApproximate();
        return;
      }
      // If rVFC does not fire on an already-displayed identical frame, resolve cleanly as seek-approximate.
      if (fallbackTimer === null) {
        fallbackTimer = setTimeout(resolveApproximate, 120);
      }
    };

    releaseTracked = registry ? registry.trackListener(detach) : detach;

    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });

    if (useRvfc) {
      rvfcHandle = (video as VideoElementWithRvfc).requestVideoFrameCallback!(
        (_now, metadata) => {
          rvfcHandle = null;
          const pts = Number.isFinite(metadata.mediaTime)
            ? metadata.mediaTime
            : video.currentTime;
          finish({
            requestedTimeSec: clampedReq,
            presentationTimeSec: pts,
            timingSource: "rvfc",
            isApproximate: false,
            driftSec: pts - clampedReq,
          });
        },
      );
    }

    const sameTime =
      Math.abs(video.currentTime - clampedReq) < 1e-6 && video.readyState >= 2;
    seekTimeout = setTimeout(() => {
      if (
        !video.seeking &&
        video.readyState >= 2 &&
        Math.abs(video.currentTime - clampedReq) < 0.01
      ) {
        resolveApproximate();
      } else {
        fail(
          new MediaValidationError(
            "DECODE_FAILED",
            "Timed out waiting for the requested video frame.",
          ),
        );
      }
    }, 2500);
    video.currentTime = clampedReq;
    if (sameTime && fallbackTimer === null) {
      // Guard against browsers that suppress seeked/rVFC when seeking to the current timestamp.
      fallbackTimer = setTimeout(resolveApproximate, 120);
    }
  });

  try {
    return await Promise.race([abortPromise, seekPromise]);
  } finally {
    cleanupAbort();
    releaseTracked();
  }
}

export interface NativeDecodeOptions {
  video: HTMLVideoElement;
  config: SamplingConfig;
  signal?: AbortSignal;
  trackInfo?: VideoTrackInfo | null;
  registry?: MediaResourceRegistry;
  onFrame: (
    frame: DecodedFrame,
    index: number,
    total: number,
  ) => Promise<void> | void;
}

/**
 * Decodes bounded sampled frames from an HTMLVideoElement using rVFC when available
 * and seek-only approximate timing otherwise. Always keeps requestedTimeSec and
 * presentationTimeSec separate.
 */
export async function decodeFramesNative(
  options: NativeDecodeOptions,
): Promise<{
  timingSource: TimingSource;
  decodeBackend: DecodeBackend;
  decodedCount: number;
}> {
  const { video, config, signal, trackInfo, onFrame } = options;
  const registry = options.registry ?? new MediaResourceRegistry();
  throwIfAborted(signal);

  const norm = validateTrimAndSampling(
    config,
    video.duration,
    video.videoWidth,
    video.videoHeight,
  );
  const schedule = buildSampleSchedule(
    norm.trimStartSec,
    norm.trimEndSec,
    norm.hz,
    norm.maxSamples,
  );

  const canvas = registry.trackCanvas(document.createElement("canvas"));
  canvas.width = norm.analysisWidthPx;
  canvas.height = norm.analysisHeightPx;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    registry.releaseCanvas(canvas);
    throw new MediaValidationError(
      "DECODE_FAILED",
      "Unable to allocate 2D canvas context for frame extraction.",
    );
  }

  let observedSource: TimingSource = hasRequestVideoFrameCallback(video)
    ? "rvfc"
    : "seek-approximate";
  let decodedCount = 0;

  try {
    for (let i = 0; i < schedule.length; i++) {
      throwIfAborted(signal);
      const requestedTimeSec = schedule[i];
      const seekRes = await seekNativeVideoFrame(
        video,
        requestedTimeSec,
        signal,
        registry,
      );
      throwIfAborted(signal);

      // A later successful callback cannot upgrade earlier approximate observations.
      if (seekRes.isApproximate) observedSource = "seek-approximate";
      ctx.drawImage(video, 0, 0, norm.analysisWidthPx, norm.analysisHeightPx);
      const { data } = ctx.getImageData(
        0,
        0,
        norm.analysisWidthPx,
        norm.analysisHeightPx,
      );

      const indexedMatch = trackInfo?.frames.length
        ? resolveNearestIndexedFrame(
            trackInfo.frames,
            seekRes.presentationTimeSec,
          )
        : null;

      const timestamp: FrameTimestamp = {
        requestedTimeSec,
        presentationTimeSec: seekRes.presentationTimeSec,
        durationSec: indexedMatch?.frame.durationSec ?? null,
        timingSource: seekRes.timingSource,
        isApproximate: seekRes.isApproximate,
        driftSec: seekRes.driftSec,
        frameIndex: indexedMatch?.frame.index ?? null,
      };

      await onFrame(
        {
          timestamp,
          widthPx: norm.analysisWidthPx,
          heightPx: norm.analysisHeightPx,
          data,
          decodeBackend: "native",
        },
        i,
        schedule.length,
      );
      decodedCount++;
    }
    return {
      timingSource: observedSource,
      decodeBackend: "native",
      decodedCount,
    };
  } finally {
    registry.releaseCanvas(canvas);
  }
}

export interface WebCodecsDecodeOptions {
  buffer: ArrayBuffer | Uint8Array;
  config: SamplingConfig;
  signal?: AbortSignal;
  registry?: MediaResourceRegistry;
  onFrame: (
    frame: DecodedFrame,
    index: number,
    total: number,
  ) => Promise<void> | void;
}

/**
 * Selects the minimal set of GOP frame indices required to decode the target
 * sample frames via WebCodecs VideoDecoder.
 */
export function selectRequiredDecodeIndices(
  frames: IndexedFrame[],
  targetIndices: number[],
): { decodeOrderIndices: number[]; targetIndexSet: Set<number> } {
  const targetIndexSet = new Set(targetIndices);
  // B-frames can depend on references later in presentation order. Walk
  // backwards in decode order to include dependencies once per target GOP.
  const sorted = frames.map((_, i) => i).sort(
    (a, b) => frames[a].decodeTimeSec - frames[b].decodeTimeSec || a - b,
  );
  const decodeOrderIndices: number[] = [];
  let required = false;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const idx = sorted[i];
    required ||= targetIndexSet.has(idx);
    if (required) decodeOrderIndices.push(idx);
    if (frames[idx].isKeyFrame) required = false;
  }
  decodeOrderIndices.reverse();
  return { decodeOrderIndices, targetIndexSet };
}

/**
 * Decodes bounded sampled frames directly from an MP4/WebM buffer using the
 * browser WebCodecs VideoDecoder API with exact container/VideoFrame PTS.
 */
export async function decodeFramesWithWebCodecs(
  options: WebCodecsDecodeOptions,
): Promise<{
  timingSource: TimingSource;
  decodeBackend: DecodeBackend;
  decodedCount: number;
  trackInfo: VideoTrackInfo;
}> {
  if (!isWebCodecsSupported()) {
    throw new MediaValidationError(
      "DECODE_FAILED",
      "WebCodecs VideoDecoder is not available in this browser.",
    );
  }
  const { config, signal, onFrame } = options;
  const registry = options.registry ?? new MediaResourceRegistry();
  throwIfAborted(signal);

  const bytes =
    options.buffer instanceof Uint8Array
      ? options.buffer
      : new Uint8Array(options.buffer);
  const trackInfo = parseVideoContainer(bytes);
  if (!trackInfo.codec) {
    throw new MediaValidationError(
      "DECODE_FAILED",
      "Unable to determine WebCodecs codec string from container.",
    );
  }

  const decoderConfig: VideoDecoderConfig = {
    codec: trackInfo.codec,
    codedWidth: trackInfo.widthPx,
    codedHeight: trackInfo.heightPx,
    ...(trackInfo.codecDescription
      ? { description: trackInfo.codecDescription }
      : {}),
  };

  const support = await VideoDecoder.isConfigSupported(decoderConfig);
  if (!support.supported) {
    throw new MediaValidationError(
      "DECODE_FAILED",
      `WebCodecs does not support codec "${trackInfo.codec}".`,
    );
  }

  const norm = validateTrimAndSampling(
    config,
    trackInfo.durationSec,
    trackInfo.widthPx,
    trackInfo.heightPx,
  );
  const schedule = buildSampleSchedule(
    norm.trimStartSec,
    norm.trimEndSec,
    norm.hz,
    norm.maxSamples,
  );

  const targetsByFrameIndex = new Map<number, number[]>();
  const targetFrameIndices: number[] = [];
  for (let i = 0; i < schedule.length; i++) {
    const match = resolveNearestIndexedFrame(trackInfo.frames, schedule[i]);
    if (!match) continue;
    const fIdx = match.frame.index;
    const list = targetsByFrameIndex.get(fIdx);
    // Oversampling must not duplicate observations at a single presentation time.
    if (list) continue;
    else {
      targetsByFrameIndex.set(fIdx, [i]);
      targetFrameIndices.push(fIdx);
    }
  }

  const { decodeOrderIndices } = selectRequiredDecodeIndices(
    trackInfo.frames,
    targetFrameIndices,
  );

  const canvas = registry.trackCanvas(document.createElement("canvas"));
  canvas.width = norm.analysisWidthPx;
  canvas.height = norm.analysisHeightPx;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    registry.releaseCanvas(canvas);
    throw new MediaValidationError(
      "DECODE_FAILED",
      "Unable to allocate 2D canvas context for WebCodecs extraction.",
    );
  }

  const capturedFrames: {
    scheduleIndex: number;
    frame: DecodedFrame;
  }[] = [];
  let decodeError: Error | null = null;
  let decodedCount = 0;
  let lastScheduleIndex = -1;
  const drain = async () => {
    capturedFrames.sort((a, b) => a.scheduleIndex - b.scheduleIndex);
    while (capturedFrames.length) {
      throwIfAborted(signal);
      const item = capturedFrames.shift()!;
      if (item.scheduleIndex <= lastScheduleIndex) {
        throw new MediaValidationError("DECODE_FAILED", "Unordered decoder output.");
      }
      lastScheduleIndex = item.scheduleIndex;
      await onFrame(item.frame, item.scheduleIndex, schedule.length);
      decodedCount++;
    }
  };

  const decoder = registry.trackDecoder(
    new VideoDecoder({
      output: (videoFrame: VideoFrame) => {
        registry.trackFrame(videoFrame);
        try {
          if (signal?.aborted || decodeError) return;
          if (capturedFrames.length * canvas.width * canvas.height * 4 >= 48 * 1024 * 1024) {
            throw new Error("Decoder exceeded the 48 MiB output queue.");
          }
          const ptsSec = videoFrame.timestamp / 1_000_000;
          const match = resolveNearestIndexedFrame(trackInfo.frames, ptsSec);
          if (!match) return;
          const scheduleIndices = targetsByFrameIndex.get(match.frame.index);
          if (!scheduleIndices?.length) return;

          ctx.drawImage(
            videoFrame,
            0,
            0,
            norm.analysisWidthPx,
            norm.analysisHeightPx,
          );
          const { data } = ctx.getImageData(
            0,
            0,
            norm.analysisWidthPx,
            norm.analysisHeightPx,
          );
          for (const schedIdx of scheduleIndices) {
            const requestedTimeSec = schedule[schedIdx];
            const copy =
              scheduleIndices.length > 1 ? new Uint8ClampedArray(data) : data;
            capturedFrames.push({
              scheduleIndex: schedIdx,
              frame: {
                timestamp: {
                  requestedTimeSec,
                  presentationTimeSec: ptsSec,
                  durationSec:
                    videoFrame.duration != null
                      ? videoFrame.duration / 1_000_000
                      : match.frame.durationSec,
                  timingSource: "webcodecs",
                  isApproximate: false,
                  driftSec: ptsSec - requestedTimeSec,
                  frameIndex: match.frame.index,
                },
                widthPx: norm.analysisWidthPx,
                heightPx: norm.analysisHeightPx,
                data: copy,
                decodeBackend: "webcodecs",
              },
            });
          }
        } catch (e) {
          decodeError = new MediaValidationError("DECODE_FAILED", String(e));
        } finally {
          registry.releaseFrame(videoFrame);
        }
      },
      error: (err: DOMException) => {
        decodeError = new MediaValidationError(
          "DECODE_FAILED",
          err.message || "WebCodecs decode error.",
        );
      },
    }),
  );

  try {
    decoder.configure(decoderConfig);
    for (const fIdx of decodeOrderIndices) {
      throwIfAborted(signal);
      if (decodeError) throw decodeError;
      const f = trackInfo.frames[fIdx];
      if (f.byteSize <= 0 || f.byteOffset + f.byteSize > bytes.byteLength) {
        continue;
      }
      const chunk = new EncodedVideoChunk({
        type: f.isKeyFrame ? "key" : "delta",
        timestamp: Math.round(f.presentationTimeSec * 1_000_000),
        duration: Math.round(f.durationSec * 1_000_000),
        data: bytes.subarray(f.byteOffset, f.byteOffset + f.byteSize),
      });
      decoder.decode(chunk);
      // Let the consumer finish inference before feeding another large batch.
      // No callback should retain VideoFrame handles while waiting on a worker.
      const deadline = performance.now() + 5000;
      while (decoder.decodeQueueSize > 3) {
        throwIfAborted(signal);
        if (decodeError) throw decodeError;
        if (performance.now() > deadline) {
          throw new MediaValidationError("DECODE_FAILED", "Decoder stalled.");
        }
        await new Promise(resolve => setTimeout(resolve, 2));
      }
      if (capturedFrames.length) await drain();
    }
    throwIfAborted(signal);
    await decoder.flush();
    throwIfAborted(signal);
    if (decodeError) throw decodeError;

    await drain();
    if (!decodedCount || decodedCount !== targetFrameIndices.length) {
      throw new MediaValidationError("DECODE_FAILED", "Incomplete indexed video output.");
    }
    return {
      timingSource: "webcodecs",
      decodeBackend: "webcodecs",
      decodedCount,
      trackInfo,
    };
  } finally {
    registry.releaseDecoder(decoder);
    registry.releaseCanvas(canvas);
  }
}
