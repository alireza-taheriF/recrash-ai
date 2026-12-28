"use client";
import React, {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  CAMERA_PRESETS,
  RENDER_MODES,
  type CameraPreset,
  type OverlayFlags,
  type QualityTier,
  type RendererBackend,
  type RenderMode,
  type SceneProps,
  type VehicleType,
} from "./components/scene/types";
import {
  buildTrajectorySegments,
  computeCameraPose,
  computeFrustumCorners,
  computeRulerMeasurement,
  computeSceneCenter,
  computeVehicleTransform,
  defaultSourceCamera,
} from "./components/scene/transforms";
import {
  checkContactProximity,
  VEHICLE_SPECS,
  VEHICLE_TYPES,
} from "./components/scene/vehicles";
import { detectWebGLSupport } from "./components/scene/quality";
import { SoftwareScene } from "./components/scene/SoftwareScene";
import styles from "./components/scene/scene.module.css";

const LazyThreeSceneCanvas = lazy(
  () => import("./components/scene/ThreeSceneCanvas"),
);

export const color = (id: number) =>
  ["#26d9ff", "#ff674d", "#faca46", "#b698ff"][(id - 1) % 4];

export type {
  CameraPreset,
  OverlayFlags,
  QualityTier,
  RendererBackend,
  RenderMode,
  SceneDiagnostics,
  SceneProps,
  SourceCameraSpec,
  UncertaintyEnvelope,
  VehicleSpec,
  VehicleTransform,
  VehicleType,
} from "./components/scene/types";

type ErrorBoundaryProps = {
  onError: (reason: string) => void;
  fallback: React.ReactNode;
  children: React.ReactNode;
};

type ErrorBoundaryState = { hasError: boolean };

class SceneErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    this.props.onError(error.message || "WebGL render error");
  }

  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

