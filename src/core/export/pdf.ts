import { jsPDF } from "jspdf";
import { stop, type Point } from "../math";
import { RESEARCH_VERIFICATION_WARNING } from "../projects/schema";
import { formatNumberOrUnavailable, type ExportContext } from "./types";

export type PdfReportMetadata = {
  projectId: string;
  schemaVersion: string;
  appVersion: string;
  generatedAtIso: string;
  sourceSha256: string | null;
  pageCount: number;
  includedSourceFrame: boolean;
  includedSceneFrame: boolean;
  warning: typeof RESEARCH_VERIFICATION_WARNING;
};

export type BuiltPdfReport = {
  doc: jsPDF;
  bytes: Uint8Array;
  filename: string;
  metadata: PdfReportMetadata;
};

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 14;
const CONTENT_W = PAGE_W - MARGIN * 2;
const HEADER_BOTTOM = 20;
const FOOTER_TOP = 283;

const PALETTE: Record<number, [number, number, number]> = {
  1: [14, 145, 198],
  2: [217, 74, 56],
  3: [204, 146, 18],
  4: [130, 92, 214],
};

function rgbForTrack(id: number): [number, number, number] {
  return PALETTE[(Math.abs(id - 1) % 4) + 1] ?? [14, 145, 198];
}

function detectImageFormat(dataUrl: string): "PNG" | "JPEG" | null {
  if (/^data:image\/png;base64,/i.test(dataUrl)) return "PNG";
  if (/^data:image\/jpe?g;base64,/i.test(dataUrl)) return "JPEG";
  return null;
}

/**
 * Computes a deterministic 32-character uppercase hex file ID so identical inputs
 * produce byte-for-byte reproducible PDF output.
 */
function deterministicFileId(seedText: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let i = 0; i < seedText.length; i++) {
    const ch = seedText.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ (ch + i * 17), 0x27d4eb2f) >>> 0;
  }
  return [h1, h2, h3, h4]
    .map((n) => n.toString(16).toUpperCase().padStart(8, "0"))
    .join("");
}

/**
 * Generates a reproducible, paginated multi-page PDF analysis report.
 * Enforces source-media approval gating, preserves unavailable derivatives,
 * and embeds the exact research verification warning on every page.
 */
