import {
  type TrackLedgerState,
  applyTrackOperation,
  createTrackLedger,
  getActiveBoxes,
} from "../core/tracking";
import { createStore } from "zustand/vanilla";
import {
  type Box,
  type Point,
  type Projector,
  type Ref,
  calibrate,
  refs,
} from "../core/math";
import {
  type AnalysisSession,
  type CanonicalClock,
  type EditRecord,
  type EvidenceProvenance,
  type ExportReport,
  type SelectedObservationSnapshot,
  SESSION_SCHEMA_VERSION,
  type SourceIdentity,
  StoredProjectV1Schema,
  StoredProjectV2Schema,
  type StoredProjectV2,
  type TimeSource,
  type UncertaintyConfig,
} from "../types/session";

export function makeSyntheticSource(
  clipIndex: number,
  name: string,
  duration = 6,
  aspect = 16 / 9,
): SourceIdentity {
  return {
    kind: "synthetic",
    id: `synthetic:${clipIndex}`,
    name,
    clipIndex,
    duration,
    aspect,
  };
}

export function makeLocalSource(
  file: Pick<File, "name" | "size" | "lastModified" | "type">,
  duration = 0,
  aspect = 16 / 9,
): SourceIdentity {
  return {
    kind: "local",
    id: `local:${file.name}:${file.size}:${file.lastModified}`,
    name: file.name,
    clipIndex: null,
    duration,
    aspect,
    sizeBytes: file.size,
    lastModified: file.lastModified,
    mimeType: file.type || undefined,
  };
}

export function snapshotObservation(
  pt: Point | undefined,
  unit: "m" | "px",
): SelectedObservationSnapshot | null {
  if (!pt) return null;
  const finiteOrNull = (n: number) => (Number.isFinite(n) ? n : null);
  return {
    id: pt.id,
    t: pt.t,
    x: pt.x,
    y: pt.y,
    w: pt.w,
    h: pt.h,
    label: pt.label,
    score: pt.score,
    X: finiteOrNull(pt.X),
    Y: finiteOrNull(pt.Y),
    speed: finiteOrNull(pt.speed),
    acc: finiteOrNull(pt.acc),
    angle: finiteOrNull(pt.angle),
    unit,
  };
}

function normalizePoints(
  points: number[][],
): [number, number, number, number][] {
  return points
    .filter((p) => p.length === 4 && p.every(Number.isFinite))
    .map(([u, v, X, Y]) => [u, v, X, Y]);
}

function migrateLegacyHistory(
  entries: string[],
  sourceId: string,
): EditRecord[] {
  const records: EditRecord[] = [];
  for (const raw of entries) {
    try {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        Array.isArray(parsed.after) &&
        parsed.after.length === 6 &&
        parsed.after.every(Number.isFinite)
      ) {
        const [id, t, x, y, w, h] = parsed.after as number[];
        const beforeBox: Box | null =
          parsed.before &&
          typeof parsed.before === "object" &&
          Number.isInteger(parsed.before.id) &&
          Number.isFinite(parsed.before.t)
            ? {
                id: parsed.before.id,
                t: parsed.before.t,
                x: Number(parsed.before.x) || 0,
                y: Number(parsed.before.y) || 0,
                w: Math.max(0, Number(parsed.before.w) || 0),
                h: Math.max(0, Number(parsed.before.h) || 0),
                label: String(parsed.before.label ?? "manual"),
                score: Number.isFinite(parsed.before.score)
                  ? parsed.before.score
                  : undefined,
              }
            : null;
        if (Number.isInteger(id) && id >= 1 && t >= 0 && w >= 0 && h >= 0) {
          records.push({
            timestamp: new Date(0).toISOString(),
            action: beforeBox ? "replace" : "add",
            before: beforeBox,
            after: { id, t, x, y, w, h, label: "manual" },
            sourceId,
          });
        }
      }
    } catch {
      // Ignore malformed legacy history strings
    }
  }
  return records;
}

