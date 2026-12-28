"use client";
import { useMemo } from "react";
import type { Point } from "../../core/math";
import type {
  ClosestApproachSummary,
  TimelineEventMarker,
  TimelineThumbnail,
  WorkspaceProvenance,
} from "./types";
import {
  buildDefaultThumbnails,
  buildGapAwareSpeedSegments,
  buildTimelineMarkers,
  clampTime,
  defaultTrackColor,
  detectTrackGaps,
  formatAccessibleMetric,
  formatSeconds,
} from "./timelineUtils";

export interface WorkspaceTimelineProps {
  provenance: WorkspaceProvenance;
  time: number;
  duration: number;
  paths: readonly (readonly Point[])[];
  selectedTrackId: number;
  gapThreshold: number;
  closest?: ClosestApproachSummary;
  simulationOriginTime?: number;
  thumbnails?: readonly TimelineThumbnail[];
  extraMarkers?: readonly TimelineEventMarker[];
  busy?: boolean;
  trackColor?: (trackId: number) => string;
  onSeek: (timeSec: number) => void;
  onSelectTrack: (trackId: number) => void;
}

const CHART_W = 640;
const CHART_H = 104;

export function WorkspaceTimeline({
  provenance,
  time,
  duration,
  paths,
  selectedTrackId,
  gapThreshold,
  closest,
  simulationOriginTime,
  thumbnails,
  extraMarkers,
  busy = false,
  trackColor = defaultTrackColor,
  onSeek,
  onSelectTrack,
}: WorkspaceTimelineProps) {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 1;
  const safeTime = clampTime(time, safeDuration);
  const progressPct = (safeTime / safeDuration) * 100;

  const selectedTrack = useMemo(
    () => paths.find((p) => p[0]?.id === selectedTrackId) ?? [],
    [paths, selectedTrackId],
  );

  const selectedGaps = useMemo(
    () => detectTrackGaps(selectedTrack, gapThreshold),
    [selectedTrack, gapThreshold],
  );

  const manualEdits = useMemo(
    () => paths.flat().filter((pt) => pt.label === "manual"),
    [paths],
  );

  const markers = useMemo(
    () =>
      buildTimelineMarkers({
        duration: safeDuration,
        unit: provenance.unit,
        closest,
        simulationOriginTime,
        gaps: selectedGaps,
        manualEdits,
        extraMarkers,
      }),
    [
      safeDuration,
      provenance.unit,
      closest,
      simulationOriginTime,
      selectedGaps,
      manualEdits,
      extraMarkers,
    ],
  );

  const thumbs = useMemo(
    () =>
      thumbnails && thumbnails.length > 0
        ? thumbnails
        : buildDefaultThumbnails(safeDuration, 8),
    [thumbnails, safeDuration],
  );

  const maxSpeed = useMemo(() => {
    const allSpeeds = paths
      .flat()
      .map((pt) => pt.speed)
      .filter((v) => Number.isFinite(v) && v >= 0);
    return Math.max(0.5, ...allSpeeds);
  }, [paths]);

  const segmentsByTrack = useMemo(
    () =>
      paths
        .filter((tr) => tr.length > 0)
        .map((tr) => ({
          trackId: tr[0].id,
          segments: buildGapAwareSpeedSegments(
            tr,
            safeDuration,
            gapThreshold,
            maxSpeed,
            CHART_W,
            CHART_H,
          ),
        })),
    [paths, safeDuration, gapThreshold, maxSpeed],
  );

  const playheadX = 6 + (safeTime / safeDuration) * (CHART_W - 12);

  return (
    <section
      className="rc-timeline-panel"
      aria-label="Synchronized chart timeline"
    >
      <div className="rc-timeline-header">
        <span className="rc-timeline-title">
          Synchronized speed timeline ({provenance.unit}/s)
        </span>
        <span className="rc-timeline-meta">
          {provenance.timeSource === "DECODED_FRAME_CLOCK"
            ? "Decoded frame clock"
            : "Approximate media seek"}{" "}
          · {provenance.sampleRateHz} Hz · Gap threshold{" "}
          {gapThreshold.toFixed(2)} s
        </span>
      </div>

      {/* Filmstrip thumbnails */}
      <div
        className="rc-thumb-strip"
        role="group"
        aria-label="Timeline frame thumbnails"
      >
        {thumbs.map((thumb, idx) => {
          const isNear =
            Math.abs(thumb.time - safeTime) <= safeDuration / (thumbs.length * 2);
          return (
            <button
              key={thumb.time}
              type="button"
              className={`rc-thumb-btn ${isNear ? "is-current" : ""}`}
              disabled={busy}
              aria-label={`Jump to ${thumb.label}`}
              onClick={() => onSeek(thumb.time)}
            >
              {thumb.dataUrl ? (
                <img src={thumb.dataUrl} alt="" aria-hidden="true" />
              ) : (
                <span className="rc-thumb-placeholder" aria-hidden="true">
                  Frame {idx + 1}
                </span>
              )}
              <span className="rc-thumb-time">{thumb.label}</span>
            </button>
          );
        })}
      </div>

      {/* Synchronized SVG Speed Chart with explicit gap bands */}
      <div className="rc-chart-wrap">
        <svg
          className="rc-speed-chart"
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          role="img"
          aria-label={`Speed over time from 0 to ${safeDuration.toFixed(2)} seconds in ${provenance.unit} per second. Selected track V-${String(selectedTrackId).padStart(2, "0")}. ${selectedGaps.length} observation gap${selectedGaps.length === 1 ? "" : "s"}.`}
          onClick={(e) => {
            if (busy) return;
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width <= 0) return;
            const rel = (e.clientX - rect.left) / rect.width;
            onSeek(clampTime(rel * safeDuration, safeDuration));
          }}
        >
          <defs>
            <pattern
              id="rc-gap-hatch"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="#fb7185"
                strokeWidth="1.5"
                strokeOpacity="0.45"
              />
            </pattern>
          </defs>

          {/* Horizontal reference gridlines */}
          {[0.25, 0.5, 0.75].map((frac) => (
            <line
              key={frac}
              x1={6}
              x2={CHART_W - 6}
              y1={8 + (CHART_H - 16) * frac}
              y2={8 + (CHART_H - 16) * frac}
              stroke="currentColor"
              strokeOpacity="0.12"
              strokeDasharray="3 4"
            />
          ))}

          {/* Explicit Gap Bands for selected track */}
          {selectedGaps.map((gap) => {
            const x1 = 6 + (clampTime(gap.start, safeDuration) / safeDuration) * (CHART_W - 12);
            const x2 = 6 + (clampTime(gap.end, safeDuration) / safeDuration) * (CHART_W - 12);
            return (
              <g key={`gap-band-${gap.trackId}-${gap.start}`} data-gap-band="true">
                <rect
                  x={x1}
                  y={4}
                  width={Math.max(3, x2 - x1)}
                  height={CHART_H - 8}
                  fill="url(#rc-gap-hatch)"
                  stroke="#fb7185"
                  strokeOpacity="0.5"
                  strokeWidth="1"
                />
              </g>
            );
          })}

          {/* Gap-aware speed curves & sample points */}
          {segmentsByTrack.map(({ trackId, segments }) => {
            const isSelected = trackId === selectedTrackId;
            const stroke = trackColor(trackId);
            return (
              <g
                key={trackId}
                opacity={isSelected ? 1 : 0.35}
                data-chart-track={trackId}
                data-selected={isSelected ? "true" : "false"}
              >
                {segments.map((seg, idx) => (
                  <g key={`${trackId}-seg-${idx}`}>
                    {seg.points.length > 1 && (
                      <polyline
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isSelected ? 2.2 : 1.3}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        points={seg.points
                          .map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
                          .join(" ")}
                      />
                    )}
                    {isSelected &&
                      seg.points.map((pt) => (
                        <circle
                          key={`${trackId}-${pt.t}`}
                          cx={pt.x}
                          cy={pt.y}
                          r={2.4}
                          fill={stroke}
                          style={{ cursor: "pointer" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!busy) {
                              onSelectTrack(trackId);
                              onSeek(pt.t);
                            }
                          }}
                        />
                      ))}
                  </g>
                ))}
              </g>
            );
          })}

          {/* Canonical playhead */}
          <line
            x1={playheadX}
            x2={playheadX}
            y1={0}
            y2={CHART_H}
            stroke="#fb7185"
            strokeWidth="1.8"
          />
        </svg>
        <div className="rc-chart-scale" aria-hidden="true">
          <span>{formatAccessibleMetric(maxSpeed, `${provenance.unit}/s`, 1)}</span>
          <span>0 {provenance.unit}/s</span>
        </div>
      </div>

      {/* Scrub bar with overlaid gap & marker ticks */}
      <div className="rc-scrubber-wrap">
        <input
          className="rc-scrubber"
          aria-label="Canonical timeline scrubber"
          aria-valuemin={0}
          aria-valuemax={Number(safeDuration.toFixed(3))}
          aria-valuenow={Number(safeTime.toFixed(3))}
          aria-valuetext={`${formatSeconds(safeTime, 3)} of ${formatSeconds(safeDuration, 2)}`}
          type="range"
          min={0}
          max={safeDuration}
          step={0.001}
          value={safeTime}
          disabled={busy || duration <= 0}
          style={{
            background: `linear-gradient(to right, var(--blue, #38bdf8) ${progressPct}%, var(--line, #384454) 0%)`,
          }}
          onChange={(e) => onSeek(Number(e.target.value))}
        />
        {selectedGaps.map((gap) => (
          <span
            key={`scrub-gap-${gap.start}`}
            className="rc-scrub-gap"
            aria-hidden="true"
            style={{
              left: `${(clampTime(gap.start, safeDuration) / safeDuration) * 100}%`,
              width: `${Math.max(0.8, ((gap.end - gap.start) / safeDuration) * 100)}%`,
            }}
          />
        ))}
        {markers.map((marker) => (
          <button
            key={marker.id}
            type="button"
            className={`rc-marker-pin rc-marker-pin--${marker.kind}`}
            style={{ left: `${(marker.time / safeDuration) * 100}%` }}
            title={`${marker.label}: ${marker.detail}`}
            aria-label={`${marker.label}: ${marker.detail}`}
            disabled={busy}
            onClick={() => onSeek(marker.time)}
          />
        ))}
      </div>

      {/* Accessible event markers & gaps summary */}
      <div className="rc-timeline-footer">
        <div className="rc-marker-list" role="list" aria-label="Timeline event markers">
          {markers.length > 0 ? (
            markers.map((marker) => (
              <button
                key={`chip-${marker.id}`}
                type="button"
                role="listitem"
                className={`rc-marker-chip rc-marker-chip--${marker.kind}`}
                disabled={busy}
                onClick={() => onSeek(marker.time)}
              >
                <span className="rc-marker-dot" aria-hidden="true" />
                <span>{marker.label}</span>
                <code>{marker.time.toFixed(2)} s</code>
              </button>
            ))
          ) : (
            <span className="rc-muted-note">No event markers on this clip.</span>
          )}
        </div>
        {selectedGaps.length > 0 && (
          <p className="rc-gap-note" role="status">
            Unobserved gaps (not interpolated):{" "}
            {selectedGaps
              .map((g) => `${g.start.toFixed(2)}–${g.end.toFixed(2)} s`)
              .join(", ")}
          </p>
        )}
      </div>
    </section>
  );
}
