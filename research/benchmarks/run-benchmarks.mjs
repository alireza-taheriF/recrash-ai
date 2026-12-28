import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createServer } from "vite";
import { createYoloxDetector, processVideoFile } from "../process.mjs";

const RESULTS_DIR = "research/benchmarks/results";
mkdirSync(RESULTS_DIR, { recursive: true });

const config = JSON.parse(
  readFileSync("research/benchmarks/config.json", "utf8"),
);

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeReferenceGrid(count, jitterPx, seed) {
  const rand = seededRand(seed);
  const jitter = () => (rand() - 0.5) * Math.sqrt(12) * jitterPx;
  const baseCoords = [
    [-8, -8],
    [8, -8],
    [8, 8],
    [-8, 8],
    [0, -8],
    [0, 8],
    [-8, 0],
    [8, 0],
    [-4, -4],
    [4, -4],
    [4, 4],
    [-4, 4],
  ];
  return baseCoords.slice(0, count).map(([X, Y]) => [
    240 + 13 * X - 7.5 * Y + jitter(),
    135 + 5 * X + 9 * Y + jitter(),
    X,
    Y,
  ]);
}

function summarizeRow(meta, res) {
  return {
    ...meta,
    mode: res.provenance.mode,
    calibration_valid: res.calibrationValid,
    total: res.accounting.total,
    matched: res.accounting.matched,
    missing: res.accounting.missing,
    excluded: res.accounting.excluded,
    mae_m: res.position.mae,
    rmse_m: res.position.rmse,
    p95_m: res.position.p95,
    max_m: res.position.max,
    speed_mae_mps: res.kinematics.speedMae,
    speed_rmse_mps: res.kinematics.speedRmse,
    acc_mae_mps2: res.kinematics.accMae,
    precision: res.detection.precision,
    recall: res.detection.recall,
    f1: res.detection.f1,
    mean_iou: res.detection.meanIoU,
    id_switches: res.identity.idSwitches,
    fragmentations: res.identity.trackFragmentations,
    dominant_id_fraction: res.identity.dominantIdFraction,
    mc90_coverage: res.coverage.empiricalCoverage,
    mc90_evaluated: res.coverage.evaluated,
    ms_per_frame: res.throughput?.msPerFrame ?? null,
    fps: res.throughput?.fps ?? null,
    failure_count: res.failures.length,
  };
}

function toCsv(rows) {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const fmt = (v) => {
    if (v === null || v === undefined) return "";
    if (typeof v === "number") return Number.isFinite(v) ? v.toFixed(6) : "";
    const str = String(v);
    return str.includes(",") ? `"${str.replace(/"/g, '""')}"` : str;
  };
  return (
    [
      headers.join(","),
      ...rows.map((r) => headers.map((h) => fmt(r[h])).join(",")),
    ].join("\n") + "\n"
  );
}