function recoverLedger(session: AnalysisSession): TrackLedgerState {
  const audit = session.trackAudit;
  if (!audit) return createTrackLedger(session.evidence.rows);
  const { baseRows, operations, redoStack } = audit;
  let ledger = createTrackLedger(baseRows);
  let active = ledger;
  for (const edit of [...operations, ...redoStack]) {
    ledger = applyTrackOperation(ledger, edit.operation, edit.timestampIso);
    const replay = ledger.operations.at(-1)!;
    if (replay.seq !== edit.seq || replay.summary !== edit.summary) {
      throw new Error("Inconsistent track operation");
    }
    if (edit.seq === operations.length) active = ledger;
  }
  if (
    JSON.stringify(getActiveBoxes(active)) !==
    JSON.stringify(session.evidence.rows)
  ) {
    throw new Error("Active evidence differs from track audit");
  }
  return { ...active, redoStack: ledger.operations.slice(operations.length) };
}

export type MigrationResult =
  | { ok: true; project: StoredProjectV2; migratedFrom?: "1.0" }
  | { ok: false; error: string };

/** Validate and migrate either a v2.0 stored project or a legacy v1.0 saved
 * project from IndexedDB / JSON. Never fabricates missing observations. */
export function parseAndMigrateProject(
  raw: unknown,
  clipNames: readonly string[],
): MigrationResult {
  const v2 = StoredProjectV2Schema.safeParse(raw);
  if (v2.success) {
    try {
      if (v2.data.session.trackAudit) recoverLedger(v2.data.session);
    } catch {
      return { ok: false, error: "Invalid or inconsistent track audit" };
    }
    return {
      ok: true,
      project: {
        schemaVersion: SESSION_SCHEMA_VERSION,
        k: v2.data.k,
        source:
          typeof File !== "undefined" && v2.data.source instanceof File
            ? v2.data.source
            : undefined,
        session: v2.data.session,
      },
    };
  }

  const v1 = StoredProjectV1Schema.safeParse(raw);
  if (!v1.success) {
    return { ok: false, error: "Invalid or corrupted saved project" };
  }

  const { k, report } = v1.data;
  const localFile =
    typeof File !== "undefined" && v1.data.source instanceof File
      ? v1.data.source
      : undefined;
  const duration = report.duration ?? 6;
  const source: SourceIdentity = localFile
    ? makeLocalSource(localFile, duration)
    : makeSyntheticSource(
        k,
        report.name || clipNames[k] || `Clip ${k}`,
        duration,
      );

  const normalizedPoints = normalizePoints(report.points);
  const projector = calibrate(normalizedPoints);
  const hz = report.hz ?? 10;
  const time = Math.max(
    0,
    Math.min(report.time ?? (localFile ? 0 : 2.6), duration),
  );
  const trackId = report.id ?? report.rows[0]?.id ?? 1;

  const session: AnalysisSession = {
    schemaVersion: SESSION_SCHEMA_VERSION,
    source,
    clock: {
      time,
      duration,
      playing: false,
      rate: 1,
      sampleHz: hz,
      timeSource: "restore",
    },
    calibration: {
      points: normalizedPoints,
      unit: projector ? "m" : "px",
      coordinateFrame: projector ? "road-plane-meters" : "analysis-pixels",
      diagnostics: projector?.diagnostics ?? null,
    },
    evidence: {
      rows: report.rows.map((r) => ({ ...r })),
      engine: report.engine || "Restored",
      actualHz: hz,
      analysisWidth: 480,
      smooth: report.smooth ?? true,
      provenance: "restored",
      message: report.message || "Restored legacy v1.0 project",
    },
    selection: {
      trackId,
      observation: null,
    },
    editHistory: migrateLegacyHistory(report.history, source.id),
    uncertainty: {
      noise: report.noise ?? 1,
      seed: report.seed ?? 42,
      samples: report.samples ?? 200,
    },
    simulation: {
      active: false,
      mu: 0.65,
      delay: 0.8,
      speed: 5,
      originTrackId: null,
      originTime: null,
    },
  };

  return {
    ok: true,
    migratedFrom: "1.0",
    project: {
      schemaVersion: SESSION_SCHEMA_VERSION,
      k,
      source: localFile,
      session,
    },
  };
}

export function formatTracksCsv(
  paths: readonly Point[][],
  unit: "m" | "px",
): string {
  const rows = paths
    .flat()
    .map((pt) => [
      pt.id,
      pt.t,
      Number.isFinite(pt.X) ? pt.X : "",
      Number.isFinite(pt.Y) ? pt.Y : "",
      Number.isFinite(pt.speed) ? pt.speed : "",
      unit,
    ]);
  return "id,time,X,Y,speed,unit\n" + rows.map((r) => r.join(",")).join("\n");
}

