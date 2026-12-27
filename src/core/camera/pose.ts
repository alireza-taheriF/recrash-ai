import type {
  CalibrationDiagnostics,
  CalibrationProjector,
  CalibrationRejectionReason,
  CalibrationResult,
  CalibrationWarning,
  CameraExtrinsics,
  CameraMounting,
  KnownCameraInput,
  Point2D,
  Point3D,
  ScaleDiagnostics,
} from "./types";
import {
  distortNormalized,
  undistortNormalized,
  validateDistortion,
  validateIntrinsics,
  ZERO_DISTORTION,
} from "./distortion";

const DEG_TO_RAD = Math.PI / 180;

const DISABLED_METRIC_OUTPUTS = [
  "meters",
  "speed_m_s",
  "acceleration_m_s2",
  "stopping_distance_m",
];

function dot3(a: Point3D, b: Point3D): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Point3D, b: Point3D): Point3D {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize3(v: Point3D): Point3D | null {
  const n = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(n) || n < 1e-12) return null;
  return [v[0] / n, v[1] / n, v[2] / n];
}

function mat3MulVec(
  R: CameraExtrinsics["R"],
  v: Point3D,
): Point3D {
  return [
    R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2],
    R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2],
    R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2],
  ];
}

function mat3TransposeMulVec(
  R: CameraExtrinsics["R"],
  v: Point3D,
): Point3D {
  return [
    R[0][0] * v[0] + R[1][0] * v[1] + R[2][0] * v[2],
    R[0][1] * v[0] + R[1][1] * v[1] + R[2][1] * v[2],
    R[0][2] * v[0] + R[1][2] * v[1] + R[2][2] * v[2],
  ];
}

/**
 * Validates that R is a proper 3x3 rotation matrix in SO(3):
 * R^T R = I (Frobenius norm error < 1e-4) and det(R) = +1 (rejecting reflections).
 */
export function validateRotationMatrix(R: readonly (readonly number[])[]): {
  valid: boolean;
  orthoError: number;
  det: number;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (R.length !== 3 || R.some((row) => row.length !== 3 || !row.every(Number.isFinite))) {
    return {
      valid: false,
      orthoError: NaN,
      det: NaN,
      reasons: ["Rotation matrix R must be a finite 3x3 matrix."],
    };
  }

  let sqErr = 0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) sum += R[k][i] * R[k][j];
      const target = i === j ? 1 : 0;
      sqErr += (sum - target) * (sum - target);
    }
  }
  const orthoError = Math.sqrt(sqErr);
  const det =
    R[0][0] * (R[1][1] * R[2][2] - R[1][2] * R[2][1]) -
    R[0][1] * (R[1][0] * R[2][2] - R[1][2] * R[2][0]) +
    R[0][2] * (R[1][0] * R[2][1] - R[1][1] * R[2][0]);

  if (orthoError > 1e-4) {
    reasons.push(`Rotation matrix is not orthonormal (||R^T R - I||_F = ${orthoError.toExponential(2)}).`);
  }
  if (Math.abs(det - 1) > 1e-4) {
    reasons.push(`Rotation matrix must have determinant +1 (got ${det.toFixed(4)}).`);
  }
  return { valid: reasons.length === 0, orthoError, det, reasons };
}

/**
 * Converts fixed camera mounting parameters into OpenCV camera extrinsics (R, t).
 * World convention: right-handed (X, Y, Z) in meters, Z = 0 road plane, +Z up.
 * Camera convention: OpenCV right-handed (+Xc right, +Yc down, +Zc optical axis forward).
 * yawDeg = 0 looks along world +Y; yawDeg = 90 looks along world +X.
 * pitchDeg > 0 tilts optical axis downward toward the road plane.
 */
