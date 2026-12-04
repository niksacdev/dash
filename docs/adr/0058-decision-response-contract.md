# 0058. Decision fields in structured Quick comparisons

**Status** Accepted

Merged to `main` at `67833ab`. [PR #67](https://github.com/niksacdev/dash/pull/67)

Extends [0029](0029-approved-json-contract.md) and [0055](0055-separate-prompt-actions.md).

A strict five-field contract allowed a model to return the active drawing, its two limits, a reading and a shift note while omitting the requested disposition. Improving the prose alone leaves the same constraint on the candidate.

For new inferred Quick contracts, recognize the requested decision in the public instruction and include a required text field for the candidate's judgment. Reuse a proposed disposition or recommendation field where possible. Show the field in review and its actual returned value in the report. Preserve declared keys, operator edits, existing versions, exact repeats and dataset contracts. The planner also receives these instructions so it can propose appropriate fields across domains.

An always-present decision would distort extraction tasks. Guessing the decision from measurements in the report would misattribute DASH's conclusion to the candidate. A closed JSON contract enforces structure. Its business correctness requires separate case evidence and a grader.

[Acceptance scenario](../reviews/outcome-workflow.md#a-decision-must-fit-the-response-contract)
