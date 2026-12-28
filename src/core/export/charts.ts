import { stop, type Point } from "../math";
import {
  type ProjectDocument,
  RESEARCH_VERIFICATION_WARNING,
} from "../projects/schema";

const TRACK_COLORS = ["#26d9ff", "#ff674d", "#faca46", "#b698ff"] as const;

export function trackColor(id: number): string {
  return TRACK_COLORS[Math.abs(id - 1) % TRACK_COLORS.length];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export type ChartSvgOptions = {
  width?: number;
  height?: number;
  gapThresholdS?: number;
  selectedTrackId?: number;
};

/**
 * Generates a standalone, deterministic SVG chart of Speed vs. Time.
 * Splits polylines across time gaps and unavailable (NaN) derivatives so gaps are never interpolated.
 */
export function buildSpeedChartSvg(
  project: VisualProject,
  paths: Point[][],
  options?: ChartSvgOptions,
): string {
  const width = options?.width ?? 760;
  const height = options?.height ?? 320;
  const margin = { top: 44, right: 24, bottom: 52, left: 62 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const gapThreshold =
    options?.gapThresholdS ?? 1.55 / Math.max(0.1, project.timing.sampleRateHz);
  const duration = Math.max(
    0.1,
    project.timing.durationS,
    ...paths.flat().map((p) => p.t),
  );
  const finiteSpeeds = paths
    .flat()
    .map((p) => p.speed)
    .filter((v) => Number.isFinite(v));
  const maxSpeed = Math.max(1, ...finiteSpeeds) * 1.1;

  const sx = (t: number) => margin.left + (t / duration) * plotW;
  const sy = (v: number) => margin.top + plotH - (v / maxSpeed) * plotH;

  const gridLines: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const val = (maxSpeed * i) / 4;
    const y = sy(val);
    gridLines.push(
      `<line x1="${margin.left}" y1="${y.toFixed(1)}" x2="${width - margin.right}" y2="${y.toFixed(1)}" stroke="#263240" stroke-width="1"/>`,
      `<text x="${margin.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#a0aec0" font-size="11">${val.toFixed(1)}</text>`,
    );
  }
  for (let i = 0; i <= 5; i++) {
    const tVal = (duration * i) / 5;
    const x = sx(tVal);
    gridLines.push(
      `<line x1="${x.toFixed(1)}" y1="${margin.top}" x2="${x.toFixed(1)}" y2="${margin.top + plotH}" stroke="#263240" stroke-width="1" stroke-dasharray="3 3"/>`,
      `<text x="${x.toFixed(1)}" y="${margin.top + plotH + 18}" text-anchor="middle" fill="#a0aec0" font-size="11">${tVal.toFixed(2)} s</text>`,
    );
  }

  const seriesElements: string[] = [];
  let unavailableCount = 0;

  for (const track of paths) {
    if (track.length === 0) continue;
    const id = track[0].id;
    const stroke = trackColor(id);
    const isSelected =
      (options?.selectedTrackId ?? project.selectedTrackId) === id;
    const segments: Point[][] = [];
    let currentSeg: Point[] = [];

    for (let i = 0; i < track.length; i++) {
      const pt = track[i];
      if (!Number.isFinite(pt.speed)) {
        unavailableCount++;
        if (currentSeg.length > 0) {
          segments.push(currentSeg);
          currentSeg = [];
        }
        continue;
      }
      const prev = currentSeg[currentSeg.length - 1];
      if (prev && pt.t - prev.t > gapThreshold) {
        segments.push(currentSeg);
        currentSeg = [pt];
      } else {
        currentSeg.push(pt);
      }
    }
    if (currentSeg.length > 0) segments.push(currentSeg);

    for (const seg of segments) {
      if (seg.length >= 2) {
        const pts = seg
          .map((p) => `${sx(p.t).toFixed(2)},${sy(p.speed).toFixed(2)}`)
          .join(" ");
        seriesElements.push(
          `<polyline fill="none" stroke="${stroke}" stroke-width="${isSelected ? 2.5 : 1.5}" opacity="${isSelected ? 1 : 0.75}" points="${pts}"/>`,
        );
      }
      for (const pt of seg) {
        seriesElements.push(
          `<circle cx="${sx(pt.t).toFixed(2)}" cy="${sy(pt.speed).toFixed(2)}" r="${isSelected ? 2.8 : 2}" fill="${stroke}"/>`,
        );
      }
    }
  }

  // Uncertainty interval marker at currentTimeS if available
  let intervalMarkup = "";
  const [lo, hi] = project.uncertainty.interval;
  if (
    typeof lo === "number" &&
    typeof hi === "number" &&
    Number.isFinite(lo) &&
    Number.isFinite(hi)
  ) {
    const cx = sx(Math.min(duration, Math.max(0, project.currentTimeS)));
    const yLo = sy(Math.min(maxSpeed, Math.max(0, lo)));
    const yHi = sy(Math.min(maxSpeed, Math.max(0, hi)));
    intervalMarkup = `<line x1="${cx.toFixed(1)}" y1="${yLo.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yHi.toFixed(1)}" stroke="#fbbf24" stroke-width="3" opacity="0.85"/>`;
  }

  const cursorX = sx(Math.min(duration, Math.max(0, project.currentTimeS)));
  const unitLabel = `${project.unit}/s`;
  const subtitle = `Project ${project.projectId} · ${project.engine} · ${project.timing.sampleRateHz} Hz${unavailableCount > 0 ? ` · ${unavailableCount} unavailable samples omitted` : ""}`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Arial, sans-serif">`,
    `<rect width="${width}" height="${height}" fill="#0d1520" rx="8"/>`,
    `<text x="${margin.left}" y="22" fill="#f1f5f9" font-size="14" font-weight="bold">Speed vs. Time (${escapeXml(unitLabel)})</text>`,
    `<text x="${margin.left}" y="37" fill="#a0aec0" font-size="10">${escapeXml(subtitle)}</text>`,
    ...gridLines,
    `<line x1="${cursorX.toFixed(1)}" y1="${margin.top}" x2="${cursorX.toFixed(1)}" y2="${margin.top + plotH}" stroke="#fb7185" stroke-width="1.2" stroke-dasharray="4 3"/>`,
    ...seriesElements,
    intervalMarkup,
    `<text x="16" y="${margin.top + plotH / 2}" fill="#a0aec0" font-size="11" transform="rotate(-90 16 ${margin.top + plotH / 2})" text-anchor="middle">Speed (${escapeXml(unitLabel)})</text>`,
    `<text x="${width - margin.right}" y="${height - 10}" text-anchor="end" fill="#94a3b8" font-size="9">${escapeXml(RESEARCH_VERIFICATION_WARNING)}</text>`,
    `</svg>`,
  ].join("\n");
}

