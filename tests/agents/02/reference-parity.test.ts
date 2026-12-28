import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  PINNED_MODEL_PATH,
  YOLOX_NMS_IOU_THRESHOLD,
  YOLOX_SCORE_THRESHOLD,
  postprocessYoloxOutput,
  preprocessRgbaToYoloxBgr,
} from "../../../src/core/detection";

interface ReferenceBox {
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
  classId: number;
  label: string;
}

interface ReferenceResult {
  rawCandidateCount: number;
  boxes: ReferenceBox[];
  rawOutput: number[];
}

function decodeClipFrame(
  clipPath: string,
  timestampSec: number,
  vf: string,
  expectedWidth: number,
  expectedHeight: number,
): Uint8Array {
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
  expect(buf.length).toBe(expectedWidth * expectedHeight * 4);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function runIndependentPythonReference(
  rgba: Uint8Array,
  width: number,
  height: number,
): ReferenceResult {
  const script = `
import json, sys, numpy as np, onnxruntime as ort

w, h = int(sys.argv[1]), int(sys.argv[2])
raw = sys.stdin.buffer.read()
img = np.frombuffer(raw, dtype=np.uint8).reshape(h, w, 4)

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
            row = out[idx]
            idx += 1
            best_c = max(veh_ids, key=lambda c: float(row[5 + c]))
            score = float(row[4] * row[5 + best_c])
            if score < 0.25:
                continue
            bw = (float(np.exp(row[2])) * s) / r
            bh = (float(np.exp(row[3])) * s) / r
            cx = ((float(row[0]) + gx) * s) / r
            cy = ((float(row[1]) + gy) * s) / r
            x1 = max(0.0, min(float(w), cx - bw / 2.0))
            y1 = max(0.0, min(float(h), cy - bh / 2.0))
            x2 = max(0.0, min(float(w), cx + bw / 2.0))
            y2 = max(0.0, min(float(h), cy + bh / 2.0))
            if x2 > x1 and y2 > y1:
                cands.append({
                    "x": x1, "y": y1, "w": x2 - x1, "h": y2 - y1,
                    "score": score, "classId": best_c, "label": labels[best_c]
                })

cands.sort(key=lambda b: (-b["score"], b["x"], b["y"], b["w"], b["h"]))
keep = []
for b in cands:
    suppressed = False
    for a in keep:
        ix = max(0.0, min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"]))
        iy = max(0.0, min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"]))
        inter = ix * iy
        union = a["w"] * a["h"] + b["w"] * b["h"] - inter
        if union > 0 and inter / union > 0.45:
            suppressed = True
            break
    if not suppressed:
        keep.append(b)

print(json.dumps({
    "rawCandidateCount": len(cands),
    "boxes": keep,
    "rawOutput": out.reshape(-1).tolist()
}))
`;

  const stdout = execFileSync(
    "python3",
    ["-c", script, String(width), String(height)],
    {
      input: Buffer.from(rgba),
      maxBuffer: 64 * 1024 * 1024,
      encoding: "utf8",
    },
  );
  return JSON.parse(stdout) as ReferenceResult;
}

describe("Independent Python ONNX Runtime reference parity on approved decoded frames", () => {
  it("matches independent reference on landscape decoded frames from public/0.mp4 and public/1.mp4", () => {
    expect(PINNED_MODEL_PATH).toBe("/nano.onnx");

    const cases = [
      { clip: "public/0.mp4", t: 2.6, vf: "scale=480:270", w: 480, h: 270, minBoxes: 2 },
      { clip: "public/0.mp4", t: 3.5, vf: "scale=480:270", w: 480, h: 270, minBoxes: 2 },
      { clip: "public/1.mp4", t: 2.6, vf: "scale=480:270", w: 480, h: 270, minBoxes: 2 },
      // Upright portrait frame derived from approved public/0.mp4
      {
        clip: "public/0.mp4",
        t: 3.5,
        vf: "scale=480:270,crop=270:270:105:0,pad=270:480:0:105:color=0x303030",
        w: 270,
        h: 480,
        minBoxes: 1,
      },
    ];

    for (const c of cases) {
      const rgba = decodeClipFrame(c.clip, c.t, c.vf, c.w, c.h);
      const { geometry } = preprocessRgbaToYoloxBgr(rgba, c.w, c.h);
      const ref = runIndependentPythonReference(rgba, c.w, c.h);

      const jsResult = postprocessYoloxOutput(
        new Float32Array(ref.rawOutput),
        geometry,
        {
          scoreThreshold: YOLOX_SCORE_THRESHOLD,
          nmsIouThreshold: YOLOX_NMS_IOU_THRESHOLD,
        },
      );

      expect(jsResult.rawCandidateCount).toBe(ref.rawCandidateCount);
      expect(jsResult.postNmsCount).toBe(ref.boxes.length);
      expect(jsResult.postNmsCount).toBeGreaterThanOrEqual(c.minBoxes);

      for (let i = 0; i < ref.boxes.length; i++) {
        expect(jsResult.boxes[i].classId).toBe(ref.boxes[i].classId);
        expect(jsResult.boxes[i].label).toBe(ref.boxes[i].label);
        expect(jsResult.boxes[i].score).toBeCloseTo(ref.boxes[i].score, 4);
        expect(jsResult.boxes[i].x).toBeCloseTo(ref.boxes[i].x, 4);
        expect(jsResult.boxes[i].y).toBeCloseTo(ref.boxes[i].y, 4);
        expect(jsResult.boxes[i].w).toBeCloseTo(ref.boxes[i].w, 4);
        expect(jsResult.boxes[i].h).toBeCloseTo(ref.boxes[i].h, 4);
      }
    }
  });
});
