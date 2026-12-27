import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { calibrate, path as buildPath, refs, type Box } from "../../../src/core/math";
import {
  buildDefaultThumbnails,
  buildGapAwareSpeedSegments,
  buildTimelineMarkers,
  canRedo,
  canUndo,
  clampSplitPercent,
  createHistory,
  currentHistoryEntry,
  detectTrackGaps,
  formatAccessibleMetric,
  formatSeconds,
  jumpHistory,
  pushHistory,
  redoHistory,
  resolveWorkspaceShortcut,
  undoHistory,
  WORKSPACE_SHORTCUTS,
} from "../../../src/components/workspace";
import { BRAND_NAV_ITEMS, RESEARCHER_PROFILE } from "../../../src/components/brand";

const sampleRows: Box[] = [
  { id: 1, t: 0.0, x: 100, y: 120, w: 28, h: 18, label: "blue" },
  { id: 1, t: 0.1, x: 112, y: 124, w: 28, h: 18, label: "blue" },
  { id: 1, t: 0.2, x: 124, y: 128, w: 28, h: 18, label: "blue" },
  // Explicit 0.6s gap (> 0.155s threshold)
  { id: 1, t: 0.8, x: 196, y: 152, w: 28, h: 18, label: "blue" },
  { id: 1, t: 0.9, x: 208, y: 156, w: 28, h: 18, label: "manual" },
];

describe("Agent 09 · Immutable Undo/Redo History", () => {
  it("supports push, undo, redo, jump, branch truncation, and immutability", () => {
    const initialRows: Box[] = [{ ...sampleRows[0] }];
    const h0 = createHistory({ rows: initialRows, selectedTrackId: 1 });
    expect(canUndo(h0)).toBe(false);
    expect(canRedo(h0)).toBe(false);

    // Mutating caller array must not affect recorded snapshot
    initialRows.push({ ...sampleRows[1] });
    expect(currentHistoryEntry(h0)?.state.rows.length).toBe(1);

    const h1 = pushHistory(
      h0,
      { rows: sampleRows.slice(0, 2), selectedTrackId: 1 },
      {
        label: "Add observation",
        detail: "Added V-01 at 0.10 s",
        category: "manual-edit",
        provenance: "Manual edit",
      },
    );
    expect(canUndo(h1)).toBe(true);
    expect(canRedo(h1)).toBe(false);
    expect(h1.cursor).toBe(1);

    const h2 = pushHistory(
      h1,
      { rows: sampleRows.slice(0, 3), selectedTrackId: 2 },
      {
        label: "Select V-02",
        detail: "Switched track and added sample",
        category: "manual-edit",
        provenance: "Manual edit",
      },
    );
    expect(h2.entries.length).toBe(3);

    const hUndo = undoHistory(h2);
    expect(hUndo.cursor).toBe(1);
    expect(canRedo(hUndo)).toBe(true);
    expect(currentHistoryEntry(hUndo)?.state.rows.length).toBe(2);

    const hRedo = redoHistory(hUndo);
    expect(hRedo.cursor).toBe(2);
    expect(canRedo(hRedo)).toBe(false);

    // Pushing after undo truncates future branch
    const hBranch = pushHistory(
      hUndo,
      { rows: sampleRows.slice(0, 4), selectedTrackId: 1 },
      {
        label: "Alternative edit",
        detail: "Branched from step 2",
        category: "manual-edit",
        provenance: "Manual edit",
      },
    );
    expect(hBranch.entries.length).toBe(3);
    expect(canRedo(hBranch)).toBe(false);
    expect(currentHistoryEntry(hBranch)?.label).toBe("Alternative edit");

    // Jump to step 0 and reject invalid indices
    const hJump = jumpHistory(hBranch, 0);
    expect(hJump.cursor).toBe(0);
    expect(jumpHistory(hJump, -1)).toBe(hJump);
    expect(jumpHistory(hJump, 99)).toBe(hJump);
  });
});

