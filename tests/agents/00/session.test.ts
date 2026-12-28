import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  type Box,
  calibrate,
  mc,
  path,
  refs,
  selectCurrentObservations,
  selectTrackObservation,
} from "../../../src/core/math";
import {
  buildAnalysisSession,
  buildExportReport,
  createLabStore,
  formatTracksCsv,
  parseAndMigrateProject,
} from "../../../src/app/session";
import { SESSION_SCHEMA_VERSION } from "../../../src/types/session";

const clipNames = [
  "Intersection collision",
  "Rear-end collision",
  "Lane-change sideswipe",
];

const sampleBoxes: Box[] = [
  { id: 1, t: 0.0, x: 100, y: 120, w: 30, h: 20, label: "blue" },
  { id: 1, t: 0.1, x: 110, y: 122, w: 30, h: 20, label: "blue" },
  { id: 1, t: 0.2, x: 120, y: 124, w: 30, h: 20, label: "blue" },
  { id: 2, t: 0.0, x: 260, y: 180, w: 28, h: 18, label: "red" },
  { id: 2, t: 0.1, x: 252, y: 175, w: 28, h: 18, label: "red" },
  { id: 2, t: 0.2, x: 244, y: 170, w: 28, h: 18, label: "red" },
];

describe("00 · Versioned analysis session & legacy migration", () => {
  it("migrates a legacy v1.0 calibrated project with edit history into v2.0", () => {
    const legacy = {
      k: 0,
      report: {
        version: "1.0",
        name: "Intersection collision",
        duration: 6,
        rows: sampleBoxes,
        points: refs,
        hz: 10,
        history: [
          JSON.stringify({
            before: sampleBoxes[0],
            after: [1, 0.0, 102, 121, 30, 20],
          }),
        ],
        seed: 99,
        noise: 1.5,
        samples: 150,
        time: 0.2,
        id: 2,
        engine: "Color",
        message: "Color · 6 detections",
        smooth: false,
      },
    };

    const result = parseAndMigrateProject(legacy, clipNames);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.migratedFrom).toBe("1.0");
    expect(result.project.schemaVersion).toBe(SESSION_SCHEMA_VERSION);
    expect(result.project.session.source.kind).toBe("synthetic");
    expect(result.project.session.source.id).toBe("synthetic:0");
    expect(result.project.session.calibration.unit).toBe("m");
    expect(result.project.session.calibration.coordinateFrame).toBe(
      "road-plane-meters",
    );
    expect(result.project.session.calibration.diagnostics).not.toBeNull();
    expect(result.project.session.clock.time).toBe(0.2);
    expect(result.project.session.clock.timeSource).toBe("restore");
    expect(result.project.session.selection.trackId).toBe(2);
    expect(result.project.session.evidence.rows).toHaveLength(6);
    expect(result.project.session.editHistory).toHaveLength(1);
    expect(result.project.session.editHistory[0].action).toBe("replace");
    expect(result.project.session.editHistory[0].after.x).toBe(102);
    expect(result.project.session.uncertainty).toEqual({
      noise: 1.5,
      seed: 99,
      samples: 150,
    });
  });

  it("keeps uncalibrated legacy projects in pixel space without fabricating meters", () => {
    const legacyUncalibrated = {
      k: 1,
      report: {
        version: "1.0",
        rows: sampleBoxes.slice(0, 2),
        points: [],
        hz: 10,
        history: [],
        engine: "YOLOX",
      },
    };

    const result = parseAndMigrateProject(legacyUncalibrated, clipNames);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.project.session.calibration.unit).toBe("px");
    expect(result.project.session.calibration.coordinateFrame).toBe(
      "analysis-pixels",
    );
    expect(result.project.session.calibration.diagnostics).toBeNull();
  });

  it("rejects malformed or corrupted stored project payloads", () => {
    expect(parseAndMigrateProject(null, clipNames).ok).toBe(false);
    expect(parseAndMigrateProject({ k: "bad", report: {} }, clipNames).ok).toBe(
      false,
    );
    expect(
      parseAndMigrateProject(
        {
          schemaVersion: "2.0",
          k: 0,
          session: { schemaVersion: "2.0" },
        },
        clipNames,
      ).ok,
    ).toBe(false);
  });
});

