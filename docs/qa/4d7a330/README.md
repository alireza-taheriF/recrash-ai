# Acceptance report for main

Main commit `4d7a330de4b1545b69986764efc37be77f4c5c9d` merges [PR #4](https://github.com/alireza-taheriF/recrash-ai/pull/4). The browser matrix and Vitest suite ran independently on the PR head `88b367ee6232ca337f99c9f7d5576dab9bcd3d3b` and on the merged commit.

| Run | Production build | Browser groups | Vitest | Evidence |
|---|---|---|---|---|
| PR head | Pass | 17/17 | 230/230 | [Browser](pr4-qa-report.json), [build](pr4-build.log), [Vitest](pr4-vitest.log), [environment](pr4-environment.txt) |
| Merged main | Pass | 17/17 | 230/230 | [Browser](main-qa-report.json), [build](main-build.log), [Vitest](main-vitest.log), [environment](main-environment.txt) |

The runs used Node v24.22.3 and Chromium 156.0.8078.79 on linux 6.18.64 (x64), serving a fresh production build on loopback. Reproduction commands are `npm run build`, `next start -H 127.0.0.1 -p <port>`, `BASE_URL=http://127.0.0.1:<port> OUT_DIR=<evidence-dir> node tests/e2e/matrix.mjs`, and `npm test -- --maxWorkers=2 --testTimeout=60000`. The reference inference suites require FFmpeg and Python ONNX Runtime. Vercel and other browsers are outside this run. The build reports an unset metadataBase. The main Vitest run warns that the optional ORT JavaScript source map is absent. Neither warning prevented the suites from completing.

The Chromium rerun returned 118 observations with the painted-target mode. Chromium recorded 0 prohibited network requests, 0 uncaught page errors and 0 console errors during the matrix. The PDF and JSON exports agreed on the sample `Track 2 at 0.00 s | speed 2.95 m/s`.

The 17 browser groups cover multiple requirements. The table below maps the original 30 requested acceptance IDs to evidence from those groups and the Vitest suites. The IDs in the older agent QA checklist differ in some rows. **23 requirements passed within the stated scope. 7 have partial evidence.** A local production build does not verify a hosted deployment.

| ID | Required behavior | Status | Evidence and scope |
|---|---|---|---|
| 01 | Import a supported video | PASS | Chromium AT-01/08 loads local H.264 MP4 and VP9 WebM. |
| 02 | Useful error for unsupported media | PARTIAL | Chromium AT-02 verifies the decode error for malformed MP4. A valid container with a browser-unsupported codec was not independently exercised. |
| 03 | Actual inference on a local upload | PASS | Chromium AT-03 runs the pinned ONNX worker on a local clip and observes its model and WASM requests. A zero detection count on the stylized fixture is valid. Agent 02 also checks reference parity. |
| 04 | Persistent vehicle ID | PASS | Vitest AT-04 and Agent 03 verify persistent IDs, crossings and gaps on fixtures. |
| 05 | Manual track correction | PARTIAL | Chromium AT-05 adds a manual observation and rejects malformed edits. A separate browser assertion for replacing an existing observation is still needed. |
| 06 | Expected road coordinates from synthetic references | PASS | Vitest AT-06 and Agent 04 verify normalized DLT and held-out synthetic check points within their documented numerical tolerances. |
| 07 | Reject degenerate calibration | PASS | Vitest AT-07 rejects insufficient and degenerate reference points. |
| 08 | No unsupported metric speed in pixel mode | PASS | Chromium AT-01/08 and Vitest AT-08 verify pixel-space mode without a calibrated projector. |
| 09 | Constant-velocity trajectory | PASS | Vitest AT-09 recovers the fixture speed with tolerance of about 1e-8. |
| 10 | Timestamp-aware acceleration | PASS | Vitest AT-10 and Agent 05 verify acceleration against a known trajectory and irregular timestamps. |
| 11 | Synchronize video, timeline and 3D | PARTIAL | Chromium AT-11 verifies initial time within 0.01 s, the detected overlay, the 3D renderer and timeline controls. Agent 01 checks timestamp and clock behavior in isolation. Whole-session drift across VFR clips is unmeasured. |
| 12 | Occlusion does not create observed boxes | PASS | Agent 03 checks irregular intervals and missed frames without predicted boxes entering the evidence. Vitest AT-12 checks missing derivatives. |
| 13 | Friction changes modeled stop distance | PASS | Vitest AT-13 and Agent 07 check analytical stopping distance and friction sensitivity. Chromium AT-13/14 starts and resets the scenario. |
| 14 | Counterfactual preserves evidence | PASS | Agent 07 tests immutable observations. Chromium AT-13/14 preserves the observed track count. |
| 15 | Reproducible seeded Monte Carlo | PASS | Vitest AT-15 and Agent 06 verify fixed-seed repeatability. |
| 16 | Increased noise widens uncertainty in a controlled case | PASS | Vitest AT-16 and Agent 06 compare the synthetic outputs under controlled noise settings. |
| 17 | Keep benchmark truth out of reconstruction | PASS | Vitest AT-17 and Agents 10/11 verify source separation and execute the encoded-video inference path. This is an application architecture test. |
| 18 | Computed validation metrics | PASS | Chromium AT-18 observes computed MAE/RMSE, adjusts a reference offset and downloads resulting error rows. |
| 19 | Parse CSV and JSON exports | PASS | Chromium AT-20 parses the JSON, checks the CSV schema and reconciles row counts. |
| 20 | PDF contains analysis results | PASS | Chromium AT-20 checks the PDF header, title and notice. Extracted PDF track, timestamp, speed and units match the exported JSON from the same run. |
| 21 | Guided demonstration completes | PASS | Chromium AT-21 traverses the 12 stages, tests keyboard navigation and restarts. This is the manual guided flow. |
| 22 | Deployed deep links | PARTIAL | Chromium AT-22 directly navigates production-build routes on a local server. Public Vercel routes were not tested. |
| 23 | Cancel without freezing | PASS | Chromium AT-23 verifies cancellation and Agent 01 checks cancellation and worker lifecycle. |
| 24 | Release resources on repeated loading | PARTIAL | Chromium AT-24/25 samples heap across four source switches. Agent 01 checks repeated releases in fixtures. Long-runtime GPU memory and repeated project restoration remain unmeasured. |
| 25 | Local processing on public deployment | PARTIAL | Chromium AT-24/25 observes zero prohibited network requests in local production-build runs. Public Vercel verification remains open. |
| 26 | WASM works with WebGPU disabled | PASS | Agent 02 tests forced GPU failure and WASM recovery with actual ONNX reference checks. Chromium AT-03 exercises the WASM asset path. |
| 27 | Desktop, tablet and mobile widths | PASS | Chromium AT-27 verifies layout at 390, 768, 1280, 1440 and 1920 pixels, theme switching and keyboard navigation. Scope is Chromium. |
| 28 | Live deployment loads model and WASM | PARTIAL | Chromium AT-26 checks HTTP responses, WASM MIME type and model hash in the local production build. Public Vercel verification remains open. |
| 29 | All example scenarios playable and labeled | PASS | Chromium AT-29 loads all six clips on the labeled Examples page. Vitest AT-29 verifies associated manifests. |
| 30 | Re-run from encoded benchmark video | PASS | Chromium AT-30 saves, restores and runs the intersection example from its encoded MP4, checks the color detector count, and Agent 11 tests the offline video path. |
