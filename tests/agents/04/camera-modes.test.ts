import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  calibrate,
  calibrateAssistedLine,
  calibrateCamera,
  calibrateDetailed,
  calibrateKnownCamera,
  calibrateSurveyedPlane,
  createPixelModeCalibration,
  distortPixel,
  extrinsicsFromMounting,
  undistortPixel,
  validateDistortion,
  validateRotationMatrix,
} from "../../../src/core/camera";
import {
  CalibrationOverlay,
  CalibrationPanel,
} from "../../../src/components/calibration";
import {
  buildSurveyedPairs,
  CHECK_GROUND_POINTS,
  FIT_GROUND_POINTS,
  projectGroundExact,
  SYNTHETIC_DISTORTION,
  SYNTHETIC_INTRINSICS,
  SYNTHETIC_MOUNTING,
} from "./fixtures";

describe("04 · Calibration modes, distortion, pose & independent checks", () => {
  it("pixel mode disables all metric outputs and yields null projector", () => {
    const res = createPixelModeCalibration();
    expect(res.mode).toBe("pixel");
    expect(res.unit).toBe("px");
    expect(res.metricEnabled).toBe(false);
    expect(res.projector).toBeNull();
    expect(res.disabledMetricOutputs).toContain("meters");
    expect(res.disabledMetricOutputs).toContain("speed_m_s");
    expect(res.disabledMetricOutputs).toContain("stopping_distance_m");
  });

  it("surveyed_plane recovers independent held-out check points without using them in fit", () => {
    const fitPairs = buildSurveyedPairs(FIT_GROUND_POINTS);
    const checkPairs = buildSurveyedPairs(CHECK_GROUND_POINTS);
    const perturbedCheck = checkPairs.map(([u, v, X, Y], i) =>
      i === 0 ? [u + 15, v - 10, X, Y] : [u, v, X, Y],
    );

    const clean = calibrateSurveyedPlane({
      mode: "surveyed_plane",
      points: fitPairs,
      checkPoints: checkPairs,
    });
    const withPerturbedCheck = calibrateSurveyedPlane({
      mode: "surveyed_plane",
      points: fitPairs,
      checkPoints: perturbedCheck,
    });

    expect(clean.metricEnabled).toBe(true);
    expect(clean.diagnostics?.hasIndependentCheck).toBe(true);
    expect(clean.diagnostics?.checkCount).toBe(CHECK_GROUND_POINTS.length);
    expect(clean.diagnostics?.checkRmseM).toBeLessThan(1e-6);
    expect(clean.diagnostics?.checkRmsePx).toBeLessThan(1e-6);
    expect(clean.diagnostics?.looRmseM).toBeLessThan(1e-6);

    // Perturbing a held-out check point must NOT alter the fitted projector
    const p1 = clean.projector!(240, 180);
    const p2 = withPerturbedCheck.projector!(240, 180);
    expect(p1[0]).toBeCloseTo(p2[0], 10);
    expect(p1[1]).toBeCloseTo(p2[1], 10);
    expect(withPerturbedCheck.diagnostics!.checkRmsePx!).toBeGreaterThan(5);
  });

  it("robust multi-reference fitting rejects gross outliers and preserves check-point accuracy", () => {
    const fitPairs = buildSurveyedPairs(FIT_GROUND_POINTS);
    const checkPairs = buildSurveyedPairs(CHECK_GROUND_POINTS);
    // Inject two gross outliers (35 px and 50 px errors) into the 8-point set
    const withOutliers = [
      ...fitPairs,
      [fitPairs[0][0] + 35, fitPairs[0][1] - 25, fitPairs[0][2] + 0.5, fitPairs[0][3] + 0.5],
      [fitPairs[2][0] - 45, fitPairs[2][1] + 30, fitPairs[2][2] - 0.5, fitPairs[2][3] - 0.5],
    ];

    const res = calibrateSurveyedPlane({
      mode: "surveyed_plane",
      points: withOutliers,
      checkPoints: checkPairs,
      options: { robust: true, inlierThresholdPx: 3.0 },
    });

    expect(res.metricEnabled).toBe(true);
    expect(res.diagnostics?.inlierCount).toBe(FIT_GROUND_POINTS.length);
    expect(res.diagnostics?.outlierCount).toBe(2);
    expect(res.diagnostics?.inlierMask.slice(0, FIT_GROUND_POINTS.length).every(Boolean)).toBe(true);
    expect(res.diagnostics?.inlierMask.slice(FIT_GROUND_POINTS.length).every((v) => !v)).toBe(true);
    expect(res.diagnostics?.rmsePx).toBeLessThan(1e-5);
    expect(res.diagnostics?.checkRmseM).toBeLessThan(1e-5);
    expect(res.diagnostics?.allRmsePx).toBeGreaterThan(10);
    expect(res.warnings.some((w) => w.code === "outliers_rejected")).toBe(true);
  });

  it("robust seeded RANSAC handles >10 references with outliers deterministically", () => {
    const denseGround: Array<[number, number]> = [
      ...FIT_GROUND_POINTS.map(([x, y]) => [x, y] as [number, number]),
      [-2, 6],
      [2, 7],
      [-7, 4],
      [7, 5],
    ];
    const pairs = buildSurveyedPairs(denseGround);
    const withOutliers = [
      ...pairs,
      [100, 200, 15, -10],
      [400, 80, -12, 18],
    ];

    const a = calibrate(withOutliers, { robust: true, seed: 99, inlierThresholdPx: 2.5 })!;
    const b = calibrate(withOutliers, { robust: true, seed: 99, inlierThresholdPx: 2.5 })!;
    expect(a.diagnostics.inlierCount).toBe(denseGround.length);
    expect(a.diagnostics.outlierCount).toBe(2);
    expect(a.diagnostics.inlierMask).toEqual(b.diagnostics.inlierMask);
    expect(a.diagnostics.rmseM).toBeLessThan(1e-5);
  });

  it("computes coverage adequacy and flags extrapolated query points", () => {
    // Tightly clustered references in the center of the frame -> poor coverage
    const smallCluster = buildSurveyedPairs([
      [-1, 2],
      [1, 2],
      [1, 4],
      [-1, 4],
    ]);
    const proj = calibrate(smallCluster, { imageSize: [480, 270] })!;
    expect(proj.diagnostics.coverage?.adequacy).toBe("poor");
    expect(proj.diagnostics.warnings.some((w) => w.code === "low_coverage")).toBe(true);

    // Centroid is inside hull; distant corner is extrapolated
    const [cu, cv] = projectGroundExact(0, 3);
    expect(proj.isExtrapolated(cu, cv)).toBe(false);
    expect(proj.extrapolationDistancePx(cu, cv)).toBe(0);

    const [farU, farV] = projectGroundExact(8, 12);
    expect(proj.isExtrapolated(farU, farV)).toBe(true);
    expect(proj.extrapolationDistancePx(farU, farV)).toBeGreaterThan(20);

    const assessment = proj.assessExtrapolation([
      [cu, cv],
      [farU, farV],
    ]);
    expect(assessment.hasExtrapolation).toBe(true);
    expect(assessment.extrapolatedCount).toBe(1);
  });

  it("rejects collinear >4 point sets and implausible metric scales", () => {
    // 6 collinear points along Y = 0
    const collinear6 = buildSurveyedPairs([
      [-5, 0],
      [-3, 0],
      [-1, 0],
      [1, 0],
      [3, 0],
      [5, 0],
    ]);
    const colRes = calibrateDetailed(collinear6);
    expect(colRes.projector).toBeNull();
    expect(colRes.rejectionReasons).toContain("collinear_points");

    // Implausible huge scale: 100 px mapped to 1,000,000 meters (10,000 m/px)
    const hugeScale = [
      [100, 100, 0, 0],
      [200, 100, 1e6, 0],
      [200, 200, 1e6, 1e6],
      [100, 200, 0, 1e6],
    ];
    const hugeRes = calibrateDetailed(hugeScale);
    expect(hugeRes.projector).toBeNull();
    expect(hugeRes.rejectionReasons).toContain("implausible_scale");

    // Implausible tiny scale: 100 px mapped to 1e-6 meters (1e-8 m/px)
    const tinyScale = [
      [100, 100, 0, 0],
      [200, 100, 1e-6, 0],
      [200, 200, 1e-6, 1e-6],
      [100, 200, 0, 1e-6],
    ];
    const tinyRes = calibrateDetailed(tinyScale);
    expect(tinyRes.projector).toBeNull();
    expect(tinyRes.rejectionReasons).toContain("implausible_scale");
  });

  it("assisted_line recovers road plane from two parallel pairs + W and L, and rejects a single assumed length", () => {
    // Single assumed length MUST be rejected
    const singleLength = calibrateAssistedLine({
      mode: "assisted_line",
      singleSegment: { p1: [160, 220], p2: [320, 220] },
      singleAssumedLengthM: 3.6,
    });
    expect(singleLength.projector).toBeNull();
    expect(singleLength.metricEnabled).toBe(false);
    expect(singleLength.rejectionReasons).toContain(
      "insufficient_perspective_constraint",
    );

    // One pair + width only (no transverse length) MUST also be rejected
    const incomplete = calibrateAssistedLine({
      mode: "assisted_line",
      longitudinalPair: [
        { p1: [140, 250], p2: [215, 110] },
        { p1: [340, 250], p2: [265, 110] },
      ],
      widthM: 3.6,
    });
    expect(incomplete.projector).toBeNull();
    expect(incomplete.metricEnabled).toBe(false);
    expect(incomplete.rejectionReasons).toContain(
      "insufficient_perspective_constraint",
    );

    // Two valid orthogonal pairs of parallel lines on the ground plane: X in [0, 4], Y in [0, 10]
    const p00 = projectGroundExact(0, 0);
    const p10 = projectGroundExact(4, 0);
    const p11 = projectGroundExact(4, 10);
    const p01 = projectGroundExact(0, 10);
    const check = [
      [...projectGroundExact(2, 5), 2, 5],
      [...projectGroundExact(1, 8), 1, 8],
    ];

    const valid = calibrateAssistedLine({
      mode: "assisted_line",
      longitudinalPair: [
        { p1: p00, p2: p01 },
        { p1: p10, p2: p11 },
      ],
      transversePair: [
        { p1: p00, p2: p10 },
        { p1: p01, p2: p11 },
      ],
      widthM: 4,
      lengthM: 10,
      checkPoints: check,
    });

    expect(valid.metricEnabled).toBe(true);
    expect(valid.provenance).toBe("assisted_line_estimate");
    expect(valid.diagnostics?.checkRmseM).toBeLessThan(1e-6);
    expect(valid.warnings.some((w) => w.code === "assisted_assumptions")).toBe(true);
  });

  it("validates Brown-Conrady distortion, round-trips pixels, and corrects lens distortion in surveyed_plane", () => {
    const ok = validateDistortion(SYNTHETIC_DISTORTION, SYNTHETIC_INTRINSICS);
    expect(ok.valid).toBe(true);

    // Round-trip pixel distortion <-> undistortion
    const [du, dv] = distortPixel(90, 230, SYNTHETIC_INTRINSICS, SYNTHETIC_DISTORTION);
    const [uu, vv] = undistortPixel(du, dv, SYNTHETIC_INTRINSICS, SYNTHETIC_DISTORTION);
    expect(uu).toBeCloseTo(90, 7);
    expect(vv).toBeCloseTo(230, 7);

    // Fold-over non-monotonic distortion must be rejected
    const badDist = validateDistortion(
      { k1: -1.8, k2: 0, p1: 0, p2: 0, k3: 0 },
      SYNTHETIC_INTRINSICS,
    );
    expect(badDist.valid).toBe(false);

    // Compare surveyed_plane check error without vs with distortion correction
    const fitDistorted = buildSurveyedPairs(FIT_GROUND_POINTS, SYNTHETIC_DISTORTION);
    const checkDistorted = buildSurveyedPairs(CHECK_GROUND_POINTS, SYNTHETIC_DISTORTION);

    const uncorrected = calibrateSurveyedPlane({
      mode: "surveyed_plane",
      points: fitDistorted,
      checkPoints: checkDistorted,
    });
    const corrected = calibrateSurveyedPlane({
      mode: "surveyed_plane",
      points: fitDistorted,
      checkPoints: checkDistorted,
      options: {
        intrinsics: SYNTHETIC_INTRINSICS,
        distortion: SYNTHETIC_DISTORTION,
      },
    });

    expect(uncorrected.diagnostics!.checkRmseM!).toBeGreaterThan(0.05);
    expect(corrected.diagnostics!.checkRmseM!).toBeLessThan(1e-6);
  });

  it("known_camera validates SO(3) pose & distortion conventions, recovers check points, and rejects sky rays", () => {
    const checkPairs = buildSurveyedPairs(CHECK_GROUND_POINTS, SYNTHETIC_DISTORTION);
    const res = calibrateKnownCamera({
      mode: "known_camera",
      intrinsics: SYNTHETIC_INTRINSICS,
      distortion: SYNTHETIC_DISTORTION,
      mounting: SYNTHETIC_MOUNTING,
      checkPoints: checkPairs,
    });

    expect(res.metricEnabled).toBe(true);
    expect(res.diagnostics?.checkRmseM).toBeLessThan(1e-6);
    expect(res.diagnostics?.checkRmsePx).toBeLessThan(1e-6);

    // Sky ray well above horizon must return [NaN, NaN]
    expect(res.projector!(240, -180).every(Number.isNaN)).toBe(true);

    // Explicit SO(3) extrinsics must match mounting parameters identically
    const { extrinsics } = extrinsicsFromMounting(SYNTHETIC_MOUNTING);
    expect(validateRotationMatrix(extrinsics!.R).valid).toBe(true);
    const fromExt = calibrateKnownCamera({
      mode: "known_camera",
      intrinsics: SYNTHETIC_INTRINSICS,
      distortion: SYNTHETIC_DISTORTION,
      extrinsics,
      checkPoints: checkPairs,
    });
    expect(fromExt.metricEnabled).toBe(true);
    expect(fromExt.diagnostics?.checkRmseM).toBeLessThan(1e-6);

    // Reflection matrix (det = -1) must be rejected
    const reflection = calibrateKnownCamera({
      mode: "known_camera",
      intrinsics: SYNTHETIC_INTRINSICS,
      extrinsics: {
        R: [
          [-1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        t: [0, 0, 10],
      },
    });
    expect(reflection.metricEnabled).toBe(false);
    expect(reflection.rejectionReasons).toContain("invalid_pose");

    // Negative camera height must be rejected
    const underground = calibrateKnownCamera({
      mode: "known_camera",
      intrinsics: SYNTHETIC_INTRINSICS,
      mounting: { ...SYNTHETIC_MOUNTING, heightM: -2 },
    });
    expect(underground.metricEnabled).toBe(false);
    expect(underground.rejectionReasons).toContain("invalid_pose");
  });

  it("renders CalibrationPanel and CalibrationOverlay cleanly without runtime errors", () => {
    const pts = buildSurveyedPairs(FIT_GROUND_POINTS.slice(0, 4)).map(
      ([u, v, X, Y]) => ({ u, v, X, Y, role: "fit" as const }),
    );
    const result = calibrateCamera({
      mode: "surveyed_plane",
      points: pts.map((p) => [p.u, p.v, p.X, p.Y]),
    });

    const panelHtml = renderToStaticMarkup(
      createElement(CalibrationPanel, {
        points: pts,
        onPointsChange: () => {},
      }),
    );
    expect(panelHtml).toContain("SURVEYED PLANE ESTIMATE");
    expect(panelHtml).toContain("Fit RMSE");

    const overlayHtml = renderToStaticMarkup(
      createElement(
        "svg",
        { viewBox: "0 0 480 270" },
        createElement(CalibrationOverlay, { points: pts, result }),
      ),
    );
    expect(overlayHtml).toContain("polygon");
    expect(overlayHtml).toContain("circle");
  });
});
