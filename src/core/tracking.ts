import type { Box } from "./math";

export interface GapPolicy {
  /** Maximum elapsed time in seconds between the last observation and a new detection to link. */
  maxGapSeconds: number;
  /** Optional nominal sample rate in Hz used when deriving defaults. */
  sampleRateHz?: number;
  /** Optional maximum missed samples tolerated when deriving maxGapSeconds from sampleRateHz. */
  maxMissedSamples?: number;
}

export interface TrackingOptions {
  /** Maximum allowed gap in seconds to maintain an identity (default 0.6 s). */
  maxGapSeconds?: number;
  /** Optional nominal sample rate in Hz (used to derive gap policy if maxGapSeconds is omitted). */
  sampleRateHz?: number;
  /** Maximum missed samples tolerated when sampleRateHz is supplied (default 2). */
  maxMissedSamples?: number;
  /** High-confidence threshold for Stage 1 association (default 0.5). */
  highScoreThreshold?: number;
  /** Minimum confidence for Stage 2 low-confidence recovery (default 0.15). */
  lowScoreThreshold?: number;
  /** IoU threshold above which a lower-score same-class box in the same frame is treated as a duplicate (default 0.7). */
  duplicateIouThreshold?: number;
  /** Maximum center-distance ratio relative to box scale for gating (default 1.0). */
  maxDistanceRatio?: number;
  /** Extra gate growth per second for single-observation tracks without an estimated velocity (default 1.5). */
  singleSampleGateGrowthPerSec?: number;
  /** Cost threshold above which a detection starts a new track instead of matching (default 1.0). */
  newTrackCost?: number;
  /** Maximum historical observations per track used to roll the Kalman filter forward (default 16). */
  kalmanHistoryLimit?: number;
}

export type ObservationProvenance = "detected" | "manual" | "corrected";

export interface TrackObservation extends Box {
  observationId: string;
  provenance: ObservationProvenance;
  excluded?: boolean;
  original?: Readonly<Box>;
}

export type TrackOperation =
  | {
      type: "split";
      trackId: number;
      splitTime: number;
      newTrackId?: number;
      reason?: string;
    }
  | {
      type: "merge";
      sourceTrackId: number;
      targetTrackId: number;
      allowCrossLabel?: boolean;
      overlapToleranceSeconds?: number;
      reason?: string;
    }
  | {
      type: "rename";
      trackId: number;
      name: string;
      reason?: string;
    }
  | {
      type: "exclude";
      trackId: number;
      observationId?: string;
      t?: number;
      excludeAll?: boolean;
      reason?: string;
    }
  | {
      type: "add";
      box: Box;
      observationId?: string;
      reason?: string;
    }
  | {
      type: "correct";
      trackId: number;
      observationId?: string;
      t?: number;
      patch: Partial<Pick<Box, "x" | "y" | "w" | "h" | "label" | "t">>;
      reason?: string;
    };

export interface TrackAuditEntry {
  seq: number;
  timestampIso: string;
  operation: TrackOperation;
  summary: string;
}

export interface TrackLedgerState {
  readonly baseObservations: readonly TrackObservation[];
  readonly operations: readonly TrackAuditEntry[];
  readonly redoStack: readonly TrackAuditEntry[];
  readonly observations: readonly TrackObservation[];
  readonly trackNames: Readonly<Record<number, string>>;
}

export interface MergeCompatibility {
  compatible: boolean;
  reason?: string;
}

export interface TrackingMetricsOptions {
  /** Maximum timestamp difference in seconds to pair tracked and truth boxes (default 0.02 s). */
  timeToleranceSeconds?: number;
  /** Minimum IoU required to count as a valid match (default 0.3). */
  minIou?: number;
  /** Optional maximum center distance in analysis pixels when IoU is below minIou. */
  maxCenterDistancePx?: number;
}

export interface TruthTrackMetrics {
  truthId: number;
  totalTruth: number;
  matched: number;
  missed: number;
  idSwitches: number;
  fragmentations: number;
}

export interface TrackingMetrics {
  truthTrackCount: number;
  predictedTrackCount: number;
  totalTruth: number;
  totalPredicted: number;
  matchedCount: number;
  missedCount: number;
  falsePositiveCount: number;
  idSwitches: number;
  fragmentations: number;
  mota: number;
  perTruthTrack: TruthTrackMetrics[];
}

export class TrackOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrackOperationError";
  }
}

const DEFAULT_MAX_GAP_SECONDS = 0.6;
const DEFAULT_HIGH_SCORE = 0.5;
const DEFAULT_LOW_SCORE = 0.15;
const DEFAULT_DUPLICATE_IOU = 0.7;
const DEFAULT_MAX_DISTANCE_RATIO = 1.0;
const DEFAULT_SINGLE_SAMPLE_GATE_GROWTH = 1.5;
const DEFAULT_NEW_TRACK_COST = 1.0;
const DEFAULT_KALMAN_HISTORY_LIMIT = 16;
const DEFAULT_TIME_TOLERANCE = 1e-4;
const UNMATCHED_COST = 2.0;

