import { it, expect } from "vitest";
import { calibrate, refs, path, stop, mc, track } from "../src/core/math";
import { readFileSync } from "node:fs";
let rows = [0, 0.09, 0.2, 0.3, 0.44].map((t) => ({
  x: t * 5,
  y: 0,
  t,
  w: 0,
  h: 0,
  label: "car",
  id: 1,
}));
it("project", () => {
  let [x, y] = calibrate(refs)!(251, 163);
  expect(x).toBeCloseTo(2, 8);
  expect(y).toBeCloseTo(2, 8);
});
it("degenerate", () =>
  expect(calibrate(refs.map(() => [1, 2, 3, 4]))).toBeNull());
it("speed", () => expect(path(rows, null, 0.2)[2].speed).toBeCloseTo(5, 8));
it("acceleration", () =>
  expect(
    path(
      rows.map((b) => ({ ...b, x: 3 * b.t * b.t })),
      null,
      0.2,
    )[2].acc,
  ).toBeCloseTo(6, 8));
it("gap", () => expect(path(rows, null, 0.01)[1].speed).toBeNaN());
it("braking", () => expect(stop(10, 1, 0.5)).toBeGreaterThan(stop(10, 1, 0.7)));
it("identity", () => {
  let b = { ...rows[2], id: 0 };
  track(rows.slice(0, 2), [b], 0.2);
  expect(b.id).toBe(1);
});
it("noise", () => {
  let m = (n: number) => mc(rows, [], 0.2, 2, n, 13, 200, true);
  expect(m(1)).toEqual(m(1));
  expect(m(2)[1]).toBeGreaterThan(m(0.1)[1]);
});
it("inference isolation", () => {
  for (let file of [
    "public/worker.mjs",
    "src/core/analyze.ts",
    "src/core/color.mjs",
  ])
    expect(readFileSync(file, "utf8")).not.toContain("truth");
});
it("evaluate encoded frames", () => {
  for (let k = 0; k < 6; k++) {
    let read = (s: string) =>
        JSON.parse(readFileSync("public/" + s + k + ".json", "utf8")),
      frames = read("truth").frames;
    let errors = path(read("run"), calibrate(refs), 0.155).map((b) => {
      let [x, y] = frames[Math.round(b.t * 20)][1][b.id - 1];
      return Math.hypot(x - b.X, y - b.Y);
    });
    console.log(
      k,
      errors.length,
      errors.reduce((a, b) => a + b) / errors.length,
      Math.sqrt(errors.reduce((a, b) => a + b * b, 0) / errors.length),
    );
    expect(errors.length).toBeGreaterThan(0);
  }
});
