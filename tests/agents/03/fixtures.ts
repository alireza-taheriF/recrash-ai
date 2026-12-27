import type { Box } from "../../../src/core/math";

export function makeBox(
  x: number,
  y: number,
  t: number,
  overrides: Partial<Box> = {},
): Box {
  const b: Box = {
    id: overrides.id ?? 0,
    t,
    x,
    y,
    w: overrides.w ?? 24,
    h: overrides.h ?? 14,
    label: overrides.label ?? "car",
  };
  if (overrides.score !== undefined) b.score = overrides.score;
  return b;
}

export interface SequenceFrame {
  t: number;
  detections: Box[];
  truth: Box[];
}

/**
 * Two vehicles crossing paths in image space with reversed detection order on alternate frames.
 */
export function buildCrossingFixture(): SequenceFrame[] {
  const frames: SequenceFrame[] = [];
  for (let i = 0; i < 8; i++) {
    const t = Number((i * 0.1).toFixed(3));
    const v1Truth = makeBox(20 + i * 14, 60 + i * 6, t, { id: 1, score: 0.92 });
    const v2Truth = makeBox(118 - i * 14, 102 - i * 6, t, { id: 2, score: 0.91 });
    const d1 = { ...v1Truth, id: 0 };
    const d2 = { ...v2Truth, id: 0 };
    frames.push({
      t,
      truth: [v1Truth, v2Truth],
      detections: i % 2 === 1 ? [d2, d1] : [d1, d2],
    });
  }
  return frames;
}

/**
 * Single vehicle sampled at 1 Hz (1.0 s intervals) moving 32 px/s horizontally.
 */
export function buildOneHzFixture(): SequenceFrame[] {
  const frames: SequenceFrame[] = [];
  for (let i = 0; i < 6; i++) {
    const t = i * 1.0;
    const gt = makeBox(30 + i * 32, 90, t, { id: 1, w: 26, h: 16, score: 0.88 });
    frames.push({
      t,
      truth: [gt],
      detections: [{ ...gt, id: 0 }],
    });
  }
  return frames;
}

/**
 * Two vehicles sampled at irregular intervals (0.07 s to 0.79 s steps) with a dropped frame.
 */
export function buildIrregularRateFixture(): SequenceFrame[] {
  const timestamps = [0, 0.07, 0.23, 0.68, 1.45, 1.52, 2.31];
  return timestamps.map((t, idx) => {
    const v1 = makeBox(20 + 40 * t, 50 + 5 * t, t, { id: 1, w: 26, h: 16, score: 0.9 });
    const v2 = makeBox(300 - 35 * t, 140 - 4 * t, t, { id: 2, w: 28, h: 16, score: 0.85 });
    const detections: Box[] = [{ ...v1, id: 0 }];
    // Drop v2 at idx === 3 to verify gap recovery under irregular timestamps.
    if (idx !== 3) detections.push({ ...v2, id: 0 });
    return {
      t,
      truth: [v1, v2],
      detections,
    };
  });
}

/**
 * Partial occlusion where Track 1 drops to low confidence (0.28) for two frames,
 * alongside a low-confidence duplicate of Track 2.
 */
export function buildLowConfidenceAndDuplicateFixture(): SequenceFrame[] {
  const frames: SequenceFrame[] = [];
  for (let i = 0; i < 6; i++) {
    const t = Number((i * 0.1).toFixed(3));
    const v1 = makeBox(40 + i * 12, 80, t, {
      id: 1,
      w: 24,
      h: 14,
      score: i === 2 || i === 3 ? 0.28 : 0.9,
    });
    const v2 = makeBox(180 + i * 10, 120, t, {
      id: 2,
      w: 24,
      h: 14,
      score: 0.93,
    });
    const detections: Box[] = [
      { ...v1, id: 0 },
      { ...v2, id: 0 },
    ];
    // On frame 2, inject a low-score overlapping duplicate of v2.
    if (i === 2) {
      detections.push(
        makeBox(v2.x + 1, v2.y + 1, t, {
          id: 0,
          w: v2.w,
          h: v2.h,
          score: 0.35,
        }),
      );
    }
    frames.push({ t, truth: [v1, v2], detections });
  }
  return frames;
}
