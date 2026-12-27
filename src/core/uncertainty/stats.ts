import type {
  CovarianceEllipse,
  DistributionSummary,
  HistogramBin,
  QuantileSummary,
} from "./types";

/** 2-DOF chi-square square-root multipliers for 50%, 90%, and 95% ellipses. */
export const CHI2_2DOF_50 = Math.sqrt(-2 * Math.log(0.5)); // ~1.17741
export const CHI2_2DOF_90 = Math.sqrt(-2 * Math.log(0.1)); // ~2.14597
export const CHI2_2DOF_95 = Math.sqrt(-2 * Math.log(0.05)); // ~2.44775

/**
 * Computes linear-interpolated empirical quantile (Type 7, matching NumPy/R default)
 * on an already sorted ascending array of finite numbers.
 */
export function quantileSorted(sorted: readonly number[], q: number): number | null {
  const n = sorted.length;
  if (n === 0) return null;
  if (n === 1) return sorted[0];
  const clamped = Math.max(0, Math.min(1, q));
  const pos = clamped * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

export function summarizeQuantiles(
  values: readonly number[],
  totalAttempts: number,
): QuantileSummary {
  const finite = values.filter(Number.isFinite);
  const validCount = finite.length;
  const rejectedCount = Math.max(0, totalAttempts - validCount);
  if (validCount === 0) {
    return {
      kind: "empirical_perturbation_quantiles",
      p05: null,
      p10: null,
      p25: null,
      p50: null,
      p75: null,
      p90: null,
      p95: null,
      mean: null,
      std: null,
      iqr: null,
      width90: null,
      validCount: 0,
      rejectedCount,
    };
  }
  const sorted = [...finite].sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < validCount; i++) sum += sorted[i];
  const mean = sum / validCount;
  let sq = 0;
  for (let i = 0; i < validCount; i++) {
    const d = sorted[i] - mean;
    sq += d * d;
  }
  const std = validCount > 1 ? Math.sqrt(sq / (validCount - 1)) : 0;

  const p05 = quantileSorted(sorted, 0.05)!;
  const p10 = quantileSorted(sorted, 0.1)!;
  const p25 = quantileSorted(sorted, 0.25)!;
  const p50 = quantileSorted(sorted, 0.5)!;
  const p75 = quantileSorted(sorted, 0.75)!;
  const p90 = quantileSorted(sorted, 0.9)!;
  const p95 = quantileSorted(sorted, 0.95)!;

  return {
    kind: "empirical_perturbation_quantiles",
    p05,
    p10,
    p25,
    p50,
    p75,
    p90,
    p95,
    mean,
    std,
    iqr: p75 - p25,
    width90: p95 - p05,
    validCount,
    rejectedCount,
  };
}

export function buildHistogram(
  values: readonly number[],
  binCount = 20,
): HistogramBin[] {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return [];
  let min = finite[0];
  let max = finite[0];
  for (let i = 1; i < finite.length; i++) {
    if (finite[i] < min) min = finite[i];
    if (finite[i] > max) max = finite[i];
  }
  const nBins = Math.max(1, Math.min(60, Math.floor(binCount)));
  if (max - min <= 1e-12) {
    return [
      {
        start: min,
        end: max,
        count: finite.length,
        density: 1,
      },
    ];
  }
  const width = (max - min) / nBins;
  const counts = new Array<number>(nBins).fill(0);
  for (let i = 0; i < finite.length; i++) {
    const idx = Math.min(nBins - 1, Math.floor((finite[i] - min) / width));
    counts[idx]++;
  }
  return counts.map((count, i) => ({
    start: min + i * width,
    end: min + (i + 1) * width,
    count,
    density: count / finite.length,
  }));
}

export function summarizeDistribution(
  metric: string,
  unit: string,
  values: readonly number[],
  totalAttempts: number,
  binCount = 20,
): DistributionSummary {
  const finite = values.filter(Number.isFinite);
  const quantiles = summarizeQuantiles(finite, totalAttempts);
  let min: number | null = null;
  let max: number | null = null;
  if (finite.length > 0) {
    min = finite[0];
    max = finite[0];
    for (let i = 1; i < finite.length; i++) {
      if (finite[i] < min) min = finite[i];
      if (finite[i] > max) max = finite[i];
    }
  }
  return {
    metric,
    unit,
    quantiles,
    bins: buildHistogram(finite, binCount),
    min,
    max,
  };
}

/**
 * Computes a 2D covariance ellipse from paired (X, Y) Monte Carlo samples.
 * Handles zero-variance / degenerate 1D clouds without NaN.
 */
export function computeCovarianceEllipse(
  xs: readonly number[],
  ys: readonly number[],
  obsIndex: number,
  t: number,
  unit: "m" | "px",
): CovarianceEllipse | null {
  const n = Math.min(xs.length, ys.length);
  const validX: number[] = [];
  const validY: number[] = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) {
      validX.push(xs[i]);
      validY.push(ys[i]);
    }
  }
  const m = validX.length;
  if (m === 0) return null;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < m; i++) {
    sumX += validX[i];
    sumY += validY[i];
  }
  const meanX = sumX / m;
  const meanY = sumY / m;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  const denom = m > 1 ? m - 1 : 1;
  for (let i = 0; i < m; i++) {
    const dx = validX[i] - meanX;
    const dy = validY[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const covXX = m > 1 ? sxx / denom : 0;
  const covYY = m > 1 ? syy / denom : 0;
  const covXY = m > 1 ? sxy / denom : 0;

  // Closed-form eigenvalues of symmetric 2x2 matrix [[covXX, covXY], [covXY, covYY]]
  const trace = covXX + covYY;
  const diff = covXX - covYY;
  const disc = Math.sqrt(Math.max(0, diff * diff + 4 * covXY * covXY));
  const lambda1 = Math.max(0, 0.5 * (trace + disc));
  const lambda2 = Math.max(0, 0.5 * (trace - disc));

  const sigmaMajor = Math.sqrt(lambda1);
  const sigmaMinor = Math.sqrt(lambda2);
  const angleRad =
    Math.abs(covXY) <= 1e-15 && Math.abs(diff) <= 1e-15
      ? 0
      : 0.5 * Math.atan2(2 * covXY, diff);

  return {
    obsIndex,
    t,
    unit,
    meanX,
    meanY,
    covXX,
    covXY,
    covYY,
    semiMajor50: sigmaMajor * CHI2_2DOF_50,
    semiMinor50: sigmaMinor * CHI2_2DOF_50,
    semiMajor90: sigmaMajor * CHI2_2DOF_90,
    semiMinor90: sigmaMinor * CHI2_2DOF_90,
    semiMajor95: sigmaMajor * CHI2_2DOF_95,
    semiMinor95: sigmaMinor * CHI2_2DOF_95,
    angleRad,
    validCount: m,
  };
}
