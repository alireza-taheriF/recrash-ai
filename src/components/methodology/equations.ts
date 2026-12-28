export interface MethodologyEquation {
  readonly id: string;
  readonly step: string;
  readonly title: string;
  readonly formulaText: string;
  readonly latex: string;
  readonly variables: readonly string[];
  readonly unitsAndFrame: string;
  readonly provenance: string;
  readonly codeModule: string;
}

export interface ResearchLimit {
  readonly id: string;
  readonly category: string;
  readonly statement: string;
}

export interface DefensibleContribution {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
}

export const METHODOLOGY_EQUATIONS: readonly MethodologyEquation[] = [
  {
    id: "normalized-dlt",
    step: "01 · Project",
    title: "Normalized DLT planar homography",
    formulaText:
      "X = (h₁₁u + h₁₂v + h₁₃) / (h₃₁u + h₃₂v + h₃₃),  Y = (h₂₁u + h₂₂v + h₂₃) / (h₃₁u + h₃₂v + h₃₃)",
    latex:
      "X = \\frac{h_{11}u + h_{12}v + h_{13}}{h_{31}u + h_{32}v + h_{33}}, \\quad Y = \\frac{h_{21}u + h_{22}v + h_{23}}{h_{31}u + h_{32}v + h_{33}}, \\quad H = T_w^{-1} \\tilde{H} T_i",
    variables: [
      "(u, v): image coordinates on the 480-wide analysis raster (px)",
      "(X, Y): road-plane coordinates in the user-supplied survey frame (m)",
      "T_i, T_w: isotropic centering and scaling transforms setting mean radius to √2",
      "H̃: last right singular vector of the normalized 2n×9 DLT design matrix",
    ],
    unitsAndFrame: "Input: analysis pixels (px). Output: road-plane meters (m) when calibrated; raw pixels (px) when calibration is absent or rejected.",
    provenance: "Estimated geometry (invalid projections beyond or straddling the horizon return NaN / null).",
    codeModule: "src/core/calibration.ts",
  },
  {
    id: "contact-proxy",
    step: "02 · Ground proxy",
    title: "Bounding-box road contact proxy",
    formulaText: "u_p = x + w / 2,   v_p = y + α · h   (α = 1.0 for YOLOX boxes; α = 0.68 for painted synthetic targets)",
    latex: "u_p = x + \\frac{w}{2}, \\quad v_p = y + \\alpha h",
    variables: [
      "(x, y, w, h): detected bounding box in analysis pixels",
      "α: vertical proxy factor (1.0 bottom-center for neural detections, 0.68 for painted targets)",
    ],
    unitsAndFrame: "Analysis raster pixels (480 px width, preserved aspect ratio).",
    provenance: "Detected proxy (never substitutes unobserved predictions into the observation list).",
    codeModule: "src/core/math.ts",
  },
  {
    id: "tracking-cost",
    step: "03 · Associate",
    title: "Motion-predicted Hungarian association cost",
    formulaText: "C(i, j) = 0.6 · (‖c_j − ĉ_i‖ / g_i) + 0.4 · (1 − IoU(b_j, b̂_i)),   Δt ≤ 0.6 s",
    latex: "C(i,j) = 0.6\\frac{\\|c_j - \\hat{c}_i\\|_2}{g_i} + 0.4\\bigl(1 - \\mathrm{IoU}(b_j, \\hat{b}_i)\\bigr)",
    variables: [
      "ĉ_i, b̂_i: linearly predicted center and shifted box from the last two observations of track i",
      "g_i = max(20 px, w_i, h_i): distance gate in analysis pixels",
      "Δt ≤ 0.6 s: maximum inter-observation gap before track expiry",
    ],
    unitsAndFrame: "Dimensionless cost in [0, 1]; timestamps in seconds from media origin.",
    provenance: "Detected proxy association (internal predictions are discarded after assignment).",
    codeModule: "src/core/tracking.ts",
  },
  {
    id: "kinematics",
    step: "04 · Differentiate",
    title: "Gap-gated local velocity and two-sided acceleration",
    formulaText:
      "v_i = (p_r − p_l) / (t_r − t_l),   a_i = (2 / (t_r − t_l)) · ‖(p_r − p_i)/(t_r − t_i) − (p_i − p_l)/(t_i − t_l)‖",
    latex:
      "\\mathbf{v}_i = \\frac{\\mathbf{p}_r - \\mathbf{p}_l}{t_r - t_l}, \\quad a_i = \\frac{2}{t_r - t_l}\\left\\|\\frac{\\mathbf{p}_r - \\mathbf{p}_i}{t_r - t_i} - \\frac{\\mathbf{p}_i - \\mathbf{p}_l}{t_i - t_l}\\right\\|_2",
    variables: [
      "p_i = (X_i, Y_i): projected position at sample time t_i",
      "l, r: bracketing indices within ±1 (short) or ±3 (wide) samples with adjacent gap ≤ 1.55 / f_s",
      "Endpoints and isolated samples yield NaN (unavailable) rather than interpolated values",
    ],
    unitsAndFrame: "Speed in m/s (or px/s uncalibrated); acceleration magnitude in m/s² (or px/s²).",
    provenance: "Estimated kinematics with explicit missingness across gaps.",
    codeModule: "src/core/math.ts",
  },
  {
    id: "monte-carlo",
    step: "05 · Perturb",
    title: "Seeded uniform perturbation quantiles",
    formulaText:
      "ε ~ Uniform(−√3 σ, +√3 σ),   Q_05 = v_(⌊0.05 m⌋),   Q_95 = v_(⌊0.95 m⌋)",
    latex:
      "\\varepsilon \\sim \\mathcal{U}(-\\sqrt{3}\\sigma, \\sqrt{3}\\sigma), \\quad [Q_{0.05}, Q_{0.95}] = \\bigl[v_{(\\lfloor 0.05 m \\rfloor)},\\; v_{(\\lfloor 0.95 m \\rfloor)}\\bigr]",
    variables: [
      "σ: user-selected image coordinate noise standard deviation (px)",
      "m ≤ n: number of valid refits out of n seeded Monte Carlo trials (n − m rejected)",
      "v_(k): k-th order statistic of refitted local speed estimates",
    ],
    unitsAndFrame: "Input σ in px; output empirical 5–95% speed interval in m/s (or px/s).",
    provenance: "Empirical sensitivity conditional on independent zero-mean pixel noise; omits systematic bias.",
    codeModule: "src/core/math.ts",
  },
  {
    id: "counterfactual-braking",
    step: "06 · Counterfactual",
    title: "Straight-line constant-deceleration braking law",
    formulaText:
      "d(t) = v · min(t, τ) + v · b − ½ μ g b²,   b = clip(t − τ, 0, v / (μ g)),   d_stop = v τ + v² / (2 μ g)",
    latex:
      "d(t) = v\\min(t, \\tau) + v b - \\frac{1}{2}\\mu g b^2, \\quad b = \\mathrm{clip}\\!\\left(t - \\tau,\\; 0,\\; \\frac{v}{\\mu g}\\right), \\quad g = 9.81\\,\\mathrm{m/s^2}",
    variables: [
      "v: initial speed at simulation origin (m/s)",
      "τ: assumed reaction delay before braking onset (s)",
      "μ: assumed constant tire-road friction coefficient on level ground",
      "g = 9.81 m/s²: standard gravitational acceleration",
    ],
    unitsAndFrame: "Distance in meters (m) along the initial heading vector; time t ≥ 0 s from origin.",
    provenance: "Counterfactual simulation only — does not model steering, vehicle dynamics, driver intent, or fault.",
    codeModule: "src/core/math.ts",
  },
] as const;

