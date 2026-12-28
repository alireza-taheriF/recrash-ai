import { calibrate, mc, path, refs, type Box, type Ref } from "./math";

export type TruthFrame = [time: number, vehicles: number[][]];

export type EvaluationMode = "geometry-only" | "color" | "neural";

export type ThroughputMetrics = {
  framesProcessed: number;
  totalDurationMs: number;
  msPerFrame: number | null;
  fps: number | null;
  totalDetections: number;
};

export type ExclusionBreakdown = {
  duplicates: number;
  outOfSchedule: number;
  invalidCoords: number;
  unmatchedLabelOrId: number;
};

export type PositionErrorSample = {
  targetId: number;
  predictedId: number;
  timeS: number;
  errorM: number;
  estX: number;
  estY: number;
  truthX: number;
  truthY: number;
  speedErrMps: number | null;
  accErrMps2: number | null;
  iou: number | null;
};

export type HistogramBin = {
  minM: number;
  maxM: number;
  count: number;
  frequency: number;
};

export type EvaluationFailureCode =
  | "invalid_calibration"
  | "zero_detections"
  | "zero_matches"
  | "high_missingness"
  | "id_switch"
  | "large_radial_error";

export type EvaluationFailure = {
  code: EvaluationFailureCode;
  severity: "error" | "warning";
  message: string;
  timeS?: number;
  targetId?: number;
  value?: number;
};

export type EvaluationOptions = {
  mode?: EvaluationMode;
  samplingHz?: number;
  timeToleranceS?: number;
  iouThreshold?: number;
  smooth?: boolean;
  gapMultiplier?: number;
  biasPx?: number;
  referencePoints?: Ref;
  mcNoisePx?: number;
  mcSeed?: number;
  mcSamples?: number;
  evaluateCoverage?: boolean;
  throughput?: ThroughputMetrics | null;
  largeErrorThresholdM?: number;
  analysisWidth?: number;
  analysisHeight?: number;
};

export type SyntheticTruthBox = {
  targetId: number;
  t: number;
  x: number;
  y: number;
  w: number;
  h: number;
  X: number;
  Y: number;
  headingRad: number;
  onScreen: boolean;
};

export type ScenarioEvaluationResult = {
  provenance: {
    mode: EvaluationMode;
    units: {
      position: "m";
      speed: "m/s";
      acceleration: "m/s^2";
      time: "s";
      angle: "rad";
      pixel: "px";
    };
    coordinateFrame: "world_ground_plane_m";
    realWorldClaim: false;
    config: {
      samplingHz: number;
      timeToleranceS: number;
      iouThreshold: number;
      smooth: boolean;
      gapS: number;
      biasPx: number;
      referencePointCount: number;
      mcNoisePx: number;
      mcSeed: number;
      mcSamples: number;
      analysisWidth: number;
      analysisHeight: number;
    };
  };
  calibrationValid: boolean;
  calibrationDiagnostics: {
    rmsePx: number;
    rmseM: number;
    condition: number;
  } | null;
  accounting: {
    total: number;
    matched: number;
    missing: number;
    excluded: number;
    exclusionBreakdown: ExclusionBreakdown;
    onScreenTotal: number;
    offScreenTotal: number;
  };
  position: {
    mae: number | null;
    rmse: number | null;
    median: number | null;
    p95: number | null;
    max: number | null;
    samples: PositionErrorSample[];
  };
  kinematics: {
    speedMae: number | null;
    speedRmse: number | null;
    speedMatched: number;
    speedMissing: number;
    accMae: number | null;
    accRmse: number | null;
    accMatched: number;
    accMissing: number;
    headingMaeRad: number | null;
  };
  detection: {
    truePositives: number;
    falsePositives: number;
    falseNegatives: number;
    precision: number | null;
    recall: number | null;
    f1: number | null;
    meanIoU: number | null;
    medianIoU: number | null;
    iouThreshold: number;
  };
  identity: {
    idSwitches: number;
    trackFragmentations: number;
    dominantIdFraction: number | null;
    uniquePredictedIds: number;
    continuityRatio: number | null;
  };
  coverage: {
    nominalCoverage: 0.9;
    empiricalCoverage: number | null;
    covered: number;
    evaluated: number;
    droppedTrials: number;
    noisePx: number;
    seed: number;
    samples: number;
  };
  throughput: ThroughputMetrics | null;
  histogram: HistogramBin[];
  failures: EvaluationFailure[];
};

const DEFAULT_HZ = 10;
const DEFAULT_TOLERANCE = 0.0001;

