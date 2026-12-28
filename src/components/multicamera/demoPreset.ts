import {
  buildPinholeCamera,
  calibrateSharedGroundCamera,
  type CameraObservation,
  type DualCameraRig,
  type DualCameraTruthFrame,
  type IdentityMappingEntry,
  type PinholeCameraModel,
  type Vec3,
} from "../../core/multicamera";
import type { Ref } from "../../core/math";

export interface SyntheticDualViewPreset {
  readonly label: string;
  readonly description: string;
  readonly rig: DualCameraRig;
  readonly camAObservations: readonly CameraObservation[];
  readonly camBObservations: readonly CameraObservation[];
  readonly initialMappings: readonly IdentityMappingEntry[];
  readonly initialManualOffsetSec: number;
  /** Strictly separate reference truth used only when the user opts into post-hoc evaluation. */
  readonly separateTruth: {
    readonly trueOffsetSec: number;
    readonly frames: readonly DualCameraTruthFrame[];
  };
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

function gaussianNoise(rand: () => number, sigma: number): number {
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

function lookAtRotationWorldToCam(positionM: Vec3, targetM: Vec3): readonly [Vec3, Vec3, Vec3] {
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

function vehicleBluePosition(t: number): Vec3 {
  const x = -7.5 + 3.8 * t - 0.18 * t * t;
  const y = -1.2 + 0.55 * Math.sin(0.8 * t);
  const z = 0.65 + 0.05 * Math.sin(0.7 * t);
  return [x, y, z];
}

function vehicleRedPosition(t: number): Vec3 {
  const x = 1.4 - 0.65 * t;
  const y = 7.2 - 3.3 * t + 0.14 * t * t;
  const z = 0.55 + 0.04 * Math.cos(0.9 * t);
  return [x, y, z];
}

function buildBoxFromAnchor(
  id: number,
  t: number,
  u: number,
  v: number,
  label: "blue" | "red",
): CameraObservation["box"] {
  const w = 38;
  const h = 28;
  // Matches observationAnchorPx: u = x + w/2, v = y + h * 0.68 for blue/red
  return {
    id,
    t,
    x: u - w / 2,
    y: v - h * 0.68,
    w,
    h,
    label,
    score: 0.94,
  };
}

/**
 * Deterministic synthetic dual-view demo preset for the experimental lab.
 * Uses asynchronous frame rates (10 Hz vs 12.5 Hz), a known +0.73 s offset,
 * and wide-baseline calibrated cameras. Truth is kept strictly separate.
 */
export function buildSyntheticDemoPreset(pixelNoiseSigmaPx = 0.55): SyntheticDualViewPreset {
  const rand = mulberry32(20260414);
  const trueOffsetSec = 0.73;

  const camAModel: PinholeCameraModel = {
    cameraId: "camA",
    intrinsics: { fx: 360, fy: 360, cx: 240, cy: 135, widthPx: 480, heightPx: 270 },
    extrinsics: {
      positionM: [-12, -16, 7.5],
      rotationWorldToCam: lookAtRotationWorldToCam([-12, -16, 7.5], [0, 0, 0.5]),
    },
    coordinateFrame: "shared_world_m",
    provenance: "assumption",
  };

  const camBModel: PinholeCameraModel = {
    cameraId: "camB",
    intrinsics: { fx: 350, fy: 350, cx: 240, cy: 135, widthPx: 480, heightPx: 270 },
    extrinsics: {
      positionM: [14, -14, 8.0],
      rotationWorldToCam: lookAtRotationWorldToCam([14, -14, 8.0], [0, 0, 0.5]),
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

  const camAObservations: CameraObservation[] = [];
  const camBObservations: CameraObservation[] = [];
  const truthFrames: DualCameraTruthFrame[] = [];

  // Camera A: 10 Hz from 0.0 to 3.6 s
  for (let i = 0; i <= 36; i++) {
    const tWorld = Number((i * 0.1).toFixed(4));
    const pBlue = vehicleBluePosition(tWorld);
    const pRed = vehicleRedPosition(tWorld);

    truthFrames.push({
      tSec: tWorld,
      coordinateFrame: "shared_world_m",
      provenance: "reference_truth",
      entities: [
        { worldTrackId: "veh_blue", positionM: pBlue },
        { worldTrackId: "veh_red", positionM: pRed },
      ],
    });

    const [uBlue, vBlue] = camAPinhole.project3D(pBlue[0], pBlue[1], pBlue[2]);
    const [uRed, vRed] = camAPinhole.project3D(pRed[0], pRed[1], pRed[2]);

    camAObservations.push({
      cameraId: "camA",
      tLocalSec: tWorld,
      timeSource: "synthetic_clock_seconds",
      coordinateFrame: "image_px_480w",
      box: buildBoxFromAnchor(
        1,
        tWorld,
        uBlue + gaussianNoise(rand, pixelNoiseSigmaPx),
        vBlue + gaussianNoise(rand, pixelNoiseSigmaPx),
        "blue",
      ),
      provenance: "detected_box",
    });

    camAObservations.push({
      cameraId: "camA",
      tLocalSec: tWorld,
      timeSource: "synthetic_clock_seconds",
      coordinateFrame: "image_px_480w",
      box: buildBoxFromAnchor(
        2,
        tWorld,
        uRed + gaussianNoise(rand, pixelNoiseSigmaPx),
        vRed + gaussianNoise(rand, pixelNoiseSigmaPx),
        "red",
      ),
      provenance: "detected_box",
    });
  }

  // Camera B: 12.5 Hz (dt = 0.08 s) with +0.03 s phase shift; local clock lagged by trueOffsetSec
  for (let i = 0; i <= 45; i++) {
    const tWorld = Number((0.03 + i * 0.08).toFixed(4));
    if (tWorld > 3.65) break;
    const tLocalB = Number((tWorld - trueOffsetSec).toFixed(4));
    const pBlue = vehicleBluePosition(tWorld);
    const pRed = vehicleRedPosition(tWorld);

    const [uBlue, vBlue] = camBPinhole.project3D(pBlue[0], pBlue[1], pBlue[2]);
    const [uRed, vRed] = camBPinhole.project3D(pRed[0], pRed[1], pRed[2]);

    camBObservations.push({
      cameraId: "camB",
      tLocalSec: tLocalB,
      timeSource: "synthetic_clock_seconds",
      coordinateFrame: "image_px_480w",
      box: buildBoxFromAnchor(
        11,
        tLocalB,
        uBlue + gaussianNoise(rand, pixelNoiseSigmaPx),
        vBlue + gaussianNoise(rand, pixelNoiseSigmaPx),
        "blue",
      ),
      provenance: "detected_box",
    });

    camBObservations.push({
      cameraId: "camB",
      tLocalSec: tLocalB,
      timeSource: "synthetic_clock_seconds",
      coordinateFrame: "image_px_480w",
      box: buildBoxFromAnchor(
        22,
        tLocalB,
        uRed + gaussianNoise(rand, pixelNoiseSigmaPx),
        vRed + gaussianNoise(rand, pixelNoiseSigmaPx),
        "red",
      ),
      provenance: "detected_box",
    });
  }

  return {
    label: "Synthetic Dual-View Intersection (10 Hz / 12.5 Hz, +0.73 s offset)",
    description:
      "Two calibrated 3D pinhole cameras (26.08 m baseline) observing two crossing vehicles with asynchronous timestamps and seeded 0.55 px noise.",
    rig: {
      camA: { ground: camAGround, pinhole: camAPinhole },
      camB: { ground: camBGround, pinhole: camBPinhole },
    },
    camAObservations,
    camBObservations,
    initialMappings: [
      {
        worldTrackId: "veh_blue",
        camATrackId: 1,
        camBTrackId: 11,
        status: "mapped",
        provenance: "assumption",
        note: "Manual correspondence between Camera A track 1 and Camera B track 11",
      },
      {
        worldTrackId: "veh_red",
        camATrackId: 2,
        camBTrackId: 22,
        status: "mapped",
        provenance: "assumption",
        note: "Manual correspondence between Camera A track 2 and Camera B track 22",
      },
    ],
    initialManualOffsetSec: 0,
    separateTruth: {
      trueOffsetSec,
      frames: truthFrames,
    },
  };
}