const centerX = (b: Box) => b.x + b.w / 2;
const centerY = (b: Box) => b.y + b.h / 2;

export function createGapPolicy(options: {
  maxGapSeconds?: number;
  sampleRateHz?: number;
  maxMissedSamples?: number;
}): GapPolicy {
  if (
    typeof options.maxGapSeconds === "number" &&
    Number.isFinite(options.maxGapSeconds) &&
    options.maxGapSeconds > 0
  ) {
    return {
      maxGapSeconds: options.maxGapSeconds,
      sampleRateHz: options.sampleRateHz,
      maxMissedSamples: options.maxMissedSamples,
    };
  }
  if (
    typeof options.sampleRateHz === "number" &&
    Number.isFinite(options.sampleRateHz) &&
    options.sampleRateHz > 0
  ) {
    const missed = Math.max(0, options.maxMissedSamples ?? 2);
    const derived = ((missed + 1) / options.sampleRateHz) * 1.15;
    return {
      maxGapSeconds: Math.max(DEFAULT_MAX_GAP_SECONDS, derived),
      sampleRateHz: options.sampleRateHz,
      maxMissedSamples: missed,
    };
  }
  return { maxGapSeconds: DEFAULT_MAX_GAP_SECONDS };
}

function boxIou(a: Box, b: Box): number {
  const interW = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const interH = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const intersection = interW * interH;
  const union = a.w * a.h + b.w * b.h - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Scalar 2-state constant-velocity Kalman channel [position, velocity]
 * with exact continuous-time white-noise acceleration covariance propagation.
 */
interface ScalarKalmanState {
  p: number;
  v: number;
  p00: number;
  p01: number;
  p11: number;
}

interface BoxKalmanState {
  id: number;
  label: string;
  lastT: number;
  observationCount: number;
  cx: ScalarKalmanState;
  cy: ScalarKalmanState;
  w: ScalarKalmanState;
  h: ScalarKalmanState;
}

function initScalar(value: number, measVar: number, initVelVar: number): ScalarKalmanState {
  return {
    p: value,
    v: 0,
    p00: measVar,
    p01: 0,
    p11: initVelVar,
  };
}

function predictScalar(
  s: ScalarKalmanState,
  dt: number,
  accelVar: number,
): ScalarKalmanState {
  if (dt <= 0) return { ...s };
  const dt2 = dt * dt;
  const dt3 = dt2 * dt;
  const dt4 = dt2 * dt2;
  const q00 = accelVar * dt4 * 0.25;
  const q01 = accelVar * dt3 * 0.5;
  const q11 = accelVar * dt2;
  return {
    p: s.p + s.v * dt,
    v: s.v,
    p00: s.p00 + 2 * dt * s.p01 + dt2 * s.p11 + q00,
    p01: s.p01 + dt * s.p11 + q01,
    p11: s.p11 + q11,
  };
}

function updateScalar(
  pred: ScalarKalmanState,
  measurement: number,
  measVar: number,
): ScalarKalmanState {
  const innovation = measurement - pred.p;
  const s = Math.max(1e-9, pred.p00 + measVar);
  const k0 = pred.p00 / s;
  const k1 = pred.p01 / s;
  return {
    p: pred.p + k0 * innovation,
    v: pred.v + k1 * innovation,
    p00: Math.max(1e-9, (1 - k0) * pred.p00),
    p01: (1 - k0) * pred.p01,
    p11: Math.max(1e-9, pred.p11 - k1 * pred.p01),
  };
}

function buildKalmanState(history: Box[]): BoxKalmanState {
  const first = history[0];
  const scale0 = Math.max(20, first.w, first.h);
  const posMeasVar0 = (0.05 * scale0) ** 2;
  const sizeMeasVar0 = (0.08 * scale0) ** 2;
  const initPosVelVar = (10 * scale0) ** 2;
  const initSizeVelVar = (0.5 * scale0) ** 2;

  let state: BoxKalmanState = {
    id: first.id,
    label: first.label,
    lastT: first.t,
    observationCount: 1,
    cx: initScalar(centerX(first), posMeasVar0, initPosVelVar),
    cy: initScalar(centerY(first), posMeasVar0, initPosVelVar),
    w: initScalar(first.w, sizeMeasVar0, initSizeVelVar),
    h: initScalar(first.h, sizeMeasVar0, initSizeVelVar),
  };

  for (let i = 1; i < history.length; i++) {
    const obs = history[i];
    const dt = obs.t - state.lastT;
    if (dt <= 0) continue;
    const scale = Math.max(20, obs.w, obs.h);
    const scoreFactor = 1 / Math.max(0.25, obs.score ?? 1);
    const posMeasVar = (0.05 * scale * scoreFactor) ** 2;
    const sizeMeasVar = (0.08 * scale * scoreFactor) ** 2;
    const posAccelVar = (1.5 * scale) ** 2;
    const sizeAccelVar = (0.25 * scale) ** 2;

    const pCx = predictScalar(state.cx, dt, posAccelVar);
    const pCy = predictScalar(state.cy, dt, posAccelVar);
    const pW = predictScalar(state.w, dt, sizeAccelVar);
    const pH = predictScalar(state.h, dt, sizeAccelVar);

    state = {
      id: obs.id,
      label: obs.label,
      lastT: obs.t,
      observationCount: state.observationCount + 1,
      cx: updateScalar(pCx, centerX(obs), posMeasVar),
      cy: updateScalar(pCy, centerY(obs), posMeasVar),
      w: updateScalar(pW, obs.w, sizeMeasVar),
      h: updateScalar(pH, obs.h, sizeMeasVar),
    };
  }
  return state;
}

interface PredictedTrack {
  id: number;
  label: string;
  box: Box;
  dt: number;
  observationCount: number;
  posUncertaintyPx: number;
}

function predictTrackToTime(state: BoxKalmanState, t: number): PredictedTrack {
  const dt = Math.max(0, t - state.lastT);
  const scale = Math.max(20, state.w.p, state.h.p);
  const posAccelVar = (1.5 * scale) ** 2;
  const sizeAccelVar = (0.25 * scale) ** 2;

  const pCx = predictScalar(state.cx, dt, posAccelVar);
  const pCy = predictScalar(state.cy, dt, posAccelVar);
  const pW = predictScalar(state.w, dt, sizeAccelVar);
  const pH = predictScalar(state.h, dt, sizeAccelVar);

  const w = Math.max(2, pW.p);
  const h = Math.max(2, pH.p);
  const posUncertaintyPx = Math.sqrt(Math.max(0, pCx.p00 + pCy.p00));

  return {
    id: state.id,
    label: state.label,
    dt,
    observationCount: state.observationCount,
    posUncertaintyPx,
    box: {
      id: state.id,
      t,
      x: pCx.p - w / 2,
      y: pCy.p - h / 2,
      w,
      h,
      label: state.label,
    },
  };
}

// The weights are heuristics in image space, not probabilities.
function associationCost(
  predicted: PredictedTrack,
  detection: Box,
  maxDistanceRatio: number,
  singleSampleGateGrowth: number,
  stage: "high" | "low",
): number {
  if (predicted.label !== detection.label) return UNMATCHED_COST;
  const a = predicted.box;
  const scale = Math.max(20, a.w, a.h);
  const rawDistance =
    Math.hypot(centerX(a) - centerX(detection), centerY(a) - centerY(detection)) /
    scale;

  // Allow single-observation tracks (before velocity is known) to link across larger
  // time intervals (e.g. 1 Hz) while preserving tight gating at short intervals.
  const effectiveMaxDist =
    predicted.observationCount === 1
      ? maxDistanceRatio * (1 + predicted.dt * singleSampleGateGrowth)
      : maxDistanceRatio * (1 + Math.min(0.6, predicted.dt * 0.2));

  if (rawDistance >= effectiveMaxDist) return UNMATCHED_COST;

  const normDist = rawDistance / effectiveMaxDist;
  const iou = boxIou(a, detection);
  if (stage === "low") {
    // Stage 2 (low-confidence recovery) weights overlap more heavily to avoid false hijacks.
    if (iou <= 0 && normDist > 0.65) return UNMATCHED_COST;
    return 0.45 * normDist + 0.55 * (1 - iou);
  }
  return 0.6 * normDist + 0.4 * (1 - iou);
}

/**
 * Rectangular Hungarian assignment. Each detection may use a dummy column
 * to start a new identity, leaving unmatched tracks without observations.
 */
function assign(costs: number[][], newTrackCost: number): Int32Array {
  const n = costs.length;
  if (n === 0) return new Int32Array(0);
  const real = costs[0].length;
  if (real === 0) return new Int32Array(n).fill(-1);
  const m = real + n;
  const u = new Float64Array(n + 1);
  const v = new Float64Array(m + 1);
  const owner = new Int32Array(m + 1);
  const parent = new Int32Array(m + 1);

  for (let i = 1; i <= n; i++) {
    owner[0] = i;
    let col = 0;
    const min = new Float64Array(m + 1).fill(Infinity);
    const used = new Uint8Array(m + 1);
    do {
      used[col] = 1;
      const row = owner[col];
      let delta = Infinity;
      let next = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cellCost = j <= real ? costs[row - 1][j - 1] : newTrackCost;
        const reduced = cellCost - u[row] - v[j];
        if (reduced < min[j]) {
          min[j] = reduced;
          parent[j] = col;
        }
        if (min[j] < delta) {
          delta = min[j];
          next = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[owner[j]] += delta;
          v[j] -= delta;
        } else {
          min[j] -= delta;
        }
      }
      col = next;
    } while (owner[col] !== 0);
    do {
      const prev = parent[col];
      owner[col] = owner[prev];
      col = prev;
    } while (col !== 0);
  }

  const matches = new Int32Array(n).fill(-1);
  for (let j = 1; j <= real; j++) {
    if (owner[j]) matches[owner[j] - 1] = j - 1;
  }
  return matches;
}

