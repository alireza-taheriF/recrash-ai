import type { Box, Ref } from "../math";

export type Point2D = readonly [number, number];
export type Point3D = readonly [number, number, number];

export type CalibrationMode =
  | "pixel"
  | "surveyed_plane"
  | "assisted_line"
  | "known_camera";

export type CalibrationProvenance =
  | "pixel_space_uncalibrated"
  | "surveyed_plane_homography"
  | "assisted_line_estimate"
  | "known_camera_ray_plane";

export type CalibrationUnit = "px" | "m";

export type CalibrationRejectionReason =
  | "insufficient_points"
  | "malformed_input"
  | "duplicate_points"
  | "collinear_points"
  | "ill_conditioned"
  | "horizon_crossing"
  | "implausible_scale"
  | "insufficient_inliers"
  | "invalid_intrinsics"
  | "invalid_distortion"
  | "invalid_pose"
  | "insufficient_perspective_constraint"
  | "degenerate_lines"
  | "moving_camera_unsupported"
  | "insufficient_background_support";

export type CalibrationWarningCode =
  | "no_independent_check"
  | "low_coverage"
  | "extrapolation"
  | "outliers_rejected"
  | "assisted_assumptions"
  | "high_residual"
  | "camera_jitter_requires_stabilization";

export interface CalibrationWarning {
  code: CalibrationWarningCode;
  message: string;
}

export interface CoverageMetrics {
  imageSize: readonly [number, number];
  imageHull: Point2D[];
  groundHull: Point2D[];
  imageHullAreaPx2: number;
  imageHullAreaRatio: number;
  imageSpanRatio: readonly [number, number];
  groundHullAreaM2: number;
  adequacy: "poor" | "fair" | "good";
}

export interface ScaleDiagnostics {
  /** Local ground scale at the reference centroid (meters per pixel). */
  metersPerPixelMin: number;
  metersPerPixelMax: number;
  metersPerPixelMean: number;
  anisotropyRatio: number;
}

export interface ExtrapolationAssessment {
  queryCount: number;
  extrapolatedCount: number;
  maxDistancePx: number;
  hasExtrapolation: boolean;
}

export interface CalibrationDiagnostics {
  mode: CalibrationMode;
  provenance: CalibrationProvenance;
  unit: CalibrationUnit;
  metricEnabled: boolean;
  /** Inlier RMSE in image pixels (equals full RMSE when all points are inliers). */
  rmsePx: number;
  /** Per-point image-space reprojection residuals in pixels (length = input fit points). */
  residualsPx: number[];
  /** Inlier RMSE in ground meters (equals full RMSE when all points are inliers). */
  rmseM: number;
  /** Per-point ground-space residuals in meters (length = input fit points). */
  residualsM: number[];
  /** RMSE across all finite input points before outlier exclusion. */
  allRmsePx: number;
  allRmseM: number;
  /** SVD condition ratio of the DLT system (or 1 for analytic known-camera pose). */
  condition: number;
  /** Boolean mask indicating which input reference points were retained as inliers. */
  inlierMask: boolean[];
  inlierCount: number;
  outlierCount: number;
  /** Independent surveyed check-point evaluation (never used during fitting). */
  hasIndependentCheck: boolean;
  checkCount: number;
  checkResidualsPx: number[];
  checkResidualsM: number[];
  checkRmsePx: number | null;
  checkRmseM: number | null;
  /** Leave-one-out cross-validation RMSE when >= 5 inliers exist (internal check only). */
  looRmsePx: number | null;
  looRmseM: number | null;
  coverage: CoverageMetrics | null;
  scale: ScaleDiagnostics | null;
  warnings: CalibrationWarning[];
  assumptions: string[];
}

export interface CalibrationProjector {
  (u: number, v: number): [number, number];
  backProject: (X: number, Y: number) => [number, number];
  isExtrapolated: (u: number, v: number) => boolean;
  extrapolationDistancePx: (u: number, v: number) => number;
  assessExtrapolation: (points: readonly Point2D[]) => ExtrapolationAssessment;
  diagnostics: CalibrationDiagnostics;
}

