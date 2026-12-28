import { evaluateInteractions } from "./geometry";
import { hashEvidence } from "./hash";
import { integrateCounterfactualNumerical } from "./kinematics";
import { verifySnapshotIntegrity } from "./snapshot";
import {
  ContactOutcomeComparison,
  COUNTERFACTUAL_DISCLAIMER,
  CounterfactualParameters,
  CounterfactualRunResult,
  CounterfactualScenarioConfig,
  DEFAULT_VEHICLE_DIMENSIONS,
  EvidenceSnapshot,
  GRAVITY_MPS2,
  InteractionSummary,
  ScenarioComparisonEntry,
} from "./types";

/**
 * Builds deterministic default counterfactual parameters from an immutable snapshot.
 */
export function createDefaultParametersFromSnapshot(
  snapshot: EvidenceSnapshot,
  overrides?: Partial<CounterfactualParameters>,
): CounterfactualParameters {
  const s = snapshot.selectedState;
  const initialSpeedMps = Number.isFinite(s.speed) ? Math.max(0, s.speed) : 0;
  const headingRad = Number.isFinite(s.angle) ? s.angle : 0;

  return Object.freeze({
    startTimeSec: s.t,
    initialSpeedMps,
    brakingTimeSec: s.t,
    reactionDelaySec: 0.8,
    frictionMu: 0.65,
    decelerationCapMps2: 12.0,
    dimensions: { ...DEFAULT_VEHICLE_DIMENSIONS },
    initialPositionM: { xM: s.X, yM: s.Y },
    headingRad,
    endTimeSec: Math.max(snapshot.durationSec, s.t + 5),
    stepSec: 0.01,
    ...overrides,
  });
}

/**
 * Creates a baseline counterfactual scenario anchored to the snapshotted state.
 */
export function createBaselineScenario(
  snapshot: EvidenceSnapshot,
  id = "baseline",
  name = "Baseline snapshot",
  overrides?: Partial<CounterfactualParameters>,
): CounterfactualScenarioConfig {
  return Object.freeze({
    id,
    name,
    trackId: snapshot.selectedTrackId,
    parameters: createDefaultParametersFromSnapshot(snapshot, overrides),
  });
}

/**
 * Resets a scenario's parameters cleanly back to the snapshotted state so replay
 * is 100% deterministic.
 */
export function resetScenarioToSnapshot(
  snapshot: EvidenceSnapshot,
  id = "baseline",
  name = "Baseline snapshot",
): CounterfactualScenarioConfig {
  return createBaselineScenario(snapshot, id, name);
}

function selectClosestInteraction(
  interactions: readonly InteractionSummary[],
): InteractionSummary | null {
  let best: InteractionSummary | null = null;
  for (const item of interactions) {
    if (item.minEdgeClearanceM === null) continue;
    if (
      !best ||
      best.minEdgeClearanceM === null ||
      item.minEdgeClearanceM < best.minEdgeClearanceM ||
      (item.minEdgeClearanceM === best.minEdgeClearanceM &&
        (item.minCenterDistanceM ?? Infinity) <
          (best.minCenterDistanceM ?? Infinity))
    ) {
      best = item;
    }
  }
  return best;
}

/**
 * Executes a single deterministic counterfactual scenario against an immutable
 * evidence snapshot, verifying evidence SHA-256 integrity before and after execution.
 */