/**
 * Append-only, chronological observations. Only batch IDs are modified.
 * Unobserved Kalman predictions remain strictly internal and are never appended to rows.
 */
export function track(
  rows: Box[],
  batch: Box[],
  t: number,
  options?: TrackingOptions,
): void {
  if (!batch.length) return;

  const policy = createGapPolicy({
    maxGapSeconds: options?.maxGapSeconds,
    sampleRateHz: options?.sampleRateHz,
    maxMissedSamples: options?.maxMissedSamples,
  });
  const maxGap = policy.maxGapSeconds;
  const highScore = options?.highScoreThreshold ?? DEFAULT_HIGH_SCORE;
  const lowScore = options?.lowScoreThreshold ?? DEFAULT_LOW_SCORE;
  const dupIou = options?.duplicateIouThreshold ?? DEFAULT_DUPLICATE_IOU;
  const maxDistanceRatio = options?.maxDistanceRatio ?? DEFAULT_MAX_DISTANCE_RATIO;
  const singleGateGrowth =
    options?.singleSampleGateGrowthPerSec ?? DEFAULT_SINGLE_SAMPLE_GATE_GROWTH;
  const newTrackCost = options?.newTrackCost ?? DEFAULT_NEW_TRACK_COST;
  const historyLimit = Math.max(2, options?.kalmanHistoryLimit ?? DEFAULT_KALMAN_HISTORY_LIMIT);

  let maxId = 0;
  const activeHistories = new Map<number, Box[]>();

  // Scan backward to discover maxId and collect recent chronological history for active tracks.
  for (let i = rows.length - 1; i >= 0; i--) {
    const b = rows[i];
    if (b.id > maxId) maxId = b.id;
    if (b.t >= t) continue;
    const hist = activeHistories.get(b.id);
    if (!hist) {
      if (t - b.t <= maxGap) {
        activeHistories.set(b.id, [b]);
      }
    } else if (hist.length < historyLimit) {
      const nextNewer = hist[hist.length - 1];
      if (b.t < nextNewer.t && nextNewer.t - b.t <= maxGap) {
        hist.push(b);
      }
    }
  }

  const predictedTracks: PredictedTrack[] = [];
  for (const hist of activeHistories.values()) {
    hist.reverse();
    const kf = buildKalmanState(hist);
    predictedTracks.push(predictTrackToTime(kf, t));
  }

  const assignedIds = new Int32Array(batch.length).fill(-1);
  const matchedTrackIndices = new Set<number>();
  const stage1MatchedDetections: Box[] = [];

  // Partition detections into Stage 1 (high confidence / unscored) and Stage 2 (low confidence).
  const highIndices: number[] = [];
  const lowIndices: number[] = [];
  for (let i = 0; i < batch.length; i++) {
    const score = batch[i].score;
    if (score === undefined || score >= highScore) {
      highIndices.push(i);
    } else if (score >= lowScore) {
      lowIndices.push(i);
    }
  }

  // Stage 1: Global Hungarian association for high-confidence detections against all active tracks.
  if (predictedTracks.length > 0 && highIndices.length > 0) {
    const costMatrix = highIndices.map((detIdx) =>
      predictedTracks.map((tr) =>
        associationCost(tr, batch[detIdx], maxDistanceRatio, singleGateGrowth, "high"),
      ),
    );
    const matches = assign(costMatrix, newTrackCost);
    for (let i = 0; i < highIndices.length; i++) {
      const trackIdx = matches[i];
      if (trackIdx >= 0) {
        const detIdx = highIndices[i];
        assignedIds[detIdx] = predictedTracks[trackIdx].id;
        matchedTrackIndices.add(trackIdx);
        stage1MatchedDetections.push(batch[detIdx]);
      }
    }
  }

  // Stage 2: Associate remaining low-confidence detections against unmatched active tracks only,
  // suppressing detections that are clear intra-frame duplicates of Stage 1 matched detections.
  const unmatchedTracks = predictedTracks.filter((_, idx) => !matchedTrackIndices.has(idx));
  if (unmatchedTracks.length > 0 && lowIndices.length > 0) {
    const eligibleLowIndices = lowIndices.filter((detIdx) => {
      const det = batch[detIdx];
      return !stage1MatchedDetections.some(
        (matched) =>
          matched.label === det.label &&
          (matched.score ?? 1) > (det.score ?? 0) &&
          boxIou(matched, det) >= dupIou,
      );
    });

    if (eligibleLowIndices.length > 0) {
      const costMatrix = eligibleLowIndices.map((detIdx) =>
        unmatchedTracks.map((tr) =>
          associationCost(tr, batch[detIdx], maxDistanceRatio, singleGateGrowth, "low"),
        ),
      );
      const matches = assign(costMatrix, newTrackCost);
      for (let i = 0; i < eligibleLowIndices.length; i++) {
        const trackIdx = matches[i];
        if (trackIdx >= 0) {
          const detIdx = eligibleLowIndices[i];
          assignedIds[detIdx] = unmatchedTracks[trackIdx].id;
        }
      }
    }
  }

  // Allocate new IDs for any unmatched detections in batch order.
  for (let i = 0; i < batch.length; i++) {
    batch[i].id = assignedIds[i] > 0 ? assignedIds[i] : ++maxId;
  }
}

