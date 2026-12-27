import { Matrix, SVD, inverse } from "ml-matrix";
import type { Ref } from "./math";
import {
  arePointsCollinear,
  computeCoverage,
  createSeededRng,
  distanceToConvexPolygon,
  pointInConvexPolygon,
} from "./camera/geometry";
import {
  distortPixel,
  undistortPixel,
  validateDistortion,
  validateIntrinsics,
} from "./camera/distortion";
import type {
  CalibrateOptions,
  CalibrationDiagnostics,
  CalibrationProjector,
  CalibrationRejectionReason,
  CalibrationWarning,
  Point2D,
  ScaleDiagnostics,
} from "./camera/types";

type Frame = {
  x: number;
  y: number;
  scale: number;
  coords: number[][];
};

type DltCoreResult = {
  H: Matrix;
  image: Frame;
  ground: Frame;
  condition: number;
  project: (u: number, v: number) => [number, number];
  back: (X: number, Y: number) => [number, number];
  scale: ScaleDiagnostics;
};

const DEFAULT_INLIER_THRESHOLD_PX = 3.5;
const DEFAULT_MIN_METERS_PER_PIXEL = 1e-4;
const DEFAULT_MAX_METERS_PER_PIXEL = 50;
const DEFAULT_MAX_ANISOTROPY = 50;

function normalize(points: Ref, offset: number): { frame: Frame | null; reason?: CalibrationRejectionReason } {
  const x = points.reduce((sum, p) => sum + p[offset], 0) / points.length;
  const y = points.reduce((sum, p) => sum + p[offset + 1], 0) / points.length;
  const centered = points.map((p) => [p[offset] - x, p[offset + 1] - y]);
  const meanDist =
    centered.reduce((sum, [u, v]) => sum + Math.hypot(u, v), 0) / points.length;
  const scale = Math.SQRT2 / meanDist;
  const coords = centered.map(([u, v]) => [u * scale, v * scale]);
  if (
    !Number.isFinite(scale) ||
    scale <= 0 ||
    coords.some(([u, v]) => !Number.isFinite(u + v))
  ) {
    return { frame: null, reason: "duplicate_points" };
  }

  // Reject duplicate sites. With four sites, any near-collinear triple is unsafe.
  // For N > 4, reject globally collinear configurations.
  for (let i = 0; i < coords.length; i++) {
    const [u, v] = coords[i];
    for (let j = i + 1; j < coords.length; j++) {
      const dx = coords[j][0] - u;
      const dy = coords[j][1] - v;
      if (Math.hypot(dx, dy) < 1e-6) {
        return { frame: null, reason: "duplicate_points" };
      }
      if (points.length === 4) {
        for (let k = j + 1; k < coords.length; k++) {
          const a = coords[k][0] - u;
          const b = coords[k][1] - v;
          if (Math.abs(dx * b - dy * a) < 1e-3) {
            return { frame: null, reason: "collinear_points" };
          }
        }
      }
    }
  }

  if (
    points.length > 4 &&
    arePointsCollinear(coords.map(([u, v]) => [u, v] as Point2D), 1e-3)
  ) {
    return { frame: null, reason: "collinear_points" };
  }

  return { frame: { x, y, scale, coords } };
}

// Keep both normalizations explicit when projecting. Expanding everything
// into a single matrix can lose precision for large map coordinate offsets.
function mapping(matrix: Matrix, from: Frame, to: Frame) {
  const [a, b, c, d, e, f, g, h, i] = matrix.to1DArray();
  const den = (x: number, y: number) => g * x + h * y + i;
  const sign = Math.sign(i);
  if (
    !sign ||
    from.coords.some(([x, y]) => sign * den(x, y) < 1e-5 * Math.abs(i))
  ) {
    return null;
  }
  return (u: number, v: number): [number, number] => {
    const x = (u - from.x) * from.scale;
    const y = (v - from.y) * from.scale;
    const w = den(x, y);
    if (sign * w < 1e-5 * Math.abs(i)) return [NaN, NaN];
    const X = (a * x + b * y + c) / w / to.scale + to.x;
    const Y = (d * x + e * y + f) / w / to.scale + to.y;
    return Number.isFinite(X) && Number.isFinite(Y) ? [X, Y] : [NaN, NaN];
  };
}