// Fixed sampling protocol for the two painted targets in the development clips.
// The denominator is built before looking at detections, including off-screen targets.
export function evaluatePaintedTracks(
  rows: Box[],
  frames: TruthFrame[],
  biasPx = 0,
) {
  const projection = calibrate(
    refs.map(([x, y, u, v], i) => [x + (i ? 0 : biasPx), y, u, v]),
  );
  if (!projection) return null;
  const eligible = new Map<string, number[]>();
  for (const [t, targets] of frames) {
    const tick = Math.round(t * DEFAULT_HZ);
    if (Math.abs(tick / DEFAULT_HZ - t) > DEFAULT_TOLERANCE) continue;
    targets.slice(0, 2).forEach(([x, y], i) => {
      if (Number.isFinite(x) && Number.isFinite(y))
        eligible.set(tick + "/" + (i + 1), [x, y]);
    });
  }
  const total = eligible.size;
  const errors: [id: number, time: number, distance: number][] = [];
  for (const id of [1, 2]) {
    const observations = rows.filter(
      (b) => b.id === id && b.label === (id === 1 ? "blue" : "red"),
    );
    for (const { t, X, Y } of path(observations, projection, 0.16)) {
      const tick = Math.round(t * DEFAULT_HZ);
      if (Math.abs(tick / DEFAULT_HZ - t) > DEFAULT_TOLERANCE) continue;
      const key = tick + "/" + id;
      const target = eligible.get(key);
      if (!target) continue;
      errors.push([id, t, Math.hypot(X - target[0], Y - target[1])]);
      eligible.delete(key);
    }
  }
  const matched = errors.length;
  return {
    errors,
    matched,
    total,
    missing: eligible.size,
    excluded: rows.length - matched,
    mae: matched ? errors.reduce((a, b) => a + b[2], 0) / matched : null,
    rmse: matched
      ? Math.sqrt(errors.reduce((a, b) => a + b[2] ** 2, 0) / matched)
      : null,
  };
}

/**
 * Projects a synthetic vehicle pose (X, Y, headingRad) using the development
 * camera model (u = 240 + 13X - 7.5Y, v = 135 + 5X + 9Y - 11Z at 480x270)
 * to obtain an axis-aligned reference bounding box for IoU evaluation.
 */
export function projectSyntheticVehicleBox(
  targetId: number,
  t: number,
  X: number,
  Y: number,
  headingRad = 0,
  analysisWidth = 480,
  analysisHeight = 270,
): SyntheticTruthBox {
  const sx = analysisWidth / 480;
  const sy = analysisHeight / 270;
  const cos = Math.cos(headingRad);
  const sin = Math.sin(headingRad);
  // Matches vehicle body extents in research/generate.py (half-length 2.24m, half-width 0.94m, roof z=1.26m)
  const corners: [number, number, number][] = [];
  for (const dl of [-2.24, 2.24]) {
    for (const dw of [-0.94, 0.94]) {
      const wx = X + dl * cos - dw * sin;
      const wy = Y + dw * cos + dl * sin;
      corners.push([wx, wy, 0.18], [wx, wy, 1.26]);
    }
  }
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [wx, wy, wz] of corners) {
    const u = (240 + 13 * wx - 7.5 * wy) * sx;
    const v = (135 + 5 * wx + 9 * wy - 11 * wz) * sy;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const cMinU = Math.max(0, Math.min(analysisWidth, minU));
  const cMaxU = Math.max(0, Math.min(analysisWidth, maxU));
  const cMinV = Math.max(0, Math.min(analysisHeight, minV));
  const cMaxV = Math.max(0, Math.min(analysisHeight, maxV));
  const w = Math.max(0, cMaxU - cMinU);
  const h = Math.max(0, cMaxV - cMinV);
  const onScreen = w > 1 && h > 1;
  return {
    targetId,
    t,
    x: cMinU,
    y: cMinV,
    w,
    h,
    X,
    Y,
    headingRad,
    onScreen,
  };
}

export function computeIoU(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): number {
  if (
    !Number.isFinite(a.x + a.y + a.w + a.h + b.x + b.y + b.w + b.h) ||
    a.w <= 0 ||
    a.h <= 0 ||
    b.w <= 0 ||
    b.h <= 0
  ) {
    return 0;
  }
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor(sorted.length * q)),
  );
  return sorted[idx];
}

