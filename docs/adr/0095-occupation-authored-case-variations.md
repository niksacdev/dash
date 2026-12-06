# 0095. Save occupation-authored wording beside its source case

**Status** Accepted

A purchasing specialist wants to know whether an informal suggestion sways a model’s sourcing recommendation. The useful comparison holds the assignment and its scoring points fixed and changes the language seen by the candidate.

For a published task, use its verified occupation to select the workspace’s specialist revision and any SME-reviewed practices applicable to this task. The specialist writes the change and can consult the existing GDPval development search. Saved lessons qualify only when an adoption receipt ties them to a different source task. Candidate-bound wording is checked for copied private instructions before the reviewer receives it. A separately versioned reviewer checks the exact candidate wording against the original task, deliverable and intended condition. Both roles may use the same runtime. The existing planning fallback, when explicitly enabled, applies to unpinned steps. The preview discloses this destination before submission. An operator approves the passage before it can be used in an evaluation.

Reuse the pinned source reader, occupational router, planning traces, snapshot importer, weighted GDPval grader and shared run report. A local receipt binds the submitted edit to the source snapshot, task, model, occupational revision and reviewer. Dataset runs pair each approved change with its clean control. An inferred change to a score remains specific to the tested case, model and judge.

Rewriting a whole dataset would confound a wording change with a change in case mix. Inserting one generic sentence into every request would test a template. A general-purpose perturbation framework would still need to integrate with the local agent registry, source verification, approval and report. The incremental code implements those connections. A failed check leaves the operator able to use the published task or generate a different proposal.

This extends [GDPval source grading](0089-gdpval-industry-samples.md) and [occupational experts](0090-occupational-experts.md). [Operator guide](../reader/src/datasets.md#test-wording-on-one-task-at-a-time) · [Two-occupation regression](../../packages/service/test/gdpval-variation.test.cts)
