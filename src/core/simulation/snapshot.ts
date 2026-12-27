import { hashEvidence } from "./hash";
import {
  CoordinateUnit,
  EvidenceSnapshot,
  EvidenceSnapshotTrack,
  ObservedTrackPoint,
} from "./types";

export interface SnapshotRequest {
  readonly paths: readonly (readonly ObservedTrackPoint[])[];
  readonly unit: CoordinateUnit;
  readonly selectedTrackId: number;
  readonly selectedTimeSec: number;
  readonly maxInterpolationGapSec: number;
  readonly durationSec?: number;
  readonly timeMatchToleranceSec?: number;
}

function deepFreezePoint(pt: ObservedTrackPoint): Readonly<ObservedTrackPoint> {
  return Object.freeze({
    id: pt.id,
    t: pt.t,
    x: pt.x,
    y: pt.y,
    w: pt.w,
    h: pt.h,
    label: pt.label,
    ...(pt.score !== undefined ? { score: pt.score } : {}),
    X: pt.X,
    Y: pt.Y,
    vx: pt.vx,
    vy: pt.vy,
    speed: pt.speed,
    angle: pt.angle,
    acc: pt.acc,
  });
}

/**
 * Creates a deep-frozen immutable snapshot of observed metric tracks at a selected
 * vehicle and time. Rejects uncalibrated pixel-space tracks rather than fabricating meters.
 */
export function createEvidenceSnapshot(
  request: SnapshotRequest,
): EvidenceSnapshot {
  if (request.unit !== "m") {
    throw new Error(
      "Counterfactual simulation requires calibrated road-plane coordinates in meters (unit='m'). Pixel-space tracks cannot be simulated as meters.",
    );
  }

  if (
    !Number.isFinite(request.selectedTimeSec) ||
    request.selectedTimeSec < 0
  ) {
    throw new RangeError("Selected snapshot time must be a finite value >= 0 s.");
  }

  if (
    !Number.isFinite(request.maxInterpolationGapSec) ||
    request.maxInterpolationGapSec <= 0
  ) {
    throw new RangeError(
      "maxInterpolationGapSec must be a finite positive number in seconds.",
    );
  }

  // Deep-clone and sort each track by timestamp without mutating caller inputs.
  const tracks: EvidenceSnapshotTrack[] = request.paths
    .filter((track) => track.length > 0)
    .map((track) => {
      const sorted = [...track]
        .sort((a, b) => a.t - b.t)
        .map((pt) => deepFreezePoint(pt));
      return Object.freeze({
        trackId: sorted[0].id,
        label: sorted[0].label,
        points: Object.freeze(sorted),
      });
    })
    .sort((a, b) => a.trackId - b.trackId);

  const targetTrack = tracks.find(
    (tr) => tr.trackId === request.selectedTrackId,
  );
  if (!targetTrack) {
    throw new Error(
      `Selected track ${request.selectedTrackId} was not found in observed evidence.`,
    );
  }

  const tolerance =
    request.timeMatchToleranceSec ?? Math.max(request.maxInterpolationGapSec, 0.25);

  let bestPoint: ObservedTrackPoint | null = null;
  let bestDt = Infinity;
  for (const pt of targetTrack.points) {
    const dt = Math.abs(pt.t - request.selectedTimeSec);
    if (dt < bestDt) {
      bestDt = dt;
      bestPoint = pt;
    }
  }

  if (!bestPoint || bestDt > tolerance) {
    throw new Error(
      `No observed state for track ${request.selectedTrackId} within ${tolerance} s of t=${request.selectedTimeSec} s.`,
    );
  }

  if (!Number.isFinite(bestPoint.X) || !Number.isFinite(bestPoint.Y)) {
    throw new Error(
      `Selected state for track ${request.selectedTrackId} at t=${bestPoint.t} s has non-finite road-plane coordinates.`,
    );
  }

  const maxObservedTime = tracks.reduce((maxT, tr) => {
    const last = tr.points[tr.points.length - 1];
    return last ? Math.max(maxT, last.t) : maxT;
  }, bestPoint.t);

  const durationSec =
    request.durationSec !== undefined && Number.isFinite(request.durationSec)
      ? Math.max(request.durationSec, maxObservedTime)
      : maxObservedTime;

  const evidenceHashSha256 = hashEvidence(tracks);

  return Object.freeze({
    schemaVersion: "1.0" as const,
    provenance: "observed_evidence" as const,
    unit: "m" as const,
    coordinateFrame: "road_plane_meters" as const,
    evidenceHashSha256,
    maxInterpolationGapSec: request.maxInterpolationGapSec,
    durationSec,
    tracks: Object.freeze(tracks),
    selectedTrackId: targetTrack.trackId,
    selectedTimeSec: bestPoint.t,
    selectedState: bestPoint,
  });
}

/**
 * Re-hashes the snapshot's observed tracks and verifies byte-level immutability
 * against the hash captured at snapshot creation.
 */
export function verifySnapshotIntegrity(snapshot: EvidenceSnapshot): {
  readonly expectedHash: string;
  readonly actualHash: string;
  readonly intact: boolean;
} {
  const actualHash = hashEvidence(snapshot.tracks);
  return {
    expectedHash: snapshot.evidenceHashSha256,
    actualHash,
    intact: actualHash === snapshot.evidenceHashSha256,
  };
}
