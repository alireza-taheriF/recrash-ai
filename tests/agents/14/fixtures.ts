import {
  buildPinholeCamera,
  calibrateSharedGroundCamera,
  type CameraObservation,
  type DualCameraRig,
  type DualCameraTruthFrame,
  type IdentityMappingEntry,
  type PinholeCameraModel,
  type Vec3,
} from "../../../src/core/multicamera";
import type { Ref } from "../../../src/core/math";

export interface SyntheticScenarioOptions {
  readonly trueOffsetSec?: number;
  readonly camAFps?: number;
  readonly camBFps?: number;
  readonly camBPhaseShiftSec?: number;
  readonly durationSec?: number;
  readonly pixelNoiseSigmaPx?: number;
  readonly seed?: number;
  readonly camAPosM?: Vec3;
  readonly camBPosM?: Vec3;
  readonly camBStartShiftWorldSec?: number;
  readonly stationary?: boolean;
  readonly linearMotion?: boolean;
  readonly dropCamBWindowSec?: readonly [number, number] | null;
}

export interface SyntheticDualViewScenario {
  readonly rig: DualCameraRig;
  readonly camAModel: PinholeCameraModel;
  readonly camBModel: PinholeCameraModel;
  readonly camAObservations: readonly CameraObservation[];
  readonly camBObservations: readonly CameraObservation[];
  readonly mappings: readonly IdentityMappingEntry[];
  readonly trueOffsetSec: number;
  readonly truthFrames: readonly DualCameraTruthFrame[];
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number, sigma: number): number {
  if (sigma <= 0) return 0;
  const u1 = Math.max(1e-9, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * sigma;
}

function normalize3(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function lookAtRotation(positionM: Vec3, targetM: Vec3): readonly [Vec3, Vec3, Vec3] {
  const zAxis = normalize3([
    targetM[0] - positionM[0],
    targetM[1] - positionM[1],
    targetM[2] - positionM[2],
  ]);
  const worldUp: Vec3 = [0, 0, 1];
  const xAxis = normalize3(cross3(zAxis, worldUp));
  const yAxis = normalize3(cross3(zAxis, xAxis));
  return [xAxis, yAxis, zAxis];
}

function makeBox(
  id: number,
  t: number,
  u: number,
  v: number,
  label: "blue" | "red",
): CameraObservation["box"] {
  const w = 36;
  const h = 26;
  return {
    id,
    t,
    x: u - w / 2,
    y: v - h * 0.68,
    w,
    h,
    label,
    score: 0.95,
  };
}

export function buildSyntheticDualViewScenario(
  opts: SyntheticScenarioOptions = {},
): SyntheticDualViewScenario {
  const trueOffsetSec = opts.trueOffsetSec ?? 0.73;
  const camAFps = opts.camAFps ?? 10;
  const camBFps = opts.camBFps ?? 12.5;
  const camBPhaseShiftSec = opts.camBPhaseShiftSec ?? 0.03;
  const durationSec = opts.durationSec ?? 3.6;
  const pixelNoiseSigmaPx = opts.pixelNoiseSigmaPx ?? 0.5;
  const rand = mulberry32(opts.seed ?? 14001);
  const camAPosM: Vec3 = opts.camAPosM ?? [-12, -16, 7.5];
  const camBPosM: Vec3 = opts.camBPosM ?? [14, -14, 8.0];
  const camBStartShiftWorldSec = opts.camBStartShiftWorldSec ?? 0;

  const camAModel: PinholeCameraModel = {
    cameraId: "camA",
    intrinsics: { fx: 360, fy: 360, cx: 240, cy: 135, widthPx: 480, heightPx: 270 },
    extrinsics: {
      positionM: camAPosM,
      rotationWorldToCam: lookAtRotation(camAPosM, [0, 0, 0.5]),
    },
    coordinateFrame: "shared_world_m",
    provenance: "assumption",
  };

  const camBModel: PinholeCameraModel = {
    cameraId: "camB",
    intrinsics: { fx: 350, fy: 350, cx: 240, cy: 135, widthPx: 480, heightPx: 270 },
    extrinsics: {
      positionM: camBPosM,
      rotationWorldToCam: lookAtRotation(camBPosM, [0, 0, 0.5]),
    },
    coordinateFrame: "shared_world_m",
    provenance: "assumption",
  };

  const camAPinhole = buildPinholeCamera(camAModel);
  const camBPinhole = buildPinholeCamera(camBModel);
  if (!camAPinhole || !camBPinhole) {
    throw new Error("Synthetic pinhole rig initialization failed");
  }

  const groundPts: readonly [number, number][] = [
    [-8, -6],
    [8, -6],
    [8, 6],
    [-8, 6],
    [0, -4],
    [0, 5],
  ];
  const refsA: Ref = groundPts.map(([x, y]) => {
    const [u, v] = camAPinhole.project3D(x, y, 0);
    return [u, v, x, y];
  });
  const refsB: Ref = groundPts.map(([x, y]) => {
    const [u, v] = camBPinhole.project3D(x, y, 0);
    return [u, v, x, y];
  });

  const camAGround = calibrateSharedGroundCamera("camA", refsA);
  const camBGround = calibrateSharedGroundCamera("camB", refsB);

  const posBlue = (t: number): Vec3 => {
    if (opts.stationary) return [-2.0, 1.0, 0.6];
    if (opts.linearMotion) return [-7.0 + 3.5 * t, -1.0 + 0.4 * t, 0.65];
    return [
      -7.5 + 3.8 * t - 0.18 * t * t,
      -1.2 + 0.55 * Math.sin(0.8 * t),
      0.65 + 0.05 * Math.sin(0.7 * t),
    ];
  };

  const posRed = (t: number): Vec3 => {
    if (opts.stationary) return [2.5, -1.5, 0.55];
    if (opts.linearMotion) return [1.5 - 0.6 * t, 7.0 - 3.0 * t, 0.55];
    return [
      1.4 - 0.65 * t,
      7.2 - 3.3 * t + 0.14 * t * t,
      0.55 + 0.04 * Math.cos(0.9 * t),
    ];
  };

  const camAObservations: CameraObservation[] = [];
  const camBObservations: CameraObservation[] = [];
  const truthFrames: DualCameraTruthFrame[] = [];

  const dtA = 1 / camAFps;
  const stepsA = Math.floor(durationSec / dtA);
  for (let i = 0; i <= stepsA; i++) {
    const tWorld = Number((i * dtA).toFixed(4));
    const pB = posBlue(tWorld);
    const pR = posRed(tWorld);

    truthFrames.push({
      tSec: tWorld,
      coordinateFrame: "shared_world_m",
      provenance: "reference_truth",
      entities: [
        { worldTrackId: "veh_blue", positionM: pB },
        { worldTrackId: "veh_red", positionM: pR },
      ],
    });

    const [uB, vB] = camAPinhole.project3D(pB[0], pB[1], pB[2]);
    const [uR, vR] = camAPinhole.project3D(pR[0], pR[1], pR[2]);

    camAObservations.push({
      cameraId: "camA",
      tLocalSec: tWorld,
      timeSource: "synthetic_clock_seconds",
      coordinateFrame: "image_px_480w",
      box: makeBox(
        1,
        tWorld,
        uB + gaussian(rand, pixelNoiseSigmaPx),
        vB + gaussian(rand, pixelNoiseSigmaPx),
        "blue",
      ),
      provenance: "detected_box",
    });

    camAObservations.push({
      cameraId: "camA",
      tLocalSec: tWorld,
      timeSource: "synthetic_clock_seconds",
      coordinateFrame: "image_px_480w",
      box: makeBox(
        2,
        tWorld,
        uR + gaussian(rand, pixelNoiseSigmaPx),
        vR + gaussian(rand, pixelNoiseSigmaPx),
        "red",
      ),
      provenance: "detected_box",
    });
  }

  const dtB = 1 / camBFps;
  const stepsB = Math.floor(durationSec / dtB);
  for (let i = 0; i <= stepsB; i++) {
    const tWorld = Number((camBStartShiftWorldSec + camBPhaseShiftSec + i * dtB).toFixed(4));
    if (
      opts.dropCamBWindowSec &&
      tWorld >= opts.dropCamBWindowSec[0] &&
      tWorld <= opts.dropCamBWindowSec[1]
    ) {
      continue;
    }
    const tLocalB = Number((tWorld - trueOffsetSec).toFixed(4));
    const pB = posBlue(tWorld);
    const pR = posRed(tWorld);

    const [uB, vB] = camBPinhole.project3D(pB[0], pB[1], pB[2]);
    const [uR, vR] = camBPinhole.project3D(pR[0], pR[1], pR[2]);

    camBObservations.push({
      cameraId: "camB",
      tLocalSec: tLocalB,
      timeSource: "synthetic_clock_seconds",
      coordinateFrame: "image_px_480w",
      box: makeBox(
        11,
        tLocalB,
        uB + gaussian(rand, pixelNoiseSigmaPx),
        vB + gaussian(rand, pixelNoiseSigmaPx),
        "blue",
      ),
      provenance: "detected_box",
    });

    camBObservations.push({
      cameraId: "camB",
      tLocalSec: tLocalB,
      timeSource: "synthetic_clock_seconds",
      coordinateFrame: "image_px_480w",
      box: makeBox(
        22,
        tLocalB,
        uR + gaussian(rand, pixelNoiseSigmaPx),
        vR + gaussian(rand, pixelNoiseSigmaPx),
        "red",
      ),
      provenance: "detected_box",
    });
  }

  return {
    rig: {
      camA: { ground: camAGround, pinhole: camAPinhole },
      camB: { ground: camBGround, pinhole: camBPinhole },
    },
    camAModel,
    camBModel,
    camAObservations,
    camBObservations,
    mappings: [
      {
        worldTrackId: "veh_blue",
        camATrackId: 1,
        camBTrackId: 11,
        status: "mapped",
        provenance: "assumption",
      },
      {
        worldTrackId: "veh_red",
        camATrackId: 2,
        camBTrackId: 22,
        status: "mapped",
        provenance: "assumption",
      },
    ],
    trueOffsetSec,
    truthFrames,
  };
}
