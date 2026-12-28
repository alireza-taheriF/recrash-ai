import { z } from "zod";
import type { Box } from "../math";

export const PROJECT_SCHEMA_VERSION = "2.0.0" as const;
export const APP_VERSION = "1.0.0" as const;
export const RESEARCH_VERIFICATION_WARNING =
  "Research prototype. Results require independent verification." as const;

export const MAX_PROJECT_JSON_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PROJECT_MEDIA_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_PROJECT_ROWS = 50_000;
export const MAX_HISTORY_ENTRIES = 5_000;
export const MAX_PROJECTS_DEFAULT = 25;

export const DEFAULT_SCIENTIFIC_ASSUMPTIONS: readonly string[] = [
  "Fixed camera view with negligible lens distortion and planar road motion.",
  "Ground-plane calibration relies on user-supplied metric reference labels.",
  "Bounding-box ground proxies approximate road contact and may drift for clipped or occluded vehicles.",
  "Velocity and acceleration use finite differences over local time windows; missing derivatives across gaps remain unavailable.",
  "Image perturbations model independent zero-mean noise and omit correlated calibration, timing, or identity errors.",
  "Counterfactual braking assumes straight motion, level ground, constant friction, and g = 9.81 m/s^2.",
  "No force, deformation, injury, driver intent, or fault inference is performed.",
];

export type ProjectValidationErrorCode =
  | "OVERSIZED_INPUT"
  | "MALFORMED_JSON"
  | "UNSUPPORTED_VERSION"
  | "SCHEMA_INVALID"
  | "CREDENTIALS_DETECTED"
  | "UNAPPROVED_MEDIA_EMBEDDED";

export class ProjectValidationError extends Error {
  readonly code: ProjectValidationErrorCode;
  readonly details?: string[];

  constructor(
    code: ProjectValidationErrorCode,
    message: string,
    details?: string[],
  ) {
    super(message);
    this.name = "ProjectValidationError";
    this.code = code;
    this.details = details;
  }
}

const finiteNumber = z.number().finite();

export const BoxSchema = z.object({
  id: z.number().int().min(1),
  t: finiteNumber.min(0),
  x: finiteNumber,
  y: finiteNumber,
  w: finiteNumber.positive(),
  h: finiteNumber.positive(),
  label: z.string().min(1).max(64),
  score: finiteNumber.min(0).max(1).optional(),
  provenance: z
    .enum(["detected", "manual", "synthetic_color", "unknown"])
    .optional(),
});

export const CalibrationPointSchema = z.tuple([
  finiteNumber,
  finiteNumber,
  finiteNumber,
  finiteNumber,
]);

export const CalibrationFitSchema = z
  .object({
    rmsePx: finiteNumber.min(0),
    rmseM: finiteNumber.min(0),
    condition: finiteNumber.min(0),
    pointCount: z.number().int().min(4).optional(),
  })
  .nullable();

export const TimingProvenanceSchema = z.object({
  source: z.enum([
    "approximate_seek",
    "video_frame_callback",
    "webcodecs",
    "precomputed",
    "unknown",
  ]),
  sampleRateHz: finiteNumber.positive().max(240),
  startS: finiteNumber.min(0),
  endS: finiteNumber.min(0),
  durationS: finiteNumber.min(0),
});

export const SourceMediaMetaSchema = z.object({
  name: z.string().min(1).max(260),
  kind: z.enum(["local", "synthetic"]),
  sizeBytes: z.number().int().min(0).max(MAX_PROJECT_MEDIA_BYTES).optional(),
  mimeType: z.string().max(128).optional(),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .nullable()
    .optional(),
  widthPx: z.number().int().positive().optional(),
  heightPx: z.number().int().positive().optional(),
  durationS: finiteNumber.min(0).optional(),
  approvedForExport: z.boolean().default(false),
});

export const EditAuditEntrySchema = z.object({
  timestampIso: z.string().min(1).max(64),
  action: z.enum(["add", "replace", "delete", "split", "merge", "legacy"]),
  trackId: z.number().int().min(1).optional(),
  t: finiteNumber.min(0).optional(),
  summary: z.string().min(1).max(512),
});

export const UncertaintyConfigSchema = z.object({
  noisePx: finiteNumber.min(0).max(100),
  seed: z.number().int(),
  samples: z.number().int().min(1).max(10_000),
  interval: z.union([
    z.tuple([
      finiteNumber.nullable(),
      finiteNumber.nullable(),
      z.number().int().min(0),
    ]),
    z.tuple([]),
  ]),
});

export const SimulationOriginSchema = z.object({
  id: z.number().int().min(1),
  t: finiteNumber.min(0),
  X: finiteNumber,
  Y: finiteNumber,
  angle: finiteNumber,
  speed: finiteNumber.min(0),
});

