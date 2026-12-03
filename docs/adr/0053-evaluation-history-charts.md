# 0053 · Interpret a model comparison in Run history

**Status** Accepted

Nik selected Run history for the model comparison and requested a visible list grouped by run series on 2026-12-03. [Implementation and review in PR #61](https://github.com/niksacdev/dash/pull/61).

An earnings evaluator needs to distinguish two models that each failed every full-case check. The earlier rate cards gave equal emphasis to model token counts, routing and correctness. A zero offered no route to the case that caused it.

Use recorded scenario receipts for a stacked breakdown of passed, failed and unscored cases, with grouped failure reasons linking to a saved example. Show the denominator for each routing flag separately. Present a conventional task-quality versus median-latency scatterplot using the same cases across candidates, with explicit start state and sample size. Keep native usage in a secondary table. Reviewing stored evidence is local and makes no model calls.

A single speed-quality index would impose an unapproved exchange rate between correctness and seconds. A Pareto frontier or fitted trend for two models would imply evidence beyond those observations. The operator can read both axes and inspect the cases behind them. This adapts the [Pipette comparison approach](https://www.liquid.ai/blog/pipette-on-device-ai-benchmarking-by-liquid-ai) to domain grades. Historical results retain their original rules.

The product critic requested a visible difference between zero passes and missing grades, with routing explicitly described as potential workload. The technical critic traced the full-record rule and verified that parsing errors can precede factual checks. Test the case with two failed models and separate causes, mismatched starts, partial coverage and missing routing observations. See the [operator guide](../reader/src/results.md#interpret-model-comparisons-in-run-history).

Extends [0042](0042-motorsport-timing-display.md) and [0051](0051-response-timing.md). The named across-run comparisons continue under [0052](0052-run-series.md).

## Selecting a saved run

Keep one list in Run history. Group runs by explicit correlation ID and preserve multiple series memberships. Present each run once per series and keep independent runs visible. Selecting a row preserves a direct link and shows its report in place. The industry filter also applies to the list. Open a series for comparisons with its pinned baseline.

The membership query reads only run IDs, series IDs and names in bounded batches. A failed or older grouping service leaves the run list usable and marks membership unavailable. The product critic identified deep links, duplicate candidate lanes and the missing-service state as acceptance cases. The technical critic verified the existing run-to-series index supports this read without loading candidate receipts.
