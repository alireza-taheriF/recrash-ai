import type { Point } from "../../core/math";
import type {
  CameraPose,
  CameraPreset,
  FrustumGeometryData,
  PoseProvenance,
  RulerMeasurement,
  SourceCameraSpec,
  TrajectorySegment,
  VehicleTransform,
  VehicleType,
} from "./types";
import { computeFootprintCorners, inferVehicleType, VEHICLE_SPECS } from "./vehicles";

/**
 * Right-handed coordinate conversion between road-plane (X, Y, Z_up) and Three.js (x, y_up, z).
 * Because (+X_road) x (+Y_road) = (+1,0,0) x (0,0,-1) = (0,+1,0) = +Z_up,
 * road heading angle = atan2(vy, vx) maps directly to Three.js rotation.y = angle.
 */
export function roadToWorld(
  X: number,
  Y: number,
  Z = 0,
  center: [number, number] = [0, 0],
  scale = 1,
): [number, number, number] {
  return [(X - center[0]) * scale, Z * scale, -(Y - center[1]) * scale];
}

export function worldToRoad(
  x: number,
  y: number,
  z: number,
  center: [number, number] = [0, 0],
  scale = 1,
): [number, number, number] {
  return [x / scale + center[0], -z / scale + center[1], y / scale];
}

export function computeSceneCenter(
  paths: Point[][],
  synthetic: boolean,
): [number, number] {
  if (synthetic) return [0, 0];
  for (const track of paths) {
    if (track.length > 0 && Number.isFinite(track[0].X) && Number.isFinite(track[0].Y)) {
      return [track[0].X, track[0].Y];
    }
  }
  return [0, 0];
}

/**
 * Spatial scale factor converting active units (meters or pixels) into Three.js world units.
 * In calibrated metric mode this is strictly 1 world unit = 1 meter.
 * In uncalibrated pixel mode we scale 20 px -> 1 world unit so cameras stay well-conditioned.
 */
export function sceneUnitScale(metric: boolean): number {
  return metric ? 1 : 0.05;
}

export function computeVehicleTransform(
  point: Point,
  options: {
    metric: boolean;
    center: [number, number];
    vehicleType?: VehicleType;
    isGhost?: boolean;
    fallbackHeading?: number;
  },
): VehicleTransform {
  const { metric, center, isGhost = false, fallbackHeading = 0 } = options;
  const scale = sceneUnitScale(metric);
  const vehicleType = inferVehicleType(point.label, options.vehicleType);
  const spec = VEHICLE_SPECS[vehicleType];
  const hasFiniteHeading = Number.isFinite(point.angle);
  const yawRad = hasFiniteHeading ? point.angle : fallbackHeading;
  const hasFiniteSpeed =
    Number.isFinite(point.speed) &&
    Number.isFinite(point.vx) &&
    Number.isFinite(point.vy);

  const provenance: PoseProvenance = isGhost
    ? "counterfactual-simulation"
    : metric
      ? "estimated-pose"
      : "pixel-proxy";

  const worldPosition = roadToWorld(point.X, point.Y, 0, center, scale);
  const velocityVectorWorld: [number, number, number] | null = hasFiniteSpeed
    ? [point.vx * scale, 0, -point.vy * scale]
    : null;

  const footprintLength = metric ? spec.length : Math.max(12, point.w || 24);
  const footprintWidth = metric ? spec.width : Math.max(12, point.h || 24);
  const footprintRoad = computeFootprintCorners(
    point.X,
    point.Y,
    yawRad,
    footprintLength,
    footprintWidth,
  );
  const footprintWorld = footprintRoad.map(([fx, fy]) =>
    roadToWorld(fx, fy, 0.03 / scale, center, scale),
  );

  return {
    id: point.id,
    t: point.t,
    label: point.label,
    vehicleType,
    spec,
    isGhost,
    provenance,
    roadPosition: [point.X, point.Y],
    worldPosition,
    yawRad,
    hasFiniteHeading,
    speed: hasFiniteSpeed ? point.speed : Number.NaN,
    hasFiniteSpeed,
    velocityVectorWorld,
    footprintRoad,
    footprintWorld,
  };
}

/**
 * Build trajectory polyline segments strictly respecting observation gaps.
 * Consecutive samples separated by > gap seconds are never bridged.
 */
export function buildTrajectorySegments(
  paths: Point[][],
  t: number,
  gap: number,
  center: [number, number],
  metric: boolean,
): TrajectorySegment[] {
  const scale = sceneUnitScale(metric);
  const segments: TrajectorySegment[] = [];
  for (const track of paths) {
    for (let i = 1; i < track.length; i++) {
      const a = track[i - 1];
      const b = track[i];
      if (!a || !b) continue;
      if (b.t - a.t > gap || b.t < a.t) continue;
      if (
        !Number.isFinite(a.X) ||
        !Number.isFinite(a.Y) ||
        !Number.isFinite(b.X) ||
        !Number.isFinite(b.Y)
      ) {
        continue;
      }
      segments.push({
        id: b.id,
        tStart: a.t,
        tEnd: b.t,
        isPast: b.t <= t,
        startRoad: [a.X, a.Y],
        endRoad: [b.X, b.Y],
        startWorld: roadToWorld(a.X, a.Y, 0.08 / scale, center, scale),
        endWorld: roadToWorld(b.X, b.Y, 0.08 / scale, center, scale),
      });
    }
  }
  return segments;
}