/**
 * Generates a standalone, deterministic top-down SVG trajectory chart (X vs. Y).
 */
export function buildTrajectoryChartSvg(
  project: VisualProject,
  paths: Point[][],
  options?: ChartSvgOptions,
): string {
  const width = options?.width ?? 760;
  const height = options?.height ?? 380;
  const margin = { top: 44, right: 24, bottom: 52, left: 62 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const gapThreshold =
    options?.gapThresholdS ?? 1.55 / Math.max(0.1, project.timing.sampleRateHz);

  const allPts = paths
    .flat()
    .filter((p) => Number.isFinite(p.X) && Number.isFinite(p.Y));
  const xs = allPts.map((p) => p.X);
  const ys = allPts.map((p) => p.Y);
  const minX = xs.length ? Math.min(...xs) : -10;
  const maxX = xs.length ? Math.max(...xs) : 10;
  const minY = ys.length ? Math.min(...ys) : -10;
  const maxY = ys.length ? Math.max(...ys) : 10;
  const span = Math.max(1, maxX - minX, maxY - minY) * 1.15;
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const scale = Math.min(plotW / span, plotH / span);
  const sx = (x: number) => margin.left + plotW / 2 + (x - midX) * scale;
  const sy = (y: number) => margin.top + plotH / 2 - (y - midY) * scale;

  const elements: string[] = [];
  for (const track of paths) {
    if (track.length === 0) continue;
    const stroke = trackColor(track[0].id);
    let seg: Point[] = [];
    const flush = () => {
      if (seg.length >= 2) {
        const pts = seg
          .map((p) => `${sx(p.X).toFixed(2)},${sy(p.Y).toFixed(2)}`)
          .join(" ");
        elements.push(
          `<polyline fill="none" stroke="${stroke}" stroke-width="2.2" points="${pts}"/>`,
        );
      }
      for (const p of seg) {
        elements.push(
          `<circle cx="${sx(p.X).toFixed(2)}" cy="${sy(p.Y).toFixed(2)}" r="2.2" fill="${stroke}"/>`,
        );
      }
      seg = [];
    };

    for (const p of track) {
      if (!Number.isFinite(p.X) || !Number.isFinite(p.Y)) {
        flush();
        continue;
      }
      const prev = seg[seg.length - 1];
      if (prev && p.t - prev.t > gapThreshold) flush();
      seg.push(p);
    }
    flush();
  }

  // Counterfactual braking trajectory if active
  if (project.simulation) {
    const { origin, delayS, speedMs, mu } = project.simulation;
    const simPts: string[] = [];
    for (let step = 0; step <= 20; step++) {
      const dt =
        (step / 20) * Math.max(0.5, project.timing.durationS - origin.t);
      const dist = stop(speedMs, delayS, mu, dt);
      const gx = origin.X + dist * Math.cos(origin.angle);
      const gy = origin.Y + dist * Math.sin(origin.angle);
      simPts.push(`${sx(gx).toFixed(2)},${sy(gy).toFixed(2)}`);
    }
    elements.push(
      `<polyline fill="none" stroke="#c084fc" stroke-width="2" stroke-dasharray="5 4" points="${simPts.join(" ")}"/>`,
    );
  }

  const subtitle = `Coordinate frame: ${project.coordinateFrame} (${project.unit}) · Project ${project.projectId}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Arial, sans-serif">`,
    `<rect width="${width}" height="${height}" fill="#0d1520" rx="8"/>`,
    `<rect x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}" fill="#101c29" stroke="#263240"/>`,
    `<text x="${margin.left}" y="22" fill="#f1f5f9" font-size="14" font-weight="bold">Top-Down Trajectories (${escapeXml(project.unit)})</text>`,
    `<text x="${margin.left}" y="37" fill="#a0aec0" font-size="10">${escapeXml(subtitle)}</text>`,
    ...elements,
    `<text x="${margin.left + plotW / 2}" y="${height - 24}" text-anchor="middle" fill="#a0aec0" font-size="11">X (${escapeXml(project.unit)})</text>`,
    `<text x="18" y="${margin.top + plotH / 2}" fill="#a0aec0" font-size="11" transform="rotate(-90 18 ${margin.top + plotH / 2})" text-anchor="middle">Y (${escapeXml(project.unit)})</text>`,
    `<text x="${width - margin.right}" y="${height - 8}" text-anchor="end" fill="#94a3b8" font-size="9">${escapeXml(RESEARCH_VERIFICATION_WARNING)}</text>`,
    `</svg>`,
  ].join("\n");
}

