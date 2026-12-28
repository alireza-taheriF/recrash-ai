import { computeCameraBaselineM } from "./calibration";
import type {
  CalibratedPinholeCamera,
  PositionUncertaintyM,
  RejectionReason,
  Vec2,
  Vec3,
} from "./types";

export interface TriangulationConfig {
  readonly minBaselineM?: number;
  readonly minRayAngleDeg?: number;
  readonly maxRaySkewM?: number;
  readonly maxReprojectionPx?: number;
  readonly assumedPixelSigmaPx?: number;
}

export interface TriangulationOutcome {
  readonly accepted: boolean;
  readonly positionM: Vec3 | null;
  readonly skewDistanceM: number | null;
  readonly rayAngleDeg: number | null;
  readonly baselineM: number | null;
  readonly reprojectionErrorPx: {
    readonly camA: number | null;
    readonly camB: number | null;
  };
  readonly uncertaintyM: PositionUncertaintyM | null;
  readonly rejectionReasons: readonly RejectionReason[];
}

interface RawRaySolve {
  readonly positionM: Vec3;
  readonly skewDistanceM: number;
  readonly rayAngleDeg: number;
  readonly depthA: number;
  readonly depthB: number;
}

function solveSkewRays(
  camA: CalibratedPinholeCamera,
  uvA: Vec2,
  camB: CalibratedPinholeCamera,
  uvB: Vec2,
): RawRaySolve | null {
  const rayA = camA.pixelToWorldRay(uvA[0], uvA[1]);
  const rayB = camB.pixelToWorldRay(uvB[0], uvB[1]);
  if (!rayA || !rayB) return null;

  const oA = rayA.originM;
  const dA = rayA.direction;
  const oB = rayB.originM;
  const dB = rayB.direction;

  const w0x = oA[0] - oB[0];
  const w0y = oA[1] - oB[1];
  const w0z = oA[2] - oB[2];

  const b = dA[0] * dB[0] + dA[1] * dB[1] + dA[2] * dB[2];
  const clampedDot = Math.min(1, Math.max(-1, Math.abs(b)));
  const rayAngleDeg = (Math.acos(clampedDot) * 180) / Math.PI;

  const denom = 1 - b * b;
  if (!Number.isFinite(denom) || denom < 1e-10) {
    return null;
  }

  const d = dA[0] * w0x + dA[1] * w0y + dA[2] * w0z;
  const e = dB[0] * w0x + dB[1] * w0y + dB[2] * w0z;
  const s = (b * e - d) / denom;
  const t = (e - b * d) / denom;

  const pAx = oA[0] + s * dA[0];
  const pAy = oA[1] + s * dA[1];
  const pAz = oA[2] + s * dA[2];

  const pBx = oB[0] + t * dB[0];
  const pBy = oB[1] + t * dB[1];
  const pBz = oB[2] + t * dB[2];

  const positionM: Vec3 = [
    0.5 * (pAx + pBx),
    0.5 * (pAy + pBy),
    0.5 * (pAz + pBz),
  ];
  const skewDistanceM = Math.hypot(pAx - pBx, pAy - pBy, pAz - pBz);

  if (!positionM.every(Number.isFinite) || !Number.isFinite(skewDistanceM)) {
    return null;
  }
  return {
    positionM,
    skewDistanceM,
    rayAngleDeg,
    depthA: s,
    depthB: t,
  };
}

function propagateTriangulationUncertainty(
  camA: CalibratedPinholeCamera,
  uvA: Vec2,
  camB: CalibratedPinholeCamera,
  uvB: Vec2,
  pixelSigmaPx: number,
): PositionUncertaintyM | null {
  if (!Number.isFinite(pixelSigmaPx) || pixelSigmaPx <= 0) return null;
  const h = 0.5;
  const perturbations: Array<[Vec2, Vec2, Vec2, Vec2]> = [
    [[uvA[0] + h, uvA[1]], uvB, [uvA[0] - h, uvA[1]], uvB],
    [[uvA[0], uvA[1] + h], uvB, [uvA[0], uvA[1] - h], uvB],
    [uvA, [uvB[0] + h, uvB[1]], uvA, [uvB[0] - h, uvB[1]]],
    [uvA, [uvB[0], uvB[1] + h], uvA, [uvB[0], uvB[1] - h]],
  ];

  let varX = 0;
  let varY = 0;
  let varZ = 0;
  const sigma2 = pixelSigmaPx * pixelSigmaPx;

  for (const [aPlus, bPlus, aMinus, bMinus] of perturbations) {
    const plus = solveSkewRays(camA, aPlus, camB, bPlus);
    const minus = solveSkewRays(camA, aMinus, camB, bMinus);
    if (!plus || !minus) return null;
    const dx = (plus.positionM[0] - minus.positionM[0]) / (2 * h);
    const dy = (plus.positionM[1] - minus.positionM[1]) / (2 * h);
    const dz = (plus.positionM[2] - minus.positionM[2]) / (2 * h);
    varX += sigma2 * dx * dx;
    varY += sigma2 * dy * dy;
    varZ += sigma2 * dz * dz;
  }

  const sigmaX = Math.sqrt(varX);
  const sigmaY = Math.sqrt(varY);
  const sigmaZ = Math.sqrt(varZ);
  if (!Number.isFinite(sigmaX + sigmaY + sigmaZ)) return null;
  // Chi-squared 3-DOF 95% quantile = 7.8147; radius95 = sqrt(7.8147 / 3) * sqrt(varX + varY + varZ).
  const radius95M = Math.sqrt(7.8147 / 3) * Math.hypot(sigmaX, sigmaY, sigmaZ);
  return {
    sigmaX,
    sigmaY,
    sigmaZ,
    radius95M,
    assumedPixelSigmaPx: pixelSigmaPx,
  };
}

