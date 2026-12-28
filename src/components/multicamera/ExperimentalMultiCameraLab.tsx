"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  FlaskConical,
  Link2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Video,
} from "lucide-react";
import {
  computeCameraBaselineM,
  evaluateDualCameraFusion,
  fuseDualCamera,
  suggestTimeOffset,
  type CameraObservation,
  type DualCameraEvaluationResult,
  type DualCameraFusionResult,
  type DualCameraRig,
  type DualCameraTruthFrame,
  type FusionConfig,
  type IdentityMappingEntry,
  type OffsetSuggestion,
  type TimeOffsetSpec,
} from "../../core/multicamera";
import { buildSyntheticDemoPreset } from "./demoPreset";

export interface ExperimentalMultiCameraLabProps {
  /** Optional external calibrated rig supplied by a host workspace (Agent 00 integration). */
  readonly initialRig?: DualCameraRig | null;
  /** Optional immutable observations from Camera A. */
  readonly initialCamAObservations?: readonly CameraObservation[];
  /** Optional immutable observations from Camera B. */
  readonly initialCamBObservations?: readonly CameraObservation[];
  /** Optional initial manual identity mappings. */
  readonly initialMappings?: readonly IdentityMappingEntry[];
  /** Optional fusion gate configuration overrides. */
  readonly fusionConfig?: FusionConfig;
  /** Optional callback whenever a new fusion result is computed. */
  readonly onFusionChange?: (result: DualCameraFusionResult) => void;
}

interface LocalVideoSlot {
  readonly fileName: string;
  readonly objectUrl: string;
  readonly sizeMb: number;
  readonly durationSec: number | null;
}

function fmt(value: number | null | undefined, digits = 2, suffix = ""): string {
  if (value == null || !Number.isFinite(value)) return "N/A";
  return `${value.toFixed(digits)}${suffix}`;
}

function uniqueTrackIds(observations: readonly CameraObservation[]): number[] {
  return Array.from(new Set(observations.map((o) => o.box.id))).sort((a, b) => a - b);
}

const cardStyle: React.CSSProperties = {
  background: "var(--card, #11161f)",
  border: "1px solid var(--line, #222c3c)",
  borderRadius: 12,
  padding: 16,
  display: "flex",
  flexDirection: "column",
  gap: 12,
};

const badgeStyle = (tone: "info" | "ok" | "warn" | "err"): React.CSSProperties => {
  const palette = {
    info: { bg: "rgba(59,130,246,0.14)", border: "rgba(59,130,246,0.45)", fg: "#93c5fd" },
    ok: { bg: "rgba(16,185,129,0.14)", border: "rgba(16,185,129,0.45)", fg: "#6ee7b7" },
    warn: { bg: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.45)", fg: "#fcd34d" },
    err: { bg: "rgba(239,68,68,0.14)", border: "rgba(239,68,68,0.45)", fg: "#fca5a5" },
  }[tone];
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12,
    fontWeight: 600,
    padding: "3px 9px",
    borderRadius: 999,
    background: palette.bg,
    border: `1px solid ${palette.border}`,
    color: palette.fg,
  };
};

const buttonStyle = (primary = false): React.CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "7px 12px",
  borderRadius: 8,
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
  border: primary ? "1px solid var(--blue, #3b82f6)" : "1px solid var(--line, #222c3c)",
  background: primary ? "var(--blue, #3b82f6)" : "transparent",
  color: primary ? "#ffffff" : "var(--text, #e6edf7)",
});

const inputStyle: React.CSSProperties = {
  background: "var(--bg, #0b0f16)",
  border: "1px solid var(--line, #222c3c)",
  color: "var(--text, #e6edf7)",
  borderRadius: 8,
  padding: "6px 10px",
  fontSize: 13,
};

/**
 * Isolated experimental multi-camera workspace (Agent 14).
 * Does not participate in monocular loading or fault inference.
 */
