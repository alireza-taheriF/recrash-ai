import {
  AnalyticKinematicsSummary,
  AnalyticVsNumericalComparison,
  CounterfactualParameters,
  CounterfactualSample,
  GRAVITY_MPS2,
  MotionPhase,
} from "./types";
import { assertValidCounterfactualParameters } from "./validation";

/**
 * Closed-form stopping travel distance at elapsed time `elapsedSec` from start.
 * Compatible with `stop(v, delay, mu, t)` in `src/core/math.ts` when
 * `decelerationCapMps2 === Infinity`.
 */
export function computeAnalyticStopDistance(
  initialSpeedMps: number,
  effectiveCoastDurationSec: number,
  frictionMu: number,
  decelerationCapMps2 = Infinity,
  elapsedSec = Infinity,
): number {
  if (initialSpeedMps <= 0 || elapsedSec <= 0) return 0;
  const coastSec = Math.max(0, effectiveCoastDurationSec);
  const effectiveDecel = Math.min(GRAVITY_MPS2 * frictionMu, decelerationCapMps2);
  if (!(effectiveDecel > 0)) return initialSpeedMps * Math.max(0, elapsedSec);

  const coastElapsed = Math.min(elapsedSec, coastSec);
  const brakingElapsed = Math.min(
    initialSpeedMps / effectiveDecel,
    Math.max(0, elapsedSec - coastSec),
  );
  return (
    initialSpeedMps * coastElapsed +
    initialSpeedMps * brakingElapsed -
    0.5 * effectiveDecel * brakingElapsed * brakingElapsed
  );
}

/**
 * Computes exact closed-form braking onset point, stop point, stop time,
 * and total stopping distance for a planar straight-line counterfactual.
 */
export function computeAnalyticKinematics(
  params: CounterfactualParameters,
): AnalyticKinematicsSummary {
  assertValidCounterfactualParameters(params);

  const v0 = params.initialSpeedMps;
  const frictionDecel = GRAVITY_MPS2 * params.frictionMu;
  const effectiveDecel = Math.min(frictionDecel, params.decelerationCapMps2);

  // Braking engages at brakingTimeSec + reactionDelaySec.
  // If brakingTimeSec + reactionDelaySec <= startTimeSec, braking begins immediately at startTimeSec.
  const rawBrakingOnsetTimeSec = params.brakingTimeSec + params.reactionDelaySec;
  const effectiveCoastDurationSec = Math.max(
    0,
    rawBrakingOnsetTimeSec - params.startTimeSec,
  );
  const brakingOnsetTimeSec = params.startTimeSec + effectiveCoastDurationSec;

  const cosH = Math.cos(params.headingRad);
  const sinH = Math.sin(params.headingRad);

  if (v0 === 0) {
    return Object.freeze({
      effectiveCoastDurationSec: 0,
      effectiveDecelerationMps2: effectiveDecel,
      limitedBy: "zero_speed",
      brakingOnsetTimeSec: params.startTimeSec,
      brakingOnsetPointM: Object.freeze({
        xM: params.initialPositionM.xM,
        yM: params.initialPositionM.yM,
      }),
      coastDistanceM: 0,
      brakingDistanceM: 0,
      totalStopDistanceM: 0,
      stopTimeSec: params.startTimeSec,
      stopPointM: Object.freeze({
        xM: params.initialPositionM.xM,
        yM: params.initialPositionM.yM,
      }),
    });
  }

  const coastDistanceM = v0 * effectiveCoastDurationSec;
  const brakingDurationSec = v0 / effectiveDecel;
  const brakingDistanceM = (v0 * v0) / (2 * effectiveDecel);
  const totalStopDistanceM = coastDistanceM + brakingDistanceM;
  const stopTimeSec = brakingOnsetTimeSec + brakingDurationSec;

  const limitedBy: "friction" | "deceleration_cap" =
    params.decelerationCapMps2 < frictionDecel ? "deceleration_cap" : "friction";

  return Object.freeze({
    effectiveCoastDurationSec,
    effectiveDecelerationMps2: effectiveDecel,
    limitedBy,
    brakingOnsetTimeSec,
    brakingOnsetPointM: Object.freeze({
      xM: params.initialPositionM.xM + coastDistanceM * cosH,
      yM: params.initialPositionM.yM + coastDistanceM * sinH,
    }),
    coastDistanceM,
    brakingDistanceM,
    totalStopDistanceM,
    stopTimeSec,
    stopPointM: Object.freeze({
      xM: params.initialPositionM.xM + totalStopDistanceM * cosH,
      yM: params.initialPositionM.yM + totalStopDistanceM * sinH,
    }),
  });
}

