"use client";
import { useEffect, useMemo, useState } from "react";
import type { Box } from "../../core/math";
import {
  buildGeometryOnlyBoxes,
  evaluateScenario,
  formatEvaluationConfigJson,
  formatEvaluationCsv,
  type EvaluationMode,
  type ThroughputMetrics,
  type TruthFrame,
} from "../../core/evaluation";
import { ErrorScatterPlot } from "./ErrorScatterPlot";
import { ErrorHistogram } from "./ErrorHistogram";

export type ValidationDashboardProps = {
  sceneIndex: number;
  rows: Box[];
  initialMode?: EvaluationMode;
  truthFrames?: TruthFrame[] | null;
  throughput?: ThroughputMetrics | null;
  onDownload?: (filename: string, content: string) => void;
};

function defaultDownload(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

const fmt = (value: number | null | undefined, digits = 3, suffix = "") =>
  value !== null && value !== undefined && Number.isFinite(value)
    ? `${value.toFixed(digits)}${suffix}`
    : "—";

const fmtPct = (value: number | null | undefined) =>
  value !== null && value !== undefined && Number.isFinite(value)
    ? `${(value * 100).toFixed(1)}%`
    : "—";

export function ValidationDashboard({
  sceneIndex,
  rows,
  initialMode = "color",
  truthFrames,
  throughput = null,
  onDownload = defaultDownload,
}: ValidationDashboardProps) {
  const [loadedTruth, setLoadedTruth] = useState<{
    k: number;
    frames: TruthFrame[];
  } | null>(
    truthFrames ? { k: sceneIndex, frames: truthFrames } : null,
  );
  const [loadFailed, setLoadFailed] = useState(false);

  const [mode, setMode] = useState<EvaluationMode>(initialMode);
  const [biasPx, setBiasPx] = useState(0);
  const [smooth, setSmooth] = useState(true);
  const [samplingHz, setSamplingHz] = useState(10);
  const [evaluateCoverage, setEvaluateCoverage] = useState(false);
  const [mcNoisePx, setMcNoisePx] = useState(1.5);

  useEffect(() => {
    if (truthFrames) {
      setLoadedTruth({ k: sceneIndex, frames: truthFrames });
      setLoadFailed(false);
      return;
    }
    const controller = new AbortController();
    setLoadFailed(false);
    fetch(`/truth${sceneIndex}.json`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(({ frames }) => setLoadedTruth({ k: sceneIndex, frames }))
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadedTruth(null);
          setLoadFailed(true);
        }
      });
    return () => controller.abort();
  }, [sceneIndex, truthFrames]);

  const activeRows = useMemo(() => {
    if (!loadedTruth || loadedTruth.k !== sceneIndex) return rows;
    if (mode === "geometry-only") {
      return buildGeometryOnlyBoxes(loadedTruth.frames, { samplingHz });
    }
    return rows;
  }, [mode, rows, loadedTruth, sceneIndex, samplingHz]);

  const result = useMemo(() => {
    if (!loadedTruth || loadedTruth.k !== sceneIndex) return null;
    return evaluateScenario(activeRows, loadedTruth.frames, {
      mode,
      biasPx,
      smooth,
      samplingHz,
      evaluateCoverage,
      mcNoisePx,
      throughput,
    });
  }, [
    loadedTruth,
    sceneIndex,
    activeRows,
    mode,
    biasPx,
    smooth,
    samplingHz,
    evaluateCoverage,
    mcNoisePx,
    throughput,
  ]);

  if (loadFailed) {
    return <article>Reference ground-truth data unavailable.</article>;
  }
  if (!result) {
    return <article>Loading synthetic reference data…</article>;
  }

  return (
    <article aria-label="Synthetic validation dashboard">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <h2 style={{ margin: 0 }}>
          Synthetic validation · {result.provenance.mode}
        </h2>
        <span
          style={{
            fontSize: 12,
            padding: "4px 10px",
            borderRadius: 999,
            border: "1px solid var(--line)",
            color: "var(--muted)",
          }}
        >
          Development synthetic benchmark · No real-world accuracy claim
        </span>
      </div>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 14,
          marginTop: 14,
          padding: 12,
          borderRadius: 8,
          background: "var(--bg)",
          border: "1px solid var(--line)",
        }}
      >
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>
            Evaluation mode
          </span>
          <select
            aria-label="Evaluation mode"
            value={mode}
            onChange={(e) => setMode(e.target.value as EvaluationMode)}
          >
            <option value="geometry-only">Geometry-only</option>
            <option value="color">Color (painted targets)</option>
            <option value="neural">Neural (YOLOX + tracker)</option>
          </select>
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>
            First reference offset: {biasPx} px
          </span>
          <input
            aria-label="First reference horizontal offset in pixels"
            type="range"
            min="-30"
            max="30"
            value={biasPx}
            onChange={(e) => setBiasPx(Number(e.target.value))}
          />
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>
            Sampling rate
          </span>
          <select
            aria-label="Sampling rate"
            value={samplingHz}
            onChange={(e) => setSamplingHz(Number(e.target.value))}
          >
            <option value={5}>5 Hz</option>
            <option value={10}>10 Hz</option>
            <option value={20}>20 Hz</option>
          </select>
        </label>

        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 13,
          }}
        >
          <input
            type="checkbox"
            checked={smooth}
            onChange={(e) => setSmooth(e.target.checked)}
          />
          Smooth derivatives (±3 window)
        </label>

        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 13,
          }}
        >
          <input
            type="checkbox"
            checked={evaluateCoverage}
            onChange={(e) => setEvaluateCoverage(e.target.checked)}
          />
          MC 90% coverage (σ={mcNoisePx} px)
        </label>

        {evaluateCoverage && (
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>
              MC noise σ: {mcNoisePx.toFixed(1)} px
            </span>
            <input
              aria-label="Monte Carlo noise standard deviation in pixels"
              type="range"
              min="0.5"
              max="5"
              step="0.5"
              value={mcNoisePx}
              onChange={(e) => setMcNoisePx(Number(e.target.value))}
            />
          </label>
        )}
      </div>

      {!result.calibrationValid ? (
        <p style={{ color: "#f87171", marginTop: 12 }}>
          Invalid calibration. Adjust the reference offset or supply four
          non-collinear reference points.
        </p>
      ) : (
        <>
          <p style={{ marginTop: 12 }}>
            <strong>{result.accounting.matched}</strong> matched of{" "}
            <strong>{result.accounting.total}</strong> eligible target samples (
            {result.accounting.onScreenTotal} on-screen,{" "}
            {result.accounting.offScreenTotal} off-screen) ·{" "}
            <strong>{result.accounting.missing}</strong> missing ·{" "}
            <strong>{result.accounting.excluded}</strong> excluded (
            {result.accounting.exclusionBreakdown.duplicates} dup,{" "}
            {result.accounting.exclusionBreakdown.outOfSchedule} off-tick,{" "}
            {result.accounting.exclusionBreakdown.invalidCoords} invalid,{" "}
            {result.accounting.exclusionBreakdown.unmatchedLabelOrId} unmatched)
          </p>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 10,
              margin: "12px 0",
            }}
          >
            <div
              style={{
                padding: 10,
                borderRadius: 8,
                border: "1px solid var(--line)",
                background: "var(--bg)",
              }}
            >
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                Radial position
              </div>
              <div>MAE: {fmt(result.position.mae, 3, " m")}</div>
              <div>RMSE: {fmt(result.position.rmse, 3, " m")}</div>
              <div>P95: {fmt(result.position.p95, 3, " m")}</div>
            </div>

            <div
              style={{
                padding: 10,
                borderRadius: 8,
                border: "1px solid var(--line)",
                background: "var(--bg)",
              }}
            >
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                Kinematics
              </div>
              <div>Speed MAE: {fmt(result.kinematics.speedMae, 3, " m/s")}</div>
              <div>Acc MAE: {fmt(result.kinematics.accMae, 3, " m/s²")}</div>
              <div>
                Heading MAE: {fmt(result.kinematics.headingMaeRad, 3, " rad")}
              </div>
            </div>

            <div
              style={{
                padding: 10,
                borderRadius: 8,
                border: "1px solid var(--line)",
                background: "var(--bg)",
              }}
            >
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                Detection (IoU ≥ {result.detection.iouThreshold.toFixed(2)})
              </div>
              <div>Precision: {fmtPct(result.detection.precision)}</div>
              <div>Recall: {fmtPct(result.detection.recall)}</div>
              <div>Mean IoU: {fmt(result.detection.meanIoU, 3)}</div>
            </div>

            <div
              style={{
                padding: 10,
                borderRadius: 8,
                border: "1px solid var(--line)",
                background: "var(--bg)",
              }}
            >
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                Identity & coverage
              </div>
              <div>ID switches: {result.identity.idSwitches}</div>
              <div>Fragmentations: {result.identity.trackFragmentations}</div>
              <div>
                MC 90% cov: {fmtPct(result.coverage.empiricalCoverage)}
              </div>
            </div>
          </div>

          <ErrorScatterPlot samples={result.position.samples} />
          <ErrorHistogram bins={result.histogram} />
        </>
      )}

      {result.failures.length > 0 && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>
            Failures & warnings ({result.failures.length})
          </summary>
          <ul style={{ fontSize: 13, color: "var(--muted)" }}>
            {result.failures.slice(0, 20).map((f, i) => (
              <li key={i}>
                [{f.code}] {f.message}
              </li>
            ))}
            {result.failures.length > 20 && (
              <li>…and {result.failures.length - 20} additional entries.</li>
            )}
          </ul>
        </details>
      )}

      <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={() =>
            onDownload(
              `scene_${sceneIndex}_${result.provenance.mode}_errors.csv`,
              formatEvaluationCsv(result),
            )
          }
          disabled={result.position.samples.length === 0}
        >
          Download errors CSV
        </button>
        <button
          type="button"
          onClick={() =>
            onDownload(
              `scene_${sceneIndex}_${result.provenance.mode}_config.json`,
              formatEvaluationConfigJson(result),
            )
          }
        >
          Download configuration JSON
        </button>
      </div>
    </article>
  );
}
