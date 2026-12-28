import { describe, expect, it } from "vitest";
import {
  buildPinholeCamera,
  fuseDualCamera,
  suggestTimeOffset,
  triangulateRays,
  type CameraObservation,
  type IdentityMappingEntry,
  type PinholeCameraModel,
} from "../../../src/core/multicamera";
import { buildSyntheticDualViewScenario, lookAtRotation } from "./fixtures";

describe("Agent 14 multi-camera rejection gates", () => {
  it("rejects non-overlapping camera timelines cleanly", () => {
    const scenario = buildSyntheticDualViewScenario({
      trueOffsetSec: 0,
      durationSec: 2.0,
      camBStartShiftWorldSec: 5.0,
    });

    const fusion = fuseDualCamera(
      scenario.camAObservations,
      scenario.camBObservations,
      scenario.rig,
      { offsetSec: 0, source: "manual", provenance: "assumption" },
      scenario.mappings,
    );

    expect(fusion.overlap.hasOverlap).toBe(false);
    expect(fusion.globalRejectionReasons).toContain("non_overlap");
    expect(fusion.summary.acceptedSamples).toBe(0);
    expect(fusion.provenance).toBe("unavailable");
  });

  it("rejects low-baseline dual-camera rigs", () => {
    const scenario = buildSyntheticDualViewScenario({
      camAPosM: [0, -16, 7.5],
      camBPosM: [0.4, -16, 7.5], // 0.4 m baseline < default 1.5 m
      pixelNoiseSigmaPx: 0,
    });

    const fusion = fuseDualCamera(
      scenario.camAObservations,
      scenario.camBObservations,
      scenario.rig,
      { offsetSec: scenario.trueOffsetSec, source: "manual", provenance: "assumption" },
      scenario.mappings,
    );

    expect(fusion.baselineM).toBeCloseTo(0.4, 3);
    expect(fusion.globalRejectionReasons).toContain("low_baseline");
    expect(fusion.summary.acceptedSamples).toBe(0);
  });

  it("rejects unresolved identities and duplicate identity mappings", () => {
    const scenario = buildSyntheticDualViewScenario({ pixelNoiseSigmaPx: 0.2 });

    const mappings: IdentityMappingEntry[] = [
      {
        worldTrackId: "unresolved_track",
        camATrackId: 1,
        camBTrackId: null,
        status: "unresolved",
        provenance: "assumption",
      },
      {
        worldTrackId: "dup_a",
        camATrackId: 2,
        camBTrackId: 22,
        status: "mapped",
        provenance: "assumption",
      },
      {
        worldTrackId: "dup_b",
        camATrackId: 2, // duplicate Camera A track ID
        camBTrackId: 11,
        status: "mapped",
        provenance: "assumption",
      },
    ];

    const fusion = fuseDualCamera(
      scenario.camAObservations,
      scenario.camBObservations,
      scenario.rig,
      { offsetSec: scenario.trueOffsetSec, source: "manual", provenance: "assumption" },
      mappings,
    );

    expect(fusion.summary.acceptedSamples).toBe(0);
    const unresolved = fusion.tracks.find((t) => t.worldTrackId === "unresolved_track")!;
    expect(unresolved.mappingStatus).toBe("unresolved");
    expect(unresolved.rejectionCounts.unresolved_identity).toBeGreaterThan(0);

    const dupA = fusion.tracks.find((t) => t.worldTrackId === "dup_a")!;
    const dupB = fusion.tracks.find((t) => t.worldTrackId === "dup_b")!;
    expect(dupA.mappingStatus).toBe("duplicate_rejected");
    expect(dupB.mappingStatus).toBe("duplicate_rejected");
    expect(dupA.rejectionCounts.duplicate_identity_mapping).toBeGreaterThan(0);
  });

  it("rejects incompatible skew rays from mismatched observations", () => {
    const scenario = buildSyntheticDualViewScenario({ pixelNoiseSigmaPx: 0 });
    // Swap Camera B track mapping so Blue in Cam A is paired with Red in Cam B.
    const swappedMappings: IdentityMappingEntry[] = [
      {
        worldTrackId: "mismatched_pair",
        camATrackId: 1,
        camBTrackId: 22,
        status: "mapped",
        provenance: "assumption",
      },
    ];

    const fusion = fuseDualCamera(
      scenario.camAObservations,
      scenario.camBObservations,
      scenario.rig,
      { offsetSec: scenario.trueOffsetSec, source: "manual", provenance: "assumption" },
      swappedMappings,
    );

    expect(fusion.summary.rejectedSamples).toBeGreaterThanOrEqual(15);
    expect(fusion.summary.rejectionCounts.incompatible_rays ?? 0).toBeGreaterThan(10);
  });

  it("rejects behind-camera cheirality failures and low parallax angles in triangulateRays", () => {
    const camAModel: PinholeCameraModel = {
      cameraId: "camA",
      intrinsics: { fx: 360, fy: 360, cx: 240, cy: 135, widthPx: 480, heightPx: 270 },
      extrinsics: {
        positionM: [-5, 0, 5],
        rotationWorldToCam: lookAtRotation([-5, 0, 5], [0, 20, 0]),
      },
      coordinateFrame: "shared_world_m",
      provenance: "assumption",
    };
    const camBModel: PinholeCameraModel = {
      cameraId: "camB",
      intrinsics: { fx: 360, fy: 360, cx: 240, cy: 135, widthPx: 480, heightPx: 270 },
      extrinsics: {
        positionM: [5, 0, 5],
        rotationWorldToCam: lookAtRotation([5, 0, 5], [0, 20, 0]),
      },
      coordinateFrame: "shared_world_m",
      provenance: "assumption",
    };

    const camA = buildPinholeCamera(camAModel);
    const camB = buildPinholeCamera(camBModel);

    // Diverging rays intersect behind the cameras (cheirality failure).
    const behind = triangulateRays(camA, [40, 135], camB, [440, 135]);
    expect(behind.accepted).toBe(false);
    expect(behind.rejectionReasons).toContain("behind_camera");

    // Very distant point along the viewing axis has tiny parallax angle (< 5 deg).
    const [uFarA, vFarA] = camA.project3D(0, 400, 0);
    const [uFarB, vFarB] = camB.project3D(0, 400, 0);
    const lowParallax = triangulateRays(camA, [uFarA, vFarA], camB, [uFarB, vFarB], {
      minRayAngleDeg: 5,
    });
    expect(lowParallax.accepted).toBe(false);
    expect(lowParallax.rejectionReasons).toContain("low_parallax_angle");
  });

  it("rejects samples falling inside an asynchronous temporal dropout gap", () => {
    const scenario = buildSyntheticDualViewScenario({
      trueOffsetSec: 0.73,
      pixelNoiseSigmaPx: 0,
      dropCamBWindowSec: [1.2, 2.2],
    });

    const fusion = fuseDualCamera(
      scenario.camAObservations,
      scenario.camBObservations,
      scenario.rig,
      { offsetSec: scenario.trueOffsetSec, source: "manual", provenance: "assumption" },
      scenario.mappings,
      { maxAsyncGapSec: 0.25 },
    );

    expect(fusion.summary.rejectionCounts.rejected_gap).toBeGreaterThan(10);
    const gapSample = fusion.tracks[0].samples.find((s) => s.tSec >= 1.4 && s.tSec <= 2.0);
    expect(gapSample).toBeDefined();
    expect(gapSample!.mode).toBe("rejected");
    expect(gapSample!.timeInterpolation).toBe("rejected_gap");
    expect(gapSample!.rejectionReasons).toContain("rejected_gap");
  });

  it("rejects ambiguous offset suggestion when observed targets are stationary", () => {
    const scenario = buildSyntheticDualViewScenario({
      trueOffsetSec: 0.73,
      pixelNoiseSigmaPx: 0,
      stationary: true,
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
      { minOffsetSec: -1.0, maxOffsetSec: 1.5 },
    );

    expect(suggestion.status).toBe("rejected");
    expect(suggestion.suggestedOffsetSec).toBeNull();
    expect(suggestion.rejectionReasons).toContain("ambiguous_minimum");
  });

  it("rejects offset suggestion when fewer than minimum matched pairs exist", () => {
    const scenario = buildSyntheticDualViewScenario({
      trueOffsetSec: 0,
      durationSec: 0.8,
      camAFps: 2.5,
      camBFps: 2.5,
      camBPhaseShiftSec: 0,
    });
    const sparseA: readonly CameraObservation[] = scenario.camAObservations.filter(
      (o) => o.box.id === 1,
    );
    const sparseB: readonly CameraObservation[] = scenario.camBObservations.filter(
      (o) => o.box.id === 11,
    );

    const suggestion = suggestTimeOffset(
      sparseA,
      sparseB,
      [scenario.mappings[0]],
      {
        camAGround: scenario.rig.camA.ground,
        camBGround: scenario.rig.camB.ground,
      },
      { minOffsetSec: -0.5, maxOffsetSec: 0.5, minOverlapSec: 0.5, minMatchedPairs: 6 },
    );
    expect(suggestion.status).toBe("rejected");
    expect(suggestion.rejectionReasons).toContain("insufficient_matched_pairs");
  });
});
