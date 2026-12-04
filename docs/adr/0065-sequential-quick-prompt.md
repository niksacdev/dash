# 0065. Generate the candidate prompt before its business criteria

**Status** Accepted

The maintainer specified this four-step operator workflow on 2026-12-04. It replaces the parallel criteria workflow for new Quick comparisons.

Supersedes the new-run interaction in [ADR 0064](0064-simulate-from-business-outcome.md). The first release offered two generation actions and scored each selected prompt challenge. A receiving lead needs to compare the same business decision under realistic wording. A different rubric for every challenge makes the scores harder to interpret.

In Quick compare, choose an example or enter an objective, select optional prompt modifiers, and ask the configured language model to write the candidate request. Provide one editable prompt with inline annotation of the generated additions. The operator then requests success criteria. The domain expert works from the original business objective and its public evidence. The operator reviews the business measures, approves the prompt and continues to the shared model and grader setup.

The two explicit generation steps cost a click and let the operator finish shaping the question before spending inference on its criteria. Prompt modifiers affect candidate wording. The original objective is the source of the grade. A source correction belongs in the objective before the next generation. Older approved runs keep their pinned wording and scoring contracts.

The product review tested whether a noisy shift handoff would change what a correct S1 decision means. Technical review identified that whole-prompt hashes could disqualify harmless edits from a verified factual grader. The verification checks the original record, the approved wording and the actual dispatch separately. See the [acceptance scenario](../reviews/outcome-workflow.md#prepare-an-editable-request-before-defining-success).
