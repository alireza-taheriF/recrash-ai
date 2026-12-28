import { detect } from "../src/core/color.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const YOLOX_SHA256 =
  "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d";
const YOLOX_CLASSES = [
  "",
  "bike",
  "car",
  "motorcycle",
  "",
  "bus",
  "",
  "truck",
];
const YOLOX_VEHICLE_IDS = [1, 2, 3, 5, 7];

/**
 * Decodes raw RGBA frames from any MP4 video file using FFmpeg at the requested
 * analysis width (preserving 16:9 aspect or probing exact height).
 */
export function decodeVideoFrames(
  videoPath,
  { width = 480, height = 270 } = {},
) {
  const proc = spawnSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-i",
      videoPath,
      "-vf",
      `scale=${width}:${height}`,
      "-pix_fmt",
      "rgba",
      "-f",
      "rawvideo",
      "-",
    ],
    { maxBuffer: 256 * 1024 * 1024 },
  );
  if (proc.status !== 0) {
    throw new Error(
      `FFmpeg failed on ${videoPath}: ${proc.stderr?.toString("utf8") || proc.status}`,
    );
  }
  return {
    buffer: proc.stdout,
    width,
    height,
    frameSize: width * height * 4,
  };
}

/**
 * Creates a reusable CPU WASM YOLOX-Nano detector matching public/worker.mjs
 * preprocessing, SHA-256 verification, decoding, and NMS.
 */
export async function createYoloxDetector(modelPath = "public/nano.onnx") {
  const ort = await import("onnxruntime-web");
  ort.env.wasm.numThreads = 1;
  const bytes = readFileSync(modelPath);
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== YOLOX_SHA256) {
    throw new Error(`Model integrity error: expected ${YOLOX_SHA256}, got ${digest}`);
  }
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ["wasm"],
  });

  return async function detectYolox(data, w, h, scoreThreshold = 0.25) {
    const size = 416;
    const N = size * size;
    const r = size / Math.max(w, h);
    const input = new Float32Array(3 * N).fill(114);
    const maxY = Math.floor(h * r);
    const maxX = Math.floor(w * r);
    for (let y = 0; y < maxY; y++) {
      const sy = Math.floor(y / r);
      for (let x = 0; x < maxX; x++) {
        const j = (sy * w + Math.floor(x / r)) * 4;
        for (let c = 0; c < 3; c++) {
          input[c * N + y * size + x] = data[j + 2 - c];
        }
      }
    }
    const outputs = await session.run({
      [session.inputNames[0]]: new ort.Tensor("float32", input, [
        1,
        3,
        size,
        size,
      ]),
    });
    const out = outputs[session.outputNames[0]].data;
    const boxes = [];
    let i = 0;
    for (const s of [8, 16, 32]) {
      const grid = size / s;
      for (let y = 0; y < grid; y++) {
        for (let x = 0; x < grid; x++, i += 85) {
          let bestClass = YOLOX_VEHICLE_IDS[0];
          for (const cid of YOLOX_VEHICLE_IDS) {
            if (out[i + 5 + cid] > out[i + 5 + bestClass]) bestClass = cid;
          }
          const score = out[i + 4] * out[i + 5 + bestClass];
          if (score < scoreThreshold) continue;
          const bw = (Math.exp(out[i + 2]) * s) / r;
          const bh = (Math.exp(out[i + 3]) * s) / r;
          boxes.push({
            id: 0,
            x: ((out[i] + x) * s) / r - bw / 2,
            y: ((out[i + 1] + y) * s) / r - bh / 2,
            w: bw,
            h: bh,
            score,
            label: YOLOX_CLASSES[bestClass],
          });
        }
      }
    }
    const keep = [];
    for (const b of boxes.sort((a, b) => b.score - a.score)) {
      const overlaps = keep.some((a) => {
        const ix = Math.max(
          0,
          Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x),
        );
        const iy = Math.max(
          0,
          Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y),
        );
        const inter = ix * iy;
        const union = a.w * a.h + b.w * b.h - inter;
        return union > 0 && inter / union > 0.45;
      });
      if (!overlaps) keep.push(b);
    }
    return keep;
  };
}

