import { Matrix, SVD } from "ml-matrix";
import type { Box } from "../math";
import {
  convexHull2D,
  createSeededRng,
  polygonArea,
} from "./geometry";
import type {
  CameraMotionClass,
  FeatureMatch,
  ForegroundMask,
  FrameStabilizer,
  MotionClassificationOptions,
  MotionClassificationResult,
  MotionFrameInput,
  Point2D,
  SequenceMotionSummary,
  StabilizedBox,
} from "./types";

function pointInMask(
  u: number,
  v: number,
  mask: ForegroundMask,
  margin: number,
): boolean {
  return (
    u >= mask.x - margin &&
    u <= mask.x + mask.w + margin &&
    v >= mask.y - margin &&
    v <= mask.y + mask.h + margin
  );
}

/**
 * Filters out feature matches whose source or target point falls inside any foreground
 * vehicle/object mask (expanded by `marginPx`), leaving background-only matches.
 */
export function maskForegroundMatches(
  matches: readonly FeatureMatch[],
  masks0: readonly ForegroundMask[] = [],
  masks1: readonly ForegroundMask[] = [],
  marginPx = 6,
): {
  background: FeatureMatch[];
  maskedCount: number;
} {
  const background: FeatureMatch[] = [];
  let maskedCount = 0;

  for (const m of matches) {
    if (![m.u0, m.v0, m.u1, m.v1].every(Number.isFinite)) {
      maskedCount++;
      continue;
    }
    const in0 = masks0.some((box) => pointInMask(m.u0, m.v0, box, marginPx));
    const in1 = masks1.some((box) => pointInMask(m.u1, m.v1, box, marginPx));
    if (in0 || in1) {
      maskedCount++;
    } else {
      background.push(m);
    }
  }
  return { background, maskedCount };
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor((sorted.length - 1) * q)),
  );
  return sorted[idx];
}

function fitSimilarityFromTwo(
  a: FeatureMatch,
  b: FeatureMatch,
): { scale: number; cos: number; sin: number; tx: number; ty: number } | null {
  // Map current (u1, v1) -> reference (u0, v0)
  const dx1 = b.u1 - a.u1;
  const dy1 = b.v1 - a.v1;
  const len1Sq = dx1 * dx1 + dy1 * dy1;
  if (len1Sq < 1e-4) return null;

  const dx0 = b.u0 - a.u0;
  const dy0 = b.v0 - a.v0;
  if (dx0 * dx0 + dy0 * dy0 < 1e-4) return null;

  const sc = (dx1 * dx0 + dy1 * dy0) / len1Sq;
  const ss = (dx1 * dy0 - dy1 * dx0) / len1Sq;
  const scale = Math.hypot(sc, ss);
  if (!Number.isFinite(scale) || scale <= 1e-3 || scale > 100) return null;
  const tx = a.u0 - (sc * a.u1 - ss * a.v1);
  const ty = a.v0 - (ss * a.u1 + sc * a.v1);
  return { scale, cos: sc / scale, sin: ss / scale, tx, ty };
}