/**
 * Triangulates a 3D point in shared_world_m from two calibrated pinhole cameras
 * only when baseline, ray parallax angle, cheirality (positive depth), skew compatibility,
 * and per-camera reprojection gates are all satisfied.
 */
export function triangulateRays(
  camA: CalibratedPinholeCamera,
  uvA: Vec2,
  camB: CalibratedPinholeCamera,
  uvB: Vec2,
  config: TriangulationConfig = {},
): TriangulationOutcome {
  const minBaselineM = config.minBaselineM ?? 1.5;
  const minRayAngleDeg = config.minRayAngleDeg ?? 5.0;
  const maxRaySkewM = config.maxRaySkewM ?? 0.75;
  const maxReprojectionPx = config.maxReprojectionPx ?? 6.0;
  const assumedPixelSigmaPx = config.assumedPixelSigmaPx ?? 1.0;

  const baselineM = computeCameraBaselineM(camA, camB);
  const reasons: RejectionReason[] = [];

  if (baselineM === null || baselineM < minBaselineM) {
    reasons.push("low_baseline");
  }

  const solved = solveSkewRays(camA, uvA, camB, uvB);
  if (!solved) {
    if (!reasons.includes("low_parallax_angle")) {
      reasons.push("low_parallax_angle");
    }
    return {
      accepted: false,
      positionM: null,
      skewDistanceM: null,
      rayAngleDeg: null,
      baselineM,
      reprojectionErrorPx: { camA: null, camB: null },
      uncertaintyM: null,
      rejectionReasons: reasons,
    };
  }

  if (solved.rayAngleDeg < minRayAngleDeg) {
    reasons.push("low_parallax_angle");
  }
  if (solved.depthA <= 0 || solved.depthB <= 0) {
    reasons.push("behind_camera");
  }
  if (solved.skewDistanceM > maxRaySkewM) {
    reasons.push("incompatible_rays");
  }

  const [pAu, pAv] = camA.project3D(...solved.positionM);
  const [pBu, pBv] = camB.project3D(...solved.positionM);
  const reprojA = Number.isFinite(pAu + pAv)
    ? Math.hypot(pAu - uvA[0], pAv - uvA[1])
    : null;
  const reprojB = Number.isFinite(pBu + pBv)
    ? Math.hypot(pBu - uvB[0], pBv - uvB[1])
    : null;

  if (
    reprojA === null ||
    reprojB === null ||
    reprojA > maxReprojectionPx ||
    reprojB > maxReprojectionPx
  ) {
    reasons.push("high_reprojection_error");
  }

  if (reasons.length > 0) {
    return {
      accepted: false,
      positionM: null,
      skewDistanceM: solved.skewDistanceM,
      rayAngleDeg: solved.rayAngleDeg,
      baselineM,
      reprojectionErrorPx: { camA: reprojA, camB: reprojB },
      uncertaintyM: null,
      rejectionReasons: reasons,
    };
  }

  const uncertaintyM = propagateTriangulationUncertainty(
    camA,
    uvA,
    camB,
    uvB,
    assumedPixelSigmaPx,
  );

  return {
    accepted: true,
    positionM: solved.positionM,
    skewDistanceM: solved.skewDistanceM,
    rayAngleDeg: solved.rayAngleDeg,
    baselineM,
    reprojectionErrorPx: { camA: reprojA, camB: reprojB },
    uncertaintyM,
    rejectionReasons: [],
  };
}
