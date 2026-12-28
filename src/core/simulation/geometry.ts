import {
  CounterfactualSample,
  DEFAULT_VEHICLE_DIMENSIONS,
  EvidenceSnapshot,
  EvidenceSnapshotTrack,
  InteractionSummary,
  OrientedBox2D,
  Vec2M,
  VehicleDimensions,
} from "./types";

const PROXY_CONTACT_ASSUMPTION_NOTE =
  "Planar oriented bounding-box proxy under assumed vehicle dimensions; overlap indicates geometric proxy intersection only, not physical impact force, deformation, injury, or fault.";

/**
 * Computes the four world-space corners of a 2D oriented bounding box (CCW).
 */
export function getOrientedBoxCorners(box: OrientedBox2D): readonly Vec2M[] {
  const halfL = box.lengthM / 2;
  const halfW = box.widthM / 2;
  const cosH = Math.cos(box.headingRad);
  const sinH = Math.sin(box.headingRad);

  const local: readonly [number, number][] = [
    [-halfL, -halfW],
    [halfL, -halfW],
    [halfL, halfW],
    [-halfL, halfW],
  ];

  return local.map(([lx, ly]) => ({
    xM: box.xM + lx * cosH - ly * sinH,
    yM: box.yM + lx * sinH + ly * cosH,
  }));
}

function projectPolygon(
  corners: readonly Vec2M[],
  axisX: number,
  axisY: number,
): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const c of corners) {
    const proj = c.xM * axisX + c.yM * axisY;
    if (proj < min) min = proj;
    if (proj > max) max = proj;
  }
  return { min, max };
}

/**
 * Separating Axis Theorem (SAT) overlap test for two 2D oriented bounding boxes.
 * Returns true if the boxes overlap or touch (within 1e-9 m).
 */
export function orientedBoxesOverlap(
  a: OrientedBox2D,
  b: OrientedBox2D,
): boolean {
  const cornersA = getOrientedBoxCorners(a);
  const cornersB = getOrientedBoxCorners(b);

  const axes: readonly [number, number][] = [
    [Math.cos(a.headingRad), Math.sin(a.headingRad)],
    [-Math.sin(a.headingRad), Math.cos(a.headingRad)],
    [Math.cos(b.headingRad), Math.sin(b.headingRad)],
    [-Math.sin(b.headingRad), Math.cos(b.headingRad)],
  ];

  for (const [ax, ay] of axes) {
    const pA = projectPolygon(cornersA, ax, ay);
    const pB = projectPolygon(cornersB, ax, ay);
    if (pA.max < pB.min - 1e-9 || pB.max < pA.min - 1e-9) {
      return false;
    }
  }
  return true;
}

function closestPointOnSegment(p: Vec2M, a: Vec2M, b: Vec2M): Vec2M {
  const abx = b.xM - a.xM;
  const aby = b.yM - a.yM;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-18) return a;
  const t = Math.max(
    0,
    Math.min(1, ((p.xM - a.xM) * abx + (p.yM - a.yM) * aby) / lenSq),
  );
  return { xM: a.xM + t * abx, yM: a.yM + t * aby };
}

/**
 * Computes exact center-to-center distance, minimum OBB edge clearance,
 * proxy overlap flag, and closest points between two 2D oriented boxes.
 */
export function computeOrientedBoxSeparation(
  a: OrientedBox2D,
  b: OrientedBox2D,
): {
  readonly centerDistanceM: number;
  readonly edgeClearanceM: number;
  readonly proxyContact: boolean;
  readonly closestPointA: Vec2M;
  readonly closestPointB: Vec2M;
} {
  const centerDistanceM = Math.hypot(a.xM - b.xM, a.yM - b.yM);
  const overlap = orientedBoxesOverlap(a, b);
  if (overlap) {
    const mid: Vec2M = {
      xM: 0.5 * (a.xM + b.xM),
      yM: 0.5 * (a.yM + b.yM),
    };
    return {
      centerDistanceM,
      edgeClearanceM: 0,
      proxyContact: true,
      closestPointA: mid,
      closestPointB: mid,
    };
  }

  const cornersA = getOrientedBoxCorners(a);
  const cornersB = getOrientedBoxCorners(b);

  let bestDist = Infinity;
  let bestA: Vec2M = { xM: a.xM, yM: a.yM };
  let bestB: Vec2M = { xM: b.xM, yM: b.yM };

  for (const ca of cornersA) {
    for (let j = 0; j < cornersB.length; j++) {
      const cb1 = cornersB[j];
      const cb2 = cornersB[(j + 1) % cornersB.length];
      const q = closestPointOnSegment(ca, cb1, cb2);
      const d = Math.hypot(ca.xM - q.xM, ca.yM - q.yM);
      if (d < bestDist) {
        bestDist = d;
        bestA = ca;
        bestB = q;
      }
    }
  }

  for (const cb of cornersB) {
    for (let i = 0; i < cornersA.length; i++) {
      const ca1 = cornersA[i];
      const ca2 = cornersA[(i + 1) % cornersA.length];
      const q = closestPointOnSegment(cb, ca1, ca2);
      const d = Math.hypot(cb.xM - q.xM, cb.yM - q.yM);
      if (d < bestDist) {
        bestDist = d;
        bestA = q;
        bestB = cb;
      }
    }
  }

  return {
    centerDistanceM,
    edgeClearanceM: bestDist,
    proxyContact: false,
    closestPointA: bestA,
    closestPointB: bestB,
  };
}

function interpolateAngle(a0: number, a1: number, alpha: number): number {
  let diff = a1 - a0;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  return a0 + alpha * diff;
}

