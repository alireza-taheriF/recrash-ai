# Five-Minute Research Meeting Script

**Presenter:** Alireza Taheri · M.Sc. Student in Artificial Intelligence, Shahrood University of Technology  
**Verified baseline:** ReCrash AI V1.0 prototype (commit `3b6b1c5`; 27 passing Vitest cases across tracking, normalized DLT calibration, kinematics, and evaluation)

---

**0–1 min · Overview & Provenance.**  
Open Overview (`/`).  
“I am Alireza Taheri, an M.Sc. student in Artificial Intelligence at Shahrood University of Technology. I am studying what we can honestly recover from a single fixed camera when physical survey references are scarce. My background in psychology also makes me cautious about inferring driver intent or responsibility. Here the 2D footage and 3D road-plane view share one canonical clock. The left panel is encoded synthetic video; the right view renders estimated road-plane trajectories—never ground truth.”  
Pause and orbit the spatial view briefly.

**1–2 min · Workspace, Detection & Normalized DLT Calibration.**  
Open Workspace (`/workspace`), re-run color analysis, and toggle the four road references.  
“I built the painted-target color detector to isolate projection geometry from learned detection. The local import path also runs YOLOX-Nano on CPU via WASM with motion-predicted Hungarian assignment and a 0.6-second track expiry window, so sampling below 2 Hz warns that observations cannot be linked. Without a survey, the workspace stays in pixel space. Four road correspondences fit a normalized DLT homography via SVD and report condition ratio and bidirectional fit RMSE—but four exact points have zero residual degrees of freedom, so they cannot independently verify survey accuracy.”  
Point to one reference row (`u, v, X, Y`) and note the horizon-rejection safeguard.

**2–3 min · Kinematics & Perturbation Sensitivity.**  
Pause before closest approach and select Track V-01.  
“These tracks are road-contact proxies, and minimum proxy separation does not prove physical contact. Toggling between the short and wide derivative windows shows how smoothing damps pixel noise while suppressing peaks; gaps stay explicitly unavailable rather than interpolated. Under Uncertainty, I perturb image references and box coordinates with seeded uniform draws and refit the homography.”  
Raise pixel $\sigma$ and read the 5–95% empirical speed interval and rejected trial count.  
“These quantiles are conditional on independent zero-mean pixel noise—they omit systematic survey bias and distortion.”

**3–4 min · Counterfactual Braking.**  
Click *What if? Start here*, scrub forward, and lower reaction delay $\tau$.  
“The purple ghost follows a straight-line constant-deceleration law, $d = v\tau + v^2/(2\mu g)$, on level ground. It does not steer or interact with other vehicles. It lets us inspect how assumed delay and friction shift stopping distance—it never infers actual driver reaction, impact force, or fault.”  
Reset the simulation and jump to closest approach for comparison.

**4–5 min · Independent Synthetic Evaluation & Discussion.**  
Open Validation (`/validation`) and slide the first-reference horizontal offset.  
“Evaluation joins reconstructed tracks to a separate truth file strictly after inference and accounts for matched, missing, and excluded rows separately. On the 10 Hz encoded intersection clip, 118 of 122 eligible samples matched (4 missing) with 0.377 m radial MAE and 0.610 m RMSE; partial occlusion gave 117 matches (5 missing), 0.554 m MAE, and 0.806 m RMSE. Moving one reference by even a few pixels visibly shifts radial error. These are development measurements on affine synthetic clips, not real-world accuracy claims. Before collecting consented field footage, what control-survey check or validation design would make the first real experiment most informative?”  
Leave the remaining time for feedback.
