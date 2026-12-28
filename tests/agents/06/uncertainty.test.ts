import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { refs, type Box, type Ref } from "../../../src/core/math";
import {
  DEFAULT_DIMENSIONS,
  DEFAULT_NOISE_MODEL,
  ZERO_NOISE_MODEL,
  computeLegacyIntervalAdapter,
  runUncertainty,
  type UncertaintyInput,
} from "../../../src/core/uncertainty";

function makeSyntheticTrack(id = 1, count = 12, speedMs = 8, startX = -6): Box[] {
  // Synthetic affine camera: u = 240 + 13*X - 7.5*Y, v = 135 + 5*X + 9*Y
  const out: Box[] = [];
  for (let i = 0; i < count; i++) {
    const t = Number((i * 0.1).toFixed(4));
    const X = startX + speedMs * t;
    const Y = 1.5;
    const u = 240 + 13 * X - 7.5 * Y;
    const v = 135 + 5 * X + 9 * Y;
    const w = 24;
    const h = 16;
    out.push({
      id,
      t,
      x: u - w / 2,
      y: v - h,
      w,
      h,
      label: "car",
      score: 0.92,
    });
  }
  return out;
}

function makeTwoTrackScene(): Box[] {
  const track1 = makeSyntheticTrack(1, 15, 8, -6);
  const track2: Box[] = [];
  for (let i = 0; i < 15; i++) {
    const t = Number((i * 0.1).toFixed(4));
    const X = 1.5;
    const Y = -6 + 8 * t;
    const u = 240 + 13 * X - 7.5 * Y;
    const v = 135 + 5 * X + 9 * Y;
    track2.push({
      id: 2,
      t,
      x: u - 12,
      y: v - 16,
      w: 24,
      h: 16,
      label: "car",
      score: 0.9,
    });
  }
  return [...track1, ...track2].sort((a, b) => a.t - b.t);
}

function baseInput(overrides: Partial<UncertaintyInput> = {}): UncertaintyInput {
  return {
    rows: makeTwoTrackScene(),
    points: refs,
    gapS: 0.155,
    trackId: 1,
    selectedTrackIndex: 6,
    nominalInterpolation: "wide",
    samples: 120,
    seed: 2026,
    distribution: "gaussian",
    noise: { ...DEFAULT_NOISE_MODEL },
    dimensions: { ...DEFAULT_DIMENSIONS },
    includeSensitivity: true,
    ...overrides,
  };
}

