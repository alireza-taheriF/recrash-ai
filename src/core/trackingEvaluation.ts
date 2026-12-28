import type { Box } from "./math";
import { UNMATCHED_COST, assign, boxIou, centerX, centerY } from "./tracking";

export interface TrackingMetricsOptions {
  /** Maximum timestamp difference in seconds to pair tracked and truth boxes (default 0.02 s). */
  timeToleranceSeconds?: number;
  /** Minimum IoU required to count as a valid match (default 0.3). */
  minIou?: number;
  /** Optional maximum center distance in analysis pixels when IoU is below minIou. */
  maxCenterDistancePx?: number;
}

export interface TruthTrackMetrics {
  truthId: number;
  totalTruth: number;
  matched: number;
  missed: number;
  idSwitches: number;
  fragmentations: number;
}

export interface TrackingMetrics {
  truthTrackCount: number;
  predictedTrackCount: number;
  totalTruth: number;
  totalPredicted: number;
  matchedCount: number;
  missedCount: number;
  falsePositiveCount: number;
  idSwitches: number;
  fragmentations: number;
  mota: number;
  perTruthTrack: TruthTrackMetrics[];
}

// ---------------------------------------------------------------------------
// Tracking Quality Metrics: ID Switches & Fragmentation (Post-hoc Evaluation)
// ---------------------------------------------------------------------------

/**
 * Computes MOT tracking metrics (ID switches, fragmentations, MOTA) by aligning
 * tracked output against an independent reference truth sequence per timestamp.
 * Never invoked inside tracking inference.
 */
export function measureTrackingMetrics(
  tracked: readonly Box[],
  truth: readonly Box[],
  options?: TrackingMetricsOptions,
): TrackingMetrics {
  const timeTol = options?.timeToleranceSeconds ?? 0.02;
  const minIou = options?.minIou ?? 0.3;
  const maxDistPx = options?.maxCenterDistancePx;

  const truthByTime = new Map<number, Box[]>();
  const timestamps: number[] = [];
  for (const b of truth) {
    const existing = timestamps.find((t) => Math.abs(t - b.t) <= timeTol);
    const key = existing ?? b.t;
    if (existing === undefined) timestamps.push(key);
    const list = truthByTime.get(key) ?? [];
    list.push(b);
    truthByTime.set(key, list);
  }
  for (const b of tracked) {
    const existing = timestamps.find((t) => Math.abs(t - b.t) <= timeTol);
    if (existing === undefined) timestamps.push(b.t);
  }
  timestamps.sort((a, b) => a - b);

  const trackedByTime = new Map<number, Box[]>();
  for (const b of tracked) {
    const key = timestamps.find((t) => Math.abs(t - b.t) <= timeTol) ?? b.t;
    const list = trackedByTime.get(key) ?? [];
    list.push(b);
    trackedByTime.set(key, list);
  }

  const perTruth = new Map<
    number,
    {
      totalTruth: number;
      matched: number;
      missed: number;
      idSwitches: number;
      fragmentations: number;
      lastMatchedPredId: number | null;
      wasTrackedPrevFrame: boolean;
      hasBeenTracked: boolean;
    }
  >();

  let matchedCount = 0;
  let missedCount = 0;
  let falsePositiveCount = 0;
  let idSwitches = 0;
  let fragmentations = 0;

  for (const t of timestamps) {
    const gtFrame = truthByTime.get(t) ?? [];
    const predFrame = trackedByTime.get(t) ?? [];

    for (const g of gtFrame) {
      if (!perTruth.has(g.id)) {
        perTruth.set(g.id, {
          totalTruth: 0,
          matched: 0,
          missed: 0,
          idSwitches: 0,
          fragmentations: 0,
          lastMatchedPredId: null,
          wasTrackedPrevFrame: false,
          hasBeenTracked: false,
        });
      }
      perTruth.get(g.id)!.totalTruth++;
    }

    if (gtFrame.length === 0) {
      falsePositiveCount += predFrame.length;
      continue;
    }

    if (predFrame.length === 0) {
      missedCount += gtFrame.length;
      for (const g of gtFrame) {
        const st = perTruth.get(g.id)!;
        st.missed++;
        st.wasTrackedPrevFrame = false;
      }
      continue;
    }

    // Build cost matrix (rows = truth, cols = predictions), matching cost < 1.0.
    const costs = gtFrame.map((g) =>
      predFrame.map((p) => {
        const iou = boxIou(g, p);
        if (iou >= minIou) return 1 - iou;
        if (maxDistPx !== undefined) {
          const dist = Math.hypot(
            centerX(g) - centerX(p),
            centerY(g) - centerY(p),
          );
          if (dist <= maxDistPx)
            return 0.99 * (dist / Math.max(1e-6, maxDistPx));
        }
        return UNMATCHED_COST;
      }),
    );

    const matches = assign(costs, 1.0);
    const matchedPredSet = new Set<number>();

    for (let i = 0; i < gtFrame.length; i++) {
      const g = gtFrame[i];
      const st = perTruth.get(g.id)!;
      const predIdx = matches[i];
      if (predIdx >= 0 && costs[i][predIdx] < 1.0) {
        matchedPredSet.add(predIdx);
        const predId = predFrame[predIdx].id;
        matchedCount++;
        st.matched++;
        if (st.lastMatchedPredId !== null && st.lastMatchedPredId !== predId) {
          idSwitches++;
          st.idSwitches++;
        }
        if (st.hasBeenTracked && !st.wasTrackedPrevFrame) {
          fragmentations++;
          st.fragmentations++;
        }
        st.lastMatchedPredId = predId;
        st.hasBeenTracked = true;
        st.wasTrackedPrevFrame = true;
      } else {
        missedCount++;
        st.missed++;
        st.wasTrackedPrevFrame = false;
      }
    }

    falsePositiveCount += predFrame.length - matchedPredSet.size;
  }

  const totalTruth = truth.length;
  const totalPredicted = tracked.length;
  const mota =
    totalTruth > 0
      ? 1 - (missedCount + falsePositiveCount + idSwitches) / totalTruth
      : totalPredicted === 0
        ? 1
        : 0;

  return {
    truthTrackCount: perTruth.size,
    predictedTrackCount: new Set(tracked.map((b) => b.id)).size,
    totalTruth,
    totalPredicted,
    matchedCount,
    missedCount,
    falsePositiveCount,
    idSwitches,
    fragmentations,
    mota,
    perTruthTrack: Array.from(perTruth.entries())
      .sort(([a], [b]) => a - b)
      .map(([truthId, s]) => ({
        truthId,
        totalTruth: s.totalTruth,
        matched: s.matched,
        missed: s.missed,
        idSwitches: s.idSwitches,
        fragmentations: s.fragmentations,
      })),
  };
}
