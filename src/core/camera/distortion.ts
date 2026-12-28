import type { CameraIntrinsics, DistortionCoeffs, Point2D } from "./types";

export interface ValidationOutcome {
  valid: boolean;
  reasons: string[];
}

export const ZERO_DISTORTION: Readonly<DistortionCoeffs> = {
  k1: 0,
  k2: 0,
  p1: 0,
  p2: 0,
  k3: 0,
};

export function validateIntrinsics(intrinsics: CameraIntrinsics): ValidationOutcome {
  const reasons: string[] = [];
  const { fx, fy, cx, cy, width, height, skew = 0 } = intrinsics;
  if (![fx, fy, cx, cy, width, height, skew].every(Number.isFinite)) {
    return { valid: false, reasons: ["Camera intrinsics contain non-finite values."] };
  }
  if (width <= 0 || height <= 0) {
    reasons.push("Image width and height must be positive.");
  }
  if (fx <= 0 || fy <= 0) {
    reasons.push("Focal lengths fx and fy must be positive.");
  }
  if (fx > 0 && fy > 0) {
    const aspect = Math.max(fx / fy, fy / fx);
    if (aspect > 2.0) {
      reasons.push("Focal-length aspect ratio fx/fy exceeds plausible range [0.5, 2.0].");
    }
  }
  if (width > 0 && (cx < -0.5 * width || cx > 1.5 * width)) {
    reasons.push("Principal point cx lies outside plausible image bounds.");
  }
  if (height > 0 && (cy < -0.5 * height || cy > 1.5 * height)) {
    reasons.push("Principal point cy lies outside plausible image bounds.");
  }
  if (Math.abs(skew) > 0.1 * Math.min(Math.abs(fx), Math.abs(fy))) {
    reasons.push("Pixel skew exceeds plausible pinhole bounds.");
  }
  return { valid: reasons.length === 0, reasons };
}

/**
 * Validates Brown-Conrady distortion coefficients (k1, k2, p1, p2, k3) and verifies
 * radial monotonicity across the normalized image corners to prevent non-invertible fold-over.
 */
export function validateDistortion(
  distortion: DistortionCoeffs,
  intrinsics: CameraIntrinsics,
): ValidationOutcome {
  const reasons: string[] = [];
  const { k1, k2, p1, p2, k3 = 0 } = distortion;
  if (![k1, k2, p1, p2, k3].every(Number.isFinite)) {
    return { valid: false, reasons: ["Distortion coefficients contain non-finite values."] };
  }
  if (Math.abs(k1) > 2 || Math.abs(k2) > 5 || Math.abs(k3) > 5) {
    reasons.push("Radial distortion coefficients exceed plausible lens bounds.");
  }
  if (Math.abs(p1) > 0.5 || Math.abs(p2) > 0.5) {
    reasons.push("Tangential distortion coefficients exceed plausible lens bounds.");
  }

  const intrCheck = validateIntrinsics(intrinsics);
  if (!intrCheck.valid) {
    return { valid: false, reasons: [...reasons, ...intrCheck.reasons] };
  }

  // Compute maximum normalized radius at the four image corners.
  const corners: Point2D[] = [
    [0, 0],
    [intrinsics.width, 0],
    [intrinsics.width, intrinsics.height],
    [0, intrinsics.height],
  ];
  let rMax = 0;
  for (const [u, v] of corners) {
    const xn = (u - intrinsics.cx) / intrinsics.fx;
    const yn = (v - intrinsics.cy) / intrinsics.fy;
    const r = Math.hypot(xn, yn);
    if (r > rMax) rMax = r;
  }

  // Radial distortion f(r) = r * (1 + k1*r^2 + k2*r^4 + k3*r^6) must remain strictly increasing:
  // f'(r) = 1 + 3*k1*r^2 + 5*k2*r^4 + 7*k3*r^6 > 0 on [0, rMax].
  const steps = 32;
  for (let i = 1; i <= steps; i++) {
    const r = (rMax * i) / steps;
    const r2 = r * r;
    const r4 = r2 * r2;
    const r6 = r4 * r2;
    const radialScale = 1 + k1 * r2 + k2 * r4 + k3 * r6;
    const derivative = 1 + 3 * k1 * r2 + 5 * k2 * r4 + 7 * k3 * r6;
    if (radialScale <= 0.05 || derivative <= 0.05) {
      reasons.push(
        "Radial distortion is non-monotonic (folds over) inside the image field of view.",
      );
      break;
    }
  }

  return { valid: reasons.length === 0, reasons };
}

