# 0059. Review and pin the G-Eval judge task

**Status** Accepted

[PR #68](https://github.com/niksacdev/dash/pull/68), merged to `main` at `00a91c6`.

## Problem

An operator comparing receiving decisions needs to see which decision the judge evaluates and how it awards credit. DASH displayed the evaluation criteria but supplied a fixed introduction to the native G-Eval metric. A generated measure marked **Task and candidate answer** could also disclose additional case evidence to the judge.

## Decision

Extend [shared grading evidence](0045-shared-grading-evidence.md), [collecting expected answers](0037-grader-expected-answers.md) and [judge readiness](0056-judge-readiness.md). Reuse the existing grader proposal, approval, immutable version, run and report. Review two fields. The task introduction describes the judge’s role. The evaluation criteria specify the success condition and anchors. Save both with the judge and evidence scope. A changed instruction creates a new version. Pre-existing versions retain their original SDK instructions.

For a proposed rubric the designer uses the approved task and measure to describe a reusable role. The direct measure editor builds its initial role from the domain, measure and audited candidate field. Both accept edits. At grading time the official TypeScript SDK receives the selected instructions and the actual evidence in its supported output parameter. A task-and-answer view includes the messages sent to that candidate and its response. A required private reference or observed trajectory must be available before dispatch. An explicitly reference-based measure accepts only a compatible grader. The pass threshold applies to the normalized numeric score.

## Alternatives and consequences

Copying an entire approved prompt into a reusable role could retain one case's contents and confuse the role with evidence. Asking for an expected answer for every rubric would duplicate source material already available to both lanes. Removing reference checks would let a judge claim factual correctness without an authoritative source. Changing instructions cannot make an unavailable model serve a request. The existing readiness checks, missing-score receipts and explicit review of saved answers continue to govern recovery.

The G-Eval instructions identify the JSON `output` field as the candidate answer. A synthetic native judge credited a missing decision because it inferred the answer from the task. Applying omission anchors to the words in the answer is part of calibrating a judge. A returned score alone cannot establish grading accuracy.

The product review requested separate cases for source recitation, the requested decision, and a missing reference. The technical review identified that clearing the reference requirement alone left the larger evidence envelope visible. The saved view now controls disclosure during actual SDK dispatch. See the [acceptance scenarios](../reviews/grader-library.md#review-the-judge-task-and-evaluation-criteria) and [operator guide](../reader/src/graders.md#configure-an-opik-g-eval-rubric).
