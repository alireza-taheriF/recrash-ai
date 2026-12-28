# YOLOX-Nano Model Card

## Model and Runtime Provenance

- **Model**: Megvii YOLOX-Nano (`0.1.1rc0`), Apache 2.0 (`public/LICENSE-YOLOX`), pinned at `/nano.onnx` and indexed in `public/models/manifest.json`.
- **Integrity**: SHA-256 `c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d`, exact size `3,659,407` bytes. Verified via Web Crypto `SHA-256` and byte-length check on every network fetch, Cache Storage hit (`recrash-models-v1`), and memory-cache read; corrupted cache entries are evicted before execution.
- **Runtime**: ONNX Runtime Web `1.31.1` (MIT, `public/LICENSE-ORT`), pinned WASM artifacts (`/ort.wasm.min.mjs`, `/ort-wasm-simd-threaded.mjs`, `/ort-wasm-simd-threaded.wasm`).
- **Privacy**: All inference runs locally inside the browser worker (`public/worker.mjs`). Only same-origin `GET` requests for pinned model and runtime files are issued; no video, frame bytes, or detections are uploaded.

## Preprocessing, Thresholds, and Postprocessing

- **Input tensor**: `[1, 3, 416, 416]` `float32` NCHW, BGR channel order, top-left aligned nearest-neighbor resize with scale `416 / max(width, height)` and constant `114` padding (bottom padding for landscape frames, right padding for portrait frames). Source indices are clamped to `[0, width - 1]` and `[0, height - 1]`.
- **Decoding**: Grid strides `8, 16, 32` (`3,549` anchors total). Confidence score equals `objectness * max_c(class_score[c])` over supported COCO vehicle classes only: `1` (`bike`), `2` (`car`), `3` (`motorcycle`), `5` (`bus`), `7` (`truck`).
- **Thresholds**: Minimum score `0.25`; class-agnostic Non-Maximum Suppression (NMS) above `0.45` IoU with deterministic score tie-breaking.
- **Box restoration**: Decoded boxes are mapped back to source frame coordinates and clamped to `[0, width] x [0, height]`; non-finite or zero-area boxes are dropped and counted in telemetry (`droppedByBoundsCount`). Downstream analysis preserves the 480-wide analysis raster convention.

## Backends, Fallback, and Mode Separation

- **Backends**: `auto` (probes WebGPU adapter, attempts `webgpu`, recovers automatically to `wasm` on missing API/adapter or session/runtime failure), `webgpu` (recovers to `wasm` unless `allowFallback: false`), `wasm` (SIMD, multi-threaded when `crossOriginIsolated` and `SharedArrayBuffer` are available), and `cpu` (deterministic single-threaded WASM CPU with `numThreads = 1`).
- **Telemetry**: Worker `v2` protocol reports capability probes, streaming download progress (`loadedBytes`, `totalBytes`, `ratio`), `cacheState`, `integrityState`, `requestedBackend`, `activeBackend`, `executionProvidersTried`, `fallbackOccurred`, `fallbackReason`, stage timings, and `rawCandidateCount` / `postNmsCount` / `droppedByBoundsCount`.
- **Color mode separation**: Synthetic RGB color segmentation (`mode: "color-segmentation"`, `provenance: "synthetic-color-proxy"`) is explicitly separated from neural detection (`mode: "yolox-onnx"`, `provenance: "neural-onnx-detection"`). Neural inference never silently falls back to color segmentation.

## Reference Parity and Measured Raw Counts

Measured on FFmpeg-decoded frames from approved local synthetic clips comparing live `public/worker.mjs` (`onnxruntime-web 1.31.1` WASM, GPU disabled) against an independent Python `onnxruntime 1.32.0` (`CPUExecutionProvider`) reference (`tests/agents/02/worker-runtime.test.ts`, `tests/agents/02/reference-parity.test.ts`):

| Approved Frame | Dimensions | Orientation | Raw Candidates (>= 0.25) | Post-NMS Boxes | Labels (Score) | Reference Parity |
|---|---|---|---:|---:|---|---|
| `public/0.mp4` @ `1.0 s` | `480 x 270` | landscape | 0 | 0 | none | exact (0/0) |
| `public/0.mp4` @ `2.6 s` | `480 x 270` | landscape | 17 | 2 | `car (0.515)`, `car (0.472)` | exact counts/labels, `< 1e-3` score, `< 0.05 px` box |
| `public/0.mp4` @ `3.5 s` | `480 x 270` | landscape | 16 | 2 | `car (0.737)`, `car (0.649)` | exact counts/labels, `< 1e-3` score, `< 0.05 px` box |
| `public/1.mp4` @ `2.6 s` | `480 x 270` | landscape | 13 | 2 | `truck (0.584)`, `truck (0.321)` | exact counts/labels, `< 1e-3` score, `< 0.05 px` box |
| `public/0.mp4` @ `3.5 s` (cropped/padded) | `270 x 480` | portrait | 9 | 1 | `truck (0.397)` | exact counts/labels, `< 1e-3` score, `< 0.05 px` box |

## Known Failures and Limitations

- **No real-world detection accuracy claim**: Synthetic clip counts above verify pipeline parity and determinism, not COCO or real traffic Average Precision (AP).
- **Target failures**: Small, heavily occluded, low-light, motion-blurred, sideways-rotated (`90°`), or stylized vehicles may drop below `0.25` and vanish (e.g., `public/0.mp4` @ `1.0 s` returns `0` raw candidates).
- **Class confusion**: Stylized or partial vehicle silhouettes can shift between `car` and `truck` across frames (observed on `public/1.mp4` @ `2.6 s` vs `3.5 s`).
- **WebGPU execution**: The pinned browser runtime ships the WASM bundle (`/ort.wasm.min.mjs`); when WebGPU is unavailable or initialization fails, `public/worker.mjs` recovers to WASM and records `fallbackOccurred: true` with `fallbackReason`.
- **Confidence scores**: Detection scores do not measure physical position or velocity accuracy.

[Ge et al., YOLOX, 2021](https://arxiv.org/abs/2107.08430). See `ASSET_LICENSES.md` and `VALIDATION.md`.
