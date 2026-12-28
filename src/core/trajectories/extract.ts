import type { Box } from "../math";
import { resolveContactProxy } from "./proxy";
import {
  computeKalmanSegment,
  computePolynomialSegment,
  computeRawSegment,
  computeSavitzkyGolaySegment,
  type ProjectedObservation,
} from "./smoothers";
import type {
  CoordinateFrame,
  DerivativeWindowComparison,
  MethodPeakSummary,
  Projector,
  TrajectoryBundle,
  TrajectoryExtractionOptions,
  TrajectoryGap,
  TrajectoryMethod,
  TrajectorySample,
  TrajectorySeries,
} from "./types";

const DEFAULT_MAX_GAP_S = 0.155;

function median(values: readonly number[]): number {
  const finite = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!finite.length) return NaN;
  const mid = Math.floor(finite.length / 2);
  return finite.length % 2 === 1
    ? finite[mid]
    : 0.5 * (finite[mid - 1] + finite[mid]);
}

function maxFinite(values: readonly number[]): number {
  let best = -Infinity;
  for (const v of values) {
    if (Number.isFinite(v) && v > best) best = v;
  }
  return best === -Infinity ? NaN : best;
}

function summarizeMethod(
  series: TrajectorySeries,
  rawPeakSpeed: number,
  rawPeakAcc: number,
): MethodPeakSummary {
  const peakSpeed = maxFinite(series.samples.map((s) => s.speed));
  const peakAcc = maxFinite(series.samples.map((s) => s.acc));
  const peakTangentialAccAbs = maxFinite(
    series.samples.map((s) => Math.abs(s.tangentialAcc)),
  );
  const medianWindowSamples = median(
    series.samples.map((s) => s.windowMeta.sampleCount),
  );
  const medianWindowDurationS = median(
    series.samples.map((s) => s.windowMeta.durationS),
  );

  const speedAttenuationRatio =
    Number.isFinite(peakSpeed) &&
    Number.isFinite(rawPeakSpeed) &&
    rawPeakSpeed > 0
      ? peakSpeed / rawPeakSpeed
      : NaN;

  const accAttenuationRatio =
    Number.isFinite(peakAcc) && Number.isFinite(rawPeakAcc) && rawPeakAcc > 0
      ? peakAcc / rawPeakAcc
      : NaN;

  return {
    method: series.method,
    medianWindowSamples,
    medianWindowDurationS,
    peakSpeed,
    peakAcc,
    peakTangentialAccAbs,
    speedAttenuationRatio,
    accAttenuationRatio,
  };
}

/**
 * Extracts separate raw, Savitzky-Golay, Kalman (RTS), and timestamp-aware
 * polynomial trajectory series for a single track without mutating input boxes.
 * Invalid projections are rejected (never substituted with meters).
 * Gaps exceeding maxGapS are recorded explicitly and never bridged by derivatives.
 */
