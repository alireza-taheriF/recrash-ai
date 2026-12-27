import { ObservedTrackPoint } from "../../../src/core/simulation";

/**
 * Generates a deterministic linear metric track sampled at `dtSec` intervals.
 */
export function makeLinearTrack(options: {
  id: number;
  label?: string;
  startTimeSec: number;
  endTimeSec: number;
  dtSec: number;
  x0M: number;
  y0M: number;
  vxMps: number;
  vyMps: number;
  skipWindow?: [number, number];
}): ObservedTrackPoint[] {
  const {
    id,
    label = "car",
    startTimeSec,
    endTimeSec,
    dtSec,
    x0M,
    y0M,
    vxMps,
    vyMps,
    skipWindow,
  } = options;
  const speed = Math.hypot(vxMps, vyMps);
  const angle = speed > 0 ? Math.atan2(vyMps, vxMps) : 0;
  const points: ObservedTrackPoint[] = [];

  const steps = Math.round((endTimeSec - startTimeSec) / dtSec);
  for (let i = 0; i <= steps; i++) {
    const t = Number((startTimeSec + i * dtSec).toFixed(6));
    if (skipWindow && t > skipWindow[0] && t < skipWindow[1]) continue;
    const elapsed = t - startTimeSec;
    const X = x0M + vxMps * elapsed;
    const Y = y0M + vyMps * elapsed;
    points.push({
      id,
      t,
      x: 240 + 13 * X - 7.5 * Y,
      y: 135 + 5 * X + 9 * Y,
      w: 36,
      h: 22,
      label,
      score: 0.92,
      X,
      Y,
      vx: vxMps,
      vy: vyMps,
      speed,
      angle,
      acc: 0,
    });
  }
  return points;
}

/**
 * Two-vehicle perpendicular intersection fixture where both vehicles reach (0, 0)
 * at t = 2.0 s if neither brakes:
 * - Track 1 moves +X at 10 m/s from (-20, 0) at t=0
 * - Track 2 moves +Y at 10 m/s from (0, -20) at t=0
 */
export function makeIntersectionFixture(): ObservedTrackPoint[][] {
  const track1 = makeLinearTrack({
    id: 1,
    label: "blue",
    startTimeSec: 0,
    endTimeSec: 4,
    dtSec: 0.1,
    x0M: -20,
    y0M: 0,
    vxMps: 10,
    vyMps: 0,
  });
  const track2 = makeLinearTrack({
    id: 2,
    label: "red",
    startTimeSec: 0,
    endTimeSec: 4,
    dtSec: 0.1,
    x0M: 0,
    y0M: -20,
    vxMps: 0,
    vyMps: 10,
  });
  return [track1, track2];
}

/**
 * Stationary vehicle fixture (v0 = 0 m/s).
 */
export function makeStationaryFixture(): ObservedTrackPoint[][] {
  return [
    makeLinearTrack({
      id: 1,
      startTimeSec: 0,
      endTimeSec: 2,
      dtSec: 0.1,
      x0M: 3,
      y0M: -2,
      vxMps: 0,
      vyMps: 0,
    }),
  ];
}