async function main() {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "error",
  });
  try {
    const {
      buildGeometryOnlyBoxes,
      evaluateScenario,
      formatEvaluationCsv,
    } = await vite.ssrLoadModule("/src/core/evaluation.ts");
    const { track } = await vite.ssrLoadModule("/src/core/tracking.ts");

    console.log("Loading YOLOX-Nano WASM detector...");
    const yoloxDetector = await createYoloxDetector("public/nano.onnx");

    const sceneRows = [];
    const allFailures = [];

    // 1. Re-run all 6 development scenes across geometry-only, color, and neural modes
    console.log(
      "Evaluating development scenes 0-5 across geometry-only, color, and neural modes...",
    );
    for (const scene of config.developmentScenes) {
      const truth = JSON.parse(readFileSync(scene.truth, "utf8"));

      // 1a. Geometry-only mode (ideal ground-contact projection, isolating geometry/derivatives)
      const geomBoxes = buildGeometryOnlyBoxes(truth.frames, {
        samplingHz: config.defaultEvaluation.samplingHz,
      });
      const geomEval = evaluateScenario(geomBoxes, truth.frames, {
        ...config.defaultEvaluation,
        mode: "geometry-only",
        evaluateCoverage: true,
      });
      sceneRows.push(
        summarizeRow(
          { split: "dev", scene_id: scene.id, scene_name: scene.name },
          geomEval,
        ),
      );

      // 1b. Color mode (real FFmpeg + color.mjs pipeline on encoded MP4)
      const colorRun = await processVideoFile(scene.video, {
        mode: "color",
        width: 480,
        height: 270,
        sourceFps: 20,
        hz: 10,
      });
      const colorEval = evaluateScenario(colorRun.rows, truth.frames, {
        ...config.defaultEvaluation,
        mode: "color",
        evaluateCoverage: true,
        throughput: colorRun.throughput,
      });
      sceneRows.push(
        summarizeRow(
          { split: "dev", scene_id: scene.id, scene_name: scene.name },
          colorEval,
        ),
      );
      writeFileSync(
        `${RESULTS_DIR}/scene_${scene.id}_color_errors.csv`,
        formatEvaluationCsv(colorEval),
      );
      if (colorEval.failures.length) {
        allFailures.push({
          split: "dev",
          sceneId: scene.id,
          mode: "color",
          failures: colorEval.failures,
        });
      }

      // 1c. Neural mode (real FFmpeg + YOLOX-Nano ONNX WASM + Hungarian tracker on encoded MP4)
      const neuralRun = await processVideoFile(scene.video, {
        mode: "neural",
        width: 480,
        height: 270,
        sourceFps: 20,
        hz: 2,
        yoloxDetector,
        tracker: track,
      });
      const neuralEval = evaluateScenario(neuralRun.rows, truth.frames, {
        ...config.defaultEvaluation,
        samplingHz: 2,
        mode: "neural",
        evaluateCoverage: false,
        throughput: neuralRun.throughput,
      });
      sceneRows.push(
        summarizeRow(
          { split: "dev", scene_id: scene.id, scene_name: scene.name },
          neuralEval,
        ),
      );
      if (neuralEval.failures.length) {
        allFailures.push({
          split: "dev",
          sceneId: scene.id,
          mode: "neural",
          failures: neuralEval.failures,
        });
      }
      console.log(
        `  Scene ${scene.id} (${scene.name}): color MAE=${colorEval.position.mae?.toFixed(3)}m (n=${colorEval.accounting.matched}/${colorEval.accounting.total}), neural dets=${neuralRun.rows.length} (${neuralRun.throughput.msPerFrame?.toFixed(1)} ms/f)`,
      );
    }

    // 2. Held-out seeds 101-103
    if (!existsSync("research/benchmarks/heldout/heldout_101.mp4")) {
      console.log("Generating held-out synthetic scenes (seeds 101-103)...");
      const gen = spawnSync(
        "python3",
        ["research/benchmarks/generate-heldout.py"],
        { stdio: "inherit" },
      );
      if (gen.status !== 0) {
        throw new Error("Failed to generate held-out scenes");
      }
    }

    const heldOutRows = [];
    console.log("Evaluating held-out seeds 101-103...");
    for (const h of config.heldOutSeeds) {
      const mp4 = `research/benchmarks/heldout/heldout_${h.seed}.mp4`;
      const truth = JSON.parse(
        readFileSync(`research/benchmarks/heldout/truth_${h.seed}.json`, "utf8"),
      );

      const geomBoxes = buildGeometryOnlyBoxes(truth.frames, { samplingHz: 10 });
      const geomEval = evaluateScenario(geomBoxes, truth.frames, {
        ...config.defaultEvaluation,
        mode: "geometry-only",
        evaluateCoverage: true,
      });
      heldOutRows.push(
        summarizeRow(
          { split: "held-out", scene_id: h.seed, scene_name: h.name },
          geomEval,
        ),
      );

      const colorRun = await processVideoFile(mp4, {
        mode: "color",
        width: 480,
        height: 270,
        sourceFps: 20,
        hz: 10,
      });
      const colorEval = evaluateScenario(colorRun.rows, truth.frames, {
        ...config.defaultEvaluation,
        mode: "color",
        evaluateCoverage: true,
        throughput: colorRun.throughput,
      });
      heldOutRows.push(
        summarizeRow(
          { split: "held-out", scene_id: h.seed, scene_name: h.name },
          colorEval,
        ),
      );
      if (colorEval.failures.length) {
        allFailures.push({
          split: "held-out",
          sceneId: h.seed,
          mode: "color",
          failures: colorEval.failures,
        });
      }

      const neuralRun = await processVideoFile(mp4, {
        mode: "neural",
        width: 480,
        height: 270,
        sourceFps: 20,
        hz: 2,
        yoloxDetector,
        tracker: track,
      });
      const neuralEval = evaluateScenario(neuralRun.rows, truth.frames, {
        ...config.defaultEvaluation,
        samplingHz: 2,
        mode: "neural",
        throughput: neuralRun.throughput,
      });
      heldOutRows.push(
        summarizeRow(
          { split: "held-out", scene_id: h.seed, scene_name: h.name },
          neuralEval,
        ),
      );
      console.log(
        `  Held-out ${h.seed} (${h.name}): color MAE=${colorEval.position.mae?.toFixed(3)}m (n=${colorEval.accounting.matched}/${colorEval.accounting.total}), neural dets=${neuralRun.rows.length}`,
      );
    }

    // 3. Comparative Experiments A-H
    console.log("Running comparative experiments A-H...");
    const expRows = [];
    const truth0 = JSON.parse(readFileSync("public/truth0.json", "utf8"));
    const truth3 = JSON.parse(readFileSync("public/truth3.json", "utf8"));
    const truth4 = JSON.parse(readFileSync("public/truth4.json", "utf8"));
    const run0 = JSON.parse(readFileSync("public/run0.json", "utf8"));
    const run3 = JSON.parse(readFileSync("public/run3.json", "utf8"));
    const run4 = JSON.parse(readFileSync("public/run4.json", "utf8"));

    // Experiment A: Filtering / Smoothing
    for (const smooth of config.experiments.A_filtering.smoothValues) {
      const res = evaluateScenario(run3, truth3.frames, {
        ...config.defaultEvaluation,
        mode: "color",
        smooth,
        evaluateCoverage: true,
      });
      expRows.push(
        summarizeRow(
          {
            experiment: "A_filtering",
            condition: smooth ? "smooth_w3" : "raw_w1",
            scene_id: 3,
          },
          res,
        ),
      );
    }

    // Experiment B: Calibration point count
    for (const count of config.experiments.B_point_count.pointCounts) {
      const pts = makeReferenceGrid(
        count,
        config.experiments.B_point_count.jitterPx,
        config.experiments.B_point_count.seed,
      );
      const res = evaluateScenario(run0, truth0.frames, {
        ...config.defaultEvaluation,
        mode: "color",
        referencePoints: pts,
      });
      expRows.push(
        summarizeRow(
          {
            experiment: "B_point_count",
            condition: `${count}_points_jitter_1.5px`,
            scene_id: 0,
          },
          res,
        ),
      );
    }

    // Experiment C: Resolution
    for (const width of config.experiments.C_resolution.widths) {
      const height = Math.round((width * 9) / 16);
      const run = await processVideoFile("public/0.mp4", {
        mode: "color",
        width,
        height,
        sourceFps: 20,
        hz: 10,
      });
      const res = evaluateScenario(run.rows, truth0.frames, {
        ...config.defaultEvaluation,
        mode: "color",
        throughput: run.throughput,
      });
      expRows.push(
        summarizeRow(
          {
            experiment: "C_resolution",
            condition: `${width}x${height}`,
            scene_id: 0,
          },
          res,
        ),
      );
    }

    // Experiment D: Occlusion
    for (const dropRate of config.experiments.D_occlusion.dropoutRates) {
      const rand = seededRand(config.experiments.D_occlusion.seed);
      const kept = dropRate === 0 ? run0 : run0.filter(() => rand() >= dropRate);
      const res = evaluateScenario(kept, truth0.frames, {
        ...config.defaultEvaluation,
        mode: "color",
      });
      expRows.push(
        summarizeRow(
          {
            experiment: "D_occlusion",
            condition: `dropout_${Math.round(dropRate * 100)}pct`,
            scene_id: 0,
          },
          res,
        ),
      );
    }
    const occSceneEval = evaluateScenario(run4, truth4.frames, {
      ...config.defaultEvaluation,
      mode: "color",
    });
    expRows.push(
      summarizeRow(
        {
          experiment: "D_occlusion",
          condition: "scene4_tree_occluded",
          scene_id: 4,
        },
        occSceneEval,
      ),
    );

    // Experiment E: Sampling rate
    for (const hz of config.experiments.E_sampling_rate.hzValues) {
      const run = await processVideoFile("public/0.mp4", {
        mode: "color",
        width: 480,
        height: 270,
        sourceFps: 20,
        hz,
      });
      const res = evaluateScenario(run.rows, truth0.frames, {
        ...config.defaultEvaluation,
        mode: "color",
        samplingHz: hz,
        throughput: run.throughput,
      });
      expRows.push(
        summarizeRow(
          { experiment: "E_sampling_rate", condition: `${hz}_hz`, scene_id: 0 },
          res,
        ),
      );
    }

    // Experiment F: Observation pixel noise
    for (const noisePx of config.experiments.F_noise.noisePxValues) {
      const noisyBoxes = buildGeometryOnlyBoxes(truth0.frames, {
        samplingHz: 10,
        noisePx,
        seed: config.experiments.F_noise.seed,
      });
      const res = evaluateScenario(noisyBoxes, truth0.frames, {
        ...config.defaultEvaluation,
        mode: "geometry-only",
        mcNoisePx: Math.max(0.5, noisePx),
        evaluateCoverage: true,
      });
      expRows.push(
        summarizeRow(
          { experiment: "F_noise", condition: `noise_${noisePx}px`, scene_id: 0 },
          res,
        ),
      );
    }

    // Experiment G: Manual labels vs automated color on occluded scene 4
    const manualBoxes = buildGeometryOnlyBoxes(truth4.frames, {
      samplingHz: 10,
      noisePx: config.experiments.G_manual_labels.manualClickNoisePx,
      seed: config.experiments.G_manual_labels.seed,
    });
    const manualEval = evaluateScenario(manualBoxes, truth4.frames, {
      ...config.defaultEvaluation,
      mode: "geometry-only",
      evaluateCoverage: true,
    });
    expRows.push(
      summarizeRow(
        {
          experiment: "G_manual_labels",
          condition: "automated_color_scene4",
          scene_id: 4,
        },
        occSceneEval,
      ),
    );
    expRows.push(
      summarizeRow(
        {
          experiment: "G_manual_labels",
          condition: "manual_ground_contact_0.5px_scene4",
          scene_id: 4,
        },
        manualEval,
      ),
    );

    // Experiment H: Calibration bias
    for (const biasPx of config.experiments.H_calibration_bias.biasPxValues) {
      const res = evaluateScenario(run0, truth0.frames, {
        ...config.defaultEvaluation,
        mode: "color",
        biasPx,
      });
      expRows.push(
        summarizeRow(
          {
            experiment: "H_calibration_bias",
            condition: `bias_${biasPx}px`,
            scene_id: 0,
          },
          res,
        ),
      );
    }

    writeFileSync(`${RESULTS_DIR}/scenes_summary.csv`, toCsv(sceneRows));
    writeFileSync(`${RESULTS_DIR}/heldout_summary.csv`, toCsv(heldOutRows));
    writeFileSync(`${RESULTS_DIR}/experiments_summary.csv`, toCsv(expRows));
    writeFileSync(
      `${RESULTS_DIR}/failures.json`,
      JSON.stringify(allFailures, null, 2),
    );
    writeFileSync(
      `${RESULTS_DIR}/benchmark_report.json`,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          realWorldClaim: false,
          config,
          developmentScenes: sceneRows,
          heldOutScenes: heldOutRows,
          experiments: expRows,
          failures: allFailures,
        },
        null,
        2,
      ),
    );
    console.log(`Saved benchmark CSVs and JSON report to ${RESULTS_DIR}/`);
  } finally {
    await vite.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
