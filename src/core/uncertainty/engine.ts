import { calibrate } from "../calibration";
import type { Box, Ref } from "../math";
import { SeededRng } from "./prng";
import {
  computeCovarianceEllipse,
  summarizeDistribution,
  summarizeQuantiles,
} from "./stats";
import {
  ZERO_NOISE_MODEL,
  type CovarianceEllipse,
  type EventQuantiles,
  type InterpolationMethod,
  type NoiseModel,
  type SensitivityItem,
  type TrajectoryBandPoint,
  type UncertaintyInput,
  type UncertaintyResult,
  type UncertaintySourceKey,
} from "./types";

const FRAME_CENTER_U = 240;
const FRAME_CENTER_V = 135;

export const STATISTICAL_INTERPRETATION_NOTE =
  "Empirical perturbation quantiles (e.g. 5th–95th percentiles) reflect spread across seeded Monte Carlo draws under explicit noise and modeling assumptions. They are NOT frequentist confidence intervals for true physical values and do not account for unmodeled systematic bias, distortion, non-planar roads, or identity switches.";

const EVENT_DISCLAIMER =
  "Closest-approach separation and dimension-adjusted clearance are estimated from sampled ground-plane proxies and assumed vehicle dimensions. Negative clearance indicates overlap of assumed footprints, not confirmed physical contact or fault.";

interface ProjectedPoint {
  obsIndex: number;
  id: number;
  nominalT: number;
  t: number;
  X: number;
  Y: number;
  valid: boolean;
}

interface KinematicPoint extends ProjectedPoint {
  vx: number;
  vy: number;
  speed: number;
  angle: number;
  acc: number;
}

function nominalProxyRatio(label: string): number {
  return label === "blue" || label === "red" ? 0.68 : 1.0;
}

function projectTrackObservations(
  trackRows: readonly Box[],
  project: ReturnType<typeof calibrate>,
  rng: SeededRng | null,
  noise: NoiseModel,
  family: UncertaintyInput["distribution"],
  camDx: number,
  camDy: number,
  camScale: number,
  clockDrift: number,
  proxyDelta: number,
): ProjectedPoint[] {
  const out: ProjectedPoint[] = new Array(trackRows.length);
  for (let i = 0; i < trackRows.length; i++) {
    const b = trackRows[i];
    const locX = rng ? rng.nextNoise(noise.localizationPx, family) : 0;
    const locY = rng ? rng.nextNoise(noise.localizationPx, family) : 0;
    const dw = rng ? rng.nextNoise(noise.boxSizePx, family) : 0;
    const dh = rng ? rng.nextNoise(noise.boxSizePx, family) : 0;
    const dtJitter = rng ? rng.nextNoise(noise.timeJitterS, family) : 0;

    const pw = Math.max(1e-3, b.w + dw);
    const ph = Math.max(1e-3, b.h + dh);
    const px = b.x + locX;
    const py = b.y + locY;
    const ratio = Math.max(0, Math.min(1, nominalProxyRatio(b.label) + proxyDelta));

    const uRaw = px + pw * 0.5;
    const vRaw = py + ph * ratio;
    const u = FRAME_CENTER_U + (uRaw - FRAME_CENTER_U) * (1 + camScale) + camDx;
    const v = FRAME_CENTER_V + (vRaw - FRAME_CENTER_V) * (1 + camScale) + camDy;

    const [X, Y] = project ? project(u, v) : [u, v];
    const valid = Number.isFinite(X) && Number.isFinite(Y);
    const t = b.t * (1 + clockDrift) + dtJitter;

    out[i] = {
      obsIndex: i,
      id: b.id,
      nominalT: b.t,
      t,
      X,
      Y,
      valid,
    };
  }
  return out;
}

/**
 * Computes derivatives ONLY over valid projected points while preserving each point's
 * original obsIndex identity. Invalid projections never shift indices of later points.
 */
