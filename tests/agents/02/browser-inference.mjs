import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

const PORT = Number(process.env.PORT || 3046);
const BASE_URL = `http://localhost:${PORT}`;
const EXPECTED_SHA256 =
  "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d";

function decodeClipFrame(clipPath, timestampSec, vf, w, h) {
  const buf = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-ss",
      String(timestampSec),
      "-i",
      clipPath,
      "-frames:v",
      "1",
      "-vf",
      vf,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "pipe:1",
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  assert.equal(buf.length, w * h * 4);
  return buf;
}

function runPythonReference(rgbaBuf, w, h) {
  const script = `
import json, sys, numpy as np, onnxruntime as ort
w, h = int(sys.argv[1]), int(sys.argv[2])
img = np.frombuffer(sys.stdin.buffer.read(), dtype=np.uint8).reshape(h, w, 4)
size = 416
r = size / max(w, h)
rw, rh = min(size, int(w * r)), min(size, int(h * r))
tensor = np.full((1, 3, size, size), 114.0, dtype=np.float32)
ys = np.minimum(h - 1, np.floor(np.arange(rh) / r).astype(int))
xs = np.minimum(w - 1, np.floor(np.arange(rw) / r).astype(int))
sub = img[np.ix_(ys, xs)]
tensor[0, 0, :rh, :rw] = sub[:, :, 2]
tensor[0, 1, :rh, :rw] = sub[:, :, 1]
tensor[0, 2, :rh, :rw] = sub[:, :, 0]
sess = ort.InferenceSession("public/nano.onnx", providers=["CPUExecutionProvider"])
out = sess.run(None, {sess.get_inputs()[0].name: tensor})[0].reshape(-1, 85)
veh_ids = [1, 2, 3, 5, 7]
labels = {1: "bike", 2: "car", 3: "motorcycle", 5: "bus", 7: "truck"}
cands = []
idx = 0
for s in (8, 16, 32):
    g = size // s
    for gy in range(g):
        for gx in range(g):
            row = out[idx]; idx += 1
            best_c = max(veh_ids, key=lambda c: float(row[5 + c]))
            score = float(row[4] * row[5 + best_c])
            if score < 0.25: continue
            bw = (float(np.exp(row[2])) * s) / r
            bh = (float(np.exp(row[3])) * s) / r
            cx = ((float(row[0]) + gx) * s) / r
            cy = ((float(row[1]) + gy) * s) / r
            x1, y1 = max(0.0, min(float(w), cx - bw/2)), max(0.0, min(float(h), cy - bh/2))
            x2, y2 = max(0.0, min(float(w), cx + bw/2)), max(0.0, min(float(h), cy + bh/2))
            if x2 > x1 and y2 > y1:
                cands.append({"x": x1, "y": y1, "w": x2 - x1, "h": y2 - y1, "score": score, "classId": best_c, "label": labels[best_c]})
cands.sort(key=lambda b: (-b["score"], b["x"], b["y"], b["w"], b["h"]))
keep = []
for b in cands:
    if not any(
        (max(0.0, min(a["x"]+a["w"], b["x"]+b["w"]) - max(a["x"], b["x"])) *
         max(0.0, min(a["y"]+a["h"], b["y"]+b["h"]) - max(a["y"], b["y"]))) /
        max(1e-12, a["w"]*a["h"] + b["w"]*b["h"] -
            max(0.0, min(a["x"]+a["w"], b["x"]+b["w"]) - max(a["x"], b["x"])) *
            max(0.0, min(a["y"]+a["h"], b["y"]+b["h"]) - max(a["y"], b["y"]))) > 0.45
        for a in keep
    ):
        keep.append(b)
print(json.dumps({"rawCandidateCount": len(cands), "boxes": keep}))
`;
  const out = execFileSync("python3", ["-c", script, String(w), String(h)], {
    input: rgbaBuf,
    encoding: "utf8",
  });
  return JSON.parse(out);
}

const frames = [
  {
    name: "clip0_t2.6_landscape",
    clip: "public/0.mp4",
    t: 2.6,
    vf: "scale=480:270",
    w: 480,
    h: 270,
  },
  {
    name: "clip0_t3.5_landscape",
    clip: "public/0.mp4",
    t: 3.5,
    vf: "scale=480:270",
    w: 480,
    h: 270,
  },
  {
    name: "clip0_t3.5_portrait",
    clip: "public/0.mp4",
    t: 3.5,
    vf: "scale=480:270,crop=270:270:105:0,pad=270:480:0:105:color=0x303030",
    w: 270,
    h: 480,
  },
].map((f) => {
  const buf = decodeClipFrame(f.clip, f.t, f.vf, f.w, f.h);
  return {
    ...f,
    base64: buf.toString("base64"),
    reference: runPythonReference(buf, f.w, f.h),
  };
});

const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: [
    "--no-sandbox",
    "--disable-gpu",
    "--disable-gpu-compositing",
    "--disable-webgl",
  ],
});

const context = await browser.newContext();
const page = await context.newPage();