// ---------------------------------------------------------------------------
// Immutable Audited Track Correction & Lifecycle Operations
// ---------------------------------------------------------------------------

function cloneBox(b: Box): Box {
  const copy: Box = {
    id: b.id,
    t: b.t,
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
    label: b.label,
  };
  if (b.score !== undefined) copy.score = b.score;
  return copy;
}

function validateBoxGeometry(b: Box): void {
  if (
    !Number.isInteger(b.id) ||
    b.id < 1 ||
    !Number.isFinite(b.t) ||
    b.t < 0 ||
    !Number.isFinite(b.x) ||
    !Number.isFinite(b.y) ||
    !Number.isFinite(b.w) ||
    !Number.isFinite(b.h) ||
    b.w <= 0 ||
    b.h <= 0 ||
    !b.label.trim()
  ) {
    throw new TrackOperationError("Invalid box geometry, timestamp, label, or track ID.");
  }
}

function sortObservations(obs: TrackObservation[]): TrackObservation[] {
  return obs.slice().sort((a, b) => a.t - b.t || a.id - b.id || a.observationId.localeCompare(b.observationId));
}

function nextTrackId(obs: readonly TrackObservation[]): number {
  let maxId = 0;
  for (const o of obs) if (o.id > maxId) maxId = o.id;
  return maxId + 1;
}

