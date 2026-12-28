import type { Point } from "../../core/math";

export type CameraPreset =
  | "orbit"
  | "orthographic"
  | "source"
  | "follow"
  | "driver"
  | "free"
  | "focus"
  | "bird";

export const CAMERA_PRESETS: readonly {
  id: CameraPreset;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: "orbit",
    label: "Orbit",
    shortLabel: "Orbit",
    description: "Interactive 3D perspective orbit around the scene center",
  },
  {
    id: "orthographic",
    label: "Orthographic",
    shortLabel: "Ortho",
    description: "Parallel projection without perspective foreshortening",
  },
  {
    id: "source",
    label: "Source camera",
    shortLabel: "Source",
    description: "View aligned with the estimated or calibrated source camera",
  },
  {
    id: "follow",
    label: "Follow vehicle",
    shortLabel: "Follow",
    description: "Third-person chase camera behind the selected track",
  },
  {
    id: "driver",
    label: "Driver eye",
    shortLabel: "Driver",
    description: "Forward view from the selected vehicle cabin",
  },
  {
    id: "free",
    label: "Free camera",
    shortLabel: "Free",
    description: "Unconstrained navigation with WASD/arrows and pointer drag",
  },
  {
    id: "focus",
    label: "Focus target",
    shortLabel: "Focus",
    description: "Tight inspection view centered on the selected track",
  },
  {
    id: "bird",
    label: "Bird's-eye",
    shortLabel: "Bird",
    description: "High-altitude overhead view of the full road corridor",
  },
] as const;

export type RenderMode =
  | "trajectory"
  | "wireframe"
  | "uncertainty"
  | "comparison";

export const RENDER_MODES: readonly {
  id: RenderMode;
  label: string;
}[] = [
  { id: "trajectory", label: "Trajectory" },
  { id: "wireframe", label: "Wireframe" },
  { id: "uncertainty", label: "Uncertainty" },
  { id: "comparison", label: "Comparison" },
] as const;

export type VehicleType =
  | "sedan"
  | "suv"
  | "hatchback"
  | "pickup"
  | "van"
  | "bus"
  | "truck";

export type QualityTier = "high" | "medium" | "low";

export type RendererBackend = "webgl" | "software";

export type OverlayFlags = {
  grid: boolean;
  trajectories: boolean;
  vectors: boolean;
  labels: boolean;
  frustum: boolean;
  rulers: boolean;
  contactBoundaries: boolean;
  scenery: boolean;
};

export type UncertaintyEnvelope = {
  /** Standard deviation along local X or world X in active units (m or px). */
  sigmaX: number;
  /** Standard deviation along local Y or world Y in active units (m or px). */
  sigmaY: number;
  /** Optional ellipse rotation angle in road-plane radians. */
  angleRad?: number;
  /** Confidence level represented by the scaled contour (e.g. 0.95). */
  confidenceLevel?: number;
  provenance: "calibrated" | "estimated" | "unavailable";
};

export type SourceCameraSpec = {
  /** Position in road-plane coordinates [X, Y, Z_up] in active units. */
  position: [number, number, number];
  /** Look-at target in road-plane coordinates [X, Y, Z_up] in active units. */
  lookAt: [number, number, number];
  fovDeg: number;
  aspect: number;
  near: number;
  far: number;
  provenance: "calibrated" | "illustrative-estimate";
};

export type VehicleSpec = {
  type: VehicleType;
  displayName: string;
  category: "passenger" | "light-commercial" | "heavy";
  /** Overall length in meters (along local +X heading axis). */
  length: number;
  /** Overall width in meters (along local Y lateral axis). */
  width: number;
  /** Overall roof height in meters (along +Z up). */
  height: number;
  /** Distance between front and rear axles in meters. */
  wheelbase: number;
  /** Ground clearance beneath chassis in meters. */
  groundClearance: number;
  /** Lower chassis deck height in meters. */
  bodyHeight: number;
  /** Cabin / cargo box length in meters. */
  cabinLength: number;
  /** Longitudinal offset of cabin center from vehicle center in meters (+ is forward). */
  cabinOffset: number;
  /** Cabin width in meters. */
  cabinWidth: number;
  /** Wheel outer radius in meters. */
  wheelRadius: number;
  /** Wheel tread width in meters. */
  wheelWidth: number;
  /** Driver eye height above ground in meters. */
  driverEyeHeight: number;
  /** Driver eye longitudinal offset from vehicle center in meters. */
  driverEyeOffset: number;
};