export const SimulationStateSchema = z
  .object({
    origin: SimulationOriginSchema,
    delayS: finiteNumber.min(0).max(30),
    speedMs: finiteNumber.min(0).max(200),
    mu: finiteNumber.positive().max(3),
  })
  .nullable();

export const ClosestApproachSchema = z
  .object({
    t: finiteNumber.min(0),
    distance: finiteNumber.min(0),
    unit: z.enum(["m", "px"]),
  })
  .nullable();

export const ProjectDocumentSchema = z.object({
  schemaVersion: z.literal(PROJECT_SCHEMA_VERSION),
  appVersion: z.string().min(1).max(32),
  projectId: z.string().min(1).max(128),
  title: z.string().min(1).max(200),
  createdAtIso: z.string().min(1).max(64),
  updatedAtIso: z.string().min(1).max(64),
  warning: z.literal(RESEARCH_VERIFICATION_WARNING),
  coordinateFrame: z.enum(["road_plane_meters", "image_analysis_pixels"]),
  unit: z.enum(["m", "px"]),
  engine: z.string().min(1).max(120),
  smooth: z.boolean(),
  sampleIndex: z.number().int().min(0).optional(),
  source: SourceMediaMetaSchema,
  timing: TimingProvenanceSchema,
  calibration: z.object({
    points: z.array(CalibrationPointSchema).max(128),
    fit: CalibrationFitSchema,
  }),
  observations: z.array(BoxSchema).max(MAX_PROJECT_ROWS),
  edits: z.array(EditAuditEntrySchema).max(MAX_HISTORY_ENTRIES),
  uncertainty: UncertaintyConfigSchema,
  simulation: SimulationStateSchema,
  assumptions: z.array(z.string().min(1).max(500)).min(1).max(64),
  selectedTrackId: z.number().int().min(1),
  currentTimeS: finiteNumber.min(0),
  closestApproach: ClosestApproachSchema,
  statusMessage: z.string().max(300).optional(),
});

export type ProjectBox = z.infer<typeof BoxSchema>;
export type CalibrationPoint = z.infer<typeof CalibrationPointSchema>;
export type CalibrationFit = z.infer<typeof CalibrationFitSchema>;
export type TimingProvenance = z.infer<typeof TimingProvenanceSchema>;
export type SourceMediaMeta = z.infer<typeof SourceMediaMetaSchema>;
export type EditAuditEntry = z.infer<typeof EditAuditEntrySchema>;
export type UncertaintyConfig = z.infer<typeof UncertaintyConfigSchema>;
export type SimulationState = z.infer<typeof SimulationStateSchema>;
export type ClosestApproach = z.infer<typeof ClosestApproachSchema>;
export type ProjectDocument = z.infer<typeof ProjectDocumentSchema>;

const FORBIDDEN_KEY_PATTERN =
  /^(password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|authorization|cookie|private[_-]?key|client[_-]?secret|session[_-]?token|bearer)$/i;

const FORBIDDEN_VALUE_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/i,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bsk-[A-Za-z0-9]{20,}\b/,
  /\bAIza[0-9A-Za-z\-_]{30,}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];

const INLINE_MEDIA_DATA_URL_PATTERN = /^data:(video|image)\//i;

export function scanForCredentialsAndUnapprovedMedia(
  value: unknown,
  path = "$",
  findings: { credentials: string[]; unapprovedMedia: string[] } = {
    credentials: [],
    unapprovedMedia: [],
  },
): { credentials: string[]; unapprovedMedia: string[] } {
  if (typeof value === "string") {
    for (const pattern of FORBIDDEN_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        findings.credentials.push(path);
        break;
      }
    }
    if (INLINE_MEDIA_DATA_URL_PATTERN.test(value)) {
      findings.unapprovedMedia.push(path);
    }
    return findings;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanForCredentialsAndUnapprovedMedia(value[i], `${path}[${i}]`, findings);
    }
    return findings;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      const nextPath = `${path}.${key}`;
      if (FORBIDDEN_KEY_PATTERN.test(key)) {
        findings.credentials.push(nextPath);
      }
      scanForCredentialsAndUnapprovedMedia(nested, nextPath, findings);
    }
  }
  return findings;
}

export function assertNoCredentialsOrEmbeddedMedia(value: unknown): void {
  const { credentials, unapprovedMedia } =
    scanForCredentialsAndUnapprovedMedia(value);
  if (credentials.length > 0) {
    throw new ProjectValidationError(
      "CREDENTIALS_DETECTED",
      "Project payload contains disallowed credential or secret fields.",
      credentials,
    );
  }
  if (unapprovedMedia.length > 0) {
    throw new ProjectValidationError(
      "UNAPPROVED_MEDIA_EMBEDDED",
      "Project JSON must not embed raw image or video data URLs.",
      unapprovedMedia,
    );
  }
}

