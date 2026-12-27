"use client";
import {
  Columns2,
  Crosshair,
  Grid2x2,
  History,
  Keyboard,
  Maximize,
  Minimize,
  PanelRight,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Route,
  SkipBack,
  SkipForward,
  Undo2,
  Video,
  Box as Cube,
} from "lucide-react";
import type {
  ClosestApproachSummary,
  PanelVisibility,
  SplitLayoutMode,
  WorkspaceProvenance,
} from "./types";
import { formatSeconds } from "./timelineUtils";

export interface WorkspaceToolbarProps {
  provenance: WorkspaceProvenance;
  time: number;
  duration: number;
  playing: boolean;
  rate: number;
  busy: boolean;
  showTrajectories: boolean;
  showGrid: boolean;
  layoutMode: SplitLayoutMode;
  panels: PanelVisibility;
  isFullscreen: boolean;
  fullscreenSupported: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  closest?: ClosestApproachSummary;
  onStepBack: () => void;
  onTogglePlay: () => void;
  onStepForward: () => void;
  onChangeRate: (rate: number) => void;
  onJumpClosest: () => void;
  onToggleTrajectories: () => void;
  onToggleGrid: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onChangeLayoutMode: (mode: SplitLayoutMode) => void;
  onTogglePanel: (panel: keyof PanelVisibility) => void;
  onResetLayout: () => void;
  onToggleFullscreen: () => void;
  onToggleShortcuts: () => void;
}

const RATES = [0.1, 0.25, 0.5, 1, 2, 4] as const;

