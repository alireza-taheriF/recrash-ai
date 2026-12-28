"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  OrbitControls,
  OrthographicCamera,
  PerspectiveCamera,
} from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import { ProceduralEnvironment } from "./ProceduralEnvironment";
import { VehicleMesh } from "./VehicleMesh";
import { SceneOverlays3D } from "./SceneOverlays3D";
import {
  AdaptiveQualityController,
  QUALITY_PROFILES,
  type QualityProfile,
} from "./quality";
import type {
  CameraPose,
  CameraPreset,
  FrustumGeometryData,
  OverlayFlags,
  QualityTier,
  RenderMode,
  RulerMeasurement,
  TrajectorySegment,
  UncertaintyEnvelope,
  VehicleTransform,
} from "./types";

export type ThreeSceneCanvasProps = {
  autoOrbit?:boolean;
  vehicles: VehicleTransform[];
  ghostVehicle?: VehicleTransform;
  segments: TrajectorySegment[];
  comparisonSegments: TrajectorySegment[];
  cameraPose: CameraPose;
  cameraPreset: CameraPreset;
  mode: RenderMode;
  overlays: OverlayFlags;
  metric: boolean;
  selectedId: number;
  contactAlertIds: Set<number>;
  uncertainty?: Partial<Record<number, UncertaintyEnvelope>>;
  frustum: FrustumGeometryData | null;
  ruler: RulerMeasurement | null;
  qualityTier: QualityTier;
  onQualityTierChange: (tier: QualityTier) => void;
  onFrameStats: (avgFrameMs: number) => void;
  onSelect: (id: number) => void;
  onContextLost: (reason: string) => void;
  colorFn: (id: number) => string;
};

function CameraRig({
  autoOrbit,
  pose,
  preset,
}: {
  pose: CameraPose;
  autoOrbit?:boolean;
  preset: CameraPreset;
}) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera } = useThree();
  const keysRef = useRef<Set<string>>(new Set());

  // Sync camera position and target when preset or tracked pose changes
  useEffect(() => {
    camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
    camera.up.set(pose.up[0], pose.up[1], pose.up[2]);
    camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
    if (camera instanceof THREE.OrthographicCamera) {
      camera.zoom = pose.orthoZoom;
      camera.updateProjectionMatrix();
    } else if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
    if (controlsRef.current) {
      controlsRef.current.target.set(
        pose.target[0],
        pose.target[1],
        pose.target[2],
      );
      controlsRef.current.update();
    }
  }, [
    camera,
    preset,
    pose.isOrthographic,
    pose.position[0],
    pose.position[1],
    pose.position[2],
    pose.target[0],
    pose.target[1],
    pose.target[2],
    pose.fov,
    pose.orthoZoom,
  ]);

  // WASD / Arrow free-roam navigation when preset === "free"
  useEffect(() => {
    if (preset !== "free") {
      keysRef.current.clear();
      return;
    }
    const down = (e: KeyboardEvent) => {
      if (["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE"].includes(e.code)) {
        keysRef.current.add(e.code);
      }
    };
    const up = (e: KeyboardEvent) => keysRef.current.delete(e.code);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      keysRef.current.clear();
    };
  }, [preset]);

  useFrame((_, delta) => {
    if (preset !== "free" || keysRef.current.size === 0) return;
    const speed = 14 * Math.min(0.1, delta);
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    const right = new THREE.Vector3()
      .crossVectors(forward, camera.up)
      .normalize();
    const move = new THREE.Vector3();
    if (keysRef.current.has("KeyW")) move.addScaledVector(forward, speed);
    if (keysRef.current.has("KeyS")) move.addScaledVector(forward, -speed);
    if (keysRef.current.has("KeyD")) move.addScaledVector(right, speed);
    if (keysRef.current.has("KeyA")) move.addScaledVector(right, -speed);
    if (keysRef.current.has("KeyE")) move.y += speed;
    if (keysRef.current.has("KeyQ")) move.y -= speed;
    camera.position.add(move);
    if (controlsRef.current) {
      controlsRef.current.target.add(move);
      controlsRef.current.update();
    }
  });

  const enableOrbit =
    preset === "orbit" ||
    preset === "orthographic" ||
    preset === "free" ||
    preset === "focus" ||
    preset === "bird";

  return (
    <>
      {pose.isOrthographic ? (
        <OrthographicCamera
          makeDefault
          position={pose.position}
          zoom={pose.orthoZoom}
          near={pose.near}
          far={pose.far}
        />
      ) : (
        <PerspectiveCamera
          makeDefault
          position={pose.position}
          fov={pose.fov}
          near={pose.near}
          far={pose.far}
        />
      )}
      {enableOrbit && (
        <OrbitControls
          autoRotate={!!autoOrbit} autoRotateSpeed={4}
          ref={controlsRef}
          makeDefault
          enableDamping
          dampingFactor={0.08}
          enableRotate={preset !== "orthographic"}
          maxPolarAngle={preset === "orthographic" ? 0.01 : Math.PI / 2 - 0.03}
          minDistance={2}
          maxDistance={120}
        />
      )}
    </>
  );
}

