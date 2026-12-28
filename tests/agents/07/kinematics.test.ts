import { describe, expect, it } from "vitest";
import { stop as legacyStop } from "../../../src/core/math";
import {
  computeAnalyticKinematics,
  computeAnalyticStopDistance,
  CounterfactualParameters,
  DEFAULT_VEHICLE_DIMENSIONS,
  evaluateAnalyticAtTime,
  FRICTION_BOUNDS,
  GRAVITY_MPS2,
  integrateCounterfactualNumerical,
  validateCounterfactualParameters,
} from "../../../src/core/simulation";

function makeParams(
  overrides?: Partial<CounterfactualParameters>,
): CounterfactualParameters {
  return {
    startTimeSec: 1.0,
    initialSpeedMps: 12.0,
    brakingTimeSec: 1.0,
    reactionDelaySec: 0.8,
    frictionMu: 0.65,
    decelerationCapMps2: Infinity,
    dimensions: { ...DEFAULT_VEHICLE_DIMENSIONS },
    initialPositionM: { xM: -10, yM: 2 },
    headingRad: 0,
    endTimeSec: 8.0,
    stepSec: 0.01,
    ...overrides,
  };
}

describe("07 · Counterfactual kinematics: analytic vs numerical agreement", () => {
  it("matches analytic stop length and numerical integration within 1e-6 m across parameter regimes", () => {
    const cases: Partial<CounterfactualParameters>[] = [
      { initialSpeedMps: 5, reactionDelaySec: 0, frictionMu: 0.8 },
      { initialSpeedMps: 15, reactionDelaySec: 0.75, frictionMu: 0.65 },
      { initialSpeedMps: 25, reactionDelaySec: 1.2, frictionMu: 0.35 },
      {
        initialSpeedMps: 18,
        brakingTimeSec: 1.4,
        reactionDelaySec: 0.5,
        frictionMu: 0.9,
        decelerationCapMps2: 4.5,
      },
      {
        initialSpeedMps: 10,
        reactionDelaySec: 0.333,
        frictionMu: 0.55,
        stepSec: 0.02,
      },
    ];

    for (const cfg of cases) {
      const params = makeParams(cfg);
      const { analytic, numericalComparison } =
        integrateCounterfactualNumerical(params);

      expect(numericalComparison.absoluteErrorM).toBeLessThan(1e-6);
      expect(numericalComparison.numericalStopDistanceM).toBeCloseTo(
        analytic.totalStopDistanceM,
        6,
      );
    }
  });

  it("matches src/core/math.ts stop() identically when uncapped and triggered at startTimeSec", () => {
    const v = 14.5;
    const delay = 0.65;
    const mu = 0.7;
    for (const elapsed of [0, 0.3, 0.65, 1.5, 5.0, Infinity]) {
      expect(
        computeAnalyticStopDistance(v, delay, mu, Infinity, elapsed),
      ).toBeCloseTo(legacyStop(v, delay, mu, elapsed), 10);
    }
  });

  it("handles zero initial speed cleanly without NaN or division by zero", () => {
    const params = makeParams({ initialSpeedMps: 0, reactionDelaySec: 1.2 });
    const { analytic, samples, numericalComparison } =
      integrateCounterfactualNumerical(params);

    expect(analytic.limitedBy).toBe("zero_speed");
    expect(analytic.totalStopDistanceM).toBe(0);
    expect(analytic.stopTimeSec).toBe(params.startTimeSec);
    expect(analytic.stopPointM).toEqual(params.initialPositionM);
    expect(numericalComparison.absoluteErrorM).toBe(0);
    expect(samples.length).toBeGreaterThan(0);
    for (const s of samples) {
      expect(s.speedMps).toBe(0);
      expect(s.phase).toBe("stopped");
      expect(Number.isFinite(s.xM + s.yM)).toBe(true);
    }
  });

  it("enforces friction monotonicity and rejects out-of-bounds friction values", () => {
    const lowMu = computeAnalyticKinematics(makeParams({ frictionMu: 0.3 }));
    const highMu = computeAnalyticKinematics(makeParams({ frictionMu: 0.8 }));
    expect(lowMu.totalStopDistanceM).toBeGreaterThan(highMu.totalStopDistanceM);

    const invalidMus = [
      -0.5,
      0,
      FRICTION_BOUNDS.min - 0.01,
      FRICTION_BOUNDS.max + 0.01,
      NaN,
      Infinity,
    ];
    for (const mu of invalidMus) {
      const check = validateCounterfactualParameters(
        makeParams({ frictionMu: mu }),
      );
      expect(check.valid).toBe(false);
      expect(check.issues.some((i) => i.field === "frictionMu")).toBe(true);
      expect(() =>
        computeAnalyticKinematics(makeParams({ frictionMu: mu })),
      ).toThrow(RangeError);
    }
  });

  it("models delayed braking via both brakingTimeSec and reactionDelaySec", () => {
    const base = computeAnalyticKinematics(
      makeParams({
        startTimeSec: 1.0,
        brakingTimeSec: 1.0,
        reactionDelaySec: 0.5,
        initialSpeedMps: 10,
      }),
    );
    const laterTrigger = computeAnalyticKinematics(
      makeParams({
        startTimeSec: 1.0,
        brakingTimeSec: 1.5,
        reactionDelaySec: 0.5,
        initialSpeedMps: 10,
      }),
    );
    // Shifting brakingTimeSec +0.5 s at 10 m/s adds exactly 5.0 m of coasting distance.
    expect(laterTrigger.effectiveCoastDurationSec).toBeCloseTo(1.0, 10);
    expect(laterTrigger.totalStopDistanceM - base.totalStopDistanceM).toBeCloseTo(
      5.0,
      10,
    );
    expect(laterTrigger.brakingOnsetTimeSec).toBeCloseTo(2.0, 10);

    // Braking already engaged before startTimeSec clamps coast duration to 0.
    const alreadyBraking = computeAnalyticKinematics(
      makeParams({
        startTimeSec: 2.0,
        brakingTimeSec: 1.0,
        reactionDelaySec: 0.5,
        initialSpeedMps: 10,
      }),
    );
    expect(alreadyBraking.effectiveCoastDurationSec).toBe(0);
    expect(alreadyBraking.coastDistanceM).toBe(0);
    expect(alreadyBraking.brakingOnsetTimeSec).toBe(2.0);
  });

  it("clamps effective deceleration to decelerationCapMps2 when below mu*g", () => {
    const mu = 1.0; // mu * g = 9.81 m/s^2
    const cap = 4.0;
    const params = makeParams({
      initialSpeedMps: 12,
      reactionDelaySec: 0,
      frictionMu: mu,
      decelerationCapMps2: cap,
    });
    const analytic = computeAnalyticKinematics(params);
    expect(analytic.limitedBy).toBe("deceleration_cap");
    expect(analytic.effectiveDecelerationMps2).toBeCloseTo(cap, 10);
    // v^2 / (2*a) = 144 / 8 = 18 m
    expect(analytic.totalStopDistanceM).toBeCloseTo(18.0, 10);
    expect(analytic.stopTimeSec).toBeCloseTo(params.startTimeSec + 3.0, 10);

    // When cap > mu*g, friction is the limiting factor.
    const frictionLimited = computeAnalyticKinematics(
      makeParams({ frictionMu: 0.4, decelerationCapMps2: 10.0 }),
    );
    expect(frictionLimited.limitedBy).toBe("friction");
    expect(frictionLimited.effectiveDecelerationMps2).toBeCloseTo(
      0.4 * GRAVITY_MPS2,
      10,
    );
  });

  it("projects braking and stop points accurately for arbitrary 2D position and heading", () => {
    const headingRad = Math.PI / 3; // 60 degrees
    const params = makeParams({
      initialPositionM: { xM: 5, yM: -3 },
      headingRad,
      initialSpeedMps: 10,
      reactionDelaySec: 1.0,
      frictionMu: 0.5,
    });
    const analytic = computeAnalyticKinematics(params);
    const expectedCoast = 10;
    const expectedBrake = 100 / (2 * 0.5 * GRAVITY_MPS2);
    const expectedTotal = expectedCoast + expectedBrake;

    expect(analytic.brakingOnsetPointM.xM).toBeCloseTo(
      5 + expectedCoast * Math.cos(headingRad),
      8,
    );
    expect(analytic.brakingOnsetPointM.yM).toBeCloseTo(
      -3 + expectedCoast * Math.sin(headingRad),
      8,
    );
    expect(analytic.stopPointM.xM).toBeCloseTo(
      5 + expectedTotal * Math.cos(headingRad),
      8,
    );
    expect(analytic.stopPointM.yM).toBeCloseTo(
      -3 + expectedTotal * Math.sin(headingRad),
      8,
    );

    const sampleAtStop = evaluateAnalyticAtTime(params, analytic.stopTimeSec + 1);
    expect(sampleAtStop.speedMps).toBe(0);
    expect(sampleAtStop.xM).toBeCloseTo(analytic.stopPointM.xM, 8);
    expect(sampleAtStop.yM).toBeCloseTo(analytic.stopPointM.yM, 8);
  });
});
