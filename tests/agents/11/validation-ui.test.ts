import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ErrorHistogram,
  ErrorScatterPlot,
  ValidationDashboard,
} from "../../../src/components/validation";
import { evaluateScenario } from "../../../src/core/evaluation";

describe("Agent 11 · Validation UI components", () => {
  it("renders scatter plot, histogram, metrics, failures, and no-real-world disclaimer", () => {
    const run0 = JSON.parse(readFileSync("public/run0.json", "utf8"));
    const truth0 = JSON.parse(readFileSync("public/truth0.json", "utf8"));

    const html = renderToStaticMarkup(
      createElement(ValidationDashboard, {
        sceneIndex: 0,
        rows: run0,
        initialMode: "color",
        truthFrames: truth0.frames,
      }),
    );

    expect(html).toContain("Synthetic validation");
    expect(html).toContain("No real-world accuracy claim");
    expect(html).toContain("Radial position error over time scatter plot");
    expect(html).toContain("Radial position error distribution histogram");
    expect(html).toContain("Download errors CSV");
    expect(html).toContain("Download configuration JSON");
    expect(html).toContain("0.377 m");
  });

  it("renders null metrics as em-dash and shows empty states cleanly when no matches exist", () => {
    const truth0 = JSON.parse(readFileSync("public/truth0.json", "utf8"));
    const html = renderToStaticMarkup(
      createElement(ValidationDashboard, {
        sceneIndex: 0,
        rows: [],
        initialMode: "color",
        truthFrames: truth0.frames,
      }),
    );

    expect(html).toContain("No matched samples available for scatter plot.");
    expect(html).toContain("No error distribution available for histogram.");
    expect(html).toContain("zero_detections");
    expect(html).toContain("MAE: —");
  });

  it("renders SVG circles and histogram bars proportional to evaluated samples", () => {
    const run1 = JSON.parse(readFileSync("public/run1.json", "utf8"));
    const truth1 = JSON.parse(readFileSync("public/truth1.json", "utf8"));
    const res = evaluateScenario(run1, truth1.frames, { mode: "color" });

    const scatterHtml = renderToStaticMarkup(
      createElement(ErrorScatterPlot, { samples: res.position.samples }),
    );
    const histHtml = renderToStaticMarkup(
      createElement(ErrorHistogram, { bins: res.histogram }),
    );

    expect((scatterHtml.match(/<circle /g) ?? []).length).toBe(122);
    expect((histHtml.match(/<rect /g) ?? []).length).toBe(10);
  });
});
