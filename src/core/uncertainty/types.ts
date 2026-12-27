import type { Box, Ref } from "../math";

/**
 * Distribution family used for zero-mean independent perturbations.
 * - "gaussian": Normal(0, sigma^2) via Box-Muller transform.
 * - "uniform": Uniform(-sqrt(3)*sigma, +sqrt(3)*sigma), matching variance sigma^2
 *   for continuity with the legacy v1.0 prototype.
 */
export type DistributionFamily = "gaussian" | "uniform";

/**
 * Derivative / interpolation estimation mode.
 * - "wide": Up to 3 neighbors per side within gap threshold (legacy smooth = true).
 * - "short": 1 neighbor per side within gap threshold (legacy smooth = false).
 * - "quadratic": Local 3-point quadratic fit for derivative estimation when 3 points exist.
 */
export type InterpolationMethod = "wide" | "short" | "quadratic";

/**
 * Standard deviations (1-sigma) and toggles for every propagated uncertainty source.
 * All units are explicit in field names.
 */
export interface NoiseModel {
  /** Independent per-box image localization std dev in analysis pixels (480-wide raster). */
  localizationPx: number;
  /** Independent per-box width/height std dev in analysis pixels. */
  boxSizePx: number;
  /** Calibration reference image coordinate (u, v) std dev in analysis pixels. */
  referencePx: number;
  /** Calibration reference ground-plane (X, Y) std dev in meters. */
  referenceM: number;
  /** Coherent per-draw camera shift (du, dv) std dev in analysis pixels (models camera jitter/drift). */
  cameraJitterPx: number;
  /** Coherent per-draw camera scale drift std dev (dimensionless, e.g. 0.005 = 0.5%). */
  cameraScaleDrift: number;
  /** Sample timestamp jitter std dev in seconds (models seek/VFR timing uncertainty). */
  timeJitterS: number;
  /** Coherent per-draw clock rate drift std dev (dimensionless, e.g. 0.002 = 0.2%). */
  clockDriftRatio: number;
  /** Ground-contact vertical proxy ratio std dev (dimensionless, applied around nominal 0.68 or 1.0). */
  proxyHeightRatioSigma: number;
  /**
   * When true, each draw randomly samples among candidate interpolation / derivative
   * methods to propagate structural estimation assumptions.
   */
  perturbInterpolation: boolean;
  /** Candidate methods sampled when perturbInterpolation is true. */
  interpolationCandidates: InterpolationMethod[];
  /** Assumed vehicle length std dev in meters (affects edge-to-edge clearance quantiles). */
  vehicleLengthSigmaM: number;
  /** Assumed vehicle width std dev in meters (affects edge-to-edge clearance quantiles). */
  vehicleWidthSigmaM: number;
}

export interface DimensionAssumptions {
  /** Nominal vehicle length in meters (illustrative/assumed, not measured from monocular pixels). */
  lengthM: number;
  /** Nominal vehicle width in meters (illustrative/assumed, not measured from monocular pixels). */
  widthM: number;
}

export interface UncertaintyInput {
  /**
   * All observations for the scene (immutable). May include multiple tracks;
   * secondary tracks are used for pairwise closest-approach event quantiles.
   */
  rows: readonly Box[];
  /** Calibration correspondences [u_px, v_px, X_m, Y_m]. Empty array runs in pixel space. */
  points: Ref;
  /** Maximum adjacent sample time gap in seconds for finite-difference derivatives. */
  gapS: number;
  /** Selected track ID to analyze. */
  trackId: number;
  /**
   * Index of the selected observation within the filtered track (rows where b.id === trackId,
   * in their original order). Identity is preserved by this index even when earlier
   * observations fail projection.
   */
  selectedTrackIndex: number;
  /** Nominal derivative/interpolation method used when perturbInterpolation is false. */
  nominalInterpolation: InterpolationMethod;
  /** Number of Monte Carlo draws (e.g. 200). */
  samples: number;
  /** Deterministic 32-bit unsigned integer seed. */
  seed: number;
  /** Distribution family for random draws. */
  distribution: DistributionFamily;
  /** Noise parameters for all 8 uncertainty sources. */
  noise: NoiseModel;
  /** Nominal assumed vehicle dimensions for clearance event quantiles. */
  dimensions: DimensionAssumptions;
  /** Whether to compute per-source sensitivity attribution (one-at-a-time runs). */
  includeSensitivity?: boolean;
  /** Optional secondary track ID for pairwise closest-approach event quantiles. */
  secondaryTrackId?: number;
  /** Number of histogram bins for output distributions (default 20). */
  histogramBins?: number;
}