const forbiddenRequests = [];
const pageErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err)));
page.on("request", (req) => {
  const url = req.url();
  if (/^https?:/.test(url)) {
    if (!url.startsWith(`${BASE_URL}/`) || req.method() !== "GET") {
      forbiddenRequests.push(`${req.method()} ${url}`);
    }
  }
});

const response = await page.goto(`${BASE_URL}/workspace/0`, {
  waitUntil: "networkidle",
});
assert(response && response.ok(), "Workspace page failed to load");

const report = await page.evaluate(
  async ({ framesInput, expectedSha256 }) => {
    function b64ToUint8Clamped(b64) {
      const bin = atob(b64);
      const arr = new Uint8ClampedArray(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return arr;
    }

    function createHarness() {
      const worker = new Worker("/worker.mjs", { type: "module" });
      let seq = 1;
      function call(req, transfer = []) {
        const requestId = `t-${seq++}`;
        const progress = [];
        return new Promise((resolve, reject) => {
          const onMsg = (ev) => {
            const msg = ev.data;
            if (!msg || msg.requestId !== requestId) return;
            if (msg.type === "progress") {
              progress.push(msg.event);
            } else if (msg.type === "result") {
              worker.removeEventListener("message", onMsg);
              worker.removeEventListener("error", onErr);
              resolve({ payload: msg.payload, progress });
            }
          };
          const onErr = (err) => {
            worker.removeEventListener("message", onMsg);
            worker.removeEventListener("error", onErr);
            reject(new Error(err.message));
          };
          worker.addEventListener("message", onMsg);
          worker.addEventListener("error", onErr);
          worker.postMessage({ ...req, requestId }, transfer);
        });
      }
      function legacyCall(msg, transfer = []) {
        return new Promise((resolve, reject) => {
          const onMsg = (ev) => {
            worker.removeEventListener("message", onMsg);
            worker.removeEventListener("error", onErr);
            resolve(ev.data);
          };
          const onErr = (err) => {
            worker.removeEventListener("message", onMsg);
            worker.removeEventListener("error", onErr);
            reject(new Error(err.message));
          };
          worker.addEventListener("message", onMsg);
          worker.addEventListener("error", onErr);
          worker.postMessage(msg, transfer);
        });
      }
      return { worker, call, legacyCall };
    }

    // Clear model cache so first load is a genuine network fetch
    if (typeof caches !== "undefined") {
      await caches.delete("recrash-models-v1");
    }

    const h1 = createHarness();
    const probeRes = await h1.call({ type: "probe", disableGpu: false });
    const forcedFailRes = await h1.call({
      type: "init",
      options: { backend: "auto", forceInitFailure: true },
    });
    const autoInitRes = await h1.call({
      type: "init",
      options: { backend: "auto" },
    });

    const frameResults = [];
    for (const f of framesInput) {
      const data = b64ToUint8Clamped(f.base64);
      const det = await h1.call(
        { type: "detect", w: f.w, h: f.h, data },
        [data.buffer],
      );
      frameResults.push({
        name: f.name,
        ok: det.payload.ok,
        mode: det.payload.mode,
        provenance: det.payload.provenance,
        boxes: det.payload.boxes,
        telemetry: det.payload.telemetry,
      });
    }

    // Explicit color mode separation check
    const colorBuf = b64ToUint8Clamped(framesInput[0].base64);
    const colorRes = await h1.call(
      { type: "color", w: framesInput[0].w, h: framesInput[0].h, data: colorBuf },
      [colorBuf.buffer],
    );

    // Explicit CPU mode check
    const cpuInitRes = await h1.call({
      type: "init",
      options: { backend: "cpu" },
    });

    // Legacy protocol compatibility check
    const legacyBuf = b64ToUint8Clamped(framesInput[0].base64);
    const legacyOut = await h1.legacyCall(
      { w: framesInput[0].w, h: framesInput[0].h, data: legacyBuf, color: false },
      [legacyBuf.buffer],
    );

    await h1.call({ type: "dispose" });
    h1.worker.terminate();

    // Fresh worker should hit Cache Storage
    const h2 = createHarness();
    const cachedInitRes = await h2.call({
      type: "init",
      options: { backend: "auto", forceProviderFailure: ["webgpu"] },
    });
    await h2.call({ type: "dispose" });
    h2.worker.terminate();

    return {
      expectedSha256,
      probe: probeRes.payload,
      forcedFailure: forcedFailRes.payload,
      autoInit: {
        payload: autoInitRes.payload,
        progressStages: autoInitRes.progress.map((p) => p.stage),
      },
      cpuInit: cpuInitRes.payload,
      cachedInit: cachedInitRes.payload,
      frameResults,
      colorMode: {
        ok: colorRes.payload.ok,
        mode: colorRes.payload.mode,
        provenance: colorRes.payload.provenance,
        count: colorRes.payload.boxes.length,
      },
      legacyCount: Array.isArray(legacyOut) ? legacyOut.length : -1,
    };
  },
  { framesInput: frames, expectedSha256: EXPECTED_SHA256 },
);

await browser.close();

assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
assert.deepEqual(
  forbiddenRequests,
  [],
  `Forbidden network upload or external request detected: ${forbiddenRequests.join("; ")}`,
);

// Assertions on probe, forced failure, fallback, cache, CPU mode, color mode, and legacy protocol
assert.equal(report.probe.ok, true);
assert.equal(report.probe.capabilities.wasm, true);
assert.equal(report.probe.capabilities.webgpuAdapter, false);

assert.equal(report.forcedFailure.ok, false);
assert.equal(report.forcedFailure.code, "INIT_ERROR");

assert.equal(report.autoInit.payload.ok, true);
assert.equal(report.autoInit.payload.telemetry.integrityState, "verified");
assert.equal(report.autoInit.payload.telemetry.modelSha256, EXPECTED_SHA256);
assert.equal(report.autoInit.payload.telemetry.activeBackend, "wasm");
assert.equal(report.autoInit.payload.telemetry.fallbackOccurred, true);
assert(report.autoInit.progressStages.includes("downloading"));
assert(report.autoInit.progressStages.includes("verifying"));
assert(report.autoInit.progressStages.includes("ready"));

assert.equal(report.cpuInit.ok, true);
assert.equal(report.cpuInit.telemetry.activeBackend, "cpu");
assert.equal(report.cpuInit.telemetry.wasmNumThreads, 1);

assert.equal(report.cachedInit.ok, true);
assert.equal(report.cachedInit.telemetry.cacheState, "cache-storage-hit");
assert.equal(report.cachedInit.telemetry.activeBackend, "wasm");

assert.equal(report.colorMode.ok, true);
assert.equal(report.colorMode.mode, "color-segmentation");
assert.equal(report.colorMode.provenance, "synthetic-color-proxy");
assert(report.colorMode.count >= 1);

assert.equal(report.legacyCount, frames[0].reference.boxes.length);

// Compare actual browser onnxruntime-web WASM output against independent Python onnxruntime reference
const paritySummary = [];
for (let i = 0; i < frames.length; i++) {
  const f = frames[i];
  const actual = report.frameResults[i];
  assert.equal(actual.ok, true);
  assert.equal(actual.mode, "yolox-onnx");
  assert.equal(actual.provenance, "neural-onnx-detection");
  assert.equal(
    actual.telemetry.rawCandidateCount,
    f.reference.rawCandidateCount,
    `${f.name}: rawCandidateCount mismatch`,
  );
  assert.equal(
    actual.boxes.length,
    f.reference.boxes.length,
    `${f.name}: post-NMS box count mismatch`,
  );

  let maxBoxDelta = 0;
  let maxScoreDelta = 0;
  for (let j = 0; j < f.reference.boxes.length; j++) {
    const a = actual.boxes[j];
    const r = f.reference.boxes[j];
    assert.equal(a.classId, r.classId, `${f.name}[${j}] classId mismatch`);
    assert.equal(a.label, r.label, `${f.name}[${j}] label mismatch`);
    const sDelta = Math.abs(a.score - r.score);
    const bDelta = Math.max(
      Math.abs(a.x - r.x),
      Math.abs(a.y - r.y),
      Math.abs(a.w - r.w),
      Math.abs(a.h - r.h),
    );
    maxScoreDelta = Math.max(maxScoreDelta, sDelta);
    maxBoxDelta = Math.max(maxBoxDelta, bDelta);
    assert(sDelta < 1e-3, `${f.name}[${j}] score delta ${sDelta}`);
    assert(bDelta < 0.05, `${f.name}[${j}] box delta ${bDelta}`);
  }

  paritySummary.push({
    frame: f.name,
    orientation: actual.telemetry.geometry.orientation,
    rawCandidates: actual.telemetry.rawCandidateCount,
    postNmsBoxes: actual.boxes.length,
    labels: actual.boxes.map((b) => `${b.label}(${b.score.toFixed(3)})`),
    maxScoreDelta: Number(maxScoreDelta.toExponential(2)),
    maxBoxDeltaPx: Number(maxBoxDelta.toExponential(2)),
    inferenceMs: Number(actual.telemetry.inferenceMs.toFixed(1)),
  });
}

console.log(
  JSON.stringify(
    {
      status: "PASSED",
      gpuDisabled: true,
      zeroUploadsVerified: true,
      forcedInitFailureCode: report.forcedFailure.code,
      firstLoadCacheState: report.autoInit.payload.telemetry.cacheState,
      secondLoadCacheState: report.cachedInit.telemetry.cacheState,
      autoFallbackBackend: report.autoInit.payload.telemetry.activeBackend,
      cpuModeBackend: report.cpuInit.telemetry.activeBackend,
      cpuModeThreads: report.cpuInit.telemetry.wasmNumThreads,
      colorModeCount: report.colorMode.count,
      legacyProtocolBoxCount: report.legacyCount,
      parity: paritySummary,
    },
    null,
    2,
  ),
);