export function serializeEditHistory(records: readonly EditRecord[]): string[] {
  return records.map((rec) =>
    JSON.stringify({
      timestamp: rec.timestamp,
      action: rec.action,
      sourceId: rec.sourceId,
      before: rec.before,
      after: [
        rec.after.id,
        rec.after.t,
        rec.after.x,
        rec.after.y,
        rec.after.w,
        rec.after.h,
      ],
    }),
  );
}

export interface LabState {
  sourceToken: number;
  sourceFile?: File;
  source: SourceIdentity;
  clock: CanonicalClock;
  points: Ref;
  calibrating: boolean;
  rows: Box[];
  baseRows: Box[];
  ledger: TrackLedgerState;
  setLedger: (ledger: TrackLedgerState) => void;
  engine: string;
  actualHz: number;
  analysisWidth: number;
  smooth: boolean;
  provenance: EvidenceProvenance;
  message: string;
  selectedTrackId: number;
  editHistory: EditRecord[];
  uncertainty: UncertaintyConfig;
  simActive: boolean;
  simMu: number;
  simDelay: number;
  simSpeed: number;
  simOrigin?: Point;
  busy: boolean;
  mode: "YOLOX" | "Color";
  hz: number;
  start: number;
  end: number;
  lines: boolean;
  grid: boolean;
  // Actions
  switchToSynthetic: (clipIndex: number, name: string) => number;
  switchToLocalFile: (file: File) => number;
  applyPrecomputedRows: (token: number, rows: Box[]) => boolean;
  applyAnalysisResult: (
    token: number,
    rows: Box[],
    hz: number,
    mode: "YOLOX" | "Color",
    analysisWidth: number,
  ) => boolean;
  applyManualObservation: (before: Box | undefined, after: Box) => void;
  setMetadata: (
    duration: number,
    videoWidth: number,
    videoHeight: number,
  ) => void;
  seekClock: (time: number, timeSource: TimeSource) => number;
  setPlaying: (playing: boolean) => void;
  setRate: (rate: number) => void;
  setCalibrationPoints: (points: Ref) => void;
  addCalibrationPoint: (u: number, v: number) => void;
  setCalibrating: (calibrating: boolean) => void;
  selectTrack: (trackId: number) => void;
  setSmooth: (smooth: boolean) => void;
  setMessage: (message: string) => void;
  setBusy: (busy: boolean) => void;
  setMode: (mode: "YOLOX" | "Color") => void;
  setAnalysisWidth: (width: number) => void;
  setRange: (
    patch: Partial<{ start: number; end: number; hz: number }>,
  ) => void;
  setOverlays: (patch: Partial<{ lines: boolean; grid: boolean }>) => void;
  setUncertainty: (patch: Partial<UncertaintyConfig>) => void;
  startSimulation: (origin: Point) => void;
  updateSimulation: (
    patch: Partial<{ simMu: number; simDelay: number; simSpeed: number }>,
  ) => void;
  resetSimulation: () => void;
  restoreProject: (project: StoredProjectV2) => number;
}

