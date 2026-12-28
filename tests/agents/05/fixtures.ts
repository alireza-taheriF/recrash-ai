import type { Box } from "../../../src/core/math";
import { calibrate, refs } from "../../../src/core/math";

/**
 * Inverse of the synthetic affine camera in METHODOLOGY.md:
 *   u = 240 + 13*X - 7.5*Y
 *   v = 135 + 5*X + 9*Y  (at Z = 0)
 */
export function syntheticGroundToImage(X: number, Y: number): [number, number] {
  return [240 + 13 * X - 7.5 * Y, 135 + 5 * X + 9 * Y];
}

export function syntheticProjector() {
  const proj = calibrate(refs);
  if (!proj) throw new Error("Synthetic reference calibration unexpectedly failed");
  return proj;
}

/**
 * Creates a standard bottom-center bounding box whose ground-contact proxy
 * maps exactly to (X, Y) under the synthetic camera model.
 */
export function makeGroundBox(
  id: number,
  t: number,
  X: number,
  Y: number,
  options: { w?: number; h?: number; label?: string; score?: number } = {},
): Box {
  const [u, v] = syntheticGroundToImage(X, Y);
  const w = options.w ?? 26;
  const h = options.h ?? 18;
  const label = options.label ?? "car";
  const vFrac = label === "blue" || label === "red" ? 0.68 : 1.0;
  return {
    id,
    t,
    x: u - w / 2,
    y: v - h * vFrac,
    w,
    h,
    label,
    score: options.score,
  };
}

export const IRREGULAR_TIMESTAMPS = [
  0.0, 0.04, 0.11, 0.19, 0.24, 0.35, 0.43, 0.56, 0.62, 0.74, 0.85,
];