function findObservationIndex(
  obs: readonly TrackObservation[],
  trackId: number,
  observationId?: string,
  t?: number,
): number {
  if (observationId) {
    return obs.findIndex((o) => o.observationId === observationId && o.id === trackId);
  }
  if (t !== undefined) {
    return obs.findIndex(
      (o) => o.id === trackId && !o.excluded && Math.abs(o.t - t) <= DEFAULT_TIME_TOLERANCE,
    );
  }
  return -1;
}

export function createTrackLedger(rows: readonly Box[]): TrackLedgerState {
  const base: TrackObservation[] = sortObservations(
    rows.map((b, idx) => {
      const frozen = Object.freeze(cloneBox(b));
      return Object.freeze({
        ...cloneBox(b),
        observationId: `obs-${idx + 1}`,
        provenance: "detected" as const,
        excluded: false,
        original: frozen,
      });
    }),
  );

  return Object.freeze({
    baseObservations: Object.freeze(base),
    operations: Object.freeze([]),
    redoStack: Object.freeze([]),
    observations: Object.freeze(base),
    trackNames: Object.freeze({}),
  });
}

export function canMergeTracks(
  state: TrackLedgerState,
  sourceTrackId: number,
  targetTrackId: number,
  options?: { overlapToleranceSeconds?: number; allowCrossLabel?: boolean },
): MergeCompatibility {
  if (sourceTrackId === targetTrackId) {
    return { compatible: false, reason: "Source and target track IDs must differ." };
  }
  const sourceObs = state.observations.filter((o) => o.id === sourceTrackId && !o.excluded);
  const targetObs = state.observations.filter((o) => o.id === targetTrackId && !o.excluded);
  if (!sourceObs.length) {
    return { compatible: false, reason: `Track ${sourceTrackId} has no active observations.` };
  }
  if (!targetObs.length) {
    return { compatible: false, reason: `Track ${targetTrackId} has no active observations.` };
  }

  const tol = options?.overlapToleranceSeconds ?? DEFAULT_TIME_TOLERANCE;
  for (const s of sourceObs) {
    for (const tgt of targetObs) {
      if (Math.abs(s.t - tgt.t) <= tol) {
        return {
          compatible: false,
          reason: `Tracks overlap at t=${s.t.toFixed(3)} s.`,
        };
      }
    }
  }

  if (!options?.allowCrossLabel) {
    const sourceLabels = new Set(sourceObs.map((o) => o.label).filter((l) => l !== "manual"));
    const targetLabels = new Set(targetObs.map((o) => o.label).filter((l) => l !== "manual"));
    if (sourceLabels.size > 0 && targetLabels.size > 0) {
      const hasShared = Array.from(sourceLabels).some((l) => targetLabels.has(l));
      if (!hasShared) {
        return {
          compatible: false,
          reason: `Incompatible labels (${Array.from(sourceLabels).join("/")} vs ${Array.from(targetLabels).join("/")}).`,
        };
      }
    }
  }

  return { compatible: true };
}

