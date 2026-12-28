import { describe, expect, it } from "vitest";
import {
  calibratePinhole3D,
  computeCameraBaselineM,
  evaluateDualCameraFusion,
  fuseDualCamera,
  suggestTimeOffset,
  type DualCameraRig,
} from "../../../src/core/multicamera";
import { buildSyntheticDualViewScenario } from "./fixtures";

describe("Agent 14 multi-camera sync, calibration, triangulation, and evaluation", () => {
  it("recovers a known clock offset from asynchronous dual-view observations without reading truth", () => {
    const scenario = buildSyntheticDualViewScenario({
      trueOffsetSec: 0.73,
      camAFps: 10,
      camBFps: 12.5,
      camBPhaseShiftSec: 0.03,
      pixelNoiseSigmaPx: 0.5,
    });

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
      {
        minOffsetSec: -1.5,
        maxOffsetSec: 2.0,
        coarseStepSec: 0.05,
      },
    );

    expect(suggestion.status).toBe("qualified");
    expect(suggestion.suggestedOffsetSec).not.toBeNull();
    expect(Math.abs(suggestion.suggestedOffsetSec! - scenario.trueOffsetSec)).toBeLessThan(0.05);
    expect(suggestion.medianDisagreementM).not.toBeNull();
    expect(suggestion.medianDisagreementM!).toBeLessThan(0.8);
    expect(suggestion.matchedPairs).toBeGreaterThanOrEqual(40);
    expect(suggestion.rejectionReasons).toEqual([]);
  });

  it("triangulates noiseless asynchronous frames accurately against separate 3D truth", () => {
    const scenario = buildSyntheticDualViewScenario({
      trueOffsetSec: 0.73,
      camAFps: 10,
      camBFps: 12.5,
      camBPhaseShiftSec: 0.03,
      pixelNoiseSigmaPx: 0,
      linearMotion: true,
    });

    const fusion = fuseDualCamera(
      scenario.camAObservations,
      scenario.camBObservations,
      scenario.rig,
      { offsetSec: scenario.trueOffsetSec, source: "manual", provenance: "assumption" },
      scenario.mappings,
    );

    expect(fusion.experimental).toBe(true);
    expect(fusion.globalRejectionReasons).toEqual([]);
    expect(fusion.overlap.hasOverlap).toBe(true);
    expect(fusion.baselineM).toBeGreaterThan(25);
    expect(fusion.summary.acceptedSamples).toBeGreaterThan(60);

    // Every accepted sample in the asynchronous interior uses bracketed_linear interpolation.
    const bracketedCount = fusion.tracks.reduce(
      (acc, tr) => acc + tr.samples.filter((s) => s.timeInterpolation === "bracketed_linear").length,
      0,
    );
    expect(bracketedCount).toBeGreaterThan(50);

    const evalResult = evaluateDualCameraFusion(fusion, scenario.truthFrames, scenario.rig);
    expect(evalResult.matched).toBeGreaterThan(60);
    expect(evalResult.error3dRmseM).not.toBeNull();
    expect(evalResult.error3dRmseM!).toBeLessThan(0.02);
    expect(evalResult.errorZRmseM!).toBeLessThan(0.02);
    expect(evalResult.reprojectionRmsePx.camA!).toBeLessThan(0.1);
    expect(evalResult.reprojectionRmsePx.camB!).toBeLessThan(0.1);
  });

  it("evaluates noisy curved asynchronous dual-view trajectories and produces calibrated 95% uncertainty", () => {
    const scenario = buildSyntheticDualViewScenario({
      trueOffsetSec: 0.73,
      camAFps: 10,
      camBFps: 12.5,
      camBPhaseShiftSec: 0.03,
      pixelNoiseSigmaPx: 0.6,
    });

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
      { minOffsetSec: -1.0, maxOffsetSec: 1.5, coarseStepSec: 0.05 },
    );
    expect(suggestion.status).toBe("qualified");

    const fusion = fuseDualCamera(
      scenario.camAObservations,
      scenario.camBObservations,
      scenario.rig,
      {
        offsetSec: suggestion.suggestedOffsetSec!,
        source: "qualified_suggestion",
        provenance: "estimate",
      },
      scenario.mappings,
      { assumedPixelSigmaPx: 1.5 },
    );

    expect(fusion.summary.acceptedSamples).toBeGreaterThan(55);
    expect(fusion.summary.camAReprojectionRmsePx).not.toBeNull();
    expect(fusion.summary.camBReprojectionRmsePx).not.toBeNull();

    const evalResult = evaluateDualCameraFusion(fusion, scenario.truthFrames, scenario.rig);
    expect(evalResult.error3dRmseM!).toBeLessThan(0.35);
    expect(evalResult.errorXyRmseM!).toBeLessThan(0.32);
    expect(evalResult.errorZRmseM!).toBeLessThan(0.2);
    expect(evalResult.reprojectionRmsePx.camA!).toBeLessThan(1.5);
    expect(evalResult.reprojectionRmsePx.camB!).toBeLessThan(1.5);
    expect(evalResult.empiricalCoverage95).not.toBeNull();
    expect(evalResult.empiricalCoverage95!).toBeGreaterThanOrEqual(0.75);
  });

  it("calibrates a 3D pinhole camera via normalized DLT and recovers camera center", () => {
    const scenario = buildSyntheticDualViewScenario({ pixelNoiseSigmaPx: 0 });
    const truePinhole = scenario.rig.camA.pinhole!;

    const controlPoints3D: Array<[number, number, number]> = [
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
    const refs = controlPoints3D.map(([x, y, z]) => {
      const [u, v] = truePinhole.project3D(x, y, z);
      return [u, v, x, y, z] as const;
    });

    const calibrated = calibratePinhole3D("camA", refs);
    expect(calibrated).not.toBeNull();
    expect(calibrated!.diagnostics.rmsePx!).toBeLessThan(1e-3);

    const cTrue = truePinhole.cameraCenterM;
    const cEst = calibrated!.cameraCenterM;
    const centerErr = Math.hypot(
      cTrue[0] - cEst[0],
      cTrue[1] - cEst[1],
      cTrue[2] - cEst[2],
    );
    expect(centerErr).toBeLessThan(1e-3);

    const baselineM = computeCameraBaselineM(calibrated, scenario.rig.camB.pinhole);
    expect(baselineM).not.toBeNull();
    expect(Math.abs(baselineM! - Math.hypot(26, 2, 0.5))).toBeLessThan(1e-2);
  });

  it("supports 2D shared ground-plane fusion when only planar homographies are available", () => {
    const scenario = buildSyntheticDualViewScenario({
      trueOffsetSec: 0.5,
      pixelNoiseSigmaPx: 0.3,
      linearMotion: true,
    });

    const groundOnlyRig: DualCameraRig = {
      camA: { ground: scenario.rig.camA.ground, pinhole: null },
      camB: { ground: scenario.rig.camB.ground, pinhole: null },
    };

    const fusion = fuseDualCamera(
      scenario.camAObservations,
      scenario.camBObservations,
      groundOnlyRig,
      { offsetSec: 0.5, source: "manual", provenance: "assumption" },
      scenario.mappings,
      { maxGroundDisagreementM: 3.0 },
    );

    expect(fusion.globalRejectionReasons).toEqual([]);
    expect(fusion.summary.acceptedSamples).toBeGreaterThan(50);
    const firstAccepted = fusion.tracks[0].samples.find((s) => s.mode === "fused_ground_2d");
    expect(firstAccepted).toBeDefined();
    expect(firstAccepted!.planarAssumption).toBe(true);
    expect(firstAccepted!.positionM![2]).toBe(0);
    expect(firstAccepted!.uncertaintyM?.sigmaZ).toBeNull();
  });

  it("keeps input observation arrays and boxes strictly immutable", () => {
    const scenario = buildSyntheticDualViewScenario({ pixelNoiseSigmaPx: 0.4 });
    const snapA = JSON.stringify(scenario.camAObservations);
    const snapB = JSON.stringify(scenario.camBObservations);
    const snapMap = JSON.stringify(scenario.mappings);

    suggestTimeOffset(
      scenario.camAObservations,
      scenario.camBObservations,
      scenario.mappings,
      {
        camAGround: scenario.rig.camA.ground,
        camBGround: scenario.rig.camB.ground,
      },
      { minOffsetSec: -1.0, maxOffsetSec: 1.5 },
    );
    fuseDualCamera(
      scenario.camAObservations,
      scenario.camBObservations,
      scenario.rig,
      { offsetSec: scenario.trueOffsetSec, source: "manual", provenance: "assumption" },
      scenario.mappings,
    );

    expect(JSON.stringify(scenario.camAObservations)).toBe(snapA);
    expect(JSON.stringify(scenario.camBObservations)).toBe(snapB);
    expect(JSON.stringify(scenario.mappings)).toBe(snapMap);
  });
});
