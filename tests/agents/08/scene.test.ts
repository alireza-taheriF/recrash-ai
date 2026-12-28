import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  buildTrajectorySegments,
  computeCameraPose,
  computeFrustumCorners,
  computeRulerMeasurement,
  computeSceneCenter,
  computeVehicleTransform,
  roadToWorld,
  worldToRoad,
} from "../../../src/components/scene/transforms";
import {
  checkContactProximity,
  computeFootprintCorners,
  inferVehicleType,
  obbClearance2D,
  VEHICLE_SPECS,
  VEHICLE_TYPES,
} from "../../../src/components/scene/vehicles";
import {
  AdaptiveQualityController,
  disposeObject3D,
  ResourceTracker,
} from "../../../src/components/scene/quality";
import { CAMERA_PRESETS, type CameraPreset } from "../../../src/components/scene/types";
import {
  buildGappedTrackFixture,
  buildMetricFixturePaths,
  buildPixelSpaceFixture,
  CALIBRATED_CAMERA_FIXTURE,
} from "./fixtures";

describe("Agent 08 · Coordinate transforms & pause/seek fidelity", () => {
  it("roadToWorld and worldToRoad form an exact right-handed bijection", () => {
    const samples: [number, number, number][] = [
      [0, 0, 0],
      [12.5, -7.25, 1.8],
      [-24.3, 19.4, 0.0],
    ];
    for (const [X, Y, Z] of samples) {
      const world = roadToWorld(X, Y, Z, [2, -3], 1);
      const back = worldToRoad(world[0], world[1], world[2], [2, -3], 1);
      expect(back[0]).toBeCloseTo(X, 9);
      expect(back[1]).toBeCloseTo(Y, 9);
      expect(back[2]).toBeCloseTo(Z, 9);
    }
  });

  it("matches rendered transforms to canonical path samples across pauses and seeks without mutating observations", () => {
    const { paths } = buildMetricFixturePaths();
    const center = computeSceneCenter(paths, true);

    for (const seekIndex of [0, 5, 10]) {
      const sample1 = paths[0][seekIndex];
      const sample2 = paths[1][seekIndex];
      const snapshot1 = structuredClone(sample1);

      const t1 = computeVehicleTransform(sample1, { metric: true, center });
      const t2 = computeVehicleTransform(sample2, { metric: true, center });

      // Exact round-trip from rendered worldPosition back to canonical road sample
      const back1 = worldToRoad(...t1.worldPosition, center, 1);
      expect(back1[0]).toBeCloseTo(sample1.X, 9);
      expect(back1[1]).toBeCloseTo(sample1.Y, 9);
      expect(t1.yawRad).toBeCloseTo(0, 8); // moving along +X
      expect(t1.speed).toBeCloseTo(10, 6);
      expect(t1.provenance).toBe("estimated-pose");

      const back2 = worldToRoad(...t2.worldPosition, center, 1);
      expect(back2[0]).toBeCloseTo(sample2.X, 9);
      expect(back2[1]).toBeCloseTo(sample2.Y, 9);
      expect(t2.yawRad).toBeCloseTo(Math.PI / 2, 8); // moving along +Y
      expect(t2.vehicleType).toBe("truck");

      // Observations remain strictly immutable
      expect(sample1).toEqual(snapshot1);
    }
  });

  it("omits velocity vectors and marks non-finite derivatives unavailable on isolated samples", () => {
    const { track } = buildGappedTrackFixture();
    const isolated = track.find((p) => Math.abs(p.t - 1.0) < 1e-6)!;
    expect(Number.isNaN(isolated.speed)).toBe(true);

    const transform = computeVehicleTransform(isolated, {
      metric: true,
      center: [0, 0],
    });
    expect(transform.hasFiniteSpeed).toBe(false);
    expect(transform.hasFiniteHeading).toBe(false);
    expect(transform.velocityVectorWorld).toBeNull();
    expect(Number.isNaN(transform.speed)).toBe(true);
    expect(transform.vehicleType).toBe("bus");
  });

  it("preserves pixel-space provenance and never substitutes meters when uncalibrated", () => {
    const { paths } = buildPixelSpaceFixture();
    const center = computeSceneCenter(paths, false);
    const pt = paths[0][1];
    const transform = computeVehicleTransform(pt, { metric: false, center });
    expect(transform.provenance).toBe("pixel-proxy");
    expect(transform.roadPosition[0]).toBeCloseTo(pt.X, 9);
    expect(transform.roadPosition[1]).toBeCloseTo(pt.Y, 9);
  });
});