export function WorkspaceToolbar({
  provenance,
  time,
  duration,
  playing,
  rate,
  busy,
  showTrajectories,
  showGrid,
  layoutMode,
  panels,
  isFullscreen,
  fullscreenSupported,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  closest,
  onStepBack,
  onTogglePlay,
  onStepForward,
  onChangeRate,
  onJumpClosest,
  onToggleTrajectories,
  onToggleGrid,
  onUndo,
  onRedo,
  onChangeLayoutMode,
  onTogglePanel,
  onResetLayout,
  onToggleFullscreen,
  onToggleShortcuts,
}: WorkspaceToolbarProps) {
  const canSeek = duration > 0 && !busy;

  return (
    <div
      className="rc-toolbar"
      role="toolbar"
      aria-label="Workspace playback, overlay, history and layout controls"
    >
      <div className="rc-toolbar-group" role="group" aria-label="Playback transport">
        <button
          type="button"
          className="rc-icon-btn"
          title="Previous sample (←)"
          aria-label="Previous sample"
          disabled={!canSeek || time <= 0}
          onClick={onStepBack}
        >
          <SkipBack aria-hidden="true" />
        </button>
        <button
          type="button"
          className="rc-icon-btn rc-primary-btn rc-round-btn"
          title={playing ? "Pause (Space)" : "Play (Space)"}
          aria-label={playing ? "Pause playback" : "Play playback"}
          aria-pressed={playing}
          disabled={!canSeek}
          onClick={onTogglePlay}
        >
          {playing ? (
            <Pause aria-hidden="true" />
          ) : (
            <Play fill="currentColor" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          className="rc-icon-btn"
          title="Next sample (→)"
          aria-label="Next sample"
          disabled={!canSeek || time >= duration}
          onClick={onStepForward}
        >
          <SkipForward aria-hidden="true" />
        </button>
        <output
          className="rc-clock-readout"
          aria-label="Canonical media time"
        >
          {formatSeconds(time, 3)} / {formatSeconds(duration, 2)}
        </output>
        <select
          className="rc-rate-select"
          aria-label="Playback rate"
          value={rate}
          disabled={busy}
          onChange={(e) => onChangeRate(Number(e.target.value))}
        >
          {RATES.map((r) => (
            <option key={r} value={r}>
              {r}×
            </option>
          ))}
        </select>
        <button
          type="button"
          className="rc-action-btn rc-event-btn"
          disabled={!closest || busy}
          title={
            closest
              ? `Jump to closest sampled approach at ${closest.t.toFixed(2)} s`
              : "Closest approach unavailable (requires two tracks)"
          }
          onClick={onJumpClosest}
        >
          <Crosshair aria-hidden="true" />
          <span>Closest approach</span>
        </button>
      </div>

      <div className="rc-toolbar-group" role="group" aria-label="Edit history">
        <button
          type="button"
          className="rc-icon-btn"
          title={
            canUndo
              ? `Undo: ${undoLabel ?? "previous edit"} (Ctrl+Z)`
              : "Undo unavailable"
          }
          aria-label="Undo"
          disabled={!canUndo || busy}
          onClick={onUndo}
        >
          <Undo2 aria-hidden="true" />
        </button>
        <button
          type="button"
          className="rc-icon-btn"
          title={
            canRedo
              ? `Redo: ${redoLabel ?? "next edit"} (Ctrl+Y)`
              : "Redo unavailable"
          }
          aria-label="Redo"
          disabled={!canRedo || busy}
          onClick={onRedo}
        >
          <Redo2 aria-hidden="true" />
        </button>
      </div>

      <div className="rc-toolbar-group" role="group" aria-label="Visual overlays">
        <button
          type="button"
          className={`rc-icon-btn ${showTrajectories ? "is-active" : ""}`}
          title="Toggle trajectories (T)"
          aria-label="Toggle trajectories"
          aria-pressed={showTrajectories}
          disabled={busy}
          onClick={onToggleTrajectories}
        >
          <Route aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`rc-icon-btn ${showGrid ? "is-active" : ""}`}
          title="Toggle road grid (G)"
          aria-label="Toggle road grid"
          aria-pressed={showGrid}
          disabled={busy}
          onClick={onToggleGrid}
        >
          <Grid2x2 aria-hidden="true" />
        </button>
      </div>

      <div className="rc-toolbar-group" role="group" aria-label="Panel layout">
        <button
          type="button"
          className={`rc-icon-btn ${layoutMode === "split" ? "is-active" : ""}`}
          title="Split view"
          aria-label="Split view"
          aria-pressed={layoutMode === "split"}
          onClick={() => onChangeLayoutMode("split")}
        >
          <Columns2 aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`rc-icon-btn ${layoutMode === "video" ? "is-active" : ""}`}
          title="Focus source footage"
          aria-label="Focus source footage"
          aria-pressed={layoutMode === "video"}
          onClick={() => onChangeLayoutMode("video")}
        >
          <Video aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`rc-icon-btn ${layoutMode === "scene" ? "is-active" : ""}`}
          title="Focus 3D reconstruction"
          aria-label="Focus 3D reconstruction"
          aria-pressed={layoutMode === "scene"}
          onClick={() => onChangeLayoutMode("scene")}
        >
          <Cube aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`rc-icon-btn ${panels.inspector ? "is-active" : ""}`}
          title="Toggle inspector panel (I)"
          aria-label="Toggle inspector panel"
          aria-pressed={panels.inspector}
          onClick={() => onTogglePanel("inspector")}
        >
          <PanelRight aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`rc-icon-btn ${panels.history ? "is-active" : ""}`}
          title="Toggle history panel (H)"
          aria-label="Toggle history panel"
          aria-pressed={panels.history}
          onClick={() => onTogglePanel("history")}
        >
          <History aria-hidden="true" />
        </button>
        <button
          type="button"
          className="rc-icon-btn"
          title="Reset panel layout"
          aria-label="Reset panel layout"
          onClick={onResetLayout}
        >
          <RotateCcw aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`rc-icon-btn ${isFullscreen ? "is-active" : ""}`}
          title={
            fullscreenSupported
              ? isFullscreen
                ? "Exit fullscreen (F)"
                : "Enter fullscreen (F)"
              : "Fullscreen unavailable in this browser"
          }
          aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          aria-pressed={isFullscreen}
          disabled={!fullscreenSupported}
          onClick={onToggleFullscreen}
        >
          {isFullscreen ? (
            <Minimize aria-hidden="true" />
          ) : (
            <Maximize aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          className="rc-icon-btn"
          title="Keyboard shortcuts (?)"
          aria-label="Keyboard shortcuts"
          onClick={onToggleShortcuts}
        >
          <Keyboard aria-hidden="true" />
        </button>
      </div>

      <div
        className="rc-provenance-strip"
        aria-label="Active data provenance"
      >
        <span className="rc-badge rc-badge--origin">
          {provenance.mediaOrigin === "LOCAL" ? "OBSERVED LOCAL" : "SYNTHETIC"}
        </span>
        <span className="rc-badge rc-badge--frame">
          {provenance.coordinateFrame === "ESTIMATED_METERS"
            ? "ESTIMATED (m)"
            : "PIXEL SPACE (px)"}
        </span>
        <span className="rc-badge rc-badge--clock">
          {provenance.timeSource === "DECODED_FRAME_CLOCK"
            ? "DECODED CLOCK"
            : "APPROX. SEEK"}
        </span>
      </div>
    </div>
  );
}
