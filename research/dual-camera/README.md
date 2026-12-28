# Experimental Dual-Camera Reconstruction (`Agent 14`)

> **Status:** Experimental and strictly isolated from the monocular release (`App.tsx`, `Scene.tsx`, `Info.tsx`, and monocular loaders are untouched). Do not block monocular release validation on this module.

## Scope & Architecture

This module implements two-camera synchronization, shared-world calibration, manual cross-camera identity mapping, ray-compatibility-gated 3D triangulation, 2D ground-plane inverse-variance fusion, uncertainty propagation, and strictly post-hoc evaluation against separate reference truth:

- `src/core/multicamera/types.ts` — Immutable observation, rig, offset, identity mapping, fusion, uncertainty, and separate truth schemas with explicit coordinate frames (`image_px_480w`, `shared_world_m`) and provenance tags (`observed_media`, `detected_box`, `estimate`, `assumption`, `reference_truth`, `unavailable`).
- `src/core/multicamera/calibration.ts` — Shared ground-plane homography calibration (delegating to `src/core/calibration.ts`), analytical pinhole camera construction, Hartley-normalized 3D DLT calibration (`calibratePinhole3D`), physical baseline computation, and consistent analysis-raster anchor extraction (`observationAnchorPx`).
- `src/core/multicamera/sync.ts` — Non-mutating offset alignment (`t_aligned = t_B_local + offsetSec`), temporal overlap computation, bracketed linear interpolation for asynchronous frames with explicit gap rejection, and qualified offset suggestion (`suggestTimeOffset`).
- `src/core/multicamera/triangulation.ts` — Skew-ray closest midpoint 3D triangulation with explicit gates (`low_baseline`, `low_parallax_angle`, `behind_camera`, `incompatible_rays`, `high_reprojection_error`) and first-order finite-difference Jacobian uncertainty propagation (`sigmaX`, `sigmaY`, `sigmaZ`, `radius95M`).
- `src/core/multicamera/fusion.ts` — Full dual-camera fusion pipeline (`fuseDualCamera`) supporting 3D pinhole triangulation and 2D shared ground-plane fusion, manual identity validation (`unresolved_identity`, `duplicate_identity_mapping`), per-camera reprojection residuals, disagreement metrics, and global/per-sample rejection accounting.
- `src/core/multicamera/evaluation.ts` — Strictly post-hoc evaluation (`evaluateDualCameraFusion`) comparing fused estimates to separate `DualCameraTruthFrame[]` without ever exposing truth to inference, calibration, synchronization, or fusion.
- `src/components/multicamera/ExperimentalMultiCameraLab.tsx` — Isolated client-side React workspace supporting two local video files, manual & qualified offset controls, manual identity mapping, top-down `shared_world_m` SVG plot, residual/uncertainty diagnostics, and optional post-hoc truth evaluation on a deterministic synthetic preset.

## Conventions, Units & Rejection Gates

- **Time convention:** Explicit seconds (`s`). Camera A defines the reference clock; Camera B timestamps are aligned via `tAlignedSec = tLocalSec + offsetSec`.
- **Spatial frames:** `image_px_480w` (480 px analysis raster) and `shared_world_m` (right-handed meters, `Z = 0` ground plane).
- **Mandatory rejection gates:**
  - `non_overlap`: Zero or negative temporal overlap between Camera A and offset-aligned Camera B.
  - `low_baseline`: Physical optical-center separation below `minBaselineM` (default `1.5 m`).
  - `low_parallax_angle`: Ray intersection angle below `minRayAngleDeg` (default `5.0 deg`).
  - `behind_camera`: Cheirality failure (triangulated point has non-positive depth along either camera ray).
  - `incompatible_rays`: Closest distance between skew rays exceeds `maxRaySkewM` (default `0.75 m`).
  - `high_reprojection_error`: Either camera reprojection error exceeds `maxReprojectionPx` (default `6.0 px`).
  - `rejected_gap`: Nearest bracketing frames in Camera B exceed `maxAsyncGapSec` (default `0.25 s`).
  - `unresolved_identity` / `duplicate_identity_mapping`: Missing, unresolved, or duplicated manual track correspondences.
  - `ambiguous_minimum` / `insufficient_matched_pairs`: Flat/stationary offset cost curve or too few matched pairs to qualify an automatic offset suggestion.

## Reproducible Synthetic Benchmark Results

Run command:

```bash
node research/dual-camera/run-benchmark.mjs
```

Measured outputs on synthetic dual-view scenarios (Camera A at `[-12, -16, 7.5] m` @ `10 Hz`, Camera B at `[14, -14, 8.0] m` @ `12.5 Hz` with `+0.03 s` phase shift, `26.082 m` physical baseline, true offset `+0.73 s`, two crossing 3D vehicles):

| Scenario | Offset Est. (s) | Offset Err (s) | Accepted / Eligible | 3D MAE / RMSE (m) | XY MAE / RMSE (m) | Z MAE / RMSE (m) | Reproj RMSE Cam A / Cam B (px) | Empirical 95% Coverage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `noiseless_linear_async` | `0.730` (`qualified`) | `0.0000` | `72 / 72` | `0.0003` / `0.0003` | `0.0002` / `0.0003` | `0.0001` / `0.0001` | `0.0007` / `0.0048` | `100.0%` |
| `noisy_curved_async_0.6px` | `0.756` (`qualified`) | `0.0260` | `72 / 72` | `0.0771` / `0.0832` | `0.0702` / `0.0767` | `0.0254` / `0.0323` | `0.7723` / `1.0804` | `100.0%` |

- **3D DLT Calibration (`calibratePinhole3D`, 10 non-coplanar control points):** Reprojection RMSE `1.45e-13 px`, recovered baseline `26.0816 m`.

## Scientific Assumptions & Remaining Limitations

1. **No lens distortion correction:** Pinhole projection assumes undistorted rectilinear frames; wide-angle dashcam/CCTV distortion is not yet modeled and will bias triangulation if unrectified.
2. **Constant clock offset:** Synchronization assumes a constant scalar offset `offsetSec` over the clip duration and does not model clock drift or variable frame-rate jitter.
3. **Linear image-space interpolation:** Asynchronous Camera B anchors are linearly interpolated between adjacent bracketing frames within `maxAsyncGapSec`, which introduces second-order curvature error during rapid maneuvers or coarse frame rates.
4. **Manual identity mapping & calibration:** Cross-camera re-identification and 3D/ground-plane control-point picking remain manual; automatic appearance-based ReID is intentionally out of scope.
5. **No real-world dual-camera validation yet:** All reported metrics above are synthetic benchmark measurements; real-world dual-camera validation remains open and should follow monocular real-world validation sign-off.
6. **No fault attribution:** This module outputs geometric trajectories, residuals, disagreements, and uncertainty only.

## Integration Contract (for Agent `00`)

When integrating into the host workspace without impacting monocular initial bundle load:

```tsx
import dynamic from "next/dynamic";

const ExperimentalMultiCameraLab = dynamic(
  () =>
    import("./components/multicamera").then(
      (m) => m.ExperimentalMultiCameraLab,
    ),
  { ssr: false },
);
```

- Mount behind an explicit experimental toggle/tab so monocular startup and bundle size remain unaffected.
- Pass optional `initialRig`, `initialCamAObservations`, `initialCamBObservations`, `initialMappings`, `fusionConfig`, and `onFusionChange` as typed in `ExperimentalMultiCameraLabProps`.