function differentiateTrack(
  projected: readonly ProjectedPoint[],
  gapS: number,
  method: InterpolationMethod,
): Map<number, KinematicPoint> {
  const validPoints = projected.filter((p) => p.valid);
  const byObsIndex = new Map<number, KinematicPoint>();
  const maxStep = method === "wide" ? 3 : 1;

  for (let i = 0; i < validPoints.length; i++) {
    const cur = validPoints[i];
    let l = i;
    let r = i;
    while (
      l > 0 &&
      i - l < maxStep &&
      validPoints[l].t - validPoints[l - 1].t > 1e-6 &&
      validPoints[l].t - validPoints[l - 1].t <= gapS
    ) {
      l--;
    }
    while (
      r < validPoints.length - 1 &&
      r - i < maxStep &&
      validPoints[r + 1].t - validPoints[r].t > 1e-6 &&
      validPoints[r + 1].t - validPoints[r].t <= gapS
    ) {
      r++;
    }

    const left = validPoints[l];
    const right = validPoints[r];
    const dt = right.t - left.t;

    let vx = NaN;
    let vy = NaN;
    let ax = NaN;
    let ay = NaN;

    if (dt > 1e-6 && r > l) {
      if (method === "quadratic" && l < i && i < r) {
        // Exact derivative of the unique quadratic through (t_l, p_l), (t_i, p_i), (t_r, p_r) at t_i
        const dtL = cur.t - left.t;
        const dtR = right.t - cur.t;
        if (dtL > 1e-6 && dtR > 1e-6) {
          const wL = -dtR / (dtL * dt);
          const wC = (dtR - dtL) / (dtL * dtR);
          const wR = dtL / (dtR * dt);
          vx = wL * left.X + wC * cur.X + wR * right.X;
          vy = wL * left.Y + wC * cur.Y + wR * right.Y;
          ax = (2 * ((right.X - cur.X) / dtR - (cur.X - left.X) / dtL)) / dt;
          ay = (2 * ((right.Y - cur.Y) / dtR - (cur.Y - left.Y) / dtL)) / dt;
        }
      } else {
        vx = (right.X - left.X) / dt;
        vy = (right.Y - left.Y) / dt;
        if (l < i && i < r) {
          const dtL = cur.t - left.t;
          const dtR = right.t - cur.t;
          if (dtL > 1e-6 && dtR > 1e-6) {
            ax = (2 * ((right.X - cur.X) / dtR - (cur.X - left.X) / dtL)) / dt;
            ay = (2 * ((right.Y - cur.Y) / dtR - (cur.Y - left.Y) / dtL)) / dt;
          }
        }
      }
    }

    const speed = Number.isFinite(vx) && Number.isFinite(vy) ? Math.hypot(vx, vy) : NaN;
    const angle = Number.isFinite(vx) && Number.isFinite(vy) ? Math.atan2(vy, vx) : NaN;
    const acc = Number.isFinite(ax) && Number.isFinite(ay) ? Math.hypot(ax, ay) : NaN;

    byObsIndex.set(cur.obsIndex, {
      ...cur,
      vx,
      vy,
      speed,
      angle,
      acc,
    });
  }

  return byObsIndex;
}

function supportRadiusAlong(
  ux: number,
  uy: number,
  headingRad: number,
  lengthM: number,
  widthM: number,
): number {
  const hx = Number.isFinite(headingRad) ? Math.cos(headingRad) : 1;
  const hy = Number.isFinite(headingRad) ? Math.sin(headingRad) : 0;
  const along = Math.abs(ux * hx + uy * hy);
  const across = Math.abs(-ux * hy + uy * hx);
  return 0.5 * lengthM * along + 0.5 * widthM * across;
}

function getActiveSources(noise: NoiseModel, calibrated: boolean): UncertaintySourceKey[] {
  const active: UncertaintySourceKey[] = [];
  if (noise.localizationPx > 0) active.push("localizationPx");
  if (noise.boxSizePx > 0) active.push("boxSizePx");
  if (calibrated && noise.referencePx > 0) active.push("referencePx");
  if (calibrated && noise.referenceM > 0) active.push("referenceM");
  if (noise.cameraJitterPx > 0 || noise.cameraScaleDrift > 0) active.push("camera");
  if (noise.timeJitterS > 0 || noise.clockDriftRatio > 0) active.push("time");
  if (noise.proxyHeightRatioSigma > 0) active.push("proxy");
  if (noise.perturbInterpolation && noise.interpolationCandidates.length > 1) {
    active.push("interpolation");
  }
  if (calibrated && (noise.vehicleLengthSigmaM > 0 || noise.vehicleWidthSigmaM > 0)) {
    active.push("dimensions");
  }
  return active;
}

