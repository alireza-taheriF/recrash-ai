import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { refs, type Box } from "../../../src/core/math";
import {
  DEFAULT_DIMENSIONS,
  DEFAULT_NOISE_MODEL,
  runUncertainty,
} from "../../../src/core/uncertainty";
import {
  EllipseOverlay,
  UncertaintyPanel,
} from "../../../src/components/uncertainty";

function makeScene(): Box[] {
  const out: Box[] = [];
  for (let i = 0; i < 10; i++) {
    const t = Number((i * 0.1).toFixed(4));
    const X1 = -4 + 7 * t;
    const Y1 = 1.5;
    out.push({
      id: 1,
      t,
      x: 240 + 13 * X1 - 7.5 * Y1 - 12,
      y: 135 + 5 * X1 + 9 * Y1 - 16,
      w: 24,
      h: 16,
      label: "car",
    });
    const X2 = 1.5;
    const Y2 = -4 + 7 * t;
    out.push({
      id: 2,
      t,
      x: 240 + 13 * X2 - 7.5 * Y2 - 12,
      y: 135 + 5 * X2 + 9 * Y2 - 16,
      w: 24,
      h: 16,
      label: "car",
    });
  }
  return out;
}

describe("06 · Uncertainty UI components", () => {
  it("renders UncertaintyPanel with quantile-vs-CI distinction, rejected counts, and SVG charts", () => {
    const rows = makeScene();
    const result = runUncertainty({
      rows,
      points: refs,
      gapS: 0.155,
      trackId: 1,
      selectedTrackIndex: 5,
      nominalInterpolation: "wide",
      samples: 80,
      seed: 42,
      distribution: "gaussian",
      noise: DEFAULT_NOISE_MODEL,
      dimensions: DEFAULT_DIMENSIONS,
      includeSensitivity: true,
    });

    const html = renderToStaticMarkup(
      createElement(UncertaintyPanel, {
        rows,
        points: refs,
        gapS: 0.155,
        trackId: 1,
        selectedTrackIndex: 5,
        initialResult: result,
      }),
    );

    expect(html).toContain("Empirical perturbation quantiles (not confidence intervals)");
    expect(html).toContain("NOT frequentist confidence intervals");
    expect(html).toContain("Valid / Rejected draws");
    expect(html).toContain("Closest approach");
    expect(html).toContain("One-at-a-time sensitivity");
    expect(html).toContain("<svg");
  });

  it("renders all-rejected state cleanly without NaN or crashes", () => {
    const rows = makeScene();
    const rejectedResult = runUncertainty({
      rows,
      points: refs.slice(0, 2),
      gapS: 0.155,
      trackId: 1,
      selectedTrackIndex: 5,
      nominalInterpolation: "wide",
      samples: 30,
      seed: 42,
      distribution: "gaussian",
      noise: DEFAULT_NOISE_MODEL,
      dimensions: DEFAULT_DIMENSIONS,
      includeSensitivity: false,
    });

    const html = renderToStaticMarkup(
      createElement(UncertaintyPanel, {
        rows,
        points: refs.slice(0, 2),
        gapS: 0.155,
        trackId: 1,
        selectedTrackIndex: 5,
        initialResult: rejectedResult,
      }),
    );

    expect(html).toContain("All draws rejected");
    expect(html).toContain("calibration 30");
    expect(html).not.toContain("NaN");
  });

  it("renders 50% and 90% covariance ellipses inside SVG via EllipseOverlay", () => {
    const rows = makeScene();
    const result = runUncertainty({
      rows,
      points: refs,
      gapS: 0.155,
      trackId: 1,
      selectedTrackIndex: 5,
      nominalInterpolation: "wide",
      samples: 60,
      seed: 42,
      distribution: "gaussian",
      noise: DEFAULT_NOISE_MODEL,
      dimensions: DEFAULT_DIMENSIONS,
      includeSensitivity: false,
    });

    const svg = renderToStaticMarkup(
      createElement(
        "svg",
        { viewBox: "0 0 200 200" },
        createElement(EllipseOverlay, {
          ellipses: [result.selected.ellipse],
          projectToSvg: (x, y) => [100 + x * 10, 100 - y * 10],
        }),
      ),
    );

    expect(svg).toContain("uncertainty-ellipses");
    expect(svg).toContain("<polygon");
  });
});
