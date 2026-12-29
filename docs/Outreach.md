# Independent Project Discussion Drafts

**STATUS: UNSENT DRAFTS ONLY. Never send automatically.**  
The [public demo](https://recrash-ai.vercel.app/demo) and [release evidence](qa/stability/README.md) are available. Review manually and attach `docs/Proposal.pdf` and `docs/qa/stability/walkthrough.mp4` only after personal verification.

## 1. Professor Ayman Habib | Purdue University

**Verified affiliation:** Thomas A. Page Professor of Civil Engineering (Interim Head, Lyles School of Civil and Construction Engineering; Associate Director, Joint Transportation Research Program), Purdue University  
**Profile:** [Faculty profile](https://engineering.purdue.edu/CCE/People/ptProfile?resource_id=111817)

**Subject:** Reference geometry for a fixed-camera road-plane experiment

Dear Professor Habib,

I am Alireza Taheri, an M.Sc. student in Artificial Intelligence at Shahrood University of Technology. I have built a browser-based research prototype (ReCrash AI) that estimates planar vehicle trajectories from a single stationary camera using normalized DLT homography estimation with condition-ratio and bidirectional fit diagnostics. Because four exact road correspondences leave zero residual degrees of freedom, a fit can appear numerically clean while degrading rapidly outside the surveyed hull.

I am interested in your photogrammetry and mobile-mapping calibration work at Purdue. For a first controlled experiment comparing compact and distributed reference layouts against independent check points, would you be willing to suggest one practical criterion for designing a defensible control survey?

Best regards,  
Alireza Taheri  
M.Sc. Student in Artificial Intelligence, Shahrood University of Technology

---

## 2. Professor Darcy Bullock | Purdue University

**Verified affiliation:** Lyles Family Professor of Civil Engineering and Director of the Joint Transportation Research Program, Lyles School of Civil and Construction Engineering, Purdue University  
**Profile:** [Faculty profile](https://engineering.purdue.edu/CCE/People/ptProfile?resource_id=2005)

**Subject:** Accounting for missed observations in fixed-camera intersection evaluation

Dear Professor Bullock,

I am Alireza Taheri, an M.Sc. student in Artificial Intelligence at Shahrood University of Technology. Your work on intersection operations and transportation safety analytics at Purdue prompted a methodological question about validating a stationary-camera trajectory prototype I have developed. In encoded synthetic tests at 10 Hz, partial occlusion raised radial position MAE from 0.377 m (118/122 matched, 4 missing) to 0.554 m (117/122 matched, 5 missing), showing that matched-only averages obscure missed observations.

For an initial field study with consented stationary footage, would you recommend benchmarking crossing-time distributions against independent signal-system logs first, or prioritizing surveyed ground-control check points for spatial accuracy? I would appreciate any brief guidance on choosing an appropriate operational baseline.

Best regards,  
Alireza Taheri  
M.Sc. Student in Artificial Intelligence, Shahrood University of Technology

---

## 3. Professor Srinivas Akella | UNC Charlotte

**Verified affiliation:** Professor of Computer Science, College of Computing and Informatics, University of North Carolina at Charlotte  
**Profile:** [Faculty profile](https://cci.charlotte.edu/directory/srinivas-akella/)

**Subject:** Conservative separation checks for uncertain planar vehicle tracks

Dear Professor Akella,

I am Alireza Taheri, an M.Sc. student in Artificial Intelligence at Shahrood University of Technology. Your work on geometric algorithms and motion planning at UNC Charlotte motivated me to reach out regarding a monocular trajectory reconstruction prototype I am building for transportation safety research.

Currently, the prototype reports minimum Euclidean distance between sampled road-contact proxies, propagates independent image-coordinate noise into empirical speed quantiles, and visualizes a straight-line braking counterfactual. Because minimum proxy distance ignores vehicle footprint orientation and heading uncertainty, would you recommend testing a conservative swept-footprint separation bound as the next geometric experiment, or starting with a simpler bounded-uncertainty baseline?

Best regards,  
Alireza Taheri  
M.Sc. Student in Artificial Intelligence, Shahrood University of Technology