export interface UncertaintySession {
  readonly totalDraws: number;
  completedDraws(): number;
  isDone(): boolean;
  /** Runs up to `maxDraws` Monte Carlo iterations. Returns completed count. */
  step(maxDraws: number): number;
  /** Finalizes summaries, bands, ellipses, events, and optional sensitivity. */
  finalize(): UncertaintyResult;
}

/**
 * Creates a resumable, chunkable Monte Carlo session so Web Workers can yield
 * between chunks and honor cancellation immediately.
 */
export function createUncertaintySession(input: UncertaintyInput): UncertaintySession {
  const startMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  const totalDraws = Math.max(1, Math.min(5000, Math.floor(input.samples)));
  const calibrated = input.points.length > 0;
  const unit: "m" | "px" = calibrated ? "m" : "px";
  const binCount = input.histogramBins ?? 20;

  // Preserve immutability: filter into local arrays without mutating caller inputs.
  const primaryRows = input.rows.filter((b) => b.id === input.trackId);
  const secondaryId =
    input.secondaryTrackId ??
    input.rows.find((b) => b.id !== input.trackId)?.id;
  const secondaryRows =
    secondaryId !== undefined
      ? input.rows.filter((b) => b.id === secondaryId)
      : [];

  // Nominal (unperturbed) pass for reference values in trajectory bands.
  const nominalProject = calibrated ? calibrate(input.points) : null;
  const nominalProjected =
    !calibrated || nominalProject
      ? projectTrackObservations(
          primaryRows,
          nominalProject,
          null,
          ZERO_NOISE_MODEL,
          input.distribution,
          0,
          0,
          0,
          0,
          0,
        )
      : [];
  const nominalKin =
    nominalProjected.length > 0
      ? differentiateTrack(nominalProjected, input.gapS, input.nominalInterpolation)
      : new Map<number, KinematicPoint>();
  const nominalSelected = nominalKin.get(input.selectedTrackIndex);

  // Per-draw storage
  const selectedSpeeds: number[] = [];
  const selectedAccs: number[] = [];
  const selectedXs: number[] = [];
  const selectedYs: number[] = [];
  const selectedHeadings: number[] = [];

  // Per-observation trajectory band accumulators
  const bandXs: number[][] = primaryRows.map(() => []);
  const bandYs: number[][] = primaryRows.map(() => []);
  const bandSpeeds: number[][] = primaryRows.map(() => []);
  const bandAccs: number[][] = primaryRows.map(() => []);

  // Pairwise event accumulators
  const eventMinDist: number[] = [];
  const eventClearance: number[] = [];
  const eventTime: number[] = [];
  const eventRelSpeed: number[] = [];
  let overlapCount = 0;

  // Rejection counters for the selected observation
  let validDraws = 0;
  let rejectedCalibration = 0;
  let rejectedProjection = 0;
  let rejectedDerivative = 0;
  let rejectedIdentityMissing = 0;

  const rng = new SeededRng(input.seed);
  const candidates: InterpolationMethod[] =
    input.noise.perturbInterpolation && input.noise.interpolationCandidates.length > 0
      ? input.noise.interpolationCandidates
      : [input.nominalInterpolation];

  let completed = 0;

  function runOneDraw(): void {
    const dist = input.distribution;
    const noise = input.noise;

    // 1. Calibration refit on each draw (propagating image px & ground meter ref noise)
    let drawProject: ReturnType<typeof calibrate> = null;
    if (calibrated) {
      if (input.points.length < 4) {
        rejectedCalibration++;
        return;
      }
      const perturbedRefs: Ref = input.points.map(([u, v, X, Y]) => [
        u + rng.nextNoise(noise.referencePx, dist),
        v + rng.nextNoise(noise.referencePx, dist),
        X + rng.nextNoise(noise.referenceM, dist),
        Y + rng.nextNoise(noise.referenceM, dist),
      ]);
      drawProject = calibrate(perturbedRefs);
      if (!drawProject) {
        rejectedCalibration++;
        return;
      }
    }

    // 2. Coherent draw-level assumptions: camera shift/scale, clock drift, proxy height ratio, interpolation
    const camDx = rng.nextNoise(noise.cameraJitterPx, dist);
    const camDy = rng.nextNoise(noise.cameraJitterPx, dist);
    const camScale = rng.nextNoise(noise.cameraScaleDrift, dist);
    const clockDrift = rng.nextNoise(noise.clockDriftRatio, dist);
    const proxyDelta = rng.nextNoise(noise.proxyHeightRatioSigma, dist);
    const method =
      candidates.length === 1
        ? candidates[0]
        : candidates[rng.nextInt(candidates.length)];

    // 3. Project & differentiate primary track preserving exact obsIndex identity
    const projPrimary = projectTrackObservations(
      primaryRows,
      drawProject,
      rng,
      noise,
      dist,
      camDx,
      camDy,
      camScale,
      clockDrift,
      proxyDelta,
    );
    const kinPrimary = differentiateTrack(projPrimary, input.gapS, method);

    // Accumulate trajectory bands for all valid observations
    for (let i = 0; i < primaryRows.length; i++) {
      const k = kinPrimary.get(i);
      if (!k) continue;
      bandXs[i].push(k.X);
      bandYs[i].push(k.Y);
      if (Number.isFinite(k.speed)) bandSpeeds[i].push(k.speed);
      if (Number.isFinite(k.acc)) bandAccs[i].push(k.acc);
    }

    // 4. Pairwise closest-approach event quantiles (if secondary track exists)
    if (secondaryRows.length > 0 && kinPrimary.size > 0) {
      const projSecondary = projectTrackObservations(
        secondaryRows,
        drawProject,
        rng,
        noise,
        dist,
        camDx,
        camDy,
        camScale,
        clockDrift,
        proxyDelta,
      );
      const kinSecondary = differentiateTrack(projSecondary, input.gapS, method);
      if (kinSecondary.size > 0) {
        const secList = Array.from(kinSecondary.values());
        let bestDist = Infinity;
        let bestPair: [KinematicPoint, KinematicPoint] | null = null;
        const matchTol = Math.max(0.05, 0.5 * input.gapS);

        for (const a of kinPrimary.values()) {
          let bestB: KinematicPoint | null = null;
          let bestDt = matchTol;
          for (let j = 0; j < secList.length; j++) {
            const dtAbs = Math.abs(secList[j].nominalT - a.nominalT);
            if (dtAbs <= bestDt) {
              bestDt = dtAbs;
              bestB = secList[j];
            }
          }
          if (!bestB) continue;
          const d = Math.hypot(a.X - bestB.X, a.Y - bestB.Y);
          if (d < bestDist) {
            bestDist = d;
            bestPair = [a, bestB];
          }
        }

        if (bestPair && Number.isFinite(bestDist)) {
          const [a, b] = bestPair;
          eventMinDist.push(bestDist);
          eventTime.push(0.5 * (a.t + b.t));
          if (
            Number.isFinite(a.vx) &&
            Number.isFinite(a.vy) &&
            Number.isFinite(b.vx) &&
            Number.isFinite(b.vy)
          ) {
            eventRelSpeed.push(Math.hypot(a.vx - b.vx, a.vy - b.vy));
          }
          if (calibrated) {
            const L1 = Math.max(
              0.5,
              input.dimensions.lengthM + rng.nextNoise(noise.vehicleLengthSigmaM, dist),
            );
            const W1 = Math.max(
              0.5,
              input.dimensions.widthM + rng.nextNoise(noise.vehicleWidthSigmaM, dist),
            );
            const L2 = Math.max(
              0.5,
              input.dimensions.lengthM + rng.nextNoise(noise.vehicleLengthSigmaM, dist),
            );
            const W2 = Math.max(
              0.5,
              input.dimensions.widthM + rng.nextNoise(noise.vehicleWidthSigmaM, dist),
            );
            const dx = b.X - a.X;
            const dy = b.Y - a.Y;
            const norm = Math.hypot(dx, dy);
            const ux = norm > 1e-9 ? dx / norm : 1;
            const uy = norm > 1e-9 ? dy / norm : 0;
            const r1 = supportRadiusAlong(ux, uy, a.angle, L1, W1);
            const r2 = supportRadiusAlong(-ux, -uy, b.angle, L2, W2);
            const clearance = bestDist - (r1 + r2);
            eventClearance.push(clearance);
            if (clearance <= 0) overlapCount++;
          }
        }
      }
    }

    // 5. Check selected observation by exact obsIndex identity
    if (
      input.selectedTrackIndex < 0 ||
      input.selectedTrackIndex >= primaryRows.length
    ) {
      rejectedIdentityMissing++;
      return;
    }
    const selProj = projPrimary[input.selectedTrackIndex];
    if (!selProj || !selProj.valid) {
      rejectedProjection++;
      return;
    }
    const selKin = kinPrimary.get(input.selectedTrackIndex);
    if (!selKin || !Number.isFinite(selKin.speed)) {
      rejectedDerivative++;
      return;
    }

    validDraws++;
    selectedSpeeds.push(selKin.speed);
    if (Number.isFinite(selKin.acc)) selectedAccs.push(selKin.acc);
    selectedXs.push(selKin.X);
    selectedYs.push(selKin.Y);
    if (Number.isFinite(selKin.angle)) selectedHeadings.push(selKin.angle);
  }

  return {
    totalDraws,
    completedDraws: () => completed,
    isDone: () => completed >= totalDraws,
    step(maxDraws: number): number {
      const target = Math.min(totalDraws, completed + Math.max(1, maxDraws));
      while (completed < target) {
        runOneDraw();
        completed++;
      }
      return completed;
    },
    finalize(): UncertaintyResult {
      const rejectedTotal = totalDraws - validDraws;
      const selectedObs =
        input.selectedTrackIndex >= 0 && input.selectedTrackIndex < primaryRows.length
          ? primaryRows[input.selectedTrackIndex]
          : null;

      const selectedEllipse: CovarianceEllipse | null = selectedObs
        ? computeCovarianceEllipse(
            selectedXs,
            selectedYs,
            input.selectedTrackIndex,
            selectedObs.t,
            unit,
          )
        : null;

      const bands: TrajectoryBandPoint[] = primaryRows.map((obs, idx) => {
        const nom = nominalKin.get(idx);
        return {
          obsIndex: idx,
          t: obs.t,
          nominalX: nom && Number.isFinite(nom.X) ? nom.X : null,
          nominalY: nom && Number.isFinite(nom.Y) ? nom.Y : null,
          nominalSpeed: nom && Number.isFinite(nom.speed) ? nom.speed : null,
          nominalAcc: nom && Number.isFinite(nom.acc) ? nom.acc : null,
          X: summarizeQuantiles(bandXs[idx], totalDraws),
          Y: summarizeQuantiles(bandYs[idx], totalDraws),
          speed: summarizeQuantiles(bandSpeeds[idx], totalDraws),
          acc: summarizeQuantiles(bandAccs[idx], totalDraws),
          ellipse: computeCovarianceEllipse(bandXs[idx], bandYs[idx], idx, obs.t, unit),
        };
      });

      const events: EventQuantiles | null =
        secondaryId !== undefined && secondaryRows.length > 0
          ? {
              primaryTrackId: input.trackId,
              secondaryTrackId: secondaryId,
              unit,
              minProxyDistance: summarizeDistribution(
                "Minimum proxy separation",
                unit,
                eventMinDist,
                totalDraws,
                binCount,
              ),
              minClearanceM: calibrated
                ? summarizeDistribution(
                    "Assumed edge-to-edge clearance",
                    "m",
                    eventClearance,
                    totalDraws,
                    binCount,
                  )
                : null,
              timeOfClosestApproachS: summarizeDistribution(
                "Time of closest approach",
                "s",
                eventTime,
                totalDraws,
                binCount,
              ),
              relativeSpeedAtClosest: summarizeDistribution(
                "Relative speed at closest approach",
                unit + "/s",
                eventRelSpeed,
                totalDraws,
                binCount,
              ),
              assumedOverlapFraction:
                calibrated && eventClearance.length > 0
                  ? overlapCount / eventClearance.length
                  : null,
              disclaimer: EVENT_DISCLAIMER,
            }
          : null;

      const sensitivity =
        input.includeSensitivity !== false ? runSensitivity(input) : [];

      const elapsedMs =
        (typeof performance !== "undefined" ? performance.now() : Date.now()) -
        startMs;

      return {
        trackId: input.trackId,
        selectedTrackIndex: input.selectedTrackIndex,
        selectedObservationTimeS: selectedObs ? selectedObs.t : null,
        unit,
        provenance: {
          method: "seeded_monte_carlo_refit",
          seed: input.seed >>> 0,
          samples: totalDraws,
          distribution: input.distribution,
          coordinateFrame: calibrated ? "ground_plane_m" : "analysis_pixels",
          unit,
          calibrationRefitPerDraw: calibrated,
          statisticalInterpretation: STATISTICAL_INTERPRETATION_NOTE,
          activeSources: getActiveSources(input.noise, calibrated),
        },
        rejected: {
          totalDraws,
          validDraws,
          rejectedTotal,
          rejectedCalibration,
          rejectedProjection,
          rejectedDerivative,
          rejectedIdentityMissing,
          rejectionRate: totalDraws > 0 ? rejectedTotal / totalDraws : 0,
        },
        selected: {
          speed: summarizeDistribution(
            "Selected speed",
            unit + "/s",
            selectedSpeeds,
            totalDraws,
            binCount,
          ),
          acceleration: summarizeDistribution(
            "Selected acceleration",
            unit + "/s²",
            selectedAccs,
            totalDraws,
            binCount,
          ),
          positionX: summarizeDistribution(
            "Selected position X",
            unit,
            selectedXs,
            totalDraws,
            binCount,
          ),
          positionY: summarizeDistribution(
            "Selected position Y",
            unit,
            selectedYs,
            totalDraws,
            binCount,
          ),
          headingRad: summarizeDistribution(
            "Selected heading",
            "rad",
            selectedHeadings,
            totalDraws,
            binCount,
          ),
          ellipse: selectedEllipse,
        },
        bands,
        events,
        sensitivity,
        nominalSpeed:
          nominalSelected && Number.isFinite(nominalSelected.speed)
            ? nominalSelected.speed
            : null,
        elapsedMs,
      };
    },
  };
}

