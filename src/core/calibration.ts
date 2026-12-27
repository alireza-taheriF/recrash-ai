import { Matrix, SVD, inverse } from "ml-matrix";
import type { Ref } from "./math";

function normalize(points: Ref, offset: number) {
  const x = points.reduce((sum, p) => sum + p[offset], 0) / points.length;
  const y = points.reduce((sum, p) => sum + p[offset + 1], 0) / points.length;
  const centered = points.map((p) => [p[offset] - x, p[offset + 1] - y]);
  const scale =
    (Math.SQRT2 * points.length) /
    centered.reduce((sum, [u, v]) => sum + Math.hypot(u, v), 0);
  const coords = centered.map(([u, v]) => [u * scale, v * scale]);
  if (
    !Number.isFinite(scale) ||
    scale <= 0 ||
    coords.some(([u, v]) => !Number.isFinite(u + v))
  )
    return null;

  // Reject duplicate sites. With four sites, any near-collinear triple
  // is unsafe. Larger sets can include valid lines of surveyed landmarks.
  for (let i = 0; i < coords.length; i++) {
    const [u, v] = coords[i];
    for (let j = i + 1; j < coords.length; j++) {
      const dx = coords[j][0] - u,
        dy = coords[j][1] - v;
      if (Math.hypot(dx, dy) < 1e-6) return null;
      if (points.length === 4)
        for (let k = j + 1; k < coords.length; k++) {
          const a = coords[k][0] - u,
            b = coords[k][1] - v;
          if (Math.abs(dx * b - dy * a) < 1e-3) return null;
        }
    }
  }
  return { x, y, scale, coords };
}
type Frame = NonNullable<ReturnType<typeof normalize>>;

// Keep both normalizations explicit when projecting. Expanding everything
// into a single matrix can lose precision for large map coordinate offsets.
function mapping(matrix: Matrix, from: Frame, to: Frame) {
  const [a, b, c, d, e, f, g, h, i] = matrix.to1DArray();
  const den = (x: number, y: number) => g * x + h * y + i;
  const sign = Math.sign(i);
  if (
    !sign ||
    from.coords.some(([x, y]) => sign * den(x, y) < 1e-5 * Math.abs(i))
  )
    return null;
  return (u: number, v: number) => {
    const x = (u - from.x) * from.scale,
      y = (v - from.y) * from.scale;
    const w = den(x, y);
    if (sign * w < 1e-5 * Math.abs(i)) return [NaN, NaN];
    const X = (a * x + b * y + c) / w / to.scale + to.x,
      Y = (d * x + e * y + f) / w / to.scale + to.y;
    return Number.isFinite(X) && Number.isFinite(Y) ? [X, Y] : [NaN, NaN];
  };
}
const rms = (values: number[]) =>
  Math.sqrt(values.reduce((sum, r) => sum + r * r, 0) / values.length);

/** Hartley-normalized DLT. Residuals describe the fit on the supplied
 * references alone. Four exact pairs provide no independent accuracy check. */
export function calibrate(points: Ref) {
  if (
    points.length < 4 ||
    points.some((p) => p.length !== 4 || !p.every(Number.isFinite))
  )
    return null;
  const image = normalize(points, 0),
    ground = normalize(points, 2);
  if (!image || !ground) return null;
  const rows = image.coords.flatMap(([x, y], j) => {
    const [u, v] = ground.coords[j];
    return [
      [x, y, 1, 0, 0, 0, -u * x, -u * y, -u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, -v],
    ];
  });
  // A zero row retains the ninth right singular vector for an 8 by 9 system.
  if (rows.length === 8) rows.push(Array(9).fill(0));
  const svd = new SVD(new Matrix(rows), { computeLeftSingularVectors: false });
  // Exclude the intended null direction from the conditioning test.
  const s = svd.diagonal,
    condition = s[0] / s[7];
  if (!Number.isFinite(condition) || condition > 1e6 || s[8] >= 0.999 * s[7])
    return null;
  const H = Matrix.from1DArray(3, 3, svd.rightSingularVectors.getColumn(8));
  if (!(new SVD(H).condition < 1e6)) return null;
  const project = mapping(H, image, ground),
    back = mapping(inverse(H), ground, image);
  if (!project || !back) return null;
  const residualsPx: number[] = [],
    residualsM: number[] = [];
  for (const [x, y, u, v] of points) {
    const [U, V] = project(x, y),
      [X, Y] = back(u, v);
    residualsM.push(Math.hypot(U - u, V - v));
    residualsPx.push(Math.hypot(X - x, Y - y));
  }
  const rmseM = rms(residualsM),
    rmsePx = rms(residualsPx);
  if (!Number.isFinite(rmseM + rmsePx)) return null;
  return Object.assign(project, {
    diagnostics: { rmsePx, residualsPx, rmseM, residualsM, condition },
  });
}
