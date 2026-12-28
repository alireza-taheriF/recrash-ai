"use client";
import { useState } from "react";
import { Vector3 } from "three";
import type {
  CameraPreset,
  FrustumGeometryData,
  OverlayFlags,
  RenderMode,
  RulerMeasurement,
  TrajectorySegment,
  UncertaintyEnvelope,
  VehicleTransform,
} from "./types";

type SoftwareSceneProps = {
  vehicles: VehicleTransform[];
  ghostVehicle?: VehicleTransform;
  segments: TrajectorySegment[];
  comparisonSegments: TrajectorySegment[];
  cameraPreset: CameraPreset;
  mode: RenderMode;
  overlays: OverlayFlags;
  metric: boolean;
  selectedId: number;
  zoom: number;
  contactAlertIds: Set<number>;
  uncertainty?: Partial<Record<number, UncertaintyEnvelope>>;
  frustum: FrustumGeometryData | null;
  ruler: RulerMeasurement | null;
  onSelect: (id: number) => void;
  colorFn: (id: number) => string;
};

/**
 * Software SVG 3D-projected fallback renderer.
 * Consumes the exact same canonical VehicleTransform and TrajectorySegment state as ThreeSceneCanvas.
 */
export function SoftwareScene({
  vehicles,
  ghostVehicle,
  segments,
  comparisonSegments,
  cameraPreset,
  mode,
  overlays,
  metric,
  selectedId,
  zoom,
  contactAlertIds,
  uncertainty,
  frustum,
  ruler,
  onSelect,
  colorFn,
}: SoftwareSceneProps) {
  const [orbitAngle, setOrbitAngle] = useState(-0.52);
  const [orbitPitch, setOrbitPitch] = useState(0.67);

  const selected = vehicles.find((v) => v.id === selectedId) ?? vehicles[0];
  const focusWorld =
    (cameraPreset === "focus" ||
      cameraPreset === "follow" ||
      cameraPreset === "driver") &&
    selected
      ? selected.worldPosition
      : ([0, 0, 0] as [number, number, number]);

  const effectiveAngle =
    cameraPreset === "follow" || cameraPreset === "driver"
      ? -(selected?.yawRad ?? 0) + Math.PI / 2
      : cameraPreset === "source"
        ? -0.78
        : orbitAngle;

  const effectivePitch =
    cameraPreset === "orthographic" || cameraPreset === "bird"
      ? 1
      : cameraPreset === "driver"
        ? 0.25
        : cameraPreset === "follow"
          ? 0.45
          : orbitPitch;

  const baseScale =
    cameraPreset === "focus"
      ? 24
      : cameraPreset === "driver"
        ? 30
        : cameraPreset === "bird"
          ? 9
          : 14;
  const s = zoom * baseScale;

  // Project Three.js world [x, y_up, z] to SVG [u, v]
  function projectWorld(pt: [number, number, number]): [number, number] {
    const dx = pt[0] - focusWorld[0];
    const dy = pt[1] - focusWorld[1];
    const dz = pt[2] - focusWorld[2];
    const v = new Vector3(dx, -dz, dy).applyAxisAngle(
      new Vector3(0, 0, 1),
      effectiveAngle,
    );
    return [
      240 + s * v.x,
      135 +
        s *
          (v.y * effectivePitch -
            v.z * Math.sqrt(Math.max(0, 1 - effectivePitch * effectivePitch))),
    ];
  }

  function roadSlab(
    x: number,
    y: number,
    w: number,
    h: number,
    fill: string,
    z = 0,
  ) {
    const pts = [
      projectWorld([x, z, -y]),
      projectWorld([x + w, z, -y]),
      projectWorld([x + w, z, -(y + h)]),
      projectWorld([x, z, -(y + h)]),
    ]
      .map((p) => p.join(","))
      .join(" ");
    return (
      <polygon
        points={pts}
        fill={mode === "wireframe" ? "none" : fill}
        stroke={mode === "wireframe" ? "#3b5875" : "none"}
        strokeWidth={mode === "wireframe" ? "0.5" : undefined}
      />
    );
  }

  const ticks = Array.from({ length: 41 }, (_, i) => i - 20);
  const allVehicles = ghostVehicle ? [...vehicles, ghostVehicle] : vehicles;
  const wireframe = mode === "wireframe";

  return (
    <svg
      data-testid="software-scene-svg"
      viewBox="0 0 480 270"
      style={{
        width: "100%",
        height: "100%",
        display: "block",
        touchAction: "none",
        cursor: "grab",
      }}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (e.buttons) {
          setOrbitAngle((a) => a + e.movementX * 0.01);
          setOrbitPitch((p) =>
            Math.max(0.2, Math.min(1, p + e.movementY * 0.006)),
          );
        }
      }}
    >
      <rect width="480" height="270" fill="#0e1926" />

      {/* Illustrative procedural road & intersection in metric mode */}
      {overlays.scenery && metric && (
        <g data-testid="software-scenery">
          {roadSlab(-30, -8.6, 60, 17.2, "#45586c")}
          {roadSlab(-8.6, -30, 17.2, 60, "#45586c")}
          {roadSlab(-30, -6, 60, 12, "#233243")}
          {roadSlab(-6, -30, 12, 60, "#233243")}
          {ticks
            .filter((i) => Math.abs(i + 0.5) > 6)
            .map((i) => (
              <g key={i}>
                {[-0.13, 0.13, 3, -3, 5.65, -5.65].map((j) => {
                  const c = Math.abs(j) < 1 ? "#e0ad4f" : "#adbac8";
                  if (Math.abs(j) === 3 && i % 3) return null;
                  return (
                    <g key={j}>
                      {roadSlab(i, j, 1.04, 0.08, c)}
                      {roadSlab(j, i, 0.08, 1.04, c)}
                    </g>
                  );
                })}
              </g>
            ))}
          {[-8, 7].map((i) => (
            <g key={i}>
              {ticks
                .filter((x) => Math.abs(x) < 6)
                .map((j) => (
                  <g key={j}>
                    {roadSlab(i, j, 1, 0.45, "#7c8ea3")}
                    {roadSlab(j, i, 0.45, 1, "#7c8ea3")}
                  </g>
                ))}
            </g>
          ))}
        </g>
      )}

      {/* Grid overlay */}
      {overlays.grid && (
        <g opacity="0.22" data-testid="software-grid">
          {ticks
            .filter((i) => i % 2 === 0)
            .map((i) => {
              const p1 = projectWorld([i, 0.01, -20]);
              const p2 = projectWorld([i, 0.01, 20]);
              const p3 = projectWorld([-20, 0.01, i]);
              const p4 = projectWorld([20, 0.01, i]);
              return (
                <g key={i}>
                  <line
                    x1={p1[0]}
                    y1={p1[1]}
                    x2={p2[0]}
                    y2={p2[1]}
                    stroke="#6da4cc"
                    strokeWidth="0.55"
                  />
                  <line
                    x1={p3[0]}
                    y1={p3[1]}
                    x2={p4[0]}
                    y2={p4[1]}
                    stroke="#6da4cc"
                    strokeWidth="0.55"
                  />
                </g>
              );
            })}
        </g>
      )}

      {/* Trajectories */}
      {overlays.trajectories && (
        <g data-testid="software-trajectories">
          {segments.map((seg, idx) => {
            const a = projectWorld(seg.startWorld);
            const b = projectWorld(seg.endWorld);
            return (
              <line
                key={`s-${seg.id}-${idx}`}
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                stroke={colorFn(seg.id)}
                strokeWidth={seg.isPast ? 2.6 : 1.4}
                strokeDasharray={seg.isPast ? undefined : "4 3"}
                strokeLinecap="round"
              />
            );
          })}
          {comparisonSegments.map((seg, idx) => {
            const a = projectWorld(seg.startWorld);
            const b = projectWorld(seg.endWorld);
            return (
              <line
                key={`c-${seg.id}-${idx}`}
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                stroke="#c198ff"
                strokeWidth={1.8}
                strokeDasharray="3 3"
              />
            );
          })}
        </g>
      )}

      {/* Source camera frustum */}
      {overlays.frustum && frustum && (
        <g data-testid="software-frustum" opacity="0.85">
          {frustum.farCornersWorld.map((corner, i) => {
            const a = projectWorld(frustum.apexWorld);
            const b = projectWorld(corner);
            return (
              <line
                key={i}
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                stroke="#38bdf8"
                strokeWidth="0.85"
                strokeDasharray="3 2"
              />
            );
          })}
          <polygon
            points={frustum.groundFootprintWorld
              .map((pt) => projectWorld(pt).join(","))
              .join(" ")}
            fill="rgba(56, 189, 248, 0.08)"
            stroke="#0ea5e9"
            strokeWidth="1.2"
          />
        </g>
      )}

      {/* Rulers */}
      {overlays.rulers && (
        <g data-testid="software-rulers">
          {(() => {
            const a = projectWorld([-5, 0.08, 11.5]);
            const b = projectWorld([5, 0.08, 11.5]);
            return (
              <>
                <line
                  x1={a[0]}
                  y1={a[1]}
                  x2={b[0]}
                  y2={b[1]}
                  stroke="#34d399"
                  strokeWidth="1.6"
                />
                <text
                  x={(a[0] + b[0]) / 2}
                  y={(a[1] + b[1]) / 2 - 4}
                  textAnchor="middle"
                  fill="#6ee7b7"
                  fontSize="8"
                  fontFamily="monospace"
                >
                  {metric ? "10 m" : "100 px"}
                </text>
              </>
            );
          })()}
          {ruler &&
            (() => {
              const a = projectWorld(ruler.fromWorld);
              const b = projectWorld(ruler.toWorld);
              return (
                <>
                  <line
                    x1={a[0]}
                    y1={a[1]}
                    x2={b[0]}
                    y2={b[1]}
                    stroke={
                      ruler.kind === "comparison-delta" ? "#c198ff" : "#34d399"
                    }
                    strokeWidth="1.6"
                    strokeDasharray="3 2"
                  />
                  <text
                    x={(a[0] + b[0]) / 2}
                    y={(a[1] + b[1]) / 2 - 5}
                    textAnchor="middle"
                    fill={
                      ruler.kind === "comparison-delta" ? "#e9d5ff" : "#6ee7b7"
                    }
                    fontSize="8.5"
                    fontFamily="monospace"
                  >
                    {ruler.distance.toFixed(2)} {ruler.unit}
                  </text>
                </>
              );
            })()}
        </g>
      )}

      {/* Vehicles depth-sorted back-to-front */}
      {allVehicles
        .slice()
        .sort(
          (a, b) =>
            projectWorld(a.worldPosition)[1] - projectWorld(b.worldPosition)[1],
        )
        .map((veh) => {
          const c = veh.isGhost ? "#c198ff" : colorFn(veh.id);
          const isSelected = veh.id === selectedId && !veh.isGhost;
          const [cx, cy] = projectWorld(veh.worldPosition);
          const { spec } = veh;
          const cos = Math.cos(veh.yawRad);
          const sin = Math.sin(veh.yawRad);
          const toW = (lx: number, ly: number, lz: number): [number, number] =>
            projectWorld([
              veh.worldPosition[0] + lx * cos - ly * sin,
              veh.worldPosition[1] + lz,
              veh.worldPosition[2] - (lx * sin + ly * cos),
            ]);

          const rectLayer = (hl: number, hw: number, z: number) => [
            toW(-hl, -hw, z),
            toW(hl, -hw, z),
            toW(hl, hw, z),
            toW(-hl, hw, z),
          ];

          const baseA = rectLayer(
            spec.length / 2,
            spec.width / 2,
            spec.groundClearance,
          );
          const baseB = rectLayer(
            spec.length / 2,
            spec.width / 2,
            spec.bodyHeight,
          );
          const cabA = [
            toW(
              spec.cabinOffset - spec.cabinLength / 2,
              -spec.cabinWidth / 2,
              spec.bodyHeight,
            ),
            toW(
              spec.cabinOffset + spec.cabinLength / 2,
              -spec.cabinWidth / 2,
              spec.bodyHeight,
            ),
            toW(
              spec.cabinOffset + spec.cabinLength / 2,
              spec.cabinWidth / 2,
              spec.bodyHeight,
            ),
            toW(
              spec.cabinOffset - spec.cabinLength / 2,
              spec.cabinWidth / 2,
              spec.bodyHeight,
            ),
          ];
          const cabB = [
            toW(
              spec.cabinOffset - spec.cabinLength * 0.42,
              -spec.cabinWidth * 0.46,
              spec.height,
            ),
            toW(
              spec.cabinOffset + spec.cabinLength * 0.42,
              -spec.cabinWidth * 0.46,
              spec.height,
            ),
            toW(
              spec.cabinOffset + spec.cabinLength * 0.42,
              spec.cabinWidth * 0.46,
              spec.height,
            ),
            toW(
              spec.cabinOffset - spec.cabinLength * 0.42,
              spec.cabinWidth * 0.46,
              spec.height,
            ),
          ];

          const env = uncertainty?.[veh.id];
          const showEllipse =
            mode === "uncertainty" &&
            env &&
            env.provenance !== "unavailable" &&
            Number.isFinite(env.sigmaX) &&
            Number.isFinite(env.sigmaY) &&
            env.sigmaX > 0 &&
            env.sigmaY > 0;

          const badge = veh.isGhost
            ? "SIM"
            : "V-" + String(veh.id).padStart(2, "0");

          return (
            <g
              key={`${veh.isGhost ? "sim" : "obs"}-${veh.id}`}
              data-testid={`software-vehicle-${badge}`}
              onClick={() => onSelect(veh.id)}
              style={{ cursor: "pointer" }}
              opacity={veh.isGhost ? 0.7 : 1}
            >
              {/* Contact proximity boundary */}
              {overlays.contactBoundaries && (
                <polygon
                  points={veh.footprintWorld
                    .map((pt) => projectWorld(pt).join(","))
                    .join(" ")}
                  fill="none"
                  stroke={contactAlertIds.has(veh.id) ? "#fb7185" : "#fbbf24"}
                  strokeWidth={contactAlertIds.has(veh.id) ? "1.6" : "1"}
                  strokeDasharray="3 2"
                />
              )}

              {/* Uncertainty ellipse */}
              {showEllipse && env && (
                <polygon
                  points={Array.from({ length: 24 }, (_, idx) => {
                    const th = (idx / 24) * Math.PI * 2;
                    const rx = env.sigmaX * 2.4477 * (metric ? 1 : 0.05);
                    const ry = env.sigmaY * 2.4477 * (metric ? 1 : 0.05);
                    return projectWorld([
                      veh.worldPosition[0] + Math.cos(th) * rx,
                      0.05,
                      veh.worldPosition[2] - Math.sin(th) * ry,
                    ]).join(",");
                  }).join(" ")}
                  fill="rgba(56, 189, 248, 0.1)"
                  stroke={c}
                  strokeWidth="1"
                  strokeDasharray="3 2"
                />
              )}

              {metric ? (
                <>
                  {baseA.map((pt, i) => {
                    const j = (i + 1) % 4;
                    return (
                      <polygon
                        key={`b-${i}`}
                        points={[pt, baseA[j], baseB[j], baseB[i]]
                          .map((p) => p.join(","))
                          .join(" ")}
                        fill={
                          wireframe
                            ? "none"
                            : veh.isGhost
                              ? "#6d48a8"
                              : veh.id % 2 === 1
                                ? "#155f94"
                                : "#963b36"
                        }
                        stroke={isSelected ? "#38bdf8" : c}
                        strokeWidth={isSelected ? "1.2" : "0.7"}
                      />
                    );
                  })}
                  <polygon
                    points={baseB.map((p) => p.join(",")).join(" ")}
                    fill={wireframe ? "none" : c}
                    stroke={isSelected ? "#38bdf8" : c}
                    strokeWidth="0.8"
                  />
                  {cabA.map((pt, i) => {
                    const j = (i + 1) % 4;
                    return (
                      <polygon
                        key={`c-${i}`}
                        points={[pt, cabA[j], cabB[j], cabB[i]]
                          .map((p) => p.join(","))
                          .join(" ")}
                        fill={wireframe ? "none" : "#122031"}
                        stroke={c}
                        strokeWidth="0.65"
                      />
                    );
                  })}
                  <polygon
                    points={cabB.map((p) => p.join(",")).join(" ")}
                    fill={wireframe ? "none" : c}
                    stroke={c}
                    strokeWidth="0.7"
                  />
                </>
              ) : (
                <circle
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 7 : 5}
                  fill={wireframe ? "none" : c}
                  stroke={isSelected ? "#38bdf8" : c}
                  strokeWidth="1.5"
                />
              )}

              {/* Velocity vector */}
              {overlays.vectors &&
                veh.velocityVectorWorld &&
                veh.hasFiniteSpeed &&
                (() => {
                  const [vx, , vz] = veh.velocityVectorWorld;
                  const len = Math.hypot(vx, vz);
                  if (len < 1e-4) return null;
                  const sc = Math.min(10, len * (metric ? 0.5 : 0.4)) / len;
                  const end = projectWorld([
                    veh.worldPosition[0] + vx * sc,
                    0.7,
                    veh.worldPosition[2] + vz * sc,
                  ]);
                  const start = projectWorld([
                    veh.worldPosition[0],
                    0.7,
                    veh.worldPosition[2],
                  ]);
                  return (
                    <line
                      x1={start[0]}
                      y1={start[1]}
                      x2={end[0]}
                      y2={end[1]}
                      stroke={c}
                      strokeWidth="1.8"
                    />
                  );
                })()}

              {/* Label */}
              {overlays.labels && (
                <g>
                  <line
                    x1={cx}
                    y1={cy - 14}
                    x2={cx}
                    y2={cy - 30}
                    stroke={c}
                    strokeWidth="0.9"
                  />
                  <rect
                    x={cx - 28}
                    y={cy - 46}
                    rx="4"
                    width="56"
                    height="16"
                    stroke={isSelected ? "#38bdf8" : c}
                    fill="#081424"
                  />
                  <text
                    x={cx}
                    y={cy - 35}
                    textAnchor="middle"
                    fill={c}
                    fontSize="8.5"
                    fontFamily="monospace"
                  >
                    {badge}
                    {veh.hasFiniteSpeed
                      ? ` ${veh.speed.toFixed(1)}`
                      : ""}
                  </text>
                </g>
              )}
            </g>
          );
        })}
    </svg>
  );
}
