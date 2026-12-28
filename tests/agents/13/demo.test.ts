import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Box } from "../../../src/core/math";
import {
  AUTOPLAY_TO_FINAL_STAGE_SEC,
  DEMO_STAGES,
  MAX_AUTOPLAY_DURATION_SEC,
  MIN_AUTOPLAY_DURATION_SEC,
  TOTAL_DEMO_DURATION_SEC,
  createInitialDemoState,
  demoReducer,
  getRemainingAutoplaySeconds,
  getStageCommand,
  isTimingWithinTarget,
  resolveDemoKeyAction,
  verifyIdenticalEvidenceAcrossStages,
} from "../../../src/components/demo";

const run0Rows: Box[] = JSON.parse(
  readFileSync(resolve(process.cwd(), "public/run0.json"), "utf8"),
);

describe("Agent 13 · Guided 12-stage demo engine", () => {
  it("defines twelve contiguous stages from source footage to import with 90–120 s timing", () => {
    expect(DEMO_STAGES).toHaveLength(12);
    expect(DEMO_STAGES[0].id).toBe("source-footage");
    expect(DEMO_STAGES[11].id).toBe("import-footage");
    DEMO_STAGES.forEach((stage, index) => {
      expect(stage.index).toBe(index);
      expect(stage.durationSec).toBeGreaterThan(0);
      expect(stage.summary.length).toBeGreaterThan(20);
    });

    expect(AUTOPLAY_TO_FINAL_STAGE_SEC).toBeGreaterThanOrEqual(
      MIN_AUTOPLAY_DURATION_SEC,
    );
    expect(AUTOPLAY_TO_FINAL_STAGE_SEC).toBeLessThanOrEqual(
      MAX_AUTOPLAY_DURATION_SEC,
    );
    expect(TOTAL_DEMO_DURATION_SEC).toBeGreaterThanOrEqual(
      MIN_AUTOPLAY_DURATION_SEC,
    );
    expect(TOTAL_DEMO_DURATION_SEC).toBeLessThanOrEqual(
      MAX_AUTOPLAY_DURATION_SEC,
    );
    expect(isTimingWithinTarget(AUTOPLAY_TO_FINAL_STAGE_SEC)).toBe(true);
  });

  it("times a full automatic presentation from stage 0 to stage 11 and stops cleanly", () => {
    let state = demoReducer(createInitialDemoState(false), {
      type: "START_AUTO",
    });
    expect(state.stage).toBe(0);
    expect(state.auto).toBe(true);

    let elapsedSec = 0;
    let steps = 0;
    while (state.auto && steps < 20) {
      elapsedSec += DEMO_STAGES[state.stage].durationSec;
      state = demoReducer(state, { type: "TICK_ADVANCE" });
      steps++;
    }

    expect(steps).toBe(11);
    expect(state.stage).toBe(11);
    expect(state.auto).toBe(false);
    expect(state.completed).toBe(true);
    expect(elapsedSec).toBeCloseTo(AUTOPLAY_TO_FINAL_STAGE_SEC, 6);
    expect(elapsedSec).toBeGreaterThanOrEqual(90);
    expect(elapsedSec).toBeLessThanOrEqual(120);
  });

  it("supports skipping, manual interruption, resuming, and restart", () => {
    let state = demoReducer(createInitialDemoState(false), {
      type: "START_AUTO",
    });
    state = demoReducer(state, { type: "TICK_ADVANCE" }); // stage 1
    expect(state.stage).toBe(1);
    expect(state.auto).toBe(true);

    // Manual interaction interrupts autoplay
    state = demoReducer(state, { type: "INTERRUPT" });
    expect(state.auto).toBe(false);
    expect(state.interrupted).toBe(true);
    expect(state.interruptedAtStage).toBe(1);

    // Skip directly to stage 6 (speed uncertainty)
    state = demoReducer(state, { type: "JUMP_TO", stage: 6 });
    expect(state.stage).toBe(6);
    expect(state.auto).toBe(false);

    // Resume autoplay from stage 6
    state = demoReducer(state, { type: "RESUME_AUTO" });
    expect(state.stage).toBe(6);
    expect(state.auto).toBe(true);
    expect(state.interrupted).toBe(false);
    expect(getRemainingAutoplaySeconds(state.stage)).toBeCloseTo(
      DEMO_STAGES.slice(6, 11).reduce((s, x) => s + x.durationSec, 0),
      6,
    );

    // Manual Back interrupts again
    state = demoReducer(state, { type: "PREV" });
    expect(state.stage).toBe(5);
    expect(state.auto).toBe(false);
    expect(state.interrupted).toBe(true);

    // Restart returns to stage 0 cleanly
    state = demoReducer(state, { type: "RESTART" });
    expect(state.stage).toBe(0);
    expect(state.auto).toBe(false);
    expect(state.interrupted).toBe(false);
  });

  it("handles keyboard shortcuts while ignoring form inputs", () => {
    expect(resolveDemoKeyAction({ key: "ArrowRight" })).toEqual({
      type: "NEXT",
      manual: true,
    });
    expect(resolveDemoKeyAction({ key: "ArrowLeft" })).toEqual({
      type: "PREV",
    });
    expect(resolveDemoKeyAction({ key: "Home" })).toEqual({
      type: "JUMP_TO",
      stage: 0,
    });
    expect(resolveDemoKeyAction({ key: "End" })).toEqual({
      type: "JUMP_TO",
      stage: 11,
    });
    expect(resolveDemoKeyAction({ key: " " })).toEqual({ type: "TOGGLE_AUTO" });
    expect(resolveDemoKeyAction({ key: "r" })).toEqual({ type: "RESTART" });

    // Must ignore form elements and modifier combinations
    expect(
      resolveDemoKeyAction({ key: "ArrowRight", targetTagName: "INPUT" }),
    ).toBeNull();
    expect(
      resolveDemoKeyAction({ key: " ", targetTagName: "TEXTAREA" }),
    ).toBeNull();
    expect(
      resolveDemoKeyAction({ key: "ArrowLeft", ctrlKey: true }),
    ).toBeNull();
  });

  it("honors prefers-reduced-motion by disabling autoplay and pausing video stage playback", () => {
    let state = demoReducer(createInitialDemoState(false), {
      type: "START_AUTO",
    });
    state = demoReducer(state, { type: "SET_REDUCED_MOTION", value: true });
    expect(state.reducedMotion).toBe(true);
    expect(state.auto).toBe(false);

    const normalCmd = getStageCommand(0, { reducedMotion: false });
    const reducedCmd = getStageCommand(0, { reducedMotion: true });
    expect(normalCmd.playback).toBe("play");
    expect(reducedCmd.playback).toBe("pause");

    // Stage 4 seeks to closest approach; stage 8 sets reaction delay 0.25 s and seeks to 4.0 s
    expect(getStageCommand(4, { closestTimeSec: 3.7 }).seekToSec).toBe(3.7);
    expect(getStageCommand(4, { closestTimeSec: null }).seekToSec).toBe(4.0);
    const compareCmd = getStageCommand(8);
    expect(compareCmd.simulation).toBe("compare");
    expect(compareCmd.simulationDelaySec).toBe(0.25);
    expect(compareCmd.seekToSec).toBe(4.0);
  });

  it("confirms identical underlying engine evidence across all 12 stages without reading synthetic truth", () => {
    const check = verifyIdenticalEvidenceAcrossStages({
      rows: run0Rows,
      actualHz: 10,
      smooth: true,
      trackId: 1,
      noise: 1,
      seed: 42,
      samples: 200,
      delay: 0.8,
      mu: 0.65,
    });

    expect(check.identical).toBe(true);
    expect(check.snapshots).toHaveLength(12);
    expect(check.snapshots[0].observationCount).toBe(run0Rows.length);
    expect(check.snapshots[0].unit).toBe("m");
    expect(check.snapshots[0].trackIds).toEqual([1, 2]);
    expect(check.snapshots[0].closestTimeSec).not.toBeNull();
    expect(check.snapshots[0].uncertaintyInterval).toHaveLength(3);
    expect(check.snapshots[0].brakingStoppingDistanceM).toBeGreaterThan(0);

    // Ensure no demo module references synthetic truth files
    for (const file of ["stages.ts", "controller.ts", "GuidedDemoBar.tsx"]) {
      const src = readFileSync(
        resolve(process.cwd(), "src/components/demo", file),
        "utf8",
      );
      expect(src).not.toMatch(/truth\d*\.json/i);
    }
  });
});
