/**
 * Core types for counterfactual planar kinematic simulation.
 *
 * Units & coordinate frame:
 * - Time: seconds from media origin (s)
 * - Position & dimensions: calibrated road-plane meters (m)
 * - Speed: meters per second (m/s)
 * - Deceleration / acceleration: meters per second squared (m/s^2)
 * - Heading: radians counter-clockwise from +X axis (rad)
 * - Friction: dimensionless tire-road coefficient (mu)
 *
 * Provenance:
 * - Every simulation output is tagged as "counterfactual_simulation" and
 *   kept strictly separate from observed evidence ("observed_evidence").
 */

export const GRAVITY_MPS2 = 9.81;

export const FRICTION_BOUNDS = Object.freeze({
  min: 0.05,
  max: 1.5,
});

export const DECELERATION_CAP_BOUNDS = Object.freeze({
  min: 0.1,
  max: 25.0,
});

export const SPEED_BOUNDS = Object.freeze({
  min: 0,
  max: 100,
});

export const REACTION_DELAY_BOUNDS = Object.freeze({
  min: 0,
  max: 10,
});

export const DIMENSION_BOUNDS = Object.freeze({
  minLengthM: 0.5,
  maxLengthM: 25.0,
  minWidthM: 0.4,
  maxWidthM: 5.0,
});

export const DEFAULT_VEHICLE_DIMENSIONS: Readonly<VehicleDimensions> =
  Object.freeze({
    lengthM: 4.4,
    widthM: 1.84,
  });

export const COUNTERFACTUAL_DISCLAIMER =
  "Counterfactual kinematic simulation under stated planar assumptions. Does not determine impact force, physical deformation, injury severity, driver intent, or fault.";

export type DataProvenance =
  | "observed_evidence"
  | "counterfactual_simulation"
  | "assumption"
  | "unavailable";

export type CoordinateUnit = "m" | "px";

export interface Vec2M {
  readonly xM: number;
  readonly yM: number;
}

export interface VehicleDimensions {
  readonly lengthM: number;
  readonly widthM: number;
}

/**
 * Minimal track point shape compatible with src/core/math.ts Point.
 */
export interface ObservedTrackPoint {
  readonly id: number;
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly label: string;
  readonly score?: number;
  readonly X: number;
  readonly Y: number;
  readonly vx: number;
  readonly vy: number;
  readonly speed: number;
  readonly angle: number;
  readonly acc: number;
}

export interface EvidenceSnapshotTrack {
  readonly trackId: number;
  readonly label: string;
  readonly points: readonly ObservedTrackPoint[];
}

export interface EvidenceSnapshot {
  readonly schemaVersion: "1.0";
  readonly provenance: "observed_evidence";
  readonly unit: "m";
  readonly coordinateFrame: "road_plane_meters";
  readonly evidenceHashSha256: string;
  readonly maxInterpolationGapSec: number;
  readonly durationSec: number;
  readonly tracks: readonly EvidenceSnapshotTrack[];
  readonly selectedTrackId: number;
  readonly selectedTimeSec: number;
  readonly selectedState: Readonly<ObservedTrackPoint>;
}

export interface CounterfactualParameters {
  /** Branch start time in seconds from media origin. */
  readonly startTimeSec: number;
  /** Initial speed along heading in m/s (>= 0). */
  readonly initialSpeedMps: number;
  /** Time (seconds from media origin) when braking stimulus / trigger occurs. */
  readonly brakingTimeSec: number;
  /** Perception-reaction delay after brakingTimeSec before deceleration begins (s). */
  readonly reactionDelaySec: number;
  /** Assumed tire-road friction coefficient (dimensionless). */
  readonly frictionMu: number;
  /** Mechanical deceleration cap in m/s^2 (Infinity or positive finite value). */
  readonly decelerationCapMps2: number;
  /** Assumed vehicle planar footprint dimensions in meters. */
  readonly dimensions: VehicleDimensions;
  /** Initial ground-plane position in meters at startTimeSec. */
  readonly initialPositionM: Vec2M;
  /** Heading angle in radians in the road-plane coordinate frame. */
  readonly headingRad: number;
  /** Simulation horizon end time in seconds from media origin. */
  readonly endTimeSec: number;
  /** Fixed numerical integration step size in seconds (default 0.01). */
  readonly stepSec: number;
}

