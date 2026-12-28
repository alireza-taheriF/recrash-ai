# Sensitivity of Planar Road Trajectories to Monocular Calibration and Localization Error

**Author:** Alireza Taheri  
**Affiliation:** M.Sc. Student in Artificial Intelligence, Shahrood University of Technology  
**Status:** Working research manuscript aligned with ReCrash AI V1.0 prototype (commit baseline `3b6b1c5`)

## 1. Abstract

Monocular roadside cameras frequently record near-misses and collisions without supplying metric depth, intrinsic camera parameters, or independent survey control. We present and analyze a local-first, browser-based reconstruction prototype that separates observed media, detected bounding proxies, normalized Direct Linear Transform (DLT) road-plane projection, gap-gated kinematic differentiation, seeded perturbation sensitivity, counterfactual braking, and post-hoc reference evaluation. Across six encoded 10 Hz painted-target development clips (122 eligible target samples per clip), mean radial position error ranges from 0.086 m (emergency braking, RMSE 0.091 m, 122/122 matched) to 0.554 m (occluded intersection, RMSE 0.806 m, 117/122 matched, 5 missing), compared with 0.377 m (RMSE 0.610 m, 118/122 matched, 4 missing) on the unoccluded intersection baseline. These measurements are descriptive development results under known affine camera geometry and controlled color segmentation; they do not validate neural detection accuracy or real-world generalization. We outline a falsifiable evaluation protocol using held-out camera poses, distributed versus compact control layouts, independent check points, and consented surveyed field footage.

## 2. Introduction and Related Work

Affordable fixed-camera analysis is appealing for transportation safety research, yet monocular reconstruction can easily produce visually plausible trajectories with large, unquantified metric errors. Prior work in multiple-view geometry established that linear projective estimation requires isotropic coordinate normalization to maintain numerical conditioning (Hartley, 1997; Hartley & Zisserman, 2004). On the perception side, single-stage anchor-free detectors such as YOLOX (Ge et al., 2021) enable browser-side CPU inference via WebAssembly, while online multi-object tracking commonly pairs motion prediction with linear assignment via the Hungarian algorithm (Kuhn, 1955; Bewley et al., 2016). For uncertainty quantification, metrological guidance recommends propagating input distributions via Monte Carlo sampling while explicitly distinguishing random spread from unmodeled systematic bias (JCGM 101:2008).

ReCrash AI isolates these components inside a transparent, client-side architecture so researchers can inspect exactly where metric assumptions enter and where evidence stops.

## 3. Research Questions and Methods

We focus on two falsifiable questions:

1. **Reference geometry:** For equal image localization noise, how much larger is median radial position error for observations extrapolated outside a compact four-point control hull than for observations inside a distributed control hull?
2. **Uncertainty calibration:** How often do empirical 5–95% speed quantiles from independent zero-mean pixel perturbations fail to cover true speed when tracking or calibration errors are systematic?

### 3.1 Coordinate Frames and Contact Proxies

All observations are indexed by seconds from the media origin on a 480-pixel-wide analysis raster with preserved aspect ratio. A detected box $(x, y, w, h)$ maps to a road contact proxy:

$$u_p = x + \frac{w}{2}, \qquad v_p = y + \alpha h$$

where $\alpha = 1.0$ (bottom center) for YOLOX detections and $\alpha = 0.68$ for painted synthetic targets. Unobserved predictions never enter the observation list.

### 3.2 Normalized DLT Planar Calibration

Given $n \ge 4$ non-collinear correspondences $\{(u_k, v_k, X_k, Y_k)\}$, both image and road-plane coordinates are centered and scaled isotropically to mean radius $\sqrt{2}$ via transforms $T_i$ and $T_w$ (Hartley, 1997; Hartley & Zisserman, 2004). The normalized $2n \times 9$ DLT matrix is solved via singular value decomposition (last right singular vector $\tilde{H}$), yielding $H = T_w^{-1}\tilde{H}T_i$:

$$X = \frac{h_{11}u + h_{12}v + h_{13}}{h_{31}u + h_{32}v + h_{33}}, \qquad Y = \frac{h_{21}u + h_{22}v + h_{23}}{h_{31}u + h_{32}v + h_{33}}$$

The implementation reports singular-value condition ratio and bidirectional fit RMSE (pixels and meters) and rejects malformed, duplicate, near-collinear, or horizon-straddling controls, falling back to pixel space rather than emitting invalid meters. Four exact correspondences provide zero redundant degrees of freedom and cannot independently verify survey accuracy.

### 3.3 Motion-Predicted Hungarian Association

For YOLOX detections, each active track predicts its next center $\hat{c}_i$ linearly from its last two observations when available. Candidate assignments are gated by class, elapsed gap $\Delta t \le 0.6\text{ s}$, and Euclidean center distance below $g_i = \max(20\text{ px}, w_i, h_i)$. Optimal matching minimizes the heuristic cost via the Hungarian method (Kuhn, 1955):

$$C(i, j) = 0.6 \frac{\|c_j - \hat{c}_i\|_2}{g_i} + 0.4 \bigl(1 - \mathrm{IoU}(b_j, \hat{b}_i)\bigr)$$

Because tracks expire after $0.6\text{ s}$, sampling rates below $2\text{ Hz}$ cannot link consecutive observations. Painted synthetic targets use a separate fixed-label color protocol to isolate geometry from learned detection.

