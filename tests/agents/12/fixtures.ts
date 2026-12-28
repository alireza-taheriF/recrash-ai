import { readFileSync } from "node:fs";
import { calibrate, path, refs, type Box, type Point } from "../../../src/core/math";
import {
  createProjectDocument,
  RESEARCH_VERIFICATION_WARNING,
  type ProjectDocument,
} from "../../../src/core/projects";

export const FIXED_TIMESTAMP_ISO = "2026-04-01T12:00:00.000Z";
export const FIXED_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

// Valid 1x1 PNG data URL (synthetic test pixel, no private media)
export const TINY_SYNTHETIC_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/**
 * Loads deterministic synthetic observations from public/run0.json and appends
 * an isolated observation after a large time gap so missing derivatives (NaN)
 * are guaranteed to be exercised across CSV, JSON, SVG, PDF, and GLB.
 */
export function createSyntheticFixture(): {
  project: ProjectDocument;
  paths: Point[][];
} {
  const rawBoxes: Box[] = JSON.parse(
    readFileSync("public/run0.json", "utf8"),
  );
  // Take first 40 observations plus one isolated sample after a 1.5s gap
  const subset: Box[] = [
    ...rawBoxes.slice(0, 40),
    {
      id: 1,
      t: 5.8,
      x: 260,
      y: 145,
      w: 36,
      h: 22,
      label: "manual",
    },
  ];

  const projector = calibrate(refs);
  const gap = 1.55 / 10;
  const ids = Array.from(new Set(subset.map((b) => b.id)));
  const paths = ids.map((id) =>
    path(
      subset.filter((b) => b.id === id),
      projector,
      gap,
      true,
    ),
  );

  const originPoint = paths[0].find((p) => Number.isFinite(p.speed))!;

  const project = createProjectDocument({
    projectId: "proj_fixture_12_alpha",
    title: "Synthetic Intersection Fixture",
    nowIso: FIXED_TIMESTAMP_ISO,
    coordinateFrame: "road_plane_meters",
    unit: "m",
    engine: "Precomputed color",
    smooth: true,
    sampleIndex: 0,
    source: {
      name: "0.mp4",
      kind: "synthetic",
      sizeBytes: 120_000,
      mimeType: "video/mp4",
      sha256: FIXED_SHA256,
      widthPx: 640,
      heightPx: 360,
      durationS: 6.0,
      approvedForExport: true,
    },
    timing: {
      source: "precomputed",
      sampleRateHz: 10,
      startS: 0,
      endS: 6.0,
      durationS: 6.0,
    },
    calibration: {
      points: refs.map(([u, v, X, Y]) => [u, v, X, Y] as [number, number, number, number]),
      fit: projector
        ? {
            rmsePx: projector.diagnostics.rmsePx,
            rmseM: projector.diagnostics.rmseM,
            condition: projector.diagnostics.condition,
            pointCount: refs.length,
          }
        : null,
    },
    observations: subset,
    edits: [
      {
        timestampIso: FIXED_TIMESTAMP_ISO,
        action: "add",
        trackId: 1,
        t: 5.8,
        summary: "Added isolated manual verification box at t=5.800s",
      },
    ],
    uncertainty: {
      noisePx: 1.0,
      seed: 42,
      samples: 200,
      interval: [8.42, 10.18, 0],
    },
    simulation: {
      origin: {
        id: originPoint.id,
        t: originPoint.t,
        X: originPoint.X,
        Y: originPoint.Y,
        angle: Number.isFinite(originPoint.angle) ? originPoint.angle : 0,
        speed: originPoint.speed,
      },
      delayS: 0.8,
      speedMs: originPoint.speed,
      mu: 0.65,
    },
    selectedTrackId: 1,
    currentTimeS: 2.0,
    closestApproach: {
      t: 2.0,
      distance: 1.85,
      unit: "m",
    },
    statusMessage: "Fixture ready",
  });

  return { project, paths };
}

export function createLegacyV1Payload() {
  return {
    version: "1.0",
    name: "legacy-clip.mp4",
    duration: 4.0,
    rows: [
      { id: 1, t: 0.1, x: 100, y: 120, w: 30, h: 20, label: "car", score: 0.9 },
      { id: 1, t: 0.2, x: 108, y: 120, w: 30, h: 20, label: "car", score: 0.92 },
    ],
    points: [],
    calibrationFit: null,
    hz: 10,
    history: ['{"before":null,"after":[1,0.2,108,120,30,20]}'],
    seed: 13,
    noise: 1.5,
    samples: 100,
    interval: [4.1, 5.2, 0],
    time: 0.2,
    id: 1,
    closest: null,
    unit: "px",
    engine: "YOLOX",
    message: "Legacy export",
    smooth: true,
    simulation: null,
    warning: RESEARCH_VERIFICATION_WARNING,
  };
}