export interface QuantileSummary {
  /** Explicit statistical kind: empirical perturbation quantiles, NOT frequentist confidence intervals. */
  kind: "empirical_perturbation_quantiles";
  p05: number | null;
  p10: number | null;
  p25: number | null;
  p50: number | null;
  p75: number | null;
  p90: number | null;
  p95: number | null;
  mean: number | null;
  std: number | null;
  iqr: number | null;
  /** Width between p05 and p95 (90% empirical interval width). */
  width90: number | null;
  validCount: number;
  rejectedCount: number;
}

export interface HistogramBin {
  start: number;
  end: number;
  count: number;
  density: number;
}

export interface DistributionSummary {
  metric: string;
  unit: string;
  quantiles: QuantileSummary;
  bins: HistogramBin[];
  min: number | null;
  max: number | null;
}

/**
 * 2D position covariance ellipse computed from valid Monte Carlo draws.
 * Semi-axes use 2-DOF chi-square scaling:
 * - 50% contour: sqrt(2 * ln(2)) ~= 1.17741
 * - 90% contour: sqrt(-2 * ln(0.10)) ~= 2.14597
 * - 95% contour: sqrt(-2 * ln(0.05)) ~= 2.44775
 */
export interface CovarianceEllipse {
  /** Original observation index in the selected track. */
  obsIndex: number;
  /** Nominal observation time in seconds. */
  t: number;
  unit: "m" | "px";
  meanX: number;
  meanY: number;
  covXX: number;
  covXY: number;
  covYY: number;
  /** Semi-major and semi-minor axes for 50% contour. */
  semiMajor50: number;
  semiMinor50: number;
  /** Semi-major and semi-minor axes for 90% contour. */
  semiMajor90: number;
  semiMinor90: number;
  /** Semi-major and semi-minor axes for 95% contour. */
  semiMajor95: number;
  semiMinor95: number;
  /** Orientation angle of major axis in radians (counter-clockwise from +X). */
  angleRad: number;
  validCount: number;
}

export interface TrajectoryBandPoint {
  obsIndex: number;
  t: number;
  nominalX: number | null;
  nominalY: number | null;
  nominalSpeed: number | null;
  nominalAcc: number | null;
  X: QuantileSummary;
  Y: QuantileSummary;
  speed: QuantileSummary;
  acc: QuantileSummary;
  ellipse: CovarianceEllipse | null;
}

export interface EventQuantiles {
  primaryTrackId: number;
  secondaryTrackId: number;
  unit: "m" | "px";
  /** Minimum center-to-center proxy distance across matching timestamps. */
  minProxyDistance: DistributionSummary;
  /**
   * Minimum edge-to-edge clearance subtracting assumed vehicle half-lengths/widths.
   * Only available in metric space ("m"). Negative values indicate bounding-box overlap
   * under assumed dimensions, NOT confirmed physical contact.
   */
  minClearanceM: DistributionSummary | null;
  /** Timestamp of minimum proxy separation in seconds. */
  timeOfClosestApproachS: DistributionSummary;
  /** Relative closing speed at closest approach in unit/s. */
  relativeSpeedAtClosest: DistributionSummary;
  /** Fraction of valid draws where assumed bounding boxes overlap (clearance <= 0). */
  assumedOverlapFraction: number | null;
  disclaimer: string;
}

export type UncertaintySourceKey =
  | "localizationPx"
  | "boxSizePx"
  | "referencePx"
  | "referenceM"
  | "camera"
  | "time"
  | "proxy"
  | "interpolation"
  | "dimensions";

