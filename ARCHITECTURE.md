# Technical summary

Next.js App Router serves a client-side React lab. Object URLs feed HTMLVideoElement. A single canvas frame at a time enters public/worker.mjs for CPU inference or synthetic color detection. YOLOX uses the same browser sample loop as color mode. The local ONNX session is terminated with its worker. No footage upload handler exists. IndexedDB stores one optional project copy, including the video. Restore recovers tracks and calibration, not every UI preference.

src/core/math.ts owns association, projection, motion and uncertainty. Scene.tsx uses Three.js vectors and SVG projection of extruded boxes. This software renderer works without WebGL. App.tsx orchestrates transport, calibration, editing and reports. Info.tsx includes the evaluation view, the only application consumer of truth data beyond download links. Separation is by module convention, not a security sandbox.
