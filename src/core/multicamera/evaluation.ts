import type {
  DualCameraEvaluationResult,
  DualCameraFusionResult,
  DualCameraRig,
  DualCameraTruthFrame,
  Vec3,
} from "./types";

const mean = (values: readonly number[]): number | null =>
  values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;

const rms = (values: readonly number[]): number | null =>
  values.length
    ? Math.sqrt(values.reduce((s, v) => s + v * v, 0) / values.length)
    : null;

export interface DualCameraEvalOptions {
  /** Time matching tolerance in seconds when joining fused samples to separate truth (default 0.005 s). */
  readonly timeToleranceSec?: number;
}

/**
 * Post-hoc evaluation joining fused dual-camera estimates against a separate reference truth file.
 * Truth is NEVER read during inference, calibration, synchronization, or fusion.
 */
export function evaluateDualCameraFusion(
  fusion: DualCameraFusionResult,
  truthFrames: readonly DualCameraTruthFrame[],
  rig: DualCameraRig,
  options: DualCameraEvalOptions = {},
): DualCameraEvaluationResult {
  const timeToleranceSec = options.timeToleranceSec ?? 0.005;

  // Build eligible truth index restricted to the active overlap window (if overlap exists).
  const eligible = new Map<string, { tSec: number; worldTrackId: string; positionM: Vec3 }>();
  for (const frame of truthFrames) {
    if (
      fusion.overlap.hasOverlap &&
      fusion.overlap.startSec !== null &&
      fusion.overlap.endSec !== null
    ) {
      if (
        frame.tSec < fusion.overlap.startSec - timeToleranceSec ||
        frame.tSec > fusion.overlap.endSec + timeToleranceSec
      ) {
        continue;
      }
    }
    const tick = Math.round(frame.tSec * 1000);
    for (const ent of frame.entities) {
      if (!ent.positionM.every(Number.isFinite)) continue;
      eligible.set(`${ent.worldTrackId}@${tick}`, {
        tSec: frame.tSec,
        worldTrackId: ent.worldTrackId,
        positionM: ent.positionM,
      });
    }
  }

  const totalTruthEligible = eligible.size;
  const err3d: number[] = [];
  const errXy: number[] = [];
  const errZ: number[] = [];
  const reprojA: number[] = [];
  const reprojB: number[] = [];
  let coveredCount = 0;
  let uncertaintyEvaluated = 0;

  // Index eligible keys by worldTrackId for nearest-timestamp join within tolerance.
  const remainingByTrack = new Map<
    string,
    Array<{ key: string; tSec: number; positionM: Vec3 }>
  >();
  for (const [key, item] of eligible.entries()) {
    const arr = remainingByTrack.get(item.worldTrackId) ?? [];
    arr.push({ key, tSec: item.tSec, positionM: item.positionM });
    remainingByTrack.set(item.worldTrackId, arr);
  }

  for (const track of fusion.tracks) {
    const candidates = remainingByTrack.get(track.worldTrackId);
    if (!candidates?.length) continue;

    for (const sample of track.samples) {
      if (sample.mode === "rejected" || !sample.positionM) continue;
      // Find closest unmatched truth timestamp within timeToleranceSec.
      let bestIdx = -1;
      let bestDt = Infinity;
      for (let i = 0; i < candidates.length; i++) {
        const dt = Math.abs(candidates[i].tSec - sample.tSec);
        if (dt <= timeToleranceSec && dt < bestDt) {
          bestDt = dt;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) continue;
      const [truth] = candidates.splice(bestIdx, 1);
      eligible.delete(truth.key);

      const dx = sample.positionM[0] - truth.positionM[0];
      const dy = sample.positionM[1] - truth.positionM[1];
      const dz = sample.positionM[2] - truth.positionM[2];
      const d3 = Math.hypot(dx, dy, dz);
      const d2 = Math.hypot(dx, dy);
      err3d.push(d3);
      errXy.push(d2);
      errZ.push(Math.abs(dz));

      if (sample.uncertaintyM?.radius95M !== null && sample.uncertaintyM) {
        uncertaintyEvaluated += 1;
        const metricErr = sample.planarAssumption ? d2 : d3;
        if (metricErr <= sample.uncertaintyM.radius95M) {
          coveredCount += 1;
        }
      }

      if (rig.camA.pinhole) {
        const [uEst, vEst] = rig.camA.pinhole.project3D(...sample.positionM);
        const [uTrue, vTrue] = rig.camA.pinhole.project3D(...truth.positionM);
        if (Number.isFinite(uEst + vEst + uTrue + vTrue)) {
          reprojA.push(Math.hypot(uEst - uTrue, vEst - vTrue));
        }
      } else if (rig.camA.ground) {
        const [uEst, vEst] = rig.camA.ground.backProject(
          sample.positionM[0],
          sample.positionM[1],
        );
        const [uTrue, vTrue] = rig.camA.ground.backProject(
          truth.positionM[0],
          truth.positionM[1],
        );
        if (Number.isFinite(uEst + vEst + uTrue + vTrue)) {
          reprojA.push(Math.hypot(uEst - uTrue, vEst - vTrue));
        }
      }

      if (rig.camB.pinhole) {
        const [uEst, vEst] = rig.camB.pinhole.project3D(...sample.positionM);
        const [uTrue, vTrue] = rig.camB.pinhole.project3D(...truth.positionM);
        if (Number.isFinite(uEst + vEst + uTrue + vTrue)) {
          reprojB.push(Math.hypot(uEst - uTrue, vEst - vTrue));
        }
      } else if (rig.camB.ground) {
        const [uEst, vEst] = rig.camB.ground.backProject(
          sample.positionM[0],
          sample.positionM[1],
        );
        const [uTrue, vTrue] = rig.camB.ground.backProject(
          truth.positionM[0],
          truth.positionM[1],
        );
        if (Number.isFinite(uEst + vEst + uTrue + vTrue)) {
          reprojB.push(Math.hypot(uEst - uTrue, vEst - vTrue));
        }
      }
    }
  }

  const matched = err3d.length;
  return {
    experimental: true,
    coordinateFrame: "shared_world_m",
    matched,
    missing: eligible.size,
    rejectedFused: fusion.summary.rejectedSamples,
    totalTruthEligible,
    error3dMaeM: mean(err3d),
    error3dRmseM: rms(err3d),
    errorXyMaeM: mean(errXy),
    errorXyRmseM: rms(errXy),
    errorZMaeM: mean(errZ),
    errorZRmseM: rms(errZ),
    reprojectionMaePx: {
      camA: mean(reprojA),
      camB: mean(reprojB),
    },
    reprojectionRmsePx: {
      camA: rms(reprojA),
      camB: rms(reprojB),
    },
    empiricalCoverage95:
      uncertaintyEvaluated > 0 ? coveredCount / uncertaintyEvaluated : null,
    provenance: matched > 0 ? "estimate" : "unavailable",
  };
}
