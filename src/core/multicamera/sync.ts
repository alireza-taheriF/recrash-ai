import { observationAnchorPx } from "./calibration";
import type {
  AlignedCameraObservation,
  CalibratedGroundCamera,
  CalibratedPinholeCamera,
  CameraObservation,
  IdentityMappingEntry,
  OffsetCandidateScore,
  OffsetSuggestion,
  Vec2,
} from "./types";

/**
 * Purely applies a time offset to Camera B observations without mutating input records.
 * Convention: tAlignedSec = tLocalSec + offsetSec.
 */
export function applyTimeOffset(
  observations: readonly CameraObservation[],
  offsetSec: number,
): AlignedCameraObservation[] {
  return observations.map((obs) => ({
    ...obs,
    tAlignedSec: obs.tLocalSec + offsetSec,
    appliedOffsetSec: offsetSec,
  }));
}

export interface TemporalOverlap {
  readonly startSec: number | null;
  readonly endSec: number | null;
  readonly durationSec: number;
  readonly hasOverlap: boolean;
}

/**
 * Computes temporal overlap in Camera A's reference clock between Camera A and offset-aligned Camera B.
 */
export function computeTemporalOverlap(
  camAObs: readonly CameraObservation[],
  camBObs: readonly CameraObservation[],
  offsetSec: number,
): TemporalOverlap {
  if (!camAObs.length || !camBObs.length || !Number.isFinite(offsetSec)) {
    return { startSec: null, endSec: null, durationSec: 0, hasOverlap: false };
  }
  let minA = Infinity;
  let maxA = -Infinity;
  for (const o of camAObs) {
    if (o.tLocalSec < minA) minA = o.tLocalSec;
    if (o.tLocalSec > maxA) maxA = o.tLocalSec;
  }
  let minB = Infinity;
  let maxB = -Infinity;
  for (const o of camBObs) {
    const t = o.tLocalSec + offsetSec;
    if (t < minB) minB = t;
    if (t > maxB) maxB = t;
  }
  const startSec = Math.max(minA, minB);
  const endSec = Math.min(maxA, maxB);
  const durationSec = Math.max(0, endSec - startSec);
  const hasOverlap = endSec >= startSec;
  return {
    startSec: hasOverlap ? startSec : null,
    endSec: hasOverlap ? endSec : null,
    durationSec,
    hasOverlap,
  };
}

export interface InterpolatedImageSample {
  readonly uv: Vec2;
  readonly timeDeltaSec: number;
  readonly interpolation: "exact" | "bracketed_linear";
}

/**
 * Evaluates a single track's image anchor at targetTSec with strict time-support gating.
 * - Exact match within exactToleranceSec -> "exact"
 * - Bracketed by adjacent samples [t0, t1] with (t1 - t0) <= maxGapSec -> "bracketed_linear"
 * - Outside support or across a gap > maxGapSec -> null (never extrapolates).
 */
export function interpolateTrackAnchorAtTime(
  sortedTrackObs: readonly AlignedCameraObservation[],
  targetTSec: number,
  maxGapSec: number,
  exactToleranceSec = 1e-4,
): InterpolatedImageSample | null {
  if (!sortedTrackObs.length || !Number.isFinite(targetTSec)) return null;
  const first = sortedTrackObs[0];
  const last = sortedTrackObs[sortedTrackObs.length - 1];
  if (
    targetTSec < first.tAlignedSec - exactToleranceSec ||
    targetTSec > last.tAlignedSec + exactToleranceSec
  ) {
    return null;
  }

  // Binary search for first index with tAlignedSec >= targetTSec.
  let lo = 0;
  let hi = sortedTrackObs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedTrackObs[mid].tAlignedSec < targetTSec) lo = mid + 1;
    else hi = mid;
  }

  const right = sortedTrackObs[lo];
  const rightDelta = Math.abs(right.tAlignedSec - targetTSec);
  if (rightDelta <= exactToleranceSec) {
    return {
      uv: observationAnchorPx(right.box),
      timeDeltaSec: rightDelta,
      interpolation: "exact",
    };
  }
  if (lo === 0) return null;
  const left = sortedTrackObs[lo - 1];
  const leftDelta = Math.abs(targetTSec - left.tAlignedSec);
  if (leftDelta <= exactToleranceSec) {
    return {
      uv: observationAnchorPx(left.box),
      timeDeltaSec: leftDelta,
      interpolation: "exact",
    };
  }

  const span = right.tAlignedSec - left.tAlignedSec;
  if (!Number.isFinite(span) || span <= 0 || span > maxGapSec) return null;
  const alpha = (targetTSec - left.tAlignedSec) / span;
  const [u0, v0] = observationAnchorPx(left.box);
  const [u1, v1] = observationAnchorPx(right.box);
  return {
    uv: [u0 + alpha * (u1 - u0), v0 + alpha * (v1 - v0)],
    timeDeltaSec: Math.min(leftDelta, rightDelta),
    interpolation: "bracketed_linear",
  };
}

