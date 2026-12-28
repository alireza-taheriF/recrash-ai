import {
  DecodeBackend,
  IndexedFrame,
  MAX_ANALYSIS_SAMPLES,
  MAX_MEDIA_BYTES,
  MediaValidationError,
  SamplingConfig,
  TimingSource,
  VideoTrackInfo,
  WorkloadEstimate,
} from "./types";

export interface NormalizedSampling {
  trimStartSec: number;
  trimEndSec: number;
  trimDurationSec: number;
  hz: number;
  analysisWidthPx: number;
  analysisHeightPx: number;
  maxSamples: number;
  requestedSampleCount: number;
  sampleCount: number;
  clamped: boolean;
}

export function validateMediaByteSize(byteLength: number): void {
  if (!Number.isFinite(byteLength) || byteLength <= 0) {
    throw new MediaValidationError("EMPTY_INPUT", "Media file is empty.");
  }
  if (byteLength > MAX_MEDIA_BYTES) {
    throw new MediaValidationError(
      "SIZE_LIMIT_EXCEEDED",
      `Media file exceeds the ${Math.round(MAX_MEDIA_BYTES / 1e6)} MB limit.`,
    );
  }
}

export function validateTrimAndSampling(
  config: SamplingConfig,
  durationSec: number,
  videoWidthPx: number,
  videoHeightPx: number,
): NormalizedSampling {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new MediaValidationError(
      "INVALID_TRIM",
      "Media duration must be a positive finite number of seconds.",
    );
  }
  if (
    !Number.isFinite(videoWidthPx) ||
    !Number.isFinite(videoHeightPx) ||
    videoWidthPx <= 0 ||
    videoHeightPx <= 0
  ) {
    throw new MediaValidationError(
      "INVALID_DIMENSIONS",
      "Video dimensions must be positive finite pixel counts.",
    );
  }
  const { startSec, endSec, hz, widthPx } = config;
  if (
    !Number.isFinite(startSec) ||
    !Number.isFinite(endSec) ||
    startSec < 0 ||
    endSec <= startSec ||
    endSec > durationSec + 1e-3
  ) {
    throw new MediaValidationError(
      "INVALID_TRIM",
      `Invalid trim interval [${startSec}, ${endSec}] s for duration ${durationSec.toFixed(3)} s.`,
    );
  }
  if (!Number.isFinite(hz) || hz < 0.5 || hz > 60) {
    throw new MediaValidationError(
      "INVALID_SAMPLING",
      `Sampling rate ${hz} Hz is out of supported bounds (0.5–60 Hz).`,
    );
  }
  if (!Number.isFinite(widthPx) || widthPx < 64 || widthPx > 3840) {
    throw new MediaValidationError(
      "INVALID_DIMENSIONS",
      `Analysis width ${widthPx} px is out of supported bounds (64–3840 px).`,
    );
  }

  const maxSamples = Math.min(
    MAX_ANALYSIS_SAMPLES,
    Math.max(1, Math.floor(config.maxSamples ?? MAX_ANALYSIS_SAMPLES)),
  );
  const trimStartSec = Math.max(0, startSec);
  const trimEndSec = Math.min(durationSec, endSec);
  const trimDurationSec = trimEndSec - trimStartSec;
  const requestedSampleCount = Math.max(1, Math.ceil(trimDurationSec * hz));
  const sampleCount = Math.min(maxSamples, requestedSampleCount);
  const analysisWidthPx = Math.round(widthPx);
  const analysisHeightPx = Math.max(
    1,
    Math.round((analysisWidthPx * videoHeightPx) / videoWidthPx),
  );

  if (analysisHeightPx > 8192 || analysisHeightPx * analysisWidthPx > 8_400_000) {
    throw new MediaValidationError("INVALID_DIMENSIONS", "Frame too large. Reduce the analysis width.");
  }
  return {
    trimStartSec,
    trimEndSec,
    trimDurationSec,
    hz,
    analysisWidthPx,
    analysisHeightPx,
    maxSamples,
    requestedSampleCount,
    sampleCount,
    clamped: requestedSampleCount > maxSamples,
  };
}

