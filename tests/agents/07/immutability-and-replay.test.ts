import { describe, expect, it } from "vitest";
import {
  createBaselineScenario,
  createEvidenceSnapshot,
  hashEvidence,
  resetScenarioToSnapshot,
  runCounterfactualScenario,
  verifySnapshotIntegrity,
} from "../../../src/core/simulation";
import { makeIntersectionFixture, makeStationaryFixture } from "./fixtures";

describe("07 · Evidence immutability, hashing, deterministic reset & replay", () => {
  it("preserves original observed evidence hash identically before and after simulation changes", () => {
    const rawPaths = makeIntersectionFixture();
    const rawHashBefore = hashEvidence(rawPaths);

    const snapshot = createEvidenceSnapshot({
      paths: rawPaths,
      unit: "m",
      selectedTrackId: 1,
      selectedTimeSec: 0.5,
      maxInterpolationGapSec: 0.155,
      durationSec: 4.0,
    });

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.tracks)).toBe(true);
    expect(Object.isFrozen(snapshot.tracks[0].points)).toBe(true);
    expect(Object.isFrozen(snapshot.selectedState)).toBe(true);

    const baseline = createBaselineScenario(snapshot);
    const modified = {
      ...baseline,
      id: "mod-1",
      name: "Modified all 9 params",
      parameters: {
        ...baseline.parameters,
        startTimeSec: 0.6,
        initialSpeedMps: 14.2,
        brakingTimeSec: 0.7,
        reactionDelaySec: 0.3,
        frictionMu: 0.85,
        decelerationCapMps2: 7.5,
        dimensions: { lengthM: 5.0, widthM: 2.1 },
        initialPositionM: { xM: -14.0, yM: 0.5 },
        headingRad: 0.08,
      },
    };

    const resBase = runCounterfactualScenario(snapshot, baseline);
    const resMod = runCounterfactualScenario(snapshot, modified);

    expect(resBase.evidenceIntact).toBe(true);
    expect(resMod.evidenceIntact).toBe(true);
    expect(resBase.evidenceHashBeforeSha256).toBe(
      resBase.evidenceHashAfterSha256,
    );
    expect(resMod.evidenceHashBeforeSha256).toBe(
      resBase.evidenceHashBeforeSha256,
    );

    // Caller's original array must also be completely untouched.
    const rawHashAfter = hashEvidence(rawPaths);
    expect(rawHashAfter).toBe(rawHashBefore);
    expect(verifySnapshotIntegrity(snapshot).intact).toBe(true);
  });

  it("resets and replays deterministically with identical hashes and trajectories", () => {
    const snapshot = createEvidenceSnapshot({
      paths: makeIntersectionFixture(),
      unit: "m",
      selectedTrackId: 1,
      selectedTimeSec: 0.5,
      maxInterpolationGapSec: 0.155,
      durationSec: 4.0,
    });

    const initial = createBaselineScenario(snapshot);
    const firstRun = runCounterfactualScenario(snapshot, initial);

    // Mutate to a different scenario and run it.
    const altered = {
      ...initial,
      id: "altered",
      parameters: {
        ...initial.parameters,
        initialSpeedMps: 6.5,
        frictionMu: 0.3,
        reactionDelaySec: 1.4,
      },
    };
    const alteredRun = runCounterfactualScenario(snapshot, altered);
    expect(alteredRun.resultHashSha256).not.toBe(firstRun.resultHashSha256);

    // Reset back to snapshot and replay.
    const reset = resetScenarioToSnapshot(snapshot);
    const replayRun = runCounterfactualScenario(snapshot, reset);

    expect(replayRun.resultHashSha256).toBe(firstRun.resultHashSha256);
    expect(replayRun.analytic).toEqual(firstRun.analytic);
    expect(replayRun.numericalComparison).toEqual(firstRun.numericalComparison);
    expect(replayRun.samples).toEqual(firstRun.samples);
    expect(replayRun.interactions).toEqual(firstRun.interactions);
  });

  it("rejects negative cases: pixel-space tracks, missing track ID, and out-of-range snapshot time", () => {
    const paths = makeStationaryFixture();

    expect(() =>
      createEvidenceSnapshot({
        paths,
        unit: "px",
        selectedTrackId: 1,
        selectedTimeSec: 0.5,
        maxInterpolationGapSec: 0.155,
      }),
    ).toThrow(/meters/i);

    expect(() =>
      createEvidenceSnapshot({
        paths,
        unit: "m",
        selectedTrackId: 99,
        selectedTimeSec: 0.5,
        maxInterpolationGapSec: 0.155,
      }),
    ).toThrow(/not found/i);

    expect(() =>
      createEvidenceSnapshot({
        paths,
        unit: "m",
        selectedTrackId: 1,
        selectedTimeSec: 10.0,
        maxInterpolationGapSec: 0.155,
        timeMatchToleranceSec: 0.1,
      }),
    ).toThrow(/No observed state/i);
  });
});
