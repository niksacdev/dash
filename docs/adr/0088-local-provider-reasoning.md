# 0088. Keep provider-emitted reasoning with the issuing case and turn

**Status** Accepted

Adopted in [PR #104](https://github.com/niksacdev/dash/pull/104)

Extends [Pi model turns](0080-pi-agent-provider.md), [the case journey](0081-agent-trace-journey.md) and [tool request evidence](0083-tool-call-evidence.md).

## Decision

Record the reasoning text a serving provider explicitly returns for a model candidate or an agent model turn. A packet reviewer needs to compare the agent’s stated intention with the tool it requested, the evidence delivered to its next model turn and the saved decision. Link each Pi passage to its observed model turn using the pinned release, native run and isolated case session. The trace shows an association with that turn’s tool requests. A model’s account alone cannot establish what caused its decision.

The Pi owner briefly retains bounded, nonredacted passages on a dedicated authenticated endpoint. The DASH runner stores them separately from the public case record. A local read for one run, trace and turn serves the expanded inspector. Direct LM Studio runs read the provider’s typed reasoning channel into the same store. Inference settings remain the operator’s choice. When a provider supplies only counts, a turn cannot be matched, or a passage is unavailable, the operator keeps the public trace and the original grade.

## Alternatives and consequences

Embedding arbitrary passages in the public receipt would place them within reach of exports, automatic Opik delivery and downstream reviewers. Asking another model to explain the choice would create new evidence after the event. Reading model activations would require instrumentation inside a different inference runtime. This approach provides behavioral evidence and a concrete way to test a change using matched runs.

Each turn’s local receipt is bounded. The Pi owner returns up to eight captured turns per case and expires its temporary cache after 24 hours. An older saved case cannot recover text it never recorded. The local workspace database can contain sensitive model output and should be handled accordingly.

[Acceptance scenarios](../reviews/agent-runs-feasibility.md#inspect-provider-emitted-reasoning) · [Operator workflow](../reader/src/agents.md#inspect-why-an-agent-requested-a-tool)
