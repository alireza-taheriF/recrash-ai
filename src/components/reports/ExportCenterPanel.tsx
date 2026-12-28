"use client";

import { useMemo, useRef, useState } from "react";
import {
  FileText,
  Table,
  FileJson,
  Image as ImageIcon,
  Shapes,
  Box,
  Video,
  Square,
} from "lucide-react";
import type { Point } from "../../core/math";
import {
  type ProjectDocument,
  RESEARCH_VERIFICATION_WARNING,
} from "../../core/projects/schema";
import {
  buildAnalysisExportJson,
  buildAnalysisPdf,
  buildSpeedChartSvg,
  buildTracksCsv,
  buildTrajectoryChartSvg,
  createCanvasRecorder,
  detectExportCapabilities,
  exportSceneGlb,
  svgToPngBlob,
  triggerFileDownload,
  type CanvasRecorderHandle,
} from "../../core/export";

export type ExportCenterPanelProps = {
  project: ProjectDocument;
  paths: Point[][];
  includeSourceFrameInPdf?: boolean;
  captureSourceFrame?: () => string | null;
  captureSceneFrame?: () => string | null;
  getRecordingCanvas?: () => HTMLCanvasElement | null;
  onStatusMessage?: (message: string) => void;
};

export function ExportCenterPanel({
  project,
  paths,
  includeSourceFrameInPdf = false,
  captureSourceFrame,
  captureSceneFrame,
  getRecordingCanvas,
  onStatusMessage,
}: ExportCenterPanelProps) {
  const capabilities = useMemo(() => detectExportCapabilities(), []);
  const recorderRef = useRef<CanvasRecorderHandle | null>(null);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [status, setStatus] = useState("");
  const [errorText, setErrorText] = useState("");

  const notify = (msg: string, isError = false) => {
    if (isError) {
      setErrorText(msg);
      setStatus("");
    } else {
      setStatus(msg);
      setErrorText("");
    }
    onStatusMessage?.(msg);
  };

  function handlePdf() {
    setBusy(true);
    try {
      const sourceFrameDataUrl = includeSourceFrameInPdf
        ? captureSourceFrame?.() ?? null
        : null;
      const sceneFrameDataUrl = captureSceneFrame?.() ?? null;
      const built = buildAnalysisPdf({
        project,
        paths,
        sourceFrameDataUrl,
        sceneFrameDataUrl,
        includeUnapprovedSourceFrame: includeSourceFrameInPdf,
      });
      const blob = new Blob([new Uint8Array(built.bytes)], {
        type: "application/pdf",
      });
      triggerFileDownload(built.filename, blob);
      notify(
        `Exported ${built.metadata.pageCount}-page PDF report (${built.filename}).`,
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "PDF export failed.",
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  function handleCsv() {
    const csv = buildTracksCsv(project, paths);
    triggerFileDownload(
      `${project.projectId}-tracks.csv`,
      csv,
      "text/csv;charset=utf-8",
    );
    notify("Exported tracks CSV (unavailable derivatives preserved as empty).");
  }

  function handleJson() {
    try {
      const json = buildAnalysisExportJson(project, paths);
      triggerFileDownload(
        `${project.projectId}-analysis.json`,
        json,
        "application/json;charset=utf-8",
      );
      notify("Exported versioned analysis JSON.");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "JSON export failed.",
        true,
      );
    }
  }

  function handleSvg(kind: "speed" | "trajectory") {
    const svg =
      kind === "speed"
        ? buildSpeedChartSvg(project, paths)
        : buildTrajectoryChartSvg(project, paths);
    triggerFileDownload(
      `${project.projectId}-${kind}.svg`,
      svg,
      "image/svg+xml;charset=utf-8",
    );
    notify(`Exported ${kind} SVG chart.`);
  }

  async function handlePng() {
    if (!capabilities.png.supported) {
      notify(capabilities.png.reason ?? "PNG export unavailable.", true);
      return;
    }
    setBusy(true);
    try {
      const svg = buildSpeedChartSvg(project, paths);
      const blob = await svgToPngBlob(svg, 760, 320);
      triggerFileDownload(`${project.projectId}-speed.png`, blob);
      notify("Exported speed chart PNG.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "PNG export failed.", true);
    } finally {
      setBusy(false);
    }
  }

  async function handleGlb() {
    setBusy(true);
    try {
      const result = await exportSceneGlb(project, paths, { capabilities });
      if (!result.supported) {
        notify(result.reason, true);
        return;
      }
      const blob = new Blob([new Uint8Array(result.bytes)], {
        type: result.mimeType,
      });
      triggerFileDownload(result.filename, blob);
      notify(`Exported 3D scene GLB (${result.filename}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "GLB export failed.", true);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleRecording() {
    if (recording && recorderRef.current && recorderRef.current.supported) {
      try {
        const blob = await recorderRef.current.stop();
        triggerFileDownload(`${project.projectId}-scene.webm`, blob);
        setRecording(false);
        notify("Saved local scene recording (WebM).");
      } catch (err) {
        setRecording(false);
        notify(
          err instanceof Error ? err.message : "Failed to finalize recording.",
          true,
        );
      }
      return;
    }

    const canvas = getRecordingCanvas?.() ?? null;
    const handle = createCanvasRecorder(canvas, { capabilities });
    if (!handle.supported) {
      notify(handle.reason, true);
      return;
    }
    recorderRef.current = handle;
    handle.start();
    setRecording(true);
    notify(`Recording local scene (${handle.mimeType})…`);
  }

  return (
    <article aria-label="Reports and exports">
      <h3>Reports &amp; exports</h3>
      <p>{RESEARCH_VERIFICATION_WARNING}</p>

      <div className="bar">
        <button className="primary" disabled={busy} onClick={handlePdf}>
          <FileText />
          PDF report
        </button>
        <button disabled={busy} onClick={handleCsv}>
          <Table />
          CSV
        </button>
        <button disabled={busy} onClick={handleJson}>
          <FileJson />
          JSON
        </button>
        <button disabled={busy} onClick={() => handleSvg("speed")}>
          <Shapes />
          Speed SVG
        </button>
        <button disabled={busy} onClick={() => handleSvg("trajectory")}>
          <Shapes />
          Trajectory SVG
        </button>
        <button
          disabled={busy || !capabilities.png.supported}
          title={capabilities.png.reason}
          onClick={() => void handlePng()}
        >
          <ImageIcon />
          Chart PNG
        </button>
        <button
          disabled={busy || !capabilities.glb.supported}
          title={capabilities.glb.reason}
          onClick={() => void handleGlb()}
        >
          <Box />
          Scene GLB
        </button>
        <button
          disabled={busy || !capabilities.recording.supported}
          title={capabilities.recording.reason}
          onClick={() => void handleToggleRecording()}
        >
          {recording ? <Square /> : <Video />}
          {recording ? "Stop recording" : "Record scene"}
        </button>
      </div>

      {!capabilities.recording.supported && capabilities.recording.reason && (
        <p style={{ fontSize: 12 }}>
          Recording capability: {capabilities.recording.reason}
        </p>
      )}
      {status && <p style={{ color: "var(--blue)" }}>{status}</p>}
      {errorText && (
        <p role="alert" style={{ color: "#fb7185" }}>
          {errorText}
        </p>
      )}
    </article>
  );
}