export interface CalibrateOptions {
  /** Enable robust multi-reference outlier rejection when points.length >= 5 (default: true). */
  robust?: boolean;
  /** Reprojection inlier threshold in analysis pixels (default: 3.5). */
  inlierThresholdPx?: number;
  /** Deterministic RNG seed for RANSAC when C(N, 4) > 210 (default: 42). */
  seed?: number;
  /** Maximum RANSAC trials when N > 10 (default: 500). */
  maxIterations?: number;
  /** Held-out surveyed check points [u, v, X, Y] evaluated independently of fit. */
  checkPoints?: Ref;
  /** Analysis image dimensions [width, height] in pixels (default: [480, 270]). */
  imageSize?: readonly [number, number];
  /** Plausible road-plane scale bounds in meters per pixel. */
  minMetersPerPixel?: number;
  maxMetersPerPixel?: number;
  maxLocalAnisotropy?: number;
  /** Optional pinhole intrinsics + lens distortion applied before homography. */
  intrinsics?: CameraIntrinsics;
  distortion?: DistortionCoeffs;
  /** Internal mode tag override. */
  mode?: CalibrationMode;
  provenance?: CalibrationProvenance;
  assumptions?: string[];
}

export interface CameraIntrinsics {
  /** Focal lengths in pixels. */
  fx: number;
  fy: number;
  /** Principal point in pixels. */
  cx: number;
  cy: number;
  /** Image dimensions in pixels. */
  width: number;
  height: number;
  /** Optional pixel skew (default 0). */
  skew?: number;
}

/** OpenCV / Brown-Conrady radial (k1, k2, k3) and tangential (p1, p2) distortion coefficients. */
export interface DistortionCoeffs {
  k1: number;
  k2: number;
  p1: number;
  p2: number;
  k3?: number;
}

/**
 * Explicit camera extrinsics mapping world road-plane coordinates (X, Y, Z) in meters
 * (right-handed, Z = 0 on road, +Z pointing up) to OpenCV camera coordinates
 * (Xc right, Yc down, Zc forward): p_cam = R * p_world + t.
 */
export interface CameraExtrinsics {
  /** 3x3 proper rotation matrix R in SO(3). */
  R: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ];
  /** 3x1 translation vector t in meters. */
  t: Point3D;
}

/** Human-friendly fixed camera mounting parameters relative to the Z = 0 road plane. */
export interface CameraMounting {
  /** Camera optical center height above the road plane in meters (must be > 0). */
  heightM: number;
  /** Depression angle below horizontal in degrees (must be in (0, 90)). */
  pitchDeg: number;
  /** Azimuth angle around world +Z in degrees (0 = looking along +Y, 90 = looking along +X). */
  yawDeg: number;
  /** Roll around optical axis in degrees (must be in (-45, 45)). */
  rollDeg?: number;
  /** Optional world ground coordinates of camera nadir (default [0, 0]). */
  positionXY?: Point2D;
}

export interface LineSegment2D {
  p1: Point2D;
  p2: Point2D;
}

export interface SurveyedReferencePoint {
  u: number;
  v: number;
  X: number;
  Y: number;
  role?: "fit" | "check";
  label?: string;
}

export interface SurveyedPlaneInput {
  mode: "surveyed_plane";
  points: Ref;
  checkPoints?: Ref;
  options?: Omit<CalibrateOptions, "checkPoints" | "mode" | "provenance">;
}

/**
 * Assisted road-line calibration.
 * Requires two pairs of parallel ground-plane lines forming a perspective quadrilateral
 * AND both orthogonal metric dimensions (widthM and lengthM).
 * A single assumed length cannot establish perspective and is explicitly rejected.
 */
export interface AssistedLineInput {
  mode: "assisted_line";
  /** Two parallel longitudinal road lines (e.g., left and right lane edges) in image pixels. */
  longitudinalPair?: readonly [LineSegment2D, LineSegment2D];
  /** Two parallel transverse road lines (e.g., crosswalk/stop lines) in image pixels. */
  transversePair?: readonly [LineSegment2D, LineSegment2D];
  /** Known width between longitudinal lines in meters. */
  widthM?: number;
  /** Known longitudinal spacing between transverse lines in meters. */
  lengthM?: number;
  /** Optional single assumed segment (always rejected as insufficient for perspective). */
  singleSegment?: LineSegment2D;
  singleAssumedLengthM?: number;
  checkPoints?: Ref;
  imageSize?: readonly [number, number];
  intrinsics?: CameraIntrinsics;
  distortion?: DistortionCoeffs;
}

