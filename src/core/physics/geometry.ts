import type { DataProvenance } from "../trajectories";

export type Vec2 = readonly [number, number];

export interface OrientedDimensions {
  readonly lengthM: number;
  readonly widthM: number;
  readonly provenance: DataProvenance;
  readonly sourceLabel?: string;
}

export interface OrientedBox2D {
  readonly cx: number;
  readonly cy: number;
  readonly headingRad: number;
  readonly length: number;
  readonly width: number;
}

export interface ObbOverlapResult {
  readonly overlaps: boolean;
  /** Exact Euclidean surface-to-surface separation (0 when overlapping, NaN if invalid). */
  readonly minSeparation: number;
  /** Minimum translation penetration depth along separating axis (0 when separated). */
  readonly penetrationDepth: number;
}

export const DEFAULT_VEHICLE_DIMENSIONS: Record<string, OrientedDimensions> = {
  car: {
    lengthM: 4.5,
    widthM: 1.85,
    provenance: "assumed_dimension",
    sourceLabel: "Default passenger car assumption",
  },
  blue: {
    lengthM: 4.4,
    widthM: 1.84,
    provenance: "assumed_dimension",
    sourceLabel: "Synthetic sedan proxy assumption",
  },
  red: {
    lengthM: 4.4,
    widthM: 1.84,
    provenance: "assumed_dimension",
    sourceLabel: "Synthetic sedan proxy assumption",
  },
  suv: {
    lengthM: 4.8,
    widthM: 1.95,
    provenance: "assumed_dimension",
    sourceLabel: "Default SUV assumption",
  },
  truck: {
    lengthM: 7.5,
    widthM: 2.45,
    provenance: "assumed_dimension",
    sourceLabel: "Default truck assumption",
  },
  bus: {
    lengthM: 10.5,
    widthM: 2.55,
    provenance: "assumed_dimension",
    sourceLabel: "Default bus assumption",
  },
  motorcycle: {
    lengthM: 2.1,
    widthM: 0.8,
    provenance: "assumed_dimension",
    sourceLabel: "Default motorcycle assumption",
  },
  bicycle: {
    lengthM: 1.8,
    widthM: 0.65,
    provenance: "assumed_dimension",
    sourceLabel: "Default bicycle assumption",
  },
  person: {
    lengthM: 0.5,
    widthM: 0.5,
    provenance: "assumed_dimension",
    sourceLabel: "Default pedestrian footprint assumption",
  },
};

export function defaultDimensionsForLabel(label: string): OrientedDimensions {
  return (
    DEFAULT_VEHICLE_DIMENSIONS[label.toLowerCase()] ?? {
      lengthM: 4.5,
      widthM: 1.85,
      provenance: "assumed_dimension",
      sourceLabel: `Fallback assumed vehicle footprint (${label})`,
    }
  );
}

export function obbCorners(box: OrientedBox2D): [Vec2, Vec2, Vec2, Vec2] {
  const cos = Math.cos(box.headingRad);
  const sin = Math.sin(box.headingRad);
  const hl = 0.5 * box.length;
  const hw = 0.5 * box.width;

  const toWorld = (lx: number, ly: number): Vec2 => [
    box.cx + lx * cos - ly * sin,
    box.cy + lx * sin + ly * cos,
  ];

  return [
    toWorld(hl, hw),
    toWorld(hl, -hw),
    toWorld(-hl, -hw),
    toWorld(-hl, hw),
  ];
}

function projectPolygon(corners: readonly Vec2[], ax: number, ay: number): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, y] of corners) {
    const p = x * ax + y * ay;
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return [min, max];
}

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Exact 2D Separating Axis Theorem (SAT) test and minimum surface separation
 * between two oriented rectangles.
 */
export function obbDistanceAndOverlap(
  a: OrientedBox2D,
  b: OrientedBox2D,
): ObbOverlapResult {
  if (
    !Number.isFinite(a.cx + a.cy + a.headingRad + a.length + a.width) ||
    !Number.isFinite(b.cx + b.cy + b.headingRad + b.length + b.width) ||
    a.length <= 0 ||
    a.width <= 0 ||
    b.length <= 0 ||
    b.width <= 0
  ) {
    return { overlaps: false, minSeparation: NaN, penetrationDepth: NaN };
  }

  const cornersA = obbCorners(a);
  const cornersB = obbCorners(b);

  const axes: Vec2[] = [
    [Math.cos(a.headingRad), Math.sin(a.headingRad)],
    [-Math.sin(a.headingRad), Math.cos(a.headingRad)],
    [Math.cos(b.headingRad), Math.sin(b.headingRad)],
    [-Math.sin(b.headingRad), Math.cos(b.headingRad)],
  ];

  let minOverlap = Infinity;
  let separated = false;

  for (const [ax, ay] of axes) {
    const [minA, maxA] = projectPolygon(cornersA, ax, ay);
    const [minB, maxB] = projectPolygon(cornersB, ax, ay);
    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap < 0) {
      separated = true;
      break;
    }
    if (overlap < minOverlap) {
      minOverlap = overlap;
    }
  }

  if (!separated) {
    return {
      overlaps: true,
      minSeparation: 0,
      penetrationDepth: minOverlap,
    };
  }

  // Exact Euclidean distance between two non-overlapping convex polygons is
  // the minimum vertex-to-edge distance across both polygons.
  let minDist = Infinity;
  for (let i = 0; i < 4; i++) {
    const [px, py] = cornersA[i];
    for (let j = 0; j < 4; j++) {
      const [bx1, by1] = cornersB[j];
      const [bx2, by2] = cornersB[(j + 1) % 4];
      const d = pointToSegmentDistance(px, py, bx1, by1, bx2, by2);
      if (d < minDist) minDist = d;
    }
  }
  for (let i = 0; i < 4; i++) {
    const [px, py] = cornersB[i];
    for (let j = 0; j < 4; j++) {
      const [ax1, ay1] = cornersA[j];
      const [ax2, ay2] = cornersA[(j + 1) % 4];
      const d = pointToSegmentDistance(px, py, ax1, ay1, ax2, ay2);
      if (d < minDist) minDist = d;
    }
  }

  return {
    overlaps: false,
    minSeparation: minDist,
    penetrationDepth: 0,
  };
}

/**
 * Checks whether two axis-aligned image-space bounding boxes overlap.
 * Strictly for diagnostic reporting — NEVER used to assert physical contact.
 */
export function imageBoxesOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}
