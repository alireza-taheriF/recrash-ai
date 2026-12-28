"use client";

import { useMemo, useState } from "react";
import {
  methodLabel,
  type TrajectoryBundle,
  type TrajectoryMethod,
  type TrajectorySample,
  type TrajectorySeries,
} from "../../core/trajectories";
import {
  analyzePairwiseInteraction,
  convertAcceleration,
  convertAngle,
  convertDistance,
  convertSpeed,
  createManualConfirmation,
  formatAccelerationUnit,
  formatQuantity,
  resolveUnitSystemForFrame,
  type ConfirmationEvidenceBasis,
  type ManualConfirmation,
  type ManualConfirmationStatus,
  type OrientedDimensions,
  type PairwiseInteractionAnalysis,
  type UnitSystem,
} from "../../core/physics";

export interface MeasurementPanelProps {
  /** All extracted trajectory bundles (one per vehicle track). */
  bundles: readonly TrajectoryBundle[];
  /** Currently selected primary track ID. */
  selectedTrackId: number | null;
  /** Optional secondary track ID for pairwise interaction analysis. */
  comparisonTrackId?: number | null;
  /** Current canonical playback/inspection timestamp in seconds. */
  currentTimeS: number;
  /** Active trajectory estimation method (controlled or uncontrolled). */
  method?: TrajectoryMethod;
  onMethodChange?: (method: TrajectoryMethod) => void;
  /** Active unit system (automatically locked to pixels when uncalibrated). */
  unitSystem?: UnitSystem;
  onUnitSystemChange?: (unitSystem: UnitSystem) => void;
  /** Optional assumed/confirmed oriented vehicle dimensions keyed by track ID. */
  dimensionsByTrackId?: Readonly<Record<number, OrientedDimensions>>;
  /** Optional manual confirmation record for the active vehicle pair. */
  manualConfirmation?: ManualConfirmation | null;
  onManualConfirmationChange?: (confirmation: ManualConfirmation | null) => void;
  /** Optional callback to seek the timeline to a timestamp (e.g. closest approach or overlap start). */
  onSeekTimeS?: (timeS: number) => void;
}

const METHODS: readonly TrajectoryMethod[] = [
  "raw",
  "savitzky_golay",
  "kalman",
  "polynomial",
];

function selectSeries(
  bundle: TrajectoryBundle,
  method: TrajectoryMethod,
): TrajectorySeries {
  switch (method) {
    case "raw":
      return bundle.raw;
    case "savitzky_golay":
      return bundle.savitzkyGolay;
    case "kalman":
      return bundle.kalman;
    case "polynomial":
      return bundle.polynomial;
  }
}

function findNearestSample(
  series: TrajectorySeries,
  timeS: number,
  toleranceS = 0.055,
): TrajectorySample | null {
  let best: TrajectorySample | null = null;
  let bestDt = Infinity;
  for (const s of series.samples) {
    const dt = Math.abs(s.t - timeS);
    if (dt <= toleranceS && dt < bestDt) {
      best = s;
      bestDt = dt;
    }
  }
  return best;
}

function formatRatioPct(ratio: number): string {
  if (!Number.isFinite(ratio)) return "Unavailable";
  return `${(ratio * 100).toFixed(1)}%`;
}