function reduceOperation(
  observations: readonly TrackObservation[],
  trackNames: Readonly<Record<number, string>>,
  operation: TrackOperation,
  seq: number,
): { observations: TrackObservation[]; trackNames: Record<number, string>; summary: string } {
  const nextNames: Record<number, string> = { ...trackNames };

  switch (operation.type) {
    case "split": {
      const { trackId, splitTime } = operation;
      if (!Number.isFinite(splitTime)) {
        throw new TrackOperationError("Split time must be finite.");
      }
      const active = observations.filter((o) => o.id === trackId && !o.excluded);
      const before = active.filter((o) => o.t < splitTime - DEFAULT_TIME_TOLERANCE);
      const after = active.filter((o) => o.t >= splitTime - DEFAULT_TIME_TOLERANCE);
      if (!before.length || !after.length) {
        throw new TrackOperationError(
          `Cannot split track ${trackId} at ${splitTime} s: both sides must contain at least one active observation.`,
        );
      }
      const allocatedId = operation.newTrackId ?? nextTrackId(observations);
      if (!Number.isInteger(allocatedId) || allocatedId < 1) {
        throw new TrackOperationError("New track ID must be a positive integer.");
      }
      if (observations.some((o) => o.id === allocatedId && !o.excluded)) {
        throw new TrackOperationError(`Track ${allocatedId} already exists.`);
      }
      const nextObs = observations.map((o) =>
        o.id === trackId && !o.excluded && o.t >= splitTime - DEFAULT_TIME_TOLERANCE
          ? Object.freeze({ ...o, id: allocatedId })
          : o,
      );
      return {
        observations: sortObservations(nextObs),
        trackNames: nextNames,
        summary: `Split track ${trackId} at ${splitTime.toFixed(3)} s into track ${allocatedId} (${after.length} obs).`,
      };
    }

    case "merge": {
      const check = canMergeTracks(
        {
          baseObservations: observations,
          operations: [],
          redoStack: [],
          observations,
          trackNames,
        },
        operation.sourceTrackId,
        operation.targetTrackId,
        {
          allowCrossLabel: operation.allowCrossLabel,
          overlapToleranceSeconds: operation.overlapToleranceSeconds,
        },
      );
      if (!check.compatible) {
        throw new TrackOperationError(check.reason ?? "Incompatible track merge.");
      }
      let moved = 0;
      const nextObs = observations.map((o) => {
        if (o.id === operation.sourceTrackId && !o.excluded) {
          moved++;
          return Object.freeze({ ...o, id: operation.targetTrackId });
        }
        return o;
      });
      delete nextNames[operation.sourceTrackId];
      return {
        observations: sortObservations(nextObs),
        trackNames: nextNames,
        summary: `Merged track ${operation.sourceTrackId} into track ${operation.targetTrackId} (${moved} obs).`,
      };
    }

    case "rename": {
      const trimmed = operation.name.trim();
      if (!trimmed) {
        throw new TrackOperationError("Track name cannot be empty.");
      }
      const exists = observations.some((o) => o.id === operation.trackId && !o.excluded);
      if (!exists) {
        throw new TrackOperationError(`Track ${operation.trackId} has no active observations.`);
      }
      nextNames[operation.trackId] = trimmed;
      return {
        observations: observations.slice(),
        trackNames: nextNames,
        summary: `Renamed track ${operation.trackId} to "${trimmed}".`,
      };
    }

    case "exclude": {
      if (operation.excludeAll) {
        let count = 0;
        const nextObs = observations.map((o) => {
          if (o.id === operation.trackId && !o.excluded) {
            count++;
            return Object.freeze({ ...o, excluded: true });
          }
          return o;
        });
        if (count === 0) {
          throw new TrackOperationError(`Track ${operation.trackId} has no active observations to exclude.`);
        }
        return {
          observations: sortObservations(nextObs),
          trackNames: nextNames,
          summary: `Excluded track ${operation.trackId} (${count} obs).`,
        };
      }
      const idx = findObservationIndex(
        observations,
        operation.trackId,
        operation.observationId,
        operation.t,
      );
      if (idx < 0 || observations[idx].excluded) {
        throw new TrackOperationError("Target observation not found or already excluded.");
      }
      const target = observations[idx];
      const nextObs = observations.map((o, i) =>
        i === idx ? Object.freeze({ ...o, excluded: true }) : o,
      );
      return {
        observations: sortObservations(nextObs),
        trackNames: nextNames,
        summary: `Excluded observation ${target.observationId} from track ${target.id} at ${target.t.toFixed(3)} s.`,
      };
    }

    case "add": {
      validateBoxGeometry(operation.box);
      const duplicate = observations.some(
        (o) =>
          !o.excluded &&
          o.id === operation.box.id &&
          Math.abs(o.t - operation.box.t) <= DEFAULT_TIME_TOLERANCE,
      );
      if (duplicate) {
        throw new TrackOperationError(
          `Track ${operation.box.id} already has an active observation at ${operation.box.t.toFixed(3)} s.`,
        );
      }
      const obsId = operation.observationId ?? `manual-${seq}`;
      const added: TrackObservation = Object.freeze({
        ...cloneBox(operation.box),
        observationId: obsId,
        provenance: "manual",
        excluded: false,
      });
      return {
        observations: sortObservations([...observations, added]),
        trackNames: nextNames,
        summary: `Added manual observation ${obsId} to track ${added.id} at ${added.t.toFixed(3)} s.`,
      };
    }

    case "correct": {
      const idx = findObservationIndex(
        observations,
        operation.trackId,
        operation.observationId,
        operation.t,
      );
      if (idx < 0 || observations[idx].excluded) {
        throw new TrackOperationError("Target observation not found or excluded.");
      }
      const current = observations[idx];
      const updatedBox: Box = {
        ...cloneBox(current),
        ...operation.patch,
      };
      validateBoxGeometry(updatedBox);

      if (operation.patch.t !== undefined) {
        const collision = observations.some(
          (o, i) =>
            i !== idx &&
            !o.excluded &&
            o.id === current.id &&
            Math.abs(o.t - updatedBox.t) <= DEFAULT_TIME_TOLERANCE,
        );
        if (collision) {
          throw new TrackOperationError(
            `Track ${current.id} already has an observation at ${updatedBox.t.toFixed(3)} s.`,
          );
        }
      }

      const corrected: TrackObservation = Object.freeze({
        ...updatedBox,
        observationId: current.observationId,
        provenance: "corrected",
        excluded: false,
        original: current.original ?? Object.freeze(cloneBox(current)),
      });
      const nextObs = observations.map((o, i) => (i === idx ? corrected : o));
      return {
        observations: sortObservations(nextObs),
        trackNames: nextNames,
        summary: `Corrected observation ${current.observationId} on track ${current.id} at ${updatedBox.t.toFixed(3)} s.`,
      };
    }
  }
}