describe("06 · Uncertainty propagation core", () => {
  it("reproduces a seeded run bit-for-bit across repeated calls", () => {
    const input = baseInput({ samples: 100, seed: 4242 });
    const a = runUncertainty(input);
    const b = runUncertainty(input);

    expect({ ...a, elapsedMs: 0 }).toEqual({ ...b, elapsedMs: 0 });
    expect(a.provenance.seed).toBe(4242);
    expect(a.provenance.calibrationRefitPerDraw).toBe(true);
    expect(a.provenance.coordinateFrame).toBe("ground_plane_m");
  });

  it("keeps input observations and calibration references strictly immutable", () => {
    const rows = makeTwoTrackScene().map((b) => Object.freeze({ ...b }));
    Object.freeze(rows);
    const frozenRefs = refs.map((r) => Object.freeze([...r])) as unknown as Ref;
    Object.freeze(frozenRefs);

    const res = runUncertainty(
      baseInput({
        rows,
        points: frozenRefs,
        samples: 40,
      }),
    );
    expect(res.rejected.validDraws).toBe(40);
  });

  it("produces zero spread and exact nominal speed under zero noise", () => {
    const res = runUncertainty(
      baseInput({
        samples: 60,
        noise: { ...ZERO_NOISE_MODEL },
        nominalInterpolation: "wide",
      }),
    );

    expect(res.rejected.validDraws).toBe(60);
    expect(res.rejected.rejectedTotal).toBe(0);
    expect(res.nominalSpeed).toBeCloseTo(8, 6);
    expect(res.selected.speed.quantiles.p05).toBeCloseTo(8, 6);
    expect(res.selected.speed.quantiles.p50).toBeCloseTo(8, 6);
    expect(res.selected.speed.quantiles.p95).toBeCloseTo(8, 6);
    expect(res.selected.speed.quantiles.width90).toBeCloseTo(0, 8);
    expect(res.selected.speed.quantiles.std).toBeCloseTo(0, 8);
    expect(res.selected.ellipse).not.toBeNull();
    expect(res.selected.ellipse!.semiMajor90).toBeCloseTo(0, 8);
    expect(res.selected.ellipse!.semiMinor90).toBeCloseTo(0, 8);
  });

  it("widens speed quantiles and position ellipses monotonically with increased noise", () => {
    const low = runUncertainty(
      baseInput({
        samples: 200,
        seed: 77,
        includeSensitivity: false,
        noise: {
          ...ZERO_NOISE_MODEL,
          localizationPx: 0.25,
          referencePx: 0.25,
          referenceM: 0.01,
          timeJitterS: 0.001,
        },
      }),
    );
    const mid = runUncertainty(
      baseInput({
        samples: 200,
        seed: 77,
        includeSensitivity: false,
        noise: {
          ...ZERO_NOISE_MODEL,
          localizationPx: 1.5,
          referencePx: 1.0,
          referenceM: 0.05,
          timeJitterS: 0.008,
        },
      }),
    );
    const high = runUncertainty(
      baseInput({
        samples: 200,
        seed: 77,
        includeSensitivity: false,
        noise: {
          ...ZERO_NOISE_MODEL,
          localizationPx: 4.0,
          referencePx: 2.5,
          referenceM: 0.15,
          timeJitterS: 0.02,
        },
      }),
    );

    expect(mid.selected.speed.quantiles.width90!).toBeGreaterThan(
      low.selected.speed.quantiles.width90!,
    );
    expect(high.selected.speed.quantiles.width90!).toBeGreaterThan(
      mid.selected.speed.quantiles.width90!,
    );
    expect(mid.selected.ellipse!.semiMajor90).toBeGreaterThan(
      low.selected.ellipse!.semiMajor90,
    );
    expect(high.selected.ellipse!.semiMajor90).toBeGreaterThan(
      mid.selected.ellipse!.semiMajor90,
    );
  });

  it("preserves selected observation identity when earlier observations fail projection", () => {
    // True perspective trapezoid where top of image (v <= 50) lies above the horizon (invalid projection).
    const perspectiveRefs: Ref = [
      [140, 260, -4, 0],
      [340, 260, 4, 0],
      [290, 140, 4, 20],
      [190, 140, -4, 20],
    ];

    // Observations 0 and 1 are placed above the horizon (v = 10 => invalid projection => NaN).
    // Observations 2..6 are valid on the road plane, moving at distinct speeds so an index shift
    // would produce a completely different X/Y/speed!
    const rows: Box[] = [
      { id: 1, t: 0.0, x: 230, y: 0, w: 20, h: 10, label: "car" }, // invalid (above horizon)
      { id: 1, t: 0.1, x: 230, y: 5, w: 20, h: 10, label: "car" }, // invalid (above horizon)
      { id: 1, t: 0.2, x: 180, y: 240, w: 20, h: 20, label: "car" }, // valid obsIndex 2
      { id: 1, t: 0.3, x: 195, y: 240, w: 20, h: 20, label: "car" }, // valid obsIndex 3
      { id: 1, t: 0.4, x: 215, y: 240, w: 20, h: 20, label: "car" }, // valid obsIndex 4 (selected)
      { id: 1, t: 0.5, x: 240, y: 240, w: 20, h: 20, label: "car" }, // valid obsIndex 5
      { id: 1, t: 0.6, x: 270, y: 240, w: 20, h: 20, label: "car" }, // valid obsIndex 6
    ];

    // Compare selecting obsIndex 4 WITH the two invalid earlier observations vs.
    // selecting obsIndex 2 on the valid-only slice (same physical observation at t = 0.4 s).
    const withInvalidPrefix = runUncertainty({
      rows,
      points: perspectiveRefs,
      gapS: 0.155,
      trackId: 1,
      selectedTrackIndex: 4,
      nominalInterpolation: "short",
      samples: 40,
      seed: 99,
      distribution: "gaussian",
      noise: { ...ZERO_NOISE_MODEL },
      dimensions: DEFAULT_DIMENSIONS,
      includeSensitivity: false,
    });

    const validOnly = runUncertainty({
      rows: rows.slice(2),
      points: perspectiveRefs,
      gapS: 0.155,
      trackId: 1,
      selectedTrackIndex: 2,
      nominalInterpolation: "short",
      samples: 40,
      seed: 99,
      distribution: "gaussian",
      noise: { ...ZERO_NOISE_MODEL },
      dimensions: DEFAULT_DIMENSIONS,
      includeSensitivity: false,
    });

    expect(withInvalidPrefix.selectedObservationTimeS).toBe(0.4);
    expect(withInvalidPrefix.rejected.validDraws).toBe(40);
    expect(withInvalidPrefix.selected.positionX.quantiles.p50).toBeCloseTo(
      validOnly.selected.positionX.quantiles.p50!,
      8,
    );
    expect(withInvalidPrefix.selected.speed.quantiles.p50).toBeCloseTo(
      validOnly.selected.speed.quantiles.p50!,
      8,
    );

    // When the selected observation ITSELF is above the horizon (obsIndex 0),
    // all draws must be rejected via rejectedProjection, never silently shifted to obsIndex 2!
    const selectedInvalid = runUncertainty({
      rows,
      points: perspectiveRefs,
      gapS: 0.155,
      trackId: 1,
      selectedTrackIndex: 0,
      nominalInterpolation: "short",
      samples: 30,
      seed: 99,
      distribution: "gaussian",
      noise: { ...ZERO_NOISE_MODEL },
      dimensions: DEFAULT_DIMENSIONS,
      includeSensitivity: false,
    });
    expect(selectedInvalid.rejected.validDraws).toBe(0);
    expect(selectedInvalid.rejected.rejectedProjection).toBe(30);
    expect(selectedInvalid.selected.speed.quantiles.p50).toBeNull();
  });

  it("handles all-rejected cases cleanly (degenerate calibration, <4 refs, gap, missing identity)", () => {
    // 1. Degenerate / duplicate calibration references
    const degenerate = runUncertainty(
      baseInput({
        samples: 50,
        points: [
          [100, 100, 0, 0],
          [100, 100, 1, 0],
          [100, 100, 1, 1],
          [100, 100, 0, 1],
        ],
        noise: { ...ZERO_NOISE_MODEL },
        includeSensitivity: false,
      }),
    );
    expect(degenerate.rejected.validDraws).toBe(0);
    expect(degenerate.rejected.rejectedCalibration).toBe(50);
    expect(degenerate.rejected.rejectedTotal).toBe(50);
    expect(degenerate.rejected.rejectionRate).toBe(1);
    expect(degenerate.selected.speed.quantiles.p05).toBeNull();
    expect(degenerate.selected.ellipse).toBeNull();

    // 2. Fewer than 4 calibration points must reject all draws (never substitute pixels!)
    const tooFewRefs = runUncertainty(
      baseInput({
        samples: 25,
        points: refs.slice(0, 3),
        includeSensitivity: false,
      }),
    );
    expect(tooFewRefs.rejected.validDraws).toBe(0);
    expect(tooFewRefs.rejected.rejectedCalibration).toBe(25);
    expect(tooFewRefs.unit).toBe("m");

    // 3. Gap too small so every derivative is NaN
    const gapRejected = runUncertainty(
      baseInput({
        samples: 30,
        gapS: 0.01,
        noise: { ...ZERO_NOISE_MODEL },
        includeSensitivity: false,
      }),
    );
    expect(gapRejected.rejected.validDraws).toBe(0);
    expect(gapRejected.rejected.rejectedDerivative).toBe(30);

    // 4. Out-of-bounds selectedTrackIndex
    const missingId = runUncertainty(
      baseInput({
        samples: 20,
        selectedTrackIndex: 999,
        noise: { ...ZERO_NOISE_MODEL },
        includeSensitivity: false,
      }),
    );
    expect(missingId.rejected.validDraws).toBe(0);
    expect(missingId.rejected.rejectedIdentityMissing).toBe(20);
  });

  it("propagates all 8 uncertainty sources and attributes sensitivity", () => {
    // Non-constant speed (accelerating) so interpolation method perturbation creates non-zero spread
    const accelRows: Box[] = [];
    for (let i = 0; i < 15; i++) {
      const t = Number((i * 0.1).toFixed(4));
      const X = -6 + 4 * t + 3 * t * t;
      const Y = 1.5;
      const u = 240 + 13 * X - 7.5 * Y;
      const v = 135 + 5 * X + 9 * Y;
      accelRows.push({
        id: 1,
        t,
        x: u - 14,
        y: v - 20,
        w: 28,
        h: 20,
        label: "car",
      });
    }
    // Add second track for pairwise event & dimension clearance quantiles
    const scene = [...accelRows, ...makeTwoTrackScene().filter((b) => b.id === 2)].sort(
      (a, b) => a.t - b.t,
    );

    const res = runUncertainty(
      baseInput({
        rows: scene,
        samples: 120,
        seed: 31415,
        includeSensitivity: true,
      }),
    );

    expect(res.provenance.activeSources).toEqual(
      expect.arrayContaining([
        "localizationPx",
        "boxSizePx",
        "referencePx",
        "referenceM",
        "camera",
        "time",
        "proxy",
        "interpolation",
        "dimensions",
      ]),
    );

    // Sensitivity covers all sources and sums varianceShare to ~1
    expect(res.sensitivity.length).toBe(9);
    const sumShare = res.sensitivity.reduce((s, it) => s + it.varianceShare, 0);
    expect(sumShare).toBeCloseTo(1, 5);

    // Dimensions specifically propagate into pairwise clearance quantiles
    const dimOnly = runUncertainty(
      baseInput({
        rows: scene,
        samples: 100,
        seed: 55,
        includeSensitivity: false,
        noise: {
          ...ZERO_NOISE_MODEL,
          vehicleLengthSigmaM: 0.4,
          vehicleWidthSigmaM: 0.15,
        },
      }),
    );
    expect(dimOnly.events).not.toBeNull();
    expect(dimOnly.events!.minProxyDistance.quantiles.width90).toBeCloseTo(0, 6);
    expect(dimOnly.events!.minClearanceM!.quantiles.width90!).toBeGreaterThan(0.2);
  });

  it("explicitly distinguishes empirical perturbation quantiles from confidence intervals", () => {
    const res = runUncertainty(baseInput({ samples: 40, includeSensitivity: false }));
    expect(res.selected.speed.quantiles.kind).toBe("empirical_perturbation_quantiles");
    expect(res.provenance.statisticalInterpretation).toMatch(/NOT frequentist confidence intervals/i);
    expect(res.events!.disclaimer).toMatch(/not confirmed physical contact/i);
  });

  it("keeps runtime uncertainty modules isolated from ground-truth files", () => {
    for (const file of [
      "src/core/uncertainty/engine.ts",
      "src/core/uncertainty/worker.ts",
      "src/core/uncertainty/workerProtocol.ts",
      "src/core/uncertainty/runner.ts",
      "src/components/uncertainty/UncertaintyPanel.tsx",
    ]) {
      expect(readFileSync(file, "utf8").toLowerCase()).not.toContain("truth");
    }
  });

  it("provides a working legacy tuple adapter", () => {
    const rows = makeSyntheticTrack(1, 10, 8, -4);
    const [p05, p95, rejected] = computeLegacyIntervalAdapter(
      rows,
      refs,
      0.155,
      5,
      1.0,
      13,
      80,
      true,
    );
    expect(Number.isFinite(p05)).toBe(true);
    expect(Number.isFinite(p95)).toBe(true);
    expect(p95).toBeGreaterThan(p05);
    expect(rejected).toBe(0);
  });
});
