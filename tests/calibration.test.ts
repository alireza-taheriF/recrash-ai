import { it, expect } from "vitest";
import { calibrate } from "../src/core/calibration";

function world(x: number, y: number) {
  const w = 1 + y * 0.005;
  return [(x + 3 * y) / w, (y - 2 * x) / w];
}
const corners = [
  [0, 0],
  [100, 0],
  [100, 200],
  [0, 200],
];
const pairs = corners.map(([x, y]) => [x, y, ...world(x, y)]);
it("recovers a withheld point and rejects projections beyond the horizon", () => {
  const f = calibrate(pairs)!;
  expect(f.diagnostics.rmsePx).toBeLessThan(1e-9);
  expect(f.diagnostics.rmseM).toBeLessThan(1e-9);
  const result = f(30, 40);
  world(30, 40).forEach((value, i) => expect(result[i]).toBeCloseTo(value, 9));
  expect(f(30, -200).every(Number.isNaN)).toBe(true);
  expect(f(30, -250).every(Number.isNaN)).toBe(true);
});
it("preserves accuracy with billion-unit offsets", () => {
  const f = calibrate(
    pairs.map(([x, y, u, v]) => [x + 1e9, y - 1e9, u - 2e9, v + 2e9]),
  )!;
  const [x, y] = f(1e9 + 30, -1e9 + 40);
  const [u, v] = world(30, 40);
  expect(x + 2e9).toBeCloseTo(u, 5);
  expect(y - 2e9).toBeCloseTo(v, 5);
});
it("measures both residual spaces on redundant noisy references", () => {
  const f = calibrate([
    ...pairs,
    [40, 0, ...world(40, 0)],
    [50, 100, ...world(51, 100)],
  ])!;
  const { rmsePx, rmseM, residualsPx, residualsM } = f.diagnostics;
  expect(rmsePx).toBeGreaterThan(0.01);
  expect(rmseM).toBeGreaterThan(0.01);
  expect(residualsPx.length).toBe(6);
  expect(rmsePx).toBeCloseTo(Math.hypot(...residualsPx) / Math.sqrt(6), 10);
  expect(rmseM).toBeCloseTo(Math.hypot(...residualsM) / Math.sqrt(6), 10);
});
it("rejects malformed, duplicate, near-collinear and horizon-straddling controls", () => {
  expect(calibrate(pairs.slice(1))).toBeNull();
  for (const fourth of [
    [1, 2, NaN, 4],
    [0, 0, 1, 2],
    [5, 1e-6, 1, 2],
    [0, 200, 5, 1e-6],
  ])
    expect(calibrate([...pairs.slice(0, 3), fourth])).toBeNull();
  expect(
    calibrate(corners.map(([x, y]) => [x, y, x / (y - 100), 1 / (y - 100)])),
  ).toBeNull();
});
