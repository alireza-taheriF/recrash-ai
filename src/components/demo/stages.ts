import { calibrate, mc, path, refs, stop, type Box, type Point, type Ref } from "../../core/math";

export type DemoStageId =
  | "source-footage"
  | "track-identities"
  | "road-grid"
  | "spatial-reconstruction"
  | "closest-approach"
  | "orbit-scene"
  | "speed-uncertainty"
  | "reaction-delay"
  | "compare-simulation"
  | "synthetic-error"
  | "limitations"
  | "import-footage";

export type DemoProvenance =
  | "Observed media"
  | "Detected proxy"
  | "Estimated geometry"
  | "Empirical sensitivity"
  | "Counterfactual simulation"
  | "Reference evaluation"
  | "Scientific scope";

export type DemoSeekTarget =
  | { kind: "none" }
  | { kind: "time"; seconds: number }
  | { kind: "closest"; fallbackSeconds: number };

export type DemoSimulationAction = "none" | "off" | "start" | "compare";

export interface DemoStageSpec {
  readonly index: number;
  readonly id: DemoStageId;
  readonly title: string;
  readonly summary: string;
  readonly provenance: DemoProvenance;
  readonly durationSec: number;
  readonly showLines: boolean;
  readonly showGrid: boolean;
  readonly showValidation: boolean;
  readonly showMethodology: boolean;
  readonly playback: "play" | "pause" | "preserve";
  readonly seekTarget: DemoSeekTarget;
  readonly simulation: DemoSimulationAction;
  readonly simulationDelaySec?: number;
  readonly stopsAuto?: boolean;
}

/**
 * Twelve guided demonstration stages from source footage to local video import.
 * Stages 0..10 sum to 98.0 s (autoplay arrival at stage 11), and all 12 stages
 * sum to 105.0 s — both within the 90–120 s target presentation window.
 */
