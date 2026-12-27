"use client";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { disposeObject3D, type QualityProfile } from "./quality";
import type { RenderMode } from "./types";

type ProceduralEnvironmentProps = {
  showScenery: boolean;
  showGrid: boolean;
  metric: boolean;
  mode: RenderMode;
  quality: QualityProfile;
};

const ROAD_HALF_LENGTH = 36;
const ROAD_WIDTH = 12;
const SIDEWALK_WIDTH = 2.6;
const INTERSECTION_HALF = 6.5;

export function ProceduralEnvironment({
  showScenery,
  showGrid,
  metric,
  mode,
  quality,
}: ProceduralEnvironmentProps) {
  const groupRef = useRef<THREE.Group>(null);
  const wireframe = mode === "wireframe";

  useEffect(() => {
    const group = groupRef.current;
    return () => {
      if (group) disposeObject3D(group);
    };
  }, []);

  const dashedMarks = useMemo(() => {
    const items: number[] = [];
    for (let d = 9; d <= 33; d += 4) {
      items.push(d, -d);
    }
    return items;
  }, []);

  const crosswalkStripes = useMemo(() => [-4.8, -3.6, -2.4, -1.2, 0, 1.2, 2.4, 3.6, 4.8], []);

  const sidewalkQuadrants: [number, number][] = useMemo(
    () => [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ],
    [],
  );

  const barrierOffsets = useMemo(() => [-26, -18, 18, 26], []);

  const gridSize = metric ? 72 : 40;
  const gridDivisions = metric ? 72 : 40;

  return (
    <group ref={groupRef} name="procedural-environment">
      {/* Ground plane base */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.04, 0]}
        receiveShadow={quality.shadows}
      >
        <planeGeometry args={[120, 120]} />
        <meshStandardMaterial
          color="#0e1824"
          roughness={0.96}
          metalness={0.04}
          wireframe={wireframe}
        />
      </mesh>

      {showGrid && (
        <gridHelper
          args={[gridSize, gridDivisions, "#3e7ca8", "#21384f"]}
          position={[0, 0.015, 0]}
        />
      )}

      {showScenery && metric && (
        <group name="illustrative-intersection">
          {/* East-West and North-South asphalt corridors */}
          <mesh
            position={[0, -0.01, 0]}
            receiveShadow={quality.shadows}
          >
            <boxGeometry args={[ROAD_HALF_LENGTH * 2, 0.04, ROAD_WIDTH]} />
            <meshStandardMaterial
              color="#233040"
              roughness={0.9}
              metalness={0.05}
              wireframe={wireframe}
            />
          </mesh>
          <mesh
            position={[0, -0.008, 0]}
            receiveShadow={quality.shadows}
          >
            <boxGeometry args={[ROAD_WIDTH, 0.04, ROAD_HALF_LENGTH * 2]} />
            <meshStandardMaterial
              color="#233040"
              roughness={0.9}
              metalness={0.05}
              wireframe={wireframe}
            />
          </mesh>

          {/* Intersection box subtle surface variation */}
          <mesh position={[0, -0.004, 0]} receiveShadow={quality.shadows}>
            <boxGeometry args={[ROAD_WIDTH + 0.6, 0.04, ROAD_WIDTH + 0.6]} />
            <meshStandardMaterial
              color="#283748"
              roughness={0.88}
              metalness={0.05}
              wireframe={wireframe}
            />
          </mesh>

          {/* Raised sidewalks and curbs in all 4 quadrants */}
          {sidewalkQuadrants.map(([sx, sz], idx) => {
            const legLen = ROAD_HALF_LENGTH - INTERSECTION_HALF;
            const legCenter = INTERSECTION_HALF + legLen / 2;
            const sidewalkOuter = ROAD_WIDTH / 2 + SIDEWALK_WIDTH / 2;
            const curbPos = ROAD_WIDTH / 2 + 0.14;
            return (
              <group key={idx} name={`sidewalk-quadrant-${idx}`}>
                {/* Corner plaza apron */}
                <mesh
                  position={[
                    sx * (INTERSECTION_HALF + SIDEWALK_WIDTH / 2 - 0.5),
                    0.07,
                    sz * (INTERSECTION_HALF + SIDEWALK_WIDTH / 2 - 0.5),
                  ]}
                  receiveShadow={quality.shadows}
                >
                  <boxGeometry args={[SIDEWALK_WIDTH + 1, 0.14, SIDEWALK_WIDTH + 1]} />
                  <meshStandardMaterial
                    color="#4b5e73"
                    roughness={0.92}
                    wireframe={wireframe}
                  />
                </mesh>
                {/* Along X road */}
                <mesh
                  position={[sx * legCenter, 0.07, sz * sidewalkOuter]}
                  receiveShadow={quality.shadows}
                >
                  <boxGeometry args={[legLen, 0.14, SIDEWALK_WIDTH]} />
                  <meshStandardMaterial
                    color="#45586c"
                    roughness={0.92}
                    wireframe={wireframe}
                  />
                </mesh>
                {/* Curb along X road */}
                <mesh position={[sx * legCenter, 0.09, sz * curbPos]}>
                  <boxGeometry args={[legLen, 0.18, 0.24]} />
                  <meshStandardMaterial
                    color="#6b7f95"
                    roughness={0.85}
                    wireframe={wireframe}
                  />
                </mesh>
                {/* Along Z road */}
                <mesh
                  position={[sx * sidewalkOuter, 0.07, sz * legCenter]}
                  receiveShadow={quality.shadows}
                >
                  <boxGeometry args={[SIDEWALK_WIDTH, 0.14, legLen]} />
                  <meshStandardMaterial
                    color="#45586c"
                    roughness={0.92}
                    wireframe={wireframe}
                  />
                </mesh>
                {/* Curb along Z road */}
                <mesh position={[sx * curbPos, 0.09, sz * legCenter]}>
                  <boxGeometry args={[0.24, 0.18, legLen]} />
                  <meshStandardMaterial
                    color="#6b7f95"
                    roughness={0.85}
                    wireframe={wireframe}
                  />
                </mesh>
              </group>
            );
          })}

          {/* Double yellow centerlines + solid white edge lines */}
          {[-1, 1].map((sign) => {
            const len = ROAD_HALF_LENGTH - 7.8;
            const mid = 7.8 + len / 2;
            return (
              <group key={sign}>
                {[-0.14, 0.14].map((off) => (
                  <group key={off}>
                    <mesh position={[sign * mid, 0.02, off]}>
                      <boxGeometry args={[len, 0.01, 0.1]} />
                      <meshBasicMaterial color="#e0ad4f" wireframe={wireframe} />
                    </mesh>
                    <mesh position={[off, 0.02, sign * mid]}>
                      <boxGeometry args={[0.1, 0.01, len]} />
                      <meshBasicMaterial color="#e0ad4f" wireframe={wireframe} />
                    </mesh>
                  </group>
                ))}
                {[-5.65, 5.65].map((edge) => (
                  <group key={edge}>
                    <mesh position={[sign * mid, 0.02, edge]}>
                      <boxGeometry args={[len, 0.01, 0.12]} />
                      <meshBasicMaterial color="#9fb0c2" wireframe={wireframe} />
                    </mesh>
                    <mesh position={[edge, 0.02, sign * mid]}>
                      <boxGeometry args={[0.12, 0.01, len]} />
                      <meshBasicMaterial color="#9fb0c2" wireframe={wireframe} />
                    </mesh>
                  </group>
                ))}
                {/* Stop bars */}
                <mesh position={[sign * 8.4, 0.022, sign * 3]}>
                  <boxGeometry args={[0.42, 0.01, 5.4]} />
                  <meshBasicMaterial color="#cfd9e3" wireframe={wireframe} />
                </mesh>
                <mesh position={[-sign * 3, 0.022, sign * 8.4]}>
                  <boxGeometry args={[5.4, 0.01, 0.42]} />
                  <meshBasicMaterial color="#cfd9e3" wireframe={wireframe} />
                </mesh>
              </group>
            );
          })}

          {/* Dashed white lane dividers */}
          {dashedMarks.map((pos) => (
            <group key={pos}>
              {[-3, 3].map((lane) => (
                <group key={lane}>
                  <mesh position={[pos, 0.02, lane]}>
                    <boxGeometry args={[1.9, 0.01, 0.1]} />
                    <meshBasicMaterial color="#b4c4d4" wireframe={wireframe} />
                  </mesh>
                  <mesh position={[lane, 0.02, pos]}>
                    <boxGeometry args={[0.1, 0.01, 1.9]} />
                    <meshBasicMaterial color="#b4c4d4" wireframe={wireframe} />
                  </mesh>
                </group>
              ))}
            </group>
          ))}

          {/* Zebra crosswalks */}
          {[-7.1, 7.1].map((axisPos) => (
            <group key={axisPos}>
              {crosswalkStripes.map((stripe) => (
                <group key={stripe}>
                  <mesh position={[axisPos, 0.022, stripe]}>
                    <boxGeometry args={[1.6, 0.01, 0.48]} />
                    <meshBasicMaterial color="#8fa1b5" wireframe={wireframe} />
                  </mesh>
                  <mesh position={[stripe, 0.022, axisPos]}>
                    <boxGeometry args={[0.48, 0.01, 1.6]} />
                    <meshBasicMaterial color="#8fa1b5" wireframe={wireframe} />
                  </mesh>
                </group>
              ))}
            </group>
          ))}

          {/* Illustrative traffic signals and concrete barriers (omitted on low quality tier) */}
          {quality.showSignalsAndBarriers && (
            <group name="signals-and-barriers">
              {sidewalkQuadrants.map(([sx, sz], idx) => (
                <group
                  key={idx}
                  position={[sx * 7.2, 0.14, sz * 7.2]}
                  name={`traffic-signal-${idx}`}
                >
                  {/* Vertical mast */}
                  <mesh position={[0, 2.7, 0]}>
                    <cylinderGeometry args={[0.1, 0.13, 5.4, 8]} />
                    <meshStandardMaterial
                      color="#64748b"
                      metalness={0.5}
                      roughness={0.4}
                      wireframe={wireframe}
                    />
                  </mesh>
                  {/* Cantilevered signal arm */}
                  <mesh
                    position={[-sx * 2.1, 5.1, 0]}
                    rotation={[0, 0, Math.PI / 2]}
                  >
                    <cylinderGeometry args={[0.065, 0.08, 4.2, 8]} />
                    <meshStandardMaterial
                      color="#64748b"
                      metalness={0.5}
                      roughness={0.4}
                      wireframe={wireframe}
                    />
                  </mesh>
                  {/* Signal housing */}
                  <mesh position={[-sx * 3.2, 4.75, 0]}>
                    <boxGeometry args={[0.36, 0.92, 0.34]} />
                    <meshStandardMaterial
                      color="#1e293b"
                      roughness={0.6}
                      wireframe={wireframe}
                    />
                  </mesh>
                  {/* Neutral illustrative lenses (no inferred traffic phase) */}
                  {[0.24, 0, -0.24].map((ly, li) => (
                    <mesh
                      key={li}
                      position={[-sx * 3.2, 4.75 + ly, sz > 0 ? -0.18 : 0.18]}
                    >
                      <sphereGeometry args={[0.08, 8, 8]} />
                      <meshBasicMaterial
                        color={li === 0 ? "#66282e" : li === 1 ? "#6b5526" : "#1f5946"}
                        wireframe={wireframe}
                      />
                    </mesh>
                  ))}
                </group>
              ))}

              {/* Concrete Jersey barriers along outer shoulders */}
              {barrierOffsets.map((offset) => (
                <group key={offset}>
                  {[-8.85, 8.85].map((side) => (
                    <group key={side}>
                      <mesh position={[offset, 0.48, side]}>
                        <boxGeometry args={[4.4, 0.82, 0.45]} />
                        <meshStandardMaterial
                          color="#6c7b8c"
                          roughness={0.9}
                          wireframe={wireframe}
                        />
                      </mesh>
                      <mesh position={[side, 0.48, offset]}>
                        <boxGeometry args={[0.45, 0.82, 4.4]} />
                        <meshStandardMaterial
                          color="#6c7b8c"
                          roughness={0.9}
                          wireframe={wireframe}
                        />
                      </mesh>
                    </group>
                  ))}
                </group>
              ))}
            </group>
          )}
        </group>
      )}
    </group>
  );
}
