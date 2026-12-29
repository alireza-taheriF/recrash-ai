Empty workspace. Initialized dedicated Git repository. Checking dependencies.
Generated six synthetic clips and standalone truth files. Offline color extraction ran against encoded pixels. Bundled official nano model and WASM. Added projective calibration, local derivatives and seeded perturbations.

Phases 0–3 partial. Next production build and local sampling verified. Corrected initial video seek after screenshot inspection.
Phases 4–8 partial. CPU ONNX and color workers, ID association, manual points, calibration, projected motion, sensitivity and straight braking implemented. Four bus samples returned one persistent ID.
Phases 9–10 partial. Measured development errors, CSV, JSON, PDF and methodology delivered.
Phase 11 deferred pending real monocular validation and data rights.
Phases 12–13 partial. Guided steps, ten Vitest cases, Playwright checks, five widths and visual review. npm audit --omit=dev reported zero vulnerabilities.
Phase 14 blocked. GitHub createRepository denied and Vercel not connected. Private Cloud preview verified on port 3000.
Phase 15 local recording verified at 100 seconds. Proposal, meeting notes and unsent drafts prepared.
Next steps and gaps are enumerated in LIMITATIONS.md and ACCEPTANCE_TESTS.md. Start with frame timestamps, robust calibration and held-out evaluation before extending to two cameras.

## First parallel integration from 8b596a6

GitHub publication succeeded on main after the earlier repository creation failure. Vercel deployment remains outstanding. [Assignment board](docs/agents/README.md) defines 16 scopes including integration and QA.

- 03 delivered Hungarian assignment with predicted centers and overlap. Five focused tests pass. The 0.6 s identity expiry, manual lifecycle and Kalman work remain open.
- 04 delivered normalized DLT, conditioning and in-sample bidirectional residuals. Four focused tests pass. The UI still takes four points. Independent checks and robust outlier rejection remain open.
- 11 delivered independent evaluation with missing and excluded counts. Eight focused tests pass. Fixed 10 Hz painted-target protocol only.
- 00 connected modules, calibration diagnostics and low-rate warnings. npm test passed 27 cases in four files. Production build and both Chromium scripts passed in a disposable copy using port 3045. Color re-run returned 118 observations. Four YOLOX seeks on the synthetic clip returned zero. These results do not validate real-world tracking.
- Worktree setup tested with assignments 01 and 02 in a temporary clone. Next independent assignments are 01, 02 and 10. No background agents are scheduled.

## Architecture and session integration (00 from 3b6b1c5)

- Extracted monolithic `src/App.tsx` lab shell into modular feature components under `src/app/lab/` (`NavigationHeader`, `HeroSection`, `DemoBar`, `AnalysisToolbar`, `ViewportSplit`, `CalibrationPanel`, `TracksPanel`, `UncertaintySimPanel`, `ProjectActionsBar`, `format`), preserving all routes, dark/light themes, and existing UI contracts.
- Added Zod-validated versioned `AnalysisSession` schema (`schemaVersion: "2.0"`) in `src/types/session.ts` and Zustand store (`createLabStore`) in `src/app/session.ts` with source identity, calibration metadata, evidence provenance, structured edit history, and a single canonical clock (`time`, `duration`, `playing`, `rate`, `sampleHz`, `timeSource`).
- Implemented atomic source switching with monotonic `sourceToken` gating to discard stale async precomputed/analysis callbacks across source changes, plus backward-compatible migration (`parseAndMigrateProject`) from legacy v1.0 IndexedDB projects into v2.0.
- Added canonical observation selection (`selectCurrentObservations`, `selectTrackObservation`) and zero-`dt` derivative guards in `src/core/math.ts` so viewport overlays, 3D scene, telemetry inspector, JSON exports, and CSV exports resolve the same observation while keeping missing derivatives unavailable (`NaN`/`null`/empty CSV cell).
- Verified with Node v24.1.0: `npm test` passed 34 tests across 5 files (including 7 new regression tests in `tests/agents/00/session.test.ts`), `npx tsc --noEmit` passed, `npm run build` succeeded, and all 12 Next.js routes returned HTTP 200 on `next start`. Browser automation (`tests/browser.mjs`, `tests/check.mjs`) was blocked in this sandbox by Chromium policy (`net::ERR_BLOCKED_BY_ADMINISTRATOR` on localhost) and must be re-run in an unrestricted browser environment.