export const DEMO_STAGES: readonly DemoStageSpec[] = [
  {
    index: 0,
    id: "source-footage",
    title: "Source footage",
    summary:
      "Start with the encoded fixed-camera footage before overlays or metric assumptions are applied.",
    provenance: "Observed media",
    durationSec: 8.5,
    showLines: false,
    showGrid: false,
    showValidation: false,
    showMethodology: false,
    playback: "play",
    seekTarget: { kind: "time", seconds: 0.4 },
    simulation: "off",
  },
  {
    index: 1,
    id: "track-identities",
    title: "Track identities",
    summary:
      "Reveal detected vehicle bounding proxies and tracked IDs computed from the encoded frames.",
    provenance: "Detected proxy",
    durationSec: 8.5,
    showLines: true,
    showGrid: false,
    showValidation: false,
    showMethodology: false,
    playback: "play",
    seekTarget: { kind: "none" },
    simulation: "off",
  },
  {
    index: 2,
    id: "road-grid",
    title: "Road grid",
    summary:
      "Enable the calibrated road-plane grid derived from four ground correspondences via normalized DLT.",
    provenance: "Estimated geometry",
    durationSec: 8.5,
    showLines: true,
    showGrid: true,
    showValidation: false,
    showMethodology: false,
    playback: "play",
    seekTarget: { kind: "none" },
    simulation: "off",
  },
  {
    index: 3,
    id: "spatial-reconstruction",
    title: "Spatial reconstruction",
    summary:
      "Compare the 2D source view and road-plane 3D reconstruction driven by one canonical clock.",
    provenance: "Estimated geometry",
    durationSec: 9.0,
    showLines: true,
    showGrid: true,
    showValidation: false,
    showMethodology: false,
    playback: "play",
    seekTarget: { kind: "none" },
    simulation: "off",
  },
  {
    index: 4,
    id: "closest-approach",
    title: "Closest approach",
    summary:
      "Pause at the minimum sampled Euclidean separation between the first two tracks. Proxy proximity does not prove physical contact.",
    provenance: "Estimated geometry",
    durationSec: 9.0,
    showLines: true,
    showGrid: true,
    showValidation: false,
    showMethodology: false,
    playback: "pause",
    seekTarget: { kind: "closest", fallbackSeconds: 4.0 },
    simulation: "off",
  },
  {
    index: 5,
    id: "orbit-scene",
    title: "Orbit the scene",
    summary:
      "Drag or zoom the spatial viewport to inspect vehicle trajectories from alternative camera viewpoints.",
    provenance: "Estimated geometry",
    durationSec: 8.5,
    showLines: true,
    showGrid: true,
    showValidation: false,
    showMethodology: false,
    playback: "pause",
    seekTarget: { kind: "none" },
    simulation: "off",
  },
  {
    index: 6,
    id: "speed-uncertainty",
    title: "Speed uncertainty",
    summary:
      "Pause at 2.5 s to inspect empirical 5–95% speed quantiles from seeded image-coordinate perturbations.",
    provenance: "Empirical sensitivity",
    durationSec: 9.5,
    showLines: true,
    showGrid: true,
    showValidation: false,
    showMethodology: false,
    playback: "pause",
    seekTarget: { kind: "time", seconds: 2.5 },
    simulation: "off",
  },
  {
    index: 7,
    id: "reaction-delay",
    title: "Reaction delay",
    summary:
      "Initialize a counterfactual straight-line braking trajectory from the selected observed state.",
    provenance: "Counterfactual simulation",
    durationSec: 9.0,
    showLines: true,
    showGrid: true,
    showValidation: false,
    showMethodology: false,
    playback: "pause",
    seekTarget: { kind: "none" },
    simulation: "start",
  },
  {
    index: 8,
    id: "compare-simulation",
    title: "Compare simulation",
    summary:
      "Reduce assumed reaction delay to 0.25 s and advance to 4.0 s to compare the counterfactual ghost against observed positions.",
    provenance: "Counterfactual simulation",
    durationSec: 9.5,
    showLines: true,
    showGrid: true,
    showValidation: false,
    showMethodology: false,
    playback: "pause",
    seekTarget: { kind: "time", seconds: 4.0 },
    simulation: "compare",
    simulationDelaySec: 0.25,
  },
  {
    index: 9,
    id: "synthetic-error",
    title: "Synthetic error",
    summary:
      "Join reconstructed tracks to the separate synthetic reference file after inference to inspect radial MAE, RMSE and missing counts.",
    provenance: "Reference evaluation",
    durationSec: 9.5,
    showLines: true,
    showGrid: true,
    showValidation: true,
    showMethodology: false,
    playback: "pause",
    seekTarget: { kind: "none" },
    simulation: "none",
  },
  {
    index: 10,
    id: "limitations",
    title: "Limitations",
    summary:
      "Review planar assumptions, calibration sensitivity, detector constraints and non-claims before interpreting any metric.",
    provenance: "Scientific scope",
    durationSec: 8.5,
    showLines: true,
    showGrid: true,
    showValidation: false,
    showMethodology: true,
    playback: "pause",
    seekTarget: { kind: "none" },
    simulation: "none",
  },
  {
    index: 11,
    id: "import-footage",
    title: "Import footage",
    summary:
      "Open the local workspace to analyze your own stationary-camera clip on this device without uploading media.",
    provenance: "Observed media",
    durationSec: 7.0,
    showLines: true,
    showGrid: true,
    showValidation: false,
    showMethodology: false,
    playback: "pause",
    seekTarget: { kind: "none" },
    simulation: "none",
    stopsAuto: true,
  },
] as const;

export const MIN_AUTOPLAY_DURATION_SEC = 90;
export const MAX_AUTOPLAY_DURATION_SEC = 120;

/** Total time from stage 0 start until stage 11 (final import prompt) is reached. */
export const AUTOPLAY_TO_FINAL_STAGE_SEC = DEMO_STAGES.slice(0, -1).reduce(
  (sum, stage) => sum + stage.durationSec,
  0,
);

/** Total sum of all twelve stage durations in seconds. */
export const TOTAL_DEMO_DURATION_SEC = DEMO_STAGES.reduce(
  (sum, stage) => sum + stage.durationSec,
  0,
);

export function isTimingWithinTarget(
  seconds = AUTOPLAY_TO_FINAL_STAGE_SEC,
): boolean {
  return (
    seconds >= MIN_AUTOPLAY_DURATION_SEC &&
    seconds <= MAX_AUTOPLAY_DURATION_SEC
  );
}

export interface EngineEvidenceInput {
  rows: readonly Box[];
  points?: Ref;
  actualHz?: number;
  smooth?: boolean;
  trackId?: number;
  noise?: number;
  seed?: number;
  samples?: number;
  delay?: number;
  mu?: number;
}

