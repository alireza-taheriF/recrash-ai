import { describe, expect, it } from "vitest";
import {
  compareScenarios,
  computeOrientedBoxSeparation,
  createBaselineScenario,
  createEvidenceSnapshot,
  removeScenarioFromLibrary,
  runCounterfactualScenario,
  runSeparateRigidBodyExperiment,
  saveScenarioToLibrary,
} from "../../../src/core/simulation";
import { makeIntersectionFixture, makeLinearTrack } from "./fixtures";

describe("07 · OBB separation, proxy contact, scenario comparison & scientific guardrails", () => {
  it("computes exact OBB edge clearance and proxy overlap for axis-aligned and rotated vehicles", () => {
    // Two 4 m x 2 m cars aligned along X, centers 6 m apart => 2 m nose-to-tail clearance.
    const sep = computeOrientedBoxSeparation(
      { xM: 0, yM: 0, headingRad: 0, lengthM: 4, widthM: 2 },
      { xM: 6, yM: 0, headingRad: 0, lengthM: 4, widthM: 2 },
    );
    expect(sep.proxyContact).toBe(false);
    expect(sep.centerDistanceM).toBeCloseTo(6, 8);
    expect(sep.edgeClearanceM).toBeCloseTo(2, 8);

    // Overlapping perpendicular boxes at origin.
    const overlap = computeOrientedBoxSeparation(
      { xM: 0, yM: 0, headingRad: 0, lengthM: 4.4, widthM: 1.84 },
      { xM: 1.0, yM: 0.5, headingRad: Math.PI / 2, lengthM: 4.4, widthM: 1.84 },
    );
    expect(overlap.proxyContact).toBe(true);
    expect(overlap.edgeClearanceM).toBe(0);
  });

  it("compares saved scenarios and detects when earlier braking avoids proxy overlap", () => {
    const snapshot = createEvidenceSnapshot({
      paths: makeIntersectionFixture(),
      unit: "m",
      selectedTrackId: 1,
      selectedTimeSec: 0.2,
      maxInterpolationGapSec: 0.155,
      durationSec: 4.0,
    });

    // Baseline: delayed reaction (1.6 s) => vehicle 1 still enters intersection at t=2.0 s -> proxy overlap.
    const baseline = createBaselineScenario(snapshot, "base", "Delayed reaction", {
      reactionDelaySec: 1.6,
      frictionMu: 0.65,
    });

    // Earlier reaction (0.2 s) with stronger friction (0.85) => stops well before intersection.
    const earlierBrake = createBaselineScenario(
      snapshot,
      "early",
      "Earlier braking",
      {
        reactionDelaySec: 0.2,
        frictionMu: 0.85,
      },
    );

    let library = saveScenarioToLibrary([], baseline);
    library = saveScenarioToLibrary(library, earlierBrake);
    expect(library).toHaveLength(2);

    const resBase = runCounterfactualScenario(snapshot, baseline);
    const resEarly = runCounterfactualScenario(snapshot, earlierBrake);

    expect(resBase.closestInteraction?.proxyContact).toBe(true);
    expect(resBase.closestInteraction?.firstContactTimeSec).not.toBeNull();
    expect(resEarly.closestInteraction?.proxyContact).toBe(false);
    expect(resEarly.closestInteraction?.minEdgeClearanceM).toBeGreaterThan(2.0);

    const comparison = compareScenarios(resBase, [resBase, resEarly]);
    expect(comparison[0].contactOutcomeVsBaseline).toBe("both_contact");
    expect(comparison[1].contactOutcomeVsBaseline).toBe("contact_avoided");
    expect(comparison[1].deltaStopDistanceM).toBeLessThan(0);

    library = removeScenarioFromLibrary(library, "early");
    expect(library).toHaveLength(1);
    expect(library[0].id).toBe("base");
  });

  it("does not interpolate other vehicles across missing-data gaps", () => {
    const track1 = makeLinearTrack({
      id: 1,
      startTimeSec: 0,
      endTimeSec: 4,
      dtSec: 0.1,
      x0M: -20,
      y0M: 0,
      vxMps: 10,
      vyMps: 0,
    });
    // Track 2 has a large gap from t=1.2 s to t=2.8 s (covering the t=2.0 s crossing!).
    const track2WithGap = makeLinearTrack({
      id: 2,
      startTimeSec: 0,
      endTimeSec: 4,
      dtSec: 0.1,
      x0M: 0,
      y0M: -20,
      vxMps: 0,
      vyMps: 10,
      skipWindow: [1.2, 2.8],
    });

    const snapshot = createEvidenceSnapshot({
      paths: [track1, track2WithGap],
      unit: "m",
      selectedTrackId: 1,
      selectedTimeSec: 0.2,
      maxInterpolationGapSec: 0.155,
      durationSec: 4.0,
    });

    const scenario = createBaselineScenario(snapshot, "gap-test", "Gap test", {
      reactionDelaySec: 2.5,
    });
    const result = runCounterfactualScenario(snapshot, scenario);

    const inter = result.interactions[0];
    expect(inter.skippedGapSampleCount).toBeGreaterThan(0);
    // Because track 2 was unobserved during [1.2, 2.8], proxy contact must NOT be fabricated.
    expect(inter.proxyContact).toBe(false);
  });

  it("keeps Rapier rigid-body experiments isolated and explicitly unavailable when uninstalled", () => {
    const exp = runSeparateRigidBodyExperiment({
      experimentId: "exp-01",
      description: "Test rigid-body contract",
      stepSec: 0.01,
      durationSec: 2.0,
      vehicles: [
        {
          trackId: 1,
          initialPositionM: { xM: 0, yM: 0 },
          headingRad: 0,
          initialSpeedMps: 10,
          dimensions: { lengthM: 4.4, widthM: 1.84 },
          assumedMassKg: 1500,
          assumedRestitution: 0.2,
        },
      ],
    });

    expect(exp.status).toBe("unavailable_optional_dependency");
    expect(exp.provenance).toBe("unavailable");
    expect(exp.disclaimer).toMatch(/Never use rigid-body experiments to infer/i);
  });

  it("never presents force, injury, or blame conclusions in counterfactual outputs", () => {
    const snapshot = createEvidenceSnapshot({
      paths: makeIntersectionFixture(),
      unit: "m",
      selectedTrackId: 1,
      selectedTimeSec: 0.2,
      maxInterpolationGapSec: 0.155,
      durationSec: 4.0,
    });
    const res = runCounterfactualScenario(
      snapshot,
      createBaselineScenario(snapshot),
    );

    // Strip the explicit negative disclaimer & assumption statements and verify
    // no positive claims of force, injury, liability, or fault appear anywhere.
    const serialized = JSON.stringify({
      provenance: res.provenance,
      analytic: res.analytic,
      numericalComparison: res.numericalComparison,
      interactions: res.interactions.map((i) => ({
        ...i,
        assumptionNote: undefined,
      })),
    });

    expect(serialized).not.toMatch(/\b(force|newton|injury|fatality|blame|fault|liable|negligen)/i);
    expect(res.disclaimer).toMatch(/Does not determine impact force/i);
    expect(res.disclaimer).toMatch(/fault/i);
  });
});
