# ReCrash AI

[Live application](https://recrash-ai.vercel.app/) · [Guided demo](https://recrash-ai.vercel.app/demo) · [Workspace](https://recrash-ai.vercel.app/workspace) · [Validation](https://recrash-ai.vercel.app/validation)

[Agent assignments](docs/agents/README.md) · [Integration agreement](AGENTS.md) · [Progress](PROGRESS.md)
Reconstruct the moment. Understand the impact.

Independent research prototype by Alireza Taheri. A fixed-camera browser lab for examining what assumptions turn pixel tracks into road-plane estimates. Research prototype. Results require independent verification.

![Working application](docs/home.png)

## Run
Use Node 24 and npm. Run `npm ci`, then `npm run dev`. For production run `npm run build && npm start`. Open http://localhost:3000/demo or /workspace. Deployment instructions are in DEPLOYMENT.md. The ONNX weights and CPU runtime are included. No Python service or API key is required.

Use modern Chromium with WebAssembly SIMD, workers and H.264 playback. Pick a short local clip, set your interval and sample rate, then run YOLOX. Small compatible clips use indexed presentation times. Check the reported timing mode after each run. A count of zero is a possible result. After a successful stationary-camera screen, click four known ground points and fill their coordinates in meters. Only use stationary views and locally planar roads. Pause on an observation to inspect conditional quantiles or simulate braking.

## Evidence
The default synthetic demo is precomputed by decoding MP4 and extracting painted regions. Re-run it in the workspace. The color detector and the general YOLOX detector are different methods. See [measurements](VALIDATION.md), [limits](LIMITATIONS.md), [104.5-second production walkthrough](docs/qa/stability/walkthrough.mp4), [proposal](docs/Proposal.pdf) and [technical summary](ARCHITECTURE.md).

## Reproduce
Run `npm test -- --reporter=verbose --silent=false`. Rebuild videos with `python research/generate.py` and analyze with `node research/process.mjs`. See REPRODUCIBILITY.md for dependencies, browser checks and limitations.