/**
 * Evaluates the exact analytic counterfactual state at any canonical time `tSec >= startTimeSec`.
 */
export function evaluateAnalyticAtTime(
  params: CounterfactualParameters,
  tSec: number,
): CounterfactualSample {
  const analytic = computeAnalyticKinematics(params);
  const elapsedSec = Math.max(0, tSec - params.startTimeSec);
  const cosH = Math.cos(params.headingRad);
  const sinH = Math.sin(params.headingRad);

  if (params.initialSpeedMps === 0) {
    return Object.freeze({
      tSec: params.startTimeSec + elapsedSec,
      elapsedSec,
      xM: params.initialPositionM.xM,
      yM: params.initialPositionM.yM,
      vxMps: 0,
      vyMps: 0,
      speedMps: 0,
      headingRad: params.headingRad,
      distanceTraveledM: 0,
      phase: "stopped",
    });
  }

  const dist = computeAnalyticStopDistance(
    params.initialSpeedMps,
    analytic.effectiveCoastDurationSec,
    params.frictionMu,
    params.decelerationCapMps2,
    elapsedSec,
  );

  let speedMps: number;
  let phase: MotionPhase;
  if (elapsedSec < analytic.effectiveCoastDurationSec) {
    speedMps = params.initialSpeedMps;
    phase = "coasting";
  } else if (tSec < analytic.stopTimeSec) {
    const brakingElapsed = elapsedSec - analytic.effectiveCoastDurationSec;
    speedMps = Math.max(
      0,
      params.initialSpeedMps - analytic.effectiveDecelerationMps2 * brakingElapsed,
    );
    phase = speedMps > 0 ? "braking" : "stopped";
  } else {
    speedMps = 0;
    phase = "stopped";
  }

  return Object.freeze({
    tSec: params.startTimeSec + elapsedSec,
    elapsedSec,
    xM: params.initialPositionM.xM + dist * cosH,
    yM: params.initialPositionM.yM + dist * sinH,
    vxMps: speedMps * cosH,
    vyMps: speedMps * sinH,
    speedMps,
    headingRad: params.headingRad,
    distanceTraveledM: dist,
    phase,
  });
}

/**
 * Deterministic fixed-step numerical integrator (velocity-Verlet / midpoint with
 * exact sub-step boundary splitting at braking onset and full stop).
 *
 * Returns both the sampled trajectory up to `max(params.endTimeSec, analytic.stopTimeSec)`
 * (filtered to `endTimeSec` for playback if desired, while always integrating through stop
 * to verify numerical stop length against the analytic solution).
 */
