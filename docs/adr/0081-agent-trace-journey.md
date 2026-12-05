# 0081. Navigate saved agent traces by execution step

**Status** Accepted

The maintainer requested a sequential journey for agent traces.

Extends [Agent EvalBench](0078-agent-evalbench.md) and [provider trace receipts](0080-pi-agent-provider.md).

## Decision

Show a selectable execution journey for the case and candidate the reviewer opened. Pair an ordered step list with a detail panel for the selected step. Identify the origin of each observation and place the original DASH grading after the agent outcome. Reuse the saved case renderer, grader receipts and public trace projection. The viewer reads local records, including runs captured before model-turn telemetry existed.

An elapsed-time waterfall requires comparable clocks and span boundaries. A turn assigned by the owner establishes which model issued a tool call, while recorded start and end events can overlap with other calls. Use those relationships and expose the available measurements. Give events of uncertain position their own group. Independent grading and later SME review retain their own attribution.

The design follows Opik’s step-level inspection, Langfuse’s overview and observation detail, and LangSmith’s request-to-answer trajectory. Evidence and alternatives are in the [operator scenario](../reviews/agent-runs-feasibility.md#read-one-case-as-a-journey). [Opik trace inspection](https://www.comet.com/docs/opik/tracing/overview) · [Langfuse trace view](https://langfuse.com/changelog/2026-11-20-redesigned-trace-view) · [LangSmith trajectory](https://docs.langchain.com/langsmith/trace-with-langgraph)