export function extrinsicsFromMounting(mounting: CameraMounting): {
  valid: boolean;
  extrinsics?: CameraExtrinsics;
  reasons: string[];
} {
  const reasons: string[] = [];
  const { heightM, pitchDeg, yawDeg, rollDeg = 0, positionXY = [0, 0] } = mounting;
  if (
    ![heightM, pitchDeg, yawDeg, rollDeg, positionXY[0], positionXY[1]].every(
      Number.isFinite,
    )
  ) {
    return { valid: false, reasons: ["Camera mounting parameters must be finite."] };
  }
  if (heightM <= 0 || heightM > 200) {
    reasons.push("Camera heightM must be in (0, 200] meters above the road plane.");
  }
  if (pitchDeg <= 0 || pitchDeg >= 90) {
    reasons.push("Camera depression pitchDeg must be strictly between 0 and 90 degrees.");
  }
  if (Math.abs(rollDeg) >= 45) {
    reasons.push("Camera rollDeg must be strictly within (-45, 45) degrees.");
  }
  if (reasons.length > 0) return { valid: false, reasons };

  const yaw = yawDeg * DEG_TO_RAD;
  const pitch = pitchDeg * DEG_TO_RAD;
  const roll = rollDeg * DEG_TO_RAD;

  // Optical axis (+Zc) in world coordinates: tilted down by pitchDeg from horizontal.
  const forward: Point3D = [
    Math.sin(yaw) * Math.cos(pitch),
    Math.cos(yaw) * Math.cos(pitch),
    -Math.sin(pitch),
  ];
  const worldUp: Point3D = [0, 0, 1];
  const right0 = normalize3(cross3(forward, worldUp));
  if (!right0) {
    return { valid: false, reasons: ["Singular camera look direction."] };
  }
  const down0 = normalize3(cross3(forward, right0));
  if (!down0) {
    return { valid: false, reasons: ["Singular camera orientation."] };
  }

  // Apply roll around optical axis (+Zc)
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const right: Point3D = [
    cr * right0[0] + sr * down0[0],
    cr * right0[1] + sr * down0[1],
    cr * right0[2] + sr * down0[2],
  ];
  const down: Point3D = [
    -sr * right0[0] + cr * down0[0],
    -sr * right0[1] + cr * down0[1],
    -sr * right0[2] + cr * down0[2],
  ];

  // Rows of R are the camera basis vectors expressed in world coordinates:
  // Xc = right · (P - C), Yc = down · (P - C), Zc = forward · (P - C)
  const R: CameraExtrinsics["R"] = [right, down, forward];
  const C: Point3D = [positionXY[0], positionXY[1], heightM];
  const RC = mat3MulVec(R, C);
  const t: Point3D = [-RC[0], -RC[1], -RC[2]];

  const rotCheck = validateRotationMatrix(R);
  if (!rotCheck.valid) {
    return { valid: false, reasons: rotCheck.reasons };
  }
  return { valid: true, extrinsics: { R, t }, reasons: [] };
}

export function validateExtrinsics(extrinsics: CameraExtrinsics): {
  valid: boolean;
  cameraPositionWorld?: Point3D;
  reasons: string[];
} {
  const rotCheck = validateRotationMatrix(extrinsics.R);
  const reasons = [...rotCheck.reasons];
  if (extrinsics.t.length !== 3 || !extrinsics.t.every(Number.isFinite)) {
    reasons.push("Translation vector t must be a finite 3-vector.");
  }
  if (reasons.length > 0) return { valid: false, reasons };

  // Camera center in world coordinates: C = -R^T * t
  const rtT = mat3TransposeMulVec(extrinsics.R, extrinsics.t);
  const C: Point3D = [-rtT[0], -rtT[1], -rtT[2]];
  if (C[2] <= 0) {
    reasons.push(
      `Camera optical center must be above the Z = 0 road plane (got Z = ${C[2].toFixed(3)} m).`,
    );
  }
  // Optical axis (+Zc) in world coords is row 2 of R; it should not point straight up away from road.
  const opticalAxisZ = extrinsics.R[2][2];
  if (opticalAxisZ >= 0.999) {
    reasons.push("Camera optical axis points directly away from the road plane.");
  }
  return { valid: reasons.length === 0, cameraPositionWorld: C, reasons };
}

function rms(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.sqrt(values.reduce((acc, v) => acc + v * v, 0) / values.length);
}

