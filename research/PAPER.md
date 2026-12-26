# Sensitivity of planar trajectories to monocular measurement error
## Abstract draft
We examine a browser-based pipeline for road-plane estimation from a fixed camera. Six painted-target development clips isolate projection and localization effects. Mean radial error varies with visibility. Independent data are needed to establish generalization.
## Introduction and related work
Motivate affordable fixed-camera analysis. Compare YOLOX detection to controlled color segmentation. Review projective calibration and uncertainty literature before submission.
## Question and methods
How does reference placement affect metric error? Apply a four-reference transformation, local divided differences and seeded perturbations.
## Design and metrics
Freeze settings before varying occlusion, resolution and reference placement on new seeds. Include missingness, radial MAE, RMSE and interval coverage.
## Results and discussion
See VALIDATION.md. Occluded intersection MAE was 0.554 m versus 0.377 m for the baseline. This descriptive comparison does not isolate a causal effect.
## Limits and future work
Affine scenes, non-independent adjacent frames and easy color association limit transfer. Collect surveyed consented fixed-camera footage.
