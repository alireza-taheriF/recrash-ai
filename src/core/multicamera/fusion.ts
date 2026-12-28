import { computeCameraBaselineM, observationAnchorPx } from "./calibration";
import {
  applyTimeOffset,
  computeTemporalOverlap,
  interpolateTrackAnchorAtTime,
} from "./sync";
import { triangulateRays } from "./triangulation";
import type {
  AlignedCameraObservation,
  CalibratedGroundCamera,
  CameraObservation,
  DualCameraFusionResult,
  DualCameraRig,
  FusedSample,
  FusedTrackResult,
  FusionConfig,
  IdentityMappingEntry,
  PositionUncertaintyM,
  RejectionReason,
  TimeOffsetSpec,
  Vec2,
} from "./types";

const rms = (values: readonly number[]): number | null =>
  values.length
    ? Math.sqrt(values.reduce((s, v) => s + v * v, 0) / values.length)
    : null;

const mean = (values: readonly number[]): number | null =>
  values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;

function groundJacobianVariance(
  cam: CalibratedGroundCamera,
  uv: Vec2,
  pixelSigmaPx: number,
): { varX: number; varY: number } | null {
  const h = 0.5;
  const [xUp, yUp] = cam.project(uv[0] + h, uv[1]);
  const [xUm, yUm] = cam.project(uv[0] - h, uv[1]);
  const [xVp, yVp] = cam.project(uv[0], uv[1] + h);
  const [xVm, yVm] = cam.project(uv[0], uv[1] - h);
  if (![xUp, yUp, xUm, yUm, xVp, yVp, xVm, yVm].every(Number.isFinite)) {
    return null;
  }
  const dxdu = (xUp - xUm) / (2 * h);
  const dxdv = (xVp - xVm) / (2 * h);
  const dydu = (yUp - yUm) / (2 * h);
  const dydv = (yVp - yVm) / (2 * h);
  const s2 = pixelSigmaPx * pixelSigmaPx;
  const fitFloor2 = cam.diagnostics.rmseM * cam.diagnostics.rmseM;
  return {
    varX: Math.max(1e-8, s2 * (dxdu * dxdu + dxdv * dxdv) + 0.5 * fitFloor2),
    varY: Math.max(1e-8, s2 * (dydu * dydu + dydv * dydv) + 0.5 * fitFloor2),
  };
}

function fuseGroundPlaneSample(
  camA: CalibratedGroundCamera,
  uvA: Vec2,
  camB: CalibratedGroundCamera,
  uvB: Vec2,
  maxDisagreementM: number,
  pixelSigmaPx: number,
): {
  accepted: boolean;
  positionM: [number, number, number] | null;
  disagreementM: number | null;
  uncertaintyM: PositionUncertaintyM | null;
  reprojectionErrorPx: { camA: number | null; camB: number | null };
  rejectionReasons: RejectionReason[];
} {
  const [xA, yA] = camA.project(uvA[0], uvA[1]);
  const [xB, yB] = camB.project(uvB[0], uvB[1]);
  if (![xA, yA, xB, yB].every(Number.isFinite)) {
    return {
      accepted: false,
      positionM: null,
      disagreementM: null,
      uncertaintyM: null,
      reprojectionErrorPx: { camA: null, camB: null },
      rejectionReasons: ["invalid_projection"],
    };
  }

  const disagreementM = Math.hypot(xA - xB, yA - yB);
  const varA = groundJacobianVariance(camA, uvA, pixelSigmaPx);
  const varB = groundJacobianVariance(camB, uvB, pixelSigmaPx);
  if (!varA || !varB) {
    return {
      accepted: false,
      positionM: null,
      disagreementM,
      uncertaintyM: null,
      reprojectionErrorPx: { camA: null, camB: null },
      rejectionReasons: ["invalid_projection"],
    };
  }

  // Inverse-variance weighted fusion on X and Y independently.
  const wAx = 1 / varA.varX;
  const wBx = 1 / varB.varX;
  const wAy = 1 / varA.varY;
  const wBy = 1 / varB.varY;
  const xFused = (wAx * xA + wBx * xB) / (wAx + wBx);
  const yFused = (wAy * yA + wBy * yB) / (wAy + wBy);

  const [bAu, bAv] = camA.backProject(xFused, yFused);
  const [bBu, bBv] = camB.backProject(xFused, yFused);
  const reprojA = Number.isFinite(bAu + bAv)
    ? Math.hypot(bAu - uvA[0], bAv - uvA[1])
    : null;
  const reprojB = Number.isFinite(bBu + bBv)
    ? Math.hypot(bBu - uvB[0], bBv - uvB[1])
    : null;

  if (disagreementM > maxDisagreementM) {
    return {
      accepted: false,
      positionM: null,
      disagreementM,
      uncertaintyM: null,
      reprojectionErrorPx: { camA: reprojA, camB: reprojB },
      rejectionReasons: ["high_disagreement"],
    };
  }

  const sigmaX = Math.sqrt(1 / (wAx + wBx));
  const sigmaY = Math.sqrt(1 / (wAy + wBy));
  // Chi-squared 2-DOF 95% quantile = 5.9915.
  const radius95M = Math.sqrt(5.9915 / 2) * Math.hypot(sigmaX, sigmaY);

  return {
    accepted: true,
    positionM: [xFused, yFused, 0],
    disagreementM,
    uncertaintyM: {
      sigmaX,
      sigmaY,
      sigmaZ: null,
      radius95M,
      assumedPixelSigmaPx: pixelSigmaPx,
    },
    reprojectionErrorPx: { camA: reprojA, camB: reprojB },
    rejectionReasons: [],
  };
}