function fitSimilarityRobust(
  matches: readonly FeatureMatch[],
  thresholdPx: number,
  seed: number,
): {
  scale: number;
  rotationDeg: number;
  inliers: number[];
  rmsePx: number;
} | null {
  if (matches.length < 4) return null;
  const rng = createSeededRng(seed);
  const n = matches.length;
  const trials = Math.min(250, (n * (n - 1)) / 2);

  let bestModel: ReturnType<typeof fitSimilarityFromTwo> = null;
  let bestInliers: number[] = [];
  let bestScore = Infinity;
  const threshSq = thresholdPx * thresholdPx;

  for (let t = 0; t < trials; t++) {
    const i = Math.floor(rng() * n);
    let j = Math.floor(rng() * (n - 1));
    if (j >= i) j++;
    const model = fitSimilarityFromTwo(matches[i], matches[j]);
    if (!model) continue;

    const sc = model.scale * model.cos;
    const ss = model.scale * model.sin;
    const inliers: number[] = [];
    let score = 0;
    for (let k = 0; k < n; k++) {
      const m = matches[k];
      const pu = sc * m.u1 - ss * m.v1 + model.tx;
      const pv = ss * m.u1 + sc * m.v1 + model.ty;
      const err = Math.hypot(pu - m.u0, pv - m.v0);
      if (err <= thresholdPx) {
        inliers.push(k);
        score += err * err;
      } else {
        score += threshSq;
      }
    }
    if (
      inliers.length > bestInliers.length ||
      (inliers.length === bestInliers.length && score < bestScore)
    ) {
      bestModel = model;
      bestInliers = inliers;
      bestScore = score;
    }
  }

  if (!bestModel || bestInliers.length < 4) return null;

  // Least-squares similarity refit on inliers (Umeyama 2D)
  const kCount = bestInliers.length;
  let mx1 = 0,
    my1 = 0,
    mx0 = 0,
    my0 = 0;
  for (const idx of bestInliers) {
    mx1 += matches[idx].u1;
    my1 += matches[idx].v1;
    mx0 += matches[idx].u0;
    my0 += matches[idx].v0;
  }
  mx1 /= kCount;
  my1 /= kCount;
  mx0 /= kCount;
  my0 /= kCount;

  let var1 = 0,
    aSum = 0,
    bSum = 0;
  for (const idx of bestInliers) {
    const x1 = matches[idx].u1 - mx1;
    const y1 = matches[idx].v1 - my1;
    const x0 = matches[idx].u0 - mx0;
    const y0 = matches[idx].v0 - my0;
    var1 += x1 * x1 + y1 * y1;
    aSum += x1 * x0 + y1 * y0;
    bSum += x1 * y0 - y1 * x0;
  }
  if (var1 < 1e-6) return null;
  const sc = aSum / var1;
  const ss = bSum / var1;
  const scale = Math.hypot(sc, ss);
  const rotationDeg = (Math.atan2(ss, sc) * 180) / Math.PI;
  const tx = mx0 - (sc * mx1 - ss * my1);
  const ty = my0 - (ss * mx1 + sc * my1);

  let errSqSum = 0;
  for (const idx of bestInliers) {
    const m = matches[idx];
    const pu = sc * m.u1 - ss * m.v1 + tx;
    const pv = ss * m.u1 + sc * m.v1 + ty;
    const e = Math.hypot(pu - m.u0, pv - m.v0);
    errSqSum += e * e;
  }

  return {
    scale,
    rotationDeg,
    inliers: bestInliers,
    rmsePx: Math.sqrt(errSqSum / kCount),
  };
}

/** Fit normalized DLT homography mapping current (u1, v1) -> reference (u0, v0). */
function fitHomographyCurrentToRef(
  matches: readonly FeatureMatch[],
): number[] | null {
  if (matches.length < 4) return null;
  const n = matches.length;

  const normFrame = (pts: Point2D[]) => {
    const mx = pts.reduce((s, p) => s + p[0], 0) / n;
    const my = pts.reduce((s, p) => s + p[1], 0) / n;
    const centered = pts.map(([x, y]) => [x - mx, y - my]);
    const meanD =
      centered.reduce((s, [x, y]) => s + Math.hypot(x, y), 0) / n;
    if (!Number.isFinite(meanD) || meanD < 1e-6) return null;
    const s = Math.SQRT2 / meanD;
    return {
      mx,
      my,
      s,
      pts: centered.map(([x, y]) => [x * s, y * s] as Point2D),
    };
  };

  const src = normFrame(matches.map((m) => [m.u1, m.v1] as Point2D));
  const dst = normFrame(matches.map((m) => [m.u0, m.v0] as Point2D));
  if (!src || !dst) return null;

  const rows: number[][] = [];
  for (let i = 0; i < n; i++) {
    const [x, y] = src.pts[i];
    const [u, v] = dst.pts[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, -u]);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y, -v]);
  }
  if (rows.length === 8) rows.push(Array(9).fill(0));

  const svd = new SVD(new Matrix(rows), { computeLeftSingularVectors: false });
  const diag = svd.diagonal;
  const cond = diag[0] / diag[7];
  if (!Number.isFinite(cond) || cond > 1e6 || diag[8] >= 0.999 * diag[7]) {
    return null;
  }
  const Hn = Matrix.from1DArray(3, 3, svd.rightSingularVectors.getColumn(8));
  if (!(new SVD(Hn).condition < 1e6)) return null;

  // Denormalize: H = T_dst^-1 * Hn * T_src
  const Tsrc = new Matrix([
    [src.s, 0, -src.s * src.mx],
    [0, src.s, -src.s * src.my],
    [0, 0, 1],
  ]);
  const TdstInv = new Matrix([
    [1 / dst.s, 0, dst.mx],
    [0, 1 / dst.s, dst.my],
    [0, 0, 1],
  ]);
  const H = TdstInv.mmul(Hn).mmul(Tsrc);
  const arr = H.to1DArray();
  const scale = arr[8];
  if (!Number.isFinite(scale) || Math.abs(scale) < 1e-10) return null;
  const normalized = arr.map((v) => v / scale);

  // Check positive denominator for all fitted matches
  for (const m of matches) {
    const w = normalized[6] * m.u1 + normalized[7] * m.v1 + normalized[8];
    if (!Number.isFinite(w) || w <= 1e-4) return null;
  }
  return normalized;
}