export function runCounterfactualScenario(
  snapshot: EvidenceSnapshot,
  scenario: CounterfactualScenarioConfig,
): CounterfactualRunResult {
  const beforeCheck = verifySnapshotIntegrity(snapshot);
  if (!beforeCheck.intact) {
    throw new Error(
      `Evidence snapshot integrity check failed before simulation (expected ${beforeCheck.expectedHash}, got ${beforeCheck.actualHash}).`,
    );
  }

  const { analytic, samples, numericalComparison } =
    integrateCounterfactualNumerical(scenario.parameters);

  const interactions = evaluateInteractions(
    snapshot,
    scenario.trackId,
    scenario.parameters.dimensions,
    samples,
    scenario.otherVehicleDimensions,
  );

  const closestInteraction = selectClosestInteraction(interactions);

  const afterCheck = verifySnapshotIntegrity(snapshot);
  const evidenceIntact =
    beforeCheck.actualHash === afterCheck.actualHash && afterCheck.intact;

  const assumptions = Object.freeze([
    "Flat road-plane motion along constant heading (no lateral steering or yaw dynamics).",
    `Constant deceleration limited by min(mu * g, deceleration cap) with g = ${GRAVITY_MPS2} m/s^2.`,
    `Vehicle footprint proxy assumed as ${scenario.parameters.dimensions.lengthM.toFixed(2)} m x ${scenario.parameters.dimensions.widthM.toFixed(2)} m.`,
    "Other vehicles follow their observed metric trajectories without interpolating across missing-data gaps.",
    "Counterfactual output is illustrative only; no impact force, deformation, injury, or fault is inferred.",
  ]);

  const resultHashSha256 = hashEvidence({
    scenarioId: scenario.id,
    trackId: scenario.trackId,
    parameters: scenario.parameters,
    evidenceHash: afterCheck.actualHash,
    analytic,
    numericalComparison,
    sampleCount: samples.length,
    firstSample: samples[0] ?? null,
    lastSample: samples[samples.length - 1] ?? null,
    interactions,
  });

  return Object.freeze({
    provenance: "counterfactual_simulation" as const,
    unit: "m" as const,
    coordinateFrame: "road_plane_meters" as const,
    scenario,
    evidenceHashBeforeSha256: beforeCheck.actualHash,
    evidenceHashAfterSha256: afterCheck.actualHash,
    evidenceIntact,
    resultHashSha256,
    analytic,
    numericalComparison,
    samples,
    interactions,
    closestInteraction,
    assumptions,
    disclaimer: COUNTERFACTUAL_DISCLAIMER,
  });
}

function classifyContactOutcome(
  baselineContact: boolean | null,
  candidateContact: boolean | null,
): ContactOutcomeComparison {
  if (baselineContact === null || candidateContact === null) {
    return "unavailable";
  }
  if (baselineContact && !candidateContact) return "contact_avoided";
  if (!baselineContact && candidateContact) return "contact_introduced";
  if (baselineContact && candidateContact) return "both_contact";
  return "no_contact";
}

/**
 * Compares a set of counterfactual run results against a chosen baseline result.
 */
export function compareScenarios(
  baseline: CounterfactualRunResult,
  candidates: readonly CounterfactualRunResult[],
): readonly ScenarioComparisonEntry[] {
  const baseCenter = baseline.closestInteraction?.minCenterDistanceM ?? null;
  const baseClearance = baseline.closestInteraction?.minEdgeClearanceM ?? null;
  const baseContact = baseline.closestInteraction
    ? baseline.closestInteraction.proxyContact
    : null;

  return Object.freeze(
    candidates.map((cand) => {
      const candCenter = cand.closestInteraction?.minCenterDistanceM ?? null;
      const candClearance = cand.closestInteraction?.minEdgeClearanceM ?? null;
      const candContact = cand.closestInteraction
        ? cand.closestInteraction.proxyContact
        : null;

      return Object.freeze({
        scenarioId: cand.scenario.id,
        scenarioName: cand.scenario.name,
        totalStopDistanceM: cand.analytic.totalStopDistanceM,
        deltaStopDistanceM:
          cand.analytic.totalStopDistanceM -
          baseline.analytic.totalStopDistanceM,
        brakingOnsetTimeSec: cand.analytic.brakingOnsetTimeSec,
        stopTimeSec: cand.analytic.stopTimeSec,
        minCenterDistanceM: candCenter,
        deltaMinCenterDistanceM:
          candCenter !== null && baseCenter !== null
            ? candCenter - baseCenter
            : null,
        minEdgeClearanceM: candClearance,
        deltaMinEdgeClearanceM:
          candClearance !== null && baseClearance !== null
            ? candClearance - baseClearance
            : null,
        proxyContact: candContact,
        contactOutcomeVsBaseline: classifyContactOutcome(
          baseContact,
          candContact,
        ),
      });
    }),
  );
}

/**
 * Pure immutable helper to save or update a scenario in a scenario list.
 */
export function saveScenarioToLibrary(
  library: readonly CounterfactualScenarioConfig[],
  scenario: CounterfactualScenarioConfig,
): readonly CounterfactualScenarioConfig[] {
  const existingIdx = library.findIndex((s) => s.id === scenario.id);
  if (existingIdx >= 0) {
    const next = [...library];
    next[existingIdx] = scenario;
    return Object.freeze(next);
  }
  return Object.freeze([...library, scenario]);
}

/**
 * Pure immutable helper to remove a scenario by ID from a scenario list.
 */
export function removeScenarioFromLibrary(
  library: readonly CounterfactualScenarioConfig[],
  scenarioId: string,
): readonly CounterfactualScenarioConfig[] {
  return Object.freeze(library.filter((s) => s.id !== scenarioId));
}
