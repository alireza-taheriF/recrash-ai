import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildErrorHistogram,
  buildGeometryOnlyBoxes,
  computeIoU,
  evaluateScenario,
  formatEvaluationConfigJson,
  formatEvaluationCsv,
  projectSyntheticVehicleBox,
  type TruthFrame,
} from "../../../src/core/evaluation";
import type { Box } from "../../../src/core/math";

const linearTruth: TruthFrame[] = Array.from({ length: 11 }, (_, i) => {
  const t = Number((i * 0.1).toFixed(2));
  return [
    t,
    [
      [-5 + 4 * t, 1.5, 0], // Target 1: constant 4 m/s along +X
      [1.5, -5 + 3 * t, Math.PI / 2], // Target 2: constant 3 m/s along +Y
    ],
  ];
});

describe("Agent 11 · Evaluation accounting, denominators, missingness & null metrics", () => {
  it("builds denominator before inspecting predictions and retains off-screen targets", () => {
    const framesWithOffscreen: TruthFrame[] = [
      [
        0,
        [
          [0, 0, 0],
          [500, 500, 0], // Far off-screen in 480x270 raster
        ],
      ],
      [
        0.1,
        [
          [1, 0, 0],
          [500, 500, 0],
        ],
      ],
    ];
    const res = evaluateScenario([], framesWithOffscreen, { mode: "color" });
    expect(res.accounting.total).toBe(4);
    expect(res.accounting.onScreenTotal).toBe(2);
    expect(res.accounting.offScreenTotal).toBe(2);
    expect(res.accounting.matched).toBe(0);
    expect(res.accounting.missing).toBe(4);
    // Null metrics: never substitute 0 for missing observations
    expect(res.position.mae).toBeNull();
    expect(res.position.rmse).toBeNull();
    expect(res.position.p95).toBeNull();
    expect(res.kinematics.speedMae).toBeNull();
    expect(res.kinematics.accMae).toBeNull();
    expect(res.detection.precision).toBeNull();
    expect(res.detection.meanIoU).toBeNull();
    expect(res.identity.dominantIdFraction).toBeNull();
    expect(res.failures.some((f) => f.code === "zero_detections")).toBe(true);
  });

  it("enforces first-valid-wins duplicate rules and reports exact exclusion breakdown", () => {
    const geomBoxes = buildGeometryOnlyBoxes(linearTruth.slice(0, 3), {
      samplingHz: 10,
    }).map((b) => ({
      ...b,
      label: b.id === 1 ? "blue" : "red",
    }));
    const duplicate = { ...geomBoxes[0], x: geomBoxes[0].x + 25 };
    const offTick = { ...geomBoxes[0], t: 0.05 };
    const invalidCoord = { ...geomBoxes[0], t: 0.2, x: Number.NaN };
    const wrongLabel = { ...geomBoxes[0], id: 1, label: "red" };

    const res = evaluateScenario(
      [...geomBoxes, duplicate, offTick, invalidCoord, wrongLabel],
      linearTruth.slice(0, 3),
      { mode: "color", samplingHz: 10 },
    );

    expect(res.accounting.total).toBe(6);
    expect(res.accounting.matched).toBe(6);
    expect(res.accounting.missing).toBe(0);
    expect(res.accounting.excluded).toBe(4);
    expect(res.accounting.exclusionBreakdown).toEqual({
      duplicates: 1,
      outOfSchedule: 1,
      invalidCoords: 1,
      unmatchedLabelOrId: 1,
    });
  });

  it("returns invalid_calibration and null metrics on degenerate reference points", () => {
    const geomBoxes = buildGeometryOnlyBoxes(linearTruth.slice(0, 3));
    const res = evaluateScenario(geomBoxes, linearTruth.slice(0, 3), {
      mode: "geometry-only",
      referencePoints: [
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ],
    });
    expect(res.calibrationValid).toBe(false);
    expect(res.calibrationDiagnostics).toBeNull();
    expect(res.position.mae).toBeNull();
    expect(res.position.rmse).toBeNull();
    expect(res.failures[0]?.code).toBe("invalid_calibration");
  });
});