export function applyHomography3x3(
  H: readonly number[],
  u: number,
  v: number,
): [number, number] {
  if (H.length !== 9 || !Number.isFinite(u + v)) return [NaN, NaN];
  const w = H[6] * u + H[7] * v + H[8];
  if (!Number.isFinite(w) || w <= 1e-5) return [NaN, NaN];
  const x = (H[0] * u + H[1] * v + H[2]) / w;
  const y = (H[3] * u + H[4] * v + H[5]) / w;
  return Number.isFinite(x + y) ? [x, y] : [NaN, NaN];
}

function fitHomographyRobust(
  matches: readonly FeatureMatch[],
  thresholdPx: number,
  seed: number,
): {
  H: number[];
  inliers: number[];
  rmsePx: number;
} | null {
  if (matches.length < 4) return null;
  const n = matches.length;
  const rng = createSeededRng(seed);
  const trials = Math.min(350, Math.max(40, n * 6));
  const threshSq = thresholdPx * thresholdPx;

  let bestInliers: number[] = [];
  let bestScore = Infinity;

  for (let t = 0; t < trials; t++) {
    const picked: number[] = [];
    while (picked.length < 4) {
      const idx = Math.floor(rng() * n);
      if (!picked.includes(idx)) picked.push(idx);
    }
    const H = fitHomographyCurrentToRef(picked.map((idx) => matches[idx]));
    if (!H) continue;

    const inliers: number[] = [];
    let score = 0;
    for (let i = 0; i < n; i++) {
      const m = matches[i];
      const [pu, pv] = applyHomography3x3(H, m.u1, m.v1);
      const err = Math.hypot(pu - m.u0, pv - m.v0);
      if (Number.isFinite(err) && err <= thresholdPx) {
        inliers.push(i);
        score += err * err;
      } else {
        score += threshSq;
      }
    }
    if (
      inliers.length > bestInliers.length ||
      (inliers.length === bestInliers.length && score < bestScore)
    ) {
      bestInliers = inliers;
      bestScore = score;
    }
  }

  if (bestInliers.length < 4) return null;
  const refitH = fitHomographyCurrentToRef(bestInliers.map((i) => matches[i]));
  if (!refitH) return null;

  const finalInliers: number[] = [];
  let errSqSum = 0;
  for (let i = 0; i < n; i++) {
    const m = matches[i];
    const [pu, pv] = applyHomography3x3(refitH, m.u1, m.v1);
    const err = Math.hypot(pu - m.u0, pv - m.v0);
    if (Number.isFinite(err) && err <= thresholdPx) {
      finalInliers.push(i);
      errSqSum += err * err;
    }
  }
  if (finalInliers.length < 4) return null;

  return {
    H: refitH,
    inliers: finalInliers,
    rmsePx: Math.sqrt(errSqSum / finalInliers.length),
  };
}

