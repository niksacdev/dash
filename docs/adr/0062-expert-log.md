# 0062. Review trace-linked expert observations locally

**Status** Accepted

Adopted on 2026-12-04 in [PR #71](https://github.com/niksacdev/dash/pull/71) at `93b42ec`.

A run can identify which rubric scored an answer below its threshold. Operators need a durable way to investigate those failures across scenarios and give developers reviewed findings.

Extend [shared grading evidence](0045-shared-grading-evidence.md) and [saved-answer challenges](0044-challenge-a-verdict.md). Project the original case grade and trace into a local review queue using the pinned case, candidate and grader identities. Keep the proposed investigation separate from the observation and the reviewer’s decision. The local expert designs a paired test by selecting a domain-specific input variation, comparison target and cited observations from the actual trace and rubric receipt. Only recognized runner steps are recorded, in their original order. Optional expert wording is validated against the available citations. Preserve its source and version. A structured offline suggestion remains available when local inference is unavailable.

The existing Opik experiment and trace integration continues to own external observability. Remote annotation queues require a synchronized object and a live destination. A local review decision must also work for unsynchronized runs without disclosing case contents. This review queue neither rescores the case nor modifies the expert or candidate.

See the [workflow and critic findings](../reviews/expert-log.md) and [operator guide](../reader/src/results.md#review-the-expert-log).
