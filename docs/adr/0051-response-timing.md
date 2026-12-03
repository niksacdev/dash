# 0051 · Model identity and timing in finished evaluations

**Status** Accepted

[Merged PR #58](https://github.com/niksacdev/dash/pull/58) shipped this change on `main` at `5d382c3`.

DASH records response latency per request. A model already resident in LM Studio can return sooner than one loaded on demand. The roster snapshot can predate dispatch by several cases.

Keep the request clock comparable across releases. Bound a read-only local residency observation near dispatch, or use the checked SDK instance. Preserve the measurement source, including a native load event when available. Show preparation and provider phases with their own boundaries. Compare like starts in history. Reuse a single response card with stable lane identity and case evidence in both workflows.

Using elapsed-time thresholds or cached-token counts would guess residency. Forcing a load would change the experiment. An animated podium would suggest a rank even when the scorecard withholds a verdict. The chosen design spends one bounded inventory read on eligible local requests and can leave stages unmeasured.

Extends [0042 · Motorsport timing display](0042-motorsport-timing-display.md). See the [scenario and critic review](../reviews/response-timing.md).