export interface OffsetSuggestionOptions {
  /** Minimum candidate offset in seconds. */
  readonly minOffsetSec: number;
  /** Maximum candidate offset in seconds. */
  readonly maxOffsetSec: number;
  /** Coarse grid step in seconds (default 0.05 s). */
  readonly coarseStepSec?: number;
  /** Maximum async gap for bracketing Camera B frames (default 0.25 s). */
  readonly maxAsyncGapSec?: number;
  /** Minimum temporal overlap duration required to qualify a suggestion (default 0.5 s). */
  readonly minOverlapSec?: number;
  /** Minimum matched track-time pairs required to qualify a suggestion (default 5). */
  readonly minMatchedPairs?: number;
  /** Maximum median world disagreement in meters to qualify a suggestion (default 1.5 m). */
  readonly maxDisagreementM?: number;
  /** Minimum sharpness ratio (medianCandidateScore / bestScore) to reject flat/ambiguous minima (default 1.35). */
  readonly minSharpnessRatio?: number;
}

const median = (values: number[]): number => {
  if (!values.length) return Infinity;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? 0.5 * (sorted[mid - 1] + sorted[mid])
    : sorted[mid];
};

function intersectRayWithGroundPlane(
  cam: CalibratedPinholeCamera,
  uv: Vec2,
  zPlaneM = 0,
): Vec2 | null {
  const ray = cam.pixelToWorldRay(uv[0], uv[1]);
  if (!ray) return null;
  const dz = ray.direction[2];
  if (Math.abs(dz) < 1e-6) return null;
  const s = (zPlaneM - ray.originM[2]) / dz;
  if (!Number.isFinite(s) || s <= 0) return null;
  const x = ray.originM[0] + s * ray.direction[0];
  const y = ray.originM[1] + s * ray.direction[1];
  return Number.isFinite(x + y) ? [x, y] : null;
}

function projectToSharedPlane(
  uv: Vec2,
  ground: CalibratedGroundCamera | null | undefined,
  pinhole: CalibratedPinholeCamera | null | undefined,
): Vec2 | null {
  if (ground) {
    const [x, y] = ground.project(uv[0], uv[1]);
    return Number.isFinite(x + y) ? [x, y] : null;
  }
  if (pinhole) {
    return intersectRayWithGroundPlane(pinhole, uv, 0);
  }
  return null;
}

/**
 * Produces a qualified time-offset suggestion between Camera A and Camera B using
 * manually mapped tracks projected into the shared world frame.
 * Never mutates inputs. Rejects non-overlap, insufficient pairs, high residual disagreement,
 * or flat/ambiguous cost landscapes (such as stationary targets).
 */
