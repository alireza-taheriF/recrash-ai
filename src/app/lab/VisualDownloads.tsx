"use client";
import { useEffect, useRef, useState } from "react";
import type { ExportReport } from "../../types/session";
import type { VisualProject } from "../../core/export/charts";
import type { CanvasRecorderHandle } from "../../core/export/recording";
import { save } from "../../Info";

export function VisualDownloads({
  makeReport,
}: {
  makeReport: () => ExportReport;
}) {
  const [status, setStatus] = useState("");
  const [active, setActive] = useState(false);
  const handle = useRef<CanvasRecorderHandle | null>(null);
  useEffect(
    () => () => {
      const r = handle.current;
      if (r?.supported) r.cancel();
    },
    [],
  );
  async function download(kind: string) {
    try {
      const report = makeReport();
      const s = report.simulation;
      const data: VisualProject = {
        projectId: "track-" + report.id,
        schemaVersion: "2.0.0",
        appVersion: "1.0.0",
        unit: report.unit,
        coordinateFrame:
          report.unit === "m" ? "road_plane_meters" : "image_analysis_pixels",
        currentTimeS: report.time,
        selectedTrackId: report.id,
        engine: report.engine,
        timing: { sampleRateHz: report.hz, durationS: report.duration },
        uncertainty: { interval: report.interval },
        simulation:
          s?.origin && report.unit === "m"
            ? { origin: s.origin, delayS: s.delay, speedMs: s.speed, mu: s.mu }
            : null,
      };
      if (kind === "GLB") {
        const res = await (
          await import("../../core/export/glb")
        ).exportSceneGlb(data, report.paths);
        if (!res.supported) throw Error(res.reason);
        save(
          res.filename,
          new Blob([new Uint8Array(res.bytes)], { type: res.mimeType }),
        );
      } else if (kind === "Record scene") {
        const r = handle.current;
        if (r?.supported) {
          const blob = await r.stop();
          setActive(false);
          handle.current = null;
          save("scene." + (blob.type.includes("mp4") ? "mp4" : "webm"), blob);
        } else {
          const { createCanvasRecorder } =
            await import("../../core/export/recording");
          const next = createCanvasRecorder(
            document.querySelector<HTMLCanvasElement>(".panel canvas"),
            { maxDurationMs: 120000 },
          );
          if (!next.supported) throw Error(next.reason);
          next.start();
          handle.current = next;
          setActive(true);
          setStatus(
            "Recording the 3D canvas only. Play or orbit, then save. Maximum 120 seconds.",
          );
          return;
        }
      } else {
        const charts = await import("../../core/export/charts");
        const speed = kind.startsWith("Speed");
        const svg = (
          speed ? charts.buildSpeedChartSvg : charts.buildTrajectoryChartSvg
        )(data, report.paths);
        const png = kind.endsWith("PNG");
        save(
          (speed ? "speed" : "trajectory") + (png ? ".png" : ".svg"),
          png
            ? await charts.svgToPngBlob(svg, 760, speed ? 320 : 380)
            : new Blob([svg], { type: "image/svg+xml" }),
        );
      }
      setStatus("Download prepared.");
    } catch (e) {
      setStatus(String(e));
    }
  }
  return (
    <details>
      <summary>Charts, 3D and recording</summary>
      <div className="bar">
        {[
          "Speed SVG",
          "Speed PNG",
          "Trajectory SVG",
          "Trajectory PNG",
          "GLB",
          "Record scene",
        ].map((kind) => (
          <button key={kind} onClick={() => download(kind)}>
            {active && kind === "Record scene" ? "Save recording" : kind}
          </button>
        ))}
      </div>
      <small>
        GLB uses illustrative vehicle dimensions. Recording requires WebGL and
        MediaRecorder. <span role="status">{status}</span>
      </small>
    </details>
  );
}
