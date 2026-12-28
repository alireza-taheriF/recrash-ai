import { z } from "zod";
import type { Box, Point, Ref } from "../core/math";

export const SESSION_SCHEMA_VERSION = "2.0" as const;

export const BoxSchema = z.object({
  id: z.number().int().positive(),
  t: z.number().finite().nonnegative(),
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().finite().nonnegative(),
  h: z.number().finite().nonnegative(),
  label: z.string(),
  score: z.number().finite().optional(),
});

const trackId = z.number().int().positive();
const observationId = z.string().max(80).optional();
const time = z.number().finite().nonnegative();
const editTarget = { trackId, observationId, t: time.optional() };
const auditEntry = z.object({
  seq: trackId,
  timestampIso: z.iso.datetime(),
  summary: z.string().max(1024),
  operation: z.discriminatedUnion("type", [
    z.object({ type: z.literal("rename"), trackId, name: z.string().max(100) }),
    z.object({ type: z.literal("split"), trackId, splitTime: time }),
    z.object({
      type: z.literal("merge"),
      sourceTrackId: trackId,
      targetTrackId: trackId,
    }),
    z.object({
      type: z.literal("exclude"),
      ...editTarget,
      excludeAll: z.boolean().optional(),
    }),
    z.object({ type: z.literal("add"), box: BoxSchema.omit({ score: true }) }),
    z.object({
      type: z.literal("correct"),
      ...editTarget,
      patch: BoxSchema.omit({ id: true, score: true }).partial(),
    }),
  ]),
});
const trackAudit = z.object({
  // Unsorted detector order defines the observation IDs used by the audit.
  baseRows: z.array(BoxSchema).max(100000),
  operations: z.array(auditEntry).max(500),
  redoStack: z.array(auditEntry).max(500),
});
export type TrackAudit = z.infer<typeof trackAudit>;

export const RefPointSchema = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);

export const SourceIdentitySchema = z.object({
  kind: z.enum(["synthetic", "local"]),
  id: z.string().min(1),
  name: z.string().min(1),
  clipIndex: z.number().int().min(0).nullable(),
  duration: z.number().finite().nonnegative(),
  aspect: z.number().finite().positive(),
  width: z.number().int().nonnegative().optional(),
  height: z.number().int().nonnegative().optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  lastModified: z.number().finite().optional(),
  mimeType: z.string().optional(),
});

export type SourceIdentity = z.infer<typeof SourceIdentitySchema>;

export const TimeSourceSchema = z.enum([
  "initial",
  "seek",
  "playback",
  "analysis",
  "demo",
  "restore",
]);

export type TimeSource = z.infer<typeof TimeSourceSchema>;

export const CanonicalClockSchema = z.object({
  time: z.number().finite().nonnegative(),
  duration: z.number().finite().nonnegative(),
  playing: z.boolean(),
  rate: z.number().finite().positive(),
  sampleHz: z.number().finite().positive(),
  timeSource: TimeSourceSchema,
});

export type CanonicalClock = z.infer<typeof CanonicalClockSchema>;

export const EditRecordSchema = z.object({
  timestamp: z.string(),
  action: z.enum(["add", "replace"]),
  before: BoxSchema.nullable(),
  after: BoxSchema,
  sourceId: z.string(),
});

export type EditRecord = z.infer<typeof EditRecordSchema>;

export const EvidenceProvenanceSchema = z.enum([
  "precomputed",
  "browser-analysis",
  "manual-edit",
  "restored",
  "none",
]);

export type EvidenceProvenance = z.infer<typeof EvidenceProvenanceSchema>;

export const CalibrationDiagnosticsSchema = z.object({
  rmsePx: z.number().finite(),
  residualsPx: z.array(z.number().finite()),
  rmseM: z.number().finite(),
  residualsM: z.array(z.number().finite()),
  condition: z.number().finite(),
});

export type CalibrationDiagnostics = z.infer<
  typeof CalibrationDiagnosticsSchema
>;

export const SimulationConfigSchema = z.object({
  active: z.boolean(),
  mu: z.number().finite().positive(),
  delay: z.number().finite().nonnegative(),
  speed: z.number().finite().nonnegative(),
  originTrackId: z.number().int().positive().nullable(),
  originTime: z.number().finite().nonnegative().nullable(),
});

export type SimulationConfig = z.infer<typeof SimulationConfigSchema>;

