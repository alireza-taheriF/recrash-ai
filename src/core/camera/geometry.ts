import type { CoverageMetrics, LineSegment2D, Point2D } from "./types";

const cross = (o: Point2D, a: Point2D, b: Point2D) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Andrew's monotone chain 2D convex hull in counter-clockwise order. */
export function convexHull2D(points: readonly Point2D[]): Point2D[] {
  const unique = points
    .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .slice()
    .sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  if (unique.length <= 1) return unique;

  const lower: Point2D[] = [];
  for (const p of unique) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0
    ) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0
    ) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function polygonArea(poly: readonly Point2D[]): number {
  if (poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

export function pointInConvexPolygon(
  pt: Point2D,
  hull: readonly Point2D[],
  eps = 1e-6,
): boolean {
  if (hull.length < 3 || !Number.isFinite(pt[0] + pt[1])) return false;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    if (cross(a, b, pt) < -eps) return false;
  }
  return true;
}

function distancePointToSegment(pt: Point2D, a: Point2D, b: Point2D): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) return Math.hypot(pt[0] - a[0], pt[1] - a[1]);
  const t = Math.max(
    0,
    Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / lenSq),
  );
  return Math.hypot(pt[0] - (a[0] + t * dx), pt[1] - (a[1] + t * dy));
}

/** Returns 0 when inside or on the convex hull boundary, else Euclidean distance to the hull. */
export function distanceToConvexPolygon(
  pt: Point2D,
  hull: readonly Point2D[],
): number {
  if (!Number.isFinite(pt[0] + pt[1]) || hull.length === 0) return NaN;
  if (hull.length === 1) return Math.hypot(pt[0] - hull[0][0], pt[1] - hull[0][1]);
  if (hull.length === 2) return distancePointToSegment(pt, hull[0], hull[1]);
  if (pointInConvexPolygon(pt, hull)) return 0;
  let best = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const d = distancePointToSegment(pt, hull[i], hull[(i + 1) % hull.length]);
    if (d < best) best = d;
  }
  return best;
}

/** Returns true if all points are approximately collinear relative to their bounding spread. */
export function arePointsCollinear(
  points: readonly Point2D[],
  relTol = 1e-3,
): boolean {
  if (points.length < 3) return true;
  const hull = convexHull2D(points);
  if (hull.length < 3) return true;
  let maxDist = 0;
  for (let i = 0; i < hull.length; i++) {
    for (let j = i + 1; j < hull.length; j++) {
      const d = Math.hypot(hull[j][0] - hull[i][0], hull[j][1] - hull[i][1]);
      if (d > maxDist) maxDist = d;
    }
  }
  if (maxDist <= 1e-12) return true;
  const area = polygonArea(hull);
  return area / (maxDist * maxDist) < relTol * 0.5;
}

export function computeCoverage(
  imagePoints: readonly Point2D[],
  groundPoints: readonly Point2D[],
  imageSize: readonly [number, number] = [480, 270],
): CoverageMetrics {
  const [width, height] = imageSize;
  const frameArea = Math.max(1, width * height);
  const imageHull = convexHull2D(imagePoints);
  const groundHull = convexHull2D(groundPoints);
  const imageHullAreaPx2 = polygonArea(imageHull);
  const groundHullAreaM2 = polygonArea(groundHull);
  const imageHullAreaRatio = Math.min(1, imageHullAreaPx2 / frameArea);

  let minU = Infinity,
    maxU = -Infinity,
    minV = Infinity,
    maxV = -Infinity;
  for (const [u, v] of imagePoints) {
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const spanU =
    imagePoints.length > 0 ? Math.max(0, Math.min(1, (maxU - minU) / width)) : 0;
  const spanV =
    imagePoints.length > 0 ? Math.max(0, Math.min(1, (maxV - minV) / height)) : 0;

  let adequacy: "poor" | "fair" | "good" = "poor";
  if (imageHullAreaRatio >= 0.25 && spanU >= 0.45 && spanV >= 0.35) {
    adequacy = "good";
  } else if (imageHullAreaRatio >= 0.1 && spanU >= 0.25 && spanV >= 0.2) {
    adequacy = "fair";
  }

  return {
    imageSize,
    imageHull,
    groundHull,
    imageHullAreaPx2,
    imageHullAreaRatio,
    imageSpanRatio: [spanU, spanV],
    groundHullAreaM2,
    adequacy,
  };
}

/** Exact 2D line intersection via homogeneous cross product; returns null for parallel/degenerate lines. */
export function intersectLines2D(
  a: LineSegment2D,
  b: LineSegment2D,
): Point2D | null {
  const [x1, y1] = a.p1;
  const [x2, y2] = a.p2;
  const [x3, y3] = b.p1;
  const [x4, y4] = b.p2;
  if (![x1, y1, x2, y2, x3, y3, x4, y4].every(Number.isFinite)) return null;
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-6 || Math.hypot(x4 - x3, y4 - y3) < 1e-6) {
    return null;
  }

  // l1 = p1 x p2, l2 = p3 x p4
  const a1 = y1 - y2;
  const b1 = x2 - x1;
  const c1 = x1 * y2 - x2 * y1;

  const a2 = y3 - y4;
  const b2 = x4 - x3;
  const c2 = x3 * y4 - x4 * y3;

  const det = a1 * b2 - a2 * b1;
  const norm = Math.hypot(a1, b1) * Math.hypot(a2, b2);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6 * norm) return null;

  const x = (b1 * c2 - b2 * c1) / det;
  const y = (c1 * a2 - c2 * a1) / det;
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

/** Deterministic linear congruential generator for reproducible RANSAC sampling. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
