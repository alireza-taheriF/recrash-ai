import type { CoordinateFrame } from "../trajectories";

export type DistanceUnit = "m" | "ft" | "px";
export type SpeedUnit = "m/s" | "km/h" | "mph" | "ft/s" | "px/s";
export type AccelerationUnit = "m/s2" | "ft/s2" | "g" | "px/s2";
export type AngleUnit = "rad" | "deg";
export type UnitSystem = "SI" | "metric_road" | "imperial" | "pixels";

export const METERS_PER_FOOT = 0.3048;
export const METERS_PER_MILE = 1609.344;
export const STANDARD_GRAVITY_M_S2 = 9.80665;

export interface UnitSystemSpec {
  readonly system: UnitSystem;
  readonly distance: DistanceUnit;
  readonly speed: SpeedUnit;
  readonly acceleration: AccelerationUnit;
  readonly angle: AngleUnit;
}

export const UNIT_SYSTEMS: Record<UnitSystem, UnitSystemSpec> = {
  SI: {
    system: "SI",
    distance: "m",
    speed: "m/s",
    acceleration: "m/s2",
    angle: "deg",
  },
  metric_road: {
    system: "metric_road",
    distance: "m",
    speed: "km/h",
    acceleration: "m/s2",
    angle: "deg",
  },
  imperial: {
    system: "imperial",
    distance: "ft",
    speed: "mph",
    acceleration: "ft/s2",
    angle: "deg",
  },
  pixels: {
    system: "pixels",
    distance: "px",
    speed: "px/s",
    acceleration: "px/s2",
    angle: "deg",
  },
};

export function resolveUnitSystemForFrame(
  requested: UnitSystem,
  frame: CoordinateFrame,
): UnitSystemSpec {
  // Never substitute meters or feet when the coordinate frame is uncalibrated pixels.
  if (frame === "image_pixels") return UNIT_SYSTEMS.pixels;
  return requested === "pixels" ? UNIT_SYSTEMS.SI : UNIT_SYSTEMS[requested];
}

export function convertDistance(
  value: number,
  from: DistanceUnit,
  to: DistanceUnit,
): number {
  if (!Number.isFinite(value)) return NaN;
  if (from === to) return value;
  if (from === "px" || to === "px") return NaN;
  const meters = from === "m" ? value : value * METERS_PER_FOOT;
  return to === "m" ? meters : meters / METERS_PER_FOOT;
}

export function convertSpeed(
  value: number,
  from: SpeedUnit,
  to: SpeedUnit,
): number {
  if (!Number.isFinite(value)) return NaN;
  if (from === to) return value;
  if (from === "px/s" || to === "px/s") return NaN;

  let mps: number;
  switch (from) {
    case "m/s":
      mps = value;
      break;
    case "km/h":
      mps = value / 3.6;
      break;
    case "mph":
      mps = (value * METERS_PER_MILE) / 3600;
      break;
    case "ft/s":
      mps = value * METERS_PER_FOOT;
      break;
  }

  switch (to) {
    case "m/s":
      return mps;
    case "km/h":
      return mps * 3.6;
    case "mph":
      return (mps * 3600) / METERS_PER_MILE;
    case "ft/s":
      return mps / METERS_PER_FOOT;
  }
}

export function convertAcceleration(
  value: number,
  from: AccelerationUnit,
  to: AccelerationUnit,
): number {
  if (!Number.isFinite(value)) return NaN;
  if (from === to) return value;
  if (from === "px/s2" || to === "px/s2") return NaN;

  let mps2: number;
  switch (from) {
    case "m/s2":
      mps2 = value;
      break;
    case "ft/s2":
      mps2 = value * METERS_PER_FOOT;
      break;
    case "g":
      mps2 = value * STANDARD_GRAVITY_M_S2;
      break;
  }

  switch (to) {
    case "m/s2":
      return mps2;
    case "ft/s2":
      return mps2 / METERS_PER_FOOT;
    case "g":
      return mps2 / STANDARD_GRAVITY_M_S2;
  }
}

export function convertAngle(
  value: number,
  from: AngleUnit,
  to: AngleUnit,
): number {
  if (!Number.isFinite(value)) return NaN;
  if (from === to) return value;
  return from === "rad" ? (value * 180) / Math.PI : (value * Math.PI) / 180;
}

export function formatAccelerationUnit(unit: AccelerationUnit): string {
  switch (unit) {
    case "m/s2":
      return "m/s²";
    case "ft/s2":
      return "ft/s²";
    case "g":
      return "g";
    case "px/s2":
      return "px/s²";
  }
}

export function formatQuantity(
  value: number,
  unitLabel: string,
  decimals = 2,
): string {
  if (!Number.isFinite(value)) return "Unavailable";
  return `${value.toFixed(decimals)} ${unitLabel}`;
}
