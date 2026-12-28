import type {
  CoordinateFrame,
  DataProvenance,
  TrajectorySample,
  TrajectorySeries,
} from "../trajectories";
import {
  defaultDimensionsForLabel,
  imageBoxesOverlap,
  obbDistanceAndOverlap,
  type OrientedBox2D,
  type OrientedDimensions,
} from "./geometry";

export type TtcStatus =
  | "finite_conditional"
  | "already_overlapping"
  | "not_closing"
  | "near_miss_no_intersection"
  | "parallel_or_stationary"
  | "uncalibrated_unavailable"
  | "unavailable";

export interface ConditionalTtcEstimate {
  /** Conditional time-to-collision in seconds under constant-velocity linear extrapolation (NaN when not applicable). */
  readonly ttcS: number;
  readonly status: TtcStatus;
  /** Time to closest point of approach under constant-velocity extrapolation (NaN if not closing). */
  readonly timeToClosestApproachS: number;
  /** Predicted minimum center separation at timeToClosestApproachS in frame units. */
  readonly predictedMissDistance: number;
  readonly assumption: "constant_velocity_linear_extrapolation";
  readonly provenance: DataProvenance;
}

export interface PairwiseSampleKinematics {
  readonly t: number;
  readonly sampleA: TrajectorySample;
  readonly sampleB: TrajectorySample;
  /** Euclidean center/proxy separation in frame units. */
  readonly proxyDistance: number;
  /** Exact OBB surface separation in meters (NaN in pixel space or if heading unavailable). */
  readonly surfaceSeparationM: number;
  /** OBB penetration depth in meters (0 when separated, NaN when unavailable). */
  readonly penetrationDepthM: number;
  /** True when oriented ground footprints overlap. Does NOT assert physical contact. */
  readonly orientedFootprintOverlap: boolean;
  /** Diagnostic flag only: image bounding boxes overlap. NEVER asserts physical contact. */
  readonly imageBoxOverlapOnly: boolean;
  /** Relative velocity vB - vA in frame units/s. */
  readonly relVx: number;
  readonly relVy: number;
  readonly relSpeed: number;
  /** Positive when closing, negative when separating, 0 when parallel/stationary. */
  readonly closingSpeed: number;
  readonly conditionalTtc: ConditionalTtcEstimate;
}

export interface ClosestApproachResult {
  readonly frame: CoordinateFrame;
  /** Discrete sampled minimum center/proxy separation. */
  readonly discreteTimeS: number;
  readonly discreteProxyDistance: number;
  readonly discreteSurfaceSeparationM: number;
  readonly relativeSpeedAtClosest: number;
  readonly closingSpeedAtClosest: number;
  /** Sub-sample linear-segment refinement within contiguous non-gap interval (NaN if unavailable). */
  readonly refinedTimeS: number;
  readonly refinedProxyDistance: number;
  readonly provenance: DataProvenance;
}

export interface PossibleOverlapInterval {
  readonly startTimeS: number;
  readonly endTimeS: number;
  readonly durationS: number;
  readonly sampleCount: number;
  readonly minProxyDistanceM: number;
  readonly peakPenetrationM: number;
  readonly frame: "ground_meters";
  /** Always unconfirmed until an explicit ManualConfirmation record is attached. */
  readonly contactStatus: "possible_overlap_unconfirmed";
  readonly physicalContactAsserted: false;
  readonly warning: string;
}

export type ManualConfirmationStatus =
  | "unconfirmed"
  | "confirmed_contact"
  | "confirmed_no_contact"
  | "indeterminate";

export type ConfirmationEvidenceBasis =
  | "visual_inspection"
  | "physical_evidence"
  | "multi_view"
  | "other";

export interface ManualConfirmation {
  readonly pairKey: string;
  readonly status: ManualConfirmationStatus;
  readonly confirmedTimeS?: number;
  readonly confirmedBy?: string;
  readonly confirmedAtIso: string;
  readonly evidenceBasis: ConfirmationEvidenceBasis;
  readonly note: string;
  readonly provenance: "manual_confirmation";
}

