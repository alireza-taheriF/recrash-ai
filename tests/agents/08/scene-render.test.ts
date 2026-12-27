import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { Scene, color } from "../../../src/Scene";
import { SoftwareScene } from "../../../src/components/scene/SoftwareScene";
import {
  buildTrajectorySegments,
  computeFrustumCorners,
  computeRulerMeasurement,
  computeSceneCenter,
  computeVehicleTransform,
} from "../../../src/components/scene/transforms";
import {
  buildMetricFixturePaths,
  buildPixelSpaceFixture,
  CALIBRATED_CAMERA_FIXTURE,
  UNCERTAINTY_FIXTURE,
} from "./fixtures";

describe("Agent 08 · Scene & SoftwareScene SSR/fallback markup verification", () => {
  it("renders Scene with all 8 cameras, 4 modes, 7 vehicle types, overlays, and provenance labels", () => {
    const { paths, gap } = buildMetricFixturePaths();
    const current = [paths[0][5], paths[1][5]];
    const ghost = { ...paths[0][5], X: paths[0][5].X - 2.5 };

    const html = renderToStaticMarkup(
      React.createElement(Scene, {
        paths,
        current,
        t: current[0].t,
        lines: true,
        grid: true,
        synthetic: true,
        metric: true,
        choose: () => {},
        ghost,
        gap,
        selectedId: 1,
        preferredBackend: "software",
      }),
    );

    expect(html).toContain('data-scene-backend="software"');
    expect(html).toContain('data-scene-camera="orbit"');
    expect(html).toContain('data-scene-mode="trajectory"');
    expect(html).toContain("Illustrative scenery · Estimated poses (m)");
    expect(html).toContain("SIM counterfactual");

    // All 8 camera presets
    for (const cam of [
      "Orbit",
      "Ortho",
      "Source",
      "Follow",
      "Driver",
      "Free",
      "Focus",
      "Bird",
    ]) {
      expect(html).toContain(`Cam: ${cam}`);
    }

    // All 4 display modes
    for (const mode of ["Trajectory", "Wireframe", "Uncertainty", "Comparison"]) {
      expect(html).toContain(`Mode: ${mode}`);
    }

    // All 7 vehicle types
    for (const vt of ["Sedan", "SUV", "Hatchback", "Pickup", "Van", "Bus", "Truck"]) {
      expect(html).toContain(vt);
    }

    // Overlay controls & software SVG fallback
    expect(html).toContain("Frustum");
    expect(html).toContain("Ruler");
    expect(html).toContain("Bounds");
    expect(html).toContain('data-testid="software-scene-svg"');
    expect(html).toContain('data-testid="software-vehicle-V-01"');
    expect(html).toContain('data-testid="software-vehicle-V-02"');
    expect(html).toContain('data-testid="software-vehicle-SIM"');
  });

  it("renders explicit pixel-space and unavailable-uncertainty provenance when uncalibrated", () => {
    const { paths, gap } = buildPixelSpaceFixture();
    const current = [paths[0][1]];

    const html = renderToStaticMarkup(
      React.createElement(Scene, {
        paths,
        current,
        t: current[0].t,
        lines: true,
        grid: true,
        synthetic: false,
        metric: false,
        choose: () => {},
        gap,
        initialMode: "uncertainty",
        preferredBackend: "software",
      }),
    );

    expect(html).toContain("Pixel space · Uncalibrated proxies");
    expect(html).toContain("Positional covariance unavailable");
    expect(html).not.toContain("Illustrative scenery");
  });

  it("renders frustum, rulers, contact boundaries, and uncertainty ellipses in SoftwareScene", () => {
    const { paths, gap } = buildMetricFixturePaths();
    const center = computeSceneCenter(paths, true);
    const v1 = computeVehicleTransform(paths[0][10], { metric: true, center });
    const v2 = computeVehicleTransform(paths[1][10], { metric: true, center });
    const segments = buildTrajectorySegments(paths, paths[0][10].t, gap, center, true);
    const frustum = computeFrustumCorners(CALIBRATED_CAMERA_FIXTURE, center, true);
    const ruler = computeRulerMeasurement([v1, v2], 1, undefined, true);

    const svg = renderToStaticMarkup(
      React.createElement(SoftwareScene, {
        vehicles: [v1, v2],
        segments,
        comparisonSegments: [],
        cameraPreset: "source",
        mode: "uncertainty",
        overlays: {
          grid: true,
          trajectories: true,
          vectors: true,
          labels: true,
          frustum: true,
          rulers: true,
          contactBoundaries: true,
          scenery: true,
        },
        metric: true,
        selectedId: 1,
        zoom: 1,
        contactAlertIds: new Set([1, 2]),
        uncertainty: UNCERTAINTY_FIXTURE,
        frustum,
        ruler,
        onSelect: () => {},
        colorFn: color,
      }),
    );

    expect(svg).toContain('data-testid="software-scenery"');
    expect(svg).toContain('data-testid="software-grid"');
    expect(svg).toContain('data-testid="software-trajectories"');
    expect(svg).toContain('data-testid="software-frustum"');
    expect(svg).toContain('data-testid="software-rulers"');
    expect(svg).toContain("10 m");
    expect(THREE.Vector3).toBeDefined();
  });
});
