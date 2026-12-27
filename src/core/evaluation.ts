import { calibrate, path, refs, type Box } from "./math";

export type TruthFrame = [time: number, vehicles: number[][]];
const hz = 10;
const tolerance = 0.0001;

// Fixed sampling protocol for the two painted targets in the development clips.
// The denominator is built before looking at detections, including off-screen targets.
export function evaluatePaintedTracks(
  rows: Box[],
  frames: TruthFrame[],
  biasPx = 0,
) {
  const projection = calibrate(
    refs.map(([x, y, u, v], i) => [x + (i ? 0 : biasPx), y, u, v]),
  );
  if (!projection) return null;
  const eligible = new Map<string, number[]>();
  for (const [t, targets] of frames) {
    const tick = Math.round(t * hz);
    if (Math.abs(tick / hz - t) > tolerance) continue;
    targets.slice(0, 2).forEach(([x, y], i) => {
      if (Number.isFinite(x) && Number.isFinite(y))
        eligible.set(tick + "/" + (i + 1), [x, y]);
    });
  }
  const total = eligible.size;
  const errors: [id: number, time: number, distance: number][] = [];
  for (const id of [1, 2]) {
    const observations = rows.filter(
      (b) => b.id === id && b.label === (id === 1 ? "blue" : "red"),
    );
    for (const { t, X, Y } of path(observations, projection, 0.16)) {
      const tick = Math.round(t * hz);
      if (Math.abs(tick / hz - t) > tolerance) continue;
      const key = tick + "/" + id;
      const target = eligible.get(key);
      if (!target) continue;
      errors.push([id, t, Math.hypot(X - target[0], Y - target[1])]);
      eligible.delete(key);
    }
  }
  const matched = errors.length;
  return {
    errors,
    matched,
    total,
    missing: eligible.size,
    excluded: rows.length - matched,
    mae: matched ? errors.reduce((a, b) => a + b[2], 0) / matched : null,
    rmse: matched
      ? Math.sqrt(errors.reduce((a, b) => a + b[2] ** 2, 0) / matched)
      : null,
  };
}
