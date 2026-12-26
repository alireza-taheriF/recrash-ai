import { Matrix, solve, inverse } from "ml-matrix";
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
export const refs = [
  [-8, -8],
  [8, -8],
  [8, 8],
  [-8, 8],
].map(([x, y]) => [240 + 13 * x - 7.5 * y, 135 + 5 * x + 9 * y, x, y]);
export function calibrate(points: Ref) {
  if (
    points.length < 4 ||
    points.some((p) => p.length !== 4 || !p.every(Number.isFinite))
  )
    return null;
  for (let offset of [0, 2])
    for (let i = 0; i < points.length; i++) {
      let [x, y] = points[i].slice(offset);
      for (let j = i + 1; j < points.length; j++)
        for (let k = j + 1; k < points.length; k++) {
          let [u, v] = points[j].slice(offset),
            [a, b] = points[k].slice(offset);
          if (
            Math.abs((u - x) * (b - y) - (v - y) * (a - x)) <=
            0.001 * Math.hypot(u - x, v - y) * Math.hypot(a - x, b - y)
          )
            return null;
        }
    }
  try {
    let A = [],
      B = [];
    for (let [x, y, u, v] of points) {
      A.push(
        [x, y, 1, 0, 0, 0, -u * x, -u * y],
        [0, 0, 0, x, y, 1, -v * x, -v * y],
      );
      B.push([u], [v]);
    }
    let H = new Matrix(
      [...solve(new Matrix(A), new Matrix(B)).to1DArray(), 1].reduce<
        number[][]
      >((a, v, i) => {
        (a[Math.floor(i / 3)] ??= []).push(v);
        return a;
      }, []),
    );
    if (
      !inverse(H)
        .to1DArray()
        .every((v) => isFinite(v) && Math.abs(v) < 1e8)
    )
      return null;
    let den = (x: number, y: number) => H.get(2, 0) * x + H.get(2, 1) * y + 1;
    let sign = Math.sign(den(points[0][0], points[0][1]));
    if (!sign || points.some(([x, y]) => den(x, y) * sign < 1e-5)) return null;
    return (x: number, y: number) => {
      let [a, b, c] = H.mmul(Matrix.columnVector([x, y, 1])).to1DArray();
      return c * sign < 1e-5 ? [NaN, NaN] : [a / c, b / c];
    };
  } catch {
    return null;
  }
}
export function track(rows: Box[], batch: Box[], t: number) {
  let used = new Set<number>(),
    max = 0;
  for (let a of rows) max = Math.max(a.id, max);
  for (let b of batch) {
    let best = 1,
      id = 0;
    for (let a of rows.slice(-100).reverse()) {
      if (t - a.t > 0.6 || used.has(a.id) || b.label !== a.label) continue;
      let d = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(20, a.w, a.h);
      if (d < best) {
        best = d;
        id = a.id;
      }
    }
    b.id = id || ++max;
    used.add(b.id);
  }
}
export function path(
  rows: Box[],
  project: ReturnType<typeof calibrate>,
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
      vx = (p[r].X - p[l].X) / dt,
      vy = (p[r].Y - p[l].Y) / dt;
    let acc = (k: "X" | "Y") =>
      (2 *
        ((p[r][k] - b[k]) / (p[r].t - b.t) -
          (b[k] - p[l][k]) / (b.t - p[l].t))) /
      dt;
    return {
      ...b,
      vx,
      vy,
      speed: Math.hypot(vx, vy),
      angle: Math.atan2(vy, vx),
      acc: Math.hypot(acc("X"), acc("Y")),
    };
  });
}
export type Point = ReturnType<typeof path>[number];
export function mc(
  rows: Box[],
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
