# 0073. Link improvement feedback to the component and original score

**Status** Accepted

Extends [0062 · Expert Log](0062-expert-log.md) and [0044 · Saved-answer challenges](0044-challenge-a-verdict.md).

## Context

An operator reviewing an incorrectly accepted part needs to distinguish the model's answer from a grading mistake. A log containing only below-threshold totals and general suggestions hides false passes and gives the team no specific component to change.

## Decision

Use the original case, candidate trace and pinned business check as the unit of review. Group the review queues by business domain. Expose relevant model, external agent, dispatched prompt, graded rule or judge identities alongside the evidence and a test for each proposed change. Use the same local score receipt for both automatic failure review and manual review of a passing score.

Keep original scores immutable. A human correction records the reviewer as identified by the operator, the target, supporting evidence and, for a judgment dispute, the score that the reviewer expected. A correction can be tested by revisiting the saved answer with a separately versioned grader. Testing a changed candidate or prompt requires a fresh run. Raw local evidence belongs in the explicit receipt view and stays out of automatic model messages and default copies.

## Alternatives and consequences

Replacing original scores would obscure judge calibration history. Automatically adding every pass would bury the failed and contested cases. A single general improvement category would lose the distinction between a model returning a wrong disposition, an agent missing an observed tool step, and a judge awarding unwarranted credit.

Reading local source records on demand makes historical findings inspectable without duplicating case transcripts in another database or syncing them to a remote annotation queue. A receipt cannot establish an internal cause or an unobserved tool action. Reviewers can supply a hypothesis, its evidence and a controlled retest. [Scenario and critique](../reviews/expert-log.md#follow-an-observation-to-the-change-to-test)

[ADR 0084](0084-automatic-sync-and-trace-review.md) extends this decision with local model review of bounded public case evidence.