export interface PairwiseInteractionAnalysis {
  readonly trackAId: number | null;
  readonly trackBId: number | null;
  readonly frame: CoordinateFrame;
  readonly dimensionsA: OrientedDimensions;
  readonly dimensionsB: OrientedDimensions;
  readonly alignedSamples: readonly PairwiseSampleKinematics[];
  readonly closestApproach: ClosestApproachResult | null;
  /** Minimum finite conditional TTC observed across aligned samples (NaN if none). */
  readonly minConditionalTtcS: number;
  readonly minConditionalTtcTimeS: number;
  /** Possible overlap intervals derived from oriented ground-plane footprints (empty in pixel space). */
  readonly possibleOverlapIntervals: readonly PossibleOverlapInterval[];
  /** Number of aligned frames where 2D image boxes overlapped (diagnostic only; never asserts contact). */
  readonly imageOverlapFrameCount: number;
  /** True only when an explicit ManualConfirmation with status === "confirmed_contact" is attached. */
  readonly physicalContactConfirmed: boolean;
  readonly manualConfirmation: ManualConfirmation | null;
}

export interface PairwiseAnalysisOptions {
  /** Maximum timestamp difference (s) for matching samples between track A and track B (default 0.001 s). */
  timeToleranceS?: number;
  /** Oriented ground dimensions for track A (defaults to assumed class dimensions). */
  dimensionsA?: OrientedDimensions;
  /** Oriented ground dimensions for track B (defaults to assumed class dimensions). */
  dimensionsB?: OrientedDimensions;
  /** Maximum TTC horizon in seconds (default 10 s). */
  maxTtcHorizonS?: number;
  /** Relative speed threshold below which motion is treated as parallel/stationary (default 0.1 m/s or 1 px/s). */
  minRelativeSpeed?: number;
  /** Optional explicit manual confirmation record. */
  manualConfirmation?: ManualConfirmation | null;
}

function makeObb(
  sample: TrajectorySample,
  dims: OrientedDimensions,
  fallbackHeadingRad: number,
): OrientedBox2D | null {
  if (!Number.isFinite(sample.X) || !Number.isFinite(sample.Y)) return null;
  const heading = Number.isFinite(sample.heading)
    ? sample.heading
    : fallbackHeadingRad;
  if (!Number.isFinite(heading)) return null;
  return {
    cx: sample.X,
    cy: sample.Y,
    headingRad: heading,
    length: dims.lengthM,
    width: dims.widthM,
  };
}

function resolveLastValidHeading(
  samples: readonly TrajectorySample[],
  index: number,
): number {
  if (Number.isFinite(samples[index].heading)) return samples[index].heading;
  for (let d = 1; d < samples.length; d++) {
    if (index - d >= 0 && Number.isFinite(samples[index - d].heading)) {
      return samples[index - d].heading;
    }
    if (index + d < samples.length && Number.isFinite(samples[index + d].heading)) {
      return samples[index + d].heading;
    }
  }
  return 0;
}

/**
 * Computes conditional Time-to-Collision (TTC) under an explicit constant-velocity
 * linear extrapolation model. Returns finite ttcS ONLY when closing and predicted
 * trajectories intersect the oriented ground footprint within maxHorizonS.
 */