export function Scene({
  autoOrbit,
  paths,
  current,
  t,
  lines,
  grid,
  synthetic,
  metric,
  choose,
  ghost,
  gap,
  selectedId: externalSelectedId,
  vehicleTypes,
  uncertainty,
  sourceCamera,
  comparisonPaths,
  contactBuffer = 0.6,
  initialCamera = "orbit",
  initialMode = "trajectory",
  preferredBackend,
  onCameraChange,
  onDiagnostics,
}: SceneProps) {
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>(initialCamera);
  const [mode, setMode] = useState<RenderMode>(initialMode);
  const [zoom, setZoom] = useState(1);
  const [internalSelectedId, setInternalSelectedId] = useState<number>(
    externalSelectedId ?? current[0]?.id ?? 1,
  );
  const [localVehicleTypes, setLocalVehicleTypes] = useState<
    Partial<Record<number, VehicleType>>
  >({});
  const [extraOverlays, setExtraOverlays] = useState({
    vectors: true,
    labels: true,
    frustum: false,
    rulers: false,
    contactBoundaries: false,
  });

  const [webglCapable, setWebglCapable] = useState<boolean>(false);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [userBackend, setUserBackend] = useState<RendererBackend | null>(
    preferredBackend ?? null,
  );
  const [qualityTier, setQualityTier] = useState<QualityTier>("high");
  const [avgFrameMs, setAvgFrameMs] = useState<number>(16.67);

  useEffect(() => {
    const probe = detectWebGLSupport();
    setWebglCapable(probe.supported);
    if (!probe.supported && probe.reason) {
      setFallbackReason(probe.reason);
    }
  }, []);

  const activeSelectedId = externalSelectedId ?? internalSelectedId;

  const handleSelect = useCallback(
    (id: number) => {
      setInternalSelectedId(id);
      choose(id);
    },
    [choose],
  );

  const handleCameraChange = useCallback(
    (next: CameraPreset) => {
      setCameraPreset(next);
      onCameraChange?.(next);
    },
    [onCameraChange],
  );

  const center = useMemo(
    () => computeSceneCenter(paths, synthetic),
    [paths, synthetic],
  );

  const effectiveVehicleTypes = useMemo(
    () => ({ ...vehicleTypes, ...localVehicleTypes }),
    [vehicleTypes, localVehicleTypes],
  );

  const vehicles = useMemo(
    () =>
      current.map((pt) =>
        computeVehicleTransform(pt, {
          metric,
          center,
          vehicleType: effectiveVehicleTypes[pt.id],
          isGhost: false,
        }),
      ),
    [current, metric, center, effectiveVehicleTypes],
  );

  const ghostVehicle = useMemo(
    () =>
      ghost
        ? computeVehicleTransform(ghost, {
            metric,
            center,
            vehicleType: effectiveVehicleTypes[ghost.id],
            isGhost: true,
          })
        : undefined,
    [ghost, metric, center, effectiveVehicleTypes],
  );

  const segments = useMemo(
    () => buildTrajectorySegments(paths, t, gap, center, metric),
    [paths, t, gap, center, metric],
  );

  const comparisonSegments = useMemo(
    () =>
      comparisonPaths && comparisonPaths.length > 0
        ? buildTrajectorySegments(comparisonPaths, t, gap, center, metric)
        : [],
    [comparisonPaths, t, gap, center, metric],
  );

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === activeSelectedId) ?? vehicles[0],
    [vehicles, activeSelectedId],
  );

  const resolvedSourceCamera = useMemo(
    () => sourceCamera ?? defaultSourceCamera(center, metric),
    [sourceCamera, center, metric],
  );

  const cameraPose = useMemo(
    () =>
      computeCameraPose(cameraPreset, {
        center,
        metric,
        selected: selectedVehicle,
        allVehicles: vehicles,
        sourceCamera: resolvedSourceCamera,
        zoom,
      }),
    [
      cameraPreset,
      center,
      metric,
      selectedVehicle,
      vehicles,
      resolvedSourceCamera,
      zoom,
    ],
  );

  const frustum = useMemo(
    () => computeFrustumCorners(resolvedSourceCamera, center, metric),
    [resolvedSourceCamera, center, metric],
  );

  const ruler = useMemo(
    () => computeRulerMeasurement(vehicles, activeSelectedId, ghostVehicle, metric),
    [vehicles, activeSelectedId, ghostVehicle, metric],
  );

  const proximityAlerts = useMemo(() => {
    const alertIds = new Set<number>();
    let closestLabel: string | null = null;
    for (let i = 0; i < vehicles.length; i++) {
      for (let j = i + 1; j < vehicles.length; j++) {
        const res = checkContactProximity(
          vehicles[i],
          vehicles[j],
          metric ? contactBuffer : contactBuffer * 20,
        );
        if (res.withinBoundary) {
          alertIds.add(res.idA);
          alertIds.add(res.idB);
          closestLabel = res.label;
        }
      }
    }
    return { alertIds, closestLabel };
  }, [vehicles, metric, contactBuffer]);

  const overlays: OverlayFlags = useMemo(
    () => ({
      grid,
      trajectories: lines || mode === "trajectory",
      vectors: extraOverlays.vectors,
      labels: extraOverlays.labels,
      frustum: extraOverlays.frustum || cameraPreset === "source",
      rulers: extraOverlays.rulers || mode === "comparison",
      contactBoundaries: extraOverlays.contactBoundaries,
      scenery: synthetic,
    }),
    [grid, lines, mode, extraOverlays, cameraPreset, synthetic],
  );

  const activeBackend: RendererBackend =
    userBackend === "software" || !webglCapable || fallbackReason
      ? "software"
      : "webgl";

  useEffect(() => {
    onDiagnostics?.({
      backend: activeBackend,
      quality: qualityTier,
      avgFrameMs,
      activeResources: 0,
      disposedResources: 0,
      camera: cameraPreset,
      mode,
    });
  }, [
    onDiagnostics,
    activeBackend,
    qualityTier,
    avgFrameMs,
    cameraPreset,
    mode,
  ]);

  const hasUncertaintyData = useMemo(
    () =>
      Boolean(
        uncertainty &&
          Object.values(uncertainty).some(
            (u) =>
              u &&
              u.provenance !== "unavailable" &&
              Number.isFinite(u.sigmaX) &&
              Number.isFinite(u.sigmaY) &&
              u.sigmaX > 0 &&
              u.sigmaY > 0,
          ),
      ),
    [uncertainty],
  );

  const softwareElement = (
    <SoftwareScene
      vehicles={vehicles}
      ghostVehicle={ghostVehicle}
      segments={segments}
      comparisonSegments={comparisonSegments}
      cameraPreset={cameraPreset}
      mode={mode}
      overlays={overlays}
      metric={metric}
      selectedId={activeSelectedId}
      zoom={zoom}
      contactAlertIds={proximityAlerts.alertIds}
      uncertainty={uncertainty}
      frustum={frustum}
      ruler={ruler}
      onSelect={handleSelect}
      colorFn={color}
    />
  );

  const activeVehicleType: VehicleType =
    selectedVehicle?.vehicleType ?? "sedan";

  return (
    <div
      className={`scene ${styles.viewport}`}
      data-scene-backend={activeBackend}
      data-scene-time={t}
      data-scene-camera={cameraPreset}
      data-scene-mode={mode}
      data-scene-quality={qualityTier}
    >
      {/* Top scene HUD controls */}
      <div className={styles.toolbar} aria-label="3D scene controls">
        <div className={styles.toolbarGroup}>
          <select
            aria-label="Camera view"
            className={styles.selectControl}
            value={cameraPreset}
            onChange={(e) => handleCameraChange(e.target.value as CameraPreset)}
          >
            {CAMERA_PRESETS.map((cam) => (
              <option key={cam.id} value={cam.id}>
                Cam: {cam.shortLabel}
              </option>
            ))}
          </select>
          <select
            aria-label="Display mode"
            className={styles.selectControl}
            value={mode}
            onChange={(e) => setMode(e.target.value as RenderMode)}
          >
            {RENDER_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                Mode: {m.label}
              </option>
            ))}
          </select>
          {selectedVehicle && metric && (
            <select
              aria-label="Vehicle proxy type"
              className={styles.selectControl}
              value={activeVehicleType}
              onChange={(e) =>
                setLocalVehicleTypes((prev) => ({
                  ...prev,
                  [selectedVehicle.id]: e.target.value as VehicleType,
                }))
              }
            >
              {VEHICLE_TYPES.map((vt) => (
                <option key={vt} value={vt}>
                  V-{String(selectedVehicle.id).padStart(2, "0")}:{" "}
                  {VEHICLE_SPECS[vt].displayName}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className={styles.toolbarGroup}>
          {(
            [
              ["vectors", "Vec"],
              ["labels", "Lbl"],
              ["frustum", "Frustum"],
              ["rulers", "Ruler"],
              ["contactBoundaries", "Bounds"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`${styles.chipBtn} ${
                extraOverlays[key] ? styles.chipActive : ""
              }`}
              onClick={() =>
                setExtraOverlays((prev) => ({ ...prev, [key]: !prev[key] }))
              }
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className={`${styles.chipBtn} ${
              activeBackend === "webgl" ? styles.chipActive : ""
            }`}
            title={
              fallbackReason
                ? `Software fallback active: ${fallbackReason}`
                : "Toggle WebGL / Software renderer"
            }
            onClick={() =>
              setUserBackend((prev) =>
                (prev ?? activeBackend) === "webgl" ? "software" : "webgl",
              )
            }
          >
            {activeBackend === "webgl" ? `3D · ${qualityTier}` : "SVG"}
          </button>
        </div>
      </div>

      {/* Main viewport canvas (Lazy R3F WebGL with automatic software fallback) */}
      <div className={styles.canvasHost}>
        {activeBackend === "webgl" ? (
          <SceneErrorBoundary
            fallback={softwareElement}
            onError={(reason) => setFallbackReason(reason)}
          >
            <Suspense fallback={softwareElement}>
              <LazyThreeSceneCanvas
                autoOrbit={autoOrbit}
                vehicles={vehicles}
                ghostVehicle={ghostVehicle}
                segments={segments}
                comparisonSegments={comparisonSegments}
                cameraPose={cameraPose}
                cameraPreset={cameraPreset}
                mode={mode}
                overlays={overlays}
                metric={metric}
                selectedId={activeSelectedId}
                contactAlertIds={proximityAlerts.alertIds}
                uncertainty={uncertainty}
                frustum={frustum}
                ruler={ruler}
                qualityTier={qualityTier}
                onQualityTierChange={setQualityTier}
                onFrameStats={setAvgFrameMs}
                onSelect={handleSelect}
                onContextLost={(reason) => setFallbackReason(reason)}
                colorFn={color}
              />
            </Suspense>
          </SceneErrorBoundary>
        ) : (
          softwareElement
        )}
      </div>

      {/* Zoom & quick orthographic toggle */}
      <div className={styles.zoomStack}>
        <button
          type="button"
          className={styles.zoomBtn}
          aria-label="Zoom in"
          onClick={() => setZoom((z) => Math.min(4, z * 1.25))}
        >
          +
        </button>
        <button
          type="button"
          className={styles.zoomBtn}
          aria-label="Zoom out"
          onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))}
        >
          −
        </button>
        <button
          type="button"
          className={styles.zoomBtn}
          aria-label="Toggle orthographic view"
          onClick={() =>
            handleCameraChange(
              cameraPreset === "orthographic" ? "orbit" : "orthographic",
            )
          }
        >
          ⊞
        </button>
      </div>

      {/* Provenance & status footer */}
      <div className={styles.statusBar}>
        <span className={styles.provenanceBadge}>
          {synthetic
            ? "Illustrative scenery · Estimated poses (m)"
            : metric
              ? "Road plane · Estimated poses (m)"
              : "Pixel space · Uncalibrated proxies"}
          {ghost ? " · SIM counterfactual" : ""}
        </span>

        {overlays.contactBoundaries && proximityAlerts.closestLabel && (
          <span className={styles.alertBadge}>
            {proximityAlerts.closestLabel}
          </span>
        )}

        {mode === "uncertainty" && !hasUncertaintyData && (
          <span className={styles.uncertaintyNote}>
            Positional covariance unavailable
          </span>
        )}
      </div>
    </div>
  );
}