function mean(values: number[]): number | null {
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function rmse(values: number[]): number | null {
  if (!values.length) return null;
  return Math.sqrt(values.reduce((a, b) => a + b * b, 0) / values.length);
}

function wrapAngleRad(diff: number): number {
  let d = diff % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
}

export function buildErrorHistogram(
  values: number[],
  binCount = 10,
): HistogramBin[] {
  const finite = values.filter(Number.isFinite);
  if (!finite.length || binCount < 1) return [];
  const maxVal = Math.max(...finite);
  const minVal = Math.min(...finite);
  const span = maxVal - minVal;
  if (span === 0) {
    return [
      {
        minM: minVal,
        maxM: maxVal,
        count: finite.length,
        frequency: 1,
      },
    ];
  }
  const width = span / binCount;
  const counts = new Array<number>(binCount).fill(0);
  for (const v of finite) {
    const idx = Math.min(binCount - 1, Math.floor((v - minVal) / width));
    counts[idx]++;
  }
  return counts.map((count, i) => ({
    minM: minVal + i * width,
    maxM: minVal + (i + 1) * width,
    count,
    frequency: count / finite.length,
  }));
}

type TruthKinematicsEntry = {
  X: number;
  Y: number;
  headingRad: number;
  speed: number | null;
  acc: number | null;
  box: SyntheticTruthBox;
};

function buildTruthSchedule(
  frames: TruthFrame[],
  samplingHz: number,
  timeToleranceS: number,
  analysisWidth: number,
  analysisHeight: number,
) {
  const byTarget = new Map<
    number,
    { tick: number; t: number; X: number; Y: number; headingRad: number }[]
  >();
  for (const [t, targets] of frames) {
    const tick = Math.round(t * samplingHz);
    if (Math.abs(tick / samplingHz - t) > timeToleranceS) continue;
    targets.forEach((coords, i) => {
      const [x, y, heading = 0] = coords;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const targetId = i + 1;
      const list = byTarget.get(targetId) ?? [];
      // Deduplicate identical tick in truth if any
      if (!list.some((item) => item.tick === tick)) {
        list.push({
          tick,
          t,
          X: x,
          Y: y,
          headingRad: Number.isFinite(heading) ? heading : 0,
        });
      }
      byTarget.set(targetId, list);
    });
  }

  const schedule = new Map<string, TruthKinematicsEntry>();
  const ticksByTarget = new Map<number, number[]>();

  for (const [targetId, list] of byTarget.entries()) {
    list.sort((a, b) => a.tick - b.tick);
    ticksByTarget.set(
      targetId,
      list.map((item) => item.tick),
    );
    for (let i = 0; i < list.length; i++) {
      const curr = list[i];
      const prev = i > 0 ? list[i - 1] : null;
      const next = i < list.length - 1 ? list[i + 1] : null;
      let speed: number | null = null;
      let acc: number | null = null;
      if (prev && next) {
        const dt = next.t - prev.t;
        const dtL = curr.t - prev.t;
        const dtR = next.t - curr.t;
        if (dt > 0 && dtL > 0 && dtR > 0) {
          const vx = (next.X - prev.X) / dt;
          const vy = (next.Y - prev.Y) / dt;
          speed = Math.hypot(vx, vy);
          const ax =
            (2 * ((next.X - curr.X) / dtR - (curr.X - prev.X) / dtL)) / dt;
          const ay =
            (2 * ((next.Y - curr.Y) / dtR - (curr.Y - prev.Y) / dtL)) / dt;
          acc = Math.hypot(ax, ay);
        }
      } else if (next && next.t > curr.t) {
        speed = Math.hypot(
          (next.X - curr.X) / (next.t - curr.t),
          (next.Y - curr.Y) / (next.t - curr.t),
        );
      } else if (prev && curr.t > prev.t) {
        speed = Math.hypot(
          (curr.X - prev.X) / (curr.t - prev.t),
          (curr.Y - prev.Y) / (curr.t - prev.t),
        );
      }
      const box = projectSyntheticVehicleBox(
        targetId,
        curr.t,
        curr.X,
        curr.Y,
        curr.headingRad,
        analysisWidth,
        analysisHeight,
      );
      schedule.set(`${curr.tick}/${targetId}`, {
        X: curr.X,
        Y: curr.Y,
        headingRad: curr.headingRad,
        speed,
        acc,
        box,
      });
    }
  }
  return { schedule, ticksByTarget };
}

/**
 * Generates ideal geometry-only observation boxes directly from truth poses
 * (with optional seeded pixel noise) so geometry/homography/derivative error
 * can be evaluated independently of any detector.
 */
export function buildGeometryOnlyBoxes(
  frames: TruthFrame[],
  options: {
    samplingHz?: number;
    timeToleranceS?: number;
    noisePx?: number;
    seed?: number;
    analysisWidth?: number;
    analysisHeight?: number;
  } = {},
): Box[] {
  const samplingHz = options.samplingHz ?? DEFAULT_HZ;
  const timeToleranceS = options.timeToleranceS ?? DEFAULT_TOLERANCE;
  const noisePx = options.noisePx ?? 0;
  let seed = (options.seed ?? 1337) >>> 0;
  const analysisWidth = options.analysisWidth ?? 480;
  const analysisHeight = options.analysisHeight ?? 270;
  const sx = analysisWidth / 480;
  const sy = analysisHeight / 270;

  const rand = () => {
    if (!noisePx) return 0;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * Math.sqrt(12) * noisePx;
  };

  const out: Box[] = [];
  for (const [t, targets] of frames) {
    const tick = Math.round(t * samplingHz);
    if (Math.abs(tick / samplingHz - t) > timeToleranceS) continue;
    targets.forEach(([x, y, heading = 0], i) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const targetId = i + 1;
      const box = projectSyntheticVehicleBox(
        targetId,
        t,
        x,
        y,
        heading,
        analysisWidth,
        analysisHeight,
      );
      if (!box.onScreen) return;
      // Place bottom-center exactly at projected ground contact (X, Y, Z=0)
      const uGround = (240 + 13 * x - 7.5 * y) * sx + rand();
      const vGround = (135 + 5 * x + 9 * y) * sy + rand();
      const w = Math.max(8, box.w);
      const h = Math.max(8, vGround - box.y);
      out.push({
        id: targetId,
        t,
        x: uGround - w / 2,
        y: vGround - h,
        w,
        h,
        label: "car",
        score: 1,
      });
    });
  }
  return out;
}