describe("Agent 09 · Timeline Gaps, Speed Chart & Markers", () => {
  it("detects explicit observation gaps and never bridges across gaps in speed segments", () => {
    const project = calibrate(refs);
    const track = buildPath(sampleRows, project, 0.155, true);
    const gaps = detectTrackGaps(track, 0.155);

    expect(gaps.length).toBe(1);
    expect(gaps[0].trackId).toBe(1);
    expect(gaps[0].start).toBeCloseTo(0.2, 6);
    expect(gaps[0].end).toBeCloseTo(0.8, 6);
    expect(gaps[0].duration).toBeCloseTo(0.6, 6);

    const segments = buildGapAwareSpeedSegments(track, 2.0, 0.155, 20, 640, 104);
    expect(segments.length).toBe(2);
    expect(segments[0].points.map((p) => p.t)).toEqual([0.0, 0.1, 0.2]);
    expect(segments[1].points.map((p) => p.t)).toEqual([0.8, 0.9]);
  });

  it("generates sorted event markers, thumbnails, and explicit Unavailable values", () => {
    const project = calibrate(refs);
    const track = buildPath(sampleRows, project, 0.155, true);
    const gaps = detectTrackGaps(track, 0.155);
    const manualEdits = track.filter((p) => p.label === "manual");

    const markers = buildTimelineMarkers({
      duration: 6,
      unit: "m",
      closest: { t: 3.4, d: 1.25 },
      simulationOriginTime: 2.5,
      gaps,
      manualEdits,
    });

    expect(markers.map((m) => m.kind)).toEqual([
      "gap-start",
      "manual-edit",
      "simulation-origin",
      "closest-approach",
    ]);
    expect(markers.every((m) => m.time >= 0 && m.time <= 6)).toBe(true);

    const thumbs = buildDefaultThumbnails(6, 6);
    expect(thumbs.length).toBe(6);
    expect(thumbs[0].time).toBe(0);
    expect(thumbs[5].time).toBe(6);

    expect(formatAccessibleMetric(NaN, "m/s")).toBe("Unavailable");
    expect(formatAccessibleMetric(undefined, "m")).toBe("Unavailable");
    expect(formatAccessibleMetric(12.345, "m/s", 2)).toBe("12.35 m/s");
    expect(formatSeconds(NaN)).toBe("Unavailable");
    expect(formatSeconds(2.6, 3)).toBe("2.600 s");
  });
});

describe("Agent 09 · Keyboard Navigation & Split Clamping", () => {
  it("resolves workspace shortcuts and ignores editable form targets", () => {
    expect(resolveWorkspaceShortcut({ key: " " })).toEqual({ type: "toggle-play" });
    expect(resolveWorkspaceShortcut({ key: "ArrowRight" })).toEqual({
      type: "step-forward",
      multiplier: 1,
    });
    expect(resolveWorkspaceShortcut({ key: "ArrowLeft", shiftKey: true })).toEqual({
      type: "step-back",
      multiplier: 5,
    });
    expect(resolveWorkspaceShortcut({ key: "z", ctrlKey: true })).toEqual({
      type: "undo",
    });
    expect(resolveWorkspaceShortcut({ key: "z", metaKey: true, shiftKey: true })).toEqual({
      type: "redo",
    });
    expect(resolveWorkspaceShortcut({ key: "y", ctrlKey: true })).toEqual({
      type: "redo",
    });
    expect(resolveWorkspaceShortcut({ key: "]" })).toEqual({ type: "next-track" });
    expect(resolveWorkspaceShortcut({ key: "[" })).toEqual({ type: "prev-track" });
    expect(resolveWorkspaceShortcut({ key: "?" })).toEqual({
      type: "toggle-shortcuts",
    });
    expect(resolveWorkspaceShortcut({ key: "Escape" })).toEqual({
      type: "close-dialog",
    });

    // Must not hijack typing in inputs/selects or arrow keys on split separator
    expect(
      resolveWorkspaceShortcut({ key: " ", targetTagName: "INPUT" }),
    ).toBeNull();
    expect(
      resolveWorkspaceShortcut({ key: "g", targetTagName: "SELECT" }),
    ).toBeNull();
    expect(
      resolveWorkspaceShortcut({ key: "ArrowLeft", targetRole: "separator" }),
    ).toBeNull();
    expect(WORKSPACE_SHORTCUTS.length).toBeGreaterThanOrEqual(10);
  });

  it("clamps split percentages safely", () => {
    expect(clampSplitPercent(10)).toBe(25);
    expect(clampSplitPercent(90)).toBe(75);
    expect(clampSplitPercent(48.6)).toBe(49);
    expect(clampSplitPercent(NaN)).toBe(50);
  });
});

describe("Agent 09 · Brand Preservation & Icons", () => {
  it("preserves navigation routes, researcher profile, and SVG brand icons", () => {
    expect(BRAND_NAV_ITEMS.map((i) => i.href)).toEqual([
      "/",
      "/examples",
      "/validation",
      "/methodology",
      "/research",
      "/about",
    ]);
    expect(RESEARCHER_PROFILE.name).toBe("Alireza Taheri");
    expect(RESEARCHER_PROFILE.institution).toBe("Shahrood University of Technology");
    expect(RESEARCHER_PROFILE.summary).toContain("transportation safety");

    const markPath = path.resolve("public/icons/recrash-mark.svg");
    const badgePath = path.resolve("public/icons/recrash-badge.svg");
    expect(fs.existsSync(markPath)).toBe(true);
    expect(fs.existsSync(badgePath)).toBe(true);
    expect(fs.readFileSync(markPath, "utf8")).toContain("<svg");
  });
});
