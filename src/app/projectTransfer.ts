import { AnalysisSessionSchema, type SourceIdentity } from "../types/session";

// Imported sessions contain measurements only. Never substitute a different clip.
export function readSession(input: unknown, source: SourceIdentity) {
  const s = AnalysisSessionSchema.parse(input);
  if (
    s.source.id !== source.id ||
    s.source.kind !== source.kind ||
    Math.abs(s.source.duration - source.duration) > 0.001 ||
    s.source.width !== source.width ||
    s.source.height !== source.height ||
    s.source.aspect !== source.aspect
  )
    throw Error("Open the corresponding video before importing its report.");
  if (
    s.evidence.rows.length > 10000 ||
    s.calibration.points.length > 128 ||
    s.evidence.actualHz > 30 ||
    s.evidence.actualHz < 1 ||
    ![320, 480, 960].includes(s.evidence.analysisWidth) ||
    s.clock.time > source.duration ||
    s.clock.duration !== source.duration ||
    s.uncertainty.noise > 100 ||
    s.editHistory.length > 500 ||
    s.evidence.rows.some(
      (b) =>
        b.t > source.duration + 0.001 ||
        b.w <= 0 ||
        b.h <= 0 ||
        Math.max(Math.abs(b.x), Math.abs(b.y), b.w, b.h) > 10000,
    ) ||
    new Set(s.evidence.rows.map((b) => b.id)).size > 500
  )
    throw Error("Invalid or oversized project.");
  const a = s.trackAudit;
  if (
    a &&
    a.baseRows.length * (a.operations.length + a.redoStack.length) > 200000
  )
    throw Error("Track audit too large for interactive replay.");
  return {
    ...s,
    source,
    clock: { ...s.clock, rate: 1, playing: false },
    evidence: {
      ...s.evidence,
      engine: "Imported · unverified",
      provenance: "restored" as const,
    },
  };
}
