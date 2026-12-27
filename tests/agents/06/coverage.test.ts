import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { refs, type Box } from "../../../src/core/math";
import type { TruthFrame } from "../../../src/core/evaluation";
import {
  DEFAULT_DIMENSIONS,
  DEFAULT_NOISE_MODEL,
  ZERO_NOISE_MODEL,
  runUncertainty,
  type NoiseModel,
} from "../../../src/core/uncertainty";
import { evaluateEmpiricalCoverage } from "../../../src/core/uncertainty/coverage";

function loadScene(sceneId: number): { rows: Box[]; frames: TruthFrame[] } {
  const rows = JSON.parse(
    readFileSync(`public/run${sceneId}.json`, "utf8"),
  ) as Box[];
  const truth = JSON.parse(
    readFileSync(`public/truth${sceneId}.json`, "utf8"),
  ) as { frames: TruthFrame[] };
  return { rows, frames: truth.frames };
}

function evaluateSceneSet(sceneIds: readonly number[], noise: NoiseModel, seed: number) {
  let posTotal = 0;
  let posEllipseHits = 0;
  let posRadiusSum = 0;
  let speedTotal = 0;
  let speed90Hits = 0;
  let speed50Hits = 0;
  let speedWidth90Sum = 0;

  for (const sceneId of sceneIds) {
    const { rows, frames } = loadScene(sceneId);
    for (const trackId of [1, 2]) {
      const trackRows = rows.filter((b) => b.id === trackId);
      if (trackRows.length < 3) continue;
      const res = runUncertainty({
        rows,
        points: refs,
        gapS: 0.155,
        trackId,
        selectedTrackIndex: Math.floor(trackRows.length / 2),
        nominalInterpolation: "wide",
        samples: 120,
        seed: seed + sceneId * 17 + trackId,
        distribution: "gaussian",
        noise,
        dimensions: DEFAULT_DIMENSIONS,
        includeSensitivity: false,
      });
      const cov = evaluateEmpiricalCoverage(res, frames);
      posTotal += cov.matchedPositionSamples;
      posEllipseHits += Math.round(
        (cov.positionEllipse90Coverage ?? 0) * cov.matchedPositionSamples,
      );
      posRadiusSum +=
        (cov.meanPositionEllipse90RadiusM ?? 0) * cov.matchedPositionSamples;

      speedTotal += cov.matchedSpeedSamples;
      speed90Hits += Math.round(
        (cov.speed90Coverage ?? 0) * cov.matchedSpeedSamples,
      );
      speed50Hits += Math.round(
        (cov.speed50Coverage ?? 0) * cov.matchedSpeedSamples,
      );
      speedWidth90Sum +=
        (cov.meanSpeedWidth90Ms ?? 0) * cov.matchedSpeedSamples;
    }
  }

  return {
    posSamples: posTotal,
    posEllipse90Coverage: posTotal > 0 ? posEllipseHits / posTotal : 0,
    meanPosRadius90M: posTotal > 0 ? posRadiusSum / posTotal : 0,
    speedSamples: speedTotal,
    speed90Coverage: speedTotal > 0 ? speed90Hits / speedTotal : 0,
    speed50Coverage: speedTotal > 0 ? speed50Hits / speedTotal : 0,
    meanSpeedWidth90Ms: speedTotal > 0 ? speedWidth90Sum / speedTotal : 0,
  };
}

describe("06 · Held-out empirical coverage and interval widths", () => {
  it(
    "compares empirical coverage and widths on development (0–3) vs held-out (4–5) synthetic scenes",
    () => {
      const devScenes = [0, 1, 2, 3];
      const heldOutScenes = [4, 5]; // Occluded intersection & Low-light collision

      const imageOnlyNoise: NoiseModel = {
        ...ZERO_NOISE_MODEL,
        localizationPx: 1.0,
        referencePx: 1.0,
      };

      const devImageOnly = evaluateSceneSet(devScenes, imageOnlyNoise, 100);
      const devFull = evaluateSceneSet(devScenes, DEFAULT_NOISE_MODEL, 100);
      const heldOutImageOnly = evaluateSceneSet(heldOutScenes, imageOnlyNoise, 200);
      const heldOutFull = evaluateSceneSet(heldOutScenes, DEFAULT_NOISE_MODEL, 200);

      console.log("06_COVERAGE_SUMMARY", {
        devImageOnly,
        devFull,
        heldOutImageOnly,
        heldOutFull,
      });

      // Sanity & monotonicity checks on real synthetic data
      expect(heldOutFull.posSamples).toBeGreaterThan(100);
      expect(heldOutFull.speedSamples).toBeGreaterThan(100);

      // Full multi-source propagation produces wider intervals and higher or equal empirical coverage
      // than narrow image-only perturbations on held-out degraded scenes (occluded & low-light).
      expect(heldOutFull.meanPosRadius90M).toBeGreaterThan(
        heldOutImageOnly.meanPosRadius90M,
      );
      expect(heldOutFull.meanSpeedWidth90Ms).toBeGreaterThan(
        heldOutImageOnly.meanSpeedWidth90Ms,
      );
      expect(heldOutFull.posEllipse90Coverage).toBeGreaterThanOrEqual(
        heldOutImageOnly.posEllipse90Coverage,
      );
      expect(heldOutFull.speed90Coverage).toBeGreaterThanOrEqual(
        heldOutImageOnly.speed90Coverage,
      );
      // 90% empirical interval always covers at least as many samples as 50% empirical interval
      expect(heldOutFull.speed90Coverage).toBeGreaterThanOrEqual(
        heldOutFull.speed50Coverage,
      );
    },
    20000,
  );
});
