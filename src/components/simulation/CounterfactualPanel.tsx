"use client";
import React, { useMemo, useState } from "react";
import {
  compareScenarios,
  COUNTERFACTUAL_DISCLAIMER,
  CounterfactualParameters,
  CounterfactualRunResult,
  CounterfactualScenarioConfig,
  createBaselineScenario,
  createEvidenceSnapshot,
  DECELERATION_CAP_BOUNDS,
  DIMENSION_BOUNDS,
  EvidenceSnapshot,
  FRICTION_BOUNDS,
  FRICTION_PRESETS,
  ObservedTrackPoint,
  REACTION_DELAY_BOUNDS,
  removeScenarioFromLibrary,
  resetScenarioToSnapshot,
  runCounterfactualScenario,
  saveScenarioToLibrary,
  SPEED_BOUNDS,
  validateCounterfactualParameters,
} from "../../core/simulation";
import { CounterfactualOverlaySvg } from "./CounterfactualOverlaySvg";

export interface CounterfactualPanelProps {
  resultRef?:React.MutableRefObject<readonly CounterfactualRunResult[]>;
  readonly paths: readonly (readonly ObservedTrackPoint[])[];
  readonly unit: "m" | "px";
  readonly selectedTrackId: number;
  readonly currentTimeSec: number;
  readonly maxGapSec: number;
  readonly durationSec: number;
  readonly onActiveResultChange?: (result: CounterfactualRunResult | null) => void;
}

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function fmt(n: number | null | undefined, digits = 2): string {
  return typeof n === "number" && Number.isFinite(n) ? n.toFixed(digits) : "—";
}

function contactOutcomeLabel(outcome: string): string {
  switch (outcome) {
    case "contact_avoided":
      return "Proxy overlap avoided";
    case "contact_introduced":
      return "Proxy overlap introduced";
    case "both_contact":
      return "Proxy overlap in both";
    case "no_contact":
      return "No proxy overlap";
    default:
      return "Unavailable";
  }
}