export interface CounterfactualScenarioConfig {
  readonly id: string;
  readonly name: string;
  readonly trackId: number;
  readonly parameters: CounterfactualParameters;
  readonly otherVehicleDimensions?: Readonly<Record<number, VehicleDimensions>>;
  readonly notes?: string;
}

export type MotionPhase = "coasting" | "braking" | "stopped";

export interface CounterfactualSample {
  readonly tSec: number;
  readonly elapsedSec: number;
  readonly xM: number;
  readonly yM: number;
  readonly vxMps: number;
  readonly vyMps: number;
  readonly speedMps: number;
  readonly headingRad: number;
  readonly distanceTraveledM: number;
  readonly phase: MotionPhase;
}

export interface AnalyticKinematicsSummary {
  readonly effectiveCoastDurationSec: number;
  readonly effectiveDecelerationMps2: number;
  readonly limitedBy: "friction" | "deceleration_cap" | "zero_speed";
  readonly brakingOnsetTimeSec: number;
  readonly brakingOnsetPointM: Vec2M;
  readonly brakingDistanceM: number;
  readonly coastDistanceM: number;
  readonly totalStopDistanceM: number;
  readonly stopTimeSec: number;
  readonly stopPointM: Vec2M;
}

export interface AnalyticVsNumericalComparison {
  readonly analyticStopDistanceM: number;
  readonly numericalStopDistanceM: number;
  readonly absoluteErrorM: number;
  readonly relativeError: number;
  readonly stepSec: number;
  readonly stepCount: number;
}

export interface OrientedBox2D {
  readonly xM: number;
  readonly yM: number;
  readonly headingRad: number;
  readonly lengthM: number;
  readonly widthM: number;
}

export interface SeparationAtTime {
  readonly tSec: number;
  readonly otherTrackId: number;
  readonly centerDistanceM: number;
  readonly edgeClearanceM: number;
  readonly proxyContact: boolean;
  readonly simulatedPointM: Vec2M;
  readonly otherPointM: Vec2M;
}

export interface InteractionSummary {
  readonly otherTrackId: number;
  readonly comparedSampleCount: number;
  readonly skippedGapSampleCount: number;
  readonly minCenterDistanceM: number | null;
  readonly minCenterDistanceTimeSec: number | null;
  readonly minEdgeClearanceM: number | null;
  readonly minEdgeClearanceTimeSec: number | null;
  readonly minSeparationSegment: {
    readonly simulatedPointM: Vec2M;
    readonly otherPointM: Vec2M;
  } | null;
  readonly proxyContact: boolean;
  readonly firstContactTimeSec: number | null;
  readonly firstContactPointM: Vec2M | null;
  readonly assumptionNote: string;
}

export interface CounterfactualRunResult {
  readonly provenance: "counterfactual_simulation";
  readonly unit: "m";
  readonly coordinateFrame: "road_plane_meters";
  readonly scenario: CounterfactualScenarioConfig;
  readonly evidenceHashBeforeSha256: string;
  readonly evidenceHashAfterSha256: string;
  readonly evidenceIntact: boolean;
  readonly resultHashSha256: string;
  readonly analytic: AnalyticKinematicsSummary;
  readonly numericalComparison: AnalyticVsNumericalComparison;
  readonly samples: readonly CounterfactualSample[];
  readonly interactions: readonly InteractionSummary[];
  readonly closestInteraction: InteractionSummary | null;
  readonly assumptions: readonly string[];
  readonly disclaimer: string;
}

export type ContactOutcomeComparison =
  | "contact_avoided"
  | "contact_introduced"
  | "both_contact"
  | "no_contact"
  | "unavailable";

export interface ScenarioComparisonEntry {
  readonly scenarioId: string;
  readonly scenarioName: string;
  readonly totalStopDistanceM: number;
  readonly deltaStopDistanceM: number;
  readonly brakingOnsetTimeSec: number;
  readonly stopTimeSec: number;
  readonly minCenterDistanceM: number | null;
  readonly deltaMinCenterDistanceM: number | null;
  readonly minEdgeClearanceM: number | null;
  readonly deltaMinEdgeClearanceM: number | null;
  readonly proxyContact: boolean | null;
  readonly contactOutcomeVsBaseline: ContactOutcomeComparison;
}

export interface ValidationIssue {
  readonly field: string;
  readonly message: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
}