## Integration of the 16 agent deliveries

All 16 numbered deliveries are present on the integration branch. Fourteen were merged from their GitHub commits. Agent 06 was applied from its original patch and 14 was imported from its source archive. The GitHub version of agent 08 (b6c3ced) is active. The alternative renderer (331e4e7) changes the same interfaces and is preserved in the delivery archive for separate review.

The workspace now invokes detailed video decoding, trajectory measurements, counterfactual and uncertainty panels, the validation dashboard and the interactive methodology. The experimental multi-camera lab has a separate route. Tracking metrics were moved out of the inference module and remain accessible as an evaluation API. The WebCodecs attempt is limited to 32 MiB for local file buffering. Larger files use native decoding.

228 Vitest tests passed across 40 files using Node 24, FFmpeg, Chromium and Python ONNX Runtime. The recorded command was PYTHONPATH=/tmp/recrash-python npm test -- --maxWorkers=3 --testTimeout=60000.

The integrated branch still needs end-to-end scientific validation and production deployment. Some delivered controls remain standalone modules, including the advanced calibration and track editor panels, the replacement workspace shell, guided demo controller and versioned report and storage interfaces. Their existence and module tests do not establish that the main lab uses them. Benchmark outputs from deliveries need independent review before making accuracy claims.

### Browser verification

The production build passed. The full Chromium run passed 16 of 17 groups on 306fd79, including synchronized video and WebGL, the guided demo, all measured viewport widths, report downloads, cancellation, live ONNX execution and privacy monitoring. Local clip switches recorded 0 third-party requests and 0 page or console errors. The model executed successfully and returned zero detections on the sampled stylized clip.

The remaining group exposed a restore bug. The saved precomputed synthetic session incorrectly switched from the color detector to YOLOX. On b9d8a77, the focused Chromium rerun saved, restored and analyzed the session using WebCodecs and returned 118 detections. No uncaught page error was observed in that rerun. The full matrix and focused rerun cover these checks across two builds.

The full Vitest suite passed 229 cases across 40 files after bounding the independent Python ONNX reference to one thread. The session suite subsequently passed all eight cases, including the added restore regression. The synthetic dataset pytest suite passed seven cases. The dual-camera synthetic benchmark ran successfully. No real-world accuracy or production deployment claim follows from these checks.

The integration commit is available through draft PR #3. Review the unconnected controls noted above and any scientific acceptance criteria beyond these checks before promoting the branch to main.

## PR #4 acceptance

- [x] Run the full browser matrix on the PR head. 17/17 groups passed.
- [x] Merge PR #4 and rerun production build, browser matrix and Vitest on main at `4d7a330`.
- [x] Record each of the 30 original acceptance criteria with its scoped result, commit, test environment and evidence. See [the report](docs/qa/4d7a330/README.md).

## Production stability release

- [x] Integrate video timing and cleanup, CPU/WASM provider selection, persistent track corrections and advanced calibration with camera-motion screening.
- [x] Connect observation playback, the guided demo, local project transfer and visual exports.
- [x] Verify public Vercel deployment at `a869dde` with 17 browser groups and 239 local Vitest cases. Close the seven previously partial cases within the documented test scope.
- [ ] Verify native Safari, physical mobile devices, WebGPU and extended GPU resource behavior.
- [ ] Validate on independently surveyed footage with documented reuse rights, including moving-camera behavior and calibrated uncertainty coverage.

See [the production evidence](docs/qa/stability/README.md) and [the scope limits](LIMITATIONS.md).
