import type { Point } from "../../core/math";
import type {
  ClosestApproachSummary,
  TimelineEventMarker,
  TimelineGap,
  TimelineThumbnail,
} from "./types";

export const DEFAULT_TRACK_COLORS = [
  "#26d9ff",
  "#ff674d",
  "#faca46",
  "#b698ff",
] as const;

export function defaultTrackColor(trackId: number): string {
  const index = Math.abs(Math.max(1, trackId) - 1) % DEFAULT_TRACK_COLORS.length;
  return DEFAULT_TRACK_COLORS[index];
}

export function clampTime(t: number, duration: number): number {
  if (!Number.isFinite(t) || !Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(t, duration));
}

export function formatSeconds(t: number, decimals = 3): string {
  return Number.isFinite(t) ? `${t.toFixed(decimals)} s` : "Unavailable";
}

export function formatAccessibleMetric(
  value: number | undefined | null,
  unit: string,
  decimals = 2,
): string {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return "Unavailable";
  }
  return `${value.toFixed(decimals)} ${unit}`;
}

export function detectTrackGaps(
  track: readonly Point[],
  gapThresholdSec: number,
): TimelineGap[] {
  if (!track.length || !Number.isFinite(gapThresholdSec) || gapThresholdSec <= 0) {
    return [];
  }
  const sorted = [...track].sort((a, b) => a.t - b.t);
  const gaps: TimelineGap[] = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const next = sorted[i];
    const dt = next.t - prev.t;
    if (Number.isFinite(dt) && dt > gapThresholdSec) {
      gaps.push({
        trackId: next.id,
        start: prev.t,
        end: next.t,
        duration: dt,
      });
    }
  }
  return gaps;
}

export interface SpeedChartPoint {
  t: number;
  speed: number;
  x: number;
  y: number;
  trackId: number;
}

export interface SpeedChartSegment {
  trackId: number;
  points: SpeedChartPoint[];
}

export function buildGapAwareSpeedSegments(
  track: readonly Point[],
  duration: number,
  gapThresholdSec: number,
  maxSpeed: number,
  width: number,
  height: number,
  padX = 6,
  padY = 8,
): SpeedChartSegment[] {
  if (!track.length || !Number.isFinite(duration) || duration <= 0) {
    return [];
  }
  const safeMax = Number.isFinite(maxSpeed) && maxSpeed > 0 ? maxSpeed : 1;
  const usableW = Math.max(1, width - padX * 2);
  const usableH = Math.max(1, height - padY * 2);
  const sorted = [...track].sort((a, b) => a.t - b.t);
  const segments: SpeedChartSegment[] = [];
  let current: SpeedChartPoint[] = [];
  let prevTime: number | null = null;

  for (const pt of sorted) {
    if (!Number.isFinite(pt.t) || !Number.isFinite(pt.speed)) {
      if (current.length > 0) {
        segments.push({ trackId: pt.id, points: current });
        current = [];
      }
      prevTime = null;
      continue;
    }
    if (prevTime !== null && pt.t - prevTime > gapThresholdSec) {
      if (current.length > 0) {
        segments.push({ trackId: pt.id, points: current });
        current = [];
      }
    }
    const clampedT = clampTime(pt.t, duration);
    const x = padX + (clampedT / duration) * usableW;
    const y = padY + usableH - (Math.max(0, pt.speed) / safeMax) * usableH;
    current.push({ t: pt.t, speed: pt.speed, x, y, trackId: pt.id });
    prevTime = pt.t;
  }

  if (current.length > 0) {
    segments.push({ trackId: sorted[0].id, points: current });
  }
  return segments;
}

export function buildDefaultThumbnails(
  duration: number,
  count = 8,
): TimelineThumbnail[] {
  if (!Number.isFinite(duration) || duration <= 0 || count < 1) return [];
  const safeCount = Math.max(2, Math.min(count, 16));
  return Array.from({ length: safeCount }, (_, index) => {
    const t =
      safeCount === 1
        ? 0
        : (duration * index) / (safeCount - 1);
    return {
      time: Number(t.toFixed(3)),
      label: `${t.toFixed(2)} s`,
    };
  });
}

export function buildTimelineMarkers(params: {
  duration: number;
  unit: "m" | "px";
  closest?: ClosestApproachSummary;
  simulationOriginTime?: number;
  gaps: readonly TimelineGap[];
  manualEdits: readonly Point[];
  extraMarkers?: readonly TimelineEventMarker[];
}): TimelineEventMarker[] {
  const {
    duration,
    unit,
    closest,
    simulationOriginTime,
    gaps,
    manualEdits,
    extraMarkers = [],
  } = params;
  const markers: TimelineEventMarker[] = [];

  if (closest && Number.isFinite(closest.t)) {
    markers.push({
      id: `closest-${closest.t.toFixed(3)}`,
      time: clampTime(closest.t, duration),
      kind: "closest-approach",
      label: "Closest approach",
      detail: `${formatAccessibleMetric(closest.d, unit)} at ${formatSeconds(closest.t, 2)} (sampled proxies only)`,
    });
  }

  if (
    simulationOriginTime !== undefined &&
    Number.isFinite(simulationOriginTime)
  ) {
    markers.push({
      id: `sim-${simulationOriginTime.toFixed(3)}`,
      time: clampTime(simulationOriginTime, duration),
      kind: "simulation-origin",
      label: "Simulation origin",
      detail: `Counterfactual braking starts at ${formatSeconds(simulationOriginTime, 2)}`,
    });
  }

  for (const gap of gaps) {
    markers.push({
      id: `gap-${gap.trackId}-${gap.start.toFixed(3)}`,
      time: clampTime(gap.start, duration),
      kind: "gap-start",
      label: `Gap V-${String(gap.trackId).padStart(2, "0")}`,
      detail: `Observation gap ${gap.start.toFixed(2)} s – ${gap.end.toFixed(2)} s (${gap.duration.toFixed(2)} s missing)`,
    });
  }

  for (const pt of manualEdits) {
    markers.push({
      id: `manual-${pt.id}-${pt.t.toFixed(3)}`,
      time: clampTime(pt.t, duration),
      kind: "manual-edit",
      label: `Manual V-${String(pt.id).padStart(2, "0")}`,
      detail: `Manual observation at ${formatSeconds(pt.t, 2)}`,
    });
  }

  for (const extra of extraMarkers) {
    if (Number.isFinite(extra.time)) {
      markers.push({
        ...extra,
        time: clampTime(extra.time, duration),
      });
    }
  }

  return markers.sort((a, b) => a.time - b.time);
}