/**
 * Runs the video decoding and detection pipeline on any video path (uploaded
 * clip or synthetic benchmark clip) without accessing any reference file.
 * Coordinates are normalized to the canonical 480-wide analysis raster.
 */
export async function processVideoFile(
  videoPath,
  {
    mode = "color",
    width = 480,
    height = 270,
    sourceFps = 20,
    hz = 10,
    yoloxDetector = null,
    tracker = null,
  } = {},
) {
  const { buffer, frameSize } = decodeVideoFrames(videoPath, { width, height });
  const step = Math.max(1, Math.round(sourceFps / hz));
  const scaleToCanonical = 480 / width;
  const rows = [];
  let framesProcessed = 0;
  const t0 = performance.now();

  for (let n = 0; n * frameSize < buffer.length; n += step) {
    const frameData = buffer.subarray(n * frameSize, (n + 1) * frameSize);
    const t = n / sourceFps;
    framesProcessed++;
    const rawBoxes =
      mode === "neural"
        ? await yoloxDetector(frameData, width, height)
        : detect(frameData, width, height);

    const batch = rawBoxes.map((b) => ({
      ...b,
      x: b.x * scaleToCanonical,
      y: b.y * scaleToCanonical,
      w: b.w * scaleToCanonical,
      h: b.h * scaleToCanonical,
      t,
    }));

    if (mode === "neural" && tracker) {
      tracker(rows, batch, t);
    }
    rows.push(...batch);
  }

  const totalDurationMs = performance.now() - t0;
  const throughput = {
    framesProcessed,
    totalDurationMs,
    msPerFrame: framesProcessed > 0 ? totalDurationMs / framesProcessed : null,
    fps:
      framesProcessed > 0 && totalDurationMs > 0
        ? (framesProcessed * 1000) / totalDurationMs
        : null,
    totalDetections: rows.length,
  };
  return { rows, throughput };
}

async function runDefaultCli() {
  const args = process.argv.slice(2);
  const inputIdx = args.indexOf("--input");
  const outputIdx = args.indexOf("--output");
  const modeIdx = args.indexOf("--mode");
  const hzIdx = args.indexOf("--hz");
  const widthIdx = args.indexOf("--width");

  if (inputIdx !== -1) {
    const input = args[inputIdx + 1];
    const mode = modeIdx !== -1 ? args[modeIdx + 1] : "color";
    const hz = hzIdx !== -1 ? Number(args[hzIdx + 1]) : 10;
    const width = widthIdx !== -1 ? Number(args[widthIdx + 1]) : 480;
    const height = Math.round((width * 9) / 16);
    const yoloxDetector =
      mode === "neural" ? await createYoloxDetector() : null;
    const { rows, throughput } = await processVideoFile(input, {
      mode,
      width,
      height,
      hz,
      yoloxDetector,
    });
    if (outputIdx !== -1) {
      writeFileSync(args[outputIdx + 1], JSON.stringify(rows));
    }
    console.log(JSON.stringify({ input, mode, width, height, hz, throughput }));
    return;
  }

  // Default behavior: regenerate public/run0.json..run5.json identically
  for (let k = 0; k < 6; k++) {
    const { rows, throughput } = await processVideoFile(`public/${k}.mp4`, {
      mode: "color",
      width: 480,
      height: 270,
      sourceFps: 20,
      hz: 10,
    });
    console.log(
      k,
      rows.length,
      `${throughput.msPerFrame?.toFixed(2)} ms/frame`,
      rows.filter((b) => b.t === 2.5),
    );
    writeFileSync(`public/run${k}.json`, JSON.stringify(rows));
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runDefaultCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