export function extractTrajectoryBundle(
  rows: readonly Box[],
  project: Projector,
  options: TrajectoryExtractionOptions = {},
): TrajectoryBundle {
  const frame: CoordinateFrame = project ? "ground_meters" : "image_pixels";
  const isMetric = frame === "ground_meters";
  const maxGapS = options.maxGapS ?? DEFAULT_MAX_GAP_S;
  const minSpeedForHeading =
    options.minSpeedForHeading ?? (isMetric ? 0.35 : 3.5);

  // Immutable defensive copy sorted by timestamp (seconds).
  const sorted = rows
    .filter((b) => Number.isFinite(b.t))
    .map((b) => Object.freeze({ ...b }))
    .sort((a, b) => a.t - b.t);

  const projected: ProjectedObservation[] = [];
  let rejectedProjectionCount = 0;

  for (const box of sorted) {
    const resolved = resolveContactProxy(box, project, options.proxy);
    if (!Number.isFinite(resolved.X) || !Number.isFinite(resolved.Y)) {
      rejectedProjectionCount++;
      continue;
    }
    projected.push({
      id: box.id,
      t: box.t,
      rawBox: box,
      proxyPixel: resolved.rawPixel,
      proxyBias: resolved.bias,
      X: resolved.X,
      Y: resolved.Y,
      gapBefore: false,
      gapAfter: false,
    });
  }

  // Partition into contiguous non-gap segments and record explicit gap metadata.
  const gaps: TrajectoryGap[] = [];
  const segments: ProjectedObservation[][] = [];
  let currentSegment: ProjectedObservation[] = [];

  for (let i = 0; i < projected.length; i++) {
    const prev = projected[i - 1];
    const curr = projected[i];
    const hasGapBefore = prev ? curr.t - prev.t > maxGapS : false;
    const next = projected[i + 1];
    const hasGapAfter = next ? next.t - curr.t > maxGapS : false;

    const annotated: ProjectedObservation = {
      ...curr,
      gapBefore: hasGapBefore,
      gapAfter: hasGapAfter,
    };

    if (hasGapBefore && prev) {
      gaps.push({
        startTimeS: prev.t,
        endTimeS: curr.t,
        durationS: curr.t - prev.t,
        beforeIndex: i - 1,
        afterIndex: i,
      });
      if (currentSegment.length) segments.push(currentSegment);
      currentSegment = [annotated];
    } else {
      currentSegment.push(annotated);
    }
  }
  if (currentSegment.length) segments.push(currentSegment);

  const trackId = projected[0]?.id ?? sorted[0]?.id ?? null;

  const buildSeries = (
    method: TrajectoryMethod,
    runSegment: (seg: readonly ProjectedObservation[]) => TrajectorySample[],
  ): TrajectorySeries => ({
    trackId,
    method,
    frame,
    maxGapS,
    minSpeedForHeading,
    rejectedProjectionCount,
    gaps,
    samples: segments.flatMap((seg) => runSegment(seg)),
  });

  const raw = buildSeries("raw", (seg) =>
    computeRawSegment(seg, minSpeedForHeading),
  );
  const savitzkyGolay = buildSeries("savitzky_golay", (seg) =>
    computeSavitzkyGolaySegment(seg, minSpeedForHeading, options.savitzkyGolay),
  );
  const kalman = buildSeries("kalman", (seg) =>
    computeKalmanSegment(seg, minSpeedForHeading, isMetric, options.kalman),
  );
  const polynomial = buildSeries("polynomial", (seg) =>
    computePolynomialSegment(seg, minSpeedForHeading, options.polynomial),
  );

  const rawPeakSpeed = maxFinite(raw.samples.map((s) => s.speed));
  const rawPeakAcc = maxFinite(raw.samples.map((s) => s.acc));

  const windowComparison: DerivativeWindowComparison = {
    frame,
    raw: summarizeMethod(raw, rawPeakSpeed, rawPeakAcc),
    savitzkyGolay: summarizeMethod(savitzkyGolay, rawPeakSpeed, rawPeakAcc),
    kalman: summarizeMethod(kalman, rawPeakSpeed, rawPeakAcc),
    polynomial: summarizeMethod(polynomial, rawPeakSpeed, rawPeakAcc),
  };

  return {
    trackId,
    frame,
    maxGapS,
    rejectedProjectionCount,
    gaps,
    raw,
    savitzkyGolay,
    kalman,
    polynomial,
    windowComparison,
  };
}

/**
 * Convenience helper returning all tracks grouped by box.id as separate TrajectoryBundles.
 */
export function extractAllTrackBundles(
  rows: readonly Box[],
  project: Projector,
  options: TrajectoryExtractionOptions = {},
): TrajectoryBundle[] {
  const ids = Array.from(new Set(rows.map((b) => b.id)));
  return ids.map((id) =>
    extractTrajectoryBundle(
      rows.filter((b) => b.id === id),
      project,
      options,
    ),
  );
}

/**
 * Transitional adapter matching src/core/math.ts:path output shape so Agent 00
 * can swap in the extracted trajectory module without breaking existing consumers.
 * Preserves NaN for unavailable derivatives and does not mutate input rows.
 */
export function extractLegacyPath(
  rows: readonly Box[],
  project: Projector,
  gap: number,
  smooth = true,
) {
  const p = rows
    .map((b) => {
      const resolved = resolveContactProxy(b, project);
      return { ...b, X: resolved.X, Y: resolved.Y };
    })
    .filter((b) => Number.isFinite(b.X + b.Y));

  return p.map((b, i) => {
    let l = i;
    let r = i;
    while (l > 0 && i - l < (smooth ? 3 : 1) && p[l].t - p[l - 1].t <= gap) l--;
    while (
      r < p.length - 1 &&
      r - i < (smooth ? 3 : 1) &&
      p[r + 1].t - p[r].t <= gap
    )
      r++;
    const dt = p[r].t - p[l].t;
    const vx = (p[r].X - p[l].X) / dt;
    const vy = (p[r].Y - p[l].Y) / dt;
    const accComp = (k: "X" | "Y") =>
      (2 *
        ((p[r][k] - b[k]) / (p[r].t - b.t) -
          (b[k] - p[l][k]) / (b.t - p[l].t))) /
      dt;
    return {
      ...b,
      vx,
      vy,
      speed: Math.hypot(vx, vy),
      angle: Math.atan2(vy, vx),
      acc: Math.hypot(accComp("X"), accComp("Y")),
    };
  });
}
