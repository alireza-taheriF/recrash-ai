import {
  CounterfactualParameters,
  DECELERATION_CAP_BOUNDS,
  DIMENSION_BOUNDS,
  FRICTION_BOUNDS,
  REACTION_DELAY_BOUNDS,
  SPEED_BOUNDS,
  ValidationIssue,
  ValidationResult,
} from "./types";

export interface FrictionPreset {
  readonly id: string;
  readonly label: string;
  readonly frictionMu: number;
  readonly note: string;
}

/**
 * Illustrative reference friction values for counterfactual exploration only.
 * These are assumptions, not site-measured pavement friction.
 */
export const FRICTION_PRESETS: readonly FrictionPreset[] = Object.freeze([
  Object.freeze({
    id: "ice",
    label: "Ice (assumed)",
    frictionMu: 0.15,
    note: "Illustrative low-friction assumption",
  }),
  Object.freeze({
    id: "snow",
    label: "Packed snow (assumed)",
    frictionMu: 0.3,
    note: "Illustrative winter surface assumption",
  }),
  Object.freeze({
    id: "wet",
    label: "Wet asphalt (assumed)",
    frictionMu: 0.45,
    note: "Illustrative wet pavement assumption",
  }),
  Object.freeze({
    id: "dry",
    label: "Dry asphalt (assumed)",
    frictionMu: 0.75,
    note: "Illustrative dry pavement assumption",
  }),
]);

export function validateCounterfactualParameters(
  params: CounterfactualParameters,
): ValidationResult {
  const issues: ValidationIssue[] = [];

  if (!Number.isFinite(params.startTimeSec) || params.startTimeSec < 0) {
    issues.push({
      field: "startTimeSec",
      message: "Start time must be a finite number >= 0 s.",
    });
  }

  if (
    !Number.isFinite(params.endTimeSec) ||
    params.endTimeSec < params.startTimeSec
  ) {
    issues.push({
      field: "endTimeSec",
      message: "End time must be finite and >= start time.",
    });
  }

  if (
    !Number.isFinite(params.initialSpeedMps) ||
    params.initialSpeedMps < SPEED_BOUNDS.min ||
    params.initialSpeedMps > SPEED_BOUNDS.max
  ) {
    issues.push({
      field: "initialSpeedMps",
      message: `Initial speed must be within [${SPEED_BOUNDS.min}, ${SPEED_BOUNDS.max}] m/s.`,
    });
  }

  if (!Number.isFinite(params.brakingTimeSec) || params.brakingTimeSec < 0) {
    issues.push({
      field: "brakingTimeSec",
      message: "Braking time must be a finite number >= 0 s.",
    });
  }

  if (
    !Number.isFinite(params.reactionDelaySec) ||
    params.reactionDelaySec < REACTION_DELAY_BOUNDS.min ||
    params.reactionDelaySec > REACTION_DELAY_BOUNDS.max
  ) {
    issues.push({
      field: "reactionDelaySec",
      message: `Reaction delay must be within [${REACTION_DELAY_BOUNDS.min}, ${REACTION_DELAY_BOUNDS.max}] s.`,
    });
  }

  if (
    !Number.isFinite(params.frictionMu) ||
    params.frictionMu < FRICTION_BOUNDS.min ||
    params.frictionMu > FRICTION_BOUNDS.max
  ) {
    issues.push({
      field: "frictionMu",
      message: `Friction coefficient mu must be within [${FRICTION_BOUNDS.min}, ${FRICTION_BOUNDS.max}].`,
    });
  }

  const cap = params.decelerationCapMps2;
  const validCap =
    cap === Infinity ||
    (Number.isFinite(cap) &&
      cap >= DECELERATION_CAP_BOUNDS.min &&
      cap <= DECELERATION_CAP_BOUNDS.max);
  if (!validCap) {
    issues.push({
      field: "decelerationCapMps2",
      message: `Deceleration cap must be Infinity or within [${DECELERATION_CAP_BOUNDS.min}, ${DECELERATION_CAP_BOUNDS.max}] m/s^2.`,
    });
  }

  if (
    !Number.isFinite(params.dimensions.lengthM) ||
    params.dimensions.lengthM < DIMENSION_BOUNDS.minLengthM ||
    params.dimensions.lengthM > DIMENSION_BOUNDS.maxLengthM
  ) {
    issues.push({
      field: "dimensions.lengthM",
      message: `Vehicle length must be within [${DIMENSION_BOUNDS.minLengthM}, ${DIMENSION_BOUNDS.maxLengthM}] m.`,
    });
  }

  if (
    !Number.isFinite(params.dimensions.widthM) ||
    params.dimensions.widthM < DIMENSION_BOUNDS.minWidthM ||
    params.dimensions.widthM > DIMENSION_BOUNDS.maxWidthM
  ) {
    issues.push({
      field: "dimensions.widthM",
      message: `Vehicle width must be within [${DIMENSION_BOUNDS.minWidthM}, ${DIMENSION_BOUNDS.maxWidthM}] m.`,
    });
  }

  if (
    !Number.isFinite(params.initialPositionM.xM) ||
    !Number.isFinite(params.initialPositionM.yM)
  ) {
    issues.push({
      field: "initialPositionM",
      message: "Initial position (X, Y) must be finite meters.",
    });
  }

  if (!Number.isFinite(params.headingRad)) {
    issues.push({
      field: "headingRad",
      message: "Heading angle must be finite radians.",
    });
  }

  if (
    !Number.isFinite(params.stepSec) ||
    params.stepSec <= 0 ||
    params.stepSec > 0.5
  ) {
    issues.push({
      field: "stepSec",
      message: "Integration step size must be within (0, 0.5] s.",
    });
  }

  return { valid: issues.length === 0, issues };
}

export function assertValidCounterfactualParameters(
  params: CounterfactualParameters,
): void {
  const result = validateCounterfactualParameters(params);
  if (!result.valid) {
    const summary = result.issues
      .map((i) => `${i.field}: ${i.message}`)
      .join("; ");
    throw new RangeError(`Invalid counterfactual parameters: ${summary}`);
  }
}