export const UncertaintyConfigSchema = z.object({
  noise: z.number().finite().nonnegative(),
  seed: z.number().int(),
  samples: z.number().int().min(10).max(1000),
});

export type UncertaintyConfig = z.infer<typeof UncertaintyConfigSchema>;

export const SelectedObservationSnapshotSchema = z.object({
  id: z.number().int().positive(),
  t: z.number().finite().nonnegative(),
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().finite().nonnegative(),
  h: z.number().finite().nonnegative(),
  label: z.string(),
  score: z.number().finite().optional(),
  X: z.number().finite().nullable(),
  Y: z.number().finite().nullable(),
  speed: z.number().finite().nullable(),
  acc: z.number().finite().nullable(),
  angle: z.number().finite().nullable(),
  unit: z.enum(["m", "px"]),
});

export type SelectedObservationSnapshot = z.infer<
  typeof SelectedObservationSnapshotSchema
>;

export const AnalysisSessionSchema = z.object({
  schemaVersion: z.literal(SESSION_SCHEMA_VERSION),
  source: SourceIdentitySchema,
  clock: CanonicalClockSchema,
  calibration: z.object({
    points: z.array(RefPointSchema),
    unit: z.enum(["m", "px"]),
    coordinateFrame: z.enum(["road-plane-meters", "analysis-pixels"]),
    diagnostics: CalibrationDiagnosticsSchema.nullable(),
  }),
  evidence: z.object({
    rows: z.array(BoxSchema),
    engine: z.string(),
    actualHz: z.number().finite().positive(),
    analysisWidth: z.number().int().positive(),
    smooth: z.boolean(),
    provenance: EvidenceProvenanceSchema,
    message: z.string(),
  }),
  selection: z.object({
    trackId: z.number().int().positive(),
    observation: SelectedObservationSnapshotSchema.nullable(),
  }),
  editHistory: z.array(EditRecordSchema),
  trackAudit: trackAudit.optional(),
  uncertainty: UncertaintyConfigSchema,
  simulation: SimulationConfigSchema,
});

export type AnalysisSession = z.infer<typeof AnalysisSessionSchema>;

export const LegacyReportV1Schema = z.object({
  version: z.string().optional(),
  name: z.string().optional(),
  duration: z.number().finite().nonnegative().optional(),
  rows: z.array(BoxSchema).default([]),
  points: z.array(z.array(z.number().finite())).default([]),
  hz: z.number().finite().positive().default(10),
  history: z.array(z.string()).default([]),
  seed: z.number().int().optional(),
  noise: z.number().finite().nonnegative().optional(),
  samples: z.number().int().min(10).max(1000).optional(),
  time: z.number().finite().nonnegative().optional(),
  id: z.number().int().positive().optional(),
  engine: z.string().default("Restored"),
  message: z.string().optional(),
  smooth: z.boolean().optional(),
});

export const StoredProjectV1Schema = z.object({
  k: z.number().int().min(0),
  source: z.unknown().optional(),
  report: LegacyReportV1Schema,
});

export const StoredProjectV2Schema = z.object({
  schemaVersion: z.literal(SESSION_SCHEMA_VERSION),
  k: z.number().int().min(0),
  source: z.unknown().optional(),
  session: AnalysisSessionSchema,
});

export type StoredProjectV2 = {
  schemaVersion: typeof SESSION_SCHEMA_VERSION;
  k: number;
  source?: File;
  session: AnalysisSession;
};

export type ExportReport = {
  schemaVersion: typeof SESSION_SCHEMA_VERSION;
  version: typeof SESSION_SCHEMA_VERSION;
  session: AnalysisSession;
  // Legacy top-level aliases preserved for downstream compatibility
  name: string;
  duration: number;
  rows: Box[];
  points: Ref;
  calibrationFit: CalibrationDiagnostics | null;
  hz: number;
  history: string[];
  seed: number;
  noise: number;
  samples: number;
  interval: number[];
  time: number;
  timeSource: TimeSource;
  id: number;
  selectedObservation: SelectedObservationSnapshot | null;
  closest: { t: number; d: number } | undefined;
  unit: "m" | "px";
  paths: Point[][];
  engine: string;
  message: string;
  smooth: boolean;
  simulation: {
    origin: Point | undefined;
    delay: number;
    speed: number;
    mu: number;
  } | null;
};