export function MeasurementPanel({
  bundles,
  selectedTrackId,
  comparisonTrackId,
  currentTimeS,
  method: controlledMethod,
  onMethodChange,
  unitSystem: controlledUnit,
  onUnitSystemChange,
  dimensionsByTrackId,
  manualConfirmation: controlledConfirmation,
  onManualConfirmationChange,
  onSeekTimeS,
}: MeasurementPanelProps) {
  const [localMethod, setLocalMethod] = useState<TrajectoryMethod>("polynomial");
  const [localUnit, setLocalUnit] = useState<UnitSystem>("SI");
  const [localConfirmation, setLocalConfirmation] =
    useState<ManualConfirmation | null>(null);
  const [draftStatus, setDraftStatus] =
    useState<ManualConfirmationStatus>("unconfirmed");
  const [draftBasis, setDraftBasis] =
    useState<ConfirmationEvidenceBasis>("visual_inspection");
  const [draftNote, setDraftNote] = useState("");

  const activeMethod = controlledMethod ?? localMethod;
  const setMethod = (next: TrajectoryMethod) => {
    setLocalMethod(next);
    onMethodChange?.(next);
  };

  const requestedUnit = controlledUnit ?? localUnit;
  const setUnit = (next: UnitSystem) => {
    setLocalUnit(next);
    onUnitSystemChange?.(next);
  };

  const primaryBundle = useMemo(
    () =>
      bundles.find((b) => b.trackId === selectedTrackId) ?? bundles[0] ?? null,
    [bundles, selectedTrackId],
  );

  const secondaryBundle = useMemo(() => {
    if (!primaryBundle) return null;
    if (
      comparisonTrackId !== undefined &&
      comparisonTrackId !== null &&
      comparisonTrackId !== primaryBundle.trackId
    ) {
      return bundles.find((b) => b.trackId === comparisonTrackId) ?? null;
    }
    return bundles.find((b) => b.trackId !== primaryBundle.trackId) ?? null;
  }, [bundles, primaryBundle, comparisonTrackId]);

  const activeFrame = primaryBundle?.frame ?? "image_pixels";
  const unitSpec = resolveUnitSystemForFrame(requestedUnit, activeFrame);
  const isMetric = activeFrame === "ground_meters";
  const baseDistUnit = isMetric ? "m" : "px";
  const baseSpeedUnit = isMetric ? "m/s" : "px/s";
  const baseAccUnit = isMetric ? "m/s2" : "px/s2";

  const activeSeries = useMemo(
    () => (primaryBundle ? selectSeries(primaryBundle, activeMethod) : null),
    [primaryBundle, activeMethod],
  );

  const currentSample = useMemo(
    () =>
      activeSeries
        ? findNearestSample(
            activeSeries,
            currentTimeS,
            Math.max(0.055, activeSeries.maxGapS * 0.5),
          )
        : null,
    [activeSeries, currentTimeS],
  );

  const confirmation =
    controlledConfirmation !== undefined
      ? controlledConfirmation
      : localConfirmation;

  const pairwise: PairwiseInteractionAnalysis | null = useMemo(() => {
    if (!primaryBundle || !secondaryBundle) return null;
    const sA = selectSeries(primaryBundle, activeMethod);
    const sB = selectSeries(secondaryBundle, activeMethod);
    return analyzePairwiseInteraction(sA, sB, {
      dimensionsA:
        primaryBundle.trackId !== null
          ? dimensionsByTrackId?.[primaryBundle.trackId]
          : undefined,
      dimensionsB:
        secondaryBundle.trackId !== null
          ? dimensionsByTrackId?.[secondaryBundle.trackId]
          : undefined,
      manualConfirmation: confirmation,
    });
  }, [
    primaryBundle,
    secondaryBundle,
    activeMethod,
    dimensionsByTrackId,
    confirmation,
  ]);

  const currentPairwise = useMemo(() => {
    if (!pairwise) return null;
    let best = null;
    let bestDt = Infinity;
    for (const p of pairwise.alignedSamples) {
      const dt = Math.abs(p.t - currentTimeS);
      if (dt <= 0.08 && dt < bestDt) {
        best = p;
        bestDt = dt;
      }
    }
    return best;
  }, [pairwise, currentTimeS]);

  if (!primaryBundle || !activeSeries) {
    return (
      <article aria-label="Motion and physics measurements">
        <h3>Motion and physics</h3>
        <p>No trajectory observations available.</p>
      </article>
    );
  }

  const fmtDist = (v: number) =>
    formatQuantity(
      convertDistance(v, baseDistUnit, unitSpec.distance),
      unitSpec.distance,
    );
  const fmtSpeed = (v: number) =>
    formatQuantity(
      convertSpeed(v, baseSpeedUnit, unitSpec.speed),
      unitSpec.speed,
    );
  const fmtAcc = (v: number) =>
    formatQuantity(
      convertAcceleration(v, baseAccUnit, unitSpec.acceleration),
      formatAccelerationUnit(unitSpec.acceleration),
    );
  const fmtHeading = (rad: number, status: TrajectorySample["headingStatus"]) => {
    if (status === "stationary_unavailable") return "Unavailable (stationary)";
    if (!Number.isFinite(rad)) return "Unavailable";
    return formatQuantity(convertAngle(rad, "rad", "deg"), "deg", 1);
  };

  const summaries = [
    primaryBundle.windowComparison.raw,
    primaryBundle.windowComparison.savitzkyGolay,
    primaryBundle.windowComparison.kalman,
    primaryBundle.windowComparison.polynomial,
  ];

  const handleSaveConfirmation = () => {
    if (primaryBundle.trackId === null || secondaryBundle?.trackId === null || !secondaryBundle) {
      return;
    }
    const record = createManualConfirmation({
      trackAId: primaryBundle.trackId,
      trackBId: secondaryBundle.trackId,
      status: draftStatus,
      evidenceBasis: draftBasis,
      note: draftNote.trim() || "Recorded via measurement panel.",
      confirmedTimeS: currentTimeS,
    });
    setLocalConfirmation(record);
    onManualConfirmationChange?.(record);
  };

  return (
    <article aria-label="Motion and physics measurements">
      <h3>
        Motion and physics ·{" "}
        {isMetric ? `calibrated (${unitSpec.distance})` : "uncalibrated (px)"}
      </h3>

      <div className="bar" style={{ flexWrap: "wrap" }}>
        <label>
          Estimator{" "}
          <select
            aria-label="Trajectory estimator"
            value={activeMethod}
            onChange={(e) => setMethod(e.target.value as TrajectoryMethod)}
          >
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {methodLabel(m)}
              </option>
            ))}
          </select>
        </label>

        <label>
          Units{" "}
          <select
            aria-label="Unit system"
            value={unitSpec.system}
            disabled={!isMetric}
            onChange={(e) => setUnit(e.target.value as UnitSystem)}
          >
            {isMetric ? (
              <>
                <option value="SI">SI (m, m/s, m/s²)</option>
                <option value="metric_road">Metric road (m, km/h, m/s²)</option>
                <option value="imperial">Imperial (ft, mph, ft/s²)</option>
              </>
            ) : (
              <option value="pixels">Pixels (px, px/s, px/s²)</option>
            )}
          </select>
        </label>
      </div>

      <p>
        Track V-{primaryBundle.trackId ?? "?"} at {currentTimeS.toFixed(3)} s ·{" "}
        {activeSeries.samples.length} valid samples ·{" "}
        {activeSeries.gaps.length} explicit gaps ·{" "}
        {activeSeries.rejectedProjectionCount} rejected projections
      </p>

      {currentSample ? (
        <div>
          <p>
            Position ({currentSample.provenance.position}):{" "}
            {fmtDist(currentSample.X)}, {fmtDist(currentSample.Y)} · Speed (
            {currentSample.provenance.velocity}): {fmtSpeed(currentSample.speed)}{" "}
            · Heading: {fmtHeading(currentSample.heading, currentSample.headingStatus)}
          </p>
          <p>
            Tangential acc: {fmtAcc(currentSample.tangentialAcc)} · Normal acc:{" "}
            {fmtAcc(currentSample.normalAcc)} · Total acc:{" "}
            {fmtAcc(currentSample.acc)} · Window:{" "}
            {currentSample.windowMeta.sampleCount} samples (
            {currentSample.windowMeta.durationS.toFixed(3)} s)
          </p>
          <p>
            Contact proxy: {currentSample.proxyBias.proxyKind} (
            {currentSample.proxyBias.clipped
              ? `clipped: ${currentSample.proxyBias.clippedEdges.join(", ")}`
              : "unclipped"}
            )
            {isMetric &&
              Number.isFinite(currentSample.proxyBias.sensitivityMPerPx) &&
              ` · local scale ${currentSample.proxyBias.sensitivityMPerPx.toFixed(3)} m/px`}
          </p>
        </div>
      ) : (
        <p>Observation unavailable at {currentTimeS.toFixed(3)} s.</p>
      )}

      <h4>Derivative windows and peak attenuation</h4>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr>
            <th align="left">Method</th>
            <th align="right">Median window</th>
            <th align="right">Peak speed</th>
            <th align="right">Speed ratio</th>
            <th align="right">Peak acc</th>
            <th align="right">Acc ratio</th>
          </tr>
        </thead>
        <tbody>
          {summaries.map((s) => (
            <tr
              key={s.method}
              style={{
                fontWeight: s.method === activeMethod ? 700 : 400,
                borderTop: "1px solid var(--line)",
              }}
            >
              <td>{methodLabel(s.method)}</td>
              <td align="right">
                {Number.isFinite(s.medianWindowSamples)
                  ? `${s.medianWindowSamples.toFixed(0)} (${s.medianWindowDurationS.toFixed(2)} s)`
                  : "Unavailable"}
              </td>
              <td align="right">{fmtSpeed(s.peakSpeed)}</td>
              <td align="right">{formatRatioPct(s.speedAttenuationRatio)}</td>
              <td align="right">{fmtAcc(s.peakAcc)}</td>
              <td align="right">{formatRatioPct(s.accAttenuationRatio)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {pairwise && (
        <div style={{ marginTop: 14 }}>
          <h4>
            Pairwise interaction · V-{pairwise.trackAId ?? "?"} vs V-
            {pairwise.trackBId ?? "?"}
          </h4>

          {pairwise.closestApproach ? (
            <p>
              Closest approach (estimated):{" "}
              {fmtDist(pairwise.closestApproach.discreteProxyDistance)} at{" "}
              {pairwise.closestApproach.discreteTimeS.toFixed(3)} s (refined{" "}
              {fmtDist(pairwise.closestApproach.refinedProxyDistance)} at{" "}
              {pairwise.closestApproach.refinedTimeS.toFixed(3)} s) · Relative
              speed {fmtSpeed(pairwise.closestApproach.relativeSpeedAtClosest)}
              {onSeekTimeS && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() =>
                      onSeekTimeS(pairwise.closestApproach!.discreteTimeS)
                    }
                  >
                    Jump to closest
                  </button>
                </>
              )}
            </p>
          ) : (
            <p>Closest approach unavailable (no aligned timestamps).</p>
          )}

          {currentPairwise && (
            <p>
              At {currentPairwise.t.toFixed(3)} s · Relative speed{" "}
              {fmtSpeed(currentPairwise.relSpeed)} · Closing speed{" "}
              {fmtSpeed(currentPairwise.closingSpeed)} · Conditional TTC
              (constant velocity):{" "}
              {currentPairwise.conditionalTtc.status === "finite_conditional"
                ? `${currentPairwise.conditionalTtc.ttcS.toFixed(2)} s`
                : `Unavailable (${currentPairwise.conditionalTtc.status})`}
            </p>
          )}

          <p>
            Oriented-footprint possible overlap intervals:{" "}
            {pairwise.possibleOverlapIntervals.length} · Image-box overlap
            frames (diagnostic only, never asserts physical contact):{" "}
            {pairwise.imageOverlapFrameCount} · Contact status:{" "}
            <strong>
              {pairwise.manualConfirmation
                ? `${pairwise.manualConfirmation.status} (manual confirmation)`
                : "unconfirmed"}
            </strong>
          </p>

          {pairwise.possibleOverlapIntervals.map((interval, idx) => (
            <p key={idx}>
              Possible overlap #{idx + 1}: {interval.startTimeS.toFixed(3)} s –{" "}
              {interval.endTimeS.toFixed(3)} s ({interval.sampleCount} samples,
              min proxy {fmtDist(interval.minProxyDistanceM)}).{" "}
              {interval.warning}
            </p>
          ))}

          <div className="bar" style={{ flexWrap: "wrap", marginTop: 8 }}>
            <label>
              Manual confirmation{" "}
              <select
                aria-label="Manual contact confirmation status"
                value={draftStatus}
                onChange={(e) =>
                  setDraftStatus(e.target.value as ManualConfirmationStatus)
                }
              >
                <option value="unconfirmed">Unconfirmed</option>
                <option value="confirmed_contact">Confirmed contact</option>
                <option value="confirmed_no_contact">
                  Confirmed no contact
                </option>
                <option value="indeterminate">Indeterminate</option>
              </select>
            </label>
            <label>
              Evidence{" "}
              <select
                aria-label="Confirmation evidence basis"
                value={draftBasis}
                onChange={(e) =>
                  setDraftBasis(e.target.value as ConfirmationEvidenceBasis)
                }
              >
                <option value="visual_inspection">Visual inspection</option>
                <option value="physical_evidence">Physical evidence</option>
                <option value="multi_view">Multi-view</option>
                <option value="other">Other</option>
              </select>
            </label>
            <input
              type="text"
              aria-label="Confirmation note"
              placeholder="Analyst note (no fault inference)"
              value={draftNote}
              onChange={(e) => setDraftNote(e.target.value)}
            />
            <button type="button" onClick={handleSaveConfirmation}>
              Record confirmation
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