/**
 * Generates deterministic requested sample timestamps in seconds from media origin,
 * strictly bounded by [trimStartSec, trimEndSec] and maxSamples.
 */
export function buildSampleSchedule(
  startSec: number,
  endSec: number,
  hz: number,
  maxSamples = MAX_ANALYSIS_SAMPLES,
): number[] {
  const count = Math.min(
    Math.min(MAX_ANALYSIS_SAMPLES, Math.max(1, Math.floor(maxSamples))),
    Math.max(1, Math.ceil((endSec - startSec) * hz)),
  );
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = startSec + i / hz;
    if (t > endSec + 1e-6) break;
    times.push(Math.min(t, endSec));
  }
  return times;
}

/**
 * Estimates compute and memory workload before starting decode/inference.
 */
export function estimateWorkload(params: {
  config: SamplingConfig;
  durationSec: number;
  videoWidthPx: number;
  videoHeightPx: number;
  decodeBackend: DecodeBackend;
  timingSource: TimingSource;
  trackInfo?: VideoTrackInfo | null;
}): WorkloadEstimate {
  const norm = validateTrimAndSampling(
    params.config,
    params.durationSec,
    params.videoWidthPx,
    params.videoHeightPx,
  );
  const pixelsPerFrame = norm.analysisWidthPx * norm.analysisHeightPx;
  const totalPixels = pixelsPerFrame * norm.sampleCount;
  // Working memory: 1 RGBA canvas + 1 transferred ImageData buffer + 1 decoded frame buffer
  const estimatedWorkingMemoryBytes = pixelsPerFrame * 4 * 3;
  const isApproximateTiming = params.timingSource === "seek-approximate";

  const warnings: string[] = [];
  if (norm.clamped) {
    warnings.push(
      `Requested ${norm.requestedSampleCount} samples; bounded to ${norm.maxSamples} samples.`,
    );
  }
  if (isApproximateTiming) {
    warnings.push(
      "Seek-only timing is approximate; actual presentation timestamps are unavailable on this path.",
    );
  }
  if (params.trackInfo?.isVariableFrameRate) {
    warnings.push(
      "Variable frame rate (VFR) detected; decoded presentation timestamps may differ from uniform sample times.",
    );
  }
  if (norm.hz > 0 && 1 / norm.hz > 0.6) {
    warnings.push(
      "Sample interval exceeds 0.6 s; tracker identity linking may drop between samples.",
    );
  }

  return {
    sampleCount: norm.sampleCount,
    requestedSampleCount: norm.requestedSampleCount,
    clamped: norm.clamped,
    maxSamples: norm.maxSamples,
    trimStartSec: norm.trimStartSec,
    trimEndSec: norm.trimEndSec,
    trimDurationSec: norm.trimDurationSec,
    hz: norm.hz,
    analysisWidthPx: norm.analysisWidthPx,
    analysisHeightPx: norm.analysisHeightPx,
    pixelsPerFrame,
    totalPixels,
    estimatedWorkingMemoryBytes,
    decodeBackend: params.decodeBackend,
    timingSource: params.timingSource,
    isApproximateTiming,
    warnings,
  };
}

/**
 * Binary-searches sorted indexed frames for the frame whose presentation timestamp
 * is closest to requestedTimeSec. Returns both the frame and signed drift (pts - req).
 */
export function resolveNearestIndexedFrame(
  frames: IndexedFrame[],
  requestedTimeSec: number,
): { frame: IndexedFrame; driftSec: number } | null {
  if (!frames.length) return null;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid].presentationTimeSec < requestedTimeSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  let best = frames[lo];
  if (lo > 0) {
    const prev = frames[lo - 1];
    if (
      Math.abs(prev.presentationTimeSec - requestedTimeSec) <=
      Math.abs(best.presentationTimeSec - requestedTimeSec)
    ) {
      best = prev;
    }
  }
  return {
    frame: best,
    driftSec: best.presentationTimeSec - requestedTimeSec,
  };
}
