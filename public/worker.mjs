import { detect } from "./color.mjs";
let model, ort;
async function init() {
  ort = await import("./ort.wasm.min.mjs");
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL("/", location.href).href;
  let bytes = await (
    await fetch("/nano.onnx", { cache: "force-cache" })
  ).arrayBuffer();
  let digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  if (
    digest !==
    "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d"
  )
    throw Error("Model integrity error");
  model = await ort.InferenceSession.create(bytes, {
    executionProviders: ["wasm"],
  });
}
self.onmessage = async ({ data: { data, w, h, color } }) => {
  try {
    if (color) return postMessage(detect(data, w, h));
    if (!model) await init();
    const size = 416,
      N = size ** 2,
      r = size / Math.max(w, h),
      a = new Float32Array(3 * N).fill(114);
    for (let y = 0; y < Math.floor(h * r); y++)
      for (let x = 0; x < Math.floor(w * r); x++) {
        let j = (Math.floor(y / r) * w + Math.floor(x / r)) * 4;
        for (let c = 0; c < 3; c++) a[c * N + y * size + x] = data[j + 2 - c];
      }
    let out = (
      await model.run({
        [model.inputNames[0]]: new ort.Tensor("float32", a, [1, 3, size, size]),
      })
    )[model.outputNames[0]].data;
    let boxes = [],
      i = 0;
    for (let s of [8, 16, 32])
      for (let y = 0; y < size / s; y++)
        for (let x = 0; x < size / s; x++, i += 85) {
          let c = [1, 2, 3, 5, 7].reduce((u, v) =>
              out[i + 5 + u] > out[i + 5 + v] ? u : v,
            ),
            score = out[i + 4] * out[i + 5 + c];
          if (score < 0.25) continue;
          let W = (Math.exp(out[i + 2]) * s) / r,
            H = (Math.exp(out[i + 3]) * s) / r;
          boxes.push({
            x: ((out[i] + x) * s) / r - W / 2,
            y: ((out[i + 1] + y) * s) / r - H / 2,
            w: W,
            h: H,
            score,
            label: ["", "bike", "car", "motorcycle", "", "bus", "", "truck"][c],
          });
        }
    let keep = [];
    for (let b of boxes.sort((a, b) => b.score - a.score)) {
      if (
        !keep.some((a) => {
          let overlap = (k) =>
            Math.max(
              0,
              Math.min(
                a[k] + a[k === "x" ? "w" : "h"],
                b[k] + b[k === "x" ? "w" : "h"],
              ) - Math.max(a[k], b[k]),
            );
          let I = overlap("x") * overlap("y");
          return I / (a.w * a.h + b.w * b.h - I) > 0.45;
        })
      )
        keep.push(b);
    }
    postMessage(keep);
  } catch (e) {
    postMessage(String(e));
  }
};
