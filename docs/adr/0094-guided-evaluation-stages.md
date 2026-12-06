# 0094 · Guide an evaluation from input to execution

**Status** Accepted by maintainer request, December 6, 2026.

An evaluator comparing two handoffs needs to choose the evidence, candidates and scoring rule before dispatching inference. The earlier combined launch screen made it hard to find the next action or distinguish optional controls from required inputs.

Quick compare, Agent EvalBench and Dataset run now use one four-stage navigator. **Choose input** owns the task or snapshot and any prompt preparation. **Choose models** or **Choose agents** owns the lineup. **Choose graders** owns rubric approval and private evidence. **Execute** shows the planned work and hosts the only candidate launch action. An operator can return to an earlier stage without launching a run. Persist the stage alongside each draft and provide a reachable entry point for older drafts.

This extends [shared run setup](0041-shared-run-setup.md) and updates the case presentation in [model identity and response timing](0051-response-timing.md). Reuse the same report and trace controls across candidate types. Display the saved response under the runtime identity, show case-level score context and open detailed grades, latency, configuration or traces on demand. Use text, theme tokens and translucent surfaces in place of racer photography.

Keeping every control on screen would make the same data available but retain the reported navigation problem. Independent wizards would duplicate validation and draft handling. The shared stages keep eligibility, scoring preflight, provider submission and immutable run records in their existing owners.

[Operator walkthrough](../reader/src/models.md#finish-an-approved-quick-evaluation) · [Desktop regression](../../dash-desktop/test/workflow-smoke.cts)