function countOccupiedQuadrants(
  points: readonly Point2D[],
  imageSize: readonly [number, number],
): number {
  const halfW = imageSize[0] / 2;
  const halfH = imageSize[1] / 2;
  const quadrants = new Set<number>();
  for (const [u, v] of points) {
    const q = (u >= halfW ? 1 : 0) + (v >= halfH ? 2 : 0);
    quadrants.add(q);
  }
  return quadrants.size;
}

/**
 * Classifies camera motion between two frames using foreground-masked background matches
 * and robust similarity + homography consensus estimates.
 * Permits stabilization ONLY when spatial support, inlier ratio, and planar consistency are sufficient.
 */
export function classifyCameraMotion(
  matches: readonly FeatureMatch[],
  options: MotionClassificationOptions = {},
): MotionClassificationResult {
  const imageSize = options.imageSize ?? [480, 270];
  const maskMarginPx = options.maskMarginPx ?? 6;
  const minBgMatches = options.minBackgroundMatches ?? 8;
  const minStabInliers = options.minStabilizationInliers ?? 12;
  const minStabRatio = options.minStabilizationInlierRatio ?? 0.65;
  const minStabCoverage = options.minStabilizationCoverage ?? 0.12;
  const stationaryMedianPx = options.stationaryMedianPx ?? 0.75;
  const stationaryP90Px = options.stationaryP90Px ?? 1.5;
  const inlierThresholdPx = options.inlierThresholdPx ?? 1.5;
  const seed = options.seed ?? 17;

  const { background, maskedCount } = maskForegroundMatches(
    matches,
    options.masks0,
    options.masks1,
    maskMarginPx,
  );

  const frameArea = Math.max(1, imageSize[0] * imageSize[1]);
  const emptyMask = Array(background.length).fill(false);

  if (background.length < minBgMatches) {
    return {
      classification: "insufficient_support",
      canStabilize: false,
      metricAllowed: false,
      totalMatches: matches.length,
      maskedForegroundMatches: maskedCount,
      backgroundMatches: background.length,
      inlierCount: 0,
      inlierRatio: 0,
      inlierMask: emptyMask,
      medianDisplacementPx: NaN,
      p90DisplacementPx: NaN,
      homographyRmsePx: null,
      similarityScale: null,
      rotationDeg: null,
      backgroundCoverageRatio: 0,
      occupiedQuadrants: 0,
      warpCurrentToRef: null,
      reasons: [
        `Only ${background.length} masked background matches available (minimum ${minBgMatches} required).`,
      ],
    };
  }

  const sim = fitSimilarityRobust(background, inlierThresholdPx, seed);
  const hom = fitHomographyRobust(background, inlierThresholdPx, seed + 101);

  const inlierIndices = hom?.inliers ?? sim?.inliers ?? [];
  const inlierSet = new Set(inlierIndices);
  const inlierMask = background.map((_, i) => inlierSet.has(i));
  const inlierCount = inlierIndices.length;
  const inlierRatio = inlierCount / background.length;

  const inlierPts: Point2D[] = inlierIndices.map((i) => [
    background[i].u0,
    background[i].v0,
  ]);
  const hull = convexHull2D(inlierPts);
  const backgroundCoverageRatio = Math.min(1, polygonArea(hull) / frameArea);
  const occupiedQuadrants = countOccupiedQuadrants(inlierPts, imageSize);

  const inlierDisps = inlierIndices
    .map((i) => {
      const m = background[i];
      return Math.hypot(m.u1 - m.u0, m.v1 - m.v0);
    })
    .sort((a, b) => a - b);

  const allDisps = background
    .map((m) => Math.hypot(m.u1 - m.u0, m.v1 - m.v0))
    .sort((a, b) => a - b);

  const medianDisplacementPx =
    inlierDisps.length > 0 ? quantile(inlierDisps, 0.5) : quantile(allDisps, 0.5);
  const p90DisplacementPx =
    inlierDisps.length > 0 ? quantile(inlierDisps, 0.9) : quantile(allDisps, 0.9);

  const scale = sim?.scale ?? null;
  const rotationDeg = sim?.rotationDeg ?? null;
  const homographyRmsePx = hom?.rmsePx ?? null;

  const reasons: string[] = [];

  // Check if spatial support itself is too weak to trust any geometric motion classification
  const allBgPts: Point2D[] = background.map((m) => [m.u0, m.v0]);
  const allBgCoverage = Math.min(
    1,
    polygonArea(convexHull2D(allBgPts)) / frameArea,
  );
  if (allBgCoverage < 0.04) {
    return {
      classification: "insufficient_support",
      canStabilize: false,
      metricAllowed: false,
      totalMatches: matches.length,
      maskedForegroundMatches: maskedCount,
      backgroundMatches: background.length,
      inlierCount,
      inlierRatio,
      inlierMask,
      medianDisplacementPx,
      p90DisplacementPx,
      homographyRmsePx,
      similarityScale: scale,
      rotationDeg,
      backgroundCoverageRatio,
      occupiedQuadrants,
      warpCurrentToRef: null,
      reasons: [
        `Background matches cover only ${(allBgCoverage * 100).toFixed(1)}% of the frame; cannot reliably distinguish camera motion.`,
      ],
    };
  }

  // Detect strong scale/zoom drift (forward/backward camera translation) or 3D parallax
  const scaleDrift = scale !== null ? Math.abs(scale - 1) : 0;
  const hasStrongScaleDrift = scaleDrift > 0.03;
  const hasParallaxOrIncoherentMotion =
    !hom ||
    inlierRatio < 0.55 ||
    (homographyRmsePx !== null && homographyRmsePx > inlierThresholdPx);
  const hasLargeDisplacement =
    medianDisplacementPx > Math.max(imageSize[0], imageSize[1]) * 0.12;

  let classification: CameraMotionClass;
  let canStabilize = false;
  let metricAllowed = false;

  if (
    !hasStrongScaleDrift &&
    inlierRatio >= 0.65 &&
    medianDisplacementPx <= stationaryMedianPx &&
    p90DisplacementPx <= stationaryP90Px &&
    (rotationDeg === null || Math.abs(rotationDeg) <= 0.25)
  ) {
    classification = "stationary";
    canStabilize =
      hom !== null &&
      inlierCount >= minStabInliers &&
      inlierRatio >= minStabRatio &&
      backgroundCoverageRatio >= minStabCoverage;
    metricAllowed = true;
    reasons.push("Masked background matches indicate a stationary camera.");
  } else if (
    hasStrongScaleDrift ||
    hasParallaxOrIncoherentMotion ||
    hasLargeDisplacement
  ) {
    classification = "moving_camera";
    canStabilize = false;
    metricAllowed = false;
    if (hasStrongScaleDrift) {
      reasons.push(
        `Significant background scale change (${((scale ?? 1) * 100 - 100).toFixed(1)}%) indicates camera translation or zoom.`,
      );
    }
    if (hasParallaxOrIncoherentMotion) {
      reasons.push(
        `Background matches failed single-homography consensus (inlier ratio ${(inlierRatio * 100).toFixed(1)}%), indicating 3D parallax from a moving camera.`,
      );
    }
    if (hasLargeDisplacement) {
      reasons.push(
        `Large median background shift (${medianDisplacementPx.toFixed(1)} px) exceeds safe fixed-camera stabilization bounds.`,
      );
    }
  } else {
    // Coherent planar / rotational jitter
    classification = "pan_tilt_jitter";
    const sufficientSupport =
      hom !== null &&
      inlierCount >= minStabInliers &&
      inlierRatio >= minStabRatio &&
      backgroundCoverageRatio >= minStabCoverage &&
      occupiedQuadrants >= 3;

    if (sufficientSupport) {
      canStabilize = true;
      metricAllowed = true;
      reasons.push(
        `Coherent camera jitter (${medianDisplacementPx.toFixed(2)} px) with ${inlierCount} background inliers across ${occupiedQuadrants} quadrants; stabilization supported.`,
      );
    } else {
      canStabilize = false;
      metricAllowed = false;
      reasons.push(
        `Camera jitter detected (${medianDisplacementPx.toFixed(2)} px) but background support is insufficient to stabilize safely (inliers=${inlierCount}, ratio=${(inlierRatio * 100).toFixed(1)}%, coverage=${(backgroundCoverageRatio * 100).toFixed(1)}%, quadrants=${occupiedQuadrants}).`,
      );
    }
  }

  return {
    classification,
    canStabilize,
    metricAllowed,
    totalMatches: matches.length,
    maskedForegroundMatches: maskedCount,
    backgroundMatches: background.length,
    inlierCount,
    inlierRatio,
    inlierMask,
    medianDisplacementPx,
    p90DisplacementPx,
    homographyRmsePx,
    similarityScale: scale,
    rotationDeg,
    backgroundCoverageRatio,
    occupiedQuadrants,
    warpCurrentToRef: canStabilize && hom ? hom.H : null,
    reasons,
  };
}

