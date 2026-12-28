import type { Point } from "../math";
import type { ProjectDocument } from "../projects/schema";
import { finiteOrNull } from "./types";

export const TRACKS_CSV_COLUMNS = [
  "project_id",
  "track_id",
  "time_s",
  "x_px",
  "y_px",
  "w_px",
  "h_px",
  "X",
  "Y",
  "vx",
  "vy",
  "speed",
  "acc",
  "angle_rad",
  "unit",
  "coordinate_frame",
  "label",
  "score",
] as const;

export type ParsedTrackCsvRow = {
  project_id: string;
  track_id: number;
  time_s: number;
  x_px: number;
  y_px: number;
  w_px: number;
  h_px: number;
  X: number;
  Y: number;
  vx: number | null;
  vy: number | null;
  speed: number | null;
  acc: number | null;
  angle_rad: number | null;
  unit: "m" | "px";
  coordinate_frame: string;
  label: string;
  score: number | null;
};

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Builds RFC-4180 CSV for all derived track samples.
 * Missing or non-finite derivatives (e.g., across observation gaps) are emitted as empty cells,
 * never fabricated as 0.
 */
export function buildTracksCsv(
  project: ProjectDocument,
  paths: Point[][],
): string {
  const lines: string[] = [TRACKS_CSV_COLUMNS.join(",")];
  for (const track of paths) {
    for (const pt of track) {
      const row = [
        project.projectId,
        pt.id,
        pt.t,
        pt.x,
        pt.y,
        pt.w,
        pt.h,
        finiteOrNull(pt.X),
        finiteOrNull(pt.Y),
        finiteOrNull(pt.vx),
        finiteOrNull(pt.vy),
        finiteOrNull(pt.speed),
        finiteOrNull(pt.acc),
        finiteOrNull(pt.angle),
        project.unit,
        project.coordinateFrame,
        pt.label,
        finiteOrNull(pt.score),
      ];
      lines.push(row.map(escapeCsvCell).join(","));
    }
  }
  return lines.join("\n") + "\n";
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

function parseOptionalNumber(cell: string): number | null {
  const trimmed = cell.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

/**
 * Parses tracks CSV produced by buildTracksCsv, preserving unavailable derivatives as null.
 */
export function parseTracksCsv(csvText: string): ParsedTrackCsvRow[] {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.length > 0);
  if (lines.length === 0) return [];
  const header = parseCsvLine(lines[0]);
  if (header.join(",") !== TRACKS_CSV_COLUMNS.join(",")) {
    throw new Error(
      `Unexpected CSV header: expected "${TRACKS_CSV_COLUMNS.join(",")}", got "${header.join(",")}".`,
    );
  }
  const rows: ParsedTrackCsvRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length !== TRACKS_CSV_COLUMNS.length) {
      throw new Error(
        `CSV row ${i + 1} has ${cols.length} columns; expected ${TRACKS_CSV_COLUMNS.length}.`,
      );
    }
    rows.push({
      project_id: cols[0],
      track_id: Number(cols[1]),
      time_s: Number(cols[2]),
      x_px: Number(cols[3]),
      y_px: Number(cols[4]),
      w_px: Number(cols[5]),
      h_px: Number(cols[6]),
      X: Number(cols[7]),
      Y: Number(cols[8]),
      vx: parseOptionalNumber(cols[9]),
      vy: parseOptionalNumber(cols[10]),
      speed: parseOptionalNumber(cols[11]),
      acc: parseOptionalNumber(cols[12]),
      angle_rad: parseOptionalNumber(cols[13]),
      unit: cols[14] === "m" ? "m" : "px",
      coordinate_frame: cols[15],
      label: cols[16],
      score: parseOptionalNumber(cols[17]),
    });
  }
  return rows;
}
