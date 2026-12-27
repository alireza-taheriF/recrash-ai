"use client";

import { useEffect, useState } from "react";
import type { Box, Ref } from "../../core/math";
import {
  DEFAULT_DIMENSIONS,
  DEFAULT_NOISE_MODEL,
  type DimensionAssumptions,
  type DistributionFamily,
  type InterpolationMethod,
  type NoiseModel,
  type UncertaintyResult,
} from "../../core/uncertainty";
import { DistributionChart } from "./DistributionChart";
import { SensitivityChart } from "./SensitivityChart";
import { TrajectoryBandChart } from "./TrajectoryBandChart";
import { useUncertaintyWorker } from "./useUncertaintyWorker";

export interface UncertaintyPanelProps {
  rows: readonly Box[];
  points: Ref;
  gapS: number;
  trackId: number;
  selectedTrackIndex: number;
  nominalInterpolation?: InterpolationMethod;
  currentTimeS?: number;
  /** Optional precomputed result (useful for static previews, SSR, and tests). */
  initialResult?: UncertaintyResult | null;
  /** Optional callback to expose latest uncertainty result to 3D Scene / reports. */
  onResultChange?: (result: UncertaintyResult | null) => void;
}

const fmt = (v: number | null | undefined, digits = 2) =>
  v !== null && v !== undefined && Number.isFinite(v) ? v.toFixed(digits) : "—";