export function applyTrackOperation(
  state: TrackLedgerState,
  operation: TrackOperation,
  timestampIso = new Date().toISOString(),
): TrackLedgerState {
  const seq = state.operations.length + 1;
  const { observations, trackNames, summary } = reduceOperation(
    state.observations,
    state.trackNames,
    operation,
    seq,
  );
  const entry: TrackAuditEntry = Object.freeze({
    seq,
    timestampIso,
    operation: structuredClone(operation),
    summary,
  });
  return Object.freeze({
    baseObservations: state.baseObservations,
    operations: Object.freeze([...state.operations, entry]),
    redoStack: Object.freeze([]),
    observations: Object.freeze(observations),
    trackNames: Object.freeze(trackNames),
  });
}

function replayEntries(
  baseObservations: readonly TrackObservation[],
  entries: readonly TrackAuditEntry[],
): { observations: readonly TrackObservation[]; trackNames: Readonly<Record<number, string>> } {
  let observations: readonly TrackObservation[] = baseObservations;
  let trackNames: Readonly<Record<number, string>> = {};
  for (const entry of entries) {
    const next = reduceOperation(observations, trackNames, entry.operation, entry.seq);
    observations = next.observations;
    trackNames = next.trackNames;
  }
  return {
    observations: Object.freeze(observations),
    trackNames: Object.freeze(trackNames),
  };
}

export function undoTrackOperation(state: TrackLedgerState): TrackLedgerState {
  if (state.operations.length === 0) return state;
  const popped = state.operations[state.operations.length - 1];
  const remaining = state.operations.slice(0, -1);
  const replayed = replayEntries(state.baseObservations, remaining);
  return Object.freeze({
    baseObservations: state.baseObservations,
    operations: Object.freeze(remaining),
    redoStack: Object.freeze([popped, ...state.redoStack]),
    observations: replayed.observations,
    trackNames: replayed.trackNames,
  });
}

export function redoTrackOperation(state: TrackLedgerState): TrackLedgerState {
  if (state.redoStack.length === 0) return state;
  const [nextEntry, ...restRedo] = state.redoStack;
  const nextOps = [...state.operations, nextEntry];
  const replayed = replayEntries(state.baseObservations, nextOps);
  return Object.freeze({
    baseObservations: state.baseObservations,
    operations: Object.freeze(nextOps),
    redoStack: Object.freeze(restRedo),
    observations: replayed.observations,
    trackNames: replayed.trackNames,
  });
}

export function replayTrackAudit(
  baseRows: readonly Box[],
  auditLog: readonly TrackAuditEntry[],
): TrackLedgerState {
  const initial = createTrackLedger(baseRows);
  const replayed = replayEntries(initial.baseObservations, auditLog);
  return Object.freeze({
    baseObservations: initial.baseObservations,
    operations: Object.freeze(auditLog.map((e) => Object.freeze(structuredClone(e)))),
    redoStack: Object.freeze([]),
    observations: replayed.observations,
    trackNames: replayed.trackNames,
  });
}

export function getActiveBoxes(state: TrackLedgerState): Box[] {
  return state.observations.filter((o) => !o.excluded).map(cloneBox);
}

// ---------------------------------------------------------------------------
// Tracking Quality Metrics: ID Switches & Fragmentation (Post-hoc Evaluation)
// ---------------------------------------------------------------------------

/**
 * Computes MOT tracking metrics (ID switches, fragmentations, MOTA) by aligning
 * tracked output against an independent reference truth sequence per timestamp.
 * Never invoked inside tracking inference.
 */