export function createLabStore(initialClipIndex: number, initialName: string) {
  return createStore<LabState>((set, get) => ({
    sourceToken: 1,
    sourceFile: undefined,
    source: makeSyntheticSource(initialClipIndex, initialName, 6, 16 / 9),
    clock: {
      time: 2.6,
      duration: 6,
      playing: false,
      rate: 1,
      sampleHz: 10,
      timeSource: "initial",
    },
    points: refs.map((p) => [...p]),
    calibrating: false,
    rows: [],
    baseRows: [],
    ledger: createTrackLedger([]),
    engine: "Precomputed color",
    actualHz: 10,
    analysisWidth: 480,
    smooth: true,
    provenance: "none",
    message: "Loading…",
    selectedTrackId: 1,
    editHistory: [],
    uncertainty: {
      noise: 1,
      seed: 42,
      samples: 200,
    },
    simActive: false,
    simMu: 0.65,
    simDelay: 0.8,
    simSpeed: 5,
    simOrigin: undefined,
    busy: false,
    mode: "Color",
    hz: 10,
    start: 0,
    end: 6,
    lines: true,
    grid: true,

    switchToSynthetic(clipIndex, name) {
      const nextToken = get().sourceToken + 1;
      set({
        sourceToken: nextToken,
        sourceFile: undefined,
        source: makeSyntheticSource(clipIndex, name, 6, 16 / 9),
        clock: {
          time: 2.6,
          duration: 6,
          playing: false,
          rate: 1,
          sampleHz: 10,
          timeSource: "initial",
        },
        points: refs.map((p) => [...p]),
        calibrating: false,
        rows: [],
        baseRows: [],
        ledger: createTrackLedger([]),
        engine: "Precomputed color",
        actualHz: 10,
        analysisWidth: 480,
        provenance: "none",
        message: "Loading…",
        selectedTrackId: 1,
        editHistory: [],
        simActive: false,
        simOrigin: undefined,
        busy: false,
        mode: "Color",
        hz: 10,
        start: 0,
        end: 6,
      });
      return nextToken;
    },

    switchToLocalFile(file) {
      const nextToken = get().sourceToken + 1;
      set({
        sourceToken: nextToken,
        sourceFile: file,
        source: makeLocalSource(file, 0, 16 / 9),
        clock: {
          time: 0,
          duration: 0,
          playing: false,
          rate: 1,
          sampleHz: 10,
          timeSource: "initial",
        },
        points: [],
        calibrating: false,
        rows: [],
        baseRows: [],
        ledger: createTrackLedger([]),
        engine: "No analysis",
        actualHz: 10,
        analysisWidth: 480,
        provenance: "none",
        message: "Local · uncalibrated",
        selectedTrackId: 1,
        editHistory: [],
        simActive: false,
        simOrigin: undefined,
        busy: false,
        mode: "YOLOX",
        hz: 10,
        start: 0,
        end: 0,
      });
      return nextToken;
    },

    applyPrecomputedRows(token, rows) {
      if (
        get().sourceToken !== token ||
        get().provenance !== "none" ||
        get().busy
      )
        return false;
      set({
        rows: rows.map((r) => ({ ...r })),
        baseRows: rows.map((r) => ({ ...r })),
        ledger: createTrackLedger(rows),
        engine: "Precomputed color",
        actualHz: 10,
        provenance: "precomputed",
        message: "Precomputed · color segmentation",
        selectedTrackId: rows[0]?.id ?? 1,
      });
      return true;
    },

    applyAnalysisResult(token, rows, hz, mode, analysisWidth) {
      if (get().sourceToken !== token) return false;
      const clampedStart = get().start;
      const firstTime = rows[0]?.t ?? clampedStart;
      const duration = get().clock.duration;
      set((state) => ({
        rows: rows.map((r) => ({ ...r })),
        baseRows: rows.map((r) => ({ ...r })),
        ledger: createTrackLedger(rows),
        actualHz: hz,
        analysisWidth,
        engine: mode,
        provenance: "browser-analysis",
        selectedTrackId: rows[0]?.id ?? 1,
        editHistory: [],
        simActive: false,
        simOrigin: undefined,
        message: `${mode} · ${rows.length} detections`,
        clock: {
          ...state.clock,
          sampleHz: hz,
          playing: false,
          time: Math.max(0, Math.min(firstTime, duration || firstTime)),
          timeSource: "analysis",
        },
      }));
      return true;
    },

    setLedger(ledger) {
      const current = get();
      if (
        current.busy ||
        ledger.baseObservations !== current.ledger.baseObservations
      ) {
        throw new Error("Analysis changed. Pause and retry the edit.");
      }
      if (ledger.operations.length > 500 || current.baseRows.length > 100000) {
        throw new Error("Editor limit reached (500 changes or 100,000 boxes).");
      }
      const rows = getActiveBoxes(ledger);
      const selectedTrackId = rows.some((r) => r.id === current.selectedTrackId)
        ? current.selectedTrackId
        : (rows[0]?.id ?? 1);
      set({
        ledger,
        rows,
        selectedTrackId,
        provenance: ledger.operations.length
          ? "manual-edit"
          : current.engine === "Precomputed color"
            ? "precomputed"
            : current.engine === "No analysis"
              ? "none"
              : "restored",
        simActive: false,
        simOrigin: undefined,
        message: `${rows.length} active boxes · ${ledger.operations.length} active track edits`,
      });
    },

    applyManualObservation(before, after) {
      const state = get();
      // A new ID adds a separate vehicle without deleting the selected sample.
      const replace = before?.id === after.id;
      const { id, t, x, y, w, h, label } = after;
      try {
        const ledger = applyTrackOperation(
          state.ledger,
          replace
            ? {
                type: "correct",
                trackId: id,
                t: before.t,
                patch: { t, x, y, w, h, label },
              }
            : { type: "add", box: { id, t, x, y, w, h, label } },
        );
        state.setLedger(ledger);
        const record: EditRecord = {
          timestamp: ledger.operations.at(-1)!.timestampIso,
          action: replace ? "replace" : "add",
          before: replace ? { ...before } : null,
          after: { ...after },
          sourceId: state.source.id,
        };
        set({
          selectedTrackId: id,
          editHistory: [...state.editHistory, record],
        });
      } catch (error) {
        set({ message: "Invalid observation: " + String(error) });
      }
    },

    setMetadata(duration, videoWidth, videoHeight) {
      const safeDuration =
        Number.isFinite(duration) && duration > 0 ? duration : 0;
      const aspect =
        videoWidth > 0 && videoHeight > 0 ? videoWidth / videoHeight : 16 / 9;
      set((state) => ({
        source: {
          ...state.source,
          duration: safeDuration,
          aspect,
          width: videoWidth || undefined,
          height: videoHeight || undefined,
        },
        clock: {
          ...state.clock,
          duration: safeDuration,
          time: Math.max(0, Math.min(state.clock.time, safeDuration)),
        },
        end: Math.min(safeDuration, 60),
      }));
    },

    seekClock(time, timeSource) {
      const duration = get().clock.duration;
      const clamped =
        duration > 0
          ? Math.max(0, Math.min(time, duration))
          : Math.max(0, time);
      set((state) => ({
        clock: {
          ...state.clock,
          time: clamped,
          timeSource,
        },
      }));
      return clamped;
    },

    setPlaying(playing) {
      set((state) => ({
        clock: {
          ...state.clock,
          playing,
          timeSource: playing ? "playback" : state.clock.timeSource,
        },
      }));
    },

    setRate(rate) {
      set((state) => ({
        clock: {
          ...state.clock,
          rate,
        },
      }));
    },

    setCalibrationPoints(points) {
      set({
        points: points.map((p) => [...p]),
        simActive: false,
        simOrigin: undefined,
      });
    },

    addCalibrationPoint(u, v) {
      set((state) => {
        if (!state.calibrating || state.points.length >= 4) return state;
        return {
          points: [...state.points, [u, v, 0, 0]],
          simActive: false,
          simOrigin: undefined,
        };
      });
    },

    setCalibrating(calibrating) {
      set({ calibrating });
    },

    selectTrack(selectedTrackId) {
      set({ selectedTrackId });
    },

    setSmooth(smooth) {
      set({ smooth });
    },

    setMessage(message) {
      set({ message });
    },

    setBusy(busy) {
      set({ busy });
    },

    setMode(mode) {
      set({ mode });
    },

    setAnalysisWidth(analysisWidth) {
      set({ analysisWidth });
    },

    setRange(patch) {
      set((state) => ({
        start: patch.start ?? state.start,
        end: patch.end ?? state.end,
        hz: patch.hz ?? state.hz,
      }));
    },

    setOverlays(patch) {
      set((state) => ({
        lines: patch.lines ?? state.lines,
        grid: patch.grid ?? state.grid,
      }));
    },

    setUncertainty(patch) {
      set((state) => ({
        uncertainty: {
          ...state.uncertainty,
          ...patch,
        },
      }));
    },

    startSimulation(origin) {
      set({
        simOrigin: origin,
        simSpeed: origin.speed,
        simActive: true,
      });
    },

    updateSimulation(patch) {
      set((state) => ({
        simMu: patch.simMu ?? state.simMu,
        simDelay: patch.simDelay ?? state.simDelay,
        simSpeed: patch.simSpeed ?? state.simSpeed,
      }));
    },

    resetSimulation() {
      set({ simActive: false, simOrigin: undefined });
    },

    restoreProject(project) {
      const nextToken = get().sourceToken + 1;
      const s = project.session;
      set({
        sourceToken: nextToken,
        sourceFile: project.source,
        source: { ...s.source },
        clock: {
          ...s.clock,
          playing: false,
          timeSource: "restore",
        },
        points: s.calibration.points.map((p) => [...p]),
        calibrating: false,
        busy: false,
        baseRows: s.trackAudit?.baseRows ?? s.evidence.rows,
        ledger: recoverLedger(s),
        rows: s.evidence.rows.map((r) => ({ ...r })),
        engine: s.evidence.engine,
        actualHz: s.evidence.actualHz,
        analysisWidth: s.evidence.analysisWidth,
        smooth: s.evidence.smooth,
        provenance: "restored",
        message: "Restored local tracks",
        selectedTrackId: s.selection.trackId,
        editHistory: s.editHistory.map((e) => ({ ...e })),
        uncertainty: { ...s.uncertainty },
        simActive: false,
        simMu: s.simulation.mu,
        simDelay: s.simulation.delay,
        simSpeed: s.simulation.speed,
        simOrigin: undefined,
        hz: s.evidence.actualHz,
        start: 0,
        end: Math.min(s.clock.duration, 60),
        mode:
          s.evidence.engine === "Color" ||
          s.evidence.engine === "Precomputed color"
            ? "Color"
            : "YOLOX",
      });
      return nextToken;
    },
  }));
}

