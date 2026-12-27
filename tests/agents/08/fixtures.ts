import { calibrate, path, refs, type Box, type Point } from "../../../src/core/math";
import type { SourceCameraSpec, UncertaintyEnvelope } from "../../../src/components/scene/types";

/**
 * Reproducible synthetic fixtures for Agent 08 spatial rendering tests.
 * Uses exact analytic motion projected through the repository's calibrated road plane
 * and also includes an uncalibrated pixel-space track and a gapped track with NaN derivatives.
 */
export const METRIC_PROJECTOR = calibrate(refs)!;

export function makeLinearTrackBoxes(
  id: number,
  label: string,
  startX: number,
  startY: number,
  vx: number,
  vy: number,
  times: number[],
): Box[] {
  // Inverse of synthetic affine mapping in src/core/math.ts:
  // u = 240 + 13*X - 7.5*Y, v = 135 + 5*X + 9*Y
  return times.map((t) => {
    const X = startX + vx * t;
    const Y = startY + vy * t;
    const u = 240 + 13 * X - 7.5 * Y;
    const v = 135 + 5 * X + 9 * Y;
    const w = 36;
    const h = 24;
    const yFactor = ["blue", "red"].includes(label) ? 0.68 : 1;
    return {
      id,
      t,
      x: u - w / 2,
      y: v - h * yFactor,
      w,
      h,
      label,
      score: 0.94,
    };
  });
}

export function buildMetricFixturePaths(): {
  paths: Point[][];
  gap: number;
} {
  const times = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0];
  const gap = 0.155;
  const track1 = path(
    makeLinearTrackBoxes(1, "blue", -10, -1.5, 10, 0, times),
    METRIC_PROJECTOR,
    gap,
    false,
  );
  const track2 = path(
    makeLinearTrackBoxes(2, "truck", 1.5, -10, 0, 10, times),
    METRIC_PROJECTOR,
    gap,
    false,
  );
  return { paths: [track1, track2], gap };
}

export function buildGappedTrackFixture(): {
  track: Point[];
  gap: number;
} {
  const gap = 0.155;
  // Isolated observation at t = 1.0 separated by > gap on both sides yields NaN derivatives
  const times = [0.0, 0.1, 0.2, 1.0, 2.0, 2.1];
  const track = path(
    makeLinearTrackBoxes(3, "bus", -8, 2, 6, 0, times),
    METRIC_PROJECTOR,
    gap,
    false,
  );
  return { track, gap };
}

export function buildPixelSpaceFixture(): {
  paths: Point[][];
  gap: number;
} {
  const gap = 0.155;
  const boxes: Box[] = [0, 0.1, 0.2, 0.3].map((t) => ({
    id: 4,
    t,
    x: 100 + t * 50,
    y: 120 + t * 20,
    w: 40,
    h: 22,
    label: "car",
  }));
  return {
    paths: [path(boxes, null, gap, false)],
    gap,
  };
}

export const CALIBRATED_CAMERA_FIXTURE: SourceCameraSpec = {
  position: [-16, -18, 11],
  lookAt: [0, 0, 0.5],
  fovDeg: 40,
  aspect: 16 / 9,
  near: 1,
  far: 60,
  provenance: "calibrated",
};

export const UNCERTAINTY_FIXTURE: Record<number, UncertaintyEnvelope> = {
  1: { sigmaX: 0.35, sigmaY: 0.22, confidenceLevel: 0.95, provenance: "estimated" },
  2: { sigmaX: 0.5, sigmaY: 0.4, confidenceLevel: 0.95, provenance: "calibrated" },
};