### 3.4 Gap-Gated Kinematics, Perturbation Sensitivity, and Counterfactual Braking

For bracketing indices $l, r$ within $\pm 1$ (short) or $\pm 3$ (wide) samples and adjacent intervals $\le 1.55 / f_s$:

$$\mathbf{v}_i = \frac{\mathbf{p}_r - \mathbf{p}_l}{t_r - t_l}, \qquad a_i = \frac{2}{t_r - t_l}\left\|\frac{\mathbf{p}_r - \mathbf{p}_i}{t_r - t_i} - \frac{\mathbf{p}_i - \mathbf{p}_l}{t_i - t_l}\right\|_2$$

Missing derivatives remain unavailable (`NaN`) across gaps and endpoints. Seeded uniform draws $\varepsilon \sim \mathcal{U}(-\sqrt{3}\sigma, \sqrt{3}\sigma)$ perturb image references and box positions over $n$ trials, refitting the homography and reporting empirical order statistics at $\lfloor 0.05m \rfloor$ and $\lfloor 0.95m \rfloor$ alongside the rejected trial count $n - m$. Counterfactual straight-line braking evaluates:

$$d(t) = v\min(t, \tau) + vb - \frac{1}{2}\mu g b^2, \qquad b = \mathrm{clip}\!\left(t - \tau,\; 0,\; \frac{v}{\mu g}\right), \qquad g = 9.81\text{ m/s}^2$$

This law is strictly counterfactual and does not model steering, contact mechanics, injury, or driver responsibility.

## 4. Development Evaluation Results

Independent evaluation joins reconstructed tracks to standalone synthetic truth files strictly after inference (`src/core/evaluation.ts`). Each eligible target ID and 10 Hz tick is counted once (122 eligible samples per clip, including off-screen targets); missing matches and excluded duplicate/unmatched rows are reported separately.

| Synthetic Scene | Matched ($n$) | Missing | Radial MAE (m) | Radial RMSE (m) |
|---|---:|---:|---:|---:|
| Intersection (baseline) | 118 | 4 | 0.377 | 0.610 |
| Rear-end collision | 122 | 0 | 0.145 | 0.210 |
| Lane-change sideswipe | 122 | 0 | 0.164 | 0.269 |
| Emergency braking | 122 | 0 | 0.086 | 0.091 |
| Occluded intersection | 117 | 5 | 0.554 | 0.806 |
| Low-light collision | 114 | 8 | 0.476 | 0.550 |

In a four-sample smoke check on the synthetic intersection clip, YOLOX-Nano returned zero detections, whereas a static local bus fixture returned four detections with one persistent ID. Thus, the table above characterizes the painted-target color protocol under known affine geometry and must not be interpreted as neural detection accuracy or field performance.

## 5. Defensible Contributions

1. **Provenance-explicit local pipeline:** Separates observed media, detected proxies, calibrated road-plane estimates, empirical sensitivity intervals, counterfactual simulations, and post-hoc evaluation without uploading footage.
2. **Conditioning diagnostics and horizon guards:** Surfaces normalized DLT condition ratios and bidirectional fit residuals while rejecting degenerate or horizon-straddling projections into pixel-space fallback.
3. **Missingness-aware evaluation accounting:** Reports matched, missing, and excluded counts alongside MAE and RMSE so occlusion drop-outs are not masked by matched-only averages.
4. **Reproducible sensitivity study scaffold:** Provides deterministic seeded perturbations and open synthetic benchmarks to test calibration layout hypotheses before surveyed field collection.

## 6. Limitations and Future Work

Current limitations include stationary-camera and flat-road assumptions, zero lens-distortion correction, approximate browser seek timestamps under variable frame rates, CPU-only YOLOX-Nano inference with 0.6 s track expiry, independent zero-mean noise assumptions that omit systematic bias, and simplified affine synthetic scenes without held-out real-world validation. Future work will freeze preprocessing before evaluating held-out camera poses, distributed versus compact surveyed control layouts with independent check points, and consented fixed-camera field captures.

## 7. Verified References

- Bewley, A., Ge, Z., Ott, L., Ramos, F., & Upcroft, B. (2016). Simple Online and Realtime Tracking. *IEEE International Conference on Image Processing (ICIP)*, 3464–3468. https://doi.org/10.1109/ICIP.2016.7533003
- Ge, Z., Liu, S., Wang, F., Li, Z., & Sun, J. (2021). YOLOX: Exceeding YOLO Series in 2021. *arXiv preprint arXiv:2107.08430*. https://arxiv.org/abs/2107.08430
- Hartley, R. I. (1997). In Defense of the Eight-Point Algorithm. *IEEE Transactions on Pattern Analysis and Machine Intelligence*, 19(6), 580–593. https://doi.org/10.1109/34.601246
- Hartley, R., & Zisserman, A. (2004). *Multiple View Geometry in Computer Vision* (2nd ed.). Cambridge University Press. https://doi.org/10.1017/CBO9780511811685
- Joint Committee for Guides in Metrology (JCGM). (2008). *Evaluation of measurement data — Supplement 1 to the Guide to the expression of uncertainty in measurement — Propagation of distributions using a Monte Carlo method* (JCGM 101:2008). BIPM. https://doi.org/10.59161/JCGM101-2008
- Kuhn, H. W. (1955). The Hungarian Method for the Assignment Problem. *Naval Research Logistics Quarterly*, 2(1–2), 83–97. https://doi.org/10.1002/nav.3800020109
