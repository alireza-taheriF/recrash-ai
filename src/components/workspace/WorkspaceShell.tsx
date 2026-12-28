"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box as Cube, Video } from "lucide-react";
import type {
  PanelVisibility,
  SplitLayoutMode,
  WorkspaceShellProps,
} from "./types";
import { canRedo, canUndo } from "./history";
import { resolveWorkspaceShortcut } from "./keyboard";
import { clampTime, defaultTrackColor } from "./timelineUtils";
import { SplitPane, clampSplitPercent } from "./SplitPane";
import { WorkspaceToolbar } from "./WorkspaceToolbar";
import { WorkspaceTimeline } from "./WorkspaceTimeline";
import { WorkspaceInspector } from "./WorkspaceInspector";
import { WorkspaceHistory } from "./WorkspaceHistory";
import { ShortcutsDialog } from "./ShortcutsDialog";

const DEFAULT_PANELS: PanelVisibility = {
  inspector: true,
  history: true,
  timeline: true,
};

export function WorkspaceShell({
  provenance,
  time,
  duration,
  playing,
  rate,
  paths,
  current,
  selectedTrackId,
  gapThreshold,
  showTrajectories,
  showGrid,
  smoothWindow,
  busy = false,
  closest,
  simulationOriginTime,
  thumbnails,
  extraMarkers,
  history,
  videoSlot,
  sceneSlot,
  trackColor = defaultTrackColor,
  onSeek,
  onTogglePlay,
  onChangeRate,
  onSelectTrack,
  onToggleTrajectories,
  onToggleGrid,
  onToggleSmoothWindow,
  onEditObservation,
  onUndo,
  onRedo,
  onJumpHistory,
  initialSplitPercent = 50,
  initialLayoutMode = "split",
  initialPanels,
}: WorkspaceShellProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const [splitPercent, setSplitPercent] = useState(() =>
    clampSplitPercent(initialSplitPercent),
  );
  const [layoutMode, setLayoutMode] = useState<SplitLayoutMode>(
    initialLayoutMode,
  );
  const [panels, setPanels] = useState<PanelVisibility>({
    ...DEFAULT_PANELS,
    ...initialPanels,
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [fullscreenSupported, setFullscreenSupported] = useState(false);

  useEffect(() => {
    setFullscreenSupported(
      typeof document !== "undefined" &&
        Boolean(document.fullscreenEnabled),
    );
    function onFsChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const trackIds = useMemo(
    () =>
      paths
        .filter((tr) => tr.length > 0)
        .map((tr) => tr[0].id),
    [paths],
  );

  const stepSec =
    provenance.sampleRateHz > 0 ? 1 / provenance.sampleRateHz : 0.1;

  const toggleFullscreen = useCallback(() => {
    if (typeof document === "undefined" || !document.fullscreenEnabled) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      shellRef.current?.requestFullscreen?.().catch(() => {});
    }
  }, []);

  const togglePanel = useCallback((panel: keyof PanelVisibility) => {
    setPanels((prev) => ({ ...prev, [panel]: !prev[panel] }));
  }, []);

  const resetLayout = useCallback(() => {
    setSplitPercent(50);
    setLayoutMode("split");
    setPanels(DEFAULT_PANELS);
  }, []);

  const cycleTrack = useCallback(
    (delta: -1 | 1) => {
      if (!trackIds.length) return;
      const idx = trackIds.indexOf(selectedTrackId);
      const nextIdx =
        idx === -1
          ? 0
          : (idx + delta + trackIds.length) % trackIds.length;
      onSelectTrack(trackIds[nextIdx]);
    },
    [trackIds, selectedTrackId, onSelectTrack],
  );

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const action = resolveWorkspaceShortcut({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        targetTagName: target?.tagName,
        targetRole: target?.getAttribute("role") ?? undefined,
        targetIsContentEditable: target?.isContentEditable,
      });
      if (!action) return;

      if (action.type === "close-dialog") {
        if (shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
        }
        return;
      }

      if (busy) return;

      switch (action.type) {
        case "toggle-play":
          e.preventDefault();
          onTogglePlay();
          break;
        case "step-back":
          e.preventDefault();
          onSeek(clampTime(time - stepSec * action.multiplier, duration));
          break;
        case "step-forward":
          e.preventDefault();
          onSeek(clampTime(time + stepSec * action.multiplier, duration));
          break;
        case "seek-start":
          e.preventDefault();
          onSeek(0);
          break;
        case "seek-end":
          e.preventDefault();
          onSeek(duration);
          break;
        case "prev-track":
          e.preventDefault();
          cycleTrack(-1);
          break;
        case "next-track":
          e.preventDefault();
          cycleTrack(1);
          break;
        case "undo":
          if (canUndo(history)) {
            e.preventDefault();
            onUndo();
          }
          break;
        case "redo":
          if (canRedo(history)) {
            e.preventDefault();
            onRedo();
          }
          break;
        case "toggle-grid":
          e.preventDefault();
          onToggleGrid();
          break;
        case "toggle-trajectories":
          e.preventDefault();
          onToggleTrajectories();
          break;
        case "toggle-fullscreen":
          e.preventDefault();
          toggleFullscreen();
          break;
        case "toggle-inspector":
          e.preventDefault();
          togglePanel("inspector");
          break;
        case "toggle-history":
          e.preventDefault();
          togglePanel("history");
          break;
        case "toggle-shortcuts":
          e.preventDefault();
          setShortcutsOpen((prev) => !prev);
          break;
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    busy,
    cycleTrack,
    duration,
    history,
    onRedo,
    onSeek,
    onToggleGrid,
    onTogglePlay,
    onToggleTrajectories,
    onUndo,
    shortcutsOpen,
    stepSec,
    time,
    toggleFullscreen,
    togglePanel,
  ]);

  const undoAvailable = canUndo(history);
  const redoAvailable = canRedo(history);
  const undoLabel = undoAvailable
    ? history.entries[history.cursor]?.label
    : undefined;
  const redoLabel = redoAvailable
    ? history.entries[history.cursor + 1]?.label
    : undefined;

  const hasSideDock = panels.inspector || panels.history;

  return (
    <div
      ref={shellRef}
      className="rc-workspace"
      data-selected-track={selectedTrackId}
      data-busy={busy ? "true" : "false"}
      aria-busy={busy}
    >
      <WorkspaceToolbar
        provenance={provenance}
        time={time}
        duration={duration}
        playing={playing}
        rate={rate}
        busy={busy}
        showTrajectories={showTrajectories}
        showGrid={showGrid}
        layoutMode={layoutMode}
        panels={panels}
        isFullscreen={isFullscreen}
        fullscreenSupported={fullscreenSupported}
        canUndo={undoAvailable}
        canRedo={redoAvailable}
        undoLabel={undoLabel}
        redoLabel={redoLabel}
        closest={closest}
        onStepBack={() => onSeek(clampTime(time - stepSec, duration))}
        onTogglePlay={onTogglePlay}
        onStepForward={() => onSeek(clampTime(time + stepSec, duration))}
        onChangeRate={onChangeRate}
        onJumpClosest={() => {
          if (closest) onSeek(closest.t);
        }}
        onToggleTrajectories={onToggleTrajectories}
        onToggleGrid={onToggleGrid}
        onUndo={onUndo}
        onRedo={onRedo}
        onChangeLayoutMode={setLayoutMode}
        onTogglePanel={togglePanel}
        onResetLayout={resetLayout}
        onToggleFullscreen={toggleFullscreen}
        onToggleShortcuts={() => setShortcutsOpen((prev) => !prev)}
      />

      <div
        className={`rc-workspace-body ${hasSideDock ? "has-dock" : "no-dock"}`}
      >
        <div className="rc-stage">
          <SplitPane
            layoutMode={layoutMode}
            splitPercent={splitPercent}
            onChangeSplit={setSplitPercent}
            onResetSplit={() => setSplitPercent(50)}
            leftTitle={
              <>
                <Video aria-hidden="true" />
                <span>Source footage</span>
                <span className="rc-pane-tag">
                  {provenance.mediaOrigin}
                </span>
              </>
            }
            rightTitle={
              <>
                <Cube aria-hidden="true" />
                <span>3D reconstruction</span>
                <span className="rc-pane-tag rc-pane-tag--cyan">
                  {provenance.coordinateFrame === "ESTIMATED_METERS"
                    ? "ESTIMATED"
                    : "PIXELS"}
                </span>
              </>
            }
            left={videoSlot}
            right={sceneSlot}
          />

          {panels.timeline && (
            <WorkspaceTimeline
              provenance={provenance}
              time={time}
              duration={duration}
              paths={paths}
              selectedTrackId={selectedTrackId}
              gapThreshold={gapThreshold}
              closest={closest}
              simulationOriginTime={simulationOriginTime}
              thumbnails={thumbnails}
              extraMarkers={extraMarkers}
              busy={busy}
              trackColor={trackColor}
              onSeek={onSeek}
              onSelectTrack={onSelectTrack}
            />
          )}
        </div>

        {hasSideDock && (
          <div className="rc-side-dock">
            {panels.inspector && (
              <WorkspaceInspector
                provenance={provenance}
                time={time}
                paths={paths}
                current={current}
                selectedTrackId={selectedTrackId}
                gapThreshold={gapThreshold}
                smoothWindow={smoothWindow}
                closest={closest}
                busy={busy}
                trackColor={trackColor}
                onSelectTrack={onSelectTrack}
                onToggleSmoothWindow={onToggleSmoothWindow}
                onEditObservation={onEditObservation}
              />
            )}
            {panels.history && (
              <WorkspaceHistory
                history={history}
                busy={busy}
                onUndo={onUndo}
                onRedo={onRedo}
                onJump={onJumpHistory}
              />
            )}
          </div>
        )}
      </div>

      <ShortcutsDialog
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  );
}
