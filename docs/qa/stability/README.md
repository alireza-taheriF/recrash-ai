# Research prototype stability release

Production `a869dde22efa88e58aaca6f7cdafd653983c0ef7` is active on [ReCrash AI](https://recrash-ai.vercel.app/). Vercel deployment ID `dpl_2XXtd9YgCqNPDXmwFByyh5q2NsFr`.

- Production Chromium 156 on Linux, 17/17 browser groups. The matrix exercised 17 direct routes and viewport widths from 390 to 1920 pixels. The run deliberately disabled WebGL to cover the software fallback. [Machine-readable report](production.json)
- 239 Vitest cases passed across 43 files. The dependency audit reported zero known vulnerabilities at the time of the check. [Test output](vitest.log)
- Production accepted a local MP4, decoded three frames and ran YOLOX-Nano on WASM with zero detections in that segment. The pinned model hash and served WASM MIME types matched. No off-origin requests or network uploads were observed during these tests. The PNG, SVG, GLB and JSON round-trip checks passed. [Smoke test](production-smoke.log)
- A second public run processed the full 6.05 s intersection MP4 at 2 samples/s. YOLOX-Nano returned 19 detections over 13 sampled frames. [Neural run](neural.log)
- The selected PDF and JSON sample both reported Track 2 at 0.00 s with estimated speed 2.95 m/s. This value comes from the calibrated synthetic clip.
- Firefox 162 imported local VP9 WebM and returned 16 painted-target observations from ten frames. WebKit requires additional host libraries. Native Safari, physical phones, WebGPU execution and extended GPU memory stability are outside the verified scope. [Firefox log](firefox.log)
- Browser rerun of the intersection returned 118 painted-target observations. The independent synthetic benchmark matched 118 of 122 observations, with 0.377 m position MAE, 0.610 m RMSE and 0.437 m/s speed MAE. These metrics describe the painted-target pipeline under benchmark conditions. [Protocol and full results](../../../VALIDATION.md)

## Follow-up to the previous acceptance report

| ID | Status in this release | Verified scope |
|---|---|---|
| 02 | Pass | Chromium refused a valid ProRes MOV and offered transcoding guidance. |
| 05 | Pass | The track editor corrected an existing box, renamed a track, undid the edit, restored the saved state and exported a matching audit. |
| 11 | Pass on VFR fixture | Six sampled presentation times agreed with timeline and scene within 1 ms. Long recordings remain untested. |
| 22 | Pass | All 17 direct routes returned HTTP 200 on production. |
| 24 | Pass for tested resources | Six imports and analyses retained one active file URL and zero detector workers after each run. Extended GPU retention is unmeasured. |
| 25 | Pass | The public test imported local media and executed inference with zero prohibited requests. |
| 28 | Pass | Both WASM assets and the pinned model were served on production. The browser reported the actual WASM execution provider. |

[Video timing and resource log](video.log) · [Track editor log](tracks.log) · [Previous acceptance report](../4d7a330/README.md)

## Reproduction

Use Node 24, Chromium, FFmpeg and Python ONNX Runtime for the full suite. Run `npm ci`, `npm test -- --maxWorkers=2 --testTimeout=60000`, `npm run build` and `npm start`. Set `BASE_URL` to the server origin and run the Chromium scripts below. Use `SOFTWARE_VIEW=1` for fallback coverage. Use `BUILD_SHA` to record the deployed commit if it differs from the runner checkout.

```sh
node tests/e2e/matrix.mjs
node tests/e2e/release.mjs
node tests/e2e/neural-example.mjs
node tests/agents/01/browser.mjs
node tests/agents/03/editor.mjs
```

[Workspace screenshot](workspace.png) · [Mobile screenshot](demo-mobile.png) · [Validation screenshot](validation.png) · [Scientific limits](../../../LIMITATIONS.md)

## Guided recording

The public site completed all 12 stages in the recorded run. The resulting 104.5-second MP4 contains only video. Run `BASE_URL=https://recrash-ai.vercel.app MOVIE=/tmp/recrash-guide.mp4 node tests/e2e/guide-record.mjs` to capture a new run.

[Watch the recording](walkthrough.mp4) · [Capture log](walkthrough.log) · [Research proposal](../../Proposal.pdf) · [Outreach drafts](../../Outreach.md)
