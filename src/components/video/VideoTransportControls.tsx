"use client";

import React from "react";
import {
  Play,
  Pause,
  Rewind,
  SkipBack,
  SkipForward,
  Repeat,
} from "lucide-react";
import {
  ClockState,
  LoopRange,
  SUPPORTED_PLAYBACK_RATES,
  WorkloadEstimate,
} from "../../core/video";

export interface VideoTransportControlsProps {
  clock: ClockState;
  workload?: WorkloadEstimate | null;
  disabled?: boolean;
  onPlayForward: () => void;
  onPlayReverse: () => void;
  onPause: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onSeek: (requestedTimeSec: number) => void;
  onRateChange: (rate: number) => void;
  onLoopChange: (loop: Partial<LoopRange>) => void;
}

function formatSec(sec: number, digits = 3): string {
  return Number.isFinite(sec) ? sec.toFixed(digits) : "—";
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Reusable synchronized transport and timing-provenance control bar for
 * Video and Synchronization (Assignment 01).
 * Displays requested vs. presentation timestamps separately and labels
 * seek-only timing explicitly as approximate.
 */
export function VideoTransportControls({
  clock,
  workload,
  disabled = false,
  onPlayForward,
  onPlayReverse,
  onPause,
  onStepBack,
  onStepForward,
  onSeek,
  onRateChange,
  onLoopChange,
}: VideoTransportControlsProps) {
  const isPlayingForward = clock.playing && clock.direction === 1;
  const isPlayingReverse = clock.playing && clock.direction === -1;
  const driftMs = clock.driftSec * 1000;

  return (
    <section
      className="video-transport"
      aria-label="Synchronized video transport controls"
      data-timing-source={clock.timingSource}
      data-timing-approximate={clock.isApproximate ? "true" : "false"}
    >
      <div className="bar">
        <button
          type="button"
          disabled={disabled}
          title={isPlayingReverse ? "Pause reverse playback" : "Play in reverse"}
          aria-pressed={isPlayingReverse}
          onClick={() => (isPlayingReverse ? onPause() : onPlayReverse())}
        >
          {isPlayingReverse ? <Pause /> : <Rewind />}
        </button>

        <button
          type="button"
          disabled={disabled}
          title={
            clock.frameCount !== null ? "Previous indexed frame" : "Step back"
          }
          onClick={onStepBack}
        >
          <SkipBack />
        </button>

        <button
          type="button"
          className="primary round"
          disabled={disabled}
          title={isPlayingForward ? "Pause" : "Play"}
          aria-pressed={isPlayingForward}
          onClick={() => (isPlayingForward ? onPause() : onPlayForward())}
        >
          {isPlayingForward ? <Pause /> : <Play fill="currentColor" />}
        </button>

        <button
          type="button"
          disabled={disabled}
          title={
            clock.frameCount !== null ? "Next indexed frame" : "Step forward"
          }
          onClick={onStepForward}
        >
          <SkipForward />
        </button>

        <select
          aria-label="Playback rate"
          disabled={disabled}
          value={clock.rate}
          onChange={(e) => onRateChange(Number(e.target.value))}
        >
          {SUPPORTED_PLAYBACK_RATES.map((rate) => (
            <option key={rate} value={rate}>
              {rate}×
            </option>
          ))}
        </select>

        <button
          type="button"
          disabled={disabled}
          title="Toggle A-B loop"
          aria-pressed={clock.loop.enabled}
          onClick={() => onLoopChange({ enabled: !clock.loop.enabled })}
        >
          <Repeat /> {clock.loop.enabled ? "Loop on" : "Loop off"}
        </button>

        {clock.loop.enabled && (
          <>
            <label>
              Loop start (s)
              <input
                type="number"
                step="0.05"
                min={0}
                max={clock.durationSec}
                disabled={disabled}
                value={Number(clock.loop.startSec.toFixed(3))}
                onChange={(e) =>
                  onLoopChange({ startSec: Number(e.target.value) })
                }
              />
            </label>
            <label>
              Loop end (s)
              <input
                type="number"
                step="0.05"
                min={clock.loop.startSec}
                max={clock.durationSec}
                disabled={disabled}
                value={Number(clock.loop.endSec.toFixed(3))}
                onChange={(e) =>
                  onLoopChange({ endSec: Number(e.target.value) })
                }
              />
            </label>
          </>
        )}
      </div>

      <div className="timeline">
        <input
          aria-label="Seek time (seconds)"
          type="range"
          min={0}
          max={clock.durationSec || 1}
          step={0.001}
          disabled={disabled}
          value={clock.canonicalTimeSec}
          onChange={(e) => {
            onPause();
            onSeek(Number(e.target.value));
          }}
        />
      </div>

      <div className="timing-provenance" aria-live="polite">
        <span data-testid="timing-label">{clock.timingLabel}</span>
        {" · "}
        <code data-testid="presentation-time">
          PTS {formatSec(clock.presentationTimeSec)} s
        </code>
        {" · "}
        <code data-testid="requested-time">
          Req {formatSec(clock.requestedTimeSec)} s
        </code>
        {" · "}
        <code data-testid="timing-drift">
          Δ {driftMs >= 0 ? "+" : ""}
          {driftMs.toFixed(1)} ms
        </code>
        {clock.frameIndex !== null && clock.frameCount !== null && (
          <>
            {" · "}
            <code data-testid="frame-counter">
              Frame {clock.frameIndex + 1} / {clock.frameCount}
            </code>
          </>
        )}
      </div>

      {workload && (
        <div className="workload-summary" data-testid="workload-summary">
          <span>
            Workload: {workload.sampleCount} samples ({workload.hz} Hz,{" "}
            {formatSec(workload.trimStartSec, 2)}–
            {formatSec(workload.trimEndSec, 2)} s) ·{" "}
            {workload.analysisWidthPx}×{workload.analysisHeightPx} px · ~
            {formatMb(workload.estimatedWorkingMemoryBytes)} working buffer ·{" "}
            {workload.decodeBackend}
          </span>
          {workload.warnings.length > 0 && (
            <ul>
              {workload.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
