# 0076. Infer a Quick task from its public evidence

**Status** Accepted

Proposed on 2026-12-05. Extends [ADR 0070](0070-authored-simulation.md) and [ADR 0065](0065-sequential-quick-prompt.md).

An operator who had already described a commissioning packet was asked to name its “decision or deliverable.” They needed a candidate question they could inspect and edit. The current public records may support comparing paperwork even when they cannot establish authority to close the packet.

Use the existing scene planner to select excerpts from this case. For a stated task, preserve its intent. For a subject or work description, have the planner select a review, comparison or next step and an exact excerpt from that case. DASH phrases an open question from those selections, labels it as a suggested focus and records its wording as composed. Free-form inferred wording introduced unsupported presuppositions, including an expired certificate that appeared nowhere in the packet. Keep the original evidence available to the candidate. The operator can correct the interpretation directly before requesting business criteria. The previous mandatory question delayed grounded tasks. Domain-specific templates would supply assumptions about unfamiliar workflows.

A task such as “Test our robot” can warrant asking what to check. The operator can answer, or draft from the words already entered. A requested false premise needs a real statement it can contradict. The operator can supply that statement or explicitly drop the condition. Neither route establishes a missing fact. Only submitted answers join the public briefing. Generating a draft uses planning inference and writes no candidate scores.

The interpretation can be too broad, especially when two parties have different goals for the same paperwork. The editable focus and original evidence give the operator an opportunity to correct it before a run. Evaluate this through the [cross-industry scenario](../reviews/outcome-workflow.md#plan-the-workplace-situation-before-writing-a-variation) and the [operator workflow](../reader/src/models.md#simulate-real-world).

Accepted through [PR #91](https://github.com/niksacdev/dash/pull/91), merged as `beae507`.

[ADR 0079](0079-draft-before-asking.md) revises the follow-up interaction while retaining the grounded focus and public-evidence rules.