describe("00 · Source switching & stale-state isolation", () => {

  it("restores the color detector for a precomputed synthetic session", () => {
    const store = createLabStore(0, clipNames[0]);
    const session = buildAnalysisSession(store.getState(), null, undefined);
    expect(session.evidence.engine).toBe("Precomputed color");

    store.getState().setMode("YOLOX");
    store.getState().restoreProject({ schemaVersion: SESSION_SCHEMA_VERSION, k: 0, session });
    expect(store.getState().mode).toBe("Color");
  });

  it("resets state atomically and rejects stale async results when switching sources", () => {
    const store = createLabStore(0, clipNames[0]);
    const initialToken = store.getState().sourceToken;

    expect(store.getState().applyPrecomputedRows(initialToken, sampleBoxes)).toBe(
      true,
    );
    store.getState().selectTrack(2);
    store.getState().applyManualObservation(sampleBoxes[3], {
      id: 2,
      t: 0.0,
      x: 261,
      y: 181,
      w: 28,
      h: 18,
      label: "manual",
    });

    const projector = calibrate(store.getState().points);
    const paths = [
      path(
        store.getState().rows.filter((r) => r.id === 2),
        projector,
        0.155,
        true,
      ),
    ];
    store.getState().startSimulation(paths[0][1]);
    expect(store.getState().simActive).toBe(true);
    expect(store.getState().editHistory).toHaveLength(1);

    // Switch to a local file while prior synthetic work exists
    const fakeFile = {
      name: "dashcam.mp4",
      size: 123456,
      lastModified: 1700000000000,
      type: "video/mp4",
    } as File;
    const localToken = store.getState().switchToLocalFile(fakeFile);

    expect(localToken).toBeGreaterThan(initialToken);
    expect(store.getState().source.kind).toBe("local");
    expect(store.getState().source.name).toBe("dashcam.mp4");
    expect(store.getState().rows).toEqual([]);
    expect(store.getState().points).toEqual([]);
    expect(store.getState().editHistory).toEqual([]);
    expect(store.getState().simActive).toBe(false);
    expect(store.getState().simOrigin).toBeUndefined();
    expect(store.getState().selectedTrackId).toBe(1);
    expect(store.getState().clock.time).toBe(0);

    // Stale async response from the earlier synthetic source must be ignored
    expect(store.getState().applyPrecomputedRows(initialToken, sampleBoxes)).toBe(
      false,
    );
    expect(
      store
        .getState()
        .applyAnalysisResult(initialToken, sampleBoxes, 10, "Color", 480),
    ).toBe(false);
    expect(store.getState().rows).toEqual([]);

    // Switch back to another synthetic clip
    const nextSyntheticToken = store
      .getState()
      .switchToSynthetic(2, clipNames[2]);
    expect(nextSyntheticToken).toBeGreaterThan(localToken);
    expect(store.getState().source.id).toBe("synthetic:2");
    expect(store.getState().points).toHaveLength(4);
    expect(store.getState().clock.time).toBe(2.6);
  });
});

describe("00 · Canonical clock, selection, and export consistency", () => {
  it("seeks, selects, and exports the exact same observation across JSON and CSV", () => {
    const store = createLabStore(0, clipNames[0]);
    const token = store.getState().sourceToken;
    store.getState().setMetadata(6, 480, 270);
    store.getState().applyPrecomputedRows(token, sampleBoxes);

    // Seek to 0.1 s and select track 2
    store.getState().seekClock(0.1, "seek");
    store.getState().selectTrack(2);

    const state = store.getState();
    const projector = calibrate(state.points);
    const gap = 1.55 / state.actualHz;
    const paths = [1, 2].map((id) =>
      path(
        state.rows.filter((r) => r.id === id),
        projector,
        gap,
        state.smooth,
      ),
    );
    const current = selectCurrentObservations(
      paths,
      state.clock.time,
      state.actualHz,
    );
    const selected = selectTrackObservation(current, state.selectedTrackId);
    expect(selected).toBeDefined();
    expect(selected!.id).toBe(2);
    expect(selected!.t).toBe(0.1);

    const report = buildExportReport(
      state,
      projector,
      paths,
      selected,
      undefined,
      [],
    );
    expect(report.schemaVersion).toBe(SESSION_SCHEMA_VERSION);
    expect(report.time).toBe(0.1);
    expect(report.timeSource).toBe("seek");
    expect(report.id).toBe(2);
    expect(report.selectedObservation).not.toBeNull();
    expect(report.selectedObservation!.id).toBe(selected!.id);
    expect(report.selectedObservation!.t).toBe(selected!.t);
    expect(report.selectedObservation!.X).toBeCloseTo(selected!.X, 10);
    expect(report.selectedObservation!.Y).toBeCloseTo(selected!.Y, 10);
    expect(report.selectedObservation!.speed).toBeCloseTo(selected!.speed, 10);
    expect(report.selectedObservation!.unit).toBe("m");

    // Verify CSV contains the exact same observation row and preserves row count
    const csv = formatTracksCsv(paths, "m");
    const lines = csv.trim().split("\n");
    expect(lines.length).toBe(sampleBoxes.length + 1);
    const matchingCsvRow = lines.find((line) => line.startsWith("2,0.1,"));
    expect(matchingCsvRow).toBeDefined();
    const cols = matchingCsvRow!.split(",");
    expect(Number(cols[2])).toBeCloseTo(selected!.X, 10);
    expect(Number(cols[3])).toBeCloseTo(selected!.Y, 10);
    expect(Number(cols[4])).toBeCloseTo(selected!.speed, 10);
    expect(cols[5]).toBe("m");
  });

  it("preserves unavailable derivatives as NaN / null / empty CSV cell across gaps and zero dt", () => {
    const gappedRows: Box[] = [
      { id: 1, t: 0.0, x: 10, y: 20, w: 10, h: 10, label: "car" },
      { id: 1, t: 0.0, x: 15, y: 20, w: 10, h: 10, label: "car" }, // zero dt
      { id: 1, t: 5.0, x: 90, y: 20, w: 10, h: 10, label: "car" }, // isolated across gap
    ];
    const pts = path(gappedRows, null, 0.2, false);
    expect(pts[0].speed).toBeNaN();
    expect(pts[0].acc).toBeNaN();
    expect(pts[2].speed).toBeNaN();

    const csv = formatTracksCsv([pts], "px");
    const lastRow = csv.trim().split("\n").at(-1)!.split(",");
    expect(lastRow[4]).toBe("");
    expect(lastRow[5]).toBe("px");
  });

  it("keeps seeded uncertainty repeatable and preserves truth isolation in session modules", () => {
    const frozen = Object.freeze(sampleBoxes.slice(0, 3).map((b) => Object.freeze({ ...b })));
    const a = mc(frozen, refs, 0.155, 1, 1, 42, 100, true);
    const b = mc(frozen, refs, 0.155, 1, 1, 42, 100, true);
    expect(a).toEqual(b);

    for (const file of [
      "src/App.tsx",
      "src/app/session.ts",
      "src/types/session.ts",
      "src/core/math.ts",
    ]) {
      expect(readFileSync(file, "utf8")).not.toContain("truth");
    }
  });
});