export function ExperimentalMultiCameraLab({
  initialRig = null,
  initialCamAObservations = [],
  initialCamBObservations = [],
  initialMappings = [],
  fusionConfig,
  onFusionChange,
}: ExperimentalMultiCameraLabProps): React.ReactElement {
  const [videoA, setVideoA] = useState<LocalVideoSlot | null>(null);
  const [videoB, setVideoB] = useState<LocalVideoSlot | null>(null);

  const [rig, setRig] = useState<DualCameraRig>(
    () => initialRig ?? { camA: { ground: null, pinhole: null }, camB: { ground: null, pinhole: null } },
  );
  const [camAObs, setCamAObs] = useState<readonly CameraObservation[]>(initialCamAObservations);
  const [camBObs, setCamBObs] = useState<readonly CameraObservation[]>(initialCamBObservations);
  const [mappings, setMappings] = useState<readonly IdentityMappingEntry[]>(initialMappings);

  const [offsetSpec, setOffsetSpec] = useState<TimeOffsetSpec>({
    offsetSec: 0,
    source: "manual",
    provenance: "assumption",
  });
  const [lastSuggestion, setLastSuggestion] = useState<OffsetSuggestion | null>(null);
  const [presetLabel, setPresetLabel] = useState<string | null>(null);

  // Separate truth is held only for explicit post-hoc evaluation and never passed into sync or fusion.
  const [separateTruth, setSeparateTruth] = useState<{
    readonly trueOffsetSec: number;
    readonly frames: readonly DualCameraTruthFrame[];
  } | null>(null);
  const [showTruthEval, setShowTruthEval] = useState(false);

  // Clean up object URLs when local videos change or component unmounts.
  useEffect(() => {
    return () => {
      if (videoA?.objectUrl) URL.revokeObjectURL(videoA.objectUrl);
    };
  }, [videoA]);

  useEffect(() => {
    return () => {
      if (videoB?.objectUrl) URL.revokeObjectURL(videoB.objectUrl);
    };
  }, [videoB]);

  const handleVideoUpload = (slot: "camA" | "camB", file: File | null) => {
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    const nextSlot: LocalVideoSlot = {
      fileName: file.name,
      objectUrl,
      sizeMb: file.size / (1024 * 1024),
      durationSec: null,
    };
    if (slot === "camA") setVideoA(nextSlot);
    else setVideoB(nextSlot);
  };

  const handleLoadSyntheticPreset = () => {
    const preset = buildSyntheticDemoPreset(0.55);
    setRig(preset.rig);
    setCamAObs(preset.camAObservations);
    setCamBObs(preset.camBObservations);
    setMappings(preset.initialMappings);
    setOffsetSpec({
      offsetSec: preset.initialManualOffsetSec,
      source: "manual",
      provenance: "assumption",
    });
    setLastSuggestion(null);
    setPresetLabel(preset.label);
    setSeparateTruth(preset.separateTruth);
    setShowTruthEval(false);
  };

  const handleSuggestOffset = () => {
    const suggestion = suggestTimeOffset(
      camAObs,
      camBObs,
      mappings,
      {
        camAGround: rig.camA.ground,
        camBGround: rig.camB.ground,
        camAPinhole: rig.camA.pinhole,
        camBPinhole: rig.camB.pinhole,
      },
      {
        minOffsetSec: -2.0,
        maxOffsetSec: 2.0,
        coarseStepSec: 0.05,
      },
    );
    setLastSuggestion(suggestion);
    if (suggestion.status === "qualified" && suggestion.suggestedOffsetSec != null) {
      setOffsetSpec({
        offsetSec: suggestion.suggestedOffsetSec,
        source: "qualified_suggestion",
        provenance: "estimate",
      });
    }
  };

  const camATrackIds = useMemo(() => uniqueTrackIds(camAObs), [camAObs]);
  const camBTrackIds = useMemo(() => uniqueTrackIds(camBObs), [camBObs]);

  const fusionResult = useMemo<DualCameraFusionResult>(
    () => fuseDualCamera(camAObs, camBObs, rig, offsetSpec, mappings, fusionConfig),
    [camAObs, camBObs, rig, offsetSpec, mappings, fusionConfig],
  );

  useEffect(() => {
    onFusionChange?.(fusionResult);
  }, [fusionResult, onFusionChange]);

  const truthEvaluation = useMemo<DualCameraEvaluationResult | null>(() => {
    if (!showTruthEval || !separateTruth) return null;
    return evaluateDualCameraFusion(fusionResult, separateTruth.frames, rig);
  }, [showTruthEval, separateTruth, fusionResult, rig]);

  const baselineM = useMemo(
    () => computeCameraBaselineM(rig.camA.pinhole, rig.camB.pinhole),
    [rig],
  );

  const updateMapping = (idx: number, patch: Partial<IdentityMappingEntry>) => {
    setMappings((prev) =>
      prev.map((entry, i) => (i === idx ? { ...entry, ...patch, provenance: "assumption" } : entry)),
    );
  };

  const addMapping = () => {
    const nextIdx = mappings.length + 1;
    setMappings((prev) => [
      ...prev,
      {
        worldTrackId: `world_track_${nextIdx}`,
        camATrackId: camATrackIds[0] ?? null,
        camBTrackId: camBTrackIds[0] ?? null,
        status: "unresolved",
        provenance: "assumption",
      },
    ]);
  };

  const removeMapping = (idx: number) => {
    setMappings((prev) => prev.filter((_, i) => i !== idx));
  };

  // Compute SVG viewport bounds for top-down shared_world_m plot.
  const svgPlot = useMemo(() => {
    const pts: Array<[number, number]> = [];
    if (rig.camA.pinhole) {
      pts.push([rig.camA.pinhole.cameraCenterM[0], rig.camA.pinhole.cameraCenterM[1]]);
    }
    if (rig.camB.pinhole) {
      pts.push([rig.camB.pinhole.cameraCenterM[0], rig.camB.pinhole.cameraCenterM[1]]);
    }
    for (const tr of fusionResult.tracks) {
      for (const s of tr.samples) {
        if (s.positionM) pts.push([s.positionM[0], s.positionM[1]]);
      }
    }
    if (pts.length === 0) {
      return { minX: -15, maxX: 15, minY: -18, maxY: 12 };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const pad = 3;
    return {
      minX: minX - pad,
      maxX: maxX + pad,
      minY: minY - pad,
      maxY: maxY + pad,
    };
  }, [rig, fusionResult]);

  const svgWidth = 520;
  const svgHeight = 300;
  const toSvgX = (x: number) =>
    ((x - svgPlot.minX) / Math.max(1e-6, svgPlot.maxX - svgPlot.minX)) * (svgWidth - 40) + 20;
  const toSvgY = (y: number) =>
    svgHeight -
    20 -
    ((y - svgPlot.minY) / Math.max(1e-6, svgPlot.maxY - svgPlot.minY)) * (svgHeight - 40);

  const trackColors = ["#60a5fa", "#f87171", "#34d399", "#fbbf24", "#c084fc"];

  return (
    <section
      aria-label="Experimental Multi-Camera Lab"
      style={{
        background: "var(--bg, #0b0f16)",
        color: "var(--text, #e6edf7)",
        padding: 20,
        borderRadius: 16,
        border: "1px solid var(--line, #222c3c)",
        display: "flex",
        flexDirection: "column",
        gap: 16,
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      {/* Experimental isolation header */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <FlaskConical size={18} />
            <h2 style={{ margin: 0, fontSize: 18 }}>Experimental Dual-Camera Lab</h2>
            <span style={badgeStyle("warn")}>EXPERIMENTAL · ISOLATED MODULE</span>
            <span style={badgeStyle("info")}>Frame: shared_world_m</span>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: "var(--muted, #94a3b8)", maxWidth: 760 }}>
            Isolated two-camera synchronization, manual identity mapping, ray-compatibility-gated 3D
            triangulation, and uncertainty reporting. Observations remain immutable and no fault
            attribution is inferred.
          </p>
          {presetLabel && (
            <div style={{ fontSize: 12, color: "#93c5fd" }}>Loaded preset: {presetLabel}</div>
          )}
        </div>

        <button type="button" onClick={handleLoadSyntheticPreset} style={buttonStyle(true)}>
          <RefreshCw size={14} />
          Load Synthetic Dual-View Preset
        </button>
      </div>

      {/* Step 1: Two local video loaders */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
          gap: 14,
        }}
      >
        {(
          [
            { id: "camA" as const, title: "Camera A (Reference Clock)", slot: videoA, obsCount: camAObs.length },
            { id: "camB" as const, title: "Camera B (Offset Applied)", slot: videoB, obsCount: camBObs.length },
          ]
        ).map(({ id, title, slot, obsCount }) => (
          <div key={id} style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 14 }}>
                <Video size={16} />
                <span>{title}</span>
              </div>
              <span style={badgeStyle(obsCount > 0 ? "ok" : "info")}>{obsCount} obs</span>
            </div>

            <label style={{ fontSize: 12, color: "var(--muted, #94a3b8)", display: "flex", flexDirection: "column", gap: 6 }}>
              <span>Select local video file (client-side only):</span>
              <input
                type="file"
                accept="video/*"
                aria-label={`Upload local video for ${title}`}
                onChange={(e) => handleVideoUpload(id, e.target.files?.[0] ?? null)}
                style={{ fontSize: 12 }}
              />
            </label>

            {slot ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <video
                  src={slot.objectUrl}
                  controls
                  muted
                  playsInline
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    if (Number.isFinite(dur)) {
                      if (id === "camA") {
                        setVideoA((prev) => (prev ? { ...prev, durationSec: dur } : prev));
                      } else {
                        setVideoB((prev) => (prev ? { ...prev, durationSec: dur } : prev));
                      }
                    }
                  }}
                  style={{
                    width: "100%",
                    maxHeight: 170,
                    borderRadius: 8,
                    background: "#000",
                  }}
                />
                <div style={{ fontSize: 12, color: "var(--muted, #94a3b8)" }}>
                  {slot.fileName} · {slot.sizeMb.toFixed(2)} MB · Duration: {fmt(slot.durationSec, 2, " s")}
                </div>
              </div>
            ) : (
              <div
                style={{
                  fontSize: 12,
                  color: "var(--muted, #94a3b8)",
                  padding: "14px 10px",
                  borderRadius: 8,
                  border: "1px dashed var(--line, #222c3c)",
                }}
              >
                No local video loaded. Load two local videos or use the synthetic dual-view preset
                to inspect calibration, synchronization, and triangulation diagnostics.
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Step 2: Time Offset & Synchronization */}
      <div style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 14 }}>
            <Clock size={16} />
            <span>Time Synchronization (t_aligned = t_B_local + offsetSec)</span>
          </div>
          <span style={badgeStyle(fusionResult.overlap.hasOverlap ? "ok" : "err")}>
            {fusionResult.overlap.hasOverlap
              ? `Overlap: ${fmt(fusionResult.overlap.durationSec, 2, " s")} [${fmt(fusionResult.overlap.startSec, 2)}..${fmt(fusionResult.overlap.endSec, 2)} s]`
              : "No Temporal Overlap"}
          </span>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <span>Manual offset (s):</span>
            <input
              type="number"
              step={0.01}
              value={offsetSpec.offsetSec}
              aria-label="Manual time offset in seconds"
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  setOffsetSpec({ offsetSec: v, source: "manual", provenance: "assumption" });
                }
              }}
              style={{ ...inputStyle, width: 100 }}
            />
          </label>

          <input
            type="range"
            min={-2}
            max={2}
            step={0.01}
            value={Math.max(-2, Math.min(2, offsetSpec.offsetSec))}
            aria-label="Manual time offset slider"
            onChange={(e) =>
              setOffsetSpec({
                offsetSec: Number(e.target.value),
                source: "manual",
                provenance: "assumption",
              })
            }
            style={{ flex: "1 1 180px" }}
          />

          <button type="button" onClick={handleSuggestOffset} style={buttonStyle(false)}>
            Suggest Qualified Offset
          </button>

          <span style={badgeStyle(offsetSpec.source === "qualified_suggestion" ? "ok" : "info")}>
            Source: {offsetSpec.source} ({offsetSpec.provenance})
          </span>
        </div>

        {lastSuggestion && (
          <div
            style={{
              fontSize: 12,
              padding: 10,
              borderRadius: 8,
              background: "var(--bg, #0b0f16)",
              border: "1px solid var(--line, #222c3c)",
              display: "flex",
              flexWrap: "wrap",
              gap: 12,
              alignItems: "center",
            }}
          >
            <span style={badgeStyle(lastSuggestion.status === "qualified" ? "ok" : "err")}>
              Suggestion: {lastSuggestion.status}
            </span>
            <span>Suggested offset: {fmt(lastSuggestion.suggestedOffsetSec, 3, " s")}</span>
            <span>Median disagreement: {fmt(lastSuggestion.medianDisagreementM, 3, " m")}</span>
            <span>Matched pairs: {lastSuggestion.matchedPairs}</span>
            <span>Overlap: {fmt(lastSuggestion.overlapDurationSec, 2, " s")}</span>
            {lastSuggestion.rejectionReasons.length > 0 && (
              <span style={{ color: "#fca5a5" }}>
                Rejected: {lastSuggestion.rejectionReasons.join(", ")}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Step 3: Shared-World Calibration & Baseline + Manual Identity Mapping */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
          gap: 14,
        }}
      >
        <div style={cardStyle}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 14 }}>
              <Camera size={16} />
              <span>Shared-World Calibration & Rig</span>
            </div>
            <span style={badgeStyle(baselineM != null && baselineM >= 1.5 ? "ok" : "warn")}>
              Baseline: {fmt(baselineM, 2, " m")}
            </span>
          </div>

          <div style={{ fontSize: 12, color: "var(--muted, #94a3b8)", display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              <strong style={{ color: "var(--text, #e6edf7)" }}>Camera A:</strong>{" "}
              {rig.camA.pinhole
                ? `3D pinhole @ [${rig.camA.pinhole.cameraCenterM.map((v) => v.toFixed(1)).join(", ")}] m`
                : "No 3D pinhole"}{" "}
              · Ground RMSE:{" "}
              {rig.camA.ground
                ? `${fmt(rig.camA.ground.diagnostics.rmsePx, 2, " px")} / ${fmt(rig.camA.ground.diagnostics.rmseM, 3, " m")}`
                : "Uncalibrated"}
            </div>
            <div>
              <strong style={{ color: "var(--text, #e6edf7)" }}>Camera B:</strong>{" "}
              {rig.camB.pinhole
                ? `3D pinhole @ [${rig.camB.pinhole.cameraCenterM.map((v) => v.toFixed(1)).join(", ")}] m`
                : "No 3D pinhole"}{" "}
              · Ground RMSE:{" "}
              {rig.camB.ground
                ? `${fmt(rig.camB.ground.diagnostics.rmsePx, 2, " px")} / ${fmt(rig.camB.ground.diagnostics.rmseM, 3, " m")}`
                : "Uncalibrated"}
            </div>
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 14 }}>
              <Link2 size={16} />
              <span>Manual Identity Mapping</span>
            </div>
            <button type="button" onClick={addMapping} style={buttonStyle(false)}>
              <Plus size={13} />
              Add Track
            </button>
          </div>

          {mappings.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--muted, #94a3b8)" }}>
              No identity mappings defined. Unresolved identities are explicitly rejected from fusion.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {mappings.map((m, idx) => (
                <div
                  key={`${m.worldTrackId}-${idx}`}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1.2fr 0.8fr 0.8fr 1fr auto",
                    gap: 6,
                    alignItems: "center",
                  }}
                >
                  <input
                    type="text"
                    value={m.worldTrackId}
                    aria-label={`World track ID row ${idx + 1}`}
                    onChange={(e) => updateMapping(idx, { worldTrackId: e.target.value })}
                    style={inputStyle}
                  />
                  <input
                    type="number"
                    placeholder="Cam A ID"
                    value={m.camATrackId ?? ""}
                    aria-label={`Camera A track ID row ${idx + 1}`}
                    onChange={(e) =>
                      updateMapping(idx, {
                        camATrackId: e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                    style={inputStyle}
                  />
                  <input
                    type="number"
                    placeholder="Cam B ID"
                    value={m.camBTrackId ?? ""}
                    aria-label={`Camera B track ID row ${idx + 1}`}
                    onChange={(e) =>
                      updateMapping(idx, {
                        camBTrackId: e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                    style={inputStyle}
                  />
                  <select
                    value={m.status}
                    aria-label={`Mapping status row ${idx + 1}`}
                    onChange={(e) =>
                      updateMapping(idx, {
                        status: e.target.value === "mapped" ? "mapped" : "unresolved",
                      })
                    }
                    style={inputStyle}
                  >
                    <option value="mapped">mapped</option>
                    <option value="unresolved">unresolved</option>
                  </select>
                  <button
                    type="button"
                    aria-label={`Remove mapping row ${idx + 1}`}
                    onClick={() => removeMapping(idx)}
                    style={{ ...buttonStyle(false), padding: "6px 8px" }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Step 4: Fusion Diagnostics, Residuals, Disagreement & Uncertainty */}
      <div style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 14 }}>
            {fusionResult.globalRejectionReasons.length > 0 ? (
              <ShieldAlert size={16} color="#fca5a5" />
            ) : (
              <CheckCircle2 size={16} color="#6ee7b7" />
            )}
            <span>Fusion, Per-Camera Residuals & Uncertainty</span>
          </div>
          <span
            style={badgeStyle(
              fusionResult.summary.acceptedSamples > 0
                ? "ok"
                : fusionResult.globalRejectionReasons.length > 0
                  ? "err"
                  : "warn",
            )}
          >
            Accepted: {fusionResult.summary.acceptedSamples} / {fusionResult.summary.totalSamples}
          </span>
        </div>

        {fusionResult.globalRejectionReasons.length > 0 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: 10,
              borderRadius: 8,
              background: "rgba(239,68,68,0.12)",
              border: "1px solid rgba(239,68,68,0.4)",
              fontSize: 13,
              color: "#fca5a5",
            }}
          >
            <AlertTriangle size={15} />
            <span>Global rejection: {fusionResult.globalRejectionReasons.join(", ")}</span>
          </div>
        )}

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
            gap: 10,
          }}
        >
          <div style={{ padding: 10, borderRadius: 8, background: "var(--bg, #0b0f16)", border: "1px solid var(--line, #222c3c)" }}>
            <div style={{ fontSize: 11, color: "var(--muted, #94a3b8)" }}>Cam A Reproj RMSE</div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>{fmt(fusionResult.summary.camAReprojectionRmsePx, 2, " px")}</div>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: "var(--bg, #0b0f16)", border: "1px solid var(--line, #222c3c)" }}>
            <div style={{ fontSize: 11, color: "var(--muted, #94a3b8)" }}>Cam B Reproj RMSE</div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>{fmt(fusionResult.summary.camBReprojectionRmsePx, 2, " px")}</div>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: "var(--bg, #0b0f16)", border: "1px solid var(--line, #222c3c)" }}>
            <div style={{ fontSize: 11, color: "var(--muted, #94a3b8)" }}>Mean Disagreement</div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>{fmt(fusionResult.summary.meanDisagreementM, 3, " m")}</div>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: "var(--bg, #0b0f16)", border: "1px solid var(--line, #222c3c)" }}>
            <div style={{ fontSize: 11, color: "var(--muted, #94a3b8)" }}>Rejected Samples</div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>{fusionResult.summary.rejectedSamples}</div>
          </div>
        </div>

        {/* Top-down SVG shared_world_m view */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 14, alignItems: "start" }}>
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            role="img"
            aria-label="Top-down shared world multi-camera trajectory plot"
            style={{
              width: "100%",
              height: "auto",
              background: "var(--bg, #0b0f16)",
              border: "1px solid var(--line, #222c3c)",
              borderRadius: 10,
            }}
          >
            {/* Baseline */}
            {rig.camA.pinhole && rig.camB.pinhole && (
              <line
                x1={toSvgX(rig.camA.pinhole.cameraCenterM[0])}
                y1={toSvgY(rig.camA.pinhole.cameraCenterM[1])}
                x2={toSvgX(rig.camB.pinhole.cameraCenterM[0])}
                y2={toSvgY(rig.camB.pinhole.cameraCenterM[1])}
                stroke="#475569"
                strokeDasharray="4 4"
                strokeWidth={1.5}
              />
            )}

            {/* Cameras */}
            {rig.camA.pinhole && (
              <g>
                <circle
                  cx={toSvgX(rig.camA.pinhole.cameraCenterM[0])}
                  cy={toSvgY(rig.camA.pinhole.cameraCenterM[1])}
                  r={5}
                  fill="#38bdf8"
                />
                <text
                  x={toSvgX(rig.camA.pinhole.cameraCenterM[0]) + 7}
                  y={toSvgY(rig.camA.pinhole.cameraCenterM[1]) + 4}
                  fill="#93c5fd"
                  fontSize={11}
                >
                  Cam A
                </text>
              </g>
            )}
            {rig.camB.pinhole && (
              <g>
                <circle
                  cx={toSvgX(rig.camB.pinhole.cameraCenterM[0])}
                  cy={toSvgY(rig.camB.pinhole.cameraCenterM[1])}
                  r={5}
                  fill="#a78bfa"
                />
                <text
                  x={toSvgX(rig.camB.pinhole.cameraCenterM[0]) + 7}
                  y={toSvgY(rig.camB.pinhole.cameraCenterM[1]) + 4}
                  fill="#c4b5fd"
                  fontSize={11}
                >
                  Cam B
                </text>
              </g>
            )}

            {/* Fused tracks */}
            {fusionResult.tracks.map((tr, tIdx) => {
              const color = trackColors[tIdx % trackColors.length];
              const accepted = tr.samples.filter((s) => s.positionM != null);
              if (accepted.length === 0) return null;
              const points = accepted
                .map((s) => `${toSvgX(s.positionM![0]).toFixed(1)},${toSvgY(s.positionM![1]).toFixed(1)}`)
                .join(" ");
              return (
                <g key={tr.worldTrackId}>
                  <polyline fill="none" stroke={color} strokeWidth={2} points={points} />
                  {accepted.map((s) => (
                    <circle
                      key={`${tr.worldTrackId}-${s.tSec}`}
                      cx={toSvgX(s.positionM![0])}
                      cy={toSvgY(s.positionM![1])}
                      r={2.5}
                      fill={color}
                    />
                  ))}
                </g>
              );
            })}
          </svg>

          {/* Per-track table */}
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--line, #222c3c)", color: "var(--muted, #94a3b8)", textAlign: "left" }}>
                  <th style={{ padding: "6px 8px" }}>Track</th>
                  <th style={{ padding: "6px 8px" }}>Status</th>
                  <th style={{ padding: "6px 8px" }}>Accepted</th>
                  <th style={{ padding: "6px 8px" }}>Disagreement</th>
                  <th style={{ padding: "6px 8px" }}>95% Unc.</th>
                  <th style={{ padding: "6px 8px" }}>Reproj (A/B)</th>
                </tr>
              </thead>
              <tbody>
                {fusionResult.tracks.map((tr) => (
                  <tr key={tr.worldTrackId} style={{ borderBottom: "1px solid var(--line, #222c3c)" }}>
                    <td style={{ padding: "6px 8px", fontWeight: 600 }}>{tr.worldTrackId}</td>
                    <td style={{ padding: "6px 8px" }}>{tr.mappingStatus}</td>
                    <td style={{ padding: "6px 8px" }}>
                      {tr.acceptedCount} / {tr.samples.length}
                    </td>
                    <td style={{ padding: "6px 8px" }}>{fmt(tr.meanDisagreementM, 3, " m")}</td>
                    <td style={{ padding: "6px 8px" }}>{fmt(tr.meanUncertaintyRadius95M, 3, " m")}</td>
                    <td style={{ padding: "6px 8px" }}>
                      {fmt(tr.rmseReprojectionPx.camA, 2)} / {fmt(tr.rmseReprojectionPx.camB, 2)} px
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {Object.keys(fusionResult.summary.rejectionCounts).length > 0 && (
              <div style={{ marginTop: 10, fontSize: 12, color: "var(--muted, #94a3b8)" }}>
                Rejection counts:{" "}
                {Object.entries(fusionResult.summary.rejectionCounts)
                  .map(([k, v]) => `${k} (${v})`)
                  .join(" · ")}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Optional post-hoc evaluation against strictly separate truth */}
      {separateTruth && (
        <div style={cardStyle}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              Post-Hoc Evaluation Against Separate Synthetic Truth
            </div>
            <button
              type="button"
              onClick={() => setShowTruthEval((v) => !v)}
              style={buttonStyle(false)}
            >
              {showTruthEval ? "Hide Truth Comparison" : "Evaluate Against Separate Truth"}
            </button>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "var(--muted, #94a3b8)" }}>
            Reference truth is strictly excluded from calibration, synchronization, and triangulation.
            True offset in synthetic preset: +{separateTruth.trueOffsetSec.toFixed(2)} s.
          </p>

          {truthEvaluation && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                gap: 10,
                fontSize: 12,
              }}
            >
              <div>
                <div style={{ color: "var(--muted, #94a3b8)" }}>Matched / Eligible</div>
                <strong>
                  {truthEvaluation.matched} / {truthEvaluation.totalTruthEligible}
                </strong>
              </div>
              <div>
                <div style={{ color: "var(--muted, #94a3b8)" }}>3D MAE / RMSE</div>
                <strong>
                  {fmt(truthEvaluation.error3dMaeM, 3)} / {fmt(truthEvaluation.error3dRmseM, 3, " m")}
                </strong>
              </div>
              <div>
                <div style={{ color: "var(--muted, #94a3b8)" }}>XY MAE / RMSE</div>
                <strong>
                  {fmt(truthEvaluation.errorXyMaeM, 3)} / {fmt(truthEvaluation.errorXyRmseM, 3, " m")}
                </strong>
              </div>
              <div>
                <div style={{ color: "var(--muted, #94a3b8)" }}>Z MAE / RMSE</div>
                <strong>
                  {fmt(truthEvaluation.errorZMaeM, 3)} / {fmt(truthEvaluation.errorZRmseM, 3, " m")}
                </strong>
              </div>
              <div>
                <div style={{ color: "var(--muted, #94a3b8)" }}>Reproj RMSE (A / B)</div>
                <strong>
                  {fmt(truthEvaluation.reprojectionRmsePx.camA, 2)} /{" "}
                  {fmt(truthEvaluation.reprojectionRmsePx.camB, 2, " px")}
                </strong>
              </div>
              <div>
                <div style={{ color: "var(--muted, #94a3b8)" }}>Empirical 95% Coverage</div>
                <strong>
                  {truthEvaluation.empiricalCoverage95 != null
                    ? `${(truthEvaluation.empiricalCoverage95 * 100).toFixed(1)}%`
                    : "N/A"}
                </strong>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