describe("Agent 11 · Detection IoU, identity continuity, kinematics & coverage", () => {
  it("computes exact IoU and detection precision/recall/F1", () => {
    expect(
      computeIoU(
        { x: 0, y: 0, w: 10, h: 10 },
        { x: 5, y: 0, w: 10, h: 10 },
      ),
    ).toBeCloseTo(50 / 150, 8);
    expect(
      computeIoU(
        { x: 0, y: 0, w: 0, h: 10 },
        { x: 0, y: 0, w: 10, h: 10 },
      ),
    ).toBe(0);

    const truthBox = projectSyntheticVehicleBox(1, 0, 0, 0, 0);
    const exactPred: Box = {
      id: 1,
      t: 0,
      x: truthBox.x,
      y: truthBox.y,
      w: truthBox.w,
      h: truthBox.h,
      label: "car",
    };
    const falsePositive: Box = {
      id: 9,
      t: 0,
      x: 5,
      y: 5,
      w: 15,
      h: 15,
      label: "car",
    };
    const res = evaluateScenario(
      [exactPred, falsePositive],
      [[0, [[0, 0, 0]]]],
      { mode: "neural", samplingHz: 10, iouThreshold: 0.5 },
    );
    expect(res.detection.truePositives).toBe(1);
    expect(res.detection.falsePositives).toBe(1);
    expect(res.detection.falseNegatives).toBe(0);
    expect(res.detection.precision).toBeCloseTo(0.5, 8);
    expect(res.detection.recall).toBeCloseTo(1.0, 8);
    expect(res.detection.meanIoU).toBeCloseTo(1.0, 8);
  });

  it("detects identity switches and track fragmentations in neural mode", () => {
    const boxes = buildGeometryOnlyBoxes(linearTruth, { samplingHz: 10 })
      .filter((b) => b.id === 1)
      // Drop t=0.4 to create a fragmentation, and switch ID from 10 to 11 at t>=0.5
      .filter((b) => Math.abs(b.t - 0.4) > 1e-4)
      .map((b) => ({ ...b, id: b.t < 0.5 ? 10 : 11 }));

    const singleTargetTruth: TruthFrame[] = linearTruth.map(([t, v]) => [
      t,
      [v[0]],
    ]);
    const res = evaluateScenario(boxes, singleTargetTruth, {
      mode: "neural",
      samplingHz: 10,
    });
    expect(res.identity.idSwitches).toBe(1);
    expect(res.identity.trackFragmentations).toBe(1);
    expect(res.identity.uniquePredictedIds).toBe(2);
    expect(res.identity.dominantIdFraction).toBeCloseTo(6 / 10, 8);
    expect(res.failures.some((f) => f.code === "id_switch")).toBe(true);
  });

  it("recovers zero geometry error and accurate constant velocity in geometry-only mode", () => {
    const geomBoxes = buildGeometryOnlyBoxes(linearTruth, { samplingHz: 10 });
    const res = evaluateScenario(geomBoxes, linearTruth, {
      mode: "geometry-only",
      samplingHz: 10,
      evaluateCoverage: true,
      mcNoisePx: 1.5,
      mcSeed: 13,
      mcSamples: 60,
    });
    expect(res.provenance.mode).toBe("geometry-only");
    expect(res.provenance.realWorldClaim).toBe(false);
    expect(res.position.mae).toBeCloseTo(0, 8);
    expect(res.kinematics.speedMae).toBeCloseTo(0, 6);
    expect(res.kinematics.accMae).toBeCloseTo(0, 6);
    expect(res.coverage.evaluated).toBeGreaterThan(0);
    expect(res.coverage.empiricalCoverage).toBeGreaterThanOrEqual(0.8);
  });

  it("builds histograms and serializes valid CSV and configuration JSON", () => {
    const bins = buildErrorHistogram([0.1, 0.2, 0.5, 0.9, 1.0], 5);
    expect(bins.length).toBe(5);
    expect(bins.reduce((sum, b) => sum + b.count, 0)).toBe(5);

    const run0 = JSON.parse(readFileSync("public/run0.json", "utf8"));
    const truth0 = JSON.parse(readFileSync("public/truth0.json", "utf8"));
    const res = evaluateScenario(run0, truth0.frames, { mode: "color" });
    const csv = formatEvaluationCsv(res);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toContain("mode,target_id,predicted_id,time_s,error_m");
    expect(lines.length).toBe(res.accounting.matched + 1);

    const cfg = JSON.parse(formatEvaluationConfigJson(res));
    expect(cfg.provenance.realWorldClaim).toBe(false);
    expect(cfg.accounting.total).toBe(122);
    expect(cfg.accounting.matched).toBe(118);
  });
});

describe("Agent 11 · Benchmark artifacts & held-out seed verification", () => {
  it("has verified benchmark summaries for all 6 dev scenes, 3 held-out seeds, and experiments A-H", () => {
    for (const file of [
      "research/benchmarks/config.json",
      "research/benchmarks/results/scenes_summary.csv",
      "research/benchmarks/results/heldout_summary.csv",
      "research/benchmarks/results/experiments_summary.csv",
      "research/benchmarks/results/failures.json",
      "research/benchmarks/results/benchmark_report.json",
    ]) {
      expect(existsSync(file)).toBe(true);
    }

    const report = JSON.parse(
      readFileSync("research/benchmarks/results/benchmark_report.json", "utf8"),
    );
    expect(report.realWorldClaim).toBe(false);
    // 6 dev scenes x 3 modes = 18 rows
    expect(report.developmentScenes).toHaveLength(18);
    // 3 held-out seeds x 3 modes = 9 rows
    expect(report.heldOutScenes).toHaveLength(9);
    // All 8 comparative experiments A-H present
    const expNames = new Set(report.experiments.map((r: { experiment: string }) => r.experiment));
    for (const key of [
      "A_filtering",
      "B_point_count",
      "C_resolution",
      "D_occlusion",
      "E_sampling_rate",
      "F_noise",
      "G_manual_labels",
      "H_calibration_bias",
    ]) {
      expect(expNames.has(key)).toBe(true);
    }
  });
});