/**
 * Samples an observed track at time `tSec` using linear interpolation strictly within
 * consecutive observed points separated by <= `maxGapSec`.
 * Returns null if `tSec` falls outside the track or inside a missing-data gap.
 */
export function sampleObservedTrackAtTime(
  track: EvidenceSnapshotTrack,
  tSec: number,
  maxGapSec: number,
): { readonly xM: number; readonly yM: number; readonly headingRad: number } | null {
  const pts = track.points;
  if (pts.length === 0) return null;
  if (tSec < pts[0].t - 1e-9 || tSec > pts[pts.length - 1].t + 1e-9) {
    return null;
  }

  // Binary search for bracketing observed samples.
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].t < tSec) lo = mid + 1;
    else hi = mid;
  }

  const right = pts[lo];
  if (Math.abs(right.t - tSec) <= 1e-9) {
    if (!Number.isFinite(right.X) || !Number.isFinite(right.Y)) return null;
    const heading = Number.isFinite(right.angle) ? right.angle : 0;
    return { xM: right.X, yM: right.Y, headingRad: heading };
  }

  if (lo === 0) return null;
  const left = pts[lo - 1];
  const dt = right.t - left.t;
  if (!(dt > 0) || dt > maxGapSec) {
    // Do not interpolate across missing-data gaps.
    return null;
  }

  if (
    !Number.isFinite(left.X) ||
    !Number.isFinite(left.Y) ||
    !Number.isFinite(right.X) ||
    !Number.isFinite(right.Y)
  ) {
    return null;
  }

  const alpha = (tSec - left.t) / dt;
  const xM = left.X + alpha * (right.X - left.X);
  const yM = left.Y + alpha * (right.Y - left.Y);

  let headingRad: number;
  if (Number.isFinite(left.angle) && Number.isFinite(right.angle)) {
    headingRad = interpolateAngle(left.angle, right.angle, alpha);
  } else {
    headingRad = Math.atan2(right.Y - left.Y, right.X - left.X);
  }

  return { xM, yM, headingRad };
}

/**
 * Evaluates minimum separation and planar proxy contact between the simulated
 * vehicle trajectory and every other observed vehicle track in the snapshot.
 */
export function evaluateInteractions(
  snapshot: EvidenceSnapshot,
  simulatedTrackId: number,
  simulatedDimensions: VehicleDimensions,
  samples: readonly CounterfactualSample[],
  otherVehicleDimensions?: Readonly<Record<number, VehicleDimensions>>,
): readonly InteractionSummary[] {
  const otherTracks = snapshot.tracks.filter(
    (tr) => tr.trackId !== simulatedTrackId,
  );

  return Object.freeze(
    otherTracks.map((otherTrack) => {
      const otherDims =
        otherVehicleDimensions?.[otherTrack.trackId] ??
        DEFAULT_VEHICLE_DIMENSIONS;

      let comparedSampleCount = 0;
      let skippedGapSampleCount = 0;
      let minCenterDistanceM = Infinity;
      let minCenterDistanceTimeSec: number | null = null;
      let minEdgeClearanceM = Infinity;
      let minEdgeClearanceTimeSec: number | null = null;
      let minSeparationSegment: {
        readonly simulatedPointM: Vec2M;
        readonly otherPointM: Vec2M;
      } | null = null;
      let proxyContact = false;
      let firstContactTimeSec: number | null = null;
      let firstContactPointM: Vec2M | null = null;

      for (const sample of samples) {
        const otherPose = sampleObservedTrackAtTime(
          otherTrack,
          sample.tSec,
          snapshot.maxInterpolationGapSec,
        );
        if (!otherPose) {
          skippedGapSampleCount++;
          continue;
        }

        comparedSampleCount++;
        const simBox: OrientedBox2D = {
          xM: sample.xM,
          yM: sample.yM,
          headingRad: sample.headingRad,
          lengthM: simulatedDimensions.lengthM,
          widthM: simulatedDimensions.widthM,
        };
        const otherBox: OrientedBox2D = {
          xM: otherPose.xM,
          yM: otherPose.yM,
          headingRad: otherPose.headingRad,
          lengthM: otherDims.lengthM,
          widthM: otherDims.widthM,
        };

        const sep = computeOrientedBoxSeparation(simBox, otherBox);

        if (sep.centerDistanceM < minCenterDistanceM) {
          minCenterDistanceM = sep.centerDistanceM;
          minCenterDistanceTimeSec = sample.tSec;
        }

        if (sep.edgeClearanceM < minEdgeClearanceM) {
          minEdgeClearanceM = sep.edgeClearanceM;
          minEdgeClearanceTimeSec = sample.tSec;
          minSeparationSegment = Object.freeze({
            simulatedPointM: Object.freeze({ ...sep.closestPointA }),
            otherPointM: Object.freeze({ ...sep.closestPointB }),
          });
        }

        if (sep.proxyContact && !proxyContact) {
          proxyContact = true;
          firstContactTimeSec = sample.tSec;
          firstContactPointM = Object.freeze({
            xM: 0.5 * (sample.xM + otherPose.xM),
            yM: 0.5 * (sample.yM + otherPose.yM),
          });
        }
      }

      return Object.freeze({
        otherTrackId: otherTrack.trackId,
        comparedSampleCount,
        skippedGapSampleCount,
        minCenterDistanceM:
          comparedSampleCount > 0 ? minCenterDistanceM : null,
        minCenterDistanceTimeSec,
        minEdgeClearanceM: comparedSampleCount > 0 ? minEdgeClearanceM : null,
        minEdgeClearanceTimeSec,
        minSeparationSegment,
        proxyContact,
        firstContactTimeSec,
        firstContactPointM,
        assumptionNote: PROXY_CONTACT_ASSUMPTION_NOTE,
      });
    }),
  );
}
