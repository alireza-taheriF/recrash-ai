import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { calibrate, path, type Box } from "../../../src/core/math";

const DATASETS_ROOT = "research/datasets";

describe("Agent 10: perspective 3D synthetic datasets and geometry-only fixture", () => {
  it("provides six perspective 3D scenarios with disjoint dev and eval seeds and calibration compatibility", () => {
    const devManifest = JSON.parse(
      readFileSync(`${DATASETS_ROOT}/dev/manifest.json`, "utf8"),
    );
    const evalManifest = JSON.parse(
      readFileSync(`${DATASETS_ROOT}/eval/manifest.json`, "utf8"),
    );

    expect(devManifest.clips).toHaveLength(6);
    expect(evalManifest.clips).toHaveLength(6);

    const devSeeds = new Set<number>();
    const evalSeeds = new Set<number>();

    for (const [split, manifest] of [
      ["dev", devManifest],
      ["eval", evalManifest],
    ] as const) {
      for (const clip of manifest.clips) {
        expect(existsSync(`${DATASETS_ROOT}/${split}/${clip.file}`)).toBe(true);
        const truthPath = `${DATASETS_ROOT}/truth/${split}/${clip.scenario_id}.truth.json`;
        expect(existsSync(truthPath)).toBe(true);

        if (split === "dev") devSeeds.add(clip.seed);
        else evalSeeds.add(clip.seed);

        // Verify TS Hartley-normalized DLT calibrates accurately on 480-wide perspective refs
        const refs480: number[][] = clip.calibration_refs.analysis_480w_px;
        expect(refs480.length).toBeGreaterThanOrEqual(4);
        const proj = calibrate(refs480);
        expect(proj).not.toBeNull();
        expect(proj!.diagnostics.rmseM).toBeLessThan(1e-4);
        expect(proj!.diagnostics.rmsePx).toBeLessThan(1e-3);
      }
    }

    for (const s of devSeeds) {
      expect(evalSeeds.has(s)).toBe(false);
    }
  });

  it("isolates ground truth from input manifests, geometry observations, and inference code", () => {
    for (const inputFile of [
      `${DATASETS_ROOT}/dev/manifest.json`,
      `${DATASETS_ROOT}/eval/manifest.json`,
      `${DATASETS_ROOT}/geometry_fixture/observations.json`,
      `${DATASETS_ROOT}/geometry_fixture/calibration.json`,
    ]) {
      const content = readFileSync(inputFile, "utf8");
      expect(content).not.toContain("reference_truth");
      expect(content).not.toContain('"vx_mps"');
      expect(content).not.toContain('"vehicles"');
    }

    for (const codeFile of [
      "public/worker.mjs",
      "src/core/analyze.ts",
      "src/core/calibration.ts",
      "src/core/tracking.ts",
      "src/core/color.mjs",
    ]) {
      expect(readFileSync(codeFile, "utf8")).not.toContain("truth");
    }
  });

  it("recovers exact kinematics and explicit gap NaNs on the geometry-only fixture", () => {
    const cal = JSON.parse(
      readFileSync(`${DATASETS_ROOT}/geometry_fixture/calibration.json`, "utf8"),
    );
    const obs = JSON.parse(
      readFileSync(`${DATASETS_ROOT}/geometry_fixture/observations.json`, "utf8"),
    );
    const truth = JSON.parse(
      readFileSync(`${DATASETS_ROOT}/geometry_fixture/truth.json`, "utf8"),
    );

    // Positive: 4-pt and 8-pt perspective calibration succeed with sub-millimeter fit
    const proj4 = calibrate(cal.calibration_refs_4pt.analysis_480w_px);
    const proj8 = calibrate(cal.calibration_refs_8pt.analysis_480w_px);
    expect(proj4).not.toBeNull();
    expect(proj8).not.toBeNull();
    expect(proj8!.diagnostics.rmseM).toBeLessThan(1e-5);

    // Negative: collinear 4-pt fixture must be rejected
    expect(calibrate(cal.negative_collinear_refs_4pt.analysis_480w_px)).toBeNull();

    const boxes: Box[] = obs.boxes;
    const track1 = path(
      boxes.filter((b) => b.id === 1),
      proj8,
      0.15,
      false,
    );
    const track2 = path(
      boxes.filter((b) => b.id === 2),
      proj8,
      0.15,
      false,
    );
    const track3 = path(
      boxes.filter((b) => b.id === 3),
      proj8,
      0.15,
      false,
    );

    // Track 1: constant velocity 6.0 m/s
    const t1Mid = track1.find((p) => Math.abs(p.t - 0.5) < 1e-6)!;
    expect(t1Mid.X).toBeCloseTo(-6.0, 4);
    expect(t1Mid.Y).toBeCloseTo(1.6, 4);
    expect(t1Mid.speed).toBeCloseTo(6.0, 4);
    expect(t1Mid.acc).toBeLessThan(1e-3);

    // Explicit gap at t=1.4..1.6 s: neighbor at t=1.3 cannot differentiate across 0.4 s gap when maxGap=0.15
    const t1GapEdge = track1.find((p) => Math.abs(p.t - 1.3) < 1e-6)!;
    expect(Number.isNaN(t1GapEdge.acc)).toBe(true);

    // Track 2: constant braking deceleration 2.0 m/s^2, speed(1.0) = 6.0 m/s
    const t2Mid = track2.find((p) => Math.abs(p.t - 1.0) < 1e-6)!;
    const t2Truth = truth.tracks["2"].find(
      (p: { t_s: number }) => Math.abs(p.t_s - 1.0) < 1e-6,
    );
    expect(t2Mid.X).toBeCloseTo(t2Truth.x_m, 4);
    expect(t2Mid.speed).toBeCloseTo(t2Truth.speed_mps, 4);
    expect(t2Mid.acc).toBeCloseTo(2.0, 3);

    // Track 3: stationary object at (4.5, 4.5)
    const t3Mid = track3.find((p) => Math.abs(p.t - 1.5) < 1e-6)!;
    expect(t3Mid.X).toBeCloseTo(4.5, 4);
    expect(t3Mid.Y).toBeCloseTo(4.5, 4);
    expect(t3Mid.speed).toBeCloseTo(0.0, 5);
  });

  it("enforces rights and privacy records for publication and restricts real datasets to local import", () => {
    const registry = JSON.parse(
      readFileSync(`${DATASETS_ROOT}/rights/registry.json`, "utf8"),
    );
    expect(Array.isArray(registry.entries)).toBe(true);
    expect(registry.entries.length).toBeGreaterThanOrEqual(10);

    const byId = new Map<string, Record<string, unknown>>(
      registry.entries.map((e: Record<string, unknown>) => [String(e.id), e]),
    );

    for (const entry of registry.entries) {
      if (entry.publication_allowed) {
        expect(typeof entry.license_id).toBe("string");
        expect(entry.license_id.length).toBeGreaterThan(0);
        expect(typeof entry.rights_owner).toBe("string");
        expect(entry.rights_owner.length).toBeGreaterThan(0);
        expect(["none", "anonymized_verified"]).toContain(entry.pii_status);
        expect(entry.redistribution_restricted).toBe(false);
      } else {
        expect(entry.local_import_only).toBe(true);
        expect(typeof entry.restriction_reason).toBe("string");
        expect(entry.restriction_reason.length).toBeGreaterThan(0);
      }
    }

    for (const restrictedId of [
      "cityscapes",
      "bdd100k",
      "kitti-tracking",
      "nuscenes",
      "ua-detrac",
      "youtube-crash-corpora-cadp-dota",
      "ultralytics-bus-fixture",
    ]) {
      const rec = byId.get(restrictedId);
      expect(rec).toBeDefined();
      expect(rec?.publication_allowed).toBe(false);
      expect(rec?.local_import_only).toBe(true);
    }
  });
});
