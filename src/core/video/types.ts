import type { Box } from "../math";

/**
 * Source of frame presentation timestamps.
 * - "webcodecs": exact PTS from container index / WebCodecs VideoFrame.timestamp
 * - "rvfc": presentation mediaTime reported by HTMLVideoElement.requestVideoFrameCallback
 * - "seek-approximate": seek-only fallback using HTMLVideoElement.currentTime (approximate)
 */
export type TimingSource = "webcodecs" | "rvfc" | "seek-approximate";

export type DecodeBackend = "webcodecs" | "native";

export type ContainerFormat = "mp4" | "webm" | "unknown";

export const SUPPORTED_PLAYBACK_RATES = [0.1, 0.25, 0.5, 1, 2, 4] as const;
export type PlaybackRate = (typeof SUPPORTED_PLAYBACK_RATES)[number];

export type PlaybackDirection = 1 | -1;

export const MAX_ANALYSIS_SAMPLES = 1800;
export const MAX_MEDIA_BYTES = 500_000_000;
export const CANONICAL_ANALYSIS_WIDTH_PX = 480;

export interface FrameTimestamp {
  /** Requested target time in seconds from media origin. */
  requestedTimeSec: number;
  /** Decoded or reported presentation timestamp in seconds from media origin. */
  presentationTimeSec: number;
  /** Decoded frame duration in seconds, if known from container or VideoFrame. */
  durationSec: number | null;
  /** Provenance of presentationTimeSec. */
  timingSource: TimingSource;
  /** True when timing is seek-only approximate rather than indexed or rVFC-measured. */
  isApproximate: boolean;
  /** Signed difference: presentationTimeSec - requestedTimeSec (seconds). */
  driftSec: number;
  /** Zero-based frame index in presentation order when indexed, otherwise null. */
  frameIndex: number | null;
}

export interface IndexedFrame {
  /** Zero-based index in presentation order. */
  index: number;
  /** Presentation timestamp in seconds from media origin. */
  presentationTimeSec: number;
  /** Decode timestamp in seconds from media origin. */
  decodeTimeSec: number;
  /** Frame duration in seconds. */
  durationSec: number;
  /** Whether this frame is a random-access keyframe (sync sample). */
  isKeyFrame: boolean;
  /** Byte offset in the container buffer (0 if unavailable). */
  byteOffset: number;
  /** Encoded payload size in bytes (0 if unavailable). */
  byteSize: number;
}

export interface VideoTrackInfo {
  container: ContainerFormat;
  codec: string | null;
  /** Raw codec configuration bytes (e.g. avcC box payload) for WebCodecs VideoDecoder. */
  codecDescription: Uint8Array | null;
  widthPx: number;
  heightPx: number;
  durationSec: number;
  frameCount: number;
  isVariableFrameRate: boolean;
  nominalFps: number | null;
  minFrameDeltaSec: number | null;
  maxFrameDeltaSec: number | null;
  timingSource: TimingSource;
  isApproximate: boolean;
  /** Frames sorted in ascending presentation timestamp order. */
  frames: IndexedFrame[];
}

export interface SamplingConfig {
  /** Trim start in seconds from media origin (>= 0). */
  startSec: number;
  /** Trim end in seconds from media origin (> startSec, <= durationSec). */
  endSec: number;
  /** Requested sampling rate in Hz (1..30). */
  hz: number;
  /** Target decode/analysis raster width in pixels. */
  widthPx: number;
  /** Upper bound on sampled frames (defaults to MAX_ANALYSIS_SAMPLES = 1800). */
  maxSamples?: number;
}

export interface WorkloadEstimate {
  sampleCount: number;
  requestedSampleCount: number;
  clamped: boolean;
  maxSamples: number;
  trimStartSec: number;
  trimEndSec: number;
  trimDurationSec: number;
  hz: number;
  analysisWidthPx: number;
  analysisHeightPx: number;
  pixelsPerFrame: number;
  totalPixels: number;
  estimatedWorkingMemoryBytes: number;
  decodeBackend: DecodeBackend;
  timingSource: TimingSource;
  isApproximateTiming: boolean;
  warnings: string[];
}

export interface DecodedFrame {
  timestamp: FrameTimestamp;
  widthPx: number;
  heightPx: number;
  data: Uint8ClampedArray;
  decodeBackend: DecodeBackend;
}

export interface AnalysisFrameRecord {
  timestamp: FrameTimestamp;
  decodeBackend: DecodeBackend;
  boxCount: number;
}

export interface AnalysisResult {
  inference?: { activeBackend: string; cacheState: string; integrityState: string; fallbackReason?: string };
  variableFrameRate?: boolean;
  rows: Box[];
  frames: AnalysisFrameRecord[];
  timingSource: TimingSource;
  isApproximateTiming: boolean;
  decodeBackend: DecodeBackend;
  workload: WorkloadEstimate;
}

export interface LoopRange {
  enabled: boolean;
  startSec: number;
  endSec: number;
}

export interface ClockState {
  /** Single canonical media time in seconds consumed by overlays and 3D views. */
  canonicalTimeSec: number;
  /** Last explicitly requested seek or playback target time in seconds. */
  requestedTimeSec: number;
  /** Last decoded or observed presentation timestamp in seconds. */
  presentationTimeSec: number;
  timingSource: TimingSource;
  isApproximate: boolean;
  /** Human-readable provenance label (explicitly flags seek-only timing as approximate). */
  timingLabel: string;
  durationSec: number;
  playing: boolean;
  direction: PlaybackDirection;
  rate: number;
  loop: LoopRange;
  frameIndex: number | null;
  frameCount: number | null;
  driftSec: number;
}

export interface ResourceMetrics {
  activeObjectUrls: number;
  activeWorkers: number;
  activeDecoders: number;
  activeFrames: number;
  activeCanvases: number;
  activeAbortControllers: number;
  activeListeners: number;
  totalCreated: number;
  totalDisposed: number;
}

export class MediaValidationError extends Error {
  readonly code:
    | "EMPTY_INPUT"
    | "UNSUPPORTED_CONTAINER"
    | "MALFORMED_CONTAINER"
    | "NO_VIDEO_TRACK"
    | "INVALID_TRIM"
    | "INVALID_SAMPLING"
    | "INVALID_DIMENSIONS"
    | "SIZE_LIMIT_EXCEEDED"
    | "DECODE_FAILED"
    | "CANCELLED";

  constructor(code: MediaValidationError["code"], message: string) {
    super(message);
    this.name = "MediaValidationError";
    this.code = code;
  }
}

export function formatTimingLabel(source: TimingSource): string {
  switch (source) {
    case "webcodecs":
      return "Indexed PTS (WebCodecs)";
    case "rvfc":
      return "Decoded presentation time (rVFC)";
    case "seek-approximate":
      return "Approximate timing (seek-only)";
  }
}
