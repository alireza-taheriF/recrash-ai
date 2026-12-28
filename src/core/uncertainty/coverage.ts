import type { TruthFrame } from "../evaluation";
import type { UncertaintyResult } from "./types";

/**
 * Post-hoc empirical coverage & width report comparing simulated perturbation
 * quantiles/ellipses against external reference truth.
 *
 * IMPORTANT: This module is strictly for post-hoc evaluation (like src/core/evaluation.ts).
 * It must NEVER be imported by inference, calibration, tracking, or reconstruction modules.
 */
export interface EmpiricalCoverageMetrics {
  trackId: number;
  matchedPositionSamples: number;
  matchedSpeedSamples: number;
  /** Fraction of matched reference positions with X in [p05, p95] AND Y in [p05, p95]. */
  positionBox90Coverage: number | null;
  /** Fraction of matched reference positions inside the 90% 2D covariance ellipse. */
  positionEllipse90Coverage: number | null;
  /** Mean 90% ellipse semi-major axis in meters. */
  meanPositionEllipse90RadiusM: number | null;
  /** Mean X+Y 90% quantile box half-diagonal in meters. */
  meanPositionBox90HalfDiagM: number | null;
  /** Fraction of matched reference speeds inside empirical [p05, p95]. */
  speed90Coverage: number | null;
  /** Fraction of matched reference speeds inside empirical [p25, p75]. */
  speed50Coverage: number | null;
  /** Mean empirical 90% speed quantile width (p95 - p05) in m/s. */
  meanSpeedWidth90Ms: number | null;
  /** Mean empirical 50% speed quantile width (p75 - p25) in m/s. */
  meanSpeedWidth50Ms: number | null;
  /**
   * Explicit reminder: empirical coverage measures how often external reference values
   * fall inside simulated perturbation quantiles on this dataset; it does not turn
   * perturbation quantiles into guaranteed frequentist confidence intervals.
   */
  interpretationNote: string;
}

const MATCH_TOLERANCE_S = 0.001;

function computeReferenceSpeed(
  frames: readonly TruthFrame[],
  frameIdx: number,
  vehicleIdx: number,
): number | null {
  if (frameIdx <= 0 || frameIdx >= frames.length - 1) return null;
  const prev = frames[frameIdx - 1];
  const next = frames[frameIdx + 1];
  const pPrev = prev[1][vehicleIdx];
  const pNext = next[1][vehicleIdx];
  if (!pPrev || !pNext) return null;
  const dt = next[0] - prev[0];
  if (!(dt > 1e-6)) return null;
  const vx = (pNext[0] - pPrev[0]) / dt;
  const vy = (pNext[1] - pPrev[1]) / dt;
  return Number.isFinite(vx + vy) ? Math.hypot(vx, vy) : null;
}

function isInsideEllipse90(
  x: number,
  y: number,
  meanX: number,
  meanY: number,
  semiMajor90: number,
  semiMinor90: number,
  angleRad: number,
): boolean {
  const dx = x - meanX;
  const dy = y - meanY;
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const rx = dx * c + dy * s;
  const ry = -dx * s + dy * c;
  if (semiMajor90 <= 1e-12 && semiMinor90 <= 1e-12) {
    return Math.hypot(dx, dy) <= 1e-9;
  }
  const a = Math.max(semiMajor90, 1e-9);
  const b = Math.max(semiMinor90, 1e-9);
  return (rx * rx) / (a * a) + (ry * ry) / (b * b) <= 1;
}

/**
 * Evaluates empirical coverage and interval widths of an UncertaintyResult
 * against external reference truth frames for the given track (1-indexed vehicle ID).
 */
