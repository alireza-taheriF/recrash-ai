"use client";
import { useMemo } from "react";
import { Html, Line } from "@react-three/drei";
import type {
  FrustumGeometryData,
  RulerMeasurement,
  TrajectorySegment,
} from "./types";

type SceneOverlays3DProps = {
  segments: TrajectorySegment[];
  comparisonSegments: TrajectorySegment[];
  showTrajectories: boolean;
  showFrustum: boolean;
  showRulers: boolean;
  showLabels: boolean;
  labelPortal: React.RefObject<HTMLDivElement>;
  metric: boolean;
  frustum: FrustumGeometryData | null;
  ruler: RulerMeasurement | null;
  colorFn: (id: number) => string;
};

export function SceneOverlays3D({
  segments,
  comparisonSegments,
  showTrajectories,
  showFrustum,
  showRulers,
  showLabels,
  labelPortal,
  metric,
  frustum,
  ruler,
  colorFn,
}: SceneOverlays3DProps) {
  const scaleBar = useMemo(() => {
    const lengthWorld = metric ? 10 : 5;
    const label = metric ? "10 m scale" : "100 px scale";
    const start: [number, number, number] = [-lengthWorld / 2, 0.08, 11.5];
    const end: [number, number, number] = [lengthWorld / 2, 0.08, 11.5];
    return { start, end, label };
  }, [metric]);

  return (
    <group name="scene-overlays-3d">
      {/* Observed trajectory segments (gaps > gap are never bridged) */}
      {showTrajectories &&
        segments.map((seg, idx) => (
          <Line
            key={`seg-${seg.id}-${seg.tStart}-${idx}`}
            points={[seg.startWorld, seg.endWorld]}
            color={colorFn(seg.id)}
            lineWidth={seg.isPast ? 2.6 : 1.4}
            dashed={!seg.isPast}
            dashSize={0.5}
            gapSize={0.35}
          />
        ))}

      {/* Comparison / counterfactual trajectory segments */}
      {showTrajectories &&
        comparisonSegments.map((seg, idx) => (
          <Line
            key={`cmp-${seg.id}-${seg.tStart}-${idx}`}
            points={[seg.startWorld, seg.endWorld]}
            color="#c198ff"
            lineWidth={2}
            dashed
            dashSize={0.4}
            gapSize={0.25}
          />
        ))}

      {/* Source camera frustum wireframe + ground footprint */}
      {showFrustum && frustum && (
        <group name="camera-frustum">
          {/* Apex marker */}
          <mesh position={frustum.apexWorld}>
            <sphereGeometry args={[0.28, 10, 10]} />
            <meshBasicMaterial color="#38bdf8" />
          </mesh>
          {/* Near plane loop */}
          <Line
            points={[...frustum.nearCornersWorld, frustum.nearCornersWorld[0]]}
            color="#38bdf8"
            lineWidth={1.2}
          />
          {/* Far plane loop */}
          <Line
            points={[...frustum.farCornersWorld, frustum.farCornersWorld[0]]}
            color="#38bdf8"
            lineWidth={1.1}
            dashed
            dashSize={0.6}
            gapSize={0.4}
          />
          {/* Corner rays */}
          {frustum.farCornersWorld.map((corner, i) => (
            <Line
              key={`ray-${i}`}
              points={[frustum.apexWorld, corner]}
              color="#38bdf8"
              lineWidth={1}
              dashed
              dashSize={0.5}
              gapSize={0.35}
            />
          ))}
          {/* Ground footprint */}
          <Line
            points={[
              ...frustum.groundFootprintWorld,
              frustum.groundFootprintWorld[0],
            ]}
            color="#0ea5e9"
            lineWidth={1.6}
          />
          {showLabels && (
            <Html portal={labelPortal}
              position={[
                frustum.apexWorld[0],
                frustum.apexWorld[1] + 0.9,
                frustum.apexWorld[2],
              ]}
              center
              style={{ pointerEvents: "none" }}
            >
              <div
                style={{
                  background: "rgba(8, 18, 34, 0.88)",
                  border: "1px solid #38bdf8",
                  color: "#7dd3fc",
                  borderRadius: 4,
                  padding: "2px 5px",
                  fontSize: 9,
                  fontFamily: "monospace",
                  whiteSpace: "nowrap",
                }}
              >
                {frustum.provenance === "calibrated"
                  ? "CAM · calibrated"
                  : "CAM · illustrative"}
              </div>
            </Html>
          )}
        </group>
      )}

      {/* Metric/pixel scale ruler + active separation ruler */}
      {showRulers && (
        <group name="scene-rulers">
          <Line
            points={[scaleBar.start, scaleBar.end]}
            color="#34d399"
            lineWidth={2.2}
          />
          <Line
            points={[
              [scaleBar.start[0], 0.08, scaleBar.start[2] - 0.35],
              [scaleBar.start[0], 0.08, scaleBar.start[2] + 0.35],
            ]}
            color="#34d399"
            lineWidth={2}
          />
          <Line
            points={[
              [scaleBar.end[0], 0.08, scaleBar.end[2] - 0.35],
              [scaleBar.end[0], 0.08, scaleBar.end[2] + 0.35],
            ]}
            color="#34d399"
            lineWidth={2}
          />
          {showLabels && (
            <Html portal={labelPortal}
              position={[0, 0.45, scaleBar.start[2]]}
              center
              style={{ pointerEvents: "none" }}
            >
              <div
                style={{
                  background: "rgba(8, 18, 34, 0.88)",
                  border: "1px solid #34d399",
                  color: "#6ee7b7",
                  borderRadius: 4,
                  padding: "1px 5px",
                  fontSize: 9,
                  fontFamily: "monospace",
                  whiteSpace: "nowrap",
                }}
              >
                {scaleBar.label}
              </div>
            </Html>
          )}

          {ruler && (
            <group name="active-separation-ruler">
              <Line
                points={[ruler.fromWorld, ruler.toWorld]}
                color={ruler.kind === "comparison-delta" ? "#c198ff" : "#34d399"}
                lineWidth={2}
                dashed
                dashSize={0.35}
                gapSize={0.2}
              />
              {showLabels && (
                <Html portal={labelPortal}
                  position={[
                    (ruler.fromWorld[0] + ruler.toWorld[0]) / 2,
                    Math.max(ruler.fromWorld[1], ruler.toWorld[1]) + 0.65,
                    (ruler.fromWorld[2] + ruler.toWorld[2]) / 2,
                  ]}
                  center
                  style={{ pointerEvents: "none" }}
                >
                  <div
                    style={{
                      background: "rgba(8, 18, 34, 0.9)",
                      border:
                        ruler.kind === "comparison-delta"
                          ? "1px solid #c198ff"
                          : "1px solid #34d399",
                      color:
                        ruler.kind === "comparison-delta"
                          ? "#e9d5ff"
                          : "#6ee7b7",
                      borderRadius: 4,
                      padding: "2px 6px",
                      fontSize: 10,
                      fontFamily: "monospace",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {ruler.fromLabel} ↔ {ruler.toLabel}:{" "}
                    {ruler.distance.toFixed(2)} {ruler.unit}
                  </div>
                </Html>
              )}
            </group>
          )}
        </group>
      )}
    </group>
  );
}