function computeConditionalTtc(
  sampleA: TrajectorySample,
  sampleB: TrajectorySample,
  frame: CoordinateFrame,
  dimsA: OrientedDimensions,
  dimsB: OrientedDimensions,
  headingA: number,
  headingB: number,
  currentlyOverlapping: boolean,
  minRelativeSpeed: number,
  maxHorizonS: number,
): ConditionalTtcEstimate {
  const base = {
    assumption: "constant_velocity_linear_extrapolation" as const,
    provenance: "estimated_kinematics" as DataProvenance,
  };

  if (frame !== "ground_meters") {
    return {
      ...base,
      ttcS: NaN,
      status: "uncalibrated_unavailable",
      timeToClosestApproachS: NaN,
      predictedMissDistance: NaN,
      provenance: "unavailable",
    };
  }

  if (currentlyOverlapping) {
    return {
      ...base,
      ttcS: 0,
      status: "already_overlapping",
      timeToClosestApproachS: 0,
      predictedMissDistance: 0,
    };
  }

  if (
    !Number.isFinite(sampleA.vx) ||
    !Number.isFinite(sampleA.vy) ||
    !Number.isFinite(sampleB.vx) ||
    !Number.isFinite(sampleB.vy)
  ) {
    return {
      ...base,
      ttcS: NaN,
      status: "unavailable",
      timeToClosestApproachS: NaN,
      predictedMissDistance: NaN,
      provenance: "unavailable",
    };
  }

  const rx = sampleB.X - sampleA.X;
  const ry = sampleB.Y - sampleA.Y;
  const rvx = sampleB.vx - sampleA.vx;
  const rvy = sampleB.vy - sampleA.vy;
  const relSpeedSq = rvx * rvx + rvy * rvy;
  const relSpeed = Math.sqrt(relSpeedSq);

  if (relSpeed < minRelativeSpeed) {
    return {
      ...base,
      ttcS: NaN,
      status: "parallel_or_stationary",
      timeToClosestApproachS: NaN,
      predictedMissDistance: Math.hypot(rx, ry),
    };
  }

  const dot = rx * rvx + ry * rvy;
  if (dot >= 0) {
    // Separating or perpendicular moving away.
    return {
      ...base,
      ttcS: NaN,
      status: "not_closing",
      timeToClosestApproachS: NaN,
      predictedMissDistance: Math.hypot(rx, ry),
    };
  }

  const tStar = -dot / relSpeedSq;
  const missX = rx + tStar * rvx;
  const missY = ry + tStar * rvy;
  const predictedMissDistance = Math.hypot(missX, missY);

  // Bounding radius quick reject before swept OBB search.
  const maxCombinedRadius =
    0.5 * Math.hypot(dimsA.lengthM, dimsA.widthM) +
    0.5 * Math.hypot(dimsB.lengthM, dimsB.widthM);

  if (predictedMissDistance > maxCombinedRadius + 1e-6) {
    return {
      ...base,
      ttcS: NaN,
      status: "near_miss_no_intersection",
      timeToClosestApproachS: tStar,
      predictedMissDistance,
    };
  }

  // Swept OBB search up to min(maxHorizonS, tStar + half-pass duration).
  const halfPassS = maxCombinedRadius / relSpeed;
  const searchEnd = Math.min(maxHorizonS, tStar + halfPassS);
  const steps = 64;
  const obbAt = (dt: number) =>
    obbDistanceAndOverlap(
      {
        cx: sampleA.X + sampleA.vx * dt,
        cy: sampleA.Y + sampleA.vy * dt,
        headingRad: headingA,
        length: dimsA.lengthM,
        width: dimsA.widthM,
      },
      {
        cx: sampleB.X + sampleB.vx * dt,
        cy: sampleB.Y + sampleB.vy * dt,
        headingRad: headingB,
        length: dimsB.lengthM,
        width: dimsB.widthM,
      },
    );

  let hitHi = NaN;
  let prevT = 0;
  for (let s = 1; s <= steps; s++) {
    const dt = (searchEnd * s) / steps;
    if (obbAt(dt).overlaps) {
      hitHi = dt;
      break;
    }
    prevT = dt;
  }

  if (!Number.isFinite(hitHi)) {
    return {
      ...base,
      ttcS: NaN,
      status: "near_miss_no_intersection",
      timeToClosestApproachS: tStar,
      predictedMissDistance,
    };
  }

  // Bisect to 1 ms precision for exact first contact boundary of the oriented boxes.
  let lo = prevT;
  let hi = hitHi;
  for (let iter = 0; iter < 16; iter++) {
    const mid = 0.5 * (lo + hi);
    if (obbAt(mid).overlaps) hi = mid;
    else lo = mid;
  }

  return {
    ...base,
    ttcS: hi,
    status: "finite_conditional",
    timeToClosestApproachS: tStar,
    predictedMissDistance,
  };
}