export function measureTrackingMetrics(
  tracked: readonly Box[],
  truth: readonly Box[],
  options?: TrackingMetricsOptions,
): TrackingMetrics {
  const timeTol = options?.timeToleranceSeconds ?? 0.02;
  const minIou = options?.minIou ?? 0.3;
  const maxDistPx = options?.maxCenterDistancePx;

  const truthByTime = new Map<number, Box[]>();
  const timestamps: number[] = [];
  for (const b of truth) {
    const existing = timestamps.find((t) => Math.abs(t - b.t) <= timeTol);
    const key = existing ?? b.t;
    if (existing === undefined) timestamps.push(key);
    const list = truthByTime.get(key) ?? [];
    list.push(b);
    truthByTime.set(key, list);
  }
  for (const b of tracked) {
    const existing = timestamps.find((t) => Math.abs(t - b.t) <= timeTol);
    if (existing === undefined) timestamps.push(b.t);
  }
  timestamps.sort((a, b) => a - b);

  const trackedByTime = new Map<number, Box[]>();
  for (const b of tracked) {
    const key = timestamps.find((t) => Math.abs(t - b.t) <= timeTol) ?? b.t;
    const list = trackedByTime.get(key) ?? [];
    list.push(b);
    trackedByTime.set(key, list);
  }

  const perTruth = new Map<
    number,
    {
      totalTruth: number;
      matched: number;
      missed: number;
      idSwitches: number;
      fragmentations: number;
      lastMatchedPredId: number | null;
      wasTrackedPrevFrame: boolean;
      hasBeenTracked: boolean;
    }
  >();

  let matchedCount = 0;
  let missedCount = 0;
  let falsePositiveCount = 0;
  let idSwitches = 0;
  let fragmentations = 0;

  for (const t of timestamps) {
    const gtFrame = truthByTime.get(t) ?? [];
    const predFrame = trackedByTime.get(t) ?? [];

    for (const g of gtFrame) {
      if (!perTruth.has(g.id)) {
        perTruth.set(g.id, {
          totalTruth: 0,
          matched: 0,
          missed: 0,
          idSwitches: 0,
          fragmentations: 0,
          lastMatchedPredId: null,
          wasTrackedPrevFrame: false,
          hasBeenTracked: false,
        });
      }
      perTruth.get(g.id)!.totalTruth++;
    }

    if (gtFrame.length === 0) {
      falsePositiveCount += predFrame.length;
      continue;
    }

    if (predFrame.length === 0) {
      missedCount += gtFrame.length;
      for (const g of gtFrame) {
        const st = perTruth.get(g.id)!;
        st.missed++;
        st.wasTrackedPrevFrame = false;
      }
      continue;
    }

    // Build cost matrix (rows = truth, cols = predictions), matching cost < 1.0.
    const costs = gtFrame.map((g) =>
      predFrame.map((p) => {
        const iou = boxIou(g, p);
        if (iou >= minIou) return 1 - iou;
        if (maxDistPx !== undefined) {
          const dist = Math.hypot(centerX(g) - centerX(p), centerY(g) - centerY(p));
          if (dist <= maxDistPx) return 0.99 * (dist / Math.max(1e-6, maxDistPx));
        }
        return UNMATCHED_COST;
      }),
    );

    const matches = assign(costs, 1.0);
    const matchedPredSet = new Set<number>();

    for (let i = 0; i < gtFrame.length; i++) {
      const g = gtFrame[i];
      const st = perTruth.get(g.id)!;
      const predIdx = matches[i];
      if (predIdx >= 0 && costs[i][predIdx] < 1.0) {
        matchedPredSet.add(predIdx);
        const predId = predFrame[predIdx].id;
        matchedCount++;
        st.matched++;
        if (st.lastMatchedPredId !== null && st.lastMatchedPredId !== predId) {
          idSwitches++;
          st.idSwitches++;
        }
        if (st.hasBeenTracked && !st.wasTrackedPrevFrame) {
          fragmentations++;
          st.fragmentations++;
        }
        st.lastMatchedPredId = predId;
        st.hasBeenTracked = true;
        st.wasTrackedPrevFrame = true;
      } else {
        missedCount++;
        st.missed++;
        st.wasTrackedPrevFrame = false;
      }
    }

    falsePositiveCount += predFrame.length - matchedPredSet.size;
  }

  const totalTruth = truth.length;
  const totalPredicted = tracked.length;
  const mota =
    totalTruth > 0
      ? 1 - (missedCount + falsePositiveCount + idSwitches) / totalTruth
      : totalPredicted === 0
        ? 1
        : 0;

  return {
    truthTrackCount: perTruth.size,
    predictedTrackCount: new Set(tracked.map((b) => b.id)).size,
    totalTruth,
    totalPredicted,
    matchedCount,
    missedCount,
    falsePositiveCount,
    idSwitches,
    fragmentations,
    mota,
    perTruthTrack: Array.from(perTruth.entries())
      .sort(([a], [b]) => a - b)
      .map(([truthId, s]) => ({
        truthId,
        totalTruth: s.totalTruth,
        matched: s.matched,
        missed: s.missed,
        idSwitches: s.idSwitches,
        fragmentations: s.fragmentations,
      })),
  };
}