/**
 * Comprehensive scenario evaluator supporting geometry-only, color, and neural
 * modes. Builds the reference denominator strictly before inspecting detections,
 * preserves missingness and null metrics, and computes position, kinematic,
 * detection (precision/recall/IoU), identity continuity, coverage, histogram,
 * and failure diagnostics.
 */
export function evaluateScenario(
  rows: Box[],
  frames: TruthFrame[],
  options: EvaluationOptions = {},
): ScenarioEvaluationResult {
  const mode: EvaluationMode = options.mode ?? "color";
  const samplingHz = options.samplingHz ?? DEFAULT_HZ;
  const timeToleranceS = options.timeToleranceS ?? DEFAULT_TOLERANCE;
  const iouThreshold = options.iouThreshold ?? 0.5;
  const smooth = options.smooth ?? true;
  const gapMultiplier = options.gapMultiplier ?? 1.6;
  const gapS = gapMultiplier / samplingHz;
  const biasPx = options.biasPx ?? 0;
  const mcNoisePx = options.mcNoisePx ?? 1.5;
  const mcSeed = options.mcSeed ?? 13;
  const mcSamples = options.mcSamples ?? 120;
  const evaluateCoverage = options.evaluateCoverage ?? false;
  const largeErrorThresholdM = options.largeErrorThresholdM ?? 1.0;
  const analysisWidth = options.analysisWidth ?? 480;
  const analysisHeight = options.analysisHeight ?? 270;

  const baseRefs: Ref = options.referencePoints ?? refs;
  const shiftedRefs: Ref = baseRefs.map(([x, y, u, v], i) => [
    x + (i === 0 ? biasPx : 0),
    y,
    u,
    v,
  ]);
  const projection = calibrate(shiftedRefs);

  const { schedule, ticksByTarget } = buildTruthSchedule(
    frames,
    samplingHz,
    timeToleranceS,
    analysisWidth,
    analysisHeight,
  );

  const total = schedule.size;
  let onScreenTotal = 0;
  let offScreenTotal = 0;
  for (const entry of schedule.values()) {
    if (entry.box.onScreen) onScreenTotal++;
    else offScreenTotal++;
  }

  const config = {
    samplingHz,
    timeToleranceS,
    iouThreshold,
    smooth,
    gapS,
    biasPx,
    referencePointCount: shiftedRefs.length,
    mcNoisePx,
    mcSeed,
    mcSamples,
    analysisWidth,
    analysisHeight,
  };

  const provenance = {
    mode,
    units: {
      position: "m" as const,
      speed: "m/s" as const,
      acceleration: "m/s^2" as const,
      time: "s" as const,
      angle: "rad" as const,
      pixel: "px" as const,
    },
    coordinateFrame: "world_ground_plane_m" as const,
    realWorldClaim: false as const,
    config,
  };

  const failures: EvaluationFailure[] = [];

  if (!projection) {
    failures.push({
      code: "invalid_calibration",
      severity: "error",
      message:
        "Calibration failed (degenerate, ill-conditioned, or non-finite reference points).",
    });
    return {
      provenance,
      calibrationValid: false,
      calibrationDiagnostics: null,
      accounting: {
        total,
        matched: 0,
        missing: total,
        excluded: rows.length,
        exclusionBreakdown: {
          duplicates: 0,
          outOfSchedule: 0,
          invalidCoords: rows.length,
          unmatchedLabelOrId: 0,
        },
        onScreenTotal,
        offScreenTotal,
      },
      position: {
        mae: null,
        rmse: null,
        median: null,
        p95: null,
        max: null,
        samples: [],
      },
      kinematics: {
        speedMae: null,
        speedRmse: null,
        speedMatched: 0,
        speedMissing: total,
        accMae: null,
        accRmse: null,
        accMatched: 0,
        accMissing: total,
        headingMaeRad: null,
      },
      detection: {
        truePositives: 0,
        falsePositives: 0,
        falseNegatives: onScreenTotal,
        precision: null,
        recall: onScreenTotal > 0 ? 0 : null,
        f1: null,
        meanIoU: null,
        medianIoU: null,
        iouThreshold,
      },
      identity: {
        idSwitches: 0,
        trackFragmentations: 0,
        dominantIdFraction: null,
        uniquePredictedIds: 0,
        continuityRatio: null,
      },
      coverage: {
        nominalCoverage: 0.9,
        empiricalCoverage: null,
        covered: 0,
        evaluated: 0,
        droppedTrials: 0,
        noisePx: mcNoisePx,
        seed: mcSeed,
        samples: mcSamples,
      },
      throughput: options.throughput ?? null,
      histogram: [],
      failures,
    };
  }

  // Group valid rows by predicted track id and compute kinematics via path()
  const rowsByTrack = new Map<number, Box[]>();
  const exclusionBreakdown: ExclusionBreakdown = {
    duplicates: 0,
    outOfSchedule: 0,
    invalidCoords: 0,
    unmatchedLabelOrId: 0,
  };

  const validRows: Box[] = [];
  for (const row of rows) {
    if (
      !Number.isFinite(row.t) ||
      !Number.isFinite(row.x) ||
      !Number.isFinite(row.y) ||
      !Number.isFinite(row.w) ||
      !Number.isFinite(row.h)
    ) {
      exclusionBreakdown.invalidCoords++;
      continue;
    }
    if (mode === "color") {
      const expectedLabel =
        row.id === 1 ? "blue" : row.id === 2 ? "red" : null;
      if (!expectedLabel || row.label !== expectedLabel) {
        exclusionBreakdown.unmatchedLabelOrId++;
        continue;
      }
    }
    validRows.push(row);
    const list = rowsByTrack.get(row.id) ?? [];
    list.push(row);
    rowsByTrack.set(row.id, list);
  }

  // Compute projected trajectories per track ID
  const trackPaths = new Map<
    number,
    { raw: Box[]; points: ReturnType<typeof path> }
  >();
  for (const [trackId, trackRows] of rowsByTrack.entries()) {
    const sorted = [...trackRows].sort((a, b) => a.t - b.t);
    trackPaths.set(trackId, {
      raw: sorted,
      points: path(sorted, projection, gapS, smooth),
    });
  }

  // Index projected observations by tick
  type ProjectedObs = {
    trackId: number;
    trackIndex: number;
    box: Box;
    point: ReturnType<typeof path>[number];
  };
  const obsByTick = new Map<number, ProjectedObs[]>();
  const uniquePredictedIds = new Set<number>();

  for (const [trackId, { points }] of trackPaths.entries()) {
    uniquePredictedIds.add(trackId);
    points.forEach((pt, idx) => {
      const tick = Math.round(pt.t * samplingHz);
      if (Math.abs(tick / samplingHz - pt.t) > timeToleranceS) {
        exclusionBreakdown.outOfSchedule++;
        return;
      }
      const list = obsByTick.get(tick) ?? [];
      list.push({ trackId, trackIndex: idx, box: pt, point: pt });
      obsByTick.set(tick, list);
    });
  }

  // Match observations to scheduled truth entries
  const samples: PositionErrorSample[] = [];
  const matchedKeySet = new Set<string>();
  const matchedPredIdByTargetTick = new Map<number, Map<number, number>>();
  const matchedTrackRef = new Map<
    string,
    { trackId: number; trackIndex: number; truthSpeed: number | null }
  >();

  // Detection metrics accumulators (IoU based on on-screen truth boxes)
  let tp = 0;
  let fp = 0;
  let fn = 0;
  const matchedIoUs: number[] = [];

  // Collect all unique ticks present in truth schedule
  const allTicks = Array.from(
    new Set(
      Array.from(schedule.keys()).map((k) => Number(k.split("/")[0])),
    ),
  ).sort((a, b) => a - b);

  for (const tick of allTicks) {
    const tickObs = obsByTick.get(tick) ?? [];
    const truthEntriesAtTick: { targetId: number; entry: TruthKinematicsEntry }[] =
      [];
    for (const targetId of ticksByTarget.keys()) {
      const entry = schedule.get(`${tick}/${targetId}`);
      if (entry) truthEntriesAtTick.push({ targetId, entry });
    }

    // 1) Detection IoU evaluation (on-screen truth boxes vs predicted boxes at this tick)
    const onScreenTruth = truthEntriesAtTick.filter((t) => t.entry.box.onScreen);
    const usedObsForDet = new Set<number>();
    const usedTruthForDet = new Set<number>();
    const candidatePairs: { oi: number; ti: number; iou: number }[] = [];
    for (let oi = 0; oi < tickObs.length; oi++) {
      for (let ti = 0; ti < onScreenTruth.length; ti++) {
        const iou = computeIoU(tickObs[oi].box, onScreenTruth[ti].entry.box);
        if (iou >= iouThreshold) {
          candidatePairs.push({ oi, ti, iou });
        }
      }
    }
    candidatePairs.sort((a, b) => b.iou - a.iou);
    for (const pair of candidatePairs) {
      if (usedObsForDet.has(pair.oi) || usedTruthForDet.has(pair.ti)) continue;
      usedObsForDet.add(pair.oi);
      usedTruthForDet.add(pair.ti);
      tp++;
      matchedIoUs.push(pair.iou);
    }
    fp += tickObs.length - usedObsForDet.size;
    fn += onScreenTruth.length - usedTruthForDet.size;

    // 2) Position & identity matching
    if (mode === "color" || mode === "geometry-only") {
      // Deterministic target-ID matching; first valid observation wins, rest are duplicates
      for (const obs of tickObs) {
        const key = `${tick}/${obs.trackId}`;
        const truth = schedule.get(key);
        if (!truth) {
          exclusionBreakdown.unmatchedLabelOrId++;
          continue;
        }
        if (matchedKeySet.has(key)) {
          exclusionBreakdown.duplicates++;
          continue;
        }
        matchedKeySet.add(key);
        const errM = Math.hypot(
          obs.point.X - truth.X,
          obs.point.Y - truth.Y,
        );
        const speedErr =
          truth.speed !== null && Number.isFinite(obs.point.speed)
            ? Math.abs(obs.point.speed - truth.speed)
            : null;
        const accErr =
          truth.acc !== null && Number.isFinite(obs.point.acc)
            ? Math.abs(obs.point.acc - truth.acc)
            : null;
        const iou = truth.box.onScreen
          ? computeIoU(obs.box, truth.box)
          : null;
        samples.push({
          targetId: obs.trackId,
          predictedId: obs.trackId,
          timeS: obs.point.t,
          errorM: errM,
          estX: obs.point.X,
          estY: obs.point.Y,
          truthX: truth.X,
          truthY: truth.Y,
          speedErrMps: speedErr,
          accErrMps2: accErr,
          iou,
        });
        let targetMap = matchedPredIdByTargetTick.get(obs.trackId);
        if (!targetMap) {
          targetMap = new Map();
          matchedPredIdByTargetTick.set(obs.trackId, targetMap);
        }
        targetMap.set(tick, obs.trackId);
        matchedTrackRef.set(key, {
          trackId: obs.trackId,
          trackIndex: obs.trackIndex,
          truthSpeed: truth.speed,
        });
      }
    } else {
      // Neural mode: class-agnostic spatial association to nearest truth target (within 5 m gate)
      const pairs: {
        oi: number;
        targetId: number;
        entry: TruthKinematicsEntry;
        dist: number;
      }[] = [];
      for (let oi = 0; oi < tickObs.length; oi++) {
        for (const { targetId, entry } of truthEntriesAtTick) {
          const dist = Math.hypot(
            tickObs[oi].point.X - entry.X,
            tickObs[oi].point.Y - entry.Y,
          );
          if (dist <= 5.0) {
            pairs.push({ oi, targetId, entry, dist });
          }
        }
      }
      pairs.sort((a, b) => a.dist - b.dist);
      const usedObs = new Set<number>();
      for (const pair of pairs) {
        const key = `${tick}/${pair.targetId}`;
        if (usedObs.has(pair.oi) || matchedKeySet.has(key)) continue;
        usedObs.add(pair.oi);
        matchedKeySet.add(key);
        const obs = tickObs[pair.oi];
        const truth = pair.entry;
        const speedErr =
          truth.speed !== null && Number.isFinite(obs.point.speed)
            ? Math.abs(obs.point.speed - truth.speed)
            : null;
        const accErr =
          truth.acc !== null && Number.isFinite(obs.point.acc)
            ? Math.abs(obs.point.acc - truth.acc)
            : null;
        const iou = truth.box.onScreen
          ? computeIoU(obs.box, truth.box)
          : null;
        samples.push({
          targetId: pair.targetId,
          predictedId: obs.trackId,
          timeS: obs.point.t,
          errorM: pair.dist,
          estX: obs.point.X,
          estY: obs.point.Y,
          truthX: truth.X,
          truthY: truth.Y,
          speedErrMps: speedErr,
          accErrMps2: accErr,
          iou,
        });
        let targetMap = matchedPredIdByTargetTick.get(pair.targetId);
        if (!targetMap) {
          targetMap = new Map();
          matchedPredIdByTargetTick.set(pair.targetId, targetMap);
        }
        targetMap.set(tick, obs.trackId);
        matchedTrackRef.set(key, {
          trackId: obs.trackId,
          trackIndex: obs.trackIndex,
          truthSpeed: truth.speed,
        });
      }
      exclusionBreakdown.unmatchedLabelOrId += tickObs.length - usedObs.size;
    }
  }

  // Count observations at ticks not in the truth schedule at all
  const truthTickSet = new Set(allTicks);
  for (const [tick, obsList] of obsByTick.entries()) {
    if (!truthTickSet.has(tick)) {
      exclusionBreakdown.outOfSchedule += obsList.length;
    }
  }

  const matched = samples.length;
  const missing = total - matched;
  const excluded = rows.length - matched;

  // Position error statistics
  const distValues = samples.map((s) => s.errorM);
  const sortedDist = [...distValues].sort((a, b) => a - b);

  // Kinematic error statistics
  const speedErrors: number[] = [];
  const accErrors: number[] = [];
  const headingErrors: number[] = [];
  for (const s of samples) {
    if (s.speedErrMps !== null) speedErrors.push(s.speedErrMps);
    if (s.accErrMps2 !== null) accErrors.push(s.accErrMps2);
  }
  // Heading error for moving targets (truth speed > 0.5 m/s)
  for (const [key, ref] of matchedTrackRef.entries()) {
    const truth = schedule.get(key);
    const track = trackPaths.get(ref.trackId);
    if (!truth || !track) continue;
    const pt = track.points[ref.trackIndex];
    if (
      truth.speed !== null &&
      truth.speed > 0.5 &&
      pt &&
      Number.isFinite(pt.angle)
    ) {
      headingErrors.push(wrapAngleRad(pt.angle - truth.headingRad));
    }
  }

  // Identity continuity metrics
  let idSwitches = 0;
  let trackFragmentations = 0;
  let totalTransitions = 0;
  const dominantFractions: number[] = [];

  for (const [targetId, ticks] of ticksByTarget.entries()) {
    const predMap = matchedPredIdByTargetTick.get(targetId);
    if (!predMap || predMap.size === 0) continue;
    let lastPredId: number | null = null;
    let wasMatched = false;
    let hadMatchBefore = false;
    const idCounts = new Map<number, number>();

    for (const tick of ticks) {
      const predId = predMap.get(tick);
      if (predId !== undefined) {
        idCounts.set(predId, (idCounts.get(predId) ?? 0) + 1);
        if (lastPredId !== null) {
          totalTransitions++;
          if (predId !== lastPredId) idSwitches++;
        }
        if (hadMatchBefore && !wasMatched) {
          trackFragmentations++;
        }
        lastPredId = predId;
        wasMatched = true;
        hadMatchBefore = true;
      } else {
        wasMatched = false;
      }
    }
    const maxCount = Math.max(...idCounts.values());
    dominantFractions.push(maxCount / predMap.size);
  }

  const continuityRatio =
    totalTransitions > 0 ? 1 - idSwitches / totalTransitions : null;

  // Detection precision / recall / F1 / IoU
  const precision = tp + fp > 0 ? tp / (tp + fp) : null;
  const recall = tp + fn > 0 ? tp / (tp + fn) : null;
  const f1 =
    precision !== null && recall !== null && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : null;
  const sortedIoUs = [...matchedIoUs].sort((a, b) => a - b);

  // Monte Carlo empirical coverage evaluation (optional, deterministic)
  let covered = 0;
  let evaluated = 0;
  let droppedTrials = 0;
  if (evaluateCoverage && matched > 0) {
    for (const [, ref] of matchedTrackRef.entries()) {
      if (ref.truthSpeed === null) continue;
      const track = trackPaths.get(ref.trackId);
      if (!track) continue;
      const pt = track.points[ref.trackIndex];
      if (!pt || !Number.isFinite(pt.speed)) continue;
      const [lo, hi, dropped] = mc(
        track.raw,
        shiftedRefs,
        gapS,
        ref.trackIndex,
        mcNoisePx,
        mcSeed + ref.trackIndex * 31 + ref.trackId * 7,
        mcSamples,
        smooth,
      );
      droppedTrials += dropped;
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        evaluated++;
        if (ref.truthSpeed >= lo && ref.truthSpeed <= hi) covered++;
      }
    }
  }

  // Failure diagnostics
  if (rows.length === 0) {
    failures.push({
      code: "zero_detections",
      severity: "error",
      message: `No detections were produced in ${mode} mode.`,
    });
  } else if (matched === 0) {
    failures.push({
      code: "zero_matches",
      severity: "error",
      message: `${rows.length} input rows produced 0 valid matches against ${total} scheduled targets.`,
    });
  }
  if (total > 0 && missing / total > 0.1) {
    failures.push({
      code: "high_missingness",
      severity: "warning",
      message: `${missing} of ${total} (${((missing / total) * 100).toFixed(1)}%) eligible reference targets were missed.`,
      value: missing / total,
    });
  }
  if (idSwitches > 0) {
    failures.push({
      code: "id_switch",
      severity: "warning",
      message: `Detected ${idSwitches} identity switch(es) across tracked targets.`,
      value: idSwitches,
    });
  }
  for (const s of samples) {
    if (s.errorM > largeErrorThresholdM) {
      failures.push({
        code: "large_radial_error",
        severity: "warning",
        message: `Target ${s.targetId} radial error ${s.errorM.toFixed(3)} m at t=${s.timeS.toFixed(2)} s exceeds ${largeErrorThresholdM.toFixed(2)} m.`,
        timeS: s.timeS,
        targetId: s.targetId,
        value: s.errorM,
      });
    }
  }

  return {
    provenance,
    calibrationValid: true,
    calibrationDiagnostics: {
      rmsePx: projection.diagnostics.rmsePx,
      rmseM: projection.diagnostics.rmseM,
      condition: projection.diagnostics.condition,
    },
    accounting: {
      total,
      matched,
      missing,
      excluded,
      exclusionBreakdown,
      onScreenTotal,
      offScreenTotal,
    },
    position: {
      mae: mean(distValues),
      rmse: rmse(distValues),
      median: quantile(sortedDist, 0.5),
      p95: quantile(sortedDist, 0.95),
      max: sortedDist.length ? sortedDist[sortedDist.length - 1] : null,
      samples,
    },
    kinematics: {
      speedMae: mean(speedErrors),
      speedRmse: rmse(speedErrors),
      speedMatched: speedErrors.length,
      speedMissing: total - speedErrors.length,
      accMae: mean(accErrors),
      accRmse: rmse(accErrors),
      accMatched: accErrors.length,
      accMissing: total - accErrors.length,
      headingMaeRad: mean(headingErrors),
    },
    detection: {
      truePositives: tp,
      falsePositives: fp,
      falseNegatives: fn,
      precision,
      recall,
      f1,
      meanIoU: mean(matchedIoUs),
      medianIoU: quantile(sortedIoUs, 0.5),
      iouThreshold,
    },
    identity: {
      idSwitches,
      trackFragmentations,
      dominantIdFraction: mean(dominantFractions),
      uniquePredictedIds: uniquePredictedIds.size,
      continuityRatio,
    },
    coverage: {
      nominalCoverage: 0.9,
      empiricalCoverage: evaluated > 0 ? covered / evaluated : null,
      covered,
      evaluated,
      droppedTrials,
      noisePx: mcNoisePx,
      seed: mcSeed,
      samples: mcSamples,
    },
    throughput: options.throughput ?? null,
    histogram: buildErrorHistogram(distValues, 10),
    failures,
  };
}