export interface KnownCameraInput {
  mode: "known_camera";
  intrinsics: CameraIntrinsics;
  distortion?: DistortionCoeffs;
  extrinsics?: CameraExtrinsics;
  mounting?: CameraMounting;
  checkPoints?: Ref;
}

export interface PixelModeInput {
  mode: "pixel";
  reason?: string;
}

export type CalibrationConfig =
  | PixelModeInput
  | SurveyedPlaneInput
  | AssistedLineInput
  | KnownCameraInput;

export interface CalibrationResult {
  mode: CalibrationMode;
  provenance: CalibrationProvenance;
  unit: CalibrationUnit;
  metricEnabled: boolean;
  disabledMetricOutputs: string[];
  projector: CalibrationProjector | null;
  diagnostics: CalibrationDiagnostics | null;
  rejectionReasons: CalibrationRejectionReason[];
  warnings: CalibrationWarning[];
  assumptions: string[];
}

export interface FeatureMatch {
  /** Image coordinates in reference (or previous) frame in analysis pixels. */
  u0: number;
  v0: number;
  /** Image coordinates in current frame in analysis pixels. */
  u1: number;
  v1: number;
  /** Optional matcher confidence score. */
  score?: number;
}

export interface ForegroundMask {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CameraMotionClass =
  | "stationary"
  | "pan_tilt_jitter"
  | "moving_camera"
  | "insufficient_support";

export interface MotionClassificationOptions {
  /** Foreground boxes in frame 0 (reference/previous) to exclude. */
  masks0?: readonly ForegroundMask[];
  /** Foreground boxes in frame 1 (current) to exclude. */
  masks1?: readonly ForegroundMask[];
  /** Padding margin around foreground boxes in pixels (default: 6). */
  maskMarginPx?: number;
  /** Image dimensions [width, height] in pixels (default: [480, 270]). */
  imageSize?: readonly [number, number];
  /** Minimum background matches required for reliable classification (default: 8). */
  minBackgroundMatches?: number;
  /** Minimum background inliers required to permit stabilization (default: 12). */
  minStabilizationInliers?: number;
  /** Minimum inlier ratio required for stabilization (default: 0.65). */
  minStabilizationInlierRatio?: number;
  /** Minimum convex hull coverage ratio of background inliers for stabilization (default: 0.12). */
  minStabilizationCoverage?: number;
  /** Maximum median displacement (px) to classify as stationary (default: 0.75). */
  stationaryMedianPx?: number;
  /** Maximum P90 inlier displacement (px) to classify as stationary (default: 1.5). */
  stationaryP90Px?: number;
  /** RANSAC inlier threshold in pixels (default: 1.5). */
  inlierThresholdPx?: number;
  /** Deterministic RNG seed (default: 17). */
  seed?: number;
}

export interface MotionClassificationResult {
  classification: CameraMotionClass;
  canStabilize: boolean;
  metricAllowed: boolean;
  totalMatches: number;
  maskedForegroundMatches: number;
  backgroundMatches: number;
  inlierCount: number;
  inlierRatio: number;
  inlierMask: boolean[];
  medianDisplacementPx: number;
  p90DisplacementPx: number;
  homographyRmsePx: number | null;
  similarityScale: number | null;
  rotationDeg: number | null;
  backgroundCoverageRatio: number;
  occupiedQuadrants: number;
  /** Projective warp H mapping current frame (u1, v1) -> reference frame (u0, v0), when available. */
  warpCurrentToRef: number[] | null;
  reasons: string[];
}

export interface StabilizedBox extends Box {
  coordinateFrame: "stabilized_reference";
  stabilizationProvenance: "background_homography";
  rawBox: Readonly<Box>;
}

export interface FrameStabilizer {
  readonly motion: MotionClassificationResult;
  stabilizePoint: (u: number, v: number) => [number, number];
  stabilizeBox: (box: Readonly<Box>) => StabilizedBox | null;
}

export interface MotionFrameInput {
  timeS: number;
  matchesToRef: readonly FeatureMatch[];
  masksRef?: readonly ForegroundMask[];
  masksCurrent?: readonly ForegroundMask[];
}

export interface SequenceMotionSummary {
  overallClass: CameraMotionClass;
  canStabilizeAll: boolean;
  metricAllowed: boolean;
  frameResults: Array<{
    timeS: number;
    result: MotionClassificationResult;
  }>;
  reasons: string[];
}