/**
 * Builds an immutable frame-to-reference stabilizer ONLY when `motion.canStabilize` is true
 * and a valid background homography was estimated with sufficient support.
 * Returns null otherwise.
 */
export function buildStabilizer(
  motion: MotionClassificationResult,
): FrameStabilizer | null {
  if (!motion.canStabilize || !motion.warpCurrentToRef) {
    return null;
  }
  const H = motion.warpCurrentToRef.slice();
  const stabilizePoint = (u: number, v: number): [number, number] =>
    applyHomography3x3(H, u, v);

  const stabilizeBox = (box: Readonly<Box>): StabilizedBox | null => {
    const corners: Point2D[] = [
      [box.x, box.y],
      [box.x + box.w, box.y],
      [box.x + box.w, box.y + box.h],
      [box.x, box.y + box.h],
    ];
    const warped = corners.map(([u, v]) => stabilizePoint(u, v));
    if (warped.some(([x, y]) => !Number.isFinite(x + y))) return null;

    const xs = warped.map(([x]) => x);
    const ys = warped.map(([, y]) => y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    // Preserve raw observation immutably; return a new stabilized box
    return {
      ...box,
      x: minX,
      y: minY,
      w: maxX - minX,
      h: maxY - minY,
      coordinateFrame: "stabilized_reference",
      stabilizationProvenance: "background_homography",
      rawBox: Object.freeze({ ...box }),
    };
  };

  return {
    motion,
    stabilizePoint,
    stabilizeBox,
  };
}

/**
 * Classifies camera motion across a multi-frame clip relative to a reference frame.
 * Fails safely if any frame shows moving-camera parallax or insufficient support.
 */
export function classifyCameraMotionSequence(
  frames: readonly MotionFrameInput[],
  options: Omit<MotionClassificationOptions, "masks0" | "masks1"> = {},
): SequenceMotionSummary {
  if (frames.length === 0) {
    return {
      overallClass: "insufficient_support",
      canStabilizeAll: false,
      metricAllowed: false,
      frameResults: [],
      reasons: ["No frames provided for camera motion analysis."],
    };
  }

  const frameResults = frames.map((f) => ({
    timeS: f.timeS,
    result: classifyCameraMotion(f.matchesToRef, {
      ...options,
      masks0: f.masksRef,
      masks1: f.masksCurrent,
    }),
  }));

  const hasMoving = frameResults.some(
    (r) => r.result.classification === "moving_camera",
  );
  const hasInsufficient = frameResults.some(
    (r) =>
      r.result.classification === "insufficient_support" ||
      !r.result.metricAllowed,
  );
  const hasJitter = frameResults.some(
    (r) => r.result.classification === "pan_tilt_jitter",
  );

  let overallClass: CameraMotionClass;
  if (hasMoving) overallClass = "moving_camera";
  else if (hasInsufficient) overallClass = "insufficient_support";
  else if (hasJitter) overallClass = "pan_tilt_jitter";
  else overallClass = "stationary";

  const canStabilizeAll = frameResults.every((r) => r.result.canStabilize);
  const metricAllowed = frameResults.every((r) => r.result.metricAllowed);
  const reasons = Array.from(
    new Set(frameResults.flatMap((r) => r.result.reasons)),
  );

  return {
    overallClass,
    canStabilizeAll,
    metricAllowed,
    frameResults,
    reasons,
  };
}
