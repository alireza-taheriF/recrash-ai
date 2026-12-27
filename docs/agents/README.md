# ReCrash AI assignment board

Each link is a standalone task to give one agent together with AGENTS.md. Rows describe ownership through completion. The current evidence is in PROGRESS.md and ACCEPTANCE_TESTS.md. The initial parallel pass covers only portions of 03, 04 and 11. Other rows are assignments for future passes.

| ID | Owner | Dependencies for integration | Original sections | Acceptance tests |
|---|---|---|---|---|
| [00](00.md) | Architecture and integration | continuous | 0–6, 28–29, 35–37 | 08, 11, 14, 17 |
| [01](01.md) | Video and clock | 00 | 9, 15 | 01, 02, 11, 23, 24 |
| [02](02.md) | Inference | 01 | 4, 10.1 | 03, 23, 26, 28, 30 |
| [03](03.md) | Tracking and corrections | 01, 02 | 10.2 | 04, 05, 12 |
| [04](04.md) | Camera and calibration | 01 | 10.3, 11 | 06–08 |
| [05](05.md) | Trajectories and physical analysis | 03, 04 | 12–13 | 08–12 |
| [06](06.md) | Uncertainty | 04, 05 | 17 | 15, 16 |
| [07](07.md) | Counterfactuals | 05 | 16 | 13, 14 |
| [08](08.md) | 3D rendering | 05, 06, 07 | 14 | 11, 24, 27 |
| [09](09.md) | Workspace and design | 00, 01, 08 | 5–8, 25, 27 | 05, 11, 27 |
| [10](10.md) | Data generation and licenses | 00 | 18–19 | 17, 29 |
| [11](11.md) | Benchmark evaluation | 05, 06, 10 | 18, 20 | 17, 18, 30 |
| [12](12.md) | Reports and local projects | 05–07 | 22, 26 | 19, 20, 24, 25 |
| [13](13.md) | Guided demo and academic materials | 08, 09, 11, 12 | 23–25, 33–34 | 21, 29 |
| [14](14.md) | Multi-camera experiment | validated monocular pipeline | 21 | additional dual-view tests |
| [15](15.md) | Independent QA and release | continuous, 00 signs off | 26–32 | 01–30 |

## Dispatch

Run independent waves as capacity permits. Use fixtures to start before upstream code lands. Merge in dependency order. A failed gate returns to its owner. Do not block the monocular release on 14.

1. Integrator locks the baseline. Start 01, 02 and 10 in parallel.
2. Start 03, 04 and a 15 regression pass.
3. Land 05. Then parallelize 06, 07 and the independent evaluation harness in 11.
4. Integrate 08, 09 and 12, then 13. Re-run 15 on the merged build.
5. Start 14 only after a recorded monocular evaluation. Review release evidence independently.

For a new agent, replace NN and the base SHA in this prompt.

> Work on ReCrash AI assignment NN from commit BASE_SHA. Read AGENTS.md and docs/agents/NN.md. Check existing evidence first. Implement and test the remaining requirements in your scope. Use a separate branch, document unresolved dependencies and return a reviewable diff with exact test output. Do not change another agent's files or expose footage.

Example for three local workers, run once from the repository root in a clean clone. Each worker opens only its own directory.

```sh
git fetch origin main
base=$(git rev-parse origin/main)
for id in 01 02 10; do
  sh scripts/start-agent.sh "$id" "$base"
done
```

## Interfaces to preserve

- Box.t is seconds from the media origin. Existing boxes use a 480-wide analysis raster with preserved aspect. The source of time must accompany any new frame API. Do not mix requested seek times with decoded timestamps.
- Tracking mutates only new batch IDs. Unobserved predictions are internal. Calibration takes [u,v,X,Y] pairs and returns a projector or null. A null projector yields pixel space. Reject invalid projections, never substitute meters.
- Paths keep raw observations and explicit gaps. Missing derivatives must remain unavailable across JSON, CSV and reports. The current Point type is transitional. The integrator owns schema changes.
- Rendering reads state at one canonical time. Physics never reads rendered positions. Simulation takes a snapshot. Evaluation joins results to a separate truth file after inference.
- Include negative cases, data provenance, units, test fixtures, and reproducible settings in each handoff. All acceptance IDs above are obligations, not passing results.
