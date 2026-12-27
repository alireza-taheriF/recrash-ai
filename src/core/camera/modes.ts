import { calibrateDetailed } from "../calibration";
import { intersectLines2D } from "./geometry";
import { calibrateKnownCamera } from "./pose";
import type {
  AssistedLineInput,
  CalibrationConfig,
  CalibrationRejectionReason,
  CalibrationResult,
  CalibrationWarning,
  MotionClassificationResult,
  SurveyedPlaneInput,
} from "./types";

export const DISABLED_METRIC_OUTPUTS: readonly string[] = [
  "meters",
  "speed_m_s",
  "acceleration_m_s2",
  "stopping_distance_m",
];

/**
 * Pixel mode: explicitly disables all metric outputs and keeps consumers in image pixel space.
 */
export function createPixelModeCalibration(
  reason?: string,
  rejectionReasons: CalibrationRejectionReason[] = [],
): CalibrationResult {
  const assumptions = [
    reason ??
      "Uncalibrated pixel-space mode. Positions and speeds are reported in analysis pixels only.",
  ];
  return {
    mode: "pixel",
    provenance: "pixel_space_uncalibrated",
    unit: "px",
    metricEnabled: false,
    disabledMetricOutputs: [...DISABLED_METRIC_OUTPUTS],
    projector: null,
    diagnostics: null,
    rejectionReasons,
    warnings: [],
    assumptions,
  };
}

/**
 * Surveyed plane mode: multi-reference normalized DLT with robust outlier rejection,
 * optional distortion undistortion, coverage diagnostics, and independent check points.
 */
export function calibrateSurveyedPlane(
  input: SurveyedPlaneInput,
): CalibrationResult {
  const { projector, rejectionReasons } = calibrateDetailed(input.points, {
    ...input.options,
    checkPoints: input.checkPoints,
    mode: "surveyed_plane",
    provenance: "surveyed_plane_homography",
  });

  if (!projector) {
    return {
      mode: "surveyed_plane",
      provenance: "surveyed_plane_homography",
      unit: "px",
      metricEnabled: false,
      disabledMetricOutputs: [...DISABLED_METRIC_OUTPUTS],
      projector: null,
      diagnostics: null,
      rejectionReasons,
      warnings: [],
      assumptions: [
        "Surveyed-plane calibration rejected; metric outputs disabled and reverted to pixel space.",
      ],
    };
  }

  return {
    mode: "surveyed_plane",
    provenance: "surveyed_plane_homography",
    unit: "m",
    metricEnabled: true,
    disabledMetricOutputs: [],
    projector,
    diagnostics: projector.diagnostics,
    rejectionReasons: [],
    warnings: projector.diagnostics.warnings,
    assumptions: projector.diagnostics.assumptions,
  };
}

/**
 * Assisted road-line mode:
 * Derives a planar road homography from two pairs of parallel road lines
 * (longitudinal lane edges + transverse crosswalk/stop lines) and BOTH orthogonal
 * ground dimensions (widthM and lengthM).
 *
 * Scientific guard: a single assumed length cannot establish perspective on a ground plane
 * and is always rejected with `insufficient_perspective_constraint`.
 */
