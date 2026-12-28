import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PINNED_MODEL_BYTE_LENGTH,
  PINNED_MODEL_SHA256,
} from "../../../src/core/detection";

const PUBLIC_DIR = resolve("public");

const MIME_TYPES: Record<string, string> = {
  ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
  ".json": "application/json",
};

function decodeClipFrame(
  clipPath: string,
  timestampSec: number,
  vf: string,
  w: number,
  h: number,
): Uint8ClampedArray {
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
  return new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength);
}

function runPythonReference(rgba: Uint8ClampedArray, w: number, h: number) {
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
options = ort.SessionOptions()
options.intra_op_num_threads = 1
options.inter_op_num_threads = 1
sess = ort.InferenceSession("public/nano.onnx", sess_options=options, providers=["CPUExecutionProvider"])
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
  const stdout = execFileSync("python3", ["-c", script, String(w), String(h)], {
    input: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    encoding: "utf8",
  });
  return JSON.parse(stdout) as {
    rawCandidateCount: number;
    boxes: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      score: number;
      classId: number;
      label: string;
    }>;
  };
}

function makeMockCacheStorage() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return {
        async match(key: string) {
          const r = store.get(key);
          return r ? r.clone() : undefined;
        },
        async put(key: string, value: Response) {
          store.set(key, value.clone());
        },
        async delete(key: string) {
          return store.delete(key);
        },
      };
    },
  };
}

