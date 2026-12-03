# 0052 · Persistent local run series

**Status** Proposed

To follow a model or deployed endpoint across experiments, store a named series with a stable UUID, explicit saved run and candidate baseline, and unique membership per run and candidate. Membership is additive to immutable manifests. Capture compact, original business grades and version receipts at attachment. Store a local comparison fingerprint to detect changed cases, private evidence or scoring policy. Show scores with coverage and withhold numerical deltas where evidence differs.

A parent run describes a rerun, a trace describes one invocation, and an Opik experiment describes one evaluation lane. None covers an operator's chosen series across independent evaluations. Keep the series local, link the original reports, and preserve the existing explicit Opik sync.

Extends [0047 · Weighted scenario rubrics](0047-weighted-scenario-rubrics.md). See the [operator scenario and critic review](../reviews/run-series.md).
