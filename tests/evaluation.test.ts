import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { evaluatePaintedTracks, type TruthFrame } from "../src/core/evaluation";
const frames: TruthFrame[] = [0, 0.05, 0.1].map((t) => [
  t,
  [
    [0, 0],
    [3, 4],
  ],
]);
const blue = { id: 1, label: "blue", t: 0, x: 235, y: 128.2, w: 10, h: 10 };
it("counts each scheduled target once and excludes unmatched or invalid input", () => {
  const result = evaluatePaintedTracks(
    [
      blue,
      { ...blue, x: 123 },
      { ...blue, t: 0.05 },
      { ...blue, t: 0.1, x: NaN },
      { ...blue, id: 2 },
      { ...blue, id: 2, label: "red", t: 0.1 },
    ],
    frames,
  );
  expect(result).toMatchObject({
    total: 4,
    matched: 2,
    missing: 2,
    excluded: 4,
  });
  expect(result?.mae).toBeCloseTo(2.5, 8);
  expect(result?.rmse).toBeCloseTo(Math.sqrt(12.5), 8);
});
it("does not convert missing observations into zero error", () => {
  expect(evaluatePaintedTracks([], frames)).toMatchObject({
    matched: 0,
    missing: 4,
    mae: null,
    rmse: null,
  });
  expect(evaluatePaintedTracks([blue], frames, NaN)).toBeNull();
});
it.each([
  [0, 118, 0.377, 0.61],
  [1, 122, 0.145, 0.21],
  [2, 122, 0.164, 0.269],
  [3, 122, 0.086, 0.091],
  [4, 117, 0.554, 0.806],
  [5, 114, 0.476, 0.55],
])(
  "reproduces published scene %i at millimeter display precision",
  (k, matched, mae, rmse) => {
    const read = (name: string) =>
      JSON.parse(readFileSync("public/" + name + k + ".json", "utf8"));
    const result = evaluatePaintedTracks(read("run"), read("truth").frames);
    expect(result).toMatchObject({
      total: 122,
      matched,
      missing: 122 - matched,
      excluded: 0,
    });
    expect(result?.mae).toBeCloseTo(mae, 3);
    expect(result?.rmse).toBeCloseTo(rmse, 3);
  },
);