/**
 * Browser-only helper to rasterize an SVG string into a PNG Blob.
 */
export async function svgToPngBlob(
  svgString: string,
  width = 760,
  height = 360,
): Promise<Blob> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    throw new Error("PNG rasterization requires a browser DOM.");
  }
  const svgBlob = new Blob([svgString], {
    type: "image/svg+xml;charset=utf-8",
  });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Failed to load SVG into image."));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable.");
    ctx.drawImage(img, 0, 0, width, height);
    return await canvasToPngBlob(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function canvasToPngBlob(
  canvas: HTMLCanvasElement,
): Promise<Blob> {
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Canvas PNG encoding failed."));
    }, "image/png");
  });
}

export function captureVideoFrameDataUrl(
  video: HTMLVideoElement,
  options?: { width?: number; height?: number },
): string | null {
  if (typeof document === "undefined" || video.readyState < 2) return null;
  const width = options?.width ?? 640;
  const height = options?.height ?? 360;
  const aspect =
    video.videoWidth > 0 && video.videoHeight > 0
      ? video.videoWidth / video.videoHeight
      : width / height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#080c12";
  ctx.fillRect(0, 0, width, height);
  const fitHeight = Math.min(width / aspect, height);
  const fitWidth = fitHeight * aspect;
  ctx.drawImage(
    video,
    (width - fitWidth) / 2,
    (height - fitHeight) / 2,
    fitWidth,
    fitHeight,
  );
  return canvas.toDataURL("image/png");
}

export type VisualProject = Pick<
  ProjectDocument,
  | "projectId"
  | "schemaVersion"
  | "appVersion"
  | "unit"
  | "coordinateFrame"
  | "currentTimeS"
  | "selectedTrackId"
  | "engine"
  | "simulation"
> & {
  timing: Pick<ProjectDocument["timing"], "sampleRateHz" | "durationS">;
  uncertainty: { interval: readonly (number | null)[] };
};