export function byteLengthUtf8(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

const LegacyReportV1Schema = z.object({
  version: z.literal("1.0"),
  name: z.string().min(1).max(260),
  duration: finiteNumber.min(0),
  rows: z.array(BoxSchema).max(MAX_PROJECT_ROWS),
  points: z.array(CalibrationPointSchema).max(128),
  calibrationFit: CalibrationFitSchema.optional(),
  hz: finiteNumber.positive().max(240),
  history: z.array(z.string()).max(MAX_HISTORY_ENTRIES).default([]),
  seed: z.number().int().default(42),
  noise: finiteNumber.min(0).max(100).default(1),
  samples: z.number().int().min(1).max(10_000).default(200),
  interval: z.array(z.number().nullable()).default([]),
  time: finiteNumber.min(0).default(0),
  id: z.number().int().min(1).default(1),
  closest: z
    .object({
      t: finiteNumber.min(0),
      d: finiteNumber.min(0),
    })
    .nullish(),
  unit: z.enum(["m", "px"]).default("px"),
  engine: z.string().min(1).max(120).default("Unknown"),
  message: z.string().max(300).optional(),
  smooth: z.boolean().default(true),
  simulation: z
    .object({
      origin: SimulationOriginSchema,
      delay: finiteNumber.min(0).max(30),
      speed: finiteNumber.min(0).max(200),
      mu: finiteNumber.positive().max(3),
    })
    .nullish(),
});

export function migrateLegacyReportV1(
  raw: unknown,
  options?: { projectId?: string; nowIso?: string; sampleIndex?: number },
): ProjectDocument {
  const parsed = LegacyReportV1Schema.safeParse(raw);
  if (!parsed.success) {
    throw new ProjectValidationError(
      "SCHEMA_INVALID",
      "Legacy v1.0 report failed schema validation.",
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    );
  }
  const v1 = parsed.data;
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const normalizedInterval: UncertaintyConfig["interval"] =
    v1.interval.length >= 3 &&
    typeof v1.interval[2] === "number" &&
    Number.isInteger(v1.interval[2]) &&
    v1.interval[2] >= 0
      ? [
          v1.interval[0] !== null && Number.isFinite(v1.interval[0])
            ? v1.interval[0]
            : null,
          v1.interval[1] !== null && Number.isFinite(v1.interval[1])
            ? v1.interval[1]
            : null,
          v1.interval[2],
        ]
      : [];

  return ProjectDocumentSchema.parse({
    schemaVersion: PROJECT_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    projectId: options?.projectId ?? createProjectId(),
    title: v1.name,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    warning: RESEARCH_VERIFICATION_WARNING,
    coordinateFrame:
      v1.unit === "m" ? "road_plane_meters" : "image_analysis_pixels",
    unit: v1.unit,
    engine: v1.engine,
    smooth: v1.smooth,
    sampleIndex: options?.sampleIndex,
    source: {
      name: v1.name,
      kind: options?.sampleIndex !== undefined ? "synthetic" : "local",
      durationS: v1.duration,
      sha256: null,
      approvedForExport: options?.sampleIndex !== undefined,
    },
    timing: {
      source: v1.engine.toLowerCase().includes("precomputed")
        ? "precomputed"
        : "approximate_seek",
      sampleRateHz: v1.hz,
      startS: 0,
      endS: v1.duration,
      durationS: v1.duration,
    },
    calibration: {
      points: v1.points,
      fit: v1.calibrationFit ?? null,
    },
    observations: v1.rows,
    edits: v1.history.map((entry) => ({
      timestampIso: nowIso,
      action: "legacy" as const,
      summary: entry.slice(0, 512),
    })),
    uncertainty: {
      noisePx: v1.noise,
      seed: v1.seed,
      samples: v1.samples,
      interval: normalizedInterval,
    },
    simulation: v1.simulation
      ? {
          origin: v1.simulation.origin,
          delayS: v1.simulation.delay,
          speedMs: v1.simulation.speed,
          mu: v1.simulation.mu,
        }
      : null,
    assumptions: [...DEFAULT_SCIENTIFIC_ASSUMPTIONS],
    selectedTrackId: v1.id,
    currentTimeS: v1.time,
    closestApproach: v1.closest
      ? {
          t: v1.closest.t,
          distance: v1.closest.d,
          unit: v1.unit,
        }
      : null,
    statusMessage: v1.message,
  });
}

export function validateProjectJson(
  input: string | unknown,
  options?: { maxBytes?: number; allowLegacyV1?: boolean },
): ProjectDocument {
  const maxBytes = options?.maxBytes ?? MAX_PROJECT_JSON_BYTES;
  let parsedValue: unknown = input;

  if (typeof input === "string") {
    const size = byteLengthUtf8(input);
    if (size > maxBytes) {
      throw new ProjectValidationError(
        "OVERSIZED_INPUT",
        `Project JSON exceeds limit (${size} bytes > ${maxBytes} bytes).`,
      );
    }
    if (!input.trim()) {
      throw new ProjectValidationError(
        "MALFORMED_JSON",
        "Project JSON input is empty.",
      );
    }
    try {
      parsedValue = JSON.parse(input);
    } catch (err) {
      throw new ProjectValidationError(
        "MALFORMED_JSON",
        `Malformed JSON input: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    let serialized: string;
    try {
      serialized = JSON.stringify(input);
    } catch {
      throw new ProjectValidationError(
        "MALFORMED_JSON",
        "Project object is not JSON-serializable.",
      );
    }
    if (!serialized || byteLengthUtf8(serialized) > maxBytes) {
      throw new ProjectValidationError(
        "OVERSIZED_INPUT",
        `Project payload exceeds limit (${maxBytes} bytes).`,
      );
    }
  }

  if (!parsedValue || typeof parsedValue !== "object" || Array.isArray(parsedValue)) {
    throw new ProjectValidationError(
      "SCHEMA_INVALID",
      "Project payload must be a JSON object.",
    );
  }

  assertNoCredentialsOrEmbeddedMedia(parsedValue);

  const record = parsedValue as Record<string, unknown>;
  if (record.schemaVersion === undefined && record.version === "1.0") {
    if (options?.allowLegacyV1 === false) {
      throw new ProjectValidationError(
        "UNSUPPORTED_VERSION",
        'Legacy v1.0 payload is not enabled; expected schemaVersion "2.0.0".',
      );
    }
    return migrateLegacyReportV1(record);
  }

  if (record.schemaVersion !== PROJECT_SCHEMA_VERSION) {
    throw new ProjectValidationError(
      "UNSUPPORTED_VERSION",
      `Unsupported project schemaVersion "${String(record.schemaVersion)}"; expected "${PROJECT_SCHEMA_VERSION}".`,
    );
  }

  const result = ProjectDocumentSchema.safeParse(record);
  if (!result.success) {
    throw new ProjectValidationError(
      "SCHEMA_INVALID",
      "Project JSON failed schema validation.",
      result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    );
  }
  return result.data;
}

export function createProjectId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return `proj_${globalThis.crypto.randomUUID()}`;
  }
  return `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function computeSha256Hex(
  data: ArrayBuffer | Uint8Array | Blob,
): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    let bytes: Uint8Array;
    if (data instanceof Uint8Array) {
      bytes = data;
    } else if (data instanceof ArrayBuffer) {
      bytes = new Uint8Array(data);
    } else {
      bytes = new Uint8Array(await data.arrayBuffer());
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await subtle.digest("SHA-256", copy);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

export type CreateProjectInput = {
  projectId?: string;
  title: string;
  nowIso?: string;
  coordinateFrame: "road_plane_meters" | "image_analysis_pixels";
  unit: "m" | "px";
  engine: string;
  smooth: boolean;
  sampleIndex?: number;
  source: SourceMediaMeta;
  timing: TimingProvenance;
  calibration: {
    points: CalibrationPoint[];
    fit: CalibrationFit;
  };
  observations: Box[];
  edits?: EditAuditEntry[];
  uncertainty: UncertaintyConfig;
  simulation?: SimulationState;
  assumptions?: string[];
  selectedTrackId: number;
  currentTimeS: number;
  closestApproach?: ClosestApproach;
  statusMessage?: string;
};

export function createProjectDocument(
  input: CreateProjectInput,
): ProjectDocument {
  const nowIso = input.nowIso ?? new Date().toISOString();
  return ProjectDocumentSchema.parse({
    schemaVersion: PROJECT_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    projectId: input.projectId ?? createProjectId(),
    title: input.title,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    warning: RESEARCH_VERIFICATION_WARNING,
    coordinateFrame: input.coordinateFrame,
    unit: input.unit,
    engine: input.engine,
    smooth: input.smooth,
    sampleIndex: input.sampleIndex,
    source: input.source,
    timing: input.timing,
    calibration: input.calibration,
    observations: input.observations,
    edits: input.edits ?? [],
    uncertainty: input.uncertainty,
    simulation: input.simulation ?? null,
    assumptions:
      input.assumptions && input.assumptions.length > 0
        ? input.assumptions
        : [...DEFAULT_SCIENTIFIC_ASSUMPTIONS],
    selectedTrackId: input.selectedTrackId,
    currentTimeS: input.currentTimeS,
    closestApproach: input.closestApproach ?? null,
    statusMessage: input.statusMessage,
  });
}
