import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { path as legacyMathPath, refs, calibrate } from "../../../src/core/math";
import {
  extractLegacyPath,
  extractTrajectoryBundle,
  resolveContactProxy,
} from "../../../src/core/trajectories";
import {
  IRREGULAR_TIMESTAMPS,
  makeGroundBox,
  syntheticProjector,
} from "./fixtures";

describe("05 trajectories · irregular motion, gaps, proxy bias, and peak attenuation", () => {
  it("recovers exact velocity, heading, and tangential acceleration on irregular quadratic trajectories", () => {
    const proj = syntheticProjector();
    // Motion along 36.87 deg (3-4-5 direction) with constant tangential acceleration a = 4 m/s^2:
    // s(t) = 2*t + 2*t^2  =>  v(t) = 2 + 4*t, a_t = 4, a_n = 0
    const ux = 0.6;
    const uy = 0.8;
    const rows = IRREGULAR_TIMESTAMPS.map((t) => {
      const s = 2 * t + 2 * t * t;
      return makeGroundBox(1, t, -6 + s * ux, -6 + s * uy);
    });
    const snapshot = JSON.stringify(rows);

    const bundle = extractTrajectoryBundle(rows, proj, {
      maxGapS: 0.2,
      polynomial: { halfWindowS: 0.25, degree: 2 },
      savitzkyGolay: { windowSize: 5, degree: 2 },
      kalman: { measurementNoise: 0.02, processNoise: 2.0, rtsSmooth: true },
    });

    // Immutability check: input observations must never be mutated.
    expect(JSON.stringify(rows)).toBe(snapshot);
    expect(bundle.frame).toBe("ground_meters");
    expect(bundle.gaps).toHaveLength(0);
    expect(bundle.rejectedProjectionCount).toBe(0);

    // Keep all four methods separate.
    expect(bundle.raw.method).toBe("raw");
    expect(bundle.savitzkyGolay.method).toBe("savitzky_golay");
    expect(bundle.kalman.method).toBe("kalman");
    expect(bundle.polynomial.method).toBe("polynomial");

    // Interior sample t = 0.35 s (index 5): exact speed = 2 + 4*0.35 = 3.4 m/s, acc = 4.0 m/s^2.
    const idx = 5;
    const t = IRREGULAR_TIMESTAMPS[idx];
    const expectedSpeed = 2 + 4 * t;
    const expectedHeading = Math.atan2(uy, ux);

    // Timestamp-aware polynomial and Savitzky-Golay (degree 2) are exact on quadratic paths.
    const poly = bundle.polynomial.samples[idx];
    expect(poly.speed).toBeCloseTo(expectedSpeed, 6);
    expect(poly.heading).toBeCloseTo(expectedHeading, 6);
    expect(poly.tangentialAcc).toBeCloseTo(4.0, 5);
    expect(poly.normalAcc).toBeCloseTo(0.0, 5);
    expect(poly.acc).toBeCloseTo(4.0, 5);

    const sg = bundle.savitzkyGolay.samples[idx];
    expect(sg.speed).toBeCloseTo(expectedSpeed, 6);
    expect(sg.tangentialAcc).toBeCloseTo(4.0, 5);
    expect(sg.windowMeta.irregularTimestamps).toBe(true);

    // Raw finite differences also recover exact quadratic acceleration on irregular timestamps.
    const raw = bundle.raw.samples[idx];
    expect(raw.acc).toBeCloseTo(4.0, 5);

    // Kalman RTS smoother tracks the quadratic velocity and acceleration closely.
    const kf = bundle.kalman.samples[idx];
    expect(kf.speed).toBeCloseTo(expectedSpeed, 1);
    expect(kf.tangentialAcc).toBeCloseTo(4.0, 0);
  });

  it("separates tangential and normal acceleration on curved constant-speed motion", () => {
    const proj = syntheticProjector();
    const radius = 5;
    const omega = 0.8; // v = R * omega = 4 m/s, a_n = R * omega^2 = 3.2 m/s^2, a_t = 0
    const rows = Array.from({ length: 15 }, (_, i) => {
      const t = i * 0.08;
      const theta = omega * t;
      return makeGroundBox(1, t, radius * Math.cos(theta), radius * Math.sin(theta));
    });

    const bundle = extractTrajectoryBundle(rows, proj, {
      maxGapS: 0.12,
      polynomial: { halfWindowS: 0.16, degree: 2 },
    });

    const mid = bundle.polynomial.samples[7];
    expect(mid.speed).toBeCloseTo(4.0, 1);
    expect(Math.abs(mid.tangentialAcc)).toBeLessThan(0.15);
    expect(mid.normalAcc).toBeCloseTo(3.2, 1);
  });

  it("records explicit gaps, never bridges derivatives across gaps, and keeps endpoints/isolated samples unavailable", () => {
    const proj = syntheticProjector();
    // Segment 1: 0.0, 0.1, 0.2 (moving at 6 m/s)
    // Gap: 0.2 -> 1.0 (0.8 s > maxGapS 0.155 s)
    // Segment 2: isolated single observation at 1.0
    // Gap: 1.0 -> 2.0
    // Segment 3: 2.0, 2.1, 2.2 (moving at 3 m/s)
    const rows = [
      makeGroundBox(1, 0.0, 0, 0),
      makeGroundBox(1, 0.1, 0.6, 0),
      makeGroundBox(1, 0.2, 1.2, 0),
      makeGroundBox(1, 1.0, 4.0, 0),
      makeGroundBox(1, 2.0, 5.0, 0),
      makeGroundBox(1, 2.1, 5.3, 0),
      makeGroundBox(1, 2.2, 5.6, 0),
    ];

    const bundle = extractTrajectoryBundle(rows, proj, { maxGapS: 0.155 });
    expect(bundle.gaps).toHaveLength(2);
    expect(bundle.gaps[0].durationS).toBeCloseTo(0.8, 6);
    expect(bundle.gaps[1].durationS).toBeCloseTo(1.0, 6);

    for (const series of [
      bundle.raw,
      bundle.savitzkyGolay,
      bundle.kalman,
      bundle.polynomial,
    ]) {
      // Isolated observation at index 3 must have unavailable velocity, heading, and acceleration.
      const isolated = series.samples[3];
      expect(isolated.t).toBeCloseTo(1.0, 6);
      expect(isolated.windowMeta.gapBefore).toBe(true);
      expect(isolated.windowMeta.gapAfter).toBe(true);
      expect(isolated.speed).toBeNaN();
      expect(isolated.heading).toBeNaN();
      expect(isolated.acc).toBeNaN();
      expect(isolated.provenance.velocity).toBe("unavailable");

      // Segment 1 speed is ~6 m/s; Segment 3 speed is ~3 m/s (no cross-gap contamination).
      expect(series.samples[1].speed).toBeCloseTo(6.0, 2);
      expect(series.samples[5].speed).toBeCloseTo(3.0, 2);
    }

    // Raw endpoints lack two-sided acceleration.
    expect(bundle.raw.samples[0].acc).toBeNaN();
    expect(bundle.raw.samples[2].acc).toBeNaN();
  });

  it("marks stationary target heading and tangential acceleration as unavailable", () => {
    const proj = syntheticProjector();
    const rows = Array.from({ length: 7 }, (_, i) =>
      makeGroundBox(2, i * 0.1, 2.0 + (i % 2) * 0.002, -1.0),
    );
    const bundle = extractTrajectoryBundle(rows, proj, {
      maxGapS: 0.155,
      minSpeedForHeading: 0.35,
    });

    for (const series of [
      bundle.raw,
      bundle.savitzkyGolay,
      bundle.kalman,
      bundle.polynomial,
    ]) {
      const mid = series.samples[3];
      expect(mid.speed).toBeLessThan(0.1);
      expect(mid.heading).toBeNaN();
      expect(mid.headingStatus).toBe("stationary_unavailable");
      expect(mid.tangentialAcc).toBeNaN();
      expect(mid.provenance.heading).toBe("unavailable");
    }
  });

  it("models contact proxy bias, flags edge-clipped boxes, and preserves pixel space when uncalibrated", () => {
    const proj = syntheticProjector();
    const clippedBox = {
      id: 1,
      t: 0.5,
      x: 0.5,
      y: 252,
      w: 40,
      h: 20,
      label: "car",
    };

    const metricResolved = resolveContactProxy(clippedBox, proj);
    expect(metricResolved.bias.proxyKind).toBe("bottom_center");
    expect(metricResolved.bias.clipped).toBe(true);
    expect(metricResolved.bias.clippedEdges).toContain("left");
    expect(metricResolved.bias.clippedEdges).toContain("bottom");
    expect(metricResolved.bias.correctionApplied).toBe(false);
    expect(metricResolved.bias.sensitivityMPerPx).toBeGreaterThan(0);
    expect(Number.isFinite(metricResolved.bias.biasGroundM[0])).toBe(true);

    // Explicit bias correction shifts projected coordinates only when enabled.
    const corrected = resolveContactProxy(clippedBox, proj, {
      assumedPixelBias: [4, -3],
      applyBiasCorrection: true,
    });
    expect(corrected.bias.correctionApplied).toBe(true);
    expect(corrected.bias.provenance).toBe("assumed_dimension");
    expect(corrected.X).not.toBeCloseTo(metricResolved.X, 4);

    // Uncalibrated null projector stays strictly in pixel space (no ground bias in meters).
    const pixelResolved = resolveContactProxy(clippedBox, null);
    expect(pixelResolved.X).toBeCloseTo(clippedBox.x + clippedBox.w / 2, 8);
    expect(pixelResolved.Y).toBeCloseTo(clippedBox.y + clippedBox.h, 8);
    expect(pixelResolved.bias.sensitivityMPerPx).toBeNaN();
    expect(pixelResolved.bias.biasGroundM[0]).toBeNaN();
  });

  it("quantifies derivative windows and demonstrates peak attenuation on sharp braking spikes", () => {
    const proj = syntheticProjector();
    // Smooth cruise at 10 m/s with a sharp 0.2 s braking pulse around t = 0.8 s.
    const dt = 0.05;
    let x = -8;
    let v = 10;
    const rows = Array.from({ length: 31 }, (_, i) => {
      const t = i * dt;
      const a = t >= 0.7 && t <= 0.9 ? -12 : 0;
      const box = makeGroundBox(1, t, x, 0);
      x += v * dt + 0.5 * a * dt * dt;
      v = Math.max(0, v + a * dt);
      return box;
    });

    const bundle = extractTrajectoryBundle(rows, proj, {
      maxGapS: 0.1,
      savitzkyGolay: { windowSize: 9, degree: 2 },
      polynomial: { halfWindowS: 0.3, degree: 2 },
      kalman: { measurementNoise: 0.35, processNoise: 2.0, rtsSmooth: true },
    });

    const cmp = bundle.windowComparison;
    expect(cmp.raw.peakAcc).toBeGreaterThan(8);
    expect(cmp.raw.accAttenuationRatio).toBeCloseTo(1.0, 6);
    expect(cmp.savitzkyGolay.medianWindowSamples).toBeGreaterThan(
      cmp.raw.medianWindowSamples,
    );
    expect(cmp.savitzkyGolay.accAttenuationRatio).toBeLessThan(1.0);
    expect(cmp.polynomial.accAttenuationRatio).toBeLessThan(1.0);
    expect(cmp.kalman.accAttenuationRatio).toBeLessThan(1.0);
  });

  it("preserves legacy path compatibility on public/run0.json and never reads truth in core modules", () => {
    const run0 = JSON.parse(readFileSync("public/run0.json", "utf8"));
    const proj = calibrate(refs);
    const track1 = run0.filter((b: { id: number }) => b.id === 1);
    const expected = legacyMathPath(track1, proj, 0.155, true);
    const actual = extractLegacyPath(track1, proj, 0.155, true);

    expect(actual.length).toBe(expected.length);
    for (let i = 0; i < expected.length; i++) {
      expect(actual[i].X).toBeCloseTo(expected[i].X, 10);
      expect(actual[i].Y).toBeCloseTo(expected[i].Y, 10);
      if (Number.isFinite(expected[i].speed)) {
        expect(actual[i].speed).toBeCloseTo(expected[i].speed, 10);
      } else {
        expect(actual[i].speed).toBeNaN();
      }
    }

    for (const file of [
      "src/core/trajectories/types.ts",
      "src/core/trajectories/proxy.ts",
      "src/core/trajectories/smoothers.ts",
      "src/core/trajectories/extract.ts",
      "src/core/physics/units.ts",
      "src/core/physics/geometry.ts",
      "src/core/physics/interaction.ts",
      "src/components/measurements/MeasurementPanel.tsx",
    ]) {
      expect(readFileSync(file, "utf8").toLowerCase()).not.toContain("truth");
    }
  });
});
