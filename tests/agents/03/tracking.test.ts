import { measureTrackingMetrics } from "../../../src/core/trackingEvaluation";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Box } from "../../../src/core/math";
import {
  TrackOperationError,
  applyTrackOperation,
  canMergeTracks,
  createGapPolicy,
  createTrackLedger,
  getActiveBoxes,
  redoTrackOperation,
  replayTrackAudit,
  track,
  undoTrackOperation,
  type TrackingOptions,
} from "../../../src/core/tracking";
import { TrackEditorPanel } from "../../../src/components/tracks";
import {
  buildCrossingFixture,
  buildIrregularRateFixture,
  buildLowConfidenceAndDuplicateFixture,
  buildOneHzFixture,
  makeBox,
  type SequenceFrame,
} from "./fixtures";

function runSequence(
  frames: SequenceFrame[],
  options?: TrackingOptions,
): Box[] {
  const rows: Box[] = [];
  for (const frame of frames) {
    const batch = frame.detections.map((b) => ({ ...b }));
    track(rows, batch, frame.t, options);
    rows.push(...batch);
  }
  return rows;
}

describe("03 · Tracking association, Kalman prediction and gap policy", () => {
  it("maintains zero switches and zero fragmentations across crossing trajectories", () => {
    const frames = buildCrossingFixture();
    const tracked = runSequence(frames);
    const truth = frames.flatMap((f) => f.truth);

    const metrics = measureTrackingMetrics(tracked, truth);
    expect(metrics.idSwitches).toBe(0);
    expect(metrics.fragmentations).toBe(0);
    expect(metrics.matchedCount).toBe(truth.length);
    expect(metrics.mota).toBe(1);
  });

  it("links 1 Hz observations using configurable sample-rate gap policy", () => {
    const frames = buildOneHzFixture();
    const policy = createGapPolicy({ sampleRateHz: 1, maxMissedSamples: 1 });
    expect(policy.maxGapSeconds).toBeGreaterThan(2);

    const tracked = runSequence(frames, {
      sampleRateHz: 1,
      maxMissedSamples: 1,
    });
    const truth = frames.flatMap((f) => f.truth);
    const uniqueIds = new Set(tracked.map((b) => b.id));

    expect(uniqueIds.size).toBe(1);
    const metrics = measureTrackingMetrics(tracked, truth);
    expect(metrics.idSwitches).toBe(0);
    expect(metrics.fragmentations).toBe(0);
    expect(metrics.mota).toBe(1);
  });

  it("handles irregular frame intervals and gap recovery without inserting predicted boxes", () => {
    const frames = buildIrregularRateFixture();
    const rows: Box[] = [];
    let expectedDetectionCount = 0;

    for (const frame of frames) {
      const batch = frame.detections.map((b) => ({ ...b }));
      expectedDetectionCount += batch.length;
      const before = structuredClone(rows);
      track(rows, batch, frame.t, { maxGapSeconds: 1.8 });
      // Existing observations must remain immutable and no predicted boxes may be appended.
      expect(rows).toEqual(before);
      rows.push(...batch);
    }

    expect(rows.length).toBe(expectedDetectionCount);
    const truth = frames.flatMap((f) => f.truth);
    const metrics = measureTrackingMetrics(rows, truth);
    expect(metrics.idSwitches).toBe(0);
    // Track 2 was intentionally omitted on frame 3, so exactly 1 fragmentation is measured.
    expect(metrics.fragmentations).toBe(1);
    expect(metrics.missedCount).toBe(1);
    expect(metrics.falsePositiveCount).toBe(0);
  });

  it("recovers low-confidence detections in Stage 2 while suppressing duplicate hijacks", () => {
    const frames = buildLowConfidenceAndDuplicateFixture();
    const tracked = runSequence(frames);
    const truth = frames.flatMap((f) => f.truth);

    const metrics = measureTrackingMetrics(tracked, truth);
    expect(metrics.idSwitches).toBe(0);
    expect(metrics.fragmentations).toBe(0);
    expect(metrics.matchedCount).toBe(truth.length);
    // The injected duplicate detection on frame 2 becomes an unmatched extra detection (1 FP),
    // never stealing Track 1 or Track 2.
    expect(metrics.falsePositiveCount).toBe(1);
  });

  it("prevents a low-score duplicate of a matched detection from hijacking an occluded neighbor", () => {
    const rows: Box[] = [
      makeBox(100, 80, 0, { id: 1, w: 24, h: 14, score: 0.9 }),
      makeBox(118, 80, 0, { id: 2, w: 24, h: 14, score: 0.9 }),
    ];
    // At t=0.1, Track 1 is detected strongly and has a slightly shifted low-score duplicate;
    // Track 2 is absent (occluded). The duplicate must NOT hijack Track 2.
    const batch: Box[] = [
      makeBox(101, 80, 0.1, { score: 0.92 }),
      makeBox(103, 80, 0.1, { score: 0.3 }),
    ];
    track(rows, batch, 0.1);
    expect(batch[0].id).toBe(1);
    expect(batch[1].id).not.toBe(2);
    expect(batch[1].id).toBe(3);
  });

  it("starts a new identity on re-entry after exceeding maxGapSeconds", () => {
    const rows: Box[] = [
      makeBox(40, 60, 0, { id: 1, score: 0.9 }),
      makeBox(50, 60, 0.1, { id: 1, score: 0.9 }),
    ];
    // Re-appears 1.2 s later (exceeds default 0.6 s gap policy) -> new track ID.
    const reEntryDefault = [makeBox(60, 60, 1.3, { score: 0.9 })];
    track(rows, reEntryDefault, 1.3);
    expect(reEntryDefault[0].id).toBe(2);

    // With a wider configured gap policy (1.5 s), a stationary/slow re-entry links.
    const rowsSlow: Box[] = [
      makeBox(40, 60, 0, { id: 1, score: 0.9 }),
      makeBox(41, 60, 0.1, { id: 1, score: 0.9 }),
    ];
    const reEntryConfigured = [makeBox(52, 60, 1.3, { score: 0.9 })];
    track(rowsSlow, reEntryConfigured, 1.3, { maxGapSeconds: 1.5 });
    expect(reEntryConfigured[0].id).toBe(1);
  });

  it("ignores ultra-low confidence noise below lowScoreThreshold during Stage 2", () => {
    const rows: Box[] = [makeBox(50, 50, 0, { id: 1, score: 0.9 })];
    const batch: Box[] = [makeBox(51, 50, 0.1, { score: 0.05 })];
    track(rows, batch, 0.1, { lowScoreThreshold: 0.15 });
    expect(batch[0].id).toBe(2);
  });

  it("accurately counts ID switches and fragmentations on degraded output", () => {
    const truth: Box[] = [
      makeBox(10, 10, 0.0, { id: 1 }),
      makeBox(20, 10, 0.1, { id: 1 }),
      makeBox(30, 10, 0.2, { id: 1 }),
      makeBox(40, 10, 0.3, { id: 1 }),
      makeBox(50, 10, 0.4, { id: 1 }),
    ];
    // Missed at t=0.2 (1 fragmentation), and switched from ID 7 -> ID 9 at t=0.3 (1 ID switch).
    const tracked: Box[] = [
      makeBox(10, 10, 0.0, { id: 7 }),
      makeBox(20, 10, 0.1, { id: 7 }),
      makeBox(40, 10, 0.3, { id: 9 }),
      makeBox(50, 10, 0.4, { id: 9 }),
    ];
    const metrics = measureTrackingMetrics(tracked, truth);
    expect(metrics.matchedCount).toBe(4);
    expect(metrics.missedCount).toBe(1);
    expect(metrics.falsePositiveCount).toBe(0);
    expect(metrics.idSwitches).toBe(1);
    expect(metrics.fragmentations).toBe(1);
    expect(metrics.mota).toBeCloseTo(1 - (1 + 0 + 1) / 5, 8);
  });
});