export function CounterfactualPanel({
  paths,
  unit,
  selectedTrackId,
  currentTimeSec,
  maxGapSec,
  durationSec,
  onActiveResultChange,resultRef,
}: CounterfactualPanelProps) {
  const [snapshot, setSnapshot] = useState<EvidenceSnapshot | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [activeScenario, setActiveScenario] =
    useState<CounterfactualScenarioConfig | null>(null);
  const [savedScenarios, setSavedScenarios] = useState<
    readonly CounterfactualScenarioConfig[]
  >([]);
  const [scenarioNameInput, setScenarioNameInput] = useState("Scenario B");
  const [replayNonce, setReplayNonce] = useState(0);

  function takeSnapshot() {
    setSnapshotError(null);
    try {
      const nextSnapshot = createEvidenceSnapshot({
        paths,
        unit,
        selectedTrackId,
        selectedTimeSec: currentTimeSec,
        maxInterpolationGapSec: maxGapSec,
        durationSec,
      });
      const baseline = createBaselineScenario(
        nextSnapshot,
        "baseline",
        "Baseline snapshot",
      );
      setSnapshot(nextSnapshot);
      setActiveScenario(baseline);
      setSavedScenarios([baseline]);
    } catch (err) {
      setSnapshotError(err instanceof Error ? err.message : String(err));
    }
  }

  function updateParam<K extends keyof CounterfactualParameters>(
    key: K,
    value: CounterfactualParameters[K],
  ) {
    setActiveScenario((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        parameters: {
          ...prev.parameters,
          [key]: value,
        },
      };
    });
  }

  function handleReset() {
    if (!snapshot) return;
    const reset = resetScenarioToSnapshot(
      snapshot,
      "baseline",
      "Baseline snapshot",
    );
    setActiveScenario(reset);
    setReplayNonce((n) => n + 1);
  }

  function handleSaveScenario() {
    if (!activeScenario) return;
    const cleanName = scenarioNameInput.trim() || `Scenario ${savedScenarios.length + 1}`;
    const id = `scn-${savedScenarios.length + 1}-${cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")}`;
    const toSave: CounterfactualScenarioConfig = {
      ...activeScenario,
      id,
      name: cleanName,
    };
    setSavedScenarios((prev) => saveScenarioToLibrary(prev, toSave));
    setScenarioNameInput(`Scenario ${savedScenarios.length + 2}`);
  }

  const validation = useMemo(() => {
    if (!activeScenario) return null;
    return validateCounterfactualParameters(activeScenario.parameters);
  }, [activeScenario]);

  const activeResult = useMemo(() => {
    void replayNonce;
    if (!snapshot || !activeScenario || !validation?.valid) {
      onActiveResultChange?.(null);
      return null;
    }
    const res = runCounterfactualScenario(snapshot, activeScenario);
    onActiveResultChange?.(res);
    return res;
  }, [snapshot, activeScenario, validation, replayNonce, onActiveResultChange]);

  const savedResults = useMemo(() => {
    if (!snapshot) return [];
    return savedScenarios.flatMap((scn) => {
      const check = validateCounterfactualParameters(scn.parameters);
      if (!check.valid) return [];
      return [runCounterfactualScenario(snapshot, scn)];
    });
  }, [snapshot, savedScenarios]);

  React.useEffect(()=>{
    if(!resultRef)return;
    resultRef.current=activeResult?[...savedResults.filter(r=>r.resultHashSha256!==activeResult.resultHashSha256),activeResult]:savedResults;
    return ()=>{resultRef.current=[]};
  },[activeResult,savedResults,resultRef]);
  React.useEffect(()=>{setSnapshot(null);setSavedScenarios([]);setActiveScenario(null)},[paths]);
  const comparisonRows = useMemo(() => {
    if (savedResults.length === 0) return [];
    return compareScenarios(savedResults[0], savedResults);
  }, [savedResults]);

  const canSnapshot = unit === "m" && paths.some((tr) => tr.length > 0);

  return (
    <section
      aria-label="Counterfactual simulation"
      style={{
        padding: 16,
        border: "1px solid var(--line, #263240)",
        borderRadius: 12,
        background: "var(--card, #111821)",
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 10,
          justifyContent: "space-between",
        }}
      >
        <h3 style={{ margin: 0 }}>Counterfactual simulation</h3>
        <span
          style={{
            font: "11px monospace",
            padding: "3px 8px",
            borderRadius: 5,
            background: "#a855f722",
            color: "#d8b4fe",
          }}
        >
          SIMULATION · SEPARATE FROM OBSERVED EVIDENCE
        </span>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
        <button type="button" disabled={!canSnapshot} onClick={takeSnapshot}>
          Snapshot V-{String(selectedTrackId).padStart(2, "0")} at{" "}
          {fmt(currentTimeSec)} s
        </button>
        {snapshot && (
          <>
            <button type="button" onClick={handleReset}>
              Reset to snapshot
            </button>
            <button
              type="button"
              onClick={() => setReplayNonce((n) => n + 1)}
            >
              Deterministic replay
            </button>
          </>
        )}
      </div>

      {unit !== "m" && (
        <p style={{ marginTop: 8 }}>
          Calibrate the road plane to meters before running counterfactual
          simulation. Pixel-space coordinates are never treated as meters.
        </p>
      )}

      {snapshotError && (
        <p role="alert" style={{ color: "#fb7185", marginTop: 8 }}>
          {snapshotError}
        </p>
      )}

      {snapshot && activeScenario && (
        <>
          <p
            style={{
              font: "12px monospace",
              marginTop: 10,
              color: "var(--muted, #a0aec0)",
            }}
          >
            Evidence SHA-256: {snapshot.evidenceHashSha256.slice(0, 16)}… ·{" "}
            {activeResult?.evidenceIntact ? "Evidence intact" : "Pending check"}
          </p>

          {/* Parameter controls covering all 9 counterfactual variables */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 10,
              marginTop: 10,
            }}
          >
            <label>
              Start time (s)
              <input
                type="number"
                step="0.05"
                min={0}
                max={activeScenario.parameters.endTimeSec}
                value={activeScenario.parameters.startTimeSec}
                onChange={(e) => updateParam("startTimeSec", +e.target.value)}
              />
            </label>

            <label>
              Initial speed (m/s)
              <input
                type="number"
                step="0.1"
                min={SPEED_BOUNDS.min}
                max={SPEED_BOUNDS.max}
                value={activeScenario.parameters.initialSpeedMps}
                onChange={(e) =>
                  updateParam("initialSpeedMps", +e.target.value)
                }
              />
            </label>

            <label>
              Braking trigger time (s)
              <input
                type="number"
                step="0.05"
                min={0}
                value={activeScenario.parameters.brakingTimeSec}
                onChange={(e) => updateParam("brakingTimeSec", +e.target.value)}
              />
            </label>

            <label>
              Reaction delay (s)
              <input
                type="number"
                step="0.05"
                min={REACTION_DELAY_BOUNDS.min}
                max={REACTION_DELAY_BOUNDS.max}
                value={activeScenario.parameters.reactionDelaySec}
                onChange={(e) =>
                  updateParam("reactionDelaySec", +e.target.value)
                }
              />
            </label>

            <label>
              Friction μ ({FRICTION_BOUNDS.min}–{FRICTION_BOUNDS.max})
              <input
                type="number"
                step="0.05"
                min={FRICTION_BOUNDS.min}
                max={FRICTION_BOUNDS.max}
                value={activeScenario.parameters.frictionMu}
                onChange={(e) => updateParam("frictionMu", +e.target.value)}
              />
            </label>

            <label>
              Deceleration cap (m/s²)
              <input
                type="number"
                step="0.5"
                min={DECELERATION_CAP_BOUNDS.min}
                max={DECELERATION_CAP_BOUNDS.max}
                value={
                  Number.isFinite(activeScenario.parameters.decelerationCapMps2)
                    ? activeScenario.parameters.decelerationCapMps2
                    : 12
                }
                onChange={(e) =>
                  updateParam("decelerationCapMps2", +e.target.value)
                }
              />
            </label>

            <label>
              Vehicle length (m, assumed)
              <input
                type="number"
                step="0.1"
                min={DIMENSION_BOUNDS.minLengthM}
                max={DIMENSION_BOUNDS.maxLengthM}
                value={activeScenario.parameters.dimensions.lengthM}
                onChange={(e) =>
                  updateParam("dimensions", {
                    ...activeScenario.parameters.dimensions,
                    lengthM: +e.target.value,
                  })
                }
              />
            </label>

            <label>
              Vehicle width (m, assumed)
              <input
                type="number"
                step="0.05"
                min={DIMENSION_BOUNDS.minWidthM}
                max={DIMENSION_BOUNDS.maxWidthM}
                value={activeScenario.parameters.dimensions.widthM}
                onChange={(e) =>
                  updateParam("dimensions", {
                    ...activeScenario.parameters.dimensions,
                    widthM: +e.target.value,
                  })
                }
              />
            </label>

            <label>
              Initial X (m)
              <input
                type="number"
                step="0.25"
                value={activeScenario.parameters.initialPositionM.xM}
                onChange={(e) =>
                  updateParam("initialPositionM", {
                    ...activeScenario.parameters.initialPositionM,
                    xM: +e.target.value,
                  })
                }
              />
            </label>

            <label>
              Initial Y (m)
              <input
                type="number"
                step="0.25"
                value={activeScenario.parameters.initialPositionM.yM}
                onChange={(e) =>
                  updateParam("initialPositionM", {
                    ...activeScenario.parameters.initialPositionM,
                    yM: +e.target.value,
                  })
                }
              />
            </label>

            <label>
              Heading (deg)
              <input
                type="number"
                step="1"
                value={Math.round(
                  activeScenario.parameters.headingRad * RAD_TO_DEG * 10,
                ) / 10}
                onChange={(e) =>
                  updateParam("headingRad", +e.target.value * DEG_TO_RAD)
                }
              />
            </label>
          </div>

          {/* Illustrative surface friction presets */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
            {FRICTION_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => updateParam("frictionMu", preset.frictionMu)}
              >
                {preset.label}: μ={preset.frictionMu}
              </button>
            ))}
          </div>

          {validation && !validation.valid && (
            <ul role="alert" style={{ color: "#fb7185", marginTop: 8 }}>
              {validation.issues.map((issue) => (
                <li key={issue.field}>
                  {issue.field}: {issue.message}
                </li>
              ))}
            </ul>
          )}

          {activeResult && (
            <>
              <CounterfactualOverlaySvg
                snapshot={snapshot}
                activeResult={activeResult}
                comparisonResults={savedResults.filter(
                  (r) => r.scenario.id !== activeResult.scenario.id,
                )}
                currentTimeSec={currentTimeSec}
              />

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                  gap: 10,
                  marginTop: 12,
                  fontSize: 13,
                }}
              >
                <div>
                  <strong>Braking point</strong>
                  <div>
                    ({fmt(activeResult.analytic.brakingOnsetPointM.xM)},{" "}
                    {fmt(activeResult.analytic.brakingOnsetPointM.yM)}) m at{" "}
                    {fmt(activeResult.analytic.brakingOnsetTimeSec)} s
                  </div>
                </div>
                <div>
                  <strong>Stop point</strong>
                  <div>
                    ({fmt(activeResult.analytic.stopPointM.xM)},{" "}
                    {fmt(activeResult.analytic.stopPointM.yM)}) m at{" "}
                    {fmt(activeResult.analytic.stopTimeSec)} s
                  </div>
                </div>
                <div>
                  <strong>Stopping distance</strong>
                  <div>
                    Analytic {fmt(activeResult.analytic.totalStopDistanceM)} m ·
                    Numerical{" "}
                    {fmt(activeResult.numericalComparison.numericalStopDistanceM)}{" "}
                    m (|Δ| ={" "}
                    {activeResult.numericalComparison.absoluteErrorM.toExponential(
                      2,
                    )}{" "}
                    m)
                  </div>
                </div>
                <div>
                  <strong>Minimum separation</strong>
                  <div>
                    {activeResult.closestInteraction ? (
                      <>
                        Center{" "}
                        {fmt(
                          activeResult.closestInteraction.minCenterDistanceM,
                        )}{" "}
                        m · Box clearance{" "}
                        {fmt(
                          activeResult.closestInteraction.minEdgeClearanceM,
                        )}{" "}
                        m ·{" "}
                        {activeResult.closestInteraction.proxyContact
                          ? `Proxy overlap at ${fmt(
                              activeResult.closestInteraction
                                .firstContactTimeSec,
                            )} s`
                          : "No proxy overlap"}
                      </>
                    ) : (
                      "No other observed vehicles in horizon"
                    )}
                  </div>
                </div>
              </div>

              {/* Save & compare scenarios */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 8,
                  alignItems: "center",
                  marginTop: 14,
                }}
              >
                <input
                  type="text"
                  aria-label="Scenario name"
                  value={scenarioNameInput}
                  onChange={(e) => setScenarioNameInput(e.target.value)}
                  style={{
                    border: "1px solid var(--line, #263240)",
                    padding: "6px 10px",
                    background: "var(--bg, #080c12)",
                  }}
                />
                <button type="button" onClick={handleSaveScenario}>
                  Save scenario
                </button>
              </div>

              {comparisonRows.length > 0 && (
                <div style={{ overflowX: "auto", marginTop: 12 }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: 13,
                    }}
                  >
                    <thead>
                      <tr>
                        <th align="left">Scenario</th>
                        <th align="right">Stop dist (m)</th>
                        <th align="right">Δ Stop (m)</th>
                        <th align="right">Min clr (m)</th>
                        <th align="left">Proxy overlap vs baseline</th>
                        <th align="left">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparisonRows.map((row) => (
                        <tr
                          key={row.scenarioId}
                          style={{
                            borderTop: "1px solid var(--line, #263240)",
                          }}
                        >
                          <td>{row.scenarioName}</td>
                          <td align="right">{fmt(row.totalStopDistanceM)}</td>
                          <td align="right">
                            {row.deltaStopDistanceM >= 0 ? "+" : ""}
                            {fmt(row.deltaStopDistanceM)}
                          </td>
                          <td align="right">{fmt(row.minEdgeClearanceM)}</td>
                          <td>
                            {contactOutcomeLabel(row.contactOutcomeVsBaseline)}
                          </td>
                          <td>
                            <button
                              type="button"
                              onClick={() => {
                                const found = savedScenarios.find(
                                  (s) => s.id === row.scenarioId,
                                );
                                if (found) setActiveScenario(found);
                              }}
                            >
                              Load
                            </button>{" "}
                            {row.scenarioId !== "baseline" && (
                              <button
                                type="button"
                                onClick={() =>
                                  setSavedScenarios((prev) =>
                                    removeScenarioFromLibrary(
                                      prev,
                                      row.scenarioId,
                                    ),
                                  )
                                }
                              >
                                Remove
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}

      <p
        style={{
          fontSize: 12,
          marginTop: 12,
          color: "var(--muted, #a0aec0)",
        }}
      >
        {COUNTERFACTUAL_DISCLAIMER}
      </p>
    </section>
  );
}
