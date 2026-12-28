import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ExperimentalMultiCameraLab,
  buildSyntheticDemoPreset,
} from "../../../src/components/multicamera";

describe("Agent 14 experimental UI isolation", () => {
  it("renders ExperimentalMultiCameraLab cleanly in isolation with two local video inputs", () => {
    const html = renderToStaticMarkup(React.createElement(ExperimentalMultiCameraLab));
    expect(html).toContain("Experimental Dual-Camera Lab");
    expect(html).toContain("EXPERIMENTAL");
    expect(html).toContain("Camera A (Reference Clock)");
    expect(html).toContain("Camera B (Offset Applied)");
    expect(html).toContain("type=\"file\"");
    expect(html).toContain("accept=\"video/*\"");
    expect(html).toContain("Suggest Qualified Offset");
    expect(html).toContain("Manual Identity Mapping");
  });

  it("renders populated diagnostics when given the synthetic dual-view preset", () => {
    const preset = buildSyntheticDemoPreset(0.4);
    const html = renderToStaticMarkup(
      React.createElement(ExperimentalMultiCameraLab, {
        initialRig: preset.rig,
        initialCamAObservations: preset.camAObservations,
        initialCamBObservations: preset.camBObservations,
        initialMappings: preset.initialMappings,
      }),
    );

    expect(html).toContain("veh_blue");
    expect(html).toContain("veh_red");
    expect(html).toContain("Baseline: 26.08 m");
    expect(html).toContain("Top-down shared world multi-camera trajectory plot");
  });
});
