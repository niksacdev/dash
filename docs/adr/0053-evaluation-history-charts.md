# 0053 · Interpret a model comparison in Run history

**Status** Proposed

An earnings evaluator needs to distinguish two models that each failed every full-case check. The earlier rate cards gave equal emphasis to model token counts, routing and correctness. A zero offered no route to the case that caused it.

Use recorded scenario receipts for a stacked breakdown of passed, failed and unscored cases, with grouped failure reasons linking to a saved example. Show the denominator for each routing flag separately. Present a conventional task-quality versus median-latency scatterplot using the same cases across candidates, with explicit start state and sample size. Keep native usage in a secondary table. Reviewing stored evidence is local and makes no model calls.

A single speed-quality index would impose an unapproved exchange rate between correctness and seconds. A Pareto frontier or fitted trend for two models would imply evidence beyond those observations. The operator can read both axes and inspect the cases behind them. This adapts the [Pipette comparison approach](https://www.liquid.ai/blog/pipette-on-device-ai-benchmarking-by-liquid-ai) to domain grades. Historical results retain their original rules.

The product critic requested a visible difference between zero passes and missing grades, with routing explicitly described as potential workload. The technical critic traced the full-record rule and verified that parsing errors can precede factual checks. Test the case with two failed models and separate causes, mismatched starts, partial coverage and missing routing observations. See the [operator guide](../reader/src/results.md#interpret-model-comparisons-in-run-history).

Extends [0042](0042-motorsport-timing-display.md) and [0051](0051-response-timing.md). The named across-run comparisons continue under [0052](0052-run-series.md).