export interface SensitivityItem {
  source: UncertaintySourceKey;
  label: string;
  /** 90% empirical speed quantile width (p95 - p05) when only this source is active. */
  speedWidth90: number | null;
  /** Standard deviation of selected speed when only this source is active. */
  speedStd: number | null;
  /** 90% empirical position radius (major semi-axis) when only this source is active. */
  positionRadius90: number | null;
  /** Normalized share of sum of single-source speed variances (0..1). */
  varianceShare: number;
  rejectedCount: number;
}

export interface RejectionBreakdown {
  totalDraws: number;
  validDraws: number;
  rejectedTotal: number;
  rejectedCalibration: number;
  rejectedProjection: number;
  rejectedDerivative: number;
  rejectedIdentityMissing: number;
  rejectionRate: number;
}

export interface UncertaintyProvenance {
  method: "seeded_monte_carlo_refit";
  seed: number;
  samples: number;
  distribution: DistributionFamily;
  coordinateFrame: "ground_plane_m" | "analysis_pixels";
  unit: "m" | "px";
  calibrationRefitPerDraw: boolean;
  /**
   * Explicit methodological distinction required by ReCrash AI scientific standards:
   * outputs are empirical quantiles of simulated perturbations under stated assumptions,
   * not frequentist confidence intervals or guarantees of true physical accuracy.
   */
  statisticalInterpretation: string;
  activeSources: UncertaintySourceKey[];
}

export interface UncertaintyResult {
  trackId: number;
  selectedTrackIndex: number;
  selectedObservationTimeS: number | null;
  unit: "m" | "px";
  provenance: UncertaintyProvenance;
  rejected: RejectionBreakdown;
  /** Selected observation distributions. */
  selected: {
    speed: DistributionSummary;
    acceleration: DistributionSummary;
    positionX: DistributionSummary;
    positionY: DistributionSummary;
    headingRad: DistributionSummary;
    ellipse: CovarianceEllipse | null;
  };
  /** Per-timestamp trajectory uncertainty bands along the selected track. */
  bands: TrajectoryBandPoint[];
  /** Pairwise closest-approach event quantiles (null if < 2 tracks). */
  events: EventQuantiles | null;
  /** Per-source sensitivity attribution (empty if includeSensitivity is false). */
  sensitivity: SensitivityItem[];
  /** Nominal (unperturbed) selected speed for direct reference. */
  nominalSpeed: number | null;
  /** Elapsed computation time in milliseconds. */
  elapsedMs: number;
}

export type UncertaintyWorkerRequest =
  | {
      type: "run";
      requestId: number;
      input: UncertaintyInput;
      chunkSize?: number;
    }
  | {
      type: "cancel";
      requestId: number;
    };

export type UncertaintyWorkerResponse =
  | {
      type: "progress";
      requestId: number;
      completed: number;
      total: number;
    }
  | {
      type: "result";
      requestId: number;
      result: UncertaintyResult;
    }
  | {
      type: "cancelled";
      requestId: number;
    }
  | {
      type: "error";
      requestId: number;
      message: string;
    };

export const ZERO_NOISE_MODEL: NoiseModel = {
  localizationPx: 0,
  boxSizePx: 0,
  referencePx: 0,
  referenceM: 0,
  cameraJitterPx: 0,
  cameraScaleDrift: 0,
  timeJitterS: 0,
  clockDriftRatio: 0,
  proxyHeightRatioSigma: 0,
  perturbInterpolation: false,
  interpolationCandidates: ["wide"],
  vehicleLengthSigmaM: 0,
  vehicleWidthSigmaM: 0,
};

export const DEFAULT_NOISE_MODEL: NoiseModel = {
  localizationPx: 1.5,
  boxSizePx: 1.0,
  referencePx: 1.0,
  referenceM: 0.05,
  cameraJitterPx: 0.5,
  cameraScaleDrift: 0.002,
  timeJitterS: 0.008,
  clockDriftRatio: 0.001,
  proxyHeightRatioSigma: 0.04,
  perturbInterpolation: true,
  interpolationCandidates: ["wide", "short", "quadratic"],
  vehicleLengthSigmaM: 0.25,
  vehicleWidthSigmaM: 0.1,
};

export const DEFAULT_DIMENSIONS: DimensionAssumptions = {
  lengthM: 4.5,
  widthM: 1.8,
};