/**
 * Runs one-at-a-time sensitivity attribution across all configured uncertainty sources.
 */
export function runSensitivity(input: UncertaintyInput): SensitivityItem[] {
  const calibrated = input.points.length > 0;
  const nSens = Math.max(30, Math.min(input.samples, 120));

  const specs: Array<{
    source: UncertaintySourceKey;
    label: string;
    active: boolean;
    noise: NoiseModel;
    salt: number;
  }> = [
    {
      source: "localizationPx",
      label: "Box localization (px)",
      active: input.noise.localizationPx > 0,
      noise: { ...ZERO_NOISE_MODEL, localizationPx: input.noise.localizationPx },
      salt: 101,
    },
    {
      source: "boxSizePx",
      label: "Box size (px)",
      active: input.noise.boxSizePx > 0,
      noise: { ...ZERO_NOISE_MODEL, boxSizePx: input.noise.boxSizePx },
      salt: 102,
    },
    {
      source: "referencePx",
      label: "Calibration refs (px)",
      active: calibrated && input.noise.referencePx > 0,
      noise: { ...ZERO_NOISE_MODEL, referencePx: input.noise.referencePx },
      salt: 103,
    },
    {
      source: "referenceM",
      label: "Calibration refs (m)",
      active: calibrated && input.noise.referenceM > 0,
      noise: { ...ZERO_NOISE_MODEL, referenceM: input.noise.referenceM },
      salt: 104,
    },
    {
      source: "camera",
      label: "Camera jitter / scale",
      active: input.noise.cameraJitterPx > 0 || input.noise.cameraScaleDrift > 0,
      noise: {
        ...ZERO_NOISE_MODEL,
        cameraJitterPx: input.noise.cameraJitterPx,
        cameraScaleDrift: input.noise.cameraScaleDrift,
      },
      salt: 105,
    },
    {
      source: "time",
      label: "Timestamp jitter / drift (s)",
      active: input.noise.timeJitterS > 0 || input.noise.clockDriftRatio > 0,
      noise: {
        ...ZERO_NOISE_MODEL,
        timeJitterS: input.noise.timeJitterS,
        clockDriftRatio: input.noise.clockDriftRatio,
      },
      salt: 106,
    },
    {
      source: "proxy",
      label: "Ground-contact proxy ratio",
      active: input.noise.proxyHeightRatioSigma > 0,
      noise: {
        ...ZERO_NOISE_MODEL,
        proxyHeightRatioSigma: input.noise.proxyHeightRatioSigma,
      },
      salt: 107,
    },
    {
      source: "interpolation",
      label: "Derivative / interpolation",
      active:
        input.noise.perturbInterpolation &&
        input.noise.interpolationCandidates.length > 1,
      noise: {
        ...ZERO_NOISE_MODEL,
        perturbInterpolation: true,
        interpolationCandidates: input.noise.interpolationCandidates,
      },
      salt: 108,
    },
    {
      source: "dimensions",
      label: "Vehicle dimensions (m)",
      active:
        calibrated &&
        (input.noise.vehicleLengthSigmaM > 0 || input.noise.vehicleWidthSigmaM > 0),
      noise: {
        ...ZERO_NOISE_MODEL,
        vehicleLengthSigmaM: input.noise.vehicleLengthSigmaM,
        vehicleWidthSigmaM: input.noise.vehicleWidthSigmaM,
      },
      salt: 109,
    },
  ];

  const rawItems: Array<{
    source: UncertaintySourceKey;
    label: string;
    speedWidth90: number | null;
    speedStd: number | null;
    positionRadius90: number | null;
    rejectedCount: number;
  }> = [];

  for (const spec of specs) {
    if (!spec.active) {
      rawItems.push({
        source: spec.source,
        label: spec.label,
        speedWidth90: 0,
        speedStd: 0,
        positionRadius90: 0,
        rejectedCount: 0,
      });
      continue;
    }
    const subSession = createUncertaintySession({
      ...input,
      samples: nSens,
      seed: ((input.seed >>> 0) ^ (spec.salt * 2654435761)) >>> 0,
      noise: spec.noise,
      includeSensitivity: false,
    });
    subSession.step(nSens);
    const subRes = subSession.finalize();
    rawItems.push({
      source: spec.source,
      label: spec.label,
      speedWidth90: subRes.selected.speed.quantiles.width90,
      speedStd: subRes.selected.speed.quantiles.std,
      positionRadius90: subRes.selected.ellipse?.semiMajor90 ?? null,
      rejectedCount: subRes.rejected.rejectedTotal,
    });
  }

  const totalVar = rawItems.reduce(
    (sum, item) => sum + (item.speedStd ? item.speedStd * item.speedStd : 0),
    0,
  );

  return rawItems.map((item) => ({
    ...item,
    varianceShare:
      totalVar > 1e-18 && item.speedStd
        ? (item.speedStd * item.speedStd) / totalVar
        : 0,
  }));
}