describe("Agent 08 · Seven dimensioned vehicle types & contact proximity boundaries", () => {
  it("defines positive metric dimensions for all seven vehicle types", () => {
    expect(VEHICLE_TYPES).toHaveLength(7);
    for (const type of VEHICLE_TYPES) {
      const spec = VEHICLE_SPECS[type];
      expect(spec.length).toBeGreaterThan(3.5);
      expect(spec.width).toBeGreaterThan(1.5);
      expect(spec.height).toBeGreaterThan(1.2);
      expect(spec.wheelbase).toBeLessThan(spec.length);
      expect(spec.driverEyeHeight).toBeLessThan(spec.height);
    }
    expect(inferVehicleType("bus")).toBe("bus");
    expect(inferVehicleType("truck")).toBe("truck");
    expect(inferVehicleType("van")).toBe("van");
    expect(inferVehicleType("pickup")).toBe("pickup");
    expect(inferVehicleType("suv")).toBe("suv");
    expect(inferVehicleType("hatchback")).toBe("hatchback");
    expect(inferVehicleType("blue")).toBe("sedan");
    expect(inferVehicleType("blue", "suv")).toBe("suv");
  });

  it("computes OBB proximity boundaries and never marks monocular contact as confirmed", () => {
    const { paths } = buildMetricFixturePaths();
    const farA = computeVehicleTransform(paths[0][0], { metric: true, center: [0, 0] });
    const farB = computeVehicleTransform(paths[1][0], { metric: true, center: [0, 0] });
    const farResult = checkContactProximity(farA, farB, 0.6);
    expect(farResult.withinBoundary).toBe(false);
    expect(farResult.overlapping).toBe(false);
    expect(farResult.confirmed).toBe(false);

    // Near intersection at t = 1.0: V-01 at (0, -1.5), V-02 truck at (1.5, 0)
    const nearA = computeVehicleTransform(paths[0][10], { metric: true, center: [0, 0] });
    const nearB = computeVehicleTransform(paths[1][10], { metric: true, center: [0, 0] });
    const nearResult = checkContactProximity(nearA, nearB, 0.6);
    expect(nearResult.withinBoundary).toBe(true);
    expect(nearResult.confirmed).toBe(false);
    expect(nearResult.label).toContain("contact unconfirmed");

    // Direct SAT check for rotated boxes
    const box1 = computeFootprintCorners(0, 0, 0, 4, 2);
    const box2 = computeFootprintCorners(5, 0, 0, 4, 2);
    expect(obbClearance2D(box1, box2)).toBeCloseTo(1.0, 9);
  });
});

