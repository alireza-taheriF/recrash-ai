// Serve the matching runtime lazily and locally. npm ci verifies the lockfile.
import { copyFileSync } from "node:fs";
for (const name of ["ort.webgpu.min.mjs", "ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm"]) {
  copyFileSync("node_modules/onnxruntime-web/dist/" + name, "public/" + name);
}
