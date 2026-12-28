import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { calibrate, refs, path as buildPath, stop, mc, track, type Box } from "../../../src/core/math";
import { evaluatePaintedTracks, type TruthFrame } from "../../../src/core/evaluation";

const ROOT = process.cwd();
const EXPECTED_MODEL_SHA256 =
  "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d";
const VERCEL_HOBBY_UPLOAD_LIMIT_BYTES = 100 * 1024 * 1024;

function sha256File(relPath: string): string {
  const bytes = readFileSync(path.join(ROOT, relPath));
  return createHash("sha256").update(bytes).digest("hex");
}

function dirSizeBytes(absDir: string): number {
  let total = 0;
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    const full = path.join(absDir, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else if (entry.isFile()) total += statSync(full).size;
  }
  return total;
}

describe("Agent 15 QA Matrix — Numerical, Integrity, Isolation & Deployment Audits", () => {
  it("[AT-04] tracking assigns persistent IDs without mutating prior history", () => {
    const history: Box[] = [
      { id: 1, t: 0.0, x: 100, y: 100, w: 40, h: 25, label: "car", score: 0.8 },
      { id: 1, t: 0.1, x: 105, y: 100, w: 40, h: 25, label: "car", score: 0.82 },
    ];
    const snapshot = structuredClone(history);
    const nextBatch: Box[] = [
      { id: 0, t: 0.2, x: 110, y: 100, w: 40, h: 25, label: "car", score: 0.85 },
    ];
    track(history, nextBatch, 0.2);
    expect(nextBatch[0].id).toBe(1);
    expect(history).toEqual(snapshot);
  });

  it("[AT-06][AT-07] normalized DLT recovers exact points and rejects degenerate geometry", () => {
    const projector = calibrate(refs);
    expect(projector).not.toBeNull();
    const [X, Y] = projector!(240, 135);
    expect(X).toBeCloseTo(0, 8);
    expect(Y).toBeCloseTo(0, 8);
    expect(projector!.diagnostics.rmsePx).toBeLessThan(1e-6);
    expect(projector!.diagnostics.rmseM).toBeLessThan(1e-6);

    // Collinear image points must be rejected
    const collinear = [
      [10, 10, 0, 0],
      [20, 20, 5, 0],
      [30, 30, 5, 5],
      [40, 40, 0, 5],
    ];
    expect(calibrate(collinear)).toBeNull();
    // Fewer than 4 points must be rejected
    expect(calibrate(refs.slice(0, 3))).toBeNull();
  });

  it("[AT-08][AT-09][AT-10][AT-12] pixel-space fallback, exact kinematics, and gap NaN preservation", () => {
    const constantVel: Box[] = [0, 0.1, 0.2, 0.3, 0.4].map((t) => ({
      id: 1,
      t,
      x: 10 + 12 * t,
      y: 20,
      w: 0,
      h: 0,
      label: "car",
    }));
    const rawSnapshot = structuredClone(constantVel);
    const p = buildPath(constantVel, null, 0.155, false);
    expect(constantVel).toEqual(rawSnapshot);
    expect(p[2].X).toBeCloseTo(12.4, 8);
    expect(p[2].speed).toBeCloseTo(12, 8);
    expect(p[2].acc).toBeCloseTo(0, 8);

    const quadratic: Box[] = [0, 0.1, 0.2, 0.3, 0.4].map((t) => ({
      id: 1,
      t,
      x: 2.5 * t * t,
      y: 0,
      w: 0,
      h: 0,
      label: "car",
    }));
    const q = buildPath(quadratic, null, 0.155, false);
    expect(q[2].acc).toBeCloseTo(5, 8);

    // Explicit gap > threshold leaves isolated observation derivatives as NaN
    const gapped: Box[] = [
      { id: 1, t: 0.0, x: 0, y: 0, w: 0, h: 0, label: "car" },
      { id: 1, t: 0.5, x: 5, y: 0, w: 0, h: 0, label: "car" },
      { id: 1, t: 1.0, x: 10, y: 0, w: 0, h: 0, label: "car" },
    ];
    const gp = buildPath(gapped, null, 0.155, true);
    expect(gp[1].speed).toBeNaN();
    expect(gp[1].acc).toBeNaN();
  });

  it("[AT-13][AT-14] counterfactual braking analytic formula, friction monotonicity, and evidence immutability", () => {
    // Analytic stopping distance: d = v*delay + v^2/(2*mu*g), g = 9.81
    const v = 15;
    const delay = 0.8;
    const mu = 0.65;
    const expected = v * delay + (v * v) / (2 * mu * 9.81);
    expect(stop(v, delay, mu)).toBeCloseTo(expected, 8);
    expect(stop(0, delay, mu)).toBe(0);
    expect(stop(v, delay, 0.4)).toBeGreaterThan(stop(v, delay, 0.8));
    expect(stop(v, 1.2, mu)).toBeGreaterThan(stop(v, 0.5, mu));

    // Partial-time progress must never exceed full stopping distance
    expect(stop(v, delay, mu, 0.5)).toBeCloseTo(v * 0.5, 8);
    expect(stop(v, delay, mu, 100)).toBeCloseTo(expected, 8);
  });

  it("[AT-15][AT-16] seeded Monte Carlo repeatability, zero-noise collapse, and noise monotonicity", () => {
    const rows: Box[] = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((t) => ({
      id: 1,
      t,
      x: 100 + 20 * t,
      y: 120,
      w: 20,
      h: 12,
      label: "car",
    }));
    const snapshot = structuredClone(rows);
    const runA = mc(rows, refs, 0.155, 3, 1.5, 42, 150, true);
    const runB = mc(rows, refs, 0.155, 3, 1.5, 42, 150, true);
    expect(runA).toEqual(runB);
    expect(rows).toEqual(snapshot);

    // Zero noise collapses 5% and 95% quantiles to identical value
    const zero = mc(rows, refs, 0.155, 3, 0, 42, 50, true);
    expect(zero[0]).toBeCloseTo(zero[1], 8);
    expect(zero[2]).toBe(0);

    // Higher pixel noise widens the 5-95% interval
    const low = mc(rows, refs, 0.155, 3, 0.25, 42, 200, true);
    const high = mc(rows, refs, 0.155, 3, 3.0, 42, 200, true);
    expect(high[1] - high[0]).toBeGreaterThan(low[1] - low[0]);
  });

  it("[AT-17] strict inference, tracking, and calibration isolation from synthetic truth", () => {
    const isolatedFiles = [
      "public/worker.mjs",
      "public/color.mjs",
      "src/core/analyze.ts",
      "src/core/color.mjs",
      "src/core/tracking.ts",
      "src/core/calibration.ts",
      "src/core/math.ts",
    ];
    for (const rel of isolatedFiles) {
      const text = readFileSync(path.join(ROOT, rel), "utf8");
      expect(text.toLowerCase(), `${rel} must not reference truth files`).not.toContain(
        "truth",
      );
    }
  });

  it("[AT-26] worker, WASM assets, and ONNX model SHA-256 integrity", () => {
    const requiredAssets = [
      "public/nano.onnx",
      "public/ort-wasm-simd-threaded.wasm",
      "public/ort-wasm-simd-threaded.mjs",
      "public/ort.wasm.min.mjs",
      "public/worker.mjs",
      "public/color.mjs",
    ];
    for (const rel of requiredAssets) {
      const abs = path.join(ROOT, rel);
      expect(existsSync(abs), `${rel} must exist`).toBe(true);
      expect(statSync(abs).size, `${rel} must be non-empty`).toBeGreaterThan(0);
    }

    const actualHash = sha256File("public/nano.onnx");
    expect(actualHash).toBe(EXPECTED_MODEL_SHA256);

    const workerSrc = readFileSync(path.join(ROOT, "public/worker.mjs"), "utf8");
    expect(workerSrc).toContain(EXPECTED_MODEL_SHA256);
    expect(workerSrc).toContain("Model integrity error");
  });

  it("[AT-26][AT-28] Vercel deployment config, security headers, licenses, and asset budget", () => {
    const vercelCfg = JSON.parse(readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
    expect(vercelCfg.framework).toBe("nextjs");
    const headerRules: Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }> = vercelCfg.headers;

    const globalRule = headerRules.find((r) => r.source === "/(.*)");
    expect(globalRule).toBeDefined();
    const globalMap = Object.fromEntries(
      globalRule!.headers.map((h) => [h.key.toLowerCase(), h.value]),
    );
    expect(globalMap["x-content-type-options"]).toBe("nosniff");
    expect(globalMap["referrer-policy"]).toBe("no-referrer");
    expect(globalMap["content-security-policy"]).toContain("connect-src 'self'");
    expect(globalMap["content-security-policy"]).toContain("object-src 'none'");

    const wasmRule = headerRules.find((r) => r.source === "/ort-wasm-simd-threaded.wasm");
    expect(wasmRule).toBeDefined();
    expect(
      wasmRule!.headers.find((h) => h.key.toLowerCase() === "content-type")?.value,
    ).toBe("application/wasm");

    const modelRule = headerRules.find((r) => r.source === "/nano.onnx");
    expect(modelRule).toBeDefined();
    expect(
      modelRule!.headers.find((h) => h.key.toLowerCase() === "cache-control")?.value,
    ).toContain("max-age=");

    // Public asset size must fit comfortably under Vercel's 100 MB Hobby CLI upload limit
    const publicBytes = dirSizeBytes(path.join(ROOT, "public"));
    expect(publicBytes).toBeGreaterThan(15 * 1024 * 1024);
    expect(publicBytes).toBeLessThan(VERCEL_HOBBY_UPLOAD_LIMIT_BYTES);

    // Third-party model/runtime licenses must be present
    for (const lic of ["public/LICENSE-ORT", "public/LICENSE-YOLOX", "ASSET_LICENSES.md"]) {
      expect(existsSync(path.join(ROOT, lic)), `${lic} must exist`).toBe(true);
    }
  });

  it("[AT-18][AT-29] all six synthetic clips, run manifests, truth manifests, and evaluations", () => {
    for (let k = 0; k < 6; k++) {
      const mp4 = path.join(ROOT, `public/${k}.mp4`);
      expect(existsSync(mp4), `public/${k}.mp4 must exist`).toBe(true);
      expect(statSync(mp4).size).toBeGreaterThan(100_000);

      const runRows: Box[] = JSON.parse(
        readFileSync(path.join(ROOT, `public/run${k}.json`), "utf8"),
      );
      const truthDoc: { frames: TruthFrame[] } = JSON.parse(
        readFileSync(path.join(ROOT, `public/truth${k}.json`), "utf8"),
      );
      expect(runRows.length).toBeGreaterThan(100);
      expect(truthDoc.frames.length).toBeGreaterThan(100);

      const evaluation = evaluatePaintedTracks(runRows, truthDoc.frames, 0);
      expect(evaluation).not.toBeNull();
      expect(evaluation!.matched).toBeGreaterThan(100);
      expect(evaluation!.matched + evaluation!.missing).toBe(evaluation!.total);
      expect(evaluation!.mae).not.toBeNull();
      expect(evaluation!.rmse).not.toBeNull();
      expect(evaluation!.rmse!).toBeGreaterThanOrEqual(evaluation!.mae!);
    }

    // Also confirm our synthetic VP9 WebM test fixture is present for E2E codec testing
    const webmFixture = path.join(ROOT, "tests/agents/15/fixtures/synthetic-vp9.webm");
    expect(existsSync(webmFixture)).toBe(true);
    expect(statSync(webmFixture).size).toBeGreaterThan(5_000);
  });
});