describe("03 · Immutable audited track lifecycle, undo/redo and replay", () => {
  const seedRows: Box[] = [
    makeBox(10, 20, 0.0, { id: 1, label: "car", score: 0.9 }),
    makeBox(20, 20, 0.1, { id: 1, label: "car", score: 0.91 }),
    makeBox(30, 20, 0.2, { id: 1, label: "car", score: 0.89 }),
    makeBox(40, 20, 0.3, { id: 1, label: "car", score: 0.9 }),
    makeBox(100, 50, 0.0, { id: 2, label: "bus", score: 0.85 }),
    makeBox(105, 50, 0.1, { id: 2, label: "bus", score: 0.86 }),
  ];

  it("supports split, compatible merge, rename, exclude, add and correct with full undo/redo and audit replay", () => {
    const rawBefore = structuredClone(seedRows);
    let ledger = createTrackLedger(seedRows);

    // 1. Split track 1 at t=0.2 -> creates track 3 for t >= 0.2
    ledger = applyTrackOperation(
      ledger,
      { type: "split", trackId: 1, splitTime: 0.2 },
      "2026-12-27T00:00:01.000Z",
    );
    expect(getActiveBoxes(ledger).filter((b) => b.id === 1)).toHaveLength(2);
    expect(getActiveBoxes(ledger).filter((b) => b.id === 3)).toHaveLength(2);

    // 2. Rename track 1
    ledger = applyTrackOperation(
      ledger,
      { type: "rename", trackId: 1, name: "Eastbound Sedan" },
      "2026-12-27T00:00:02.000Z",
    );
    expect(ledger.trackNames[1]).toBe("Eastbound Sedan");

    // 3. Compatible merge: track 3 back into track 1 (non-overlapping timestamps, same label)
    expect(canMergeTracks(ledger, 3, 1).compatible).toBe(true);
    ledger = applyTrackOperation(
      ledger,
      { type: "merge", sourceTrackId: 3, targetTrackId: 1 },
      "2026-12-27T00:00:03.000Z",
    );
    expect(getActiveBoxes(ledger).filter((b) => b.id === 1)).toHaveLength(4);
    expect(getActiveBoxes(ledger).filter((b) => b.id === 3)).toHaveLength(0);

    // 4. Correct observation at t=0.1 on track 1 (preserves original immutable snapshot)
    ledger = applyTrackOperation(
      ledger,
      { type: "correct", trackId: 1, t: 0.1, patch: { x: 22, y: 21 } },
      "2026-12-27T00:00:04.000Z",
    );
    const correctedObs = ledger.observations.find(
      (o) => o.id === 1 && o.t === 0.1,
    );
    expect(correctedObs?.provenance).toBe("corrected");
    expect(correctedObs?.x).toBe(22);
    expect(correctedObs?.original?.x).toBe(20);

    // 5. Add a manual observation at t=0.4 on track 1
    ledger = applyTrackOperation(
      ledger,
      {
        type: "add",
        box: makeBox(50, 20, 0.4, { id: 1, label: "car" }),
      },
      "2026-12-27T00:00:05.000Z",
    );
    const addedObs = ledger.observations.find((o) => o.id === 1 && o.t === 0.4);
    expect(addedObs?.provenance).toBe("manual");

    // 6. Exclude observation at t=0.0 on track 2
    ledger = applyTrackOperation(
      ledger,
      { type: "exclude", trackId: 2, t: 0.0 },
      "2026-12-27T00:00:06.000Z",
    );
    expect(getActiveBoxes(ledger).filter((b) => b.id === 2)).toHaveLength(1);
    expect(
      ledger.observations.filter((o) => o.id === 2 && o.excluded),
    ).toHaveLength(1);

    // Verify original input array was never mutated
    expect(seedRows).toEqual(rawBefore);
    expect(ledger.operations).toHaveLength(6);

    // Verify deterministic audit replay from immutable base rows + audit log
    const replayed = replayTrackAudit(seedRows, ledger.operations);
    expect(replayed.observations).toEqual(ledger.observations);
    expect(replayed.trackNames).toEqual(ledger.trackNames);
    expect(getActiveBoxes(replayed)).toEqual(getActiveBoxes(ledger));

    // Verify full undo back to initial state
    let unwound = ledger;
    for (let i = 0; i < 6; i++) {
      unwound = undoTrackOperation(unwound);
    }
    expect(unwound.operations).toHaveLength(0);
    expect(unwound.redoStack).toHaveLength(6);
    expect(getActiveBoxes(unwound)).toEqual(
      createTrackLedger(seedRows).observations.map((o) => ({
        id: o.id,
        t: o.t,
        x: o.x,
        y: o.y,
        w: o.w,
        h: o.h,
        label: o.label,
        score: o.score,
      })),
    );
    expect(unwound.trackNames).toEqual({});

    // Verify full redo restores exact final state
    let redone = unwound;
    for (let i = 0; i < 6; i++) {
      redone = redoTrackOperation(redone);
    }
    expect(redone.observations).toEqual(ledger.observations);
    expect(redone.trackNames).toEqual(ledger.trackNames);
    expect(redone.redoStack).toHaveLength(0);
  });

  it("rejects incompatible merges (overlapping timestamps or mismatched class labels)", () => {
    const ledger = createTrackLedger(seedRows);
    // Track 1 and Track 2 overlap at t=0.0 and t=0.1 AND have different labels ("car" vs "bus")
    const overlapCheck = canMergeTracks(ledger, 2, 1);
    expect(overlapCheck.compatible).toBe(false);
    expect(overlapCheck.reason).toContain("overlap");
    expect(() =>
      applyTrackOperation(ledger, {
        type: "merge",
        sourceTrackId: 2,
        targetTrackId: 1,
      }),
    ).toThrow(TrackOperationError);

    // Non-overlapping timestamps but mismatched labels ("car" vs "bus")
    const nonOverlappingLedger = createTrackLedger([
      makeBox(10, 20, 0.0, { id: 1, label: "car" }),
      makeBox(20, 20, 0.5, { id: 2, label: "bus" }),
    ]);
    const labelCheck = canMergeTracks(nonOverlappingLedger, 2, 1);
    expect(labelCheck.compatible).toBe(false);
    expect(labelCheck.reason).toContain("Incompatible labels");
    expect(() =>
      applyTrackOperation(nonOverlappingLedger, {
        type: "merge",
        sourceTrackId: 2,
        targetTrackId: 1,
      }),
    ).toThrow(TrackOperationError);
  });

  it("renders TrackEditorPanel cleanly with track summaries and lifecycle controls", () => {
    let ledger = createTrackLedger(seedRows);
    ledger = applyTrackOperation(
      ledger,
      { type: "rename", trackId: 1, name: "Lead Car" },
      "2026-12-27T00:00:00.000Z",
    );
    const html = renderToStaticMarkup(
      createElement(TrackEditorPanel, {
        ledger,
        selectedTrackId: 1,
        currentTime: 0.1,
        duration: 6,
        onSelectTrack: () => {},
        onLedgerChange: () => {},
      }),
    );
    expect(html).toContain("Track lifecycle");
    expect(html).toContain("V-01");
    expect(html).toContain("Lead Car");
    expect(html).toContain("Undo (1)");
    expect(html).toContain("Split");
    expect(html).toContain("Merge");
    expect(html).toContain("Exclude sample");
  });
});