function AdaptiveQualityProbe({
  controller,
  onTierChange,
  onFrameStats,
}: {
  controller: AdaptiveQualityController;
  onTierChange: (tier: QualityTier) => void;
  onFrameStats: (avgFrameMs: number) => void;
}) {
  const frameCounter = useRef(0);
  useFrame((_, delta) => {
    if (delta > 0.25) return; // Exclude long idle gaps between demand frames.
    const prev = controller.getTier();
    const next = controller.recordFrame(delta * 1000);
    if (next !== prev) {
      onTierChange(next);
    }
    frameCounter.current++;
    if (frameCounter.current % 30 === 0) {
      onFrameStats(controller.getAverageFrameMs());
    }
  });
  return null;
}

export default function ThreeSceneCanvas(props: ThreeSceneCanvasProps) {
  const {
    vehicles,
    ghostVehicle,
    segments,
    comparisonSegments,
    cameraPose,
    cameraPreset,
    mode,
    overlays,
    metric,
    selectedId,
    contactAlertIds,
    uncertainty,
    frustum,
    ruler,
    qualityTier,
    onQualityTierChange,
    onFrameStats,
    onSelect,
    onContextLost,
    colorFn,
  } = props;

  const [controller] = useState(
    () => new AdaptiveQualityController(qualityTier),
  );
  useEffect(() => {
    if (controller.getTier() !== qualityTier) {
      controller.setTier(qualityTier);
    }
  }, [controller, qualityTier]);

  const quality: QualityProfile = QUALITY_PROFILES[qualityTier];

  const allRenderVehicles = useMemo(
    () => (ghostVehicle ? [...vehicles, ghostVehicle] : vehicles),
    [vehicles, ghostVehicle],
  );

  const labelPortal = useRef<HTMLDivElement>(null!);
  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <div
        ref={labelPortal}
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          zIndex: 1,
        }}
      />
      <Canvas
        frameloop={props.autoOrbit || cameraPreset === "free" ? "always" : "demand"}
        dpr={quality.dpr}
        shadows={quality.shadows}
        gl={{
          antialias: quality.antialias,
          powerPreference: "high-performance",
          preserveDrawingBuffer: false,
        }}
        onCreated={({ gl }) => {
          const dom = gl.domElement;
          const handleLost = (e: Event) => {
            e.preventDefault();
            onContextLost("WebGL context lost");
          };
          dom.addEventListener("webglcontextlost", handleLost, false);
        }}
        style={{ width: "100%", height: "100%", display: "block" }}
      >
        <color attach="background" args={["#0e1926"]} />
        <ambientLight intensity={0.75} />
        <hemisphereLight args={["#93c5fd", "#1e293b", 0.55]} />
        <directionalLight
          position={[24, 34, 18]}
          intensity={1.15}
          castShadow={quality.shadows}
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
        />

        <CameraRig autoOrbit={props.autoOrbit} pose={cameraPose} preset={cameraPreset} />
        <AdaptiveQualityProbe
          controller={controller}
          onTierChange={onQualityTierChange}
          onFrameStats={onFrameStats}
        />

        <ProceduralEnvironment
          showScenery={overlays.scenery}
          showGrid={overlays.grid}
          metric={metric}
          mode={mode}
          quality={quality}
        />

        <SceneOverlays3D
          segments={segments}
          comparisonSegments={comparisonSegments}
          showTrajectories={overlays.trajectories}
          showFrustum={overlays.frustum}
          showRulers={overlays.rulers}
          showLabels={overlays.labels}
          labelPortal={labelPortal}
          metric={metric}
          frustum={frustum}
          ruler={ruler}
          colorFn={colorFn}
        />

        {allRenderVehicles.map((vehicle) => (
          <VehicleMesh
            key={`${vehicle.isGhost ? "sim" : "obs"}-${vehicle.id}`}
            vehicle={vehicle}
            accentColor={colorFn(vehicle.id)}
            selected={vehicle.id === selectedId}
            metric={metric}
            mode={mode}
            quality={quality}
            showVectors={overlays.vectors}
            showLabels={overlays.labels}
            labelPortal={labelPortal}
            showContactBoundary={overlays.contactBoundaries}
            contactAlert={contactAlertIds.has(vehicle.id)}
            uncertainty={uncertainty?.[vehicle.id]}
            onSelect={onSelect}
          />
        ))}
      </Canvas>
    </div>
  );
}
