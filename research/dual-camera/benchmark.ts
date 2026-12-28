import {
  calibratePinhole3D,
  computeCameraBaselineM,
  evaluateDualCameraFusion,
  fuseDualCamera,
  suggestTimeOffset,
} from "../../src/core/multicamera";
import { buildSyntheticDualViewScenario } from "../../tests/agents/14/fixtures";

function runScenario(label: string, opts: Parameters<typeof buildSyntheticDualViewScenario>[0]) {
  const scenario = buildSyntheticDualViewScenario(opts);
  const suggestion = suggestTimeOffset(
    scenario.camAObservations,
    scenario.camBObservations,
    scenario.mappings,
    {
      camAGround: scenario.rig.camA.ground,
      camBGround: scenario.rig.camB.ground,
      camAPinhole: scenario.rig.camA.pinhole,
      camBPinhole: scenario.rig.camB.pinhole,
    },
    { minOffsetSec: -1.5, maxOffsetSec: 2.0, coarseStepSec: 0.05 },
  );

  const usedOffset =
    suggestion.status === "qualified" && suggestion.suggestedOffsetSec !== null
      ? {
          offsetSec: suggestion.suggestedOffsetSec,
          source: "qualified_suggestion" as const,
          provenance: "estimate" as const,
        }
      : {
          offsetSec: scenario.trueOffsetSec,
          source: "manual" as const,
          provenance: "assumption" as const,
        };

  const fusion = fuseDualCamera(
    scenario.camAObservations,
    scenario.camBObservations,
    scenario.rig,
    usedOffset,
    scenario.mappings,
    {
      assumedPixelSigmaPx: opts?.pixelNoiseSigmaPx
        ? Math.max(1.0, opts.pixelNoiseSigmaPx * 2)
        : 1.0,
    },
  );

  const evaluation = evaluateDualCameraFusion(fusion, scenario.truthFrames, scenario.rig);

  return {
    label,
    trueOffsetSec: scenario.trueOffsetSec,
    suggestedOffsetSec: suggestion.suggestedOffsetSec,
    offsetErrorSec:
      suggestion.suggestedOffsetSec !== null
        ? Number(Math.abs(suggestion.suggestedOffsetSec - scenario.trueOffsetSec).toFixed(4))
        : null,
    suggestionStatus: suggestion.status,
    baselineM: fusion.baselineM !== null ? Number(fusion.baselineM.toFixed(3)) : null,
    acceptedSamples: fusion.summary.acceptedSamples,
    rejectedSamples: fusion.summary.rejectedSamples,
    matchedTruth: evaluation.matched,
    totalTruthEligible: evaluation.totalTruthEligible,
    error3dMaeM: evaluation.error3dMaeM !== null ? Number(evaluation.error3dMaeM.toFixed(4)) : null,
    error3dRmseM: evaluation.error3dRmseM !== null ? Number(evaluation.error3dRmseM.toFixed(4)) : null,
    errorXyMaeM: evaluation.errorXyMaeM !== null ? Number(evaluation.errorXyMaeM.toFixed(4)) : null,
    errorXyRmseM: evaluation.errorXyRmseM !== null ? Number(evaluation.errorXyRmseM.toFixed(4)) : null,
    errorZMaeM: evaluation.errorZMaeM !== null ? Number(evaluation.errorZMaeM.toFixed(4)) : null,
    errorZRmseM: evaluation.errorZRmseM !== null ? Number(evaluation.errorZRmseM.toFixed(4)) : null,
    reprojectionRmsePx: {
      camA:
        evaluation.reprojectionRmsePx.camA !== null
          ? Number(evaluation.reprojectionRmsePx.camA.toFixed(4))
          : null,
      camB:
        evaluation.reprojectionRmsePx.camB !== null
          ? Number(evaluation.reprojectionRmsePx.camB.toFixed(4))
          : null,
    },
    empiricalCoverage95Pct:
      evaluation.empiricalCoverage95 !== null
        ? Number((evaluation.empiricalCoverage95 * 100).toFixed(1))
        : null,
  };
}

export function runDualCameraBenchmark() {
  const results = [
    runScenario("noiseless_linear_async", {
      trueOffsetSec: 0.73,
      camAFps: 10,
      camBFps: 12.5,
      camBPhaseShiftSec: 0.03,
      pixelNoiseSigmaPx: 0,
      linearMotion: true,
    }),
    runScenario("noisy_curved_async_0.6px", {
      trueOffsetSec: 0.73,
      camAFps: 10,
      camBFps: 12.5,
      camBPhaseShiftSec: 0.03,
      pixelNoiseSigmaPx: 0.6,
    }),
  ];

  const dltScenario = buildSyntheticDualViewScenario({ pixelNoiseSigmaPx: 0 });
  const truePinhole = dltScenario.rig.camA.pinhole!;
  const pts3D: Array<[number, number, number]> = [
    [-8, -6, 0],
    [8, -6, 0],
    [8, 6, 0],
    [-8, 6, 0],
    [-5, -2, 2.2],
    [5, -2, 2.8],
    [4, 4, 3.1],
    [-4, 5, 1.9],
    [0, 0, 1.2],
    [2, -5, 3.5],
  ];
  const cal = calibratePinhole3D(
    "camA",
    pts3D.map(([x, y, z]) => {
      const [u, v] = truePinhole.project3D(x, y, z);
      return [u, v, x, y, z] as const;
    }),
  );
  const dltBaseline = computeCameraBaselineM(cal, dltScenario.rig.camB.pinhole);

  return {
    benchmark: "experimental_dual_camera_synthetic",
    scenarios: results,
    dlt3dCalibration: {
      rmsePx: cal?.diagnostics.rmsePx ?? null,
      recoveredBaselineM: dltBaseline !== null ? Number(dltBaseline.toFixed(4)) : null,
    },
  };
}
