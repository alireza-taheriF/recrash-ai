# Release limits

This research prototype requires independent verification. Successful software tests are not measurements of accident reconstruction accuracy.

## Motion and calibration

- Use fixed, textured, approximately planar roads. The browser screens up to five pairs of masked background samples. It may miss brief motion or reject a stationary view. An uncertain or unstable result locks physical units. Restored local projects need a fresh screen. Moving-camera stabilization and ego-motion recovery are not part of this release.
- The four-point picking tool and advanced calibration preview use a 480-pixel analysis width. Check every coordinate. Pose and distortion require known parameters. A close four-point fit alone cannot validate a survey. Only pixel and supported four-point fits expose the uncertainty workflow. Its quantiles depend on assumed errors and have no guaranteed coverage.
- Box contact proxies, missed vehicles, truncated tracks, ID switches and irregular sampling can bias derivatives. Playback follows presentation callbacks where supported. Native fallback may use approximate seek time. Observation navigation skips gaps. A sample is not necessarily a video frame.
- Closest approach uses the first two tracks at equal timestamps. Proxy overlap does not establish impact. Dimensions, scenery, reaction delay and road friction are illustrative or assumed. Counterfactuals do not estimate deformation, injury or fault.

## Evidence and generalization

- Benchmark videos are synthetic. Their painted-target results are not YOLOX performance. The neural detector can return no detections even on the intersection example. See VALIDATION.md for denominators and missingness. No independently surveyed traffic study, calibrated coverage claim or permission to redistribute an external accident dataset is supplied.
- Experimental multi-camera tools require a shared coordinate frame and appropriate synchronization. They do not automatically reconstruct arbitrary independent streams. Real-camera validation, automatic synchronization and routine use of triangulation require further study.
- The richer measurement, uncertainty and counterfactual panels expose additional models. Their settings do not automatically replace the primary trajectory filter, PDF plot or basic ghost. The exported scenario summaries describe the current comparison. Rebuild advanced simulations after restoring. The optional rigid-body experiment is not a validated crash model.

## Operation

- A run is limited to 500 MB and 1,800 requested samples. Files above 32 MiB take the native decoding route. Decoding depends on installed codecs. Use CPU only if the GPU provider is unavailable. Firefox passed a local WebM smoke test. WebGPU, Safari, actual mobile devices and M2 Pro performance require separate testing.
- Local project slots include media. Saving overwrites that slot. Deleting the slot removes its stored copy. Browser eviction and clearing site data can remove all slots. JSON contains measurements and metadata without the original video. Matching source metadata is not proof of identity. Imports over 10 MB or with excessive row, track or audit counts are refused.
- The PDF shows a selected source frame and track, plus settings and audit summaries. It does not embed every diagnostic or the live scene. GLB exports proxy geometry. Recording requires WebGL and MediaRecorder. The timeline does not yet include a complete thumbnail editor or every event layer. Full accessibility and cross-browser certification remain open.
