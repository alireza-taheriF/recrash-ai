import { describe, expect, it } from "vitest";
import { extractTrajectoryBundle } from "../../../src/core/trajectories";
import {
  STANDARD_GRAVITY_M_S2,
  analyzePairwiseInteraction,
  attachManualConfirmation,
  convertAcceleration,
  convertDistance,
  convertSpeed,
  createManualConfirmation,
  findClosestApproachLegacy,
  obbDistanceAndOverlap,
  resolveUnitSystemForFrame,
  type OrientedDimensions,
} from "../../../src/core/physics";
import { makeGroundBox, syntheticProjector } from "./fixtures";

const SEDAN: OrientedDimensions = {
  lengthM: 4.4,
  widthM: 1.8,
  provenance: "assumed_dimension",
  sourceLabel: "Test sedan",
};

describe("05 physics · units, near misses, parallel motion, stationary targets, TTC, overlap, and manual confirmation", () => {
  it("converts accurately among SI, feet, km/h, mph, and g while blocking pixel-to-meter fabrication", () => {
    expect(convertDistance(30.48, "m", "ft")).toBeCloseTo(100, 10);
    expect(convertDistance(100, "ft", "m")).toBeCloseTo(30.48, 10);

    expect(convertSpeed(10, "m/s", "km/h")).toBeCloseTo(36, 10);
    expect(convertSpeed(36, "km/h", "m/s")).toBeCloseTo(10, 10);
    expect(convertSpeed(60, "mph", "m/s")).toBeCloseTo(26.8224, 6);
    expect(convertSpeed(60, "mph", "km/h")).toBeCloseTo(96.56064, 6);
    expect(convertSpeed(26.8224, "m/s", "mph")).toBeCloseTo(60, 6);

    expect(convertAcceleration(STANDARD_GRAVITY_M_S2, "m/s2", "g")).toBeCloseTo(
      1.0,
      10,
    );
    expect(convertAcceleration(1.0, "g", "ft/s2")).toBeCloseTo(
      32.1740485564,
      6,
    );

    // Pixel space must never be converted to meters or feet.
    expect(convertDistance(120, "px", "m")).toBeNaN();
    expect(convertDistance(120, "px", "ft")).toBeNaN();
    expect(convertSpeed(50, "px/s", "mph")).toBeNaN();
    expect(convertAcceleration(10, "px/s2", "m/s2")).toBeNaN();
    expect(
      resolveUnitSystemForFrame("imperial", "image_pixels").system,
    ).toBe("pixels");
  });

  it("handles near misses with accurate closest approach, no overlap intervals, and non-finite conditional TTC", () => {
    const proj = syntheticProjector();
    // Vehicle A moves east along y = 0 at 8 m/s (passes x=0 at t=1.0 s).
    // Vehicle B moves north along x = 0 at 8 m/s (passes y=0 at t=1.7 s).
    // At closest approach (t = 1.35 s), A is at (2.8, 0) and B is at (0, -2.8) => d = sqrt(2)*2.8 = 3.9598 m.
    // Wait: both pass (0,0) with 0.7 s offset, minimum center distance = 5.6 / sqrt(2) = 3.96 m,
    // which keeps 4.4 x 1.8 m oriented footprints separated. Let's use 1.0 s offset so separation is unmistakably clear.
    const times = Array.from({ length: 21 }, (_, i) => i * 0.1);
    const rowsA = times.map((t) => makeGroundBox(1, t, -8 + 8 * t, 0));
    const rowsB = times.map((t) => makeGroundBox(2, t, 0, -16 + 8 * t));

    const bundleA = extractTrajectoryBundle(rowsA, proj, { maxGapS: 0.16 });
    const bundleB = extractTrajectoryBundle(rowsB, proj, { maxGapS: 0.16 });
    const interaction = analyzePairwiseInteraction(
      bundleA.polynomial,
      bundleB.polynomial,
      { dimensionsA: SEDAN, dimensionsB: SEDAN },
    );

    // Analytic closest approach: r(t) = (8 - 8t, -16 + 8t), minimizes at t = 1.5 s, d = sqrt(16 + 16) = 5.65685 m.
    expect(interaction.closestApproach).not.toBeNull();
    expect(interaction.closestApproach!.discreteTimeS).toBeCloseTo(1.5, 4);
    expect(interaction.closestApproach!.discreteProxyDistance).toBeCloseTo(
      Math.hypot(4, 4),
      4,
    );
    expect(interaction.closestApproach!.relativeSpeedAtClosest).toBeCloseTo(
      Math.hypot(8, 8),
      3,
    );
    expect(interaction.possibleOverlapIntervals).toHaveLength(0);
    expect(interaction.minConditionalTtcS).toBeNaN();
    expect(interaction.alignedSamples[5].conditionalTtc.status).toBe(
      "near_miss_no_intersection",
    );
    expect(interaction.physicalContactConfirmed).toBe(false);
  });

  it("handles parallel motion with zero relative speed and unavailable conditional TTC", () => {
    const proj = syntheticProjector();
    const times = Array.from({ length: 11 }, (_, i) => i * 0.1);
    const rowsA = times.map((t) => makeGroundBox(1, t, -5 + 10 * t, -1.75));
    const rowsB = times.map((t) => makeGroundBox(2, t, -5 + 10 * t, 1.75));

    const bundleA = extractTrajectoryBundle(rowsA, proj, { maxGapS: 0.16 });
    const bundleB = extractTrajectoryBundle(rowsB, proj, { maxGapS: 0.16 });
    const interaction = analyzePairwiseInteraction(
      bundleA.polynomial,
      bundleB.polynomial,
      { dimensionsA: SEDAN, dimensionsB: SEDAN },
    );

    const mid = interaction.alignedSamples[5];
    expect(mid.proxyDistance).toBeCloseTo(3.5, 5);
    expect(mid.surfaceSeparationM).toBeCloseTo(3.5 - SEDAN.widthM, 4);
    expect(mid.relSpeed).toBeCloseTo(0, 5);
    expect(mid.closingSpeed).toBeCloseTo(0, 5);
    expect(mid.conditionalTtc.status).toBe("parallel_or_stationary");
    expect(mid.conditionalTtc.ttcS).toBeNaN();
    expect(interaction.possibleOverlapIntervals).toHaveLength(0);
  });

  it("computes accurate conditional TTC for a vehicle closing on a stationary target and reports possible overlap without confirming contact", () => {
    const proj = syntheticProjector();
    // Vehicle A approaches along +X at 10 m/s from X = -12 to +2.
    // Vehicle B is stationary at X = 0, Y = 0 (oriented along X, fallback heading 0).
    // Bumper-to-bumper contact starts when X_A = -4.4 m (t = 0.76 s).
    const times = Array.from({ length: 15 }, (_, i) => i * 0.1);
    const rowsA = times.map((t) => makeGroundBox(1, t, -12 + 10 * t, 0));
    const rowsB = times.map((t) => makeGroundBox(2, t, 0, 0));

    const bundleA = extractTrajectoryBundle(rowsA, proj, { maxGapS: 0.16 });
    const bundleB = extractTrajectoryBundle(rowsB, proj, { maxGapS: 0.16 });
    const interaction = analyzePairwiseInteraction(
      bundleA.polynomial,
      bundleB.polynomial,
      { dimensionsA: SEDAN, dimensionsB: SEDAN },
    );

    // At t = 0.2 s, X_A = -10 m, distance between centers = 10 m, surface gap = 10 - 4.4 = 5.6 m.
    // Closing speed = 10 m/s => exact conditional TTC = 0.56 s.
    const at02 = interaction.alignedSamples[2];
    expect(at02.t).toBeCloseTo(0.2, 6);
    expect(at02.closingSpeed).toBeCloseTo(10, 3);
    expect(at02.conditionalTtc.status).toBe("finite_conditional");
    expect(at02.conditionalTtc.ttcS).toBeCloseTo(0.56, 2);

    // Oriented footprint overlap occurs around t = 0.8..1.2 s, but MUST remain unconfirmed.
    expect(interaction.possibleOverlapIntervals.length).toBeGreaterThan(0);
    const interval = interaction.possibleOverlapIntervals[0];
    expect(interval.contactStatus).toBe("possible_overlap_unconfirmed");
    expect(interval.physicalContactAsserted).toBe(false);
    expect(interaction.physicalContactConfirmed).toBe(false);

    // Explicit manual confirmation updates status without erasing computed intervals.
    const confirmed = attachManualConfirmation(
      interaction,
      createManualConfirmation({
        trackAId: 1,
        trackBId: 2,
        status: "confirmed_contact",
        evidenceBasis: "visual_inspection",
        note: "Bumper deformation observed in frame at 0.8 s.",
        confirmedTimeS: 0.8,
      }),
    );
    expect(confirmed.physicalContactConfirmed).toBe(true);
    expect(confirmed.manualConfirmation?.provenance).toBe("manual_confirmation");
    expect(confirmed.possibleOverlapIntervals).toHaveLength(
      interaction.possibleOverlapIntervals.length,
    );

    const rejected = attachManualConfirmation(
      interaction,
      createManualConfirmation({
        trackAId: 1,
        trackBId: 2,
        status: "confirmed_no_contact",
        evidenceBasis: "multi_view",
        note: "Alternate angle confirms clearance.",
      }),
    );
    expect(rejected.physicalContactConfirmed).toBe(false);
  });

  it("never asserts physical contact from 2D image-box overlap alone", () => {
    const proj = syntheticProjector();
    // Place two vehicles 7 m apart in ground space (no OBB overlap), but give them oversized
    // 2D image bounding boxes that overlap heavily in pixel coordinates.
    const times = [0.0, 0.1, 0.2, 0.3, 0.4];
    const rowsA = times.map((t) =>
      makeGroundBox(1, t, -3.5, 0, { w: 140, h: 90 }),
    );
    const rowsB = times.map((t) =>
      makeGroundBox(2, t, 3.5, 0, { w: 140, h: 90 }),
    );

    const bundleA = extractTrajectoryBundle(rowsA, proj, { maxGapS: 0.16 });
    const bundleB = extractTrajectoryBundle(rowsB, proj, { maxGapS: 0.16 });
    const interaction = analyzePairwiseInteraction(
      bundleA.polynomial,
      bundleB.polynomial,
      { dimensionsA: SEDAN, dimensionsB: SEDAN },
    );

    expect(interaction.imageOverlapFrameCount).toBe(times.length);
    expect(interaction.possibleOverlapIntervals).toHaveLength(0);
    expect(interaction.physicalContactConfirmed).toBe(false);

    // Uncalibrated pixel-space mode also never asserts physical contact or creates metric overlap intervals.
    const pxA = extractTrajectoryBundle(rowsA, null, { maxGapS: 0.16 });
    const pxB = extractTrajectoryBundle(rowsB, null, { maxGapS: 0.16 });
    const pxInteraction = analyzePairwiseInteraction(pxA.raw, pxB.raw);
    expect(pxInteraction.frame).toBe("image_pixels");
    expect(pxInteraction.imageOverlapFrameCount).toBe(times.length);
    expect(pxInteraction.possibleOverlapIntervals).toHaveLength(0);
    expect(pxInteraction.physicalContactConfirmed).toBe(false);
    expect(pxInteraction.alignedSamples[2].conditionalTtc.status).toBe(
      "uncalibrated_unavailable",
    );
  });

  it("validates 2D OBB SAT separation and legacy closest-approach helper", () => {
    const separated = obbDistanceAndOverlap(
      { cx: 0, cy: 0, headingRad: 0, length: 4, width: 2 },
      { cx: 6, cy: 0, headingRad: 0, length: 4, width: 2 },
    );
    expect(separated.overlaps).toBe(false);
    expect(separated.minSeparation).toBeCloseTo(2.0, 8);
    expect(separated.penetrationDepth).toBe(0);

    const overlapping = obbDistanceAndOverlap(
      { cx: 0, cy: 0, headingRad: 0, length: 4, width: 2 },
      { cx: 3, cy: 0, headingRad: 0, length: 4, width: 2 },
    );
    expect(overlapping.overlaps).toBe(true);
    expect(overlapping.minSeparation).toBe(0);
    expect(overlapping.penetrationDepth).toBeCloseTo(1.0, 8);

    const legacy = findClosestApproachLegacy(
      [
        { t: 0, X: 0, Y: 0 },
        { t: 0.1, X: 1, Y: 0 },
      ],
      [
        { t: 0, X: 5, Y: 0 },
        { t: 0.1, X: 2, Y: 0 },
      ],
    );
    expect(legacy).toEqual({ t: 0.1, d: 1 });
  });
});