export function calibrateAssistedLine(
  input: AssistedLineInput,
): CalibrationResult {
  const fail = (
    reasons: CalibrationRejectionReason[],
    note: string,
  ): CalibrationResult => ({
    mode: "assisted_line",
    provenance: "assisted_line_estimate",
    unit: "px",
    metricEnabled: false,
    disabledMetricOutputs: [...DISABLED_METRIC_OUTPUTS],
    projector: null,
    diagnostics: null,
    rejectionReasons: reasons,
    warnings: [],
    assumptions: [note],
  });

  // Explicitly reject single-length inputs or incomplete orthogonal constraints
  if (
    (input.singleSegment !== undefined || input.singleAssumedLengthM !== undefined) &&
    (!input.longitudinalPair || !input.transversePair)
  ) {
    return fail(
      ["insufficient_perspective_constraint"],
      "A single assumed length cannot establish planar perspective; provide two pairs of parallel road lines with both width and length, or surveyed ground points.",
    );
  }

  if (
    !input.longitudinalPair ||
    !input.transversePair ||
    input.widthM === undefined ||
    input.lengthM === undefined
  ) {
    return fail(
      ["insufficient_perspective_constraint"],
      "Assisted line calibration requires two pairs of parallel road lines plus both width (m) and longitudinal length (m).",
    );
  }

  if (
    !Number.isFinite(input.widthM) ||
    !Number.isFinite(input.lengthM) ||
    input.widthM <= 0 ||
    input.lengthM <= 0
  ) {
    return fail(
      ["malformed_input"],
      "Assumed road width and longitudinal length must be finite positive values in meters.",
    );
  }

  const [l1, l2] = input.longitudinalPair;
  const [t1, t2] = input.transversePair;

  // Compute the four road-quadrilateral corners from intersections of the two line pairs
  const c00 = intersectLines2D(l1, t1);
  const c10 = intersectLines2D(l2, t1);
  const c11 = intersectLines2D(l2, t2);
  const c01 = intersectLines2D(l1, t2);
  if (!c00 || !c10 || !c11 || !c01) {
    return fail(
      ["degenerate_lines"],
      "Longitudinal and transverse line pairs do not form four valid intersections.",
    );
  }

  // Ground coordinates: X across width [0, widthM], Y along lane [0, lengthM]
  const W = input.widthM;
  const L = input.lengthM;
  const syntheticQuad = [
    [c00[0], c00[1], 0, 0],
    [c10[0], c10[1], W, 0],
    [c11[0], c11[1], W, L],
    [c01[0], c01[1], 0, L],
  ];

  const assumptions = [
    `Assisted line estimate using assumed orthogonal road rectangle ${W.toFixed(2)} m × ${L.toFixed(2)} m.`,
    "Assumes both line pairs are truly parallel and mutually perpendicular on a flat Z = 0 road plane.",
    "Assumes a fixed camera; metric accuracy depends directly on the assumed road dimensions.",
  ];

  const { projector, rejectionReasons } = calibrateDetailed(syntheticQuad, {
    robust: false,
    checkPoints: input.checkPoints,
    imageSize: input.imageSize,
    intrinsics: input.intrinsics,
    distortion: input.distortion,
    mode: "assisted_line",
    provenance: "assisted_line_estimate",
    assumptions,
  });

  if (!projector) {
    return fail(
      rejectionReasons.length > 0 ? rejectionReasons : ["degenerate_lines"],
      "Assisted road lines produced an invalid or horizon-straddling homography; metric outputs disabled.",
    );
  }

  const assistedWarning: CalibrationWarning = {
    code: "assisted_assumptions",
    message: `Metric scale relies on assumed road markings (${W.toFixed(2)} m × ${L.toFixed(2)} m) rather than directly surveyed ground coordinates.`,
  };
  projector.diagnostics.warnings = [
    assistedWarning,
    ...projector.diagnostics.warnings,
  ];

  return {
    mode: "assisted_line",
    provenance: "assisted_line_estimate",
    unit: "m",
    metricEnabled: true,
    disabledMetricOutputs: [],
    projector,
    diagnostics: projector.diagnostics,
    rejectionReasons: [],
    warnings: projector.diagnostics.warnings,
    assumptions,
  };
}

/**
 * Unified calibration entry point across all four modes with camera-motion safety gating.
 * If camera motion is classified as a moving camera or has insufficient background support,
 * unsupported fixed-plane metric outputs are automatically disabled.
 */
export function calibrateCamera(
  config: CalibrationConfig,
  motion?: MotionClassificationResult,
): CalibrationResult {
  // Gate fixed-plane metric calibration against moving or unsupported cameras
  if (config.mode !== "pixel" && motion && !motion.metricAllowed) {
    const reason: CalibrationRejectionReason =
      motion.classification === "moving_camera"
        ? "moving_camera_unsupported"
        : "insufficient_background_support";
    return {
      mode: config.mode,
      provenance: "pixel_space_uncalibrated",
      unit: "px",
      metricEnabled: false,
      disabledMetricOutputs: [...DISABLED_METRIC_OUTPUTS],
      projector: null,
      diagnostics: null,
      rejectionReasons: [reason],
      warnings: [],
      assumptions: [
        motion.classification === "moving_camera"
          ? "Moving camera detected from background motion; fixed-plane metric outputs are disabled."
          : "Insufficient masked background support to verify camera stability; metric outputs are disabled.",
      ],
    };
  }

  let result: CalibrationResult;
  switch (config.mode) {
    case "pixel":
      result = createPixelModeCalibration(config.reason);
      break;
    case "surveyed_plane":
      result = calibrateSurveyedPlane(config);
      break;
    case "assisted_line":
      result = calibrateAssistedLine(config);
      break;
    case "known_camera":
      result = calibrateKnownCamera(config);
      break;
  }

  if (
    result.metricEnabled &&
    motion &&
    motion.classification === "pan_tilt_jitter"
  ) {
    const warning: CalibrationWarning = {
      code: "camera_jitter_requires_stabilization",
      message:
        "Small pan/tilt camera jitter detected; stabilize observations to the reference frame before projecting into metric coordinates.",
    };
    result.warnings = [...result.warnings, warning];
    if (result.diagnostics) {
      result.diagnostics.warnings = result.warnings;
    }
  }

  return result;
}
