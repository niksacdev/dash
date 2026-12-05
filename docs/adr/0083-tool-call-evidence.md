# 0083. Follow a model's tool request through its next input

**Status** Accepted

The maintainer requested verifiable tool requests and results to diagnose agent behavior.

Extends [Pi provider receipts](0080-pi-agent-provider.md) and the [agent journey](0081-agent-trace-journey.md).

A commissioning reviewer saw that a tool call completed in two milliseconds. Its result identified a packet, but the trace did not establish which packet the model asked for or which result was available when it answered.

## Decision

Capture two different SDK boundaries. Take the model’s requested tool references from the completed assistant message and its received tool-result references from the model input. On execution start, the bundled Pi owner can publish the validated packet identifier. On successful completion it can publish the supported fields of the register record. Preserve a failed tool, a successful search with no matching record, and an unreported result as distinct outcomes. Associate evidence only with its originating run, session and call. Unknown or unrestricted payloads stay at the owner.

Show the request, operation and return together in DASH. Let the reviewer open the model turn that issued the call, the turn that received the result and the final answer when the receipt identifies them. Identify an older receipt that lacks the request or handoff evidence. An observed successful delivery establishes availability to the model. The reviewer can then compare the answer to its source and the pinned grade.

Use native Opik model and tool spans in an operator-initiated sync. Link spans using case-scoped call fingerprints, without sending raw tool arguments or private call IDs. Publish the observed lookup outcome and whether the returned signed-revision list included the required revision. Use reported token measurements once. Keep unmatched partial telemetry and context gaps explicit. Existing completed experiment syncs retain their original receipts.

## Alternatives

A packet ID on a result cannot prove what the model requested. Timestamps alone cannot prove the next model call included a result. Logging whole model messages would expose system instructions, unrelated messages, tools and private model channels. Recording every HTTP poll would add spans without answering these questions. This bounded projection gives up arbitrary payload inspection in exchange for attributable evidence with a clear disclosure boundary.

[Verification scenarios](../reviews/agent-runs-feasibility.md#follow-an-observed-tool-call) · [Pi SDK events](https://docs.pi.dev/latest/sdk#subscribing-to-events) · [Opik traces and spans](https://www.comet.com/docs/opik/tracing/overview)

[ADR 0084](0084-automatic-sync-and-trace-review.md) extends this decision with automatic delivery and analysis of the recorded tool spans.