export function buildAnalysisPdf(context: ExportContext): BuiltPdfReport {
  const { project, paths } = context;
  const generatedAtIso = context.generatedAtIso ?? new Date().toISOString();
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
    compress: false,
  });

  // Set deterministic document metadata & file ID for byte-for-byte reproducibility
  doc.setProperties({
    title: `ReCrash AI Report - ${project.title}`,
    subject: RESEARCH_VERIFICATION_WARNING,
    author: "ReCrash AI",
    creator: `ReCrash AI v${project.appVersion} (schema ${project.schemaVersion})`,
  });
  const deterministicDate = new Date(generatedAtIso);
  if (!Number.isNaN(deterministicDate.getTime())) {
    doc.setCreationDate(deterministicDate);
  }
  doc.setFileId(
    deterministicFileId(
      `${project.projectId}|${project.schemaVersion}|${generatedAtIso}`,
    ),
  );

  let y = HEADER_BOTTOM + 4;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > FOOTER_TOP - 4) {
      doc.addPage();
      y = HEADER_BOTTOM + 4;
    }
  };

  const sectionHeading = (title: string) => {
    ensureSpace(12);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(18, 33, 53);
    doc.text(title, MARGIN, y);
    y += 1.5;
    doc.setDrawColor(190, 206, 222);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, y, PAGE_W - MARGIN, y);
    y += 5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(45, 58, 74);
  };

  const writeWrapped = (text: string, indent = 0, lineHeight = 4.4) => {
    const lines: string[] = doc.splitTextToSize(text, CONTENT_W - indent);
    for (const line of lines) {
      ensureSpace(lineHeight + 1);
      doc.text(line, MARGIN + indent, y);
      y += lineHeight;
    }
  };

  // --- PAGE 1: Header Banner, Warning, Metadata, Frames ---
  doc.setFillColor(12, 24, 38);
  doc.rect(MARGIN, y - 2, CONTENT_W, 20, "F");
  doc.setTextColor(241, 245, 249);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text("ReCrash AI - Kinematic Reconstruction Report", MARGIN + 4, y + 6);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(160, 196, 224);
  doc.text(
    `Project ID: ${project.projectId}   |   App v${project.appVersion}   |   Schema v${project.schemaVersion}`,
    MARGIN + 4,
    y + 13,
  );
  y += 22;

  // Exact research verification warning banner
  doc.setFillColor(254, 243, 199);
  doc.setDrawColor(217, 119, 6);
  doc.setLineWidth(0.35);
  doc.rect(MARGIN, y, CONTENT_W, 9, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(146, 64, 14);
  doc.text(RESEARCH_VERIFICATION_WARNING, MARGIN + 3, y + 5.8);
  y += 14;

  // Provenance & Metadata Grid
  sectionHeading("1. Provenance, Identification & Timing");
  const metaRows: [string, string][] = [
    ["Title", project.title],
    ["Project ID", project.projectId],
    ["Generated (UTC)", generatedAtIso],
    ["App / Schema Version", `v${project.appVersion} / v${project.schemaVersion}`],
    [
      "Source Media",
      `${project.source.name} (${project.source.kind}${project.source.widthPx && project.source.heightPx ? `, ${project.source.widthPx}x${project.source.heightPx} px` : ""})`,
    ],
    [
      "Source SHA-256",
      project.source.sha256 ? project.source.sha256 : "Unavailable",
    ],
    ["Analysis Engine", project.engine],
    [
      "Coordinate Frame & Unit",
      `${project.coordinateFrame} (${project.unit})`,
    ],
    [
      "Timing",
      `${project.timing.sampleRateHz} Hz | ${formatNumberOrUnavailable(project.timing.startS, 2)}-${formatNumberOrUnavailable(project.timing.endS, 2)} s (duration ${formatNumberOrUnavailable(project.timing.durationS, 2)} s) | source: ${project.timing.source}`,
    ],
    [
      "Selected Track & Time",
      `V-${String(project.selectedTrackId).padStart(2, "0")} at t = ${formatNumberOrUnavailable(project.currentTimeS, 3)} s | derivative window: ${project.smooth ? "wide" : "short"}`,
    ],
  ];

  for (const [label, value] of metaRows) {
    ensureSpace(5);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(`${label}:`, MARGIN, y);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(51, 65, 85);
    const wrapped: string[] = doc.splitTextToSize(value, CONTENT_W - 44);
    for (let i = 0; i < wrapped.length; i++) {
      if (i > 0) {
        y += 4;
        ensureSpace(4.5);
      }
      doc.text(wrapped[i], MARGIN + 44, y);
    }
    y += 4.6;
  }
  y += 3;

  // Source & 3D Scene Frames
  sectionHeading("2. Reference Frames (Original & 3D Scene)");
  ensureSpace(58);
  const frameW = (CONTENT_W - 6) / 2;
  const frameH = 48;

  const canIncludeSourceFrame = Boolean(
    context.sourceFrameDataUrl &&
      (project.source.approvedForExport ||
        context.includeUnapprovedSourceFrame === true),
  );
  const sourceFormat =
    canIncludeSourceFrame && context.sourceFrameDataUrl
      ? detectImageFormat(context.sourceFrameDataUrl)
      : null;
  const sceneFormat = context.sceneFrameDataUrl
    ? detectImageFormat(context.sceneFrameDataUrl)
    : null;

  let includedSourceFrame = false;
  let includedSceneFrame = false;

  // Left box: Original frame
  doc.setDrawColor(180, 195, 210);
  doc.setFillColor(244, 248, 252);
  doc.rect(MARGIN, y, frameW, frameH, "FD");
  if (sourceFormat && context.sourceFrameDataUrl) {
    try {
      doc.addImage(
        context.sourceFrameDataUrl,
        sourceFormat,
        MARGIN + 1,
        y + 1,
        frameW - 2,
        frameH - 2,
      );
      includedSourceFrame = true;
    } catch {
      includedSourceFrame = false;
    }
  }
  if (!includedSourceFrame) {
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    const reason =
      context.sourceFrameDataUrl && !canIncludeSourceFrame
        ? "Source frame excluded (unapproved local media)"
        : "Original source frame unavailable";
    doc.text(reason, MARGIN + frameW / 2, y + frameH / 2, { align: "center" });
  }
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Original frame (${project.source.kind}) at ${formatNumberOrUnavailable(project.currentTimeS, 3)} s`,
    MARGIN,
    y + frameH + 4.5,
  );

  // Right box: 3D Scene frame
  const rightX = MARGIN + frameW + 6;
  doc.setDrawColor(180, 195, 210);
  doc.setFillColor(244, 248, 252);
  doc.rect(rightX, y, frameW, frameH, "FD");
  if (sceneFormat && context.sceneFrameDataUrl) {
    try {
      doc.addImage(
        context.sceneFrameDataUrl,
        sceneFormat,
        rightX + 1,
        y + 1,
        frameW - 2,
        frameH - 2,
      );
      includedSceneFrame = true;
    } catch {
      includedSceneFrame = false;
    }
  }
  if (!includedSceneFrame) {
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text("3D scene capture unavailable", rightX + frameW / 2, y + frameH / 2, {
      align: "center",
    });
  }
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `3D reconstruction (${project.coordinateFrame})`,
    rightX,
    y + frameH + 4.5,
  );
  y += frameH + 10;

  // --- PAGE 2: Vector Charts, Calibration, Uncertainty, Simulation ---
  doc.addPage();
  y = HEADER_BOTTOM + 4;

  sectionHeading(`3. Speed vs. Time Chart (${project.unit}/s)`);
  drawSpeedChartVector(doc, project, paths, MARGIN, y, CONTENT_W, 56);
  y += 63;

  sectionHeading(`4. Top-Down Trajectory Plot (${project.unit})`);
  drawTrajectoryChartVector(doc, project, paths, MARGIN, y, CONTENT_W, 60);
  y += 67;

  sectionHeading("5. Calibration, Uncertainty & Counterfactual Simulation");
  if (project.calibration.fit) {
    const fit = project.calibration.fit;
    writeWrapped(
      `Calibration (Normalized DLT): ${project.calibration.points.length} reference points | fit RMSE ${formatNumberOrUnavailable(fit.rmsePx, 3)} px / ${formatNumberOrUnavailable(fit.rmseM, 3)} m | condition ratio ${formatNumberOrUnavailable(fit.condition, 2)}. Four exact references do not independently verify accuracy.`,
    );
  } else {
    writeWrapped(
      `Calibration: Uncalibrated (${project.calibration.points.length} reference points). Coordinates remain in image analysis pixels (${project.unit}).`,
    );
  }

  if (project.closestApproach) {
    writeWrapped(
      `Closest Approach (sampled proxies only, contact unconfirmed): ${formatNumberOrUnavailable(project.closestApproach.distance, 3)} ${project.closestApproach.unit} at t = ${formatNumberOrUnavailable(project.closestApproach.t, 3)} s.`,
    );
  } else {
    writeWrapped("Closest Approach: Unavailable (fewer than two synchronized tracks).");
  }

  const [q05, q95, rejected] =
    project.uncertainty.interval.length === 3
      ? project.uncertainty.interval
      : [null, null, 0];
  writeWrapped(
    `Uncertainty (Image Perturbation Monte Carlo): pixel sigma = ${project.uncertainty.noisePx} px | seed = ${project.uncertainty.seed} | samples = ${project.uncertainty.samples} | empirical 5-95% speed interval = ${formatNumberOrUnavailable(q05, 3)} to ${formatNumberOrUnavailable(q95, 3)} ${project.unit}/s | rejected = ${rejected}.`,
  );

  if (project.simulation) {
    const sim = project.simulation;
    const stopDist = stop(sim.speedMs, sim.delayS, sim.mu);
    writeWrapped(
      `Counterfactual Simulation (Straight Braking): Track V-${String(sim.origin.id).padStart(2, "0")} from t = ${formatNumberOrUnavailable(sim.origin.t, 3)} s at (${formatNumberOrUnavailable(sim.origin.X, 2)}, ${formatNumberOrUnavailable(sim.origin.Y, 2)}) ${project.unit} | initial speed = ${formatNumberOrUnavailable(sim.speedMs, 2)} m/s | reaction delay = ${formatNumberOrUnavailable(sim.delayS, 2)} s | friction mu = ${formatNumberOrUnavailable(sim.mu, 2)} | stopping distance = ${formatNumberOrUnavailable(stopDist, 2)} m.`,
    );
  } else {
    writeWrapped("Counterfactual Simulation: None active.");
  }

  // --- PAGE 3+: Scientific Assumptions, Edit Audit Log, Paginated Track Table ---
  doc.addPage();
  y = HEADER_BOTTOM + 4;

  sectionHeading("6. Scientific Assumptions & Limitations");
  project.assumptions.forEach((assumption, idx) => {
    writeWrapped(`${idx + 1}. ${assumption}`, 2, 4.3);
  });
  y += 3;

  sectionHeading(`7. Manual Edit Audit Log (${project.edits.length} entries)`);
  if (project.edits.length === 0) {
    writeWrapped("No manual observation edits recorded.");
  } else {
    project.edits.forEach((edit, idx) => {
      writeWrapped(
        `${idx + 1}. [${edit.timestampIso}] (${edit.action}) ${edit.summary}`,
        2,
        4.2,
      );
    });
  }
  y += 4;

  const allSamples = paths.flat();
  sectionHeading(
    `8. Track Measurements Table (${allSamples.length} samples | units: ${project.unit}, ${project.unit}/s, ${project.unit}/s^2)`,
  );

  const colX = [MARGIN, MARGIN + 16, MARGIN + 35, MARGIN + 60, MARGIN + 85, MARGIN + 114, MARGIN + 144];
  const headers = [
    "Track",
    "Time (s)",
    `X (${project.unit})`,
    `Y (${project.unit})`,
    `Speed (${project.unit}/s)`,
    `Acc (${project.unit}/s^2)`,
    "Label",
  ];

  const drawTableHeader = () => {
    doc.setFillColor(232, 240, 248);
    doc.rect(MARGIN, y - 3.5, CONTENT_W, 5.5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(18, 33, 53);
    headers.forEach((h, i) => doc.text(h, colX[i] + 1, y));
    y += 4.2;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(45, 58, 74);
  };

  if (allSamples.length === 0) {
    writeWrapped("No track observations available.");
  } else {
    ensureSpace(12);
    drawTableHeader();
    for (const pt of allSamples) {
      if (y + 4.5 > FOOTER_TOP - 3) {
        doc.addPage();
        y = HEADER_BOTTOM + 6;
        drawTableHeader();
      }
      doc.text(`V-${String(pt.id).padStart(2, "0")}`, colX[0] + 1, y);
      doc.text(formatNumberOrUnavailable(pt.t, 3), colX[1] + 1, y);
      doc.text(formatNumberOrUnavailable(pt.X, 3), colX[2] + 1, y);
      doc.text(formatNumberOrUnavailable(pt.Y, 3), colX[3] + 1, y);
      doc.text(formatNumberOrUnavailable(pt.speed, 3, "unavailable"), colX[4] + 1, y);
      doc.text(formatNumberOrUnavailable(pt.acc, 3, "unavailable"), colX[5] + 1, y);
      doc.text(pt.label.slice(0, 14), colX[6] + 1, y);
      y += 4.1;
    }
  }

  // Stamp running header & footer with exact warning on EVERY page
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    if (p > 1) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `ReCrash AI v${project.appVersion} | ${project.projectId} | ${project.title}`,
        MARGIN,
        11,
      );
      doc.setDrawColor(215, 224, 234);
      doc.setLineWidth(0.2);
      doc.line(MARGIN, 13.5, PAGE_W - MARGIN, 13.5);
    }
    doc.setDrawColor(215, 224, 234);
    doc.setLineWidth(0.2);
    doc.line(MARGIN, FOOTER_TOP, PAGE_W - MARGIN, FOOTER_TOP);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(RESEARCH_VERIFICATION_WARNING, MARGIN, FOOTER_TOP + 5);
    doc.text(`Page ${p} of ${pageCount}`, PAGE_W - MARGIN, FOOTER_TOP + 5, {
      align: "right",
    });
  }

  const arrayBuffer = doc.output("arraybuffer");
  return {
    doc,
    bytes: new Uint8Array(arrayBuffer),
    filename: `${project.projectId}-report.pdf`,
    metadata: {
      projectId: project.projectId,
      schemaVersion: project.schemaVersion,
      appVersion: project.appVersion,
      generatedAtIso,
      sourceSha256: project.source.sha256 ?? null,
      pageCount,
      includedSourceFrame,
      includedSceneFrame,
      warning: RESEARCH_VERIFICATION_WARNING,
    },
  };
}

function drawSpeedChartVector(
  doc: jsPDF,
  project: ExportContext["project"],
  paths: Point[][],
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const padL = 14;
  const padR = 4;
  const padT = 4;
  const padB = 9;
  const plotX = x + padL;
  const plotY = y + padT;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.rect(plotX, plotY, plotW, plotH, "FD");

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
  const gapThreshold = 1.55 / Math.max(0.1, project.timing.sampleRateHz);

  const sx = (t: number) => plotX + (t / duration) * plotW;
  const sy = (v: number) => plotY + plotH - (v / maxSpeed) * plotH;

  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  for (let i = 0; i <= 3; i++) {
    const val = (maxSpeed * i) / 3;
    const py = sy(val);
    doc.setDrawColor(226, 232, 240);
    doc.line(plotX, py, plotX + plotW, py);
    doc.text(val.toFixed(1), plotX - 1.5, py + 1, { align: "right" });
  }
  for (let i = 0; i <= 4; i++) {
    const tv = (duration * i) / 4;
    const px = sx(tv);
    doc.text(`${tv.toFixed(1)}s`, px, plotY + plotH + 4.5, { align: "center" });
  }

  for (const track of paths) {
    if (!track.length) continue;
    const [r, g, b] = rgbForTrack(track[0].id);
    doc.setDrawColor(r, g, b);
    doc.setFillColor(r, g, b);
    doc.setLineWidth(0.45);
    let prev: Point | null = null;
    for (const pt of track) {
      if (!Number.isFinite(pt.speed)) {
        prev = null;
        continue;
      }
      if (prev && pt.t - prev.t <= gapThreshold) {
        doc.line(sx(prev.t), sy(prev.speed), sx(pt.t), sy(pt.speed));
      }
      doc.circle(sx(pt.t), sy(pt.speed), 0.55, "F");
      prev = pt;
    }
  }
}

function drawTrajectoryChartVector(
  doc: jsPDF,
  project: ExportContext["project"],
  paths: Point[][],
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const padL = 14;
  const padR = 4;
  const padT = 4;
  const padB = 9;
  const plotX = x + padL;
  const plotY = y + padT;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.rect(plotX, plotY, plotW, plotH, "FD");

  const pts = paths
    .flat()
    .filter((p) => Number.isFinite(p.X) && Number.isFinite(p.Y));
  const minX = pts.length ? Math.min(...pts.map((p) => p.X)) : -10;
  const maxX = pts.length ? Math.max(...pts.map((p) => p.X)) : 10;
  const minY = pts.length ? Math.min(...pts.map((p) => p.Y)) : -10;
  const maxY = pts.length ? Math.max(...pts.map((p) => p.Y)) : 10;
  const span = Math.max(1, maxX - minX, maxY - minY) * 1.15;
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const scale = Math.min(plotW / span, plotH / span);
  const gapThreshold = 1.55 / Math.max(0.1, project.timing.sampleRateHz);

  const sx = (vx: number) => plotX + plotW / 2 + (vx - midX) * scale;
  const sy = (vy: number) => plotY + plotH / 2 - (vy - midY) * scale;

  for (const track of paths) {
    if (!track.length) continue;
    const [r, g, b] = rgbForTrack(track[0].id);
    doc.setDrawColor(r, g, b);
    doc.setFillColor(r, g, b);
    doc.setLineWidth(0.45);
    let prev: Point | null = null;
    for (const pt of track) {
      if (!Number.isFinite(pt.X) || !Number.isFinite(pt.Y)) {
        prev = null;
        continue;
      }
      if (prev && pt.t - prev.t <= gapThreshold) {
        doc.line(sx(prev.X), sy(prev.Y), sx(pt.X), sy(pt.Y));
      }
      doc.circle(sx(pt.X), sy(pt.Y), 0.45, "F");
      prev = pt;
    }
  }

  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `X range: ${minX.toFixed(1)} to ${maxX.toFixed(1)} ${project.unit} | Y range: ${minY.toFixed(1)} to ${maxY.toFixed(1)} ${project.unit}`,
    plotX,
    plotY + plotH + 4.5,
  );
}