export function buildAnalysisSession(
  state: LabState,
  project: Projector,
  selectedObservation: Point | undefined,
): AnalysisSession {
  const unit: "m" | "px" = project ? "m" : "px";
  return {
    schemaVersion: SESSION_SCHEMA_VERSION,
    source: { ...state.source },
    clock: { ...state.clock },
    calibration: {
      points: normalizePoints(state.points),
      unit,
      coordinateFrame: project ? "road-plane-meters" : "analysis-pixels",
      diagnostics: project?.diagnostics ?? null,
    },
    evidence: {
      rows: state.rows.map((r) => ({ ...r })),
      engine: state.engine,
      actualHz: state.actualHz,
      analysisWidth: state.analysisWidth,
      smooth: state.smooth,
      provenance: state.provenance,
      message: state.message,
    },
    selection: {
      trackId: state.selectedTrackId,
      observation: snapshotObservation(selectedObservation, unit),
    },
    trackAudit:
      state.ledger.operations.length || state.ledger.redoStack.length
        ? {
            baseRows: state.baseRows,
            operations: [...state.ledger.operations],
            redoStack: [...state.ledger.redoStack],
          }
        : undefined,
    editHistory: state.editHistory.map((e) => ({ ...e })),
    uncertainty: { ...state.uncertainty },
    simulation: {
      active: state.simActive,
      mu: state.simMu,
      delay: state.simDelay,
      speed: state.simSpeed,
      originTrackId: state.simOrigin?.id ?? null,
      originTime: state.simOrigin?.t ?? null,
    },
  };
}

