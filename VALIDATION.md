# Synthetic Benchmark Validation

**Scope notice:** All measurements below are computed exclusively on synthetic fixed-camera clips rendered with known affine/projective geometry (`u = 240 + 13X − 7.5Y`, `v = 135 + 5X + 9Y − 11Z` at `480×270`). **These results do not generalize to real-world traffic footage**, non-planar roads, lens distortion, moving cameras, or uncalibrated field deployments.

## Evaluation Protocol & Accounting

- **Strict inference/truth isolation:** Inference (`public/worker.mjs`, `src/core/analyze.ts`, `src/core/color.mjs`, `src/core/tracking.ts`, `src/core/calibration.ts`, and `research/process.mjs`) never reads or references ground-truth files. Evaluation (`src/core/evaluation.ts`) joins observations to standalone truth files strictly after inference.
- **Independent denominator:** Eligible target ticks (`total`) are constructed from the reference schedule before inspecting detections, retaining off-screen targets in the denominator.
- **Missingness & duplicates:** Missing targets are reported separately and never converted to zero error. When matched samples equal `0` or calibration is invalid, all error and kinematic metrics are `null` (`—` in UI). The first valid observation within `0.1 ms` of a scheduled tick wins; duplicates, out-of-schedule rows, invalid coordinates, and unmatched labels are tallied in `excluded`.
- **Mode separation:** Results are reported separately for `geometry-only` (ideal ground-contact projection isolating homography and finite-difference kinematics), `color` (FFmpeg-decoded frames + `src/core/color.mjs`), and `neural` (FFmpeg-decoded frames + CPU WASM YOLOX-Nano `public/nano.onnx` + Hungarian tracker `src/core/tracking.ts`).

Reproduce all tables and CSV outputs from the repository root with Node 24:

```sh
node research/process.mjs
python3 research/benchmarks/generate-heldout.py
node research/benchmarks/run-benchmarks.mjs
```

Raw CSV outputs, per-sample errors, failure logs, and full configuration are committed under `research/benchmarks/results/`.

## 1. Development Scenes (0–5)

### Color Mode (10 Hz, 480×270, `total = 122` per scene)

| Scene | Matched | Missing | MAE (m) | RMSE (m) | P95 (m) | Speed MAE (m/s) | Acc MAE (m/s²) | Precision | Recall | Mean IoU | ID Sw. | MC 90% Cov. |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 · Intersection | 118 | 4 | 0.377 | 0.610 | 1.789 | 0.437 | 2.684 | 0.915 | 0.908 | 0.582 | 0 | 41.5% |
| 1 · Rear-end | 122 | 0 | 0.145 | 0.210 | 0.309 | 0.144 | 0.933 | 1.000 | 1.000 | 0.555 | 0 | 25.4% |
| 2 · Sideswipe | 122 | 0 | 0.164 | 0.269 | 0.281 | 0.231 | 1.692 | 0.984 | 0.984 | 0.560 | 0 | 56.6% |
| 3 · Braking | 122 | 0 | 0.086 | 0.091 | 0.104 | 0.047 | 0.310 | 1.000 | 1.000 | 0.564 | 0 | 30.3% |
| 4 · Occluded | 117 | 5 | 0.554 | 0.806 | 2.001 | 0.792 | 3.491 | 0.786 | 0.773 | 0.584 | 0 | 24.8% |
| 5 · Low light | 114 | 8 | 0.476 | 0.550 | 1.239 | 0.406 | 2.856 | 0.018 | 0.017 | 0.522 | 0 | 43.0% |

*Note on Scene 5 IoU:* Under 45% brightness (`im * 0.45`), the painted color detector shrinks boxes to only the brightest core pixels, keeping centroid MAE at `0.476 m` while dropping IoU below the `0.50` threshold on most frames (`Precision 0.018`, `Recall 0.017`).

### Geometry-Only Baseline (10 Hz, ideal ground contact)

Across all six scenes, exact ground-contact projection yields `MAE = 0.000 m` and `RMSE = 0.000 m` (confirming homography exactness on nominal references), while finite-difference smoothing over a `±3` window introduces `0.005–0.076 m/s` speed MAE and `0.008–1.043 m/s²` acceleration MAE around sudden post-collision stops (`t = 4.0 s`).

### Neural Mode — YOLOX-Nano WASM + Hungarian Tracker (2 Hz, `total = 26` per scene)

| Scene | Matched | Missing | MAE (m) | RMSE (m) | Speed MAE (m/s) | Precision | Recall | Mean IoU | ID Sw. | Frag. | Throughput (ms/frame) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 · Intersection | 19 | 7 | 2.400 | 2.419 | 0.563 | 1.000 | 0.760 | 0.789 | 1 | 1 | 342.3 |
| 1 · Rear-end | 14 | 12 | 2.220 | 2.227 | 0.191 | 0.643 | 0.346 | 0.770 | 5 | 1 | 229.6 |
| 2 · Sideswipe | 19 | 7 | 2.271 | 2.280 | 0.651 | 0.947 | 0.692 | 0.696 | 4 | 0 | 173.5 |
| 3 · Braking | 22 | 4 | 2.096 | 2.099 | 0.244 | 1.000 | 0.846 | 0.784 | 2 | 0 | 229.7 |
| 4 · Occluded | 17 | 9 | 2.490 | 2.513 | 0.349 | 1.000 | 0.680 | 0.789 | 5 | 1 | 240.8 |
| 5 · Low light | 20 | 6 | 2.422 | 2.452 | 0.676 | 1.000 | 0.800 | 0.800 | 4 | 1 | 88.0 |