function estimateScaleAtPixel(
  project: (u: number, v: number) => [number, number],
  u: number,
  v: number,
): ScaleDiagnostics | null {
  const eps = 0.5;
  const [x1, y1] = project(u + eps, v);
  const [x0, y0] = project(u - eps, v);
  const [x3, y3] = project(u, v + eps);
  const [x2, y2] = project(u, v - eps);
  if (![x1, y1, x0, y0, x3, y3, x2, y2].every(Number.isFinite)) return null;

  const j11 = (x1 - x0) / (2 * eps);
  const j21 = (y1 - y0) / (2 * eps);
  const j12 = (x3 - x2) / (2 * eps);
  const j22 = (y3 - y2) / (2 * eps);

  // Singular values of 2x2 Jacobian J
  const a = j11 * j11 + j21 * j21;
  const b = j11 * j12 + j21 * j22;
  const c = j12 * j12 + j22 * j22;
  const trace = a + c;
  const diff = Math.hypot(a - c, 2 * b);
  const sMax = Math.sqrt(Math.max(0, (trace + diff) / 2));
  const sMin = Math.sqrt(Math.max(0, (trace - diff) / 2));
  if (!Number.isFinite(sMax) || !Number.isFinite(sMin) || sMin <= 0) return null;
  return {
    metersPerPixelMin: sMin,
    metersPerPixelMax: sMax,
    metersPerPixelMean: Math.sqrt(sMin * sMax),
    anisotropyRatio: sMax / sMin,
  };
}

