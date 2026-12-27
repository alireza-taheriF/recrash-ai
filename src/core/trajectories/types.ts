import type { Box } from "../math";
import type { calibrate } from "../calibration";

export type Projector = ReturnType<typeof calibrate>;

export type CoordinateFrame = "ground_meters" | "image_pixels";

export type DataProvenance =
  | "observed_box"
  | "estimated_kinematics"
  | "smoothed_estimate"
  | "assumed_dimension"
  | "manual_confirmation"
  | "unavailable";

export type TrajectoryMethod =
  | "raw"
  | "savitzky_golay"
  | "kalman"
  | "polynomial";

export type ContactProxyKind =
  | "bottom_center"
  | "painted_extent"
  | "custom_fraction";

export interface ContactProxyConfig {
  /** Proxy extraction mode. Defaults to painted_extent for blue/red labels and bottom_center otherwise. */
  kind?: ContactProxyKind;
  /** Horizontal fraction across box width (0..1). Default 0.5. */
  horizontalFraction?: number;
  /** Vertical fraction down box height (0..1). Default 1.0 (0.68 for painted_extent). */
  verticalFraction?: number;
  /** Analysis raster width in pixels used to detect edge clipping. Default 480. */
  rasterWidthPx?: number;
  /** Analysis raster height in pixels used to detect edge clipping. Default 270. */
  rasterHeightPx?: number;
  /** Margin from raster border in pixels to flag a clipped box. Default 2. */
  edgeMarginPx?: number;
  /** Assumed pixel-space vertical/horizontal bias offset [du, dv] (applied only when applyBiasCorrection is true). */
  assumedPixelBias?: readonly [number, number];
  /** Assumed ground-plane bias offset [dX, dY] in meters (applied only when applyBiasCorrection is true). */
  assumedGroundBiasM?: readonly [number, number];
  /** When true, subtracts assumedPixelBias / assumedGroundBiasM from the raw proxy before projection/output. Default false. */
  applyBiasCorrection?: boolean;
}

export interface ContactProxyBiasEstimate {
  proxyKind: ContactProxyKind;
  horizontalFraction: number;
  verticalFraction: number;
  /** True when the bounding box touches the analysis raster boundary, indicating elevated contact-proxy bias. */
  clipped: boolean;
  clippedEdges: readonly ("left" | "right" | "top" | "bottom")[];
  /** Assumed or modeled pixel bias [du, dv] in analysis pixels. */
  biasPx: readonly [number, number];
  /** Modeled ground-plane bias [dX, dY] in meters (NaN in pixel space). */
  biasGroundM: readonly [number, number];
  /** Local Jacobian sensitivity in meters per pixel at the proxy location (NaN in pixel space). */
  sensitivityMPerPx: number;
  /** Whether assumed bias correction was applied to the projected X, Y coordinates. */
  correctionApplied: boolean;
  provenance: DataProvenance;
}

export interface DerivativeWindowMetadata {
  method: TrajectoryMethod;
  /** Index of the leftmost sample in the segment used for this derivative estimate. */
  leftIndex: number;
  /** Index of the rightmost sample in the segment used for this derivative estimate. */
  rightIndex: number;
  /** Number of observations contributing to this derivative estimate. */
  sampleCount: number;
  /** Elapsed time in seconds spanned by the derivative window. */
  durationS: number;
  /** True if this sample sits at the start or end of a contiguous segment. */
  isEndpoint: boolean;
  /** True if a gap precedes this sample. */
  gapBefore: boolean;
  /** True if a gap follows this sample. */
  gapAfter: boolean;
  /** True when irregular timestamps were detected inside a uniform-grid-oriented filter window. */
  irregularTimestamps: boolean;
}

export type HeadingStatus =
  | "estimated"
  | "stationary_unavailable"
  | "unavailable";

export interface SampleProvenance {
  position: DataProvenance;
  velocity: DataProvenance;
  heading: DataProvenance;
  acceleration: DataProvenance;
}

