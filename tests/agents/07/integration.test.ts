import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Box, calibrate, path, refs } from "../../../src/core/math";
import {
  CounterfactualOverlaySvg,
  CounterfactualPanel,
} from "../../../src/components/simulation";
import {
  compareScenarios,
  createBaselineScenario,
  createEvidenceSnapshot,
  hashEvidence,
  runCounterfactualScenario,
} from "../../../src/core/simulation";

describe("07 · Integration with calibrated repository fixture (public/run0.json)", () => {
  it("runs counterfactual snapshot, comparison, and UI rendering on public/run0.json without reading truth data", () => {
    const rows: Box[] = JSON.parse(readFileSync("public/run0.json", "utf8"));
    const project = calibrate(refs);
    expect(project).not.toBeNull();

    const gap = 0.155;
    const trackIds = Array.from(new Set(rows.map((r) => r.id)));
    const paths = trackIds.map((id) =>
      path(
        rows.filter((r) => r.id === id),
        project,
        gap,
        true,
      ),
    );

    const evidenceHashBefore = hashEvidence(paths);

    const snapshot = createEvidenceSnapshot({
      paths,
      unit: "m",
      selectedTrackId: trackIds[0],
      selectedTimeSec: 2.0,
      maxInterpolationGapSec: gap,
      durationSec: 6.0,
    });

    const baseScenario = createBaselineScenario(
      snapshot,
      "run0-base",
      "Baseline (μ=0.65, τ=0.8s)",
    );
    const highFriction = createBaselineScenario(
      snapshot,
      "run0-fast",
      "Shorter delay (μ=0.80, τ=0.25s)",
      {
        reactionDelaySec: 0.25,
        frictionMu: 0.8,
      },
    );

    const baseResult = runCounterfactualScenario(snapshot, baseScenario);
    const fastResult = runCounterfactualScenario(snapshot, highFriction);

    expect(baseResult.evidenceIntact).toBe(true);
    expect(fastResult.evidenceIntact).toBe(true);
    expect(hashEvidence(paths)).toBe(evidenceHashBefore);

    expect(baseResult.numericalComparison.absoluteErrorM).toBeLessThan(1e-6);
    expect(fastResult.numericalComparison.absoluteErrorM).toBeLessThan(1e-6);
    expect(fastResult.analytic.totalStopDistanceM).toBeLessThan(
      baseResult.analytic.totalStopDistanceM,
    );

    const cmp = compareScenarios(baseResult, [baseResult, fastResult]);
    expect(cmp).toHaveLength(2);
    expect(cmp[1].deltaStopDistanceM).toBeLessThan(0);

    // Verify SSR rendering of both UI components produces valid SVG & controls.
    const overlayMarkup = renderToStaticMarkup(
      React.createElement(CounterfactualOverlaySvg, {
        snapshot,
        activeResult: baseResult,
        comparisonResults: [fastResult],
        currentTimeSec: 2.5,
      }),
    );
    expect(overlayMarkup).toContain("<svg");
    expect(overlayMarkup).toContain("BRK");
    expect(overlayMarkup).toContain("STOP");
    expect(overlayMarkup).toContain("Counterfactual");

    const panelMarkup = renderToStaticMarkup(
      React.createElement(CounterfactualPanel, {
        paths,
        unit: "m",
        selectedTrackId: trackIds[0],
        currentTimeSec: 2.0,
        maxGapSec: gap,
        durationSec: 6.0,
      }),
    );
    expect(panelMarkup).toContain("Counterfactual simulation");
    expect(panelMarkup).toContain("SEPARATE FROM OBSERVED EVIDENCE");
    expect(panelMarkup).toContain("Does not determine impact force");
  });

  it("never references truth files in any Agent 07 source module", () => {
    const files = [
      "src/core/simulation/types.ts",
      "src/core/simulation/hash.ts",
      "src/core/simulation/validation.ts",
      "src/core/simulation/snapshot.ts",
      "src/core/simulation/kinematics.ts",
      "src/core/simulation/geometry.ts",
      "src/core/simulation/scenarios.ts",
      "src/core/simulation/rapierExperiment.ts",
      "src/components/simulation/CounterfactualOverlaySvg.tsx",
      "src/components/simulation/CounterfactualPanel.tsx",
    ];
    for (const file of files) {
      expect(readFileSync(file, "utf8").toLowerCase()).not.toContain("truth");
    }
  });
});
