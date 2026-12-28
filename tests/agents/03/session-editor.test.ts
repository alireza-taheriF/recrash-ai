import { it, expect } from "vitest";
import {
  createLabStore,
  buildAnalysisSession,
  parseAndMigrateProject,
} from "../../../src/app/session";
import {
  applyTrackOperation,
  redoTrackOperation,
  undoTrackOperation,
  type TrackOperation,
} from "../../../src/core/tracking";

const fixture = [1, 0, 2].map((t) => ({
  id: 1,
  t,
  x: 10 + t,
  y: 12,
  w: 8,
  h: 20,
  label: "car",
  score: 0.91,
}));
const setup = () => {
  const store = createLabStore(0, "sample");
  store.getState().applyPrecomputedRows(1, fixture);
  return store.getState;
};
it("replays original observation IDs, edits and redo across session round trips", () => {
  const read = setup();
  const apply = (op: TrackOperation) =>
    read().setLedger(applyTrackOperation(read().ledger, op));
  apply({
    type: "correct",
    trackId: 1,
    observationId: "obs-2",
    patch: { x: 50 },
  });
  expect(read().rows[0].score).toBeUndefined();
  apply({ type: "rename", trackId: 1, name: "Taxi" });
  apply({ type: "split", trackId: 1, splitTime: 1.5 });
  apply({ type: "merge", sourceTrackId: 2, targetTrackId: 1 });
  apply({ type: "exclude", trackId: 1, observationId: "obs-1" });
  apply({
    type: "add",
    box: { id: 1, t: 1, x: 27, y: 28, w: 9, h: 20, label: "car" },
  });
  read().setLedger(undoTrackOperation(read().ledger));
  const saved = JSON.parse(
    JSON.stringify({
      k: 0,
      schemaVersion: "2.0",
      session: buildAnalysisSession(read(), null, undefined),
    }),
  );
  const parsed = parseAndMigrateProject(saved, []);
  if (!parsed.ok) throw new Error(parsed.error);
  const target = setup();
  target().restoreProject(parsed.project);
  expect(target().rows).toEqual(read().rows);
  expect(target().ledger.trackNames[1]).toBe("Taxi");
  expect(target().ledger.operations).toEqual(read().ledger.operations);
  target().setLedger(redoTrackOperation(target().ledger));
  expect(target().rows.map((r) => r.x)).toEqual([50, 27, 12]);
  expect(target().baseRows).toEqual(fixture);
  saved.session.evidence.rows[0].x += 1;
  expect(parseAndMigrateProject(saved, []).ok).toBe(false);
});
it("keeps a second manual ID independent and discards stale ledgers", () => {
  const read = setup();
  read().applyManualObservation(fixture[1], {
    ...fixture[1],
    id: 2,
    label: "manual",
    score: undefined,
  });
  expect(read().rows).toHaveLength(4);
  const old = read().ledger;
  expect(read().applyPrecomputedRows(1, [])).toBe(false);
  read().switchToSynthetic(2, "next");
  expect(() => read().setLedger(old)).toThrow();
  expect(read().ledger.operations).toHaveLength(0);
});
