# 0106. Link agent improvement experiments to observed execution

**Status** Proposed

Extends [tool evidence](0083-tool-call-evidence.md), [improvement verification](0085-verify-an-agent-improvement.md) and [checkpoint credit](0067-checkpoint-credit.md).

An agent developer reviewing a GDPval run needs to decide whether to change a release, repair a grader, or gather more evidence. In the automotive purchasing benchmark, a generation-length stop left a case without a final answer. A different case had a saved answer and an invalid binary judge verdict. Combining these outcomes would direct the developer to the wrong component.

## Decision

Use the existing saved report and case inspector. Attribute an observation to the deployed release and recorded case. Offer a change to test with the same input and business checks. Keep judge failures on saved answers independently actionable. A new GDPval grader revision constrains its binary checkpoint answers to the two published anchors. A missing verdict leaves the total unscored. Keep historical assessments available for comparison.

Publish two independent Pi examples. Commissioning v3 splits checklist requirements and signed inventory into two tools. Capture the order in the model request and the requested calls from the returned model message. Compare both orders within repeated, isolated trials on each question. Report the quality of the final answer alongside the choice. An ordinary run with a single order cannot establish position bias.

The Financial Services coordinator asks a ledger specialist to review an invoice. Pi owns both agents, their tools, their model configuration and the read-only synthetic ledger. The owner records the actual child input, nested model turns, lookup events, and bounded reply within the parent delegation. DASH links the return to a subsequent coordinator turn only when that turn's input names the same tool result. Treat the child's call IDs as local to that invocation. Keep child details on the device and exclude them from diagnostic exports and Opik payloads. Link a child failure to the parent operation independently of whether the coordinator produced a final answer.

## Alternatives and trade-offs

The existing Pi SDK can run the specialist as a second agent. A new orchestration service would add another deployment and a new trust boundary for a single read-only lookup. Reusing the journey preserves existing keyboard controls and offline inspection. A generic full-message trace would collect invoice content, private model text and tool arguments unnecessarily. Bounded, occupation-specific field projections limit the sample to its three public invoice IDs. An actual customer deployment needs a corresponding owner-approved projection before sharing additional details.

The product review required separate tests of business correctness and selection, paired rotations, visible missing evidence and a separate Finance flow. The technical review identified reused call IDs, false parent/child attribution, release identity and double-counted usage. Pin each deployment, qualify child events by parent call and child execution, and keep child observations out of coordinator turn totals.

[Operator examples](../reader/src/agent-fixtures.md) · [Report and replay](../reader/src/results.md) · [Acceptance scenarios](../reviews/agent-runs-feasibility.md#tool-selection-and-financial-delegation)
