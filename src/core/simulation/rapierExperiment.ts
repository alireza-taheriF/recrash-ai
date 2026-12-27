/**
 * Separate documented rigid-body experiment boundary.
 *
 * Per docs/agents/07.md and SCIENTIFIC_ASSUMPTIONS.md:
 * - Rapier is reserved ONLY for separate documented rigid-body experiments.
 * - The primary counterfactual braking/separation solver in `kinematics.ts`
 *   and `geometry.ts` does NOT depend on Rapier and never fabricates contact
 *   forces, deformation, injury severity, or fault.
 * - Because `@dimforge/rapier3d-compat` is not installed in `package.json`
 *   (owned by Integrator 00), this module defines the typed experiment contract
 *   and explicitly reports unavailability rather than stubbing fake rigid-body
 *   dynamics.
 */

import { Vec2M, VehicleDimensions } from "./types";

export type RigidBodyExperimentStatus =
  | "unavailable_optional_dependency"
  | "completed";

export interface RigidBodyVehicleSpec {
  readonly trackId: number;
  readonly initialPositionM: Vec2M;
  readonly headingRad: number;
  readonly initialSpeedMps: number;
  readonly dimensions: VehicleDimensions;
  /** Assumed mass in kg for experimental rigid-body kinematics only (not measured). */
  readonly assumedMassKg: number;
  /** Assumed coefficient of restitution in [0, 1] (illustrative experiment only). */
  readonly assumedRestitution: number;
}

export interface RigidBodyExperimentConfig {
  readonly experimentId: string;
  readonly description: string;
  readonly stepSec: number;
  readonly durationSec: number;
  readonly vehicles: readonly RigidBodyVehicleSpec[];
}

export interface RigidBodyExperimentResult {
  readonly status: RigidBodyExperimentStatus;
  readonly engine: "rapier_not_installed";
  readonly provenance: "unavailable";
  readonly experimentId: string;
  readonly reason: string;
  readonly assumptions: readonly string[];
  readonly disclaimer: string;
}

export const RAPIER_EXPERIMENT_DISCLAIMER =
  "Experimental rigid-body kinematics only. Never use rigid-body experiments to infer impact force, structural deformation, occupant injury, or fault.";

/**
 * Documents and guards invocation of a separate Rapier rigid-body experiment.
 * Returns an explicit "unavailable_optional_dependency" status until Integrator 00
 * installs and approves a Rapier package for experimental builds.
 */
export function runSeparateRigidBodyExperiment(
  config: RigidBodyExperimentConfig,
): RigidBodyExperimentResult {
  return Object.freeze({
    status: "unavailable_optional_dependency" as const,
    engine: "rapier_not_installed" as const,
    provenance: "unavailable" as const,
    experimentId: config.experimentId,
    reason:
      "Optional Rapier rigid-body dependency is not installed in package.json. Primary counterfactual analysis uses the validated planar kinematic solver.",
    assumptions: Object.freeze([
      "Rigid-body simulation requires explicit mass, inertia, and restitution assumptions that are not observable from monocular video.",
      "Results would remain strictly experimental and separate from observed evidence.",
    ]),
    disclaimer: RAPIER_EXPERIMENT_DISCLAIMER,
  });
}