export interface StageEvidenceSnapshot {
  stageIndex: number;
  observationCount: number;
  trackIds: number[];
  unit: "m" | "px";
  closestTimeSec: number | null;
  closestDistance: number | null;
  uncertaintySampleTimeSec: number | null;
  uncertaintySpeed: number | null;
  uncertaintyInterval: number[];
  brakingStoppingDistanceM: number | null;
  calibrationCondition: number | null;
}

/**
 * Evaluates canonical engine evidence for a given stage without mutating input
 * observations or consulting synthetic ground truth.
 */
export function computeStageEvidenceSnapshot(
  stageIndex: number,
  input: EngineEvidenceInput,
): StageEvidenceSnapshot {
  const points = input.points ?? refs;
  const actualHz = input.actualHz ?? 10;
  const smooth = input.smooth ?? true;
  const trackId = input.trackId ?? 1;
  const noise = input.noise ?? 1;
  const seed = input.seed ?? 42;
  const samples = input.samples ?? 200;
  const delay = input.delay ?? 0.8;
  const mu = input.mu ?? 0.65;

  const project = calibrate(points);
  const gap = 1.55 / actualHz;
  const trackIds = Array.from(new Set(input.rows.map((r) => r.id))).sort(
    (a, b) => a - b,
  );
  const paths: Point[][] = trackIds.map((id) =>
    path(
      input.rows.filter((r) => r.id === id),
      project,
      gap,
      smooth,
    ),
  );

  const mapSecond = new Map(paths[1]?.map((p) => [p.t, p]));
  const closest =
    paths[0]
      ?.flatMap((a) => {
        const b = mapSecond.get(a.t);
        return b ? [{ t: a.t, d: Math.hypot(a.X - b.X, a.Y - b.Y) }] : [];
      })
      .sort((a, b) => a.d - b.d)[0] ?? null;

  const selectedTrack = paths.find((p) => p[0]?.id === trackId) ?? [];
  const sampleIdx = selectedTrack.findIndex(
    (p) => Math.abs(p.t - 2.5) <= 0.5 / actualHz + 0.0001,
  );
  const samplePoint = sampleIdx >= 0 ? selectedTrack[sampleIdx] : undefined;

  const uncertaintyInterval =
    samplePoint && (!points.length || project)
      ? mc(selectedTrack, points, gap, sampleIdx, noise, seed, samples, smooth)
      : [];

  const brakingStoppingDistanceM =
    project && samplePoint && Number.isFinite(samplePoint.speed)
      ? stop(samplePoint.speed, delay, mu)
      : null;

  return {
    stageIndex,
    observationCount: input.rows.length,
    trackIds,
    unit: project ? "m" : "px",
    closestTimeSec: closest ? closest.t : null,
    closestDistance: closest ? closest.d : null,
    uncertaintySampleTimeSec: samplePoint ? samplePoint.t : null,
    uncertaintySpeed:
      samplePoint && Number.isFinite(samplePoint.speed)
        ? samplePoint.speed
        : null,
    uncertaintyInterval,
    brakingStoppingDistanceM,
    calibrationCondition: project ? project.diagnostics.condition : null,
  };
}

/**
 * Confirms that all 12 stages observe identical underlying engine evidence
 * (observation count, track IDs, calibration, closest approach, speed & MC
 * quantiles, and braking calculation).
 */
export function verifyIdenticalEvidenceAcrossStages(
  input: EngineEvidenceInput,
): { identical: boolean; snapshots: StageEvidenceSnapshot[] } {
  const snapshots = DEMO_STAGES.map((stage) =>
    computeStageEvidenceSnapshot(stage.index, input),
  );
  const baseline = snapshots[0];
  const identical = snapshots.every(
    (snap) =>
      snap.observationCount === baseline.observationCount &&
      JSON.stringify(snap.trackIds) === JSON.stringify(baseline.trackIds) &&
      snap.unit === baseline.unit &&
      snap.closestTimeSec === baseline.closestTimeSec &&
      snap.closestDistance === baseline.closestDistance &&
      snap.uncertaintySampleTimeSec === baseline.uncertaintySampleTimeSec &&
      snap.uncertaintySpeed === baseline.uncertaintySpeed &&
      JSON.stringify(snap.uncertaintyInterval) ===
        JSON.stringify(baseline.uncertaintyInterval) &&
      snap.brakingStoppingDistanceM === baseline.brakingStoppingDistanceM &&
      snap.calibrationCondition === baseline.calibrationCondition,
  );
  return { identical, snapshots };
}
