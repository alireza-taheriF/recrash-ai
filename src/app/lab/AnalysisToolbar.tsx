"use client";
import type { RefObject } from "react";
import { fmt } from "./format";

export function AnalysisToolbar({
  cpuOnly, onCpuOnly,
  fileRef,
  busy,
  mode,
  analysisWidth,
  start,
  end,
  hz,
  duration,
  videoWidth,
  videoHeight,
  message,
  onSelectFile,
  onChangeMode,
  onChangeWidth,
  onChangeStart,
  onChangeEnd,
  onChangeHz,
  onRunOrCancel,
}: {
  cpuOnly: boolean;
  onCpuOnly: (next: boolean) => void;
  fileRef: RefObject<HTMLInputElement | null>;
  busy: boolean;
  mode: "YOLOX" | "Color";
  analysisWidth: number;
  start: number;
  end: number;
  hz: number;
  duration: number;
  videoWidth: number | undefined;
  videoHeight: number | undefined;
  message: string;
  onSelectFile: (file: File) => void;
  onChangeMode: (mode: "YOLOX" | "Color") => void;
  onChangeWidth: (width: number) => void;
  onChangeStart: (start: number) => void;
  onChangeEnd: (end: number) => void;
  onChangeHz: (hz: number) => void;
  onRunOrCancel: () => void;
}) {
  return (
    <article>
      <div className="bar">
        <input
          type="file"
          accept="video/*"
          disabled={busy}
          ref={fileRef}
          onChange={(e) => {
            if (e.target.files?.[0]) onSelectFile(e.target.files[0]);
            e.target.value = "";
          }}
        />
        <select
          disabled={busy} aria-label="Detector"
          value={mode}
          onChange={(e) =>
            onChangeMode(e.target.value === "Color" ? "Color" : "YOLOX")
          }
        >
          <option>YOLOX</option>
          <option>Color</option>
        </select>
        <select
          disabled={busy} aria-label="Analysis width"
          value={analysisWidth}
          onChange={(e) => onChangeWidth(+e.target.value)}
        >
          {[320, 480, 960].map((w) => (
            <option key={w} value={w}>
              {w}px
            </option>
          ))}
        </select>
        {(
          [
            ["Start", start, onChangeStart],
            ["End", end, onChangeEnd],
            ["Hz", hz, onChangeHz],
          ] as const
        ).map(([label, value, setter]) => (
          <label key={label}>
            {label}{" "}
            <input
              type="number" disabled={busy} step="any"
              value={value}
              onChange={(e) => setter(+e.target.value)}
            />
          </label>
        ))}
        {mode === "YOLOX" && (
          <label><input disabled={busy} type="checkbox" checked={cpuOnly}
            onChange={(e) => onCpuOnly(e.target.checked)} /> CPU only</label>
        )}
        <button className="primary" onClick={onRunOrCancel}>
          {busy ? "Cancel" : "Run analysis"}
        </button>
      </div>
      <p role="status">
        {mode === "YOLOX" && hz > 0 && 1 / hz > 0.6 && (
          <strong>
            Samples exceed the 0.6 s tracking window. Use at least 2 Hz to link
            observations.{" "}
          </strong>
        )}
        {message} · {videoWidth} × {videoHeight} · {fmt(duration)} s ·{" "}
        {Math.ceil((end - start) * hz)} requested samples ·{" "}
        {mode === "Color" ? "RGB worker" : "YOLOX-Nano 0.1.1rc0"}
      </p>
    </article>
  );
}
