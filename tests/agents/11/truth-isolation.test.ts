import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { processVideoFile } from "../../../research/process.mjs";

describe("Agent 11 · Strict inference/truth isolation", () => {
  it("verifies inference, tracking, calibration, and offline video processing never reference truth", () => {
    const isolatedFiles = [
      "public/worker.mjs",
      "src/core/analyze.ts",
      "src/core/color.mjs",
      "src/core/tracking.ts",
      "src/core/calibration.ts",
      "research/process.mjs",
    ];
    for (const file of isolatedFiles) {
      const content = readFileSync(file, "utf8");
      expect(content.toLowerCase()).not.toContain("truth");
    }
  });

  it("runs offline video pipeline directly on encoded MP4 pixels with real throughput timing", async () => {
    const { rows, throughput } = await processVideoFile("public/3.mp4", {
      mode: "color",
      width: 480,
      height: 270,
      sourceFps: 20,
      hz: 5,
    });
    expect(throughput.framesProcessed).toBe(31);
    expect(throughput.msPerFrame).not.toBeNull();
    expect(throughput.fps).not.toBeNull();
    expect(rows.length).toBeGreaterThan(0);
    // Every box is normalized to 480x270 with explicit seconds
    for (const b of rows) {
      expect(Number.isFinite(b.t)).toBe(true);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(480);
    }
  });
});