describe("Agent 08 · Eight camera presets, trajectories, frustum & rulers", () => {
  it("computes valid finite poses for all eight camera presets and tracks linked IDs", () => {
    const { paths } = buildMetricFixturePaths();
    const v1 = computeVehicleTransform(paths[0][5], { metric: true, center: [0, 0] });
    const v2 = computeVehicleTransform(paths[1][5], { metric: true, center: [0, 0] });

    expect(CAMERA_PRESETS.map((c) => c.id)).toEqual([
      "orbit",
      "orthographic",
      "source",
      "follow",
      "driver",
      "free",
      "focus",
      "bird",
    ]);

    for (const preset of CAMERA_PRESETS.map((c) => c.id) as CameraPreset[]) {
      const pose = computeCameraPose(preset, {
        center: [0, 0],
        metric: true,
        selected: v1,
        allVehicles: [v1, v2],
        sourceCamera: CALIBRATED_CAMERA_FIXTURE,
      });
      expect(pose.position.every(Number.isFinite)).toBe(true);
      expect(pose.target.every(Number.isFinite)).toBe(true);
      expect(pose.isOrthographic).toBe(preset === "orthographic");
    }

    // Linked ID switching moves focus & follow targets to the selected vehicle
    const focus1 = computeCameraPose("focus", {
      center: [0, 0],
      metric: true,
      selected: v1,
      allVehicles: [v1, v2],
    });
    const focus2 = computeCameraPose("focus", {
      center: [0, 0],
      metric: true,
      selected: v2,
      allVehicles: [v1, v2],
    });
    expect(focus1.target[0]).toBeCloseTo(v1.worldPosition[0], 6);
    expect(focus2.target[0]).toBeCloseTo(v2.worldPosition[0], 6);
    expect(focus1.target[0]).not.toBeCloseTo(focus2.target[0], 2);
  });

  it("breaks trajectory polylines at observation gaps and splits past vs future at canonical time t", () => {
    const { track, gap } = buildGappedTrackFixture();
    const segments = buildTrajectorySegments([track], 0.15, gap, [0, 0], true);
    // Samples: [0.0, 0.1, 0.2] (2 segments) | gap | [1.0] (0 segments) | gap | [2.0, 2.1] (1 segment)
    expect(segments).toHaveLength(3);
    expect(segments[0].isPast).toBe(true); // 0.0 -> 0.1 (<= 0.15)
    expect(segments[1].isPast).toBe(false); // 0.1 -> 0.2 (> 0.15)
    expect(segments[2].isPast).toBe(false); // 2.0 -> 2.1
    for (const seg of segments) {
      expect(seg.tEnd - seg.tStart).toBeLessThanOrEqual(gap);
    }
  });

  it("computes source camera frustum geometry and inter-vehicle / comparison rulers", () => {
    const frustum = computeFrustumCorners(CALIBRATED_CAMERA_FIXTURE, [0, 0], true);
    expect(frustum.nearCornersWorld).toHaveLength(4);
    expect(frustum.farCornersWorld).toHaveLength(4);
    expect(frustum.groundFootprintWorld).toHaveLength(4);
    expect(frustum.provenance).toBe("calibrated");

    const { paths } = buildMetricFixturePaths();
    const v1 = computeVehicleTransform(paths[0][5], { metric: true, center: [0, 0] });
    const v2 = computeVehicleTransform(paths[1][5], { metric: true, center: [0, 0] });
    const pairRuler = computeRulerMeasurement([v1, v2], 1, undefined, true);
    expect(pairRuler).not.toBeNull();
    expect(pairRuler!.kind).toBe("inter-vehicle");
    expect(pairRuler!.unit).toBe("m");
    expect(pairRuler!.distance).toBeCloseTo(
      Math.hypot(
        v1.roadPosition[0] - v2.roadPosition[0],
        v1.roadPosition[1] - v2.roadPosition[1],
      ),
      8,
    );

    const ghostPoint = { ...paths[0][5], X: paths[0][5].X - 3.5 };
    const ghostTransform = computeVehicleTransform(ghostPoint, {
      metric: true,
      center: [0, 0],
      isGhost: true,
    });
    const cmpRuler = computeRulerMeasurement([v1, v2], 1, ghostTransform, true);
    expect(cmpRuler!.kind).toBe("comparison-delta");
    expect(cmpRuler!.distance).toBeCloseTo(3.5, 8);
  });
});

describe("Agent 08 · Resource disposal & adaptive quality profiling", () => {
  it("disposes all geometries, materials, and textures in a Three.js scene subtree without leaks", () => {
    const group = new THREE.Group();
    const tracker = new ResourceTracker();

    const geo1 = tracker.track(new THREE.BoxGeometry(1, 1, 1));
    const geo2 = tracker.track(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 8));
    const tex = tracker.track(new THREE.DataTexture(new Uint8Array(4), 1, 1));
    const mat1 = tracker.track(new THREE.MeshStandardMaterial({ map: tex }));
    const mat2 = tracker.track(new THREE.MeshBasicMaterial({ color: 0xffffff }));

    group.add(new THREE.Mesh(geo1, mat1));
    group.add(new THREE.Mesh(geo2, [mat1, mat2]));

    const counts = disposeObject3D(group);
    expect(counts.geometries).toBe(2);
    expect(counts.materials).toBe(2);
    expect(counts.textures).toBe(1);

    const disposed = tracker.disposeAll();
    expect(disposed).toBe(5);
    expect(tracker.getStats()).toEqual({ active: 0, disposed: 5 });
  });

  it("steps adaptive quality down under sustained slow frames and recovers with hysteresis", () => {
    const ctrl = new AdaptiveQualityController("high", 10, 5);
    expect(ctrl.getTier()).toBe("high");

    // 10 frames at 32ms -> steps down to medium
    for (let i = 0; i < 10; i++) ctrl.recordFrame(32);
    expect(ctrl.getTier()).toBe("medium");

    // Cooldown + 10 frames at 48ms -> steps down to low
    for (let i = 0; i < 15; i++) ctrl.recordFrame(48);
    expect(ctrl.getTier()).toBe("low");

    // Cooldown + 10 fast frames at 10ms -> steps back up to medium
    for (let i = 0; i < 15; i++) ctrl.recordFrame(10);
    expect(ctrl.getTier()).toBe("medium");

    // Cooldown + 10 fast frames at 9ms -> steps back up to high
    for (let i = 0; i < 15; i++) ctrl.recordFrame(9);
    expect(ctrl.getTier()).toBe("high");
  });
});