export const RESEARCH_LIMITATIONS: readonly ResearchLimit[] = [
  {
    id: "stationary-planar",
    category: "Camera & geometry",
    statement:
      "Assumes a stationary camera, negligible lens distortion, and flat planar road motion. Four exact ground references yield zero residual degrees of freedom and cannot independently verify survey accuracy.",
  },
  {
    id: "timing-and-tracking",
    category: "Timing & tracking",
    statement:
      "Browser seek times approximate frame presentation times, especially under variable frame rates. YOLOX-Nano runs on CPU WASM with a 0.6 s track expiry window, so sampling below 2 Hz breaks track linkage and occlusion or crossings can still switch IDs.",
  },
  {
    id: "uncertainty-scope",
    category: "Uncertainty model",
    statement:
      "Seeded uniform perturbations measure sensitivity to independent zero-mean pixel noise only. They omit correlated calibration bias, lens distortion, timestamp jitter, identity switches, and vehicle height parallax.",
  },
  {
    id: "evaluation-scope",
    category: "Validation boundary",
    statement:
      "Recorded error tables (0.086–0.554 m MAE across six encoded synthetic clips) measure the painted-target color protocol under known affine geometry. They do not validate YOLOX detection accuracy or real-world generalization; consented surveyed field footage remains outstanding.",
  },
  {
    id: "non-claims",
    category: "Non-claims",
    statement:
      "Displayed 3D shapes are illustrative rigid proxies. Minimum proxy separation does not prove physical contact. The prototype does not estimate impact force, deformation, injury severity, driver intent, or legal fault.",
  },
] as const;

export const DEFENSIBLE_CONTRIBUTIONS: readonly DefensibleContribution[] = [
  {
    id: "transparent-local-pipeline",
    title: "Local-first, provenance-explicit monocular pipeline",
    detail:
      "Separates observed media, detected bounding proxies, calibrated road-plane estimates, empirical sensitivity intervals, counterfactual braking, and post-hoc reference evaluation inside the browser without uploading footage.",
  },
  {
    id: "conditioning-and-extrapolation",
    title: "Explicit calibration diagnostics and failure guards",
    detail:
      "Implements normalized DLT with singular value decomposition, condition-ratio and bidirectional fit RMSE reporting, and horizon-straddling guards that fall back to pixel space rather than silently emitting invalid meters.",
  },
  {
    id: "missingness-aware-eval",
    title: "Missingness-aware synthetic evaluation protocol",
    detail:
      "Joins reconstructed tracks to standalone truth files strictly after inference while reporting matched, missing, and excluded observation counts separately so occlusion-induced drop-outs are never hidden inside matched-only averages.",
  },
  {
    id: "controlled-sensitivity-study",
    title: "Reproducible sensitivity study framework",
    detail:
      "Provides seeded perturbation experiments and six synthetic scenes to isolate how reference layout, partial occlusion, and derivative window width interact with monocular road-plane error prior to surveyed field studies.",
  },
] as const;