/**
 * Closed-form Jacobian singular values of the normalized homography at the
 * reference centroid (x = 0, y = 0 in normalized image coordinates).
 * Immune to large coordinate offsets (e.g. UTM billion-unit shifts).
 */
function analyticalCentroidScale(
  H: Matrix,
  image: Frame,
  ground: Frame,
): ScaleDiagnostics | null {
  const [a, b, c, d, e, f, g, h, i] = H.to1DArray();
  if (!Number.isFinite(i) || Math.abs(i) < 1e-12) return null;
  const ratio = image.scale / ground.scale;
  const invW2 = 1 / (i * i);
  const j11 = ratio * (a * i - g * c) * invW2;
  const j12 = ratio * (b * i - h * c) * invW2;
  const j21 = ratio * (d * i - g * f) * invW2;
  const j22 = ratio * (e * i - h * f) * invW2;

  const p = j11 * j11 + j21 * j21;
  const q = j11 * j12 + j21 * j22;
  const r = j12 * j12 + j22 * j22;
  const trace = p + r;
  const diff = Math.hypot(p - r, 2 * q);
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

const rms = (values: number[]) =>
  values.length === 0
    ? 0
    : Math.sqrt(values.reduce((sum, r) => sum + r * r, 0) / values.length);

function fitDltCore(
  points: Ref,
  scaleBounds: { min: number; max: number; maxAnisotropy: number },
): { core: DltCoreResult | null; reason?: CalibrationRejectionReason } {
  const imgNorm = normalize(points, 0);
  if (!imgNorm.frame) return { core: null, reason: imgNorm.reason };
  const gndNorm = normalize(points, 2);
  if (!gndNorm.frame) return { core: null, reason: gndNorm.reason };

  const image = imgNorm.frame;
  const ground = gndNorm.frame;
  const rows = image.coords.flatMap(([x, y], j) => {
    const [u, v] = ground.coords[j];
    return [
      [x, y, 1, 0, 0, 0, -u * x, -u * y, -u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, -v],
    ];
  });
  // A zero row retains the ninth right singular vector for an 8 by 9 system.
  if (rows.length === 8) rows.push(Array(9).fill(0));
  const svd = new SVD(new Matrix(rows), { computeLeftSingularVectors: false });
  // Exclude the intended null direction from the conditioning test.
  const s = svd.diagonal;
  const condition = s[0] / s[7];
  if (!Number.isFinite(condition) || condition > 1e6 || s[8] >= 0.999 * s[7]) {
    return { core: null, reason: "ill_conditioned" };
  }
  const H = Matrix.from1DArray(3, 3, svd.rightSingularVectors.getColumn(8));
  if (!(new SVD(H).condition < 1e6)) {
    return { core: null, reason: "ill_conditioned" };
  }
  const project = mapping(H, image, ground);
  const back = mapping(inverse(H), ground, image);
  if (!project || !back) {
    return { core: null, reason: "horizon_crossing" };
  }

  const scale = analyticalCentroidScale(H, image, ground);
  if (
    !scale ||
    scale.metersPerPixelMean < scaleBounds.min ||
    scale.metersPerPixelMean > scaleBounds.max ||
    scale.anisotropyRatio > scaleBounds.maxAnisotropy
  ) {
    return { core: null, reason: "implausible_scale" };
  }

  return { core: { H, image, ground, condition, project, back, scale } };
}

function generateFourPointSamples(
  n: number,
  seed: number,
  maxIterations: number,
): number[][] {
  const subsets: number[][] = [];
  if (n <= 10) {
    // Exhaustive deterministic enumeration: C(10, 4) = 210
    for (let a = 0; a < n - 3; a++) {
      for (let b = a + 1; b < n - 2; b++) {
        for (let c = b + 1; c < n - 1; c++) {
          for (let d = c + 1; d < n; d++) {
            subsets.push([a, b, c, d]);
          }
        }
      }
    }
    return subsets;
  }

  const rng = createSeededRng(seed);
  const seen = new Set<string>();
  const target = Math.max(1, maxIterations);
  let attempts = 0;
  while (subsets.length < target && attempts < target * 6) {
    attempts++;
    const picked: number[] = [];
    while (picked.length < 4) {
      const idx = Math.floor(rng() * n);
      if (!picked.includes(idx)) picked.push(idx);
    }
    picked.sort((x, y) => x - y);
    const key = picked.join(",");
    if (!seen.has(key)) {
      seen.add(key);
      subsets.push(picked);
    }
  }
  return subsets;
}

export interface DetailedCalibrationOutput {
  projector: CalibrationProjector | null;
  rejectionReasons: CalibrationRejectionReason[];
}

/**
 * Detailed Hartley-normalized DLT calibration with optional robust multi-reference fitting,
 * lens undistortion, independent check-point evaluation, coverage metrics, and extrapolation guards.
 */
export function calibrateDetailed(
  points: Ref,
  options: CalibrateOptions = {},
): DetailedCalibrationOutput {
  if (points.length < 4) {
    return { projector: null, rejectionReasons: ["insufficient_points"] };
  }
  if (points.some((p) => p.length !== 4 || !p.every(Number.isFinite))) {
    return { projector: null, rejectionReasons: ["malformed_input"] };
  }

  // Optional pinhole + Brown-Conrady distortion pre-undistortion
  const useDistortion = Boolean(options.distortion);
  if (useDistortion) {
    if (!options.intrinsics) {
      return { projector: null, rejectionReasons: ["invalid_intrinsics"] };
    }
    const intrCheck = validateIntrinsics(options.intrinsics);
    if (!intrCheck.valid) {
      return { projector: null, rejectionReasons: ["invalid_intrinsics"] };
    }
    const distCheck = validateDistortion(options.distortion!, options.intrinsics);
    if (!distCheck.valid) {
      return { projector: null, rejectionReasons: ["invalid_distortion"] };
    }
  }

  const toUndistorted = (u: number, v: number): [number, number] =>
    useDistortion
      ? [...undistortPixel(u, v, options.intrinsics!, options.distortion!)]
      : [u, v];
  const toDistorted = (u: number, v: number): [number, number] =>
    useDistortion
      ? [...distortPixel(u, v, options.intrinsics!, options.distortion!)]
      : [u, v];

  const workingPoints: Ref = points.map(([u, v, X, Y]) => {
    const [uu, vv] = toUndistorted(u, v);
    return [uu, vv, X, Y];
  });
  if (workingPoints.some((p) => !p.every(Number.isFinite))) {
    return { projector: null, rejectionReasons: ["invalid_distortion"] };
  }

  const scaleBounds = {
    min: options.minMetersPerPixel ?? DEFAULT_MIN_METERS_PER_PIXEL,
    max: options.maxMetersPerPixel ?? DEFAULT_MAX_METERS_PER_PIXEL,
    maxAnisotropy: options.maxLocalAnisotropy ?? DEFAULT_MAX_ANISOTROPY,
  };
  const robust = options.robust ?? true;
  const thresholdPx = options.inlierThresholdPx ?? DEFAULT_INLIER_THRESHOLD_PX;
  const seed = options.seed ?? 42;
  const maxIterations = options.maxIterations ?? 500;

  let core: DltCoreResult | null = null;
  let inlierMask: boolean[] = Array(workingPoints.length).fill(true);

  if (workingPoints.length === 4 || !robust) {
    const fit = fitDltCore(workingPoints, scaleBounds);
    if (!fit.core) {
      return {
        projector: null,
        rejectionReasons: [fit.reason ?? "ill_conditioned"],
      };
    }
    core = fit.core;
  } else {
    // Reject globally degenerate inputs before RANSAC search
    const imgCheck = normalize(workingPoints, 0);
    if (!imgCheck.frame) {
      return {
        projector: null,
        rejectionReasons: [imgCheck.reason ?? "collinear_points"],
      };
    }
    const gndCheck = normalize(workingPoints, 2);
    if (!gndCheck.frame) {
      return {
        projector: null,
        rejectionReasons: [gndCheck.reason ?? "collinear_points"],
      };
    }

    const subsets = generateFourPointSamples(
      workingPoints.length,
      seed,
      maxIterations,
    );
    let bestInliers: number[] = [];
    let bestMsac = Infinity;
    let lastReason: CalibrationRejectionReason = "insufficient_inliers";
    const threshSq = thresholdPx * thresholdPx;

    for (const subset of subsets) {
      const samplePts = subset.map((idx) => workingPoints[idx]);
      const candidate = fitDltCore(samplePts, scaleBounds);
      if (!candidate.core) {
        if (candidate.reason) lastReason = candidate.reason;
        continue;
      }

      const inliers: number[] = [];
      let msac = 0;
      for (let idx = 0; idx < workingPoints.length; idx++) {
        const [ux, vy, X, Y] = workingPoints[idx];
        const [pX, pY] = candidate.core.project(ux, vy);
        const [bU, bV] = candidate.core.back(X, Y);
        const errPx = Math.hypot(bU - ux, bV - vy);
        if (Number.isFinite(pX + pY) && Number.isFinite(errPx) && errPx <= thresholdPx) {
          inliers.push(idx);
          msac += errPx * errPx;
        } else {
          msac += threshSq;
        }
      }

      if (
        inliers.length > bestInliers.length ||
        (inliers.length === bestInliers.length && msac < bestMsac)
      ) {
        bestInliers = inliers;
        bestMsac = msac;
      }
    }

    if (bestInliers.length < 4) {
      // Fallback: check if non-robust DLT fails with a specific geometric reason
      const direct = fitDltCore(workingPoints, scaleBounds);
      return {
        projector: null,
        rejectionReasons: [direct.reason ?? lastReason],
      };
    }

    // Refit normalized DLT on consensus inliers
    let refit = fitDltCore(
      bestInliers.map((idx) => workingPoints[idx]),
      scaleBounds,
    );
    if (!refit.core) {
      return {
        projector: null,
        rejectionReasons: [refit.reason ?? "ill_conditioned"],
      };
    }

    // Recompute inlier mask against the refitted model and perform one final refit if expanded
    const refinedInliers: number[] = [];
    for (let idx = 0; idx < workingPoints.length; idx++) {
      const [ux, vy, X, Y] = workingPoints[idx];
      const [pX, pY] = refit.core.project(ux, vy);
      const [bU, bV] = refit.core.back(X, Y);
      const errPx = Math.hypot(bU - ux, bV - vy);
      if (Number.isFinite(pX + pY) && Number.isFinite(errPx) && errPx <= thresholdPx) {
        refinedInliers.push(idx);
      }
    }
    if (
      refinedInliers.length >= 4 &&
      refinedInliers.length !== bestInliers.length
    ) {
      const secondRefit = fitDltCore(
        refinedInliers.map((idx) => workingPoints[idx]),
        scaleBounds,
      );
      if (secondRefit.core) {
        refit = secondRefit;
        bestInliers = refinedInliers;
      }
    }

    core = refit.core;
    inlierMask = workingPoints.map((_, idx) => bestInliers.includes(idx));
  }

  const projectWrapped = (u: number, v: number): [number, number] => {
    if (!Number.isFinite(u + v)) return [NaN, NaN];
    const [uu, vv] = toUndistorted(u, v);
    if (!Number.isFinite(uu + vv)) return [NaN, NaN];
    return core!.project(uu, vv);
  };

  const backWrapped = (X: number, Y: number): [number, number] => {
    if (!Number.isFinite(X + Y)) return [NaN, NaN];
    const [uu, vv] = core!.back(X, Y);
    if (!Number.isFinite(uu + vv)) return [NaN, NaN];
    return toDistorted(uu, vv);
  };

  const residualsPx: number[] = [];
  const residualsM: number[] = [];
  const inlierResidualsPx: number[] = [];
  const inlierResidualsM: number[] = [];
  const finiteResidualsPx: number[] = [];
  const finiteResidualsM: number[] = [];

  for (let idx = 0; idx < points.length; idx++) {
    const [u, v, X, Y] = points[idx];
    const [pX, pY] = projectWrapped(u, v);
    const [bU, bV] = backWrapped(X, Y);
    const rM = Math.hypot(pX - X, pY - Y);
    const rPx = Math.hypot(bU - u, bV - v);
    residualsM.push(rM);
    residualsPx.push(rPx);
    if (Number.isFinite(rM)) finiteResidualsM.push(rM);
    if (Number.isFinite(rPx)) finiteResidualsPx.push(rPx);
    if (inlierMask[idx]) {
      inlierResidualsM.push(rM);
      inlierResidualsPx.push(rPx);
    }
  }

  const rmseM = rms(inlierResidualsM);
  const rmsePx = rms(inlierResidualsPx);
  const allRmseM = rms(finiteResidualsM);
  const allRmsePx = rms(finiteResidualsPx);
  if (!Number.isFinite(rmseM + rmsePx)) {
    return { projector: null, rejectionReasons: ["horizon_crossing"] };
  }

  const inlierCount = inlierMask.filter(Boolean).length;
  const outlierCount = points.length - inlierCount;

  // Leave-one-out cross-validation on inliers when >= 5 inliers exist (internal diagnostic only)
  let looRmsePx: number | null = null;
  let looRmseM: number | null = null;
  const inlierIndices = inlierMask
    .map((ok, idx) => (ok ? idx : -1))
    .filter((idx) => idx >= 0);
  if (inlierIndices.length >= 5 && inlierIndices.length <= 25) {
    const looPx: number[] = [];
    const looM: number[] = [];
    for (let k = 0; k < inlierIndices.length; k++) {
      const heldIdx = inlierIndices[k];
      const train = inlierIndices
        .filter((_, j) => j !== k)
        .map((idx) => workingPoints[idx]);
      const fold = fitDltCore(train, scaleBounds);
      if (!fold.core) continue;
      const [uu, vv, X, Y] = workingPoints[heldIdx];
      const [pX, pY] = fold.core.project(uu, vv);
      const [bU, bV] = fold.core.back(X, Y);
      const rM = Math.hypot(pX - X, pY - Y);
      const rPx = Math.hypot(bU - uu, bV - vv);
      if (Number.isFinite(rM) && Number.isFinite(rPx)) {
        looM.push(rM);
        looPx.push(rPx);
      }
    }
    if (looM.length === inlierIndices.length) {
      looRmsePx = rms(looPx);
      looRmseM = rms(looM);
    }
  }

  // Evaluate independent surveyed check points (never used in fit)
  const checkPoints = options.checkPoints ?? [];
  const checkResidualsPx: number[] = [];
  const checkResidualsM: number[] = [];
  for (const cp of checkPoints) {
    if (cp.length !== 4 || !cp.every(Number.isFinite)) continue;
    const [u, v, X, Y] = cp;
    const [pX, pY] = projectWrapped(u, v);
    const [bU, bV] = backWrapped(X, Y);
    checkResidualsM.push(Math.hypot(pX - X, pY - Y));
    checkResidualsPx.push(Math.hypot(bU - u, bV - v));
  }
  const hasIndependentCheck =
    checkResidualsM.length > 0 &&
    checkResidualsM.every(Number.isFinite) &&
    checkResidualsPx.every(Number.isFinite);

  // Compute spatial coverage over inliers
  const imageSize = options.imageSize ?? [480, 270];
  const inlierImagePts: Point2D[] = inlierIndices.map((idx) => [
    points[idx][0],
    points[idx][1],
  ]);
  const inlierGroundPts: Point2D[] = inlierIndices.map((idx) => [
    points[idx][2],
    points[idx][3],
  ]);
  const coverage = computeCoverage(inlierImagePts, inlierGroundPts, imageSize);

  const warnings: CalibrationWarning[] = [];
  if (!hasIndependentCheck) {
    warnings.push({
      code: "no_independent_check",
      message:
        inlierCount === 4
          ? "Four fitted references cannot independently verify metric accuracy."
          : "No held-out surveyed check points were provided to independently verify accuracy.",
    });
  }
  if (coverage.adequacy === "poor") {
    warnings.push({
      code: "low_coverage",
      message: `Reference points cover only ${(coverage.imageHullAreaRatio * 100).toFixed(1)}% of the frame; projections outside this polygon extrapolate.`,
    });
  }
  if (outlierCount > 0) {
    warnings.push({
      code: "outliers_rejected",
      message: `Robust fitting excluded ${outlierCount} outlier reference point(s) exceeding ${thresholdPx} px reprojection error.`,
    });
  }
  if (rmsePx > 2.5) {
    warnings.push({
      code: "high_residual",
      message: `Inlier reprojection RMSE (${rmsePx.toFixed(2)} px) indicates noticeable geometric or road-planarity error.`,
    });
  }

  const mode = options.mode ?? "surveyed_plane";
  const provenance = options.provenance ?? "surveyed_plane_homography";
  const assumptions = options.assumptions ?? [
    "Assumes a fixed camera and planar road surface (Z = 0 m).",
    useDistortion
      ? "Applies supplied Brown-Conrady lens undistortion prior to planar homography."
      : "Assumes negligible lens distortion across the calibrated road region.",
  ];

  const diagnostics: CalibrationDiagnostics = {
    mode,
    provenance,
    unit: "m",
    metricEnabled: true,
    rmsePx,
    residualsPx,
    rmseM,
    residualsM,
    allRmsePx,
    allRmseM,
    condition: core!.condition,
    inlierMask,
    inlierCount,
    outlierCount,
    hasIndependentCheck,
    checkCount: checkResidualsM.length,
    checkResidualsPx,
    checkResidualsM,
    checkRmsePx: hasIndependentCheck ? rms(checkResidualsPx) : null,
    checkRmseM: hasIndependentCheck ? rms(checkResidualsM) : null,
    looRmsePx,
    looRmseM,
    coverage,
    scale: core!.scale,
    warnings,
    assumptions,
  };

  const isExtrapolated = (u: number, v: number) =>
    !pointInConvexPolygon([u, v], coverage.imageHull);
  const extrapolationDistancePx = (u: number, v: number) =>
    distanceToConvexPolygon([u, v], coverage.imageHull);
  const assessExtrapolation = (pts: readonly Point2D[]) => {
    let extrapolatedCount = 0;
    let maxDistancePx = 0;
    for (const [u, v] of pts) {
      const d = extrapolationDistancePx(u, v);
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
  };

  const projector: CalibrationProjector = Object.assign(projectWrapped, {
    backProject: backWrapped,
    isExtrapolated,
    extrapolationDistancePx,
    assessExtrapolation,
    diagnostics,
  });

  return { projector, rejectionReasons: [] };
}

/**
 * Hartley-normalized DLT with robust multi-reference fitting, bidirectional residuals,
 * coverage/extrapolation checks, and optional independent check-point validation.
 * Returns null if calibration is geometrically invalid (callers must stay in pixel space).
 */
export function calibrate(
  points: Ref,
  options?: CalibrateOptions,
): CalibrationProjector | null {
  return calibrateDetailed(points, options).projector;
}