export type PoseProvenance =
  | "estimated-pose"
  | "pixel-proxy"
  | "counterfactual-simulation";

export type VehicleTransform = {
  id: number;
  t: number;
  label: string;
  vehicleType: VehicleType;
  spec: VehicleSpec;
  isGhost: boolean;
  provenance: PoseProvenance;
  /** Canonical road-plane coordinates from Point (never mutated). */
  roadPosition: [number, number];
  /** Three.js Y-up right-handed world position relative to scene center. */
  worldPosition: [number, number, number];
  /** Heading in road-plane radians (atan2(vy, vx)); 0 when unavailable. */
  yawRad: number;
  hasFiniteHeading: boolean;
  /** Speed in active units/s; NaN when unavailable. */
  speed: number;
  hasFiniteSpeed: boolean;
  /** Velocity vector in Three.js world space [vx, 0, -vy], or null when unavailable. */
  velocityVectorWorld: [number, number, number] | null;
  /** 4 ground-plane OBB corners in road-plane coordinates (active units). */
  footprintRoad: [number, number][];
  /** 4 ground-plane OBB corners in Three.js world space relative to scene center. */
  footprintWorld: [number, number, number][];
};

export type TrajectorySegment = {
  id: number;
  tStart: number;
  tEnd: number;
  isPast: boolean;
  startRoad: [number, number];
  endRoad: [number, number];
  startWorld: [number, number, number];
  endWorld: [number, number, number];
};

export type CameraPose = {
  preset: CameraPreset;
  isOrthographic: boolean;
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  fov: number;
  orthoZoom: number;
  near: number;
  far: number;
};

export type ContactProximityResult = {
  idA: number;
  idB: number;
  centerDistance: number;
  clearance: number;
  withinBoundary: boolean;
  overlapping: boolean;
  /** Contact is never confirmed from monocular bounding proxies alone. */
  confirmed: false;
  label: "Proximity boundary · contact unconfirmed";
};

export type RulerMeasurement = {
  fromId: number;
  toId: number;
  fromLabel: string;
  toLabel: string;
  fromWorld: [number, number, number];
  toWorld: [number, number, number];
  distance: number;
  unit: "m" | "px";
  kind: "inter-vehicle" | "comparison-delta";
};

export type FrustumGeometryData = {
  apexWorld: [number, number, number];
  nearCornersWorld: [number, number, number][];
  farCornersWorld: [number, number, number][];
  groundFootprintWorld: [number, number, number][];
  provenance: SourceCameraSpec["provenance"];
};

export type SceneDiagnostics = {
  backend: RendererBackend;
  quality: QualityTier;
  avgFrameMs: number;
  activeResources: number;
  disposedResources: number;
  camera: CameraPreset;
  mode: RenderMode;
};

export type SceneProps = {
  autoOrbit?:boolean;
  paths: Point[][];
  current: Point[];
  t: number;
  lines: boolean;
  grid: boolean;
  synthetic: boolean;
  metric: boolean;
  choose: (n: number) => void;
  ghost?: Point;
  gap: number;
  /** Optional linked selected track ID from upstream workspace controls. */
  selectedId?: number;
  /** Optional per-track vehicle type overrides. */
  vehicleTypes?: Partial<Record<number, VehicleType>>;
  /** Optional per-track positional uncertainty envelopes from Agent 06. */
  uncertainty?: Partial<Record<number, UncertaintyEnvelope>>;
  /** Optional calibrated source camera specification from Agent 04. */
  sourceCamera?: SourceCameraSpec;
  /** Optional additional comparison trajectory paths from Agent 07. */
  comparisonPaths?: Point[][];
  /** Optional proximity boundary buffer in meters (default 0.6 m). */
  contactBuffer?: number;
  /** Optional initial camera preset. */
  initialCamera?: CameraPreset;
  /** Optional initial render mode. */
  initialMode?: RenderMode;
  /** Optional preferred backend (defaults to WebGL with automatic software fallback). */
  preferredBackend?: RendererBackend;
  /** Optional callback when camera preset changes. */
  onCameraChange?: (preset: CameraPreset) => void;
  /** Optional diagnostics callback for profiling and QA. */
  onDiagnostics?: (diag: SceneDiagnostics) => void;
};