export function calibrateKnownCamera(input: KnownCameraInput): CalibrationResult {
  const rejectionReasons: CalibrationRejectionReason[] = [];
  const assumptions = [
    "Assumes planar road at Z = 0 m with right-handed world +Z up and OpenCV camera (+X right, +Y down, +Z forward).",
    "Assumes supplied camera intrinsics, distortion, and pose are physically accurate for this fixed camera.",
  ];

  const intrCheck = validateIntrinsics(input.intrinsics);
  if (!intrCheck.valid) {
    rejectionReasons.push("invalid_intrinsics");
  }

  const distortion = input.distortion ?? ZERO_DISTORTION;
  if (input.distortion) {
    const distCheck = validateDistortion(distortion, input.intrinsics);
    if (!distCheck.valid) {
      rejectionReasons.push("invalid_distortion");
    }
  }

  let extrinsics: CameraExtrinsics | undefined = input.extrinsics;
  if (!extrinsics && input.mounting) {
    const built = extrinsicsFromMounting(input.mounting);
    if (!built.valid || !built.extrinsics) {
      rejectionReasons.push("invalid_pose");
    } else {
      extrinsics = built.extrinsics;
    }
  }
  if (!extrinsics) {
    if (!rejectionReasons.includes("invalid_pose")) {
      rejectionReasons.push("invalid_pose");
    }
  }

  let cameraCenter: Point3D | undefined;
  if (extrinsics) {
    const extCheck = validateExtrinsics(extrinsics);
    if (!extCheck.valid || !extCheck.cameraPositionWorld) {
      if (!rejectionReasons.includes("invalid_pose")) {
        rejectionReasons.push("invalid_pose");
      }
    } else {
      cameraCenter = extCheck.cameraPositionWorld;
    }
  }

  if (rejectionReasons.length > 0 || !extrinsics || !cameraCenter) {
    return {
      mode: "known_camera",
      provenance: "known_camera_ray_plane",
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

  const K = input.intrinsics;
  const skew = K.skew ?? 0;
  const { R, t } = extrinsics;
  const C = cameraCenter;

  const projectFn = (u: number, v: number): [number, number] => {
    if (!Number.isFinite(u + v)) return [NaN, NaN];
    const yd = (v - K.cy) / K.fy;
    const xd = (u - K.cx - skew * yd) / K.fx;
    const [xn, yn] = undistortNormalized(xd, yd, distortion);
    if (!Number.isFinite(xn + yn)) return [NaN, NaN];

    // Ray direction in camera frame is [xn, yn, 1]; rotate to world frame via R^T.
    const rayWorld = mat3TransposeMulVec(R, [xn, yn, 1]);
    // Must point downward toward Z = 0 road plane (reject horizon and sky rays).
    if (!Number.isFinite(rayWorld[2]) || rayWorld[2] >= -1e-5) {
      return [NaN, NaN];
    }
    const lambda = -C[2] / rayWorld[2];
    if (!Number.isFinite(lambda) || lambda <= 0) return [NaN, NaN];

    const X = C[0] + lambda * rayWorld[0];
    const Y = C[1] + lambda * rayWorld[1];
    return Number.isFinite(X + Y) ? [X, Y] : [NaN, NaN];
  };

  const backProjectFn = (X: number, Y: number): [number, number] => {
    if (!Number.isFinite(X + Y)) return [NaN, NaN];
    const pCam = mat3MulVec(R, [X, Y, 0]);
    const xc = pCam[0] + t[0];
    const yc = pCam[1] + t[1];
    const zc = pCam[2] + t[2];
    if (!Number.isFinite(zc) || zc <= 1e-5) return [NaN, NaN];
    const [xd, yd] = distortNormalized(xc / zc, yc / zc, distortion);
    const u = K.fx * xd + skew * yd + K.cx;
    const v = K.fy * yd + K.cy;
    return Number.isFinite(u + v) ? [u, v] : [NaN, NaN];
  };

  // Verify at least the lower-center of the image intersects the road plane at plausible scale.
  const probeU = K.cx;
  const probeV = Math.min(K.height - 2, Math.max(K.cy, K.height * 0.75));
  const scale = estimateScaleAtPixel(projectFn, probeU, probeV);
  if (
    !scale ||
    scale.metersPerPixelMean < 1e-4 ||
    scale.metersPerPixelMean > 50 ||
    scale.anisotropyRatio > 100
  ) {
    return {
      mode: "known_camera",
      provenance: "known_camera_ray_plane",
      unit: "px",
      metricEnabled: false,
      disabledMetricOutputs: [...DISABLED_METRIC_OUTPUTS],
      projector: null,
      diagnostics: null,
      rejectionReasons: [scale ? "implausible_scale" : "horizon_crossing"],
      warnings: [],
      assumptions,
    };
  }

  // Evaluate optional independent surveyed check points.
  const checkPoints = input.checkPoints ?? [];
  const checkResidualsPx: number[] = [];
  const checkResidualsM: number[] = [];
  for (const cp of checkPoints) {
    if (cp.length !== 4 || !cp.every(Number.isFinite)) continue;
    const [u, v, X, Y] = cp;
    const [pX, pY] = projectFn(u, v);
    const [pU, pV] = backProjectFn(X, Y);
    checkResidualsM.push(Math.hypot(pX - X, pY - Y));
    checkResidualsPx.push(Math.hypot(pU - u, pV - v));
  }
  const hasIndependentCheck = checkResidualsM.length > 0 &&
    checkResidualsM.every(Number.isFinite) &&
    checkResidualsPx.every(Number.isFinite);

  const warnings: CalibrationWarning[] = [];
  if (!hasIndependentCheck) {
    warnings.push({
      code: "no_independent_check",
      message:
        "Known-camera pose has no independent surveyed check points to verify mounting accuracy.",
    });
  }

  const diagnostics: CalibrationDiagnostics = {
    mode: "known_camera",
    provenance: "known_camera_ray_plane",
    unit: "m",
    metricEnabled: true,
    rmsePx: 0,
    residualsPx: [],
    rmseM: 0,
    residualsM: [],
    allRmsePx: 0,
    allRmseM: 0,
    condition: 1,
    inlierMask: [],
    inlierCount: 0,
    outlierCount: 0,
    hasIndependentCheck,
    checkCount: checkResidualsM.length,
    checkResidualsPx,
    checkResidualsM,
    checkRmsePx: hasIndependentCheck ? rms(checkResidualsPx) : null,
    checkRmseM: hasIndependentCheck ? rms(checkResidualsM) : null,
    looRmsePx: null,
    looRmseM: null,
    coverage: null,
    scale,
    warnings,
    assumptions,
  };

  const projector: CalibrationProjector = Object.assign(projectFn, {
    backProject: backProjectFn,
    isExtrapolated: (u: number, v: number) =>
      u < 0 || u > K.width || v < 0 || v > K.height,
    extrapolationDistancePx: (u: number, v: number) => {
      const dx = Math.max(0, -u, u - K.width);
      const dy = Math.max(0, -v, v - K.height);
      return Math.hypot(dx, dy);
    },
    assessExtrapolation: (pts: readonly Point2D[]) => {
      let extrapolatedCount = 0;
      let maxDistancePx = 0;
      for (const [u, v] of pts) {
        const d = projector.extrapolationDistancePx(u, v);
        if (d > 0) {
          extrapolatedCount++;
          if (d > maxDistancePx) maxDistancePx = d;
        }
      }
      return {
        queryCount: pts.length,
        extrapolatedCount,
        maxDistancePx,
        hasExtrapolation: extrapolatedCount > 0,
      };
    },
    diagnostics,
  });

  return {
    mode: "known_camera",
    provenance: "known_camera_ray_plane",
    unit: "m",
    metricEnabled: true,
    disabledMetricOutputs: [],
    projector,
    diagnostics,
    rejectionReasons: [],
    warnings,
    assumptions,
  };
}
