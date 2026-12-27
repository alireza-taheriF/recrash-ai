import type {
  ContactProximityResult,
  VehicleSpec,
  VehicleTransform,
  VehicleType,
} from "./types";

export const VEHICLE_TYPES: readonly VehicleType[] = [
  "sedan",
  "suv",
  "hatchback",
  "pickup",
  "van",
  "bus",
  "truck",
] as const;

/**
 * Representative metric dimensions (meters) for seven illustrative vehicle classes.
 * All meshes derived from these specs are illustrative proxies, not surveyed CAD models.
 */
export const VEHICLE_SPECS: Record<VehicleType, VehicleSpec> = {
  sedan: {
    type: "sedan",
    displayName: "Sedan",
    category: "passenger",
    length: 4.6,
    width: 1.82,
    height: 1.44,
    wheelbase: 2.75,
    groundClearance: 0.16,
    bodyHeight: 0.78,
    cabinLength: 2.35,
    cabinOffset: -0.18,
    cabinWidth: 1.56,
    wheelRadius: 0.33,
    wheelWidth: 0.22,
    driverEyeHeight: 1.15,
    driverEyeOffset: 0.12,
  },
  suv: {
    type: "suv",
    displayName: "SUV",
    category: "passenger",
    length: 4.85,
    width: 1.96,
    height: 1.74,
    wheelbase: 2.88,
    groundClearance: 0.22,
    bodyHeight: 0.94,
    cabinLength: 2.95,
    cabinOffset: -0.35,
    cabinWidth: 1.72,
    wheelRadius: 0.38,
    wheelWidth: 0.25,
    driverEyeHeight: 1.42,
    driverEyeOffset: 0.1,
  },
  hatchback: {
    type: "hatchback",
    displayName: "Hatchback",
    category: "passenger",
    length: 4.15,
    width: 1.78,
    height: 1.46,
    wheelbase: 2.58,
    groundClearance: 0.15,
    bodyHeight: 0.78,
    cabinLength: 2.45,
    cabinOffset: -0.32,
    cabinWidth: 1.54,
    wheelRadius: 0.31,
    wheelWidth: 0.21,
    driverEyeHeight: 1.16,
    driverEyeOffset: 0.08,
  },
  pickup: {
    type: "pickup",
    displayName: "Pickup",
    category: "light-commercial",
    length: 5.55,
    width: 2.02,
    height: 1.86,
    wheelbase: 3.45,
    groundClearance: 0.25,
    bodyHeight: 1.02,
    cabinLength: 2.05,
    cabinOffset: 0.45,
    cabinWidth: 1.78,
    wheelRadius: 0.4,
    wheelWidth: 0.27,
    driverEyeHeight: 1.54,
    driverEyeOffset: 0.65,
  },
  van: {
    type: "van",
    displayName: "Van",
    category: "light-commercial",
    length: 5.25,
    width: 2.0,
    height: 2.15,
    wheelbase: 3.25,
    groundClearance: 0.2,
    bodyHeight: 1.05,
    cabinLength: 3.9,
    cabinOffset: -0.25,
    cabinWidth: 1.88,
    wheelRadius: 0.36,
    wheelWidth: 0.24,
    driverEyeHeight: 1.65,
    driverEyeOffset: 1.25,
  },
  bus: {
    type: "bus",
    displayName: "Bus",
    category: "heavy",
    length: 12.0,
    width: 2.55,
    height: 3.2,
    wheelbase: 6.1,
    groundClearance: 0.3,
    bodyHeight: 1.35,
    cabinLength: 11.4,
    cabinOffset: 0.0,
    cabinWidth: 2.46,
    wheelRadius: 0.52,
    wheelWidth: 0.3,
    driverEyeHeight: 2.25,
    driverEyeOffset: 4.9,
  },
  truck: {
    type: "truck",
    displayName: "Truck",
    category: "heavy",
    length: 8.5,
    width: 2.5,
    height: 3.3,
    wheelbase: 4.8,
    groundClearance: 0.34,
    bodyHeight: 1.15,
    cabinLength: 2.3,
    cabinOffset: 2.85,
    cabinWidth: 2.32,
    wheelRadius: 0.52,
    wheelWidth: 0.31,
    driverEyeHeight: 2.35,
    driverEyeOffset: 3.25,
  },
};

