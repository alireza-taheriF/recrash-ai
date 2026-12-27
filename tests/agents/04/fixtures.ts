import {
  distortNormalized,
  extrinsicsFromMounting,
  type CameraIntrinsics,
  type CameraMounting,
  type DistortionCoeffs,
  type FeatureMatch,
  type ForegroundMask,
} from "../../../src/core/camera";

export const SYNTHETIC_INTRINSICS: CameraIntrinsics = {
  fx: 460,
  fy: 460,
  cx: 240,
  cy: 135,
  width: 480,
  height: 270,
};

export const SYNTHETIC_MOUNTING: CameraMounting = {
  heightM: 7.5,
  pitchDeg: 24,
  yawDeg: 10,
  rollDeg: 1.5,
  positionXY: [0, -18],
};

export const SYNTHETIC_DISTORTION: DistortionCoeffs = {
  k1: -0.22,
  k2: 0.06,
  p1: 0.0015,
  p2: -0.001,
  k3: 0,
};

/**
 * Exact forward projection from ground plane (X, Y, Z=0) to image pixel (u, v)
 * for a known pinhole camera + optional Brown-Conrady distortion.
 */
export function projectGroundExact(
  X: number,
  Y: number,
  intrinsics: CameraIntrinsics = SYNTHETIC_INTRINSICS,
  mounting: CameraMounting = SYNTHETIC_MOUNTING,
  distortion?: DistortionCoeffs,
): [number, number] {
  const { extrinsics } = extrinsicsFromMounting(mounting);
  if (!extrinsics) throw new Error("Invalid fixture mounting");
  const { R, t } = extrinsics;
  const xc = R[0][0] * X + R[0][1] * Y + t[0];
  const yc = R[1][0] * X + R[1][1] * Y + t[1];
  const zc = R[2][0] * X + R[2][1] * Y + t[2];
  const xn = xc / zc;
  const yn = yc / zc;
  const [xd, yd] = distortion
    ? distortNormalized(xn, yn, distortion)
    : [xn, yn];
  return [intrinsics.fx * xd + intrinsics.cx, intrinsics.fy * yd + intrinsics.cy];
}

export function buildSurveyedPairs(
  groundCoords: readonly (readonly [number, number])[],
  distortion?: DistortionCoeffs,
): number[][] {
  return groundCoords.map(([X, Y]) => {
    const [u, v] = projectGroundExact(
      X,
      Y,
      SYNTHETIC_INTRINSICS,
      SYNTHETIC_MOUNTING,
      distortion,
    );
    return [u, v, X, Y];
  });
}

export const FIT_GROUND_POINTS: ReadonlyArray<readonly [number, number]> = [
  [-6, -4],
  [6, -4],
  [8, 12],
  [-8, 12],
  [-3, 2],
  [4, 4],
  [-5, 8],
  [5, 9],
];

export const CHECK_GROUND_POINTS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [2.5, 6.5],
  [-4.5, 3.5],
];

/** Well-distributed 24 background feature locations spanning all 4 quadrants of a 480x270 frame. */
export const BACKGROUND_GRID_POINTS: ReadonlyArray<readonly [number, number]> = [
  [35, 30], [115, 28], [200, 35], [285, 32], [375, 28], [445, 34],
  [40, 95], [130, 88], [350, 92], [440, 98],
  [30, 165], [110, 172], [370, 168], [450, 162],
  [45, 235], [135, 242], [220, 238], [295, 244], [385, 236], [445, 240],
  [80, 130], [410, 135], [160, 55], [320, 58],
];

/** Helper to generate deterministic background + foreground matches for a stationary camera. */
export function buildStationaryWithForegroundMatches(): {
  matches: FeatureMatch[];
  masks0: ForegroundMask[];
  masks1: ForegroundMask[];
} {
  const masks0: ForegroundMask[] = [{ x: 180, y: 110, w: 90, h: 65 }];
  const masks1: ForegroundMask[] = [{ x: 215, y: 112, w: 90, h: 65 }];
  const matches: FeatureMatch[] = [];

  // 24 stationary background matches with tiny sub-pixel jitter
  BACKGROUND_GRID_POINTS.forEach(([u, v], i) => {
    const jx = ((i % 3) - 1) * 0.15;
    const jy = (((i + 1) % 3) - 1) * 0.15;
    matches.push({ u0: u, v0: v, u1: u + jx, v1: v + jy });
  });

  // 16 fast-moving foreground vehicle matches (dx = +35 px) inside vehicle masks
  for (let i = 0; i < 16; i++) {
    const u0 = 190 + (i % 4) * 20;
    const v0 = 120 + Math.floor(i / 4) * 14;
    matches.push({ u0, v0, u1: u0 + 35, v1: v0 + 2 });
  }

  // 2 gross background outliers
  matches.push({ u0: 60, v0: 60, u1: 120, v1: 140 });
  matches.push({ u0: 420, v0: 210, u1: 350, v1: 150 });

  return { matches, masks0, masks1 };
}

/** Generates coherent small pan/tilt/roll camera jitter with known inverse warp. */
export function buildPanTiltJitterMatches(
  dx = 4.5,
  dy = -2.8,
  rotDeg = 0.8,
  outlierCount = 3,
): {
  matches: FeatureMatch[];
  forwardWarpRefToCurrent: (u: number, v: number) => [number, number];
} {
  const rad = (rotDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const cx = 240;
  const cy = 135;

  const forwardWarpRefToCurrent = (u: number, v: number): [number, number] => {
    const x = u - cx;
    const y = v - cy;
    return [c * x - s * y + cx + dx, s * x + c * y + cy + dy];
  };

  const matches: FeatureMatch[] = BACKGROUND_GRID_POINTS.map(([u0, v0]) => {
    const [u1, v1] = forwardWarpRefToCurrent(u0, v0);
    return { u0, v0, u1, v1 };
  });

  for (let i = 0; i < outlierCount; i++) {
    matches.push({
      u0: 50 + i * 110,
      v0: 50 + i * 40,
      u1: 220 + i * 35,
      v1: 195 - i * 30,
    });
  }

  return { matches, forwardWarpRefToCurrent };
}

/** Generates a translating / dashcam moving camera with 3D parallax and radial expansion. */
export function buildMovingCameraParallaxMatches(): FeatureMatch[] {
  const cx = 240;
  const cy = 135;
  return BACKGROUND_GRID_POINTS.map(([u0, v0], i) => {
    // Alternating near and far scene depths produce incompatible 3D parallax + expansion
    const depthScale = i % 2 === 0 ? 1.14 : 1.03;
    const parallaxShiftX = i % 2 === 0 ? 14 : 2.5;
    const parallaxShiftY = i % 2 === 0 ? 7 : 1.0;
    const u1 = cx + (u0 - cx) * depthScale + parallaxShiftX;
    const v1 = cy + (v0 - cy) * depthScale + parallaxShiftY;
    return { u0, v0, u1, v1 };
  });
}