/**
 * Analyzes pairwise vehicle motion between two trajectory series:
 * - Relative velocity and closing speed
 * - Closest approach (discrete + contiguous sub-sample refinement)
 * - Conditional TTC (explicit constant-velocity assumption, never bogus for parallel/stationary/near-miss)
 * - Possible overlap intervals from oriented ground footprints
 * - Strict separation between image-box overlap and physical contact (manual confirmation required)
 */
export function analyzePairwiseInteraction(
  trackA: TrajectorySeries,
  trackB: TrajectorySeries,
  options: PairwiseAnalysisOptions = {},
): PairwiseInteractionAnalysis {
  const frame: CoordinateFrame =
    trackA.frame === "ground_meters" && trackB.frame === "ground_meters"
      ? "ground_meters"
      : "image_pixels";

  const timeToleranceS = options.timeToleranceS ?? 0.001;
  const maxTtcHorizonS = options.maxTtcHorizonS ?? 10;
  const minRelativeSpeed =
    options.minRelativeSpeed ?? (frame === "ground_meters" ? 0.1 : 1.0);

  const labelA = trackA.samples[0]?.rawBox.label ?? "car";
  const labelB = trackB.samples[0]?.rawBox.label ?? "car";
  const dimensionsA = options.dimensionsA ?? defaultDimensionsForLabel(labelA);
  const dimensionsB = options.dimensionsB ?? defaultDimensionsForLabel(labelB);

  // Two-pointer timestamp alignment within timeToleranceS.
  const aligned: PairwiseSampleKinematics[] = [];
  let i = 0;
  let j = 0;
  while (i < trackA.samples.length && j < trackB.samples.length) {
    const a = trackA.samples[i];
    const b = trackB.samples[j];
    const dt = a.t - b.t;
    if (Math.abs(dt) <= timeToleranceS) {
      const proxyDistance = Math.hypot(b.X - a.X, b.Y - a.Y);
      const hasRelVel =
        Number.isFinite(a.vx) &&
        Number.isFinite(a.vy) &&
        Number.isFinite(b.vx) &&
        Number.isFinite(b.vy);
      const relVx = hasRelVel ? b.vx - a.vx : NaN;
      const relVy = hasRelVel ? b.vy - a.vy : NaN;
      const relSpeed = hasRelVel ? Math.hypot(relVx, relVy) : NaN;
      const closingSpeed =
        hasRelVel && proxyDistance > 1e-9
          ? -((b.X - a.X) * relVx + (b.Y - a.Y) * relVy) / proxyDistance
          : hasRelVel
            ? 0
            : NaN;

      const headingA = resolveLastValidHeading(trackA.samples, i);
      const headingB = resolveLastValidHeading(trackB.samples, j);

      let surfaceSeparationM = NaN;
      let penetrationDepthM = NaN;
      let orientedFootprintOverlap = false;

      if (frame === "ground_meters") {
        const obbA = makeObb(a, dimensionsA, headingA);
        const obbB = makeObb(b, dimensionsB, headingB);
        if (obbA && obbB) {
          const sat = obbDistanceAndOverlap(obbA, obbB);
          surfaceSeparationM = sat.minSeparation;
          penetrationDepthM = sat.penetrationDepth;
          orientedFootprintOverlap = sat.overlaps;
        }
      }

      const imageBoxOverlapOnly = imageBoxesOverlap(a.rawBox, b.rawBox);

      const conditionalTtc = computeConditionalTtc(
        a,
        b,
        frame,
        dimensionsA,
        dimensionsB,
        headingA,
        headingB,
        orientedFootprintOverlap,
        minRelativeSpeed,
        maxTtcHorizonS,
      );

      aligned.push({
        t: 0.5 * (a.t + b.t),
        sampleA: a,
        sampleB: b,
        proxyDistance,
        surfaceSeparationM,
        penetrationDepthM,
        orientedFootprintOverlap,
        imageBoxOverlapOnly,
        relVx,
        relVy,
        relSpeed,
        closingSpeed,
        conditionalTtc,
      });
      i++;
      j++;
    } else if (dt < 0) {
      i++;
    } else {
      j++;
    }
  }

  // Closest approach (discrete + contiguous linear refinement).
  let closestApproach: ClosestApproachResult | null = null;
  if (aligned.length > 0) {
    let bestIdx = 0;
    for (let k = 1; k < aligned.length; k++) {
      if (aligned[k].proxyDistance < aligned[bestIdx].proxyDistance) {
        bestIdx = k;
      }
    }
    const best = aligned[bestIdx];

    let refinedTimeS = best.t;
    let refinedProxyDistance = best.proxyDistance;
    const maxGapS = Math.min(trackA.maxGapS, trackB.maxGapS);

    for (let k = 0; k < aligned.length - 1; k++) {
      const p0 = aligned[k];
      const p1 = aligned[k + 1];
      const segDt = p1.t - p0.t;
      if (segDt <= 0 || segDt > maxGapS) continue;

      const r0x = p0.sampleB.X - p0.sampleA.X;
      const r0y = p0.sampleB.Y - p0.sampleA.Y;
      const r1x = p1.sampleB.X - p1.sampleA.X;
      const r1y = p1.sampleB.Y - p1.sampleA.Y;
      const drx = r1x - r0x;
      const dry = r1y - r0y;
      const denom = drx * drx + dry * dry;
      const u =
        denom > 1e-12
          ? Math.max(0, Math.min(1, -(r0x * drx + r0y * dry) / denom))
          : 0;
      const d = Math.hypot(r0x + u * drx, r0y + u * dry);
      if (d < refinedProxyDistance) {
        refinedProxyDistance = d;
        refinedTimeS = p0.t + u * segDt;
      }
    }

    closestApproach = {
      frame,
      discreteTimeS: best.t,
      discreteProxyDistance: best.proxyDistance,
      discreteSurfaceSeparationM: best.surfaceSeparationM,
      relativeSpeedAtClosest: best.relSpeed,
      closingSpeedAtClosest: best.closingSpeed,
      refinedTimeS,
      refinedProxyDistance,
      provenance: "estimated_kinematics",
    };
  }

  // Minimum finite conditional TTC across aligned frames.
  let minConditionalTtcS = NaN;
  let minConditionalTtcTimeS = NaN;
  for (const item of aligned) {
    if (
      item.conditionalTtc.status === "finite_conditional" &&
      Number.isFinite(item.conditionalTtc.ttcS)
    ) {
      if (
        !Number.isFinite(minConditionalTtcS) ||
        item.conditionalTtc.ttcS < minConditionalTtcS
      ) {
        minConditionalTtcS = item.conditionalTtc.ttcS;
        minConditionalTtcTimeS = item.t;
      }
    }
  }

  // Possible overlap intervals from oriented ground footprints only (never from image overlap!).
  const possibleOverlapIntervals: PossibleOverlapInterval[] = [];
  if (frame === "ground_meters") {
    const maxGapS = Math.min(trackA.maxGapS, trackB.maxGapS);
    let activeStart = -1;

    const flush = (startIdx: number, endIdx: number) => {
      let minProxy = Infinity;
      let peakPen = 0;
      for (let k = startIdx; k <= endIdx; k++) {
        if (aligned[k].proxyDistance < minProxy) {
          minProxy = aligned[k].proxyDistance;
        }
        if (
          Number.isFinite(aligned[k].penetrationDepthM) &&
          aligned[k].penetrationDepthM > peakPen
        ) {
          peakPen = aligned[k].penetrationDepthM;
        }
      }
      possibleOverlapIntervals.push({
        startTimeS: aligned[startIdx].t,
        endTimeS: aligned[endIdx].t,
        durationS: aligned[endIdx].t - aligned[startIdx].t,
        sampleCount: endIdx - startIdx + 1,
        minProxyDistanceM: minProxy,
        peakPenetrationM: peakPen,
        frame: "ground_meters",
        contactStatus: "possible_overlap_unconfirmed",
        physicalContactAsserted: false,
        warning:
          "Oriented ground-footprint overlap indicates possible proximity only and does not confirm physical contact.",
      });
    };

    for (let k = 0; k < aligned.length; k++) {
      const overlaps = aligned[k].orientedFootprintOverlap;
      const gapBreak =
        activeStart >= 0 && k > 0 && aligned[k].t - aligned[k - 1].t > maxGapS;

      if (gapBreak) {
        flush(activeStart, k - 1);
        activeStart = overlaps ? k : -1;
      } else if (overlaps && activeStart < 0) {
        activeStart = k;
      } else if (!overlaps && activeStart >= 0) {
        flush(activeStart, k - 1);
        activeStart = -1;
      }
    }
    if (activeStart >= 0) {
      flush(activeStart, aligned.length - 1);
    }
  }

  const imageOverlapFrameCount = aligned.filter(
    (s) => s.imageBoxOverlapOnly,
  ).length;

  const manualConfirmation = options.manualConfirmation ?? null;
  const physicalContactConfirmed =
    manualConfirmation?.status === "confirmed_contact";

  return {
    trackAId: trackA.trackId,
    trackBId: trackB.trackId,
    frame,
    dimensionsA,
    dimensionsB,
    alignedSamples: aligned,
    closestApproach,
    minConditionalTtcS,
    minConditionalTtcTimeS,
    possibleOverlapIntervals,
    imageOverlapFrameCount,
    physicalContactConfirmed,
    manualConfirmation,
  };
}