describe("Live public/worker.mjs + onnxruntime-web WASM integration", () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl = "";
  const seenRequests: Array<{ method: string; url: string }> = [];
  const origFetch = globalThis.fetch;
  const origLocation = (globalThis as Record<string, unknown>).location;
  const origSelf = (globalThis as Record<string, unknown>).self;
  const origPostMessage = (globalThis as Record<string, unknown>).postMessage;
  const origCaches = (globalThis as Record<string, unknown>).caches;

  let workerOnMessage: ((ev: { data: unknown }) => Promise<void>) | null = null;
  let postedMessages: unknown[] = [];

  async function invokeWorker(msg: unknown) {
    postedMessages = [];
    if (!workerOnMessage) throw new Error("Worker not loaded");
    await workerOnMessage({ data: msg });
    return postedMessages;
  }

  beforeAll(async () => {
    server = createServer((req, res) => {
      const reqUrl = req.url || "/";
      seenRequests.push({ method: req.method || "GET", url: reqUrl });
      const cleanPath = reqUrl.split("?")[0].replace(/^\/+/, "");
      const filePath = join(PUBLIC_DIR, cleanPath);
      try {
        const content = readFileSync(filePath);
        res.writeHead(200, {
          "Content-Type":
            MIME_TYPES[extname(filePath)] || "application/octet-stream",
          "Content-Length": String(content.byteLength),
        });
        res.end(content);
      } catch {
        res.writeHead(404);
        res.end("Not found");
      }
    });

    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind local static server");
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // Provide worker-like globals pointing at the local test server
    const fakeSelf: Record<string, unknown> = {};
    (globalThis as Record<string, unknown>).self = fakeSelf;
    (globalThis as Record<string, unknown>).location = new URL(
      `${baseUrl}/worker.mjs`,
    );
    (globalThis as Record<string, unknown>).caches = makeMockCacheStorage();
    (globalThis as Record<string, unknown>).postMessage = (m: unknown) => {
      postedMessages.push(m);
    };
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const resolvedUrl = rawUrl.startsWith("/")
        ? `${baseUrl}${rawUrl}`
        : rawUrl;
      return origFetch(resolvedUrl, init);
    }) as typeof fetch;

    await import("../../../public/worker.mjs");
    workerOnMessage = fakeSelf.onmessage as (ev: {
      data: unknown;
    }) => Promise<void>;
  });

  afterAll(async () => {
    if (workerOnMessage) {
      await invokeWorker({ type: "dispose", requestId: "cleanup" });
    }
    globalThis.fetch = origFetch;
    (globalThis as Record<string, unknown>).location = origLocation;
    (globalThis as Record<string, unknown>).self = origSelf;
    (globalThis as Record<string, unknown>).postMessage = origPostMessage;
    (globalThis as Record<string, unknown>).caches = origCaches;
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("handles GPU-disabled probing, forced init failure, WebGPU-to-WASM recovery, CPU mode, parity with Python ORT, color separation, legacy protocol, and zero uploads", async () => {
    // 1. Probe capabilities with GPU disabled
    const probeMsgs = await invokeWorker({
      type: "probe",
      requestId: "r-probe",
      disableGpu: true,
    });
    const probeRes = (probeMsgs[0] as { payload: any }).payload;
    expect(probeRes.ok).toBe(true);
    expect(probeRes.capabilities.webgpu).toBe(false);
    expect(probeRes.capabilities.webgpuAdapter).toBe(false);
    expect(probeRes.capabilities.wasm).toBe(true);

    // 2. Forced initialization failure surfaces structured INIT_ERROR
    const failMsgs = await invokeWorker({
      type: "init",
      requestId: "r-fail",
      options: { backend: "auto", forceInitFailure: true },
    });
    const failRes = (failMsgs.at(-1) as { payload: any }).payload;
    expect(failRes.ok).toBe(false);
    expect(failRes.code).toBe("INIT_ERROR");

    // 3. Auto init with GPU disabled -> recovers cleanly to WASM, streams progress, verifies SHA-256
    const initMsgs = await invokeWorker({
      type: "init",
      requestId: "r-init",
      options: { backend: "auto", disableGpu: true },
    });
    const progressStages = initMsgs
      .filter((m: any) => m.type === "progress")
      .map((m: any) => m.event.stage);
    expect(progressStages).toContain("downloading");
    expect(progressStages).toContain("verifying");
    expect(progressStages).toContain("ready");

    const initRes = (initMsgs.at(-1) as { payload: any }).payload;
    expect(initRes.ok).toBe(true);
    expect(initRes.telemetry.integrityState).toBe("verified");
    expect(initRes.telemetry.modelSha256).toBe(PINNED_MODEL_SHA256);
    expect(initRes.telemetry.modelByteLength).toBe(PINNED_MODEL_BYTE_LENGTH);
    expect(initRes.telemetry.activeBackend).toBe("wasm");
    expect(initRes.telemetry.fallbackOccurred).toBe(true);
    expect(initRes.telemetry.cacheState).toBe("network-fetch");

    // 4. Real live ONNX Runtime Web WASM inference on landscape & portrait decoded frames vs Python reference
    const testFrames = [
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
        name: "clip1_t2.6_landscape",
        clip: "public/1.mp4",
        t: 2.6,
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
    ];

    let firstFrameRgba: Uint8ClampedArray | null = null;
    let firstFrameRefCount = 0;

    for (const f of testFrames) {
      const rgba = decodeClipFrame(f.clip, f.t, f.vf, f.w, f.h);
      if (!firstFrameRgba) firstFrameRgba = rgba;
      const ref = runPythonReference(rgba, f.w, f.h);
      if (f.name === "clip0_t2.6_landscape") firstFrameRefCount = ref.boxes.length;

      const detMsgs = await invokeWorker({
        type: "detect",
        requestId: `det-${f.name}`,
        w: f.w,
        h: f.h,
        data: rgba,
      });
      const detRes = (detMsgs.at(-1) as { payload: any }).payload;
      expect(detRes.ok).toBe(true);
      expect(detRes.mode).toBe("yolox-onnx");
      expect(detRes.provenance).toBe("neural-onnx-detection");
      expect(detRes.telemetry.rawCandidateCount).toBe(ref.rawCandidateCount);
      expect(detRes.boxes.length).toBe(ref.boxes.length);

      for (let i = 0; i < ref.boxes.length; i++) {
        expect(detRes.boxes[i].classId).toBe(ref.boxes[i].classId);
        expect(detRes.boxes[i].label).toBe(ref.boxes[i].label);
        expect(Math.abs(detRes.boxes[i].score - ref.boxes[i].score)).toBeLessThan(1e-3);
        expect(Math.abs(detRes.boxes[i].x - ref.boxes[i].x)).toBeLessThan(0.05);
        expect(Math.abs(detRes.boxes[i].y - ref.boxes[i].y)).toBeLessThan(0.05);
        expect(Math.abs(detRes.boxes[i].w - ref.boxes[i].w)).toBeLessThan(0.05);
        expect(Math.abs(detRes.boxes[i].h - ref.boxes[i].h)).toBeLessThan(0.05);
      }
    }

    // 5. Explicit CPU mode (single-threaded deterministic WASM)
    const cpuMsgs = await invokeWorker({
      type: "init",
      requestId: "r-cpu",
      options: { backend: "cpu" },
    });
    const cpuRes = (cpuMsgs.at(-1) as { payload: any }).payload;
    expect(cpuRes.ok).toBe(true);
    expect(cpuRes.telemetry.activeBackend).toBe("cpu");
    expect(cpuRes.telemetry.wasmNumThreads).toBe(1);
    expect(cpuRes.telemetry.cacheState).toBe("memory-hit");

    // 6. Explicit color mode separation
    const colorMsgs = await invokeWorker({
      type: "color",
      requestId: "r-color",
      w: 480,
      h: 270,
      data: firstFrameRgba!,
    });
    const colorRes = (colorMsgs[0] as { payload: any }).payload;
    expect(colorRes.ok).toBe(true);
    expect(colorRes.mode).toBe("color-segmentation");
    expect(colorRes.provenance).toBe("synthetic-color-proxy");
    expect(colorRes.boxes.length).toBeGreaterThanOrEqual(1);

    // 7. Legacy protocol compatibility ({ w, h, data, color })
    const legacyNeural = await invokeWorker({
      w: 480,
      h: 270,
      data: firstFrameRgba!,
      color: false,
    });
    expect(Array.isArray(legacyNeural[0])).toBe(true);
    expect((legacyNeural[0] as unknown[]).length).toBe(firstFrameRefCount);

    const legacyColor = await invokeWorker({
      w: 480,
      h: 270,
      data: firstFrameRgba!,
      color: true,
    });
    expect(Array.isArray(legacyColor[0])).toBe(true);
    expect((legacyColor[0] as unknown[]).length).toBeGreaterThanOrEqual(1);

    // 8. Verify zero video/frame uploads: only local GET requests for pinned assets
    expect(seenRequests.length).toBeGreaterThan(0);
    for (const req of seenRequests) {
      expect(req.method).toBe("GET");
      expect(req.url).toMatch(/^\/(nano\.onnx|ort-wasm-simd-threaded\.(wasm|mjs)|ort\.wasm\.min\.mjs)$/);
    }
  }, 30000);
});
