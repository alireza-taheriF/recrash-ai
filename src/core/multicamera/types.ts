import type { Box, Ref } from "../math";

export type CameraId = "camA" | "camB";

export type CoordinateFrame = "image_px_480w" | "shared_world_m";

export type TimeSource =
  | "media_seconds"
  | "decoded_frame_seconds"
  | "synthetic_clock_seconds";

export type ProvenanceKind =
  | "observed_media"
  | "detected_box"
  | "estimate"
  | "assumption"
  | "reference_truth"
  | "simulation"
  | "unavailable";

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];

export interface CameraObservation {
  readonly cameraId: CameraId;
  /** Local media timestamp in seconds from this camera's origin. */
  readonly tLocalSec: number;
  readonly timeSource: TimeSource;
  readonly coordinateFrame: "image_px_480w";
  readonly box: Readonly<Box>;
  readonly provenance: "detected_box" | "observed_media";
}

export interface AlignedCameraObservation extends CameraObservation {
  /** Timestamp aligned into Camera A's reference clock (seconds). */
  readonly tAlignedSec: number;
  readonly appliedOffsetSec: number;
}

export interface PinholeIntrinsics {
  readonly fx: number;
  readonly fy: number;
  readonly cx: number;
  readonly cy: number;
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface PinholeExtrinsics {
  /** Camera optical center in shared_world_m. */
  readonly positionM: Vec3;
  /** 3x3 orthogonal rotation matrix mapping shared_world_m to camera frame: X_cam = R * (X_world - C). */
  readonly rotationWorldToCam: readonly [Vec3, Vec3, Vec3];
}

export interface PinholeCameraModel {
  readonly cameraId: CameraId;
  readonly intrinsics: PinholeIntrinsics;
  readonly extrinsics: PinholeExtrinsics;
  readonly coordinateFrame: "shared_world_m";
  readonly provenance: "assumption" | "estimate";
}

export interface GroundCalibrationDiagnostics {
  readonly rmsePx: number;
  readonly residualsPx: readonly number[];
  readonly rmseM: number;
  readonly residualsM: readonly number[];
  readonly condition: number;
}

export interface CalibratedGroundCamera {
  readonly cameraId: CameraId;
  readonly coordinateFrame: "shared_world_m";
  readonly refs: Ref;
  readonly project: (u: number, v: number) => [number, number];
  readonly backProject: (x: number, y: number) => [number, number];
  readonly diagnostics: GroundCalibrationDiagnostics;
  readonly provenance: "estimate";
}

export interface WorldRay {
  readonly originM: Vec3;
  readonly direction: Vec3;
  readonly coordinateFrame: "shared_world_m";
}

export interface CalibratedPinholeCamera {
  readonly cameraId: CameraId;
  readonly coordinateFrame: "shared_world_m";
  /** 3x4 projection matrix mapping homogeneous [X, Y, Z, 1]^T to [w*u, w*v, w]^T. */
  readonly projectionMatrix: readonly [
    readonly [number, number, number, number],
    readonly [number, number, number, number],
    readonly [number, number, number, number],
  ];
  readonly cameraCenterM: Vec3;
  readonly project3D: (x: number, y: number, z: number) => [number, number];
  readonly pixelToWorldRay: (u: number, v: number) => WorldRay | null;
  readonly diagnostics: {
    readonly rmsePx: number | null;
    readonly residualsPx: readonly number[];
    readonly condition: number | null;
  };
  readonly provenance: "assumption" | "estimate";
}

export interface DualCameraRig {
  readonly camA: {
    readonly ground?: CalibratedGroundCamera | null;
    readonly pinhole?: CalibratedPinholeCamera | null;
  };
  readonly camB: {
    readonly ground?: CalibratedGroundCamera | null;
    readonly pinhole?: CalibratedPinholeCamera | null;
  };
}

export interface TimeOffsetSpec {
  /** Offset in seconds added to Camera B local timestamps: t_aligned = t_B_local + offsetSec. */
  readonly offsetSec: number;
  readonly source: "manual" | "qualified_suggestion";
  readonly provenance: "assumption" | "estimate";
}

export interface OffsetCandidateScore {
  readonly offsetSec: number;
  readonly medianDisagreementM: number;
  readonly overlapPairs: number;
}

export interface OffsetSuggestion {
  readonly status: "qualified" | "rejected";
  readonly suggestedOffsetSec: number | null;
  readonly medianDisagreementM: number | null;
  readonly overlapDurationSec: number;
  readonly matchedPairs: number;
  readonly rejectionReasons: readonly string[];
  readonly provenance: "estimate" | "unavailable";
  readonly candidates: readonly OffsetCandidateScore[];
}

export interface IdentityMappingEntry {
  readonly worldTrackId: string;
  readonly camATrackId: number | null;
  readonly camBTrackId: number | null;
  readonly status: "mapped" | "unresolved";
  readonly provenance: "assumption";
  readonly note?: string;
}

export type RejectionReason =
  | "non_overlap"
  | "low_baseline"
  | "low_parallax_angle"
  | "unresolved_identity"
  | "duplicate_identity_mapping"
  | "incompatible_rays"
  | "behind_camera"
  | "high_reprojection_error"
  | "high_disagreement"
  | "rejected_gap"
  | "uncalibrated_camera"
  | "invalid_projection"
  | "insufficient_matched_pairs"
  | "ambiguous_minimum";

export interface PositionUncertaintyM {
  readonly sigmaX: number;
  readonly sigmaY: number;
  readonly sigmaZ: number | null;
  /** Approximate 95% confidence radius in meters (2.7955 * RMS_3D for 3D, 2.4477 * RMS_2D for 2D). */
  readonly radius95M: number | null;
  readonly assumedPixelSigmaPx: number;
}

export interface FusedSample {
  readonly tSec: number;
  readonly worldTrackId: string;
  readonly mode: "triangulated_3d" | "fused_ground_2d" | "rejected";
  readonly coordinateFrame: "shared_world_m";
  readonly positionM: Vec3 | null;
  readonly planarAssumption: boolean;
  readonly disagreementM: number | null;
  readonly uncertaintyM: PositionUncertaintyM | null;
  readonly reprojectionErrorPx: {
    readonly camA: number | null;
    readonly camB: number | null;
  };
  readonly triangulationAngleDeg: number | null;
  readonly baselineM: number | null;
  readonly timeDeltaSec: number | null;
  readonly timeInterpolation: "exact" | "bracketed_linear" | "rejected_gap";
  readonly rejectionReasons: readonly RejectionReason[];
  readonly provenance: "estimate" | "unavailable";
}

export interface FusedTrackResult {
  readonly worldTrackId: string;
  readonly camATrackId: number | null;
  readonly camBTrackId: number | null;
  readonly mappingStatus: "mapped" | "unresolved" | "duplicate_rejected";
  readonly samples: readonly FusedSample[];
  readonly acceptedCount: number;
  readonly rejectedCount: number;
  readonly rejectionCounts: Readonly<Record<string, number>>;
  readonly meanDisagreementM: number | null;
  readonly maxDisagreementM: number | null;
  readonly rmseReprojectionPx: {
    readonly camA: number | null;
    readonly camB: number | null;
  };
  readonly meanUncertaintyRadius95M: number | null;
}

export interface FusionConfig {
  /** Maximum adjacent frame gap allowed for asynchronous linear interpolation (seconds). */
  readonly maxAsyncGapSec?: number;
  /** Tolerance for treating two timestamps as exact matches (seconds). */
  readonly exactTimeToleranceSec?: number;
  /** Minimum physical baseline between Camera A and Camera B optical centers (meters). */
  readonly minBaselineM?: number;
  /** Minimum ray intersection angle for 3D triangulation (degrees). */
  readonly minRayAngleDeg?: number;
  /** Maximum skew ray distance (3D disagreement) allowed for triangulation (meters). */
  readonly maxRaySkewM?: number;
  /** Maximum per-camera reprojection error allowed for triangulation (pixels). */
  readonly maxReprojectionPx?: number;
  /** Maximum 2D ground-plane disagreement allowed when fusing planar homographies (meters). */
  readonly maxGroundDisagreementM?: number;
  /** Assumed isotropic image measurement standard deviation for uncertainty propagation (pixels). */
  readonly assumedPixelSigmaPx?: number;
}

export interface DualCameraFusionResult {
  readonly experimental: true;
  readonly coordinateFrame: "shared_world_m";
  readonly offset: TimeOffsetSpec;
  readonly overlap: {
    readonly startSec: number | null;
    readonly endSec: number | null;
    readonly durationSec: number;
    readonly hasOverlap: boolean;
  };
  readonly baselineM: number | null;
  readonly globalRejectionReasons: readonly RejectionReason[];
  readonly tracks: readonly FusedTrackResult[];
  readonly summary: {
    readonly totalSamples: number;
    readonly acceptedSamples: number;
    readonly rejectedSamples: number;
    readonly rejectionCounts: Readonly<Record<string, number>>;
    readonly camAReprojectionRmsePx: number | null;
    readonly camBReprojectionRmsePx: number | null;
    readonly meanDisagreementM: number | null;
  };
  readonly provenance: "estimate" | "unavailable";
}

/** Separate ground-truth schema consumed exclusively by post-hoc evaluation. */
export interface DualCameraTruthEntity {
  readonly worldTrackId: string;
  readonly positionM: Vec3;
}

export interface DualCameraTruthFrame {
  readonly tSec: number;
  readonly entities: readonly DualCameraTruthEntity[];
  readonly coordinateFrame: "shared_world_m";
  readonly provenance: "reference_truth";
}

export interface DualCameraEvaluationResult {
  readonly experimental: true;
  readonly coordinateFrame: "shared_world_m";
  readonly matched: number;
  readonly missing: number;
  readonly rejectedFused: number;
  readonly totalTruthEligible: number;
  readonly error3dMaeM: number | null;
  readonly error3dRmseM: number | null;
  readonly errorXyMaeM: number | null;
  readonly errorXyRmseM: number | null;
  readonly errorZMaeM: number | null;
  readonly errorZRmseM: number | null;
  readonly reprojectionMaePx: {
    readonly camA: number | null;
    readonly camB: number | null;
  };
  readonly reprojectionRmsePx: {
    readonly camA: number | null;
    readonly camB: number | null;
  };
  readonly empiricalCoverage95: number | null;
  readonly provenance: "estimate" | "unavailable";
}
