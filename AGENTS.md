# ReCrash AI team instructions

Start with [the assignment board](docs/agents/README.md), PROGRESS.md, LIMITATIONS.md, SCIENTIFIC_ASSUMPTIONS.md and the numbered brief assigned to you. Use the existing implementation. Communicate with Alireza in Persian. Write code, reports and documentation in English.

## Working agreement

- One assigned brief per agent. A brief is a scope, not a claim that the work is finished. Pick the first unmet acceptance criterion and deliver a working vertical change with regression tests. Continue through the brief where dependencies permit.
- Start from the agreed base commit. Use a separate clone or worktree and a unique branch per task. Never switch branches inside another agent's workspace. Coordinate before touching another owner's files. Use the numbered test folder tests/agents/NN/ for new fixtures and tests.
- The integrator owns shared entry points, dependencies, lockfile, release configuration, design tokens, schema migrations and PROGRESS.md. Send a typed interface and an integration test if a change requires shared edits. Do not copy entire shared files into your module.
- Use Node 24, npm ci, npm test and npm run build. Run applicable browser checks on an isolated local server. Browser scripts overwrite docs artifacts, so run those in a disposable copy. Do not publish private input footage or incidental screenshots. Preserve unrelated work and keep secrets out of Git.
- Keep observations immutable. Use explicit seconds, units, coordinate frames and provenance. Distinguish observed media, detected boxes, estimates, assumptions, reference truth, simulations and unavailable data in every consumer. Never read synthetic truth in inference, calibration, tracking or reconstruction. Do not infer fault.
- Submit the smallest reviewable change. State base and head commits, exact commands, measured results, failures, remaining requirements and interface changes in the PR or handoff. No forced pushes. Do not declare a brief complete based on compilation alone.
