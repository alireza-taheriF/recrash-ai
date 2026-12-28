"use client";
import type { Point } from "../../core/math";
import type { ClosestApproachSummary, WorkspaceProvenance } from "./types";
import {
  defaultTrackColor,
  detectTrackGaps,
  formatAccessibleMetric,
  formatSeconds,
} from "./timelineUtils";

export interface WorkspaceInspectorProps {
  provenance: WorkspaceProvenance;
  time: number;
  paths: readonly (readonly Point[])[];
  current: readonly Point[];
  selectedTrackId: number;
  gapThreshold: number;
  smoothWindow: boolean;
  closest?: ClosestApproachSummary;
  busy?: boolean;
  trackColor?: (trackId: number) => string;
  onSelectTrack: (trackId: number) => void;
  onToggleSmoothWindow: () => void;
  onEditObservation?: () => void;
}

export function WorkspaceInspector({
  provenance,
  time,
  paths,
  current,
  selectedTrackId,
  gapThreshold,
  smoothWindow,
  closest,
  busy = false,
  trackColor = defaultTrackColor,
  onSelectTrack,
  onToggleSmoothWindow,
  onEditObservation,
}: WorkspaceInspectorProps) {
  const activeTrack = paths.find((p) => p[0]?.id === selectedTrackId) ?? [];
  const activeObservation = current.find((p) => p.id === selectedTrackId);
  const gaps = detectTrackGaps(activeTrack, gapThreshold);

  const observationKind = !activeObservation
    ? "Unavailable at current time"
    : activeObservation.label === "manual"
      ? "Manual observation"
      : "Detected observation";

  return (
    <aside
      className="rc-inspector"
      aria-label="Track and provenance inspector"
    >
      <div className="rc-panel-heading">
        <h3>Inspector · {provenance.unit === "m" ? "Estimated meters" : "Pixel space"}</h3>
        <span className="rc-panel-subtitle">
          {provenance.detectorEngine} · {provenance.sampleRateHz} Hz
        </span>
      </div>

      {/* Track selector synchronized across Video, 3D Scene, Timeline, and Inspector */}
      <div className="rc-track-pills" role="group" aria-label="Select tracked vehicle">
        {paths.filter((p) => p.length > 0).length > 0 ? (
          paths
            .filter((p) => p.length > 0)
            .map((track) => {
              const tid = track[0].id;
              const isSelected = tid === selectedTrackId;
              return (
                <button
                  key={tid}
                  type="button"
                  className={`rc-track-pill ${isSelected ? "is-selected" : ""}`}
                  aria-pressed={isSelected}
                  data-track-pill={tid}
                  onClick={() => onSelectTrack(tid)}
                >
                  <span
                    className="rc-track-swatch"
                    style={{ background: trackColor(tid) }}
                    aria-hidden="true"
                  />
                  <span>
                    V-{String(tid).padStart(2, "0")} ({track.length})
                  </span>
                </button>
              );
            })
        ) : (
          <p className="rc-muted-note">No tracked observations available.</p>
        )}
      </div>

      {/* Live readout for current canonical time & selected track */}
      <dl className="rc-metric-grid" aria-live="polite">
        <div className="rc-metric-row">
          <dt>Selected track</dt>
          <dd data-testid="inspector-selected-track">
            {activeTrack.length
              ? `V-${String(selectedTrackId).padStart(2, "0")}`
              : "Unavailable"}
          </dd>
        </div>
        <div className="rc-metric-row">
          <dt>Canonical time</dt>
          <dd>{formatSeconds(time, 3)}</dd>
        </div>
        <div className="rc-metric-row">
          <dt>Observation provenance</dt>
          <dd>{observationKind}</dd>
        </div>
        <div className="rc-metric-row">
          <dt>Position ({provenance.unit})</dt>
          <dd>
            {activeObservation
              ? `${formatAccessibleMetric(activeObservation.X, provenance.unit)}, ${formatAccessibleMetric(activeObservation.Y, provenance.unit)}`
              : "Unavailable"}
          </dd>
        </div>
        <div className="rc-metric-row">
          <dt>Estimated speed</dt>
          <dd>
            {activeObservation
              ? formatAccessibleMetric(
                  activeObservation.speed,
                  `${provenance.unit}/s`,
                )
              : "Unavailable"}
          </dd>
        </div>
        <div className="rc-metric-row">
          <dt>Estimated acceleration</dt>
          <dd>
            {activeObservation
              ? formatAccessibleMetric(
                  activeObservation.acc,
                  `${provenance.unit}/s²`,
                )
              : "Unavailable"}
          </dd>
        </div>
        <div className="rc-metric-row">
          <dt>Detector confidence</dt>
          <dd>
            {activeObservation?.score !== undefined
              ? activeObservation.score.toFixed(2)
              : "Unavailable"}
          </dd>
        </div>
        <div className="rc-metric-row">
          <dt>Unobserved gaps</dt>
          <dd>{gaps.length}</dd>
        </div>
      </dl>

      <div className="rc-inspector-actions">
        <button
          type="button"
          className="rc-action-btn"
          aria-pressed={smoothWindow}
          disabled={busy || activeTrack.length < 2}
          onClick={onToggleSmoothWindow}
        >
          {smoothWindow ? "Wide derivative window" : "Short derivative window"}
        </button>
        <button
          type="button"
          className="rc-action-btn"
          disabled={busy || !onEditObservation}
          title={
            !onEditObservation
              ? "Observation editing unavailable in this mode"
              : "Add or replace observation at current time"
          }
          onClick={() => onEditObservation?.()}
        >
          Add / correct box
        </button>
      </div>

      <div className="rc-provenance-footer">
        <p>
          <strong>Closest sampled pair:</strong>{" "}
          {closest
            ? `${formatAccessibleMetric(closest.d, provenance.unit)} at ${formatSeconds(closest.t, 2)} (sampled proxies only; contact unconfirmed)`
            : "Unavailable"}
        </p>
        <p>
          <strong>Source:</strong> {provenance.sourceName} ·{" "}
          {provenance.statusMessage}
          {provenance.calibrationNote ? ` · ${provenance.calibrationNote}` : ""}
        </p>
      </div>
    </aside>
  );
}