export function defaultSourceCamera(
  center: [number, number],
  metric: boolean,
): SourceCameraSpec {
  if (metric) {
    return {
      position: [center[0] - 18, center[1] - 20, 12.5],
      lookAt: [center[0], center[1], 0.5],
      fovDeg: 42,
      aspect: 16 / 9,
      near: 1.5,
      far: 55,
      provenance: "illustrative-estimate",
    };
  }
  return {
    position: [center[0], center[1] - 260, 220],
    lookAt: [center[0], center[1], 0],
    fovDeg: 45,
    aspect: 16 / 9,
    near: 10,
    far: 700,
    provenance: "illustrative-estimate",
  };
}

/**
 * Deterministic camera pose computation for all eight spatial camera views.
 */
export function computeCameraPose(
  preset: CameraPreset,
  options: {
    center: [number, number];
    metric: boolean;
    selected?: VehicleTransform;
    allVehicles: VehicleTransform[];
    sourceCamera?: SourceCameraSpec;
    zoom?: number;
  },
): CameraPose {
  const { center, metric, selected, allVehicles, zoom = 1 } = options;
  const scale = sceneUnitScale(metric);
  const src = options.sourceCamera ?? defaultSourceCamera(center, metric);
  const z = Math.max(0.25, Math.min(4, zoom));
  const targetVehicle = selected ?? allVehicles[0];
  const [tx, ty, tz] = targetVehicle
    ? targetVehicle.worldPosition
    : ([0, 0, 0] as [number, number, number]);

  switch (preset) {
    case "orthographic":
      return {
        preset,
        isOrthographic: true,
        position: [0, 38, 0.001],
        target: [0, 0, 0],
        up: [0, 0, -1],
        fov: 45,
        orthoZoom: 16 * z,
        near: 0.1,
        far: 200,
      };
    case "source":
      return {
        preset,
        isOrthographic: false,
        position: roadToWorld(
          src.position[0],
          src.position[1],
          src.position[2],
          center,
          scale,
        ),
        target: roadToWorld(
          src.lookAt[0],
          src.lookAt[1],
          src.lookAt[2],
          center,
          scale,
        ),
        up: [0, 1, 0],
        fov: src.fovDeg,
        orthoZoom: 16 * z,
        near: 0.2,
        far: 300,
      };
    case "follow": {
      const yaw = targetVehicle?.yawRad ?? 0;
      const dist = (metric ? 9.5 : 8) / z;
      const height = metric ? 4.2 : 3.8;
      const fx = Math.cos(yaw);
      const fz = -Math.sin(yaw);
      return {
        preset,
        isOrthographic: false,
        position: [tx - fx * dist, ty + height, tz - fz * dist],
        target: [tx + fx * 3, ty + 1.1, tz + fz * 3],
        up: [0, 1, 0],
        fov: 52,
        orthoZoom: 16 * z,
        near: 0.1,
        far: 250,
      };
    }
    case "driver": {
      const yaw = targetVehicle?.yawRad ?? 0;
      const fx = Math.cos(yaw);
      const fz = -Math.sin(yaw);
      const eyeH = metric ? (targetVehicle?.spec.driverEyeHeight ?? 1.2) : 1.1;
      const eyeOff = metric ? (targetVehicle?.spec.driverEyeOffset ?? 0.2) : 0.2;
      return {
        preset,
        isOrthographic: false,
        position: [tx + fx * eyeOff, ty + eyeH, tz + fz * eyeOff],
        target: [tx + fx * 18, ty + eyeH * 0.92, tz + fz * 18],
        up: [0, 1, 0],
        fov: 62,
        orthoZoom: 16 * z,
        near: 0.08,
        far: 250,
      };
    }
    case "free":
      return {
        preset,
        isOrthographic: false,
        position: [16 / z, 11 / z, 18 / z],
        target: [tx, ty + 0.6, tz],
        up: [0, 1, 0],
        fov: 48,
        orthoZoom: 16 * z,
        near: 0.1,
        far: 300,
      };
    case "focus":
      return {
        preset,
        isOrthographic: false,
        position: [tx + 6.5 / z, ty + 4.8 / z, tz + 6.5 / z],
        target: [tx, ty + 0.7, tz],
        up: [0, 1, 0],
        fov: 40,
        orthoZoom: 24 * z,
        near: 0.1,
        far: 200,
      };
    case "bird":
      return {
        preset,
        isOrthographic: false,
        position: [0, 44 / z, 6 / z],
        target: [0, 0, 0],
        up: [0, 1, 0],
        fov: 46,
        orthoZoom: 14 * z,
        near: 0.2,
        far: 300,
      };
    case "orbit":
    default:
      return {
        preset: "orbit",
        isOrthographic: false,
        position: [18 / z, 15 / z, 20 / z],
        target: [0, 0.4, 0],
        up: [0, 1, 0],
        fov: 44,
        orthoZoom: 16 * z,
        near: 0.1,
        far: 300,
      };
  }
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(
  a: [number, number, number],
  b: [number, number, number],
): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function computeFrustumCorners(
  spec: SourceCameraSpec,
  center: [number, number],
  metric: boolean,
): FrustumGeometryData {
  const scale = sceneUnitScale(metric);
  const apex = roadToWorld(
    spec.position[0],
    spec.position[1],
    spec.position[2],
    center,
    scale,
  );
  const lookAt = roadToWorld(
    spec.lookAt[0],
    spec.lookAt[1],
    spec.lookAt[2],
    center,
    scale,
  );

  const forward = normalize3([
    lookAt[0] - apex[0],
    lookAt[1] - apex[1],
    lookAt[2] - apex[2],
  ]);
  const worldUp: [number, number, number] = [0, 1, 0];
  const right = normalize3(cross3(forward, worldUp));
  const up = normalize3(cross3(right, forward));

  const halfV = Math.tan(((spec.fovDeg * Math.PI) / 180) / 2);
  const halfH = halfV * spec.aspect;

  const nearDist = Math.max(0.5, spec.near * scale);
  const farDist = Math.min(35, Math.max(nearDist + 2, spec.far * scale * 0.42));

  const planeCorners = (d: number): [number, number, number][] => {
    const h = halfV * d;
    const w = halfH * d;
    const cx = apex[0] + forward[0] * d;
    const cy = apex[1] + forward[1] * d;
    const cz = apex[2] + forward[2] * d;
    const signs: [number, number][] = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    return signs.map(([sx, sy]) => [
      cx + right[0] * (sx * w) + up[0] * (sy * h),
      cy + right[1] * (sx * w) + up[1] * (sy * h),
      cz + right[2] * (sx * w) + up[2] * (sy * h),
    ]);
  };

  const nearCornersWorld = planeCorners(nearDist);
  const farCornersWorld = planeCorners(farDist);

  // Intersect each frustum ray with ground plane y = 0.05
  const groundFootprintWorld = farCornersWorld.map((corner) => {
    const dy = corner[1] - apex[1];
    if (dy >= -1e-4) {
      return [corner[0], 0.05, corner[2]] as [number, number, number];
    }
    const tHit = Math.min(2.2, (0.05 - apex[1]) / dy);
    return [
      apex[0] + (corner[0] - apex[0]) * tHit,
      0.05,
      apex[2] + (corner[2] - apex[2]) * tHit,
    ] as [number, number, number];
  });

  return {
    apexWorld: apex,
    nearCornersWorld,
    farCornersWorld,
    groundFootprintWorld,
    provenance: spec.provenance,
  };
}

export function computeRulerMeasurement(
  vehicles: VehicleTransform[],
  selectedId: number,
  ghost: VehicleTransform | undefined,
  metric: boolean,
): RulerMeasurement | null {
  const unit: "m" | "px" = metric ? "m" : "px";
  const selected = vehicles.find((v) => v.id === selectedId) ?? vehicles[0];

  if (ghost && selected && ghost.id === selected.id) {
    const distance = Math.hypot(
      selected.roadPosition[0] - ghost.roadPosition[0],
      selected.roadPosition[1] - ghost.roadPosition[1],
    );
    return {
      fromId: selected.id,
      toId: ghost.id,
      fromLabel: "V-" + String(selected.id).padStart(2, "0"),
      toLabel: "SIM",
      fromWorld: [
        selected.worldPosition[0],
        selected.worldPosition[1] + 0.12,
        selected.worldPosition[2],
      ],
      toWorld: [
        ghost.worldPosition[0],
        ghost.worldPosition[1] + 0.12,
        ghost.worldPosition[2],
      ],
      distance,
      unit,
      kind: "comparison-delta",
    };
  }

  if (vehicles.length >= 2) {
    const a = selected ?? vehicles[0];
    const b = vehicles.find((v) => v.id !== a.id) ?? vehicles[1];
    const distance = Math.hypot(
      a.roadPosition[0] - b.roadPosition[0],
      a.roadPosition[1] - b.roadPosition[1],
    );
    return {
      fromId: a.id,
      toId: b.id,
      fromLabel: "V-" + String(a.id).padStart(2, "0"),
      toLabel: "V-" + String(b.id).padStart(2, "0"),
      fromWorld: [
        a.worldPosition[0],
        a.worldPosition[1] + 0.12,
        a.worldPosition[2],
      ],
      toWorld: [
        b.worldPosition[0],
        b.worldPosition[1] + 0.12,
        b.worldPosition[2],
      ],
      distance,
      unit,
      kind: "inter-vehicle",
    };
  }

  return null;
}