/**
 * Runs the isolated experimental dual-camera fusion pipeline.
 * - Never mutates input observations.
 * - Never reads ground truth.
 * - Enforces manual identity mapping (rejects unresolved or duplicate mappings).
 * - Rejects non-overlap, low baseline, incompatible rays, and asynchronous gaps.
 */
export function fuseDualCamera(
  camAObs: readonly CameraObservation[],
  camBObs: readonly CameraObservation[],
  rig: DualCameraRig,
  offset: TimeOffsetSpec,
  mappings: readonly IdentityMappingEntry[],
  config: FusionConfig = {},
): DualCameraFusionResult {
  const maxAsyncGapSec = config.maxAsyncGapSec ?? 0.25;
  const exactTimeToleranceSec = config.exactTimeToleranceSec ?? 1e-4;
  const minBaselineM = config.minBaselineM ?? 1.5;
  const minRayAngleDeg = config.minRayAngleDeg ?? 5.0;
  const maxRaySkewM = config.maxRaySkewM ?? 0.75;
  const maxReprojectionPx = config.maxReprojectionPx ?? 6.0;
  const maxGroundDisagreementM = config.maxGroundDisagreementM ?? 1.5;
  const assumedPixelSigmaPx = config.assumedPixelSigmaPx ?? 1.0;

  const overlap = computeTemporalOverlap(camAObs, camBObs, offset.offsetSec);
  const use3D = Boolean(rig.camA.pinhole && rig.camB.pinhole);
  const use2D = !use3D && Boolean(rig.camA.ground && rig.camB.ground);
  const baselineM = use3D
    ? computeCameraBaselineM(rig.camA.pinhole, rig.camB.pinhole)
    : null;

  const globalRejectionReasons: RejectionReason[] = [];
  if (!use3D && !use2D) {
    globalRejectionReasons.push("uncalibrated_camera");
  }
  if (!overlap.hasOverlap || overlap.durationSec <= 0) {
    globalRejectionReasons.push("non_overlap");
  }
  if (use3D && (baselineM === null || baselineM < minBaselineM)) {
    globalRejectionReasons.push("low_baseline");
  }

  // Group immutable observations by track ID.
  const camAByTrack = new Map<number, AlignedCameraObservation[]>();
  for (const o of camAObs) {
    const arr = camAByTrack.get(o.box.id) ?? [];
    arr.push({ ...o, tAlignedSec: o.tLocalSec, appliedOffsetSec: 0 });
    camAByTrack.set(o.box.id, arr);
  }
  for (const arr of camAByTrack.values()) {
    arr.sort((a, b) => a.tAlignedSec - b.tAlignedSec);
  }

  const alignedB = applyTimeOffset(camBObs, offset.offsetSec);
  const camBByTrack = new Map<number, AlignedCameraObservation[]>();
  for (const o of alignedB) {
    const arr = camBByTrack.get(o.box.id) ?? [];
    arr.push(o);
    camBByTrack.set(o.box.id, arr);
  }
  for (const arr of camBByTrack.values()) {
    arr.sort((a, b) => a.tAlignedSec - b.tAlignedSec);
  }

  // Detect duplicate track assignments across mappings.
  const camACounts = new Map<number, number>();
  const camBCounts = new Map<number, number>();
  for (const m of mappings) {
    if (m.status === "mapped" && m.camATrackId !== null && m.camBTrackId !== null) {
      camACounts.set(m.camATrackId, (camACounts.get(m.camATrackId) ?? 0) + 1);
      camBCounts.set(m.camBTrackId, (camBCounts.get(m.camBTrackId) ?? 0) + 1);
    }
  }

  const globalRejectionCounts: Record<string, number> = {};
  const allReprojA: number[] = [];
  const allReprojB: number[] = [];
  const allDisagreements: number[] = [];
  let totalSamples = 0;
  let acceptedSamples = 0;
  let rejectedSamples = 0;

  const tracks: FusedTrackResult[] = mappings.map((entry) => {
    const trackRejectionCounts: Record<string, number> = {};
    const recordReasons = (reasons: readonly RejectionReason[]) => {
      for (const r of reasons) {
        trackRejectionCounts[r] = (trackRejectionCounts[r] ?? 0) + 1;
        globalRejectionCounts[r] = (globalRejectionCounts[r] ?? 0) + 1;
      }
    };

    const isUnresolved =
      entry.status !== "mapped" ||
      entry.camATrackId === null ||
      entry.camBTrackId === null;
    if (isUnresolved) {
      const sample: FusedSample = {
        tSec: overlap.startSec ?? 0,
        worldTrackId: entry.worldTrackId,
        mode: "rejected",
        coordinateFrame: "shared_world_m",
        positionM: null,
        planarAssumption: false,
        disagreementM: null,
        uncertaintyM: null,
        reprojectionErrorPx: { camA: null, camB: null },
        triangulationAngleDeg: null,
        baselineM,
        timeDeltaSec: null,
        timeInterpolation: "rejected_gap",
        rejectionReasons: ["unresolved_identity"],
        provenance: "unavailable",
      };
      recordReasons(["unresolved_identity"]);
      totalSamples += 1;
      rejectedSamples += 1;
      return {
        worldTrackId: entry.worldTrackId,
        camATrackId: entry.camATrackId,
        camBTrackId: entry.camBTrackId,
        mappingStatus: "unresolved",
        samples: [sample],
        acceptedCount: 0,
        rejectedCount: 1,
        rejectionCounts: trackRejectionCounts,
        meanDisagreementM: null,
        maxDisagreementM: null,
        rmseReprojectionPx: { camA: null, camB: null },
        meanUncertaintyRadius95M: null,
      };
    }

    const isDuplicate =
      (camACounts.get(entry.camATrackId!) ?? 0) > 1 ||
      (camBCounts.get(entry.camBTrackId!) ?? 0) > 1;
    if (isDuplicate) {
      const sample: FusedSample = {
        tSec: overlap.startSec ?? 0,
        worldTrackId: entry.worldTrackId,
        mode: "rejected",
        coordinateFrame: "shared_world_m",
        positionM: null,
        planarAssumption: false,
        disagreementM: null,
        uncertaintyM: null,
        reprojectionErrorPx: { camA: null, camB: null },
        triangulationAngleDeg: null,
        baselineM,
        timeDeltaSec: null,
        timeInterpolation: "rejected_gap",
        rejectionReasons: ["duplicate_identity_mapping"],
        provenance: "unavailable",
      };
      recordReasons(["duplicate_identity_mapping"]);
      totalSamples += 1;
      rejectedSamples += 1;
      return {
        worldTrackId: entry.worldTrackId,
        camATrackId: entry.camATrackId,
        camBTrackId: entry.camBTrackId,
        mappingStatus: "duplicate_rejected",
        samples: [sample],
        acceptedCount: 0,
        rejectedCount: 1,
        rejectionCounts: trackRejectionCounts,
        meanDisagreementM: null,
        maxDisagreementM: null,
        rmseReprojectionPx: { camA: null, camB: null },
        meanUncertaintyRadius95M: null,
      };
    }

    const trackA = camAByTrack.get(entry.camATrackId!) ?? [];
    const trackB = camBByTrack.get(entry.camBTrackId!) ?? [];

    if (globalRejectionReasons.length > 0) {
      const sample: FusedSample = {
        tSec: trackA[0]?.tAlignedSec ?? overlap.startSec ?? 0,
        worldTrackId: entry.worldTrackId,
        mode: "rejected",
        coordinateFrame: "shared_world_m",
        positionM: null,
        planarAssumption: false,
        disagreementM: null,
        uncertaintyM: null,
        reprojectionErrorPx: { camA: null, camB: null },
        triangulationAngleDeg: null,
        baselineM,
        timeDeltaSec: null,
        timeInterpolation: "rejected_gap",
        rejectionReasons: [...globalRejectionReasons],
        provenance: "unavailable",
      };
      recordReasons(globalRejectionReasons);
      totalSamples += 1;
      rejectedSamples += 1;
      return {
        worldTrackId: entry.worldTrackId,
        camATrackId: entry.camATrackId,
        camBTrackId: entry.camBTrackId,
        mappingStatus: "mapped",
        samples: [sample],
        acceptedCount: 0,
        rejectedCount: 1,
        rejectionCounts: trackRejectionCounts,
        meanDisagreementM: null,
        maxDisagreementM: null,
        rmseReprojectionPx: { camA: null, camB: null },
        meanUncertaintyRadius95M: null,
      };
    }

    // Evaluate on Camera A's timestamps that lie within the temporal overlap window.
    const samples: FusedSample[] = [];
    const trackDisagreements: number[] = [];
    const trackReprojA: number[] = [];
    const trackReprojB: number[] = [];
    const trackRadii95: number[] = [];
    let trackAccepted = 0;
    let trackRejected = 0;

    for (const obsA of trackA) {
      const tSec = obsA.tAlignedSec;
      if (
        overlap.startSec !== null &&
        overlap.endSec !== null &&
        (tSec < overlap.startSec - exactTimeToleranceSec ||
          tSec > overlap.endSec + exactTimeToleranceSec)
      ) {
        continue;
      }

      const uvA = observationAnchorPx(obsA.box);
      const interpB = interpolateTrackAnchorAtTime(
        trackB,
        tSec,
        maxAsyncGapSec,
        exactTimeToleranceSec,
      );

      if (!interpB) {
        samples.push({
          tSec,
          worldTrackId: entry.worldTrackId,
          mode: "rejected",
          coordinateFrame: "shared_world_m",
          positionM: null,
          planarAssumption: !use3D,
          disagreementM: null,
          uncertaintyM: null,
          reprojectionErrorPx: { camA: null, camB: null },
          triangulationAngleDeg: null,
          baselineM,
          timeDeltaSec: null,
          timeInterpolation: "rejected_gap",
          rejectionReasons: ["rejected_gap"],
          provenance: "unavailable",
        });
        recordReasons(["rejected_gap"]);
        trackRejected += 1;
        totalSamples += 1;
        rejectedSamples += 1;
        continue;
      }

      if (use3D && rig.camA.pinhole && rig.camB.pinhole) {
        const tri = triangulateRays(
          rig.camA.pinhole,
          uvA,
          rig.camB.pinhole,
          interpB.uv,
          {
            minBaselineM,
            minRayAngleDeg,
            maxRaySkewM,
            maxReprojectionPx,
            assumedPixelSigmaPx,
          },
        );
        if (tri.accepted && tri.positionM) {
          samples.push({
            tSec,
            worldTrackId: entry.worldTrackId,
            mode: "triangulated_3d",
            coordinateFrame: "shared_world_m",
            positionM: tri.positionM,
            planarAssumption: false,
            disagreementM: tri.skewDistanceM,
            uncertaintyM: tri.uncertaintyM,
            reprojectionErrorPx: tri.reprojectionErrorPx,
            triangulationAngleDeg: tri.rayAngleDeg,
            baselineM: tri.baselineM,
            timeDeltaSec: interpB.timeDeltaSec,
            timeInterpolation: interpB.interpolation,
            rejectionReasons: [],
            provenance: "estimate",
          });
          if (tri.skewDistanceM !== null) {
            trackDisagreements.push(tri.skewDistanceM);
            allDisagreements.push(tri.skewDistanceM);
          }
          if (tri.reprojectionErrorPx.camA !== null) {
            trackReprojA.push(tri.reprojectionErrorPx.camA);
            allReprojA.push(tri.reprojectionErrorPx.camA);
          }
          if (tri.reprojectionErrorPx.camB !== null) {
            trackReprojB.push(tri.reprojectionErrorPx.camB);
            allReprojB.push(tri.reprojectionErrorPx.camB);
          }
          if (tri.uncertaintyM?.radius95M !== null && tri.uncertaintyM) {
            trackRadii95.push(tri.uncertaintyM.radius95M);
          }
          trackAccepted += 1;
          acceptedSamples += 1;
        } else {
          samples.push({
            tSec,
            worldTrackId: entry.worldTrackId,
            mode: "rejected",
            coordinateFrame: "shared_world_m",
            positionM: null,
            planarAssumption: false,
            disagreementM: tri.skewDistanceM,
            uncertaintyM: null,
            reprojectionErrorPx: tri.reprojectionErrorPx,
            triangulationAngleDeg: tri.rayAngleDeg,
            baselineM: tri.baselineM,
            timeDeltaSec: interpB.timeDeltaSec,
            timeInterpolation: interpB.interpolation,
            rejectionReasons: tri.rejectionReasons,
            provenance: "unavailable",
          });
          recordReasons(tri.rejectionReasons);
          trackRejected += 1;
          rejectedSamples += 1;
        }
        totalSamples += 1;
      } else if (use2D && rig.camA.ground && rig.camB.ground) {
        const gnd = fuseGroundPlaneSample(
          rig.camA.ground,
          uvA,
          rig.camB.ground,
          interpB.uv,
          maxGroundDisagreementM,
          assumedPixelSigmaPx,
        );
        if (gnd.accepted && gnd.positionM) {
          samples.push({
            tSec,
            worldTrackId: entry.worldTrackId,
            mode: "fused_ground_2d",
            coordinateFrame: "shared_world_m",
            positionM: gnd.positionM,
            planarAssumption: true,
            disagreementM: gnd.disagreementM,
            uncertaintyM: gnd.uncertaintyM,
            reprojectionErrorPx: gnd.reprojectionErrorPx,
            triangulationAngleDeg: null,
            baselineM: null,
            timeDeltaSec: interpB.timeDeltaSec,
            timeInterpolation: interpB.interpolation,
            rejectionReasons: [],
            provenance: "estimate",
          });
          if (gnd.disagreementM !== null) {
            trackDisagreements.push(gnd.disagreementM);
            allDisagreements.push(gnd.disagreementM);
          }
          if (gnd.reprojectionErrorPx.camA !== null) {
            trackReprojA.push(gnd.reprojectionErrorPx.camA);
            allReprojA.push(gnd.reprojectionErrorPx.camA);
          }
          if (gnd.reprojectionErrorPx.camB !== null) {
            trackReprojB.push(gnd.reprojectionErrorPx.camB);
            allReprojB.push(gnd.reprojectionErrorPx.camB);
          }
          if (gnd.uncertaintyM?.radius95M !== null && gnd.uncertaintyM) {
            trackRadii95.push(gnd.uncertaintyM.radius95M);
          }
          trackAccepted += 1;
          acceptedSamples += 1;
        } else {
          samples.push({
            tSec,
            worldTrackId: entry.worldTrackId,
            mode: "rejected",
            coordinateFrame: "shared_world_m",
            positionM: null,
            planarAssumption: true,
            disagreementM: gnd.disagreementM,
            uncertaintyM: null,
            reprojectionErrorPx: gnd.reprojectionErrorPx,
            triangulationAngleDeg: null,
            baselineM: null,
            timeDeltaSec: interpB.timeDeltaSec,
            timeInterpolation: interpB.interpolation,
            rejectionReasons: gnd.rejectionReasons,
            provenance: "unavailable",
          });
          recordReasons(gnd.rejectionReasons);
          trackRejected += 1;
          rejectedSamples += 1;
        }
        totalSamples += 1;
      }
    }

    return {
      worldTrackId: entry.worldTrackId,
      camATrackId: entry.camATrackId,
      camBTrackId: entry.camBTrackId,
      mappingStatus: "mapped",
      samples,
      acceptedCount: trackAccepted,
      rejectedCount: trackRejected,
      rejectionCounts: trackRejectionCounts,
      meanDisagreementM: mean(trackDisagreements),
      maxDisagreementM: trackDisagreements.length
        ? Math.max(...trackDisagreements)
        : null,
      rmseReprojectionPx: {
        camA: rms(trackReprojA),
        camB: rms(trackReprojB),
      },
      meanUncertaintyRadius95M: mean(trackRadii95),
    };
  });

  return {
    experimental: true,
    coordinateFrame: "shared_world_m",
    offset,
    overlap,
    baselineM,
    globalRejectionReasons,
    tracks,
    summary: {
      totalSamples,
      acceptedSamples,
      rejectedSamples,
      rejectionCounts: globalRejectionCounts,
      camAReprojectionRmsePx: rms(allReprojA),
      camBReprojectionRmsePx: rms(allReprojB),
      meanDisagreementM: mean(allDisagreements),
    },
    provenance: acceptedSamples > 0 ? "estimate" : "unavailable",
  };
}