export function suggestTimeOffset(
  camAObs: readonly CameraObservation[],
  camBObs: readonly CameraObservation[],
  mappings: readonly IdentityMappingEntry[],
  cameras: {
    readonly camAGround?: CalibratedGroundCamera | null;
    readonly camBGround?: CalibratedGroundCamera | null;
    readonly camAPinhole?: CalibratedPinholeCamera | null;
    readonly camBPinhole?: CalibratedPinholeCamera | null;
  },
  options: OffsetSuggestionOptions,
): OffsetSuggestion {
  const coarseStepSec = options.coarseStepSec ?? 0.05;
  const maxAsyncGapSec = options.maxAsyncGapSec ?? 0.25;
  const minOverlapSec = options.minOverlapSec ?? 0.5;
  const minMatchedPairs = options.minMatchedPairs ?? 5;
  const maxDisagreementM = options.maxDisagreementM ?? 1.5;
  const minSharpnessRatio = options.minSharpnessRatio ?? 1.35;

  const validMappings = mappings.filter(
    (m) =>
      m.status === "mapped" &&
      m.camATrackId !== null &&
      m.camBTrackId !== null,
  );
  if (!validMappings.length) {
    return {
      status: "rejected",
      suggestedOffsetSec: null,
      medianDisagreementM: null,
      overlapDurationSec: 0,
      matchedPairs: 0,
      rejectionReasons: ["unresolved_identity"],
      provenance: "unavailable",
      candidates: [],
    };
  }

  const hasCamA = Boolean(cameras.camAGround || cameras.camAPinhole);
  const hasCamB = Boolean(cameras.camBGround || cameras.camBPinhole);
  if (!hasCamA || !hasCamB) {
    return {
      status: "rejected",
      suggestedOffsetSec: null,
      medianDisagreementM: null,
      overlapDurationSec: 0,
      matchedPairs: 0,
      rejectionReasons: ["uncalibrated_camera"],
      provenance: "unavailable",
      candidates: [],
    };
  }

  // Group and sort observations by camera track ID without mutating inputs.
  const camAByTrack = new Map<number, AlignedCameraObservation[]>();
  for (const o of camAObs) {
    const arr = camAByTrack.get(o.box.id) ?? [];
    arr.push({ ...o, tAlignedSec: o.tLocalSec, appliedOffsetSec: 0 });
    camAByTrack.set(o.box.id, arr);
  }
  for (const arr of camAByTrack.values()) {
    arr.sort((a, b) => a.tAlignedSec - b.tAlignedSec);
  }

  const camBByTrack = new Map<number, CameraObservation[]>();
  for (const o of camBObs) {
    const arr = camBByTrack.get(o.box.id) ?? [];
    arr.push(o);
    camBByTrack.set(o.box.id, arr);
  }
  for (const arr of camBByTrack.values()) {
    arr.sort((a, b) => a.tLocalSec - b.tLocalSec);
  }

  const scoreOffset = (
    offsetSec: number,
  ): {
    medianDisagreementM: number;
    matchedPairs: number;
    overlapDurationSec: number;
  } => {
    const overlap = computeTemporalOverlap(camAObs, camBObs, offsetSec);
    if (!overlap.hasOverlap || overlap.durationSec <= 0) {
      return {
        medianDisagreementM: Infinity,
        matchedPairs: 0,
        overlapDurationSec: 0,
      };
    }

    const disagreements: number[] = [];
    for (const m of validMappings) {
      const trackA = camAByTrack.get(m.camATrackId!);
      const rawTrackB = camBByTrack.get(m.camBTrackId!);
      if (!trackA?.length || !rawTrackB?.length) continue;
      const trackB = applyTimeOffset(rawTrackB, offsetSec);

      for (const obsA of trackA) {
        const sampleB = interpolateTrackAnchorAtTime(
          trackB,
          obsA.tAlignedSec,
          maxAsyncGapSec,
        );
        if (!sampleB) continue;

        if (cameras.camAPinhole && cameras.camBPinhole) {
          // Use 3D ray skew distance when both 3D pinhole cameras are available.
          const rayA = cameras.camAPinhole.pixelToWorldRay(
            ...observationAnchorPx(obsA.box),
          );
          const rayB = cameras.camBPinhole.pixelToWorldRay(
            sampleB.uv[0],
            sampleB.uv[1],
          );
          if (!rayA || !rayB) continue;
          const dist = skewRayDistance(rayA.originM, rayA.direction, rayB.originM, rayB.direction);
          if (Number.isFinite(dist)) disagreements.push(dist);
        } else {
          const pA = projectToSharedPlane(
            observationAnchorPx(obsA.box),
            cameras.camAGround,
            cameras.camAPinhole,
          );
          const pB = projectToSharedPlane(
            sampleB.uv,
            cameras.camBGround,
            cameras.camBPinhole,
          );
          if (!pA || !pB) continue;
          disagreements.push(Math.hypot(pA[0] - pB[0], pA[1] - pB[1]));
        }
      }
    }

    return {
      medianDisagreementM: median(disagreements),
      matchedPairs: disagreements.length,
      overlapDurationSec: overlap.durationSec,
    };
  };

  const candidates: OffsetCandidateScore[] = [];
  for (
    let offset = options.minOffsetSec;
    offset <= options.maxOffsetSec + 1e-9;
    offset += coarseStepSec
  ) {
    const rounded = Math.round(offset * 1e6) / 1e6;
    const res = scoreOffset(rounded);
    if (res.matchedPairs > 0 && Number.isFinite(res.medianDisagreementM)) {
      candidates.push({
        offsetSec: rounded,
        medianDisagreementM: res.medianDisagreementM,
        overlapPairs: res.matchedPairs,
      });
    }
  }

  if (!candidates.length) {
    return {
      status: "rejected",
      suggestedOffsetSec: null,
      medianDisagreementM: null,
      overlapDurationSec: 0,
      matchedPairs: 0,
      rejectionReasons: ["non_overlap"],
      provenance: "unavailable",
      candidates: [],
    };
  }

  let bestCoarse = candidates[0];
  for (const c of candidates) {
    if (c.medianDisagreementM < bestCoarse.medianDisagreementM) {
      bestCoarse = c;
    }
  }

  // Local fine refinement around bestCoarse within ±coarseStepSec.
  let bestOffset = bestCoarse.offsetSec;
  let bestRes = scoreOffset(bestOffset);
  const fineStep = Math.max(0.002, coarseStepSec / 25);
  for (
    let offset = Math.max(options.minOffsetSec, bestCoarse.offsetSec - coarseStepSec);
    offset <= Math.min(options.maxOffsetSec, bestCoarse.offsetSec + coarseStepSec) + 1e-9;
    offset += fineStep
  ) {
    const rounded = Math.round(offset * 1e6) / 1e6;
    const res = scoreOffset(rounded);
    if (
      res.matchedPairs >= Math.min(minMatchedPairs, bestRes.matchedPairs) &&
      res.medianDisagreementM < bestRes.medianDisagreementM
    ) {
      bestOffset = rounded;
      bestRes = res;
    }
  }

  const rejectionReasons: string[] = [];
  if (bestRes.overlapDurationSec < minOverlapSec) {
    rejectionReasons.push("non_overlap");
  }
  if (bestRes.matchedPairs < minMatchedPairs) {
    rejectionReasons.push("insufficient_matched_pairs");
  }
  if (bestRes.medianDisagreementM > maxDisagreementM) {
    rejectionReasons.push("high_disagreement");
  }

  // Sharpness / unambiguity check: compare against distant candidates (|offset - best| >= 3 * coarseStepSec).
  const distantScores = candidates
    .filter((c) => Math.abs(c.offsetSec - bestOffset) >= 3 * coarseStepSec)
    .map((c) => c.medianDisagreementM);
  if (distantScores.length >= 2) {
    const distantMedian = median(distantScores);
    const baselineScore = Math.max(bestRes.medianDisagreementM, 1e-3);
    const absoluteGain = distantMedian - bestRes.medianDisagreementM;
    if (
      distantMedian / baselineScore < minSharpnessRatio &&
      absoluteGain < 0.15
    ) {
      rejectionReasons.push("ambiguous_minimum");
    }
  }

  if (rejectionReasons.length > 0) {
    return {
      status: "rejected",
      suggestedOffsetSec: null,
      medianDisagreementM: Number.isFinite(bestRes.medianDisagreementM)
        ? bestRes.medianDisagreementM
        : null,
      overlapDurationSec: bestRes.overlapDurationSec,
      matchedPairs: bestRes.matchedPairs,
      rejectionReasons,
      provenance: "unavailable",
      candidates,
    };
  }

  return {
    status: "qualified",
    suggestedOffsetSec: bestOffset,
    medianDisagreementM: bestRes.medianDisagreementM,
    overlapDurationSec: bestRes.overlapDurationSec,
    matchedPairs: bestRes.matchedPairs,
    rejectionReasons: [],
    provenance: "estimate",
    candidates,
  };
}

function skewRayDistance(
  oA: readonly [number, number, number],
  dA: readonly [number, number, number],
  oB: readonly [number, number, number],
  dB: readonly [number, number, number],
): number {
  const w0x = oA[0] - oB[0];
  const w0y = oA[1] - oB[1];
  const w0z = oA[2] - oB[2];
  const b = dA[0] * dB[0] + dA[1] * dB[1] + dA[2] * dB[2];
  const d = dA[0] * w0x + dA[1] * w0y + dA[2] * w0z;
  const e = dB[0] * w0x + dB[1] * w0y + dB[2] * w0z;
  const denom = 1 - b * b;
  if (denom < 1e-8) return Infinity;
  const s = (b * e - d) / denom;
  const t = (e - b * d) / denom;
  if (s <= 0 || t <= 0) return Infinity;
  const px = oA[0] + s * dA[0] - (oB[0] + t * dB[0]);
  const py = oA[1] + s * dA[1] - (oB[1] + t * dB[1]);
  const pz = oA[2] + s * dA[2] - (oB[2] + t * dB[2]);
  return Math.hypot(px, py, pz);
}
