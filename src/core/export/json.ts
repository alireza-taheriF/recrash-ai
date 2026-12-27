import type { Point } from "../math";
import {
  assertNoCredentialsOrEmbeddedMedia,
  PROJECT_SCHEMA_VERSION,
  type ProjectDocument,
  RESEARCH_VERIFICATION_WARNING,
} from "../projects/schema";
import { finiteOrNull } from "./types";

export type ExportedTrackSample = {
  id: number;
  t: number;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  score: number | null;
  X: number | null;
  Y: number | null;
  vx: number | null;
  vy: number | null;
  speed: number | null;
  acc: number | null;
  angle: number | null;
  derivativeStatus: "available" | "unavailable";
};

export type AnalysisExportPayload = {
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  appVersion: string;
  projectId: string;
  title: string;
  generatedAtIso: string;
  warning: typeof RESEARCH_VERIFICATION_WARNING;
  provenance: {
    engine: string;
    coordinateFrame: ProjectDocument["coordinateFrame"];
    unit: ProjectDocument["unit"];
    smooth: boolean;
    source: ProjectDocument["source"];
    timing: ProjectDocument["timing"];
    assumptions: string[];
  };
  calibration: ProjectDocument["calibration"];
  uncertainty: ProjectDocument["uncertainty"];
  simulation: ProjectDocument["simulation"];
  closestApproach: ProjectDocument["closestApproach"];
  edits: ProjectDocument["edits"];
  observations: ProjectDocument["observations"];
  tracks: ExportedTrackSample[][];
};

export function buildAnalysisExportPayload(
  project: ProjectDocument,
  paths: Point[][],
  options?: { generatedAtIso?: string },
): AnalysisExportPayload {
  const payload: AnalysisExportPayload = {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    appVersion: project.appVersion,
    projectId: project.projectId,
    title: project.title,
    generatedAtIso: options?.generatedAtIso ?? new Date().toISOString(),
    warning: RESEARCH_VERIFICATION_WARNING,
    provenance: {
      engine: project.engine,
      coordinateFrame: project.coordinateFrame,
      unit: project.unit,
      smooth: project.smooth,
      source: {
        ...project.source,
        sha256: project.source.sha256 ?? null,
      },
      timing: project.timing,
      assumptions: [...project.assumptions],
    },
    calibration: project.calibration,
    uncertainty: project.uncertainty,
    simulation: project.simulation,
    closestApproach: project.closestApproach,
    edits: project.edits,
    observations: project.observations,
    tracks: paths.map((track) =>
      track.map((pt) => {
        const vx = finiteOrNull(pt.vx);
        const vy = finiteOrNull(pt.vy);
        const speed = finiteOrNull(pt.speed);
        const acc = finiteOrNull(pt.acc);
        const angle = finiteOrNull(pt.angle);
        const hasVelocity = speed !== null && vx !== null && vy !== null;
        return {
          id: pt.id,
          t: pt.t,
          x: pt.x,
          y: pt.y,
          w: pt.w,
          h: pt.h,
          label: pt.label,
          score: finiteOrNull(pt.score),
          X: finiteOrNull(pt.X),
          Y: finiteOrNull(pt.Y),
          vx,
          vy,
          speed,
          acc,
          angle,
          derivativeStatus: hasVelocity ? "available" : "unavailable",
        };
      }),
    ),
  };

  assertNoCredentialsOrEmbeddedMedia(payload);
  return payload;
}

export function buildAnalysisExportJson(
  project: ProjectDocument,
  paths: Point[][],
  options?: { generatedAtIso?: string; pretty?: boolean },
): string {
  const payload = buildAnalysisExportPayload(project, paths, options);
  return JSON.stringify(payload, null, options?.pretty === false ? 0 : 2);
}