/** Forward Brown-Conrady distortion on normalized camera coordinates (xn, yn). */
export function distortNormalized(
  xn: number,
  yn: number,
  d: DistortionCoeffs,
): Point2D {
  const { k1, k2, p1, p2, k3 = 0 } = d;
  const r2 = xn * xn + yn * yn;
  const r4 = r2 * r2;
  const r6 = r4 * r2;
  const radial = 1 + k1 * r2 + k2 * r4 + k3 * r6;
  const xd = xn * radial + 2 * p1 * xn * yn + p2 * (r2 + 2 * xn * xn);
  const yd = yn * radial + p1 * (r2 + 2 * yn * yn) + 2 * p2 * xn * yn;
  return [xd, yd];
}

/**
 * Inverse Brown-Conrady undistortion via damped Newton-Raphson on normalized coordinates.
 * Returns [NaN, NaN] if iteration diverges.
 */
export function undistortNormalized(
  xd: number,
  yd: number,
  d: DistortionCoeffs,
  maxIter = 20,
  tol = 1e-10,
): Point2D {
  if (!Number.isFinite(xd + yd)) return [NaN, NaN];
  const { k1, k2, p1, p2, k3 = 0 } = d;
  if (k1 === 0 && k2 === 0 && p1 === 0 && p2 === 0 && k3 === 0) {
    return [xd, yd];
  }

  let x = xd;
  let y = yd;
  for (let iter = 0; iter < maxIter; iter++) {
    const r2 = x * x + y * y;
    const r4 = r2 * r2;
    const r6 = r4 * r2;
    const radial = 1 + k1 * r2 + k2 * r4 + k3 * r6;
    const dRadialDr2 = k1 + 2 * k2 * r2 + 3 * k3 * r4;

    const fx = x * radial + 2 * p1 * x * y + p2 * (r2 + 2 * x * x) - xd;
    const fy = y * radial + p1 * (r2 + 2 * y * y) + 2 * p2 * x * y - yd;
    if (Math.hypot(fx, fy) < tol) return [x, y];

    // Exact 2x2 Jacobian of forward distortion map
    const j11 = radial + 2 * x * x * dRadialDr2 + 2 * p1 * y + 6 * p2 * x;
    const j12 = 2 * x * y * dRadialDr2 + 2 * p1 * x + 2 * p2 * y;
    const j21 = 2 * x * y * dRadialDr2 + 2 * p1 * x + 2 * p2 * y;
    const j22 = radial + 2 * y * y * dRadialDr2 + 6 * p1 * y + 2 * p2 * x;

    const det = j11 * j22 - j12 * j21;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return [NaN, NaN];

    const dx = (j22 * fx - j12 * fy) / det;
    const dy = (-j21 * fx + j11 * fy) / det;
    x -= dx;
    y -= dy;

    if (!Number.isFinite(x + y) || Math.hypot(x, y) > 100) return [NaN, NaN];
    if (Math.hypot(dx, dy) < tol) return [x, y];
  }
  const [checkX, checkY] = distortNormalized(x, y, d);
  return Math.hypot(checkX - xd, checkY - yd) < 1e-6 ? [x, y] : [NaN, NaN];
}

export function undistortPixel(
  u: number,
  v: number,
  K: CameraIntrinsics,
  d: DistortionCoeffs,
): Point2D {
  const skew = K.skew ?? 0;
  const yd = (v - K.cy) / K.fy;
  const xd = (u - K.cx - skew * yd) / K.fx;
  const [xn, yn] = undistortNormalized(xd, yd, d);
  if (!Number.isFinite(xn + yn)) return [NaN, NaN];
  return [K.fx * xn + skew * yn + K.cx, K.fy * yn + K.cy];
}

export function distortPixel(
  u: number,
  v: number,
  K: CameraIntrinsics,
  d: DistortionCoeffs,
): Point2D {
  const skew = K.skew ?? 0;
  const yn = (v - K.cy) / K.fy;
  const xn = (u - K.cx - skew * yn) / K.fx;
  const [xd, yd] = distortNormalized(xn, yn, d);
  if (!Number.isFinite(xd + yd)) return [NaN, NaN];
  return [K.fx * xd + skew * yd + K.cx, K.fy * yd + K.cy];
}
