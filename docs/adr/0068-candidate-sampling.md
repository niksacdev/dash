# 0068. Start an iteration with candidate inference settings

**Status** Accepted

The maintainer requested an explicit iteration loop with editable candidate inference settings on 2026-12-04.

Extends [automatic run versions](0063-automatic-run-versions.md), [repeat comparisons](0057-repeat-quick-comparisons.md) and [shared setup](0041-shared-run-setup.md). An operator needs to test whether sampling helps a candidate produce better answers under a fixed business policy.

**Start next iteration** opens the source setup. The operator can keep the prompt and change temperature, top-p or top-k for supported candidate runtimes. Quick compare and Dataset run share the controls. Preserve the baseline and record a child in its series on launch. Both candidate lanes use the same settings. Sampling has no effect on the expert, planner or grader. Keep explicit options in the run manifest, comparison evidence and opt-in Opik synchronization.

Use the intersection of supported controls for the selected runtimes. LM Studio's official SDK, its native and compatible chat transports and Ollama use different field names. Translate only at dispatch. Other configured compatible endpoints have no verified per-model sampling contract in DASH. A rejected option needs an explicit correction before launch. Keep historical temperature zero for default runs. Omit unspecified top-p and top-k so the runtime retains its configured defaults. For repeats, distinguish an omitted settings object (inherit) from an explicit empty one (reset). Include settings in launch idempotency checks.

The operator can change several factors in an iteration. Show those changes together and permit a controlled model comparison only when its other recorded conditions agree. Keeping one settings profile across both lanes makes that comparison interpretable. Per-lane overrides and automatic searches would introduce confounders and extra inference cost.

[Acceptance and critic findings](../reviews/run-series.md#iterate-on-candidate-sampling) · [Operator instructions](../reader/src/results.md#start-the-next-iteration)
