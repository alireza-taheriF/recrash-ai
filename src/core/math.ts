import { calibrate } from "./calibration";
export { calibrate };
export { track } from "./tracking";
export type Box = {
  id: number;
  t: number;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  score?: number;
};
export type Ref = number[][];
export type Projector = ReturnType<typeof calibrate>;
export const refs = [
  [-8, -8],
  [8, -8],
  [8, 8],
  [-8, 8],
].map(([x, y]) => [240 + 13 * x - 7.5 * y, 135 + 5 * x + 9 * y, x, y]);
export function path(
  rows: readonly Box[],
  project: Projector,
  gap: number,
  smooth = true,
) {
  let p = rows
    .map((b) => {
      let x = b.x + b.w / 2,
        y = b.y + b.h * (["blue", "red"].includes(b.label) ? 0.68 : 1);
      let [X, Y] = project ? project(x, y) : [x, y];
      return { ...b, X, Y };
    })
    .filter((b) => isFinite(b.X + b.Y));
  return p.map((b, i) => {
    let l = i,
      r = i;
    while (l > 0 && i - l < (smooth ? 3 : 1) && p[l].t - p[l - 1].t <= gap) l--;
    while (
      r < p.length - 1 &&
      r - i < (smooth ? 3 : 1) &&
      p[r + 1].t - p[r].t <= gap
    )
      r++;
    let dt = p[r].t - p[l].t,
      validVel = dt > 0,
      vx = validVel ? (p[r].X - p[l].X) / dt : NaN,
      vy = validVel ? (p[r].Y - p[l].Y) / dt : NaN;
    let validAcc = validVel && p[r].t > b.t && b.t > p[l].t;
    let acc = (k: "X" | "Y") =>
      validAcc
        ? (2 *
            ((p[r][k] - b[k]) / (p[r].t - b.t) -
              (b[k] - p[l][k]) / (b.t - p[l].t))) /
          dt
        : NaN;
    return {
      ...b,
      vx,
      vy,
      speed: validVel ? Math.hypot(vx, vy) : NaN,
      angle: validVel ? Math.atan2(vy, vx) : NaN,
      acc: validAcc ? Math.hypot(acc("X"), acc("Y")) : NaN,
    };
  });
}
export type Point = ReturnType<typeof path>[number];

/** Canonical observation selection at a single timestamp across video overlay,
 * 3D scene, telemetry inspector and exports. */
export function selectCurrentObservations(
  paths: readonly Point[][],
  time: number,
  sampleHz: number,
): Point[] {
  const tolerance = sampleHz > 0 ? 0.5 / sampleHz + 0.0001 : 0.0001;
  return paths.flatMap((trackPoints) =>
    trackPoints
      .filter((pt) => Math.abs(pt.t - time) <= tolerance)
      .sort((a, b) => Math.abs(a.t - time) - Math.abs(b.t - time))
      .slice(0, 1),
  );
}

export function selectTrackObservation(
  current: readonly Point[],
  trackId: number,
): Point | undefined {
  return current.find((pt) => pt.id === trackId);
}

export function mc(
  rows: readonly Box[],
  points: Ref,
  gap: number,
  index: number,
  noise: number,
  seed: number,
  n: number,
  smooth: boolean,
) {
  let rand = () =>
    ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 -
      0.5) *
    Math.sqrt(12) *
    noise;
  let values = [];
  for (let j = 0; j < n; j++) {
    let f = calibrate(
      points.map(([x, y, u, v]) => [x + rand(), y + rand(), u, v]),
    );
    if (points.length && !f) continue;
    let v = path(
      rows
        .slice(Math.max(0, index - 3), index + 4)
        .map((b) => ({ ...b, x: b.x + rand(), y: b.y + rand() })),
      f,
      gap,
      smooth,
    )[Math.min(3, index)]?.speed;
    if (isFinite(v)) values.push(v);
  }
  values.sort((a, b) => a - b);
  return [
    values[Math.floor(values.length * 0.05)],
    values[Math.floor(values.length * 0.95)],
    n - values.length,
  ];
}
export function stop(v: number, delay: number, mu: number, t = Infinity) {
  let a = 9.81 * mu,
    b = Math.min(v / a, Math.max(0, t - delay));
  return v * Math.min(t, delay) + v * b - 0.5 * a * b * b;
}