export function UncertaintyPanel({
  rows,
  points,
  gapS,
  trackId,
  selectedTrackIndex,
  nominalInterpolation = "wide",
  currentTimeS,
  initialResult = null,
  onResultChange,
}: UncertaintyPanelProps) {
  const [noise, setNoise] = useState<NoiseModel>(DEFAULT_NOISE_MODEL);
  const [dimensions, setDimensions] = useState<DimensionAssumptions>(DEFAULT_DIMENSIONS);
  const [distribution, setDistribution] = useState<DistributionFamily>("gaussian");
  const [seed, setSeed] = useState(42);
  const [samples, setSamples] = useState(200);
  const [includeSensitivity, setIncludeSensitivity] = useState(true);

  const worker = useUncertaintyWorker();
  const result = worker.result ?? initialResult;

  useEffect(() => {
    onResultChange?.(result);
  }, [result, onResultChange]);

  const handleRun = () => {
    worker.run({
      rows,
      points,
      gapS,
      trackId,
      selectedTrackIndex,
      nominalInterpolation,
      samples,
      seed,
      distribution,
      noise,
      dimensions,
      includeSensitivity,
    });
  };

  const updateNoise = <K extends keyof NoiseModel>(key: K, value: NoiseModel[K]) => {
    setNoise((prev) => ({ ...prev, [key]: value }));
  };

  const unit = result?.unit ?? (points.length >= 4 ? "m" : "px");
  const speedQ = result?.selected.speed.quantiles;
  const ellipse = result?.selected.ellipse;

  return (
    <article aria-label="Uncertainty propagation panel">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <h3 style={{ margin: 0 }}>Uncertainty propagation · {unit}</h3>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="primary"
            onClick={worker.running ? worker.cancel : handleRun}
          >
            {worker.running ? "Cancel sampling" : "Run uncertainty"}
          </button>
        </div>
      </div>

      <p style={{ fontSize: 12, margin: "8px 0" }}>
        <strong>Empirical perturbation quantiles (not confidence intervals):</strong>{" "}
        Seeded Monte Carlo draws refit calibration per draw and propagate localization,
        reference (px &amp; m), camera, timing, proxy, interpolation, and dimension
        assumptions.
      </p>

      {/* Parameter controls */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
          gap: 8,
          fontSize: 12,
          marginBottom: 10,
        }}
      >
        <label>
          Localization σ ({noise.localizationPx.toFixed(1)} px)
          <input
            type="range"
            min="0"
            max="8"
            step="0.25"
            value={noise.localizationPx}
            onChange={(e) => updateNoise("localizationPx", +e.target.value)}
          />
        </label>
        <label>
          Ref image σ ({noise.referencePx.toFixed(1)} px)
          <input
            type="range"
            min="0"
            max="6"
            step="0.25"
            value={noise.referencePx}
            onChange={(e) => updateNoise("referencePx", +e.target.value)}
          />
        </label>
        <label>
          Ref ground σ ({noise.referenceM.toFixed(2)} m)
          <input
            type="range"
            min="0"
            max="0.5"
            step="0.01"
            value={noise.referenceM}
            onChange={(e) => updateNoise("referenceM", +e.target.value)}
          />
        </label>
        <label>
          Camera jitter ({noise.cameraJitterPx.toFixed(1)} px)
          <input
            type="range"
            min="0"
            max="4"
            step="0.1"
            value={noise.cameraJitterPx}
            onChange={(e) => updateNoise("cameraJitterPx", +e.target.value)}
          />
        </label>
        <label>
          Time jitter ({(noise.timeJitterS * 1000).toFixed(0)} ms)
          <input
            type="range"
            min="0"
            max="0.04"
            step="0.002"
            value={noise.timeJitterS}
            onChange={(e) => updateNoise("timeJitterS", +e.target.value)}
          />
        </label>
        <label>
          Proxy ratio σ ({noise.proxyHeightRatioSigma.toFixed(2)})
          <input
            type="range"
            min="0"
            max="0.15"
            step="0.01"
            value={noise.proxyHeightRatioSigma}
            onChange={(e) => updateNoise("proxyHeightRatioSigma", +e.target.value)}
          />
        </label>
        <label>
          Length σ ({noise.vehicleLengthSigmaM.toFixed(2)} m)
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={noise.vehicleLengthSigmaM}
            onChange={(e) => updateNoise("vehicleLengthSigmaM", +e.target.value)}
          />
        </label>
        <label>
          Nominal L / W (m)
          <div style={{ display: "flex", gap: 4 }}>
            <input
              type="number"
              step="0.1"
              min="1"
              max="20"
              value={dimensions.lengthM}
              onChange={(e) =>
                setDimensions((d) => ({ ...d, lengthM: Math.max(1, +e.target.value) }))
              }
            />
            <input
              type="number"
              step="0.1"
              min="0.5"
              max="4"
              value={dimensions.widthM}
              onChange={(e) =>
                setDimensions((d) => ({ ...d, widthM: Math.max(0.5, +e.target.value) }))
              }
            />
          </div>
        </label>
      </div>

      <div className="bar" style={{ fontSize: 12, marginBottom: 10 }}>
        <label>
          Seed{" "}
          <input
            type="number"
            value={seed}
            onChange={(e) => setSeed(+e.target.value)}
          />
        </label>
        <label>
          Draws{" "}
          <input
            type="number"
            min={20}
            max={2000}
            value={samples}
            onChange={(e) =>
              setSamples(Math.max(20, Math.min(2000, +e.target.value || 200)))
            }
          />
        </label>
        <select
          aria-label="Perturbation distribution"
          value={distribution}
          onChange={(e) => setDistribution(e.target.value as DistributionFamily)}
        >
          <option value="gaussian">Gaussian</option>
          <option value="uniform">Uniform (±√3σ)</option>
        </select>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          <input
            type="checkbox"
            checked={noise.perturbInterpolation}
            onChange={(e) => updateNoise("perturbInterpolation", e.target.checked)}
          />
          Perturb interpolation
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          <input
            type="checkbox"
            checked={includeSensitivity}
            onChange={(e) => setIncludeSensitivity(e.target.checked)}
          />
          Sensitivity
        </label>
      </div>

      {worker.running && worker.progress && (
        <p style={{ fontSize: 12, fontFamily: "monospace" }}>
          Sampling in background worker… {worker.progress.completed} /{" "}
          {worker.progress.total} draws
        </p>
      )}
      {worker.error && (
        <p style={{ fontSize: 12, color: "#fb7185" }}>Error: {worker.error}</p>
      )}

      {result && (
        <div>
          {/* Summary metrics */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
              gap: 8,
              padding: 10,
              background: "var(--bg, #080c12)",
              borderRadius: 10,
              border: "1px solid var(--line, #263240)",
              fontSize: 12,
              fontFamily: "monospace",
            }}
          >
            <div>
              <div style={{ color: "var(--muted, #a0aec0)" }}>
                Speed 5–95% quantiles
              </div>
              <div style={{ color: "var(--text, #f1f5f9)", fontSize: 13 }}>
                {speedQ && speedQ.validCount > 0
                  ? `${fmt(speedQ.p05)} – ${fmt(speedQ.p95)} ${unit}/s`
                  : "All draws rejected"}
              </div>
            </div>
            <div>
              <div style={{ color: "var(--muted, #a0aec0)" }}>
                90% position ellipse
              </div>
              <div style={{ color: "var(--text, #f1f5f9)", fontSize: 13 }}>
                {ellipse
                  ? `${fmt(ellipse.semiMajor90)} × ${fmt(ellipse.semiMinor90)} ${unit}`
                  : "Unavailable"}
              </div>
            </div>
            <div>
              <div style={{ color: "var(--muted, #a0aec0)" }}>
                Valid / Rejected draws
              </div>
              <div style={{ color: "var(--text, #f1f5f9)", fontSize: 13 }}>
                {result.rejected.validDraws} / {result.rejected.rejectedTotal} (
                {(result.rejected.rejectionRate * 100).toFixed(1)}%)
              </div>
            </div>
            {result.events && (
              <div>
                <div style={{ color: "var(--muted, #a0aec0)" }}>
                  Closest proxy (p05–p95)
                </div>
                <div style={{ color: "var(--text, #f1f5f9)", fontSize: 13 }}>
                  {fmt(result.events.minProxyDistance.quantiles.p05)} –{" "}
                  {fmt(result.events.minProxyDistance.quantiles.p95)}{" "}
                  {result.events.unit}
                </div>
              </div>
            )}
          </div>

          {result.rejected.rejectedTotal > 0 && (
            <p style={{ fontSize: 11.5, fontFamily: "monospace", margin: "6px 0" }}>
              Rejected breakdown: calibration {result.rejected.rejectedCalibration} ·
              projection {result.rejected.rejectedProjection} · derivative{" "}
              {result.rejected.rejectedDerivative} · missing identity{" "}
              {result.rejected.rejectedIdentityMissing}
            </p>
          )}

          {result.events && (
            <p style={{ fontSize: 12, margin: "6px 0" }}>
              <strong>Closest approach (V-{result.events.primaryTrackId} vs V-
              {result.events.secondaryTrackId}):</strong> t ={" "}
              {fmt(result.events.timeOfClosestApproachS.quantiles.p05)}–
              {fmt(result.events.timeOfClosestApproachS.quantiles.p95)} s
              {result.events.minClearanceM && (
                <>
                  {" "}
                  · assumed clearance{" "}
                  {fmt(result.events.minClearanceM.quantiles.p05)} to{" "}
                  {fmt(result.events.minClearanceM.quantiles.p95)} m
                </>
              )}
              . {result.events.disclaimer}
            </p>
          )}

          <DistributionChart
            distribution={result.selected.speed}
            nominalValue={result.nominalSpeed}
          />
          <TrajectoryBandChart
            bands={result.bands}
            unit={result.unit}
            currentTimeS={currentTimeS ?? result.selectedObservationTimeS ?? undefined}
          />
          {result.sensitivity.length > 0 && (
            <SensitivityChart items={result.sensitivity} unit={result.unit} />
          )}

          <p style={{ fontSize: 11, marginTop: 10 }}>
            {result.provenance.statisticalInterpretation}
          </p>
        </div>
      )}
    </article>
  );
}
