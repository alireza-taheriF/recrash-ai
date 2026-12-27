import type { Box } from "./math";

const maxGap = 0.6; // seconds
const newTrackCost = 1;
const centerX = (b: Box) => b.x + b.w / 2;
const centerY = (b: Box) => b.y + b.h / 2;

function predict(last: Box, prior: Box | undefined, t: number): Box {
  if (!prior || last.t - prior.t > maxGap || last.t <= prior.t) return last;
  const ratio = (t - last.t) / (last.t - prior.t);
  return {
    ...last,
    x: last.x + ratio * (centerX(last) - centerX(prior)),
    y: last.y + ratio * (centerY(last) - centerY(prior)),
  };
}

// The weights are heuristics in image space, not probabilities.
function cost(a: Box, b: Box) {
  if (a.label !== b.label) return 2;
  const distance =
    Math.hypot(centerX(a) - centerX(b), centerY(a) - centerY(b)) /
    Math.max(20, a.w, a.h);
  if (distance >= 1) return 2;
  const intersection =
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const union = a.w * a.h + b.w * b.h - intersection;
  const iou = union > 0 ? intersection / union : 0;
  return 0.6 * distance + 0.4 * (1 - iou);
}

// Rectangular Hungarian assignment. Each detection may use a dummy column
// to start a new identity, leaving unmatched tracks without observations.
function assign(costs: number[][]) {
  const n = costs.length,
    real = costs[0].length,
    m = real + n;
  const u = new Float64Array(n + 1),
    v = new Float64Array(m + 1);
  const owner = new Int32Array(m + 1),
    parent = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    owner[0] = i;
    let col = 0;
    const min = new Float64Array(m + 1).fill(Infinity),
      used = new Uint8Array(m + 1);
    do {
      used[col] = 1;
      const row = owner[col];
      let delta = Infinity,
        next = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const reduced = (costs[row - 1][j - 1] ?? newTrackCost) - u[row] - v[j];
        if (reduced < min[j]) {
          min[j] = reduced;
          parent[j] = col;
        }
        if (min[j] < delta) {
          delta = min[j];
          next = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[owner[j]] += delta;
          v[j] -= delta;
        } else min[j] -= delta;
      }
      col = next;
    } while (owner[col] !== 0);
    do {
      const prev = parent[col];
      owner[col] = owner[prev];
      col = prev;
    } while (col !== 0);
  }
  const matches = new Int32Array(n).fill(-1);
  for (let j = 1; j <= real; j++) if (owner[j]) matches[owner[j] - 1] = j - 1;
  return matches;
}

/** Append-only, chronological observations. Only batch IDs are modified. */
export function track(rows: Box[], batch: Box[], t: number) {
  if (!batch.length) return;
  let maxId = 0;
  const latest = new Map<number, Box>(),
    previous = new Map<number, Box>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const b = rows[i];
    maxId = Math.max(maxId, b.id);
    if (b.t >= t || t - b.t > 2 * maxGap) continue;
    const last = latest.get(b.id);
    if (!last && t - b.t <= maxGap) latest.set(b.id, b);
    else if (last && b.t < last.t && !previous.has(b.id)) previous.set(b.id, b);
  }
  const predicted = Array.from(latest.values(), (b) =>
    predict(b, previous.get(b.id), t),
  );
  const matches = predicted.length
    ? assign(batch.map((b) => predicted.map((a) => cost(a, b))))
    : null;
  batch.forEach((b, i) => {
    b.id = matches && matches[i] >= 0 ? predicted[matches[i]].id : ++maxId;
  });
}