export function buildExportReport(
  state: LabState,
  project: Projector,
  paths: Point[][],
  selectedObservation: Point | undefined,
  closest: { t: number; d: number } | undefined,
  interval: number[],
): ExportReport {
  const session = buildAnalysisSession(state, project, selectedObservation);
  const unit: "m" | "px" = project ? "m" : "px";
  return {
    schemaVersion: SESSION_SCHEMA_VERSION,
    version: SESSION_SCHEMA_VERSION,
    session,
    name: state.source.name,
    duration: state.clock.duration,
    rows: state.rows,
    points: state.points,
    calibrationFit: project?.diagnostics ?? null,
    hz: state.actualHz,
    history: serializeEditHistory(state.editHistory),
    seed: state.uncertainty.seed,
    noise: state.uncertainty.noise,
    samples: state.uncertainty.samples,
    interval,
    time: state.clock.time,
    timeSource: state.clock.timeSource,
    id: state.selectedTrackId,
    selectedObservation: session.selection.observation,
    closest,
    unit,
    paths,
    engine: state.engine,
    message: state.message,
    smooth: state.smooth,
    simulation: state.simActive
      ? {
          origin: state.simOrigin,
          delay: state.simDelay,
          speed: state.simSpeed,
          mu: state.simMu,
        }
      : null,
  };
}
