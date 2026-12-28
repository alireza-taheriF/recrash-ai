import { Matrix, SVD, inverse } from "ml-matrix";
import { calibrate } from "../calibration";
import type { Ref } from "../math";
import type {
  CalibratedGroundCamera,
  CalibratedPinholeCamera,
  CameraId,
  PinholeCameraModel,
  Vec2,
  Vec3,
  WorldRay,
} from "./types";

const rms = (values: readonly number[]): number =>
  values.length
    ? Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length)
    : NaN;

/**
 * Calibrates a camera onto the shared ground plane (Z = 0 in shared_world_m)
 * by delegating directly to the monocular normalized DLT solver in src/core/calibration.ts.
 */
export function calibrateSharedGroundCamera(
  cameraId: CameraId,
  refs: Ref,
): CalibratedGroundCamera | null {
  const forward = calibrate(refs);
  if (!forward) return null;
  const swapped: Ref = refs.map(([u, v, x, y]) => [x, y, u, v]);
  const backward = calibrate(swapped);
  if (!backward) return null;

  return {
    cameraId,
    coordinateFrame: "shared_world_m",
    refs: refs.map((row) => [...row]),
    project: (u: number, v: number) => {
      const [x, y] = forward(u, v);
      return [x, y];
    },
    backProject: (x: number, y: number) => {
      const [u, v] = backward(x, y);
      return [u, v];
    },
    diagnostics: {
      rmsePx: forward.diagnostics.rmsePx,
      residualsPx: [...forward.diagnostics.residualsPx],
      rmseM: forward.diagnostics.rmseM,
      residualsM: [...forward.diagnostics.residualsM],
      condition: forward.diagnostics.condition,
    },
    provenance: "estimate",
  };
}

function isValidRotationMatrix(R: readonly [Vec3, Vec3, Vec3]): boolean {
  const mat = new Matrix(R.map((row) => [...row]));
  const rrt = mat.mmul(mat.transpose());
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const expected = i === j ? 1 : 0;
      if (Math.abs(rrt.get(i, j) - expected) > 1e-3) return false;
    }
  }
  const [[a, b, c], [d, e, f], [g, h, k]] = R;
  const det =
    a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
  return Number.isFinite(det) && Math.abs(det - 1) < 1e-2;
}

/**
 * Builds a calibrated 3D pinhole camera from explicit intrinsics and extrinsics.
 * Projection convention: X_cam = R * (X_world - C), u = fx * (Xc / Zc) + cx, v = fy * (Yc / Zc) + cy.
 * Points at or behind the camera plane (Zc <= 1e-6) return [NaN, NaN].
 */
export function buildPinholeCamera(
  model: PinholeCameraModel,
): CalibratedPinholeCamera | null {
  const { fx, fy, cx, cy } = model.intrinsics;
  const { positionM, rotationWorldToCam: R } = model.extrinsics;
  if (
    ![fx, fy, cx, cy, ...positionM].every(Number.isFinite) ||
    fx <= 0 ||
    fy <= 0 ||
    !isValidRotationMatrix(R)
  ) {
    return null;
  }

  const K = new Matrix([
    [fx, 0, cx],
    [0, fy, cy],
    [0, 0, 1],
  ]);
  const RMat = new Matrix(R.map((row) => [...row]));
  const C = Matrix.columnVector([...positionM]);
  const t = RMat.mmul(C).mul(-1);
  const Rt = new Matrix(3, 4);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) Rt.set(r, c, RMat.get(r, c));
    Rt.set(r, 3, t.get(r, 0));
  }
  const P = K.mmul(Rt);
  const M = P.subMatrix(0, 2, 0, 2);
  const MInv = inverse(M);

  const pRows = [0, 1, 2].map((r) => [
    P.get(r, 0),
    P.get(r, 1),
    P.get(r, 2),
    P.get(r, 3),
  ]) as [
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number],
  ];

  const project3D = (x: number, y: number, z: number): [number, number] => {
    if (!Number.isFinite(x + y + z)) return [NaN, NaN];
    const dx = x - positionM[0];
    const dy = y - positionM[1];
    const dz = z - positionM[2];
    const zCam = R[2][0] * dx + R[2][1] * dy + R[2][2] * dz;
    if (!Number.isFinite(zCam) || zCam <= 1e-6) return [NaN, NaN];
    const xCam = R[0][0] * dx + R[0][1] * dy + R[0][2] * dz;
    const yCam = R[1][0] * dx + R[1][1] * dy + R[1][2] * dz;
    const u = fx * (xCam / zCam) + cx;
    const v = fy * (yCam / zCam) + cy;
    return Number.isFinite(u + v) ? [u, v] : [NaN, NaN];
  };

  const pixelToWorldRay = (u: number, v: number): WorldRay | null => {
    if (!Number.isFinite(u + v)) return null;
    const rayVec = MInv.mmul(Matrix.columnVector([u, v, 1]));
    let rx = rayVec.get(0, 0);
    let ry = rayVec.get(1, 0);
    let rz = rayVec.get(2, 0);
    const norm = Math.hypot(rx, ry, rz);
    if (!Number.isFinite(norm) || norm <= 1e-12) return null;
    rx /= norm;
    ry /= norm;
    rz /= norm;
    // Ensure ray points forward along camera optical axis (+Z_cam = third row of R).
    const forwardDot = R[2][0] * rx + R[2][1] * ry + R[2][2] * rz;
    if (forwardDot < 0) {
      rx = -rx;
      ry = -ry;
      rz = -rz;
    }
    return {
      originM: [positionM[0], positionM[1], positionM[2]],
      direction: [rx, ry, rz],
      coordinateFrame: "shared_world_m",
    };
  };

  return {
    cameraId: model.cameraId,
    coordinateFrame: "shared_world_m",
    projectionMatrix: pRows,
    cameraCenterM: [positionM[0], positionM[1], positionM[2]],
    project3D,
    pixelToWorldRay,
    diagnostics: {
      rmsePx: 0,
      residualsPx: [],
      condition: null,
    },
    provenance: model.provenance,
  };
}