export function inferVehicleType(
  label?: string,
  override?: VehicleType,
): VehicleType {
  if (override && VEHICLE_SPECS[override]) return override;
  const raw = (label ?? "").trim().toLowerCase();
  if (raw === "bus" || raw.includes("coach") || raw.includes("transit")) {
    return "bus";
  }
  if (
    raw === "truck" ||
    raw.includes("lorry") ||
    raw.includes("semi") ||
    raw.includes("freight")
  ) {
    return "truck";
  }
  if (raw === "van" || raw.includes("minivan") || raw.includes("sprinter")) {
    return "van";
  }
  if (raw === "pickup" || raw.includes("ute")) {
    return "pickup";
  }
  if (raw === "suv" || raw.includes("crossover") || raw.includes("jeep")) {
    return "suv";
  }
  if (raw === "hatchback" || raw.includes("compact")) {
    return "hatchback";
  }
  return "sedan";
}

/**
 * Compute the 4 ground-plane corners (CCW) of a vehicle footprint in road-plane (X, Y) coordinates.
 */
export function computeFootprintCorners(
  X: number,
  Y: number,
  headingRad: number,
  length: number,
  width: number,
): [number, number][] {
  const hl = length / 2;
  const hw = width / 2;
  const c = Math.cos(headingRad);
  const s = Math.sin(headingRad);
  const local: [number, number][] = [
    [-hl, -hw],
    [hl, -hw],
    [hl, hw],
    [-hl, hw],
  ];
  return local.map(([lx, ly]) => [X + lx * c - ly * s, Y + lx * s + ly * c]);
}

function projectPolygon(
  corners: [number, number][],
  axisX: number,
  axisY: number,
): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, y] of corners) {
    const p = x * axisX + y * axisY;
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return [min, max];
}

function getPolygonAxes(corners: [number, number][]): [number, number][] {
  const axes: [number, number][] = [];
  for (let i = 0; i < 2; i++) {
    const [x1, y1] = corners[i];
    const [x2, y2] = corners[(i + 1) % corners.length];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len > 1e-9) {
      axes.push([-dy / len, dx / len]);
    }
  }
  return axes;
}

/**
 * Separating Axis Theorem (SAT) lower-bound clearance between two oriented 2D footprints.
 * Returns <= 0 when overlapping, or positive separation distance along the strongest separating axis.
 */
export function obbClearance2D(
  cornersA: [number, number][],
  cornersB: [number, number][],
): number {
  const axes = [...getPolygonAxes(cornersA), ...getPolygonAxes(cornersB)];
  let maxGap = -Infinity;
  for (const [ax, ay] of axes) {
    const [minA, maxA] = projectPolygon(cornersA, ax, ay);
    const [minB, maxB] = projectPolygon(cornersB, ax, ay);
    const gap = Math.max(minB - maxA, minA - maxB);
    if (gap > maxGap) maxGap = gap;
  }
  return maxGap;
}

/**
 * Evaluate proximity boundary between two active vehicle transforms.
 * Always marks `confirmed: false` because monocular bounding proxies cannot confirm physical contact.
 */
export function checkContactProximity(
  a: VehicleTransform,
  b: VehicleTransform,
  bufferMeters = 0.6,
): ContactProximityResult {
  const centerDistance = Math.hypot(
    a.roadPosition[0] - b.roadPosition[0],
    a.roadPosition[1] - b.roadPosition[1],
  );
  const clearance = obbClearance2D(a.footprintRoad, b.footprintRoad);
  return {
    idA: a.id,
    idB: b.id,
    centerDistance,
    clearance,
    withinBoundary: clearance <= bufferMeters,
    overlapping: clearance <= 0,
    confirmed: false,
    label: "Proximity boundary · contact unconfirmed",
  };
}
