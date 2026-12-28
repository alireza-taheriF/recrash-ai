import type { ReactNode } from "react";
import type { Box, Point } from "../../core/math";

export type MediaOriginKind = "LOCAL" | "SYNTHETIC";
export type CoordinateFrameKind = "ESTIMATED_METERS" | "PIXEL_SPACE";
export type TimeSourceKind = "APPROXIMATE_SEEK" | "DECODED_FRAME_CLOCK";
export type SplitLayoutMode = "split" | "video" | "scene";

export interface WorkspaceProvenance {
  mediaOrigin: MediaOriginKind;
  sourceName: string;
  detectorEngine: string;
  sampleRateHz: number;
  coordinateFrame: CoordinateFrameKind;
  unit: "m" | "px";
  timeSource: TimeSourceKind;
  statusMessage: string;
  calibrationNote?: string;
}

export interface TimelineGap {
  trackId: number;
  start: number;
  end: number;
  duration: number;
}

export type TimelineEventKind =
  | "closest-approach"
  | "manual-edit"
  | "simulation-origin"
  | "gap-start";

export interface TimelineEventMarker {
  id: string;
  time: number;
  kind: TimelineEventKind;
  label: string;
  detail: string;
}

export interface TimelineThumbnail {
  time: number;
  dataUrl?: string;
  label: string;
}

export type HistoryCategory =
  | "initial"
  | "manual-edit"
  | "analysis"
  | "calibration"
  | "layout";

export interface HistoryEntry<TState> {
  id: string;
  timestampIso: string;
  label: string;
  detail: string;
  category: HistoryCategory;
  provenance: string;
  state: TState;
}

export interface HistoryStack<TState> {
  entries: readonly HistoryEntry<TState>[];
  cursor: number;
}

export interface ClosestApproachSummary {
  t: number;
  d: number;
}

export interface PanelVisibility {
  inspector: boolean;
  history: boolean;
  timeline: boolean;
}

export interface WorkspaceSnapshot {
  rows: readonly Box[];
  selectedTrackId: number;
}

export interface WorkspaceShellProps {
  /** Media & analysis provenance metadata */
  provenance: WorkspaceProvenance;
  /** Canonical media clock state in seconds */
  time: number;
  duration: number;
  playing: boolean;
  rate: number;
  /** Tracked paths and current observations at canonical time */
  paths: readonly (readonly Point[])[];
  current: readonly Point[];
  selectedTrackId: number;
  gapThreshold: number;
  /** Overlay & analysis toggles */
  showTrajectories: boolean;
  showGrid: boolean;
  smoothWindow: boolean;
  busy?: boolean;
  /** Optional closest approach summary */
  closest?: ClosestApproachSummary;
  /** Optional simulation origin time */
  simulationOriginTime?: number;
  /** Optional pre-captured or live timeline thumbnails */
  thumbnails?: readonly TimelineThumbnail[];
  /** Optional extra event markers */
  extraMarkers?: readonly TimelineEventMarker[];
  /** History stack for Undo / Redo */
  history: HistoryStack<WorkspaceSnapshot>;
  /** Slots for video pane and 3D scene pane (keeps 08/01 decoupled) */
  videoSlot: ReactNode;
  sceneSlot: ReactNode;
  /** Optional color function matching Scene.tsx */
  trackColor?: (trackId: number) => string;
  /** Callbacks */
  onSeek: (timeSec: number) => void;
  onTogglePlay: () => void;
  onChangeRate: (rate: number) => void;
  onSelectTrack: (trackId: number) => void;
  onToggleTrajectories: () => void;
  onToggleGrid: () => void;
  onToggleSmoothWindow: () => void;
  onEditObservation?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onJumpHistory: (index: number) => void;
  /** Optional initial layout overrides */
  initialSplitPercent?: number;
  initialLayoutMode?: SplitLayoutMode;
  initialPanels?: Partial<PanelVisibility>;
}
