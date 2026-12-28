import { describe, it, expect } from "vitest";
import {
  buildStabilizer,
  calibrateCamera,
  classifyCameraMotion,
  classifyCameraMotionSequence,
  maskForegroundMatches,
} from "../../../src/core/camera";
import type { Box } from "../../../src/core/math";
import {
  buildMovingCameraParallaxMatches,
  buildPanTiltJitterMatches,
  buildStationaryWithForegroundMatches,
  buildSurveyedPairs,
  FIT_GROUND_POINTS,
} from "./fixtures";

describe("04 · Masked background motion classification, stabilization & metric gating", () => {
  it("masks foreground vehicle matches and classifies a stationary camera despite moving traffic and outliers", () => {
    const { matches, masks0, masks1 } = buildStationaryWithForegroundMatches();
    const { background, maskedCount } = maskForegroundMatches(
      matches,
      masks0,
      masks1,
      6,
    );
    expect(maskedCount).toBe(16);
    expect(background.length).toBe(26); // 24 stationary + 2 gross outliers

    const motion = classifyCameraMotion(matches, { masks0, masks1 });
    expect(motion.classification).toBe("stationary");
    expect(motion.maskedForegroundMatches).toBe(16);
    expect(motion.inlierCount).toBe(24);
    expect(motion.metricAllowed).toBe(true);
    expect(motion.medianDisplacementPx).toBeLessThan(0.5);
  });

  it("classifies coherent pan/tilt jitter with sufficient support and stabilizes points and boxes immutably", () => {
    const { matches, forwardWarpRefToCurrent } = buildPanTiltJitterMatches(
      5.2,
      -3.1,
      1.1,
      3,
    );
    const motion = classifyCameraMotion(matches);
    expect(motion.classification).toBe("pan_tilt_jitter");
    expect(motion.canStabilize).toBe(true);
    expect(motion.metricAllowed).toBe(true);
    expect(motion.inlierCount).toBe(24);
    expect(motion.occupiedQuadrants).toBe(4);

    const stabilizer = buildStabilizer(motion);
    expect(stabilizer).not.toBeNull();

    // Verify inverse warp recovers reference coordinates accurately
    const [u1, v1] = forwardWarpRefToCurrent(260, 175);
    const [recU, recV] = stabilizer!.stabilizePoint(u1, v1);
    expect(recU).toBeCloseTo(260, 2);
    expect(recV).toBeCloseTo(175, 2);

    // Verify box stabilization preserves raw Box immutably and recovers center accurately
    const [cx1, cy1] = forwardWarpRefToCurrent(220, 152);
    const rawBox: Box = {
      id: 1,
      t: 1.5,
      x: cx1 - 20,
      y: cy1 - 12,
      w: 40,
      h: 24,
      label: "car",
      score: 0.91,
    };
    const snapshot = { ...rawBox };
    const stabilized = stabilizer!.stabilizeBox(rawBox)!;
    expect(stabilized).not.toBeNull();
    expect(stabilized.coordinateFrame).toBe("stabilized_reference");
    expect(stabilized.stabilizationProvenance).toBe("background_homography");
    expect(rawBox).toEqual(snapshot); // raw observation untouched
    expect(stabilized.rawBox).toEqual(snapshot);
    expect(stabilized.x + stabilized.w / 2).toBeCloseTo(220, 2);
    expect(stabilized.y + stabilized.h / 2).toBeCloseTo(152, 2);
  });

  it("refuses to stabilize when background support is sparse or spatially clustered", () => {
    // Only 6 background matches -> insufficient_support
    const sparse = buildPanTiltJitterMatches(4, -2, 0.5, 0).matches.slice(0, 6);
    const sparseMotion = classifyCameraMotion(sparse);
    expect(sparseMotion.classification).toBe("insufficient_support");
    expect(sparseMotion.canStabilize).toBe(false);
    expect(sparseMotion.metricAllowed).toBe(false);
    expect(buildStabilizer(sparseMotion)).toBeNull();

    // 14 matches all clustered in a tiny top-left patch (< 4% frame area)
    const clustered = Array.from({ length: 14 }, (_, i) => {
      const u0 = 20 + (i % 5) * 6;
      const v0 = 20 + Math.floor(i / 5) * 6;
      return { u0, v0, u1: u0 + 4, v1: v0 - 2 };
    });
    const clusteredMotion = classifyCameraMotion(clustered);
    expect(clusteredMotion.canStabilize).toBe(false);
    expect(clusteredMotion.metricAllowed).toBe(false);
    expect(buildStabilizer(clusteredMotion)).toBeNull();
  });

  it("classifies 3D parallax / translating moving camera and disables unsupported metric outputs", () => {
    const movingMatches = buildMovingCameraParallaxMatches();
    const motion = classifyCameraMotion(movingMatches);

    expect(motion.classification).toBe("moving_camera");
    expect(motion.canStabilize).toBe(false);
    expect(motion.metricAllowed).toBe(false);
    expect(buildStabilizer(motion)).toBeNull();

    // Even with valid surveyed points, calibrateCamera MUST disable metric outputs for moving cameras
    const surveyedPairs = buildSurveyedPairs(FIT_GROUND_POINTS);
    const gated = calibrateCamera(
      { mode: "surveyed_plane", points: surveyedPairs },
      motion,
    );
    expect(gated.metricEnabled).toBe(false);
    expect(gated.unit).toBe("px");
    expect(gated.projector).toBeNull();
    expect(gated.rejectionReasons).toContain("moving_camera_unsupported");
    expect(gated.disabledMetricOutputs).toContain("meters");
    expect(gated.disabledMetricOutputs).toContain("speed_m_s");
  });

  it("sequence motion analysis flags moving camera if any frame exhibits moving-camera parallax", () => {
    const stationary = buildStationaryWithForegroundMatches();
    const jitter = buildPanTiltJitterMatches(3, -1.5, 0.4, 1);
    const moving = buildMovingCameraParallaxMatches();

    const okSeq = classifyCameraMotionSequence([
      {
        timeS: 0.1,
        matchesToRef: stationary.matches,
        masksRef: stationary.masks0,
        masksCurrent: stationary.masks1,
      },
      { timeS: 0.2, matchesToRef: jitter.matches },
    ]);
    expect(okSeq.overallClass).toBe("pan_tilt_jitter");
    expect(okSeq.metricAllowed).toBe(true);
    expect(okSeq.canStabilizeAll).toBe(true);

    const badSeq = classifyCameraMotionSequence([
      {
        timeS: 0.1,
        matchesToRef: stationary.matches,
        masksRef: stationary.masks0,
        masksCurrent: stationary.masks1,
      },
      { timeS: 0.2, matchesToRef: moving },
    ]);
    expect(badSeq.overallClass).toBe("moving_camera");
    expect(badSeq.metricAllowed).toBe(false);
    expect(badSeq.canStabilizeAll).toBe(false);
  });
});
