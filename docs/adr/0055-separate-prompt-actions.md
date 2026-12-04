# 0055 · Separate prompt generation, revision and metric suggestions

**Status** Accepted

Nik requested separate generation and optional optimization on 2026-12-03. Extends [0054](0054-quick-prompt-optimization.md).

## Decision

Quick compare generates the first editable candidate task with the domain writer. Suggest Metrics owns the expert and audit calls that propose evaluation checks. Prompt review can request a wording alternative using the current edited task. Approval pins the chosen version. Each successful optimization prepares a separate draft, so declining it or failing to produce a usable alternative preserves the current task.

A single planning action was shorter to implement but an operator could not tell whether it changed their task or scoring criteria. Repeating the original design pipeline also risked regenerating a structured response schema or passing evaluator targets into candidate preparation. The technical and product reviews traced both problems. The new action uses the existing planning route with a narrow input, cancellation, local-first fallback policy and query measurements.

A proposed metric needs an observable answer-level criterion, evidence and comparison method. Aggregation requires its eligible population and coverage. A comparator or calibrated judge still needs to be attached before interpreting a result. See the [workflow specification](../reviews/outcome-workflow.md#generate-optimize-and-score-separately) and [operator guide](../reader/src/models.md#optimize-a-business-objective).