/**
 * Calibrates a 3D pinhole projection matrix P (3x4) via Hartley-normalized 3D DLT
 * from >= 6 non-coplanar [u, v, X, Y, Z] correspondences in shared_world_m.
 */
export function calibratePinhole3D(
  cameraId: CameraId,
  correspondences: readonly (readonly [number, number, number, number, number])[],
): CalibratedPinholeCamera | null {
  if (
    correspondences.length < 6 ||
    correspondences.some((c) => c.length !== 5 || !c.every(Number.isFinite))
  ) {
    return null;
  }

  const n = correspondences.length;
  const meanU = correspondences.reduce((s, c) => s + c[0], 0) / n;
  const meanV = correspondences.reduce((s, c) => s + c[1], 0) / n;
  const meanDist2D =
    correspondences.reduce(
      (s, c) => s + Math.hypot(c[0] - meanU, c[1] - meanV),
      0,
    ) / n;
  if (!Number.isFinite(meanDist2D) || meanDist2D <= 1e-9) return null;
  const scale2D = Math.SQRT2 / meanDist2D;

  const meanX = correspondences.reduce((s, c) => s + c[2], 0) / n;
  const meanY = correspondences.reduce((s, c) => s + c[3], 0) / n;
  const meanZ = correspondences.reduce((s, c) => s + c[4], 0) / n;
  const meanDist3D =
    correspondences.reduce(
      (s, c) => s + Math.hypot(c[2] - meanX, c[3] - meanY, c[4] - meanZ),
      0,
    ) / n;
  if (!Number.isFinite(meanDist3D) || meanDist3D <= 1e-9) return null;
  const scale3D = Math.sqrt(3) / meanDist3D;

  // Reject coplanar 3D control points (singular value check on centered 3D coordinates).
  const centered3D = new Matrix(
    correspondences.map((c) => [
      (c[2] - meanX) * scale3D,
      (c[3] - meanY) * scale3D,
      (c[4] - meanZ) * scale3D,
    ]),
  );
  const s3d = new SVD(centered3D, { computeLeftSingularVectors: false }).diagonal;
  if (!Number.isFinite(s3d[2]) || s3d[2] < 1e-3 * s3d[0]) return null;

  const rows: number[][] = [];
  for (const [u, v, x, y, z] of correspondences) {
    const un = (u - meanU) * scale2D;
    const vn = (v - meanV) * scale2D;
    const xn = (x - meanX) * scale3D;
    const yn = (y - meanY) * scale3D;
    const zn = (z - meanZ) * scale3D;
    rows.push([xn, yn, zn, 1, 0, 0, 0, 0, -un * xn, -un * yn, -un * zn, -un]);
    rows.push([0, 0, 0, 0, xn, yn, zn, 1, -vn * xn, -vn * yn, -vn * zn, -vn]);
  }

  const svd = new SVD(new Matrix(rows), { computeLeftSingularVectors: false });
  const diag = svd.diagonal;
  const condition = diag[0] / diag[10];
  if (!Number.isFinite(condition) || condition > 1e6 || diag[11] >= 0.999 * diag[10]) {
    return null;
  }

  const pNorm = Matrix.from1DArray(3, 4, svd.rightSingularVectors.getColumn(11));
  const T2Inv = new Matrix([
    [1 / scale2D, 0, meanU],
    [0, 1 / scale2D, meanV],
    [0, 0, 1],
  ]);
  const T3 = new Matrix([
    [scale3D, 0, 0, -meanX * scale3D],
    [0, scale3D, 0, -meanY * scale3D],
    [0, 0, scale3D, -meanZ * scale3D],
    [0, 0, 0, 1],
  ]);
  let P = T2Inv.mmul(pNorm).mmul(T3);

  // Extract camera center C = -M^-1 * p4 where P = [M | p4].
  const M = P.subMatrix(0, 2, 0, 2);
  if (!(new SVD(M).condition < 1e6)) return null;
  const MInv = inverse(M);
  const p4 = P.subMatrix(0, 2, 3, 3);
  const cVec = MInv.mmul(p4).mul(-1);
  const center: Vec3 = [cVec.get(0, 0), cVec.get(1, 0), cVec.get(2, 0)];
  if (!center.every(Number.isFinite)) return null;

  // Fix global sign of P so that control points have positive projective depth w > 0.
  const positiveCount = correspondences.reduce((count, [, , x, y, z]) => {
    const w =
      P.get(2, 0) * x + P.get(2, 1) * y + P.get(2, 2) * z + P.get(2, 3);
    return count + (w > 0 ? 1 : 0);
  }, 0);
  if (positiveCount < n / 2) {
    P = P.mul(-1);
  }

  const MFinal = P.subMatrix(0, 2, 0, 2);
  const MFinalInv = inverse(MFinal);
  const pRows = [0, 1, 2].map((r) => [
    P.get(r, 0),
    P.get(r, 1),
    P.get(r, 2),
    P.get(r, 3),
  ]) as [
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number],
  ];

  // Principal axis direction = sign(det(M)) * row3(M) normalized.
  const detM =
    MFinal.get(0, 0) *
      (MFinal.get(1, 1) * MFinal.get(2, 2) - MFinal.get(1, 2) * MFinal.get(2, 1)) -
    MFinal.get(0, 1) *
      (MFinal.get(1, 0) * MFinal.get(2, 2) - MFinal.get(1, 2) * MFinal.get(2, 0)) +
    MFinal.get(0, 2) *
      (MFinal.get(1, 0) * MFinal.get(2, 1) - MFinal.get(1, 1) * MFinal.get(2, 0));
  const detSign = detM >= 0 ? 1 : -1;
  const principalAxis: Vec3 = [
    detSign * pRows[2][0],
    detSign * pRows[2][1],
    detSign * pRows[2][2],
  ];

  const project3D = (x: number, y: number, z: number): [number, number] => {
    if (!Number.isFinite(x + y + z)) return [NaN, NaN];
    const w =
      pRows[2][0] * x + pRows[2][1] * y + pRows[2][2] * z + pRows[2][3];
    if (!Number.isFinite(w) || w <= 1e-6) return [NaN, NaN];
    const u =
      (pRows[0][0] * x + pRows[0][1] * y + pRows[0][2] * z + pRows[0][3]) / w;
    const v =
      (pRows[1][0] * x + pRows[1][1] * y + pRows[1][2] * z + pRows[1][3]) / w;
    return Number.isFinite(u + v) ? [u, v] : [NaN, NaN];
  };

  const pixelToWorldRay = (u: number, v: number): WorldRay | null => {
    if (!Number.isFinite(u + v)) return null;
    const vec = MFinalInv.mmul(Matrix.columnVector([u, v, 1]));
    let rx = vec.get(0, 0);
    let ry = vec.get(1, 0);
    let rz = vec.get(2, 0);
    const norm = Math.hypot(rx, ry, rz);
    if (!Number.isFinite(norm) || norm <= 1e-12) return null;
    rx /= norm;
    ry /= norm;
    rz /= norm;
    const forwardDot =
      principalAxis[0] * rx + principalAxis[1] * ry + principalAxis[2] * rz;
    if (forwardDot < 0) {
      rx = -rx;
      ry = -ry;
      rz = -rz;
    }
    return {
      originM: center,
      direction: [rx, ry, rz],
      coordinateFrame: "shared_world_m",
    };
  };

  const residualsPx: number[] = [];
  for (const [u, v, x, y, z] of correspondences) {
    const [pu, pv] = project3D(x, y, z);
    if (!Number.isFinite(pu + pv)) return null;
    residualsPx.push(Math.hypot(pu - u, pv - v));
  }

  return {
    cameraId,
    coordinateFrame: "shared_world_m",
    projectionMatrix: pRows,
    cameraCenterM: center,
    project3D,
    pixelToWorldRay,
    diagnostics: {
      rmsePx: rms(residualsPx),
      residualsPx,
      condition,
    },
    provenance: "estimate",
  };
}

/** Euclidean physical baseline distance in meters between two calibrated 3D camera centers. */
export function computeCameraBaselineM(
  camA: CalibratedPinholeCamera | null | undefined,
  camB: CalibratedPinholeCamera | null | undefined,
): number | null {
  if (!camA || !camB) return null;
  const [ax, ay, az] = camA.cameraCenterM;
  const [bx, by, bz] = camB.cameraCenterM;
  const d = Math.hypot(bx - ax, by - ay, bz - az);
  return Number.isFinite(d) ? d : null;
}

/** Helper to compute an observation's ground-contact or painted-proxy image anchor (px). */
export function observationAnchorPx(box: {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly label: string;
}): Vec2 {
  const u = box.x + box.w / 2;
  const v = box.y + box.h * (["blue", "red"].includes(box.label) ? 0.68 : 1);
  return [u, v];
}
