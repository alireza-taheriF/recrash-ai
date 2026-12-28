import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { extractTrajectoryBundle } from "../../../src/core/trajectories";
import { createManualConfirmation } from "../../../src/core/physics";
import { MeasurementPanel } from "../../../src/components/measurements";
import { makeGroundBox, syntheticProjector } from "./fixtures";

describe("05 measurements component · SSR rendering, units, attenuation table, and manual confirmation", () => {
  it("renders multi-method peak attenuation table, imperial units, and unconfirmed contact state", () => {
    const proj = syntheticProjector();
    const times = Array.from({ length: 12 }, (_, i) => i * 0.1);
    const bundleA = extractTrajectoryBundle(
      times.map((t) => makeGroundBox(1, t, -8 + 8 * t, 0)),
      proj,
      { maxGapS: 0.16 },
    );
    const bundleB = extractTrajectoryBundle(
      times.map((t) => makeGroundBox(2, t, 0, 0)),
      proj,
      { maxGapS: 0.16 },
    );

    const html = renderToStaticMarkup(
      createElement(MeasurementPanel, {
        bundles: [bundleA, bundleB],
        selectedTrackId: 1,
        comparisonTrackId: 2,
        currentTimeS: 0.5,
        method: "polynomial",
        unitSystem: "imperial",
      }),
    );

    expect(html).toContain("calibrated (ft)");
    expect(html).toContain("Derivative windows and peak attenuation");
    expect(html).toContain("Raw finite difference");
    expect(html).toContain("Savitzky-Golay");
    expect(html).toContain("Kalman (RTS)");
    expect(html).toContain("Timestamp-aware polynomial");
    expect(html).toContain("mph");
    expect(html).toContain("never asserts physical contact");
    expect(html).toContain("unconfirmed");
  });

  it("locks units to pixels when uncalibrated and displays attached manual confirmation", () => {
    const times = [0, 0.1, 0.2, 0.3, 0.4];
    const bundleA = extractTrajectoryBundle(
      times.map((t) => makeGroundBox(1, t, -5 + 5 * t, 0)),
      null,
      { maxGapS: 0.16 },
    );
    const bundleB = extractTrajectoryBundle(
      times.map((t) => makeGroundBox(2, t, 5, 0)),
      null,
      { maxGapS: 0.16 },
    );

    const confirmation = createManualConfirmation({
      trackAId: 1,
      trackBId: 2,
      status: "confirmed_no_contact",
      evidenceBasis: "visual_inspection",
      note: "Vehicles remained in separate lanes.",
    });

    const html = renderToStaticMarkup(
      createElement(MeasurementPanel, {
        bundles: [bundleA, bundleB],
        selectedTrackId: 1,
        comparisonTrackId: 2,
        currentTimeS: 0.2,
        unitSystem: "SI",
        manualConfirmation: confirmation,
      }),
    );

    expect(html).toContain("uncalibrated (px)");
    expect(html).toContain("px/s");
    expect(html).toContain("confirmed_no_contact (manual confirmation)");
  });
});