/**
 * Synchronous entry point for deterministic Monte Carlo uncertainty propagation.
 */
export function runUncertainty(input: UncertaintyInput): UncertaintyResult {
  const session = createUncertaintySession(input);
  session.step(session.totalDraws);
  return session.finalize();
}

/**
 * Drop-in compatibility adapter returning the legacy [p05, p95, rejectedCount] tuple
 * so Integrator 00 can migrate callers incrementally while fixing observation identity.
 */
export function computeLegacyIntervalAdapter(
  rows: readonly Box[],
  points: Ref,
  gap: number,
  index: number,
  noisePx: number,
  seed: number,
  samples: number,
  smooth: boolean,
): [number, number, number] {
  const trackId = rows[index]?.id ?? rows[0]?.id ?? 1;
  const res = runUncertainty({
    rows,
    points,
    gapS: gap,
    trackId,
    selectedTrackIndex: index,
    nominalInterpolation: smooth ? "wide" : "short",
    samples,
    seed,
    distribution: "uniform",
    noise: {
      ...ZERO_NOISE_MODEL,
      localizationPx: noisePx,
      referencePx: noisePx,
    },
    dimensions: { lengthM: 4.5, widthM: 1.8 },
    includeSensitivity: false,
  });
  const q = res.selected.speed.quantiles;
  return [
    q.p05 ?? NaN,
    q.p95 ?? NaN,
    res.rejected.rejectedTotal,
  ];
}