export function createManualConfirmation(params: {
  trackAId: number;
  trackBId: number;
  status: ManualConfirmationStatus;
  evidenceBasis: ConfirmationEvidenceBasis;
  note: string;
  confirmedTimeS?: number;
  confirmedBy?: string;
  confirmedAtIso?: string;
}): ManualConfirmation {
  const [low, high] =
    params.trackAId <= params.trackBId
      ? [params.trackAId, params.trackBId]
      : [params.trackBId, params.trackAId];
  return Object.freeze({
    pairKey: `V-${low}:V-${high}`,
    status: params.status,
    confirmedTimeS: params.confirmedTimeS,
    confirmedBy: params.confirmedBy,
    confirmedAtIso: params.confirmedAtIso ?? new Date().toISOString(),
    evidenceBasis: params.evidenceBasis,
    note: params.note,
    provenance: "manual_confirmation" as const,
  });
}

export function attachManualConfirmation(
  analysis: PairwiseInteractionAnalysis,
  confirmation: ManualConfirmation | null,
): PairwiseInteractionAnalysis {
  return {
    ...analysis,
    manualConfirmation: confirmation,
    physicalContactConfirmed: confirmation?.status === "confirmed_contact",
  };
}

/**
 * Legacy closest-approach adapter returning the { t, d } shape currently used
 * by src/App.tsx so Agent 00 can extract closest approach cleanly.
 */
export function findClosestApproachLegacy(
  trackA: readonly { t: number; X: number; Y: number }[] | undefined,
  trackB: readonly { t: number; X: number; Y: number }[] | undefined,
): { t: number; d: number } | undefined {
  if (!trackA?.length || !trackB?.length) return undefined;
  const map = new Map(trackB.map((b) => [b.t, b]));
  let best: { t: number; d: number } | undefined;
  for (const a of trackA) {
    const b = map.get(a.t);
    if (!b) continue;
    const d = Math.hypot(a.X - b.X, a.Y - b.Y);
    if (!Number.isFinite(d)) continue;
    if (!best || d < best.d) best = { t: a.t, d };
  }
  return best;
}