*Key finding:* YOLOX-Nano achieves strong 2D box overlap (`Mean IoU 0.70–0.80`, `Precision 0.64–1.00`) on the synthetic vehicles, yet radial ground error is `2.10–2.49 m` because projecting the 2D bounding-box bottom center `(x + w/2, y + h)` onto the road plane introduces a systematic geometric offset relative to the true 3D vehicle center `(X, Y, 0)` under oblique viewing angles, and 2 Hz sampling combined with the `0.6 s` track expiry causes `1–5` ID switches per clip.

## 2. Held-Out Synthetic Seeds (101–103)

Generated with unseen trajectories, speeds, headings, and lighting via `research/benchmarks/generate-heldout.py`:

| Seed | Scenario | Mode | Matched / Total | MAE (m) | RMSE (m) | Speed MAE (m/s) | Precision | Recall | Mean IoU | ID Sw. |
|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 101 | Oblique crossing | color (10 Hz) | 121 / 122 | 0.344 | 0.602 | 0.515 | 0.934 | 0.926 | 0.573 | 0 |
| 101 | Oblique crossing | neural (2 Hz) | 13 / 26 | 2.257 | 2.274 | 0.184 | 1.000 | 0.500 | 0.767 | 5 |
| 102 | Decelerating merge | color (10 Hz) | 122 / 122 | 0.089 | 0.098 | 0.080 | 0.992 | 0.992 | 0.554 | 0 |
| 102 | Decelerating merge | neural (2 Hz) | 12 / 26 | 2.014 | 2.024 | 0.679 | 1.000 | 0.538 | 0.701 | 4 |
| 103 | Dim occluded pass | color (10 Hz) | 116 / 122 | 0.575 | 0.761 | 0.706 | 0.034 | 0.033 | 0.538 | 0 |
| 103 | Dim occluded pass | neural (2 Hz) | 17 / 26 | 2.604 | 2.627 | 0.807 | 1.000 | 0.680 | 0.753 | 5 |

## 3. Comparative Experiments (A–H)

Full numeric rows are in `research/benchmarks/results/experiments_summary.csv`.

- **A · Filtering (Scene 3 braking):** `smooth = true` (`±3` window) reduces speed MAE from `0.087 m/s` to `0.047 m/s` and acceleration MAE from `2.504 m/s²` to `0.310 m/s²` with identical position MAE (`0.086 m`).
- **B · Calibration point count (Scene 0, `σ = 1.5 px` reference jitter):** Increasing references from `4 → 6 → 8 → 12` reduces radial MAE from `0.503 m → 0.429 m → 0.418 m → 0.395 m` and RMSE from `0.721 m → 0.685 m → 0.673 m → 0.662 m`.
- **C · Resolution (Scene 0, color mode):** `320×180` (`4.3 ms/f`, `116/122` matched, `MAE 0.328 m`), `480×270` (`6.0 ms/f`, `118/122`, `MAE 0.377 m`), `640×360` (`10.6 ms/f`, `118/122`, `MAE 0.456 m`), `960×540` (`17.8 ms/f`, `118/122`, `MAE 0.410 m`).
- **D · Occlusion (Scene 0 dropout sweep vs Scene 4 tree occlusion):** Random dropout `0% → 10% → 25% → 40%` increases track fragmentations (`0 → 8 → 18 → 24`) and acceleration MAE (`2.68 → 3.41 → 4.63 → 4.97 m/s²`). Partial tree occlusion (Scene 4) degrades radial MAE from `0.377 m` to `0.554 m` and speed MAE from `0.437 m/s` to `0.792 m/s`.
- **E · Sampling rate (Scene 0):** `5 Hz` (`60/62`, `MAE 0.393 m`, `speed MAE 0.507 m/s`, `acc MAE 1.861 m/s²`), `10 Hz` (`118/122`, `MAE 0.377 m`, `speed MAE 0.437 m/s`, `acc MAE 2.684 m/s²`), `20 Hz` (`234/242`, `MAE 0.368 m`, `speed MAE 0.409 m/s`, `acc MAE 5.369 m/s²`, showing second-derivative noise amplification at higher frame rates).
- **F · Observation pixel noise (`geometry-only`, Scene 0):** Pixel noise `0 → 0.5 → 1 → 2 → 4 px` scales radial MAE linearly (`0.000 → 0.055 → 0.109 → 0.218 → 0.436 m`) and acceleration MAE from `1.043 → 12.950 m/s²`, while empirical MC 90% speed coverage stays between `57.1%` and `63.0%` (below nominal `90%` due to unmodeled post-impact step discontinuities).
- **G · Manual ground-contact labels vs automated color (Scene 4 occluded):** Replacing automated color boxes with `0.5 px`-noise manual ground-contact labels reduces radial MAE from `0.554 m` to `0.053 m` and speed MAE from `0.792 m/s` to `0.174 m/s`, and recovers `119/122` on-screen targets with zero fragmentations.
- **H · Calibration bias (Scene 0, first reference horizontal offset):** Radial MAE rises symmetrically from `0.377 m` (`0 px`) to `0.409 / 0.449 m` (`±5 px`), `0.536 / 0.558 m` (`±10 px`), and `0.836 / 0.834 m` (`±20 px`).

## 4. Known Failure Modes & Limitations

- **Bounding-box bottom-center bias:** Neural 2D boxes under oblique projection incur `>2 m` systematic ground-plane offset even when 2D IoU exceeds `0.75`.
- **Monte Carlo under-coverage:** Empirical 90% speed coverage ranges from `24.8%` to `56.6%` in color mode because the perturbation model omits systematic box-shrinkage, occlusion bias, and step-change braking/impact discontinuities.
- **No real-world validation:** Browser resampling can differ from FFmpeg decoding, and no surveyed real-world crash or traffic dataset has been evaluated.