export function integrateCounterfactualNumerical(
  params: CounterfactualParameters,
): {
  readonly analytic: AnalyticKinematicsSummary;
  readonly samples: readonly CounterfactualSample[];
  readonly numericalComparison: AnalyticVsNumericalComparison;
} {
  const analytic = computeAnalyticKinematics(params);
  const cosH = Math.cos(params.headingRad);
  const sinH = Math.sin(params.headingRad);
  const dt = params.stepSec;
  const aEff = analytic.effectiveDecelerationMps2;
  const t0 = params.startTimeSec;
  const tBrake = analytic.brakingOnsetTimeSec;
  const tStop = analytic.stopTimeSec;
  const integrationEnd = Math.max(params.endTimeSec, tStop);

  // Build deterministic time grid including exact phase boundaries (t0, tBrake, tStop, endTimeSec).
  const rawTimes: number[] = [t0];
  const stepCount = Math.ceil((integrationEnd - t0) / dt);
  for (let i = 1; i <= stepCount; i++) {
    const t = Math.min(integrationEnd, t0 + i * dt);
    rawTimes.push(t);
  }
  if (tBrake >= t0 && tBrake <= integrationEnd) rawTimes.push(tBrake);
  if (tStop >= t0 && tStop <= integrationEnd) rawTimes.push(tStop);
  if (params.endTimeSec >= t0 && params.endTimeSec <= integrationEnd) {
    rawTimes.push(params.endTimeSec);
  }

  rawTimes.sort((a, b) => a - b);

  // Deduplicate timestamps within floating-point epsilon.
  const times: number[] = [];
  for (const t of rawTimes) {
    if (times.length === 0 || t - times[times.length - 1] > 1e-12) {
      times.push(t);
    }
  }

  let s = 0;
  let v = params.initialSpeedMps;
  let numericalStopDistanceM = v === 0 ? 0 : NaN;
  const allSamples: CounterfactualSample[] = [];

  const pushSample = (t: number, dist: number, speed: number) => {
    let phase: MotionPhase;
    if (speed <= 1e-12) {
      phase = "stopped";
    } else if (t < tBrake - 1e-12) {
      phase = "coasting";
    } else {
      phase = "braking";
    }
    const clampedSpeed = phase === "stopped" ? 0 : speed;
    allSamples.push(
      Object.freeze({
        tSec: t,
        elapsedSec: t - t0,
        xM: params.initialPositionM.xM + dist * cosH,
        yM: params.initialPositionM.yM + dist * sinH,
        vxMps: clampedSpeed * cosH,
        vyMps: clampedSpeed * sinH,
        speedMps: clampedSpeed,
        headingRad: params.headingRad,
        distanceTraveledM: dist,
        phase,
      }),
    );
  };

  pushSample(times[0], s, v);

  let executedSteps = 0;
  for (let i = 1; i < times.length; i++) {
    const tPrev = times[i - 1];
    const tCurr = times[i];
    const h = tCurr - tPrev;
    executedSteps++;

    if (v > 0) {
      // Midpoint of interval determines whether deceleration is active on [tPrev, tCurr].
      // Because tBrake and tStop are exact grid knots, each sub-interval has constant acceleration.
      const tMid = 0.5 * (tPrev + tCurr);
      const decel = tMid >= tBrake ? aEff : 0;
      const vNext = Math.max(0, v - decel * h);
      // Trapezoidal / velocity-Verlet position update: exact for constant acceleration.
      s += 0.5 * (v + vNext) * h;
      v = vNext;
      if (v <= 1e-12) {
        v = 0;
        if (Number.isNaN(numericalStopDistanceM)) {
          numericalStopDistanceM = s;
        }
      }
    }

    pushSample(tCurr, s, v);
  }

  if (Number.isNaN(numericalStopDistanceM)) {
    numericalStopDistanceM = s;
  }

  const absoluteErrorM = Math.abs(
    numericalStopDistanceM - analytic.totalStopDistanceM,
  );
  const relativeError =
    analytic.totalStopDistanceM > 0
      ? absoluteErrorM / analytic.totalStopDistanceM
      : absoluteErrorM;

  // Return samples up to params.endTimeSec (always including at least t0).
  const horizonSamples = allSamples.filter(
    (sample) => sample.tSec <= params.endTimeSec + 1e-9,
  );

  return {
    analytic,
    samples: Object.freeze(horizonSamples),
    numericalComparison: Object.freeze({
      analyticStopDistanceM: analytic.totalStopDistanceM,
      numericalStopDistanceM,
      absoluteErrorM,
      relativeError,
      stepSec: dt,
      stepCount: executedSteps,
    }),
  };
}
