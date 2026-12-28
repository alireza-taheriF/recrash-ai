"use client";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Html, Line } from "@react-three/drei";
import { disposeObject3D, type QualityProfile } from "./quality";
import type { RenderMode, UncertaintyEnvelope, VehicleTransform } from "./types";

type VehicleMeshProps = {
  vehicle: VehicleTransform;
  accentColor: string;
  selected: boolean;
  metric: boolean;
  mode: RenderMode;
  quality: QualityProfile;
  showVectors: boolean;
  showLabels: boolean;
  labelPortal: React.RefObject<HTMLDivElement>;
  showContactBoundary: boolean;
  contactAlert: boolean;
  uncertainty?: UncertaintyEnvelope;
  onSelect: (id: number) => void;
};

export function VehicleMesh({
  vehicle,
  accentColor,
  selected,
  metric,
  mode,
  quality,
  showVectors,
  showLabels,
  labelPortal,
  showContactBoundary,
  contactAlert,
  uncertainty,
  onSelect,
}: VehicleMeshProps) {
  const groupRef = useRef<THREE.Group>(null);
  const { spec, isGhost } = vehicle;
  const wireframe = mode === "wireframe";
  const comparisonGhost = isGhost && mode === "comparison";
  const opacity = isGhost ? (comparisonGhost ? 0.52 : 0.65) : 1;
  const transparent = isGhost || wireframe;

  useEffect(() => {
    const group = groupRef.current;
    return () => {
      if (group) disposeObject3D(group);
    };
  }, []);

  const bodyColor = isGhost ? "#b68cff" : accentColor;
  const lowerColor = isGhost
    ? "#6d48a8"
    : vehicle.id % 2 === 1
      ? "#155f94"
      : "#963b36";

  const wheelPositions = useMemo((): [number, number, number][] => {
    const halfWb = spec.wheelbase / 2;
    const halfTrack = spec.width / 2 - spec.wheelWidth * 0.35;
    const y = spec.wheelRadius;
    const base: [number, number, number][] = [
      [halfWb, y, halfTrack],
      [halfWb, y, -halfTrack],
      [-halfWb, y, halfTrack],
      [-halfWb, y, -halfTrack],
    ];
    if (spec.type === "truck") {
      base.push(
        [-halfWb + 1.25, y, halfTrack],
        [-halfWb + 1.25, y, -halfTrack],
      );
    }
    return base;
  }, [spec]);

  const contactLoop = useMemo((): [number, number, number][] => {
    const pad = metric ? 0.3 : 0.25;
    const hl = (metric ? spec.length : 1.2) / 2 + pad;
    const hw = (metric ? spec.width : 1.2) / 2 + pad;
    return [
      [-hl, 0.06, -hw],
      [hl, 0.06, -hw],
      [hl, 0.06, hw],
      [-hl, 0.06, hw],
      [-hl, 0.06, -hw],
    ];
  }, [metric, spec.length, spec.width]);

  const uncertaintyLoop = useMemo((): [number, number, number][] | null => {
    if (
      mode !== "uncertainty" ||
      !uncertainty ||
      uncertainty.provenance === "unavailable" ||
      !Number.isFinite(uncertainty.sigmaX) ||
      !Number.isFinite(uncertainty.sigmaY) ||
      uncertainty.sigmaX <= 0 ||
      uncertainty.sigmaY <= 0
    ) {
      return null;
    }
    // 95% 2D chi-square scale factor sqrt(5.991) ~= 2.4477
    const scale2D = 2.4477;
    const rx = uncertainty.sigmaX * scale2D * (metric ? 1 : 0.05);
    const rz = uncertainty.sigmaY * scale2D * (metric ? 1 : 0.05);
    const segs = quality.ellipseSegments;
    const pts: [number, number, number][] = [];
    for (let i = 0; i <= segs; i++) {
      const th = (i / segs) * Math.PI * 2;
      pts.push([Math.cos(th) * rx, 0.07, -Math.sin(th) * rz]);
    }
    return pts;
  }, [mode, uncertainty, metric, quality.ellipseSegments]);

  const vectorPoints = useMemo((): [number, number, number][] | null => {
    if (!showVectors || !vehicle.velocityVectorWorld || !vehicle.hasFiniteSpeed) {
      return null;
    }
    const [vx, , vz] = vehicle.velocityVectorWorld;
    const len = Math.hypot(vx, vz);
    if (len < 1e-4) return null;
    const scaleVec = metric ? 0.55 : 0.45;
    const clampedLen = Math.min(12, len * scaleVec);
    const ux = (vx / len) * clampedLen;
    const uz = (vz / len) * clampedLen;
    const y = metric ? spec.height * 0.45 : 0.6;
    return [
      [0, y, 0],
      [ux, y, uz],
    ];
  }, [showVectors, vehicle.velocityVectorWorld, vehicle.hasFiniteSpeed, metric, spec.height]);

  const bodyDepth = Math.max(0.25, spec.bodyHeight - spec.groundClearance);
  const bodyCenterY = spec.groundClearance + bodyDepth / 2;
  const upperHeight = Math.max(0.32, spec.height - spec.bodyHeight);
  const upperCenterY = spec.bodyHeight + upperHeight / 2;

  const badgeTag = isGhost
    ? "SIM"
    : "V-" + String(vehicle.id).padStart(2, "0");

  return (
    <group
      ref={groupRef}
      position={vehicle.worldPosition}
      name={`vehicle-${badgeTag}`}
    >
      {/* Oriented vehicle body */}
      <group
        rotation={[0, vehicle.yawRad, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(vehicle.id);
        }}
      >
        {metric ? (
          <>
            {/* Ground shadow proxy */}
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.025, 0]}>
              <planeGeometry args={[spec.length * 1.04, spec.width * 1.08]} />
              <meshBasicMaterial
                color="#04080f"
                transparent
                opacity={isGhost ? 0.25 : 0.55}
              />
            </mesh>

            {/* Lower chassis */}
            <mesh
              position={[0, bodyCenterY, 0]}
              castShadow={quality.shadows && !isGhost}
              receiveShadow={quality.shadows}
            >
              <boxGeometry args={[spec.length, bodyDepth, spec.width]} />
              <meshStandardMaterial
                color={lowerColor}
                roughness={0.45}
                metalness={0.25}
                wireframe={wireframe}
                transparent={transparent}
                opacity={opacity}
              />
            </mesh>

            {/* Upper cabin / cargo box differentiated by vehicle type */}
            {spec.type === "truck" ? (
              <>
                {/* Front truck cab */}
                <mesh
                  position={[spec.cabinOffset, upperCenterY - 0.12, 0]}
                  castShadow={quality.shadows && !isGhost}
                >
                  <boxGeometry
                    args={[spec.cabinLength, upperHeight * 0.88, spec.cabinWidth]}
                  />
                  <meshStandardMaterial
                    color={bodyColor}
                    roughness={0.4}
                    metalness={0.2}
                    wireframe={wireframe}
                    transparent={transparent}
                    opacity={opacity}
                  />
                </mesh>
                {/* Rear cargo box */}
                <mesh
                  position={[-1.2, spec.bodyHeight + upperHeight * 0.55, 0]}
                  castShadow={quality.shadows && !isGhost}
                >
                  <boxGeometry
                    args={[spec.length - spec.cabinLength - 0.4, upperHeight * 1.1, spec.width * 0.98]}
                  />
                  <meshStandardMaterial
                    color="#c8d4e0"
                    roughness={0.65}
                    metalness={0.12}
                    wireframe={wireframe}
                    transparent={transparent}
                    opacity={opacity}
                  />
                </mesh>
              </>
            ) : spec.type === "pickup" ? (
              <>
                {/* Pickup cab */}
                <mesh
                  position={[spec.cabinOffset, upperCenterY, 0]}
                  castShadow={quality.shadows && !isGhost}
                >
                  <boxGeometry
                    args={[spec.cabinLength, upperHeight, spec.cabinWidth]}
                  />
                  <meshStandardMaterial
                    color={bodyColor}
                    roughness={0.4}
                    metalness={0.2}
                    wireframe={wireframe}
                    transparent={transparent}
                    opacity={opacity}
                  />
                </mesh>
                {/* Open pickup bed rim */}
                <mesh position={[-1.55, spec.bodyHeight + 0.12, 0]}>
                  <boxGeometry args={[2.1, 0.24, spec.width * 0.94]} />
                  <meshStandardMaterial
                    color="#1a2736"
                    roughness={0.8}
                    wireframe={wireframe}
                    transparent={transparent}
                    opacity={opacity}
                  />
                </mesh>
              </>
            ) : (
              /* Sedan, SUV, Hatchback, Van, Bus upper cabin */
              <mesh
                position={[spec.cabinOffset, upperCenterY, 0]}
                castShadow={quality.shadows && !isGhost}
              >
                <boxGeometry
                  args={[spec.cabinLength, upperHeight, spec.cabinWidth]}
                />
                <meshStandardMaterial
                  color={bodyColor}
                  roughness={0.38}
                  metalness={0.22}
                  wireframe={wireframe}
                  transparent={transparent}
                  opacity={opacity}
                />
              </mesh>
            )}

            {/* Windshield indicator at +X front of cabin */}
            <mesh
              position={[
                spec.cabinOffset + spec.cabinLength / 2 + 0.01,
                upperCenterY,
                0,
              ]}
            >
              <boxGeometry
                args={[0.04, upperHeight * 0.68, spec.cabinWidth * 0.88]}
              />
              <meshStandardMaterial
                color="#0c1724"
                roughness={0.15}
                metalness={0.6}
                wireframe={wireframe}
                transparent={transparent}
                opacity={opacity}
              />
            </mesh>

            {/* Headlights (+X front) and taillights (-X rear) */}
            {[-spec.width * 0.34, spec.width * 0.34].map((lz, i) => (
              <group key={i}>
                <mesh position={[spec.length / 2 + 0.01, bodyCenterY + 0.04, lz]}>
                  <boxGeometry args={[0.04, 0.14, 0.28]} />
                  <meshBasicMaterial color="#fef08a" wireframe={wireframe} />
                </mesh>
                <mesh position={[-spec.length / 2 - 0.01, bodyCenterY + 0.04, lz]}>
                  <boxGeometry args={[0.04, 0.14, 0.28]} />
                  <meshBasicMaterial color="#f87171" wireframe={wireframe} />
                </mesh>
              </group>
            ))}

            {/* Wheels */}
            {wheelPositions.map(([wx, wy, wz], idx) => (
              <mesh
                key={idx}
                position={[wx, wy, wz]}
                rotation={[Math.PI / 2, 0, 0]}
              >
                <cylinderGeometry
                  args={[
                    spec.wheelRadius,
                    spec.wheelRadius,
                    spec.wheelWidth,
                    quality.wheelSegments,
                  ]}
                />
                <meshStandardMaterial
                  color="#0f172a"
                  roughness={0.85}
                  wireframe={wireframe}
                  transparent={transparent}
                  opacity={opacity}
                />
              </mesh>
            ))}
          </>
        ) : (
          /* Uncalibrated pixel-space marker */
          <mesh position={[0, 0.45, 0]}>
            <cylinderGeometry args={[0.45, 0.45, 0.9, 12]} />
            <meshStandardMaterial
              color={bodyColor}
              wireframe={wireframe}
              transparent={transparent}
              opacity={opacity}
            />
          </mesh>
        )}

        {/* Linked selection ring */}
        {selected && !isGhost && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.045, 0]}>
            <ringGeometry
              args={[
                metric ? Math.max(spec.length, spec.width) * 0.56 : 0.72,
                metric ? Math.max(spec.length, spec.width) * 0.62 : 0.88,
                32,
              ]}
            />
            <meshBasicMaterial color="#38bdf8" side={THREE.DoubleSide} />
          </mesh>
        )}

        {/* Contact proximity boundary */}
        {showContactBoundary && (
          <Line
            points={contactLoop}
            color={contactAlert ? "#fb7185" : "#fbbf24"}
            lineWidth={contactAlert ? 2.4 : 1.4}
            dashed={!contactAlert}
            dashSize={0.4}
            gapSize={0.25}
          />
        )}
      </group>

      {/* World-space velocity vector (omitted if speed/derivatives unavailable) */}
      {vectorPoints && (
        <group name={`vector-${badgeTag}`}>
          <Line points={vectorPoints} color={bodyColor} lineWidth={2.4} />
          <mesh position={vectorPoints[1]}>
            <sphereGeometry args={[0.14, 8, 8]} />
            <meshBasicMaterial color={bodyColor} />
          </mesh>
        </group>
      )}

      {/* Ground-plane 95% positional uncertainty ellipse (only when finite covariance provided) */}
      {uncertaintyLoop && (
        <Line
          points={uncertaintyLoop}
          color={bodyColor}
          lineWidth={1.8}
          dashed
          dashSize={0.35}
          gapSize={0.2}
        />
      )}

      {/* Floating telemetry / provenance label */}
      {showLabels && (
        <Html portal={labelPortal}
          position={[0, metric ? spec.height + 0.85 : 1.5, 0]}
          center
          distanceFactor={24}
          style={{ pointerEvents: "none" }}
        >
          <div
            style={{
              background: "rgba(8, 18, 34, 0.88)",
              border: `1px solid ${selected ? "#38bdf8" : bodyColor}`,
              color: bodyColor,
              borderRadius: 5,
              padding: "2px 6px",
              fontSize: 10,
              fontFamily: "monospace",
              whiteSpace: "nowrap",
              boxShadow: selected ? "0 0 8px rgba(56,189,248,0.45)" : "none",
            }}
          >
            <strong>{badgeTag}</strong>
            {metric ? ` · ${spec.displayName}` : " · px"}
            {vehicle.hasFiniteSpeed
              ? ` · ${vehicle.speed.toFixed(1)} ${metric ? "m/s" : "px/s"}`
              : " · v=n/a"}
          </div>
        </Html>
      )}
    </group>
  );
}