export function evaluateEmpiricalCoverage(
  result: UncertaintyResult,
  truthFrames: readonly TruthFrame[],
): EmpiricalCoverageMetrics {
  const vehicleIdx = result.trackId - 1;
  let posMatched = 0;
  let posBox90Hits = 0;
  let posEllipse90Hits = 0;
  let posEllipseRadiusSum = 0;
  let posBoxHalfDiagSum = 0;

  let speedMatched = 0;
  let speed90Hits = 0;
  let speed50Hits = 0;
  let speedWidth90Sum = 0;
  let speedWidth50Sum = 0;

  for (const band of result.bands) {
    // Match nearest truth frame within tolerance
    let matchedIdx = -1;
    let bestDt = MATCH_TOLERANCE_S;
    for (let i = 0; i < truthFrames.length; i++) {
      const dt = Math.abs(truthFrames[i][0] - band.t);
      if (dt <= bestDt) {
        bestDt = dt;
        matchedIdx = i;
      }
    }
    if (matchedIdx < 0) continue;
    const refPos = truthFrames[matchedIdx][1][vehicleIdx];
    if (!refPos || !Number.isFinite(refPos[0]) || !Number.isFinite(refPos[1])) {
      continue;
    }

    if (
      band.X.p05 !== null &&
      band.X.p95 !== null &&
      band.Y.p05 !== null &&
      band.Y.p95 !== null &&
      band.ellipse
    ) {
      posMatched++;
      if (
        refPos[0] >= band.X.p05 &&
        refPos[0] <= band.X.p95 &&
        refPos[1] >= band.Y.p05 &&
        refPos[1] <= band.Y.p95
      ) {
        posBox90Hits++;
      }
      if (
        isInsideEllipse90(
          refPos[0],
          refPos[1],
          band.ellipse.meanX,
          band.ellipse.meanY,
          band.ellipse.semiMajor90,
          band.ellipse.semiMinor90,
          band.ellipse.angleRad,
        )
      ) {
        posEllipse90Hits++;
      }
      posEllipseRadiusSum += band.ellipse.semiMajor90;
      posBoxHalfDiagSum += 0.5 * Math.hypot(band.X.width90 ?? 0, band.Y.width90 ?? 0);
    }

    const refSpeed = computeReferenceSpeed(truthFrames, matchedIdx, vehicleIdx);
    if (
      refSpeed !== null &&
      band.speed.p05 !== null &&
      band.speed.p95 !== null &&
      band.speed.p25 !== null &&
      band.speed.p75 !== null
    ) {
      speedMatched++;
      if (refSpeed >= band.speed.p05 && refSpeed <= band.speed.p95) {
        speed90Hits++;
      }
      if (refSpeed >= band.speed.p25 && refSpeed <= band.speed.p75) {
        speed50Hits++;
      }
      speedWidth90Sum += band.speed.width90 ?? 0;
      speedWidth50Sum += band.speed.iqr ?? 0;
    }
  }

  return {
    trackId: result.trackId,
    matchedPositionSamples: posMatched,
    matchedSpeedSamples: speedMatched,
    positionBox90Coverage: posMatched > 0 ? posBox90Hits / posMatched : null,
    positionEllipse90Coverage: posMatched > 0 ? posEllipse90Hits / posMatched : null,
    meanPositionEllipse90RadiusM:
      posMatched > 0 ? posEllipseRadiusSum / posMatched : null,
    meanPositionBox90HalfDiagM:
      posMatched > 0 ? posBoxHalfDiagSum / posMatched : null,
    speed90Coverage: speedMatched > 0 ? speed90Hits / speedMatched : null,
    speed50Coverage: speedMatched > 0 ? speed50Hits / speedMatched : null,
    meanSpeedWidth90Ms: speedMatched > 0 ? speedWidth90Sum / speedMatched : null,
    meanSpeedWidth50Ms: speedMatched > 0 ? speedWidth50Sum / speedMatched : null,
    interpretationNote:
      "Empirical coverage is measured post-hoc against external synthetic reference frames. Empirical perturbation quantiles are assumption-dependent and distinct from frequentist confidence intervals.",
  };
}