export interface TrajectorySample {
  readonly id: number;
  /** Explicit timestamp in seconds from media origin. */
  readonly t: number;
  /** Immutable original observation box. */
  readonly rawBox: Readonly<Box>;
  /** Raw image-space contact proxy [u, v] in analysis pixels. */
  readonly proxyPixel: readonly [number, number];
  /** Contact proxy bias diagnostics for this observation. */
  readonly proxyBias: ContactProxyBiasEstimate;
  /** Position X in the active coordinate frame (NaN if projection invalid). */
  readonly X: number;
  /** Position Y in the active coordinate frame (NaN if projection invalid). */
  readonly Y: number;
  /** Velocity X in frame units per second (NaN when unavailable). */
  readonly vx: number;
  /** Velocity Y in frame units per second (NaN when unavailable). */
  readonly vy: number;
  /** Speed magnitude in frame units per second (NaN when unavailable). */
  readonly speed: number;
  /** Heading in radians in [-pi, pi], NaN when stationary or unavailable. */
  readonly heading: number;
  readonly headingStatus: HeadingStatus;
  /** Acceleration X in frame units per second^2 (NaN when unavailable). */
  readonly ax: number;
  /** Acceleration Y in frame units per second^2 (NaN when unavailable). */
  readonly ay: number;
  /** Signed tangential acceleration (a . v / |v|) in frame units per second^2 (NaN when stationary or unavailable). */
  readonly tangentialAcc: number;
  /** Signed lateral/normal acceleration ((vx*ay - vy*ax) / |v|) in frame units per second^2 (NaN when stationary or unavailable). */
  readonly normalAcc: number;
  /** Acceleration magnitude |a| in frame units per second^2 (NaN when unavailable). */
  readonly acc: number;
  readonly windowMeta: DerivativeWindowMetadata;
  readonly provenance: SampleProvenance;
}

export interface TrajectoryGap {
  readonly startTimeS: number;
  readonly endTimeS: number;
  readonly durationS: number;
  readonly beforeIndex: number;
  readonly afterIndex: number;
}

export interface TrajectorySeries {
  readonly trackId: number | null;
  readonly method: TrajectoryMethod;
  readonly frame: CoordinateFrame;
  readonly maxGapS: number;
  readonly minSpeedForHeading: number;
  /** Number of input observations rejected because projection returned non-finite coordinates. */
  readonly rejectedProjectionCount: number;
  readonly gaps: readonly TrajectoryGap[];
  readonly samples: readonly TrajectorySample[];
}

export interface MethodPeakSummary {
  readonly method: TrajectoryMethod;
  readonly medianWindowSamples: number;
  readonly medianWindowDurationS: number;
  readonly peakSpeed: number;
  readonly peakAcc: number;
  readonly peakTangentialAccAbs: number;
  /** Ratio of this method's peak speed to raw peak speed (NaN if unavailable). */
  readonly speedAttenuationRatio: number;
  /** Ratio of this method's peak acceleration to raw peak acceleration (NaN if unavailable). */
  readonly accAttenuationRatio: number;
}

export interface DerivativeWindowComparison {
  readonly frame: CoordinateFrame;
  readonly raw: MethodPeakSummary;
  readonly savitzkyGolay: MethodPeakSummary;
  readonly kalman: MethodPeakSummary;
  readonly polynomial: MethodPeakSummary;
}

export interface TrajectoryBundle {
  readonly trackId: number | null;
  readonly frame: CoordinateFrame;
  readonly maxGapS: number;
  readonly rejectedProjectionCount: number;
  readonly gaps: readonly TrajectoryGap[];
  readonly raw: TrajectorySeries;
  readonly savitzkyGolay: TrajectorySeries;
  readonly kalman: TrajectorySeries;
  readonly polynomial: TrajectorySeries;
  readonly windowComparison: DerivativeWindowComparison;
}

export interface SavitzkyGolayOptions {
  /** Odd window length >= 3 (default 5). */
  windowSize?: number;
  /** Polynomial degree (default 2, must be < windowSize). */
  degree?: number;
}

export interface KalmanOptions {
  /** Measurement position standard deviation in frame units (default 0.15 m or 1.5 px). */
  measurementNoise?: number;
  /** Process jerk/acceleration spectral density in frame units / s^3 (default 4.0 m/s^3 or 40 px/s^3). */
  processNoise?: number;
  /** Apply Rauch-Tung-Striebel backward smoothing pass (default true). */
  rtsSmooth?: boolean;
}

export interface PolynomialOptions {
  /** Half-window duration in seconds around each target timestamp (default 0.25 s). */
  halfWindowS?: number;
  /** Minimum number of points on each side when available (default 2). */
  minNeighborsPerSide?: number;
  /** Polynomial degree (1 or 2, default 2). */
  degree?: 1 | 2;
  /** Use tricube distance weighting within the local window (default true). */
  weighted?: boolean;
}

export interface TrajectoryExtractionOptions {
  /** Maximum elapsed time in seconds between adjacent observations before inserting a gap (default 0.155 s). */
  maxGapS?: number;
  /** Speed threshold below which heading and tangential/normal acceleration are marked unavailable (default 0.35 m/s or 3.5 px/s). */
  minSpeedForHeading?: number;
  proxy?: ContactProxyConfig;
  savitzkyGolay?: SavitzkyGolayOptions;
  kalman?: KalmanOptions;
  polynomial?: PolynomialOptions;
}