export function formatEvaluationCsv(result: ScenarioEvaluationResult): string {
  const header =
    "mode,target_id,predicted_id,time_s,error_m,est_x_m,est_y_m,truth_x_m,truth_y_m,speed_err_mps,acc_err_mps2,iou";
  const lines = result.position.samples.map((s) =>
    [
      result.provenance.mode,
      s.targetId,
      s.predictedId,
      s.timeS.toFixed(4),
      s.errorM.toFixed(6),
      s.estX.toFixed(6),
      s.estY.toFixed(6),
      s.truthX.toFixed(6),
      s.truthY.toFixed(6),
      s.speedErrMps !== null ? s.speedErrMps.toFixed(6) : "",
      s.accErrMps2 !== null ? s.accErrMps2.toFixed(6) : "",
      s.iou !== null ? s.iou.toFixed(6) : "",
    ].join(","),
  );
  return [header, ...lines].join("\n") + "\n";
}

export function formatEvaluationConfigJson(
  result: ScenarioEvaluationResult,
): string {
  return JSON.stringify(
    {
      provenance: result.provenance,
      calibrationValid: result.calibrationValid,
      calibrationDiagnostics: result.calibrationDiagnostics,
      accounting: result.accounting,
      summary: {
        position: {
          mae_m: result.position.mae,
          rmse_m: result.position.rmse,
          median_m: result.position.median,
          p95_m: result.position.p95,
          max_m: result.position.max,
        },
        kinematics: result.kinematics,
        detection: result.detection,
        identity: result.identity,
        coverage: result.coverage,
        throughput: result.throughput,
      },
      failures: result.failures,
    },
    null,
    2,
  );
}
