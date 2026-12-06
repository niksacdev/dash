# 0104. Select wording conditions per GDPval task

**Status** Proposed

An occupation manager wants to compare two systems on a published request as written, then on a version that combines incidental detail with an ambiguous reference. Each version needs the same business grading evidence.

Extend [occupation-authored variations](0095-occupation-authored-case-variations.md) with independent, initially unchecked conditions for each task. Approving a clean source performs no variation inference. For a combination, the specialist authors the edits together against the original, a reviewer checks the resulting request, and the manager approves the highlights. Changing the selection invalidates that proposal. A dataset stores one control and one approved variant per selected task. The saved report identifies every applied condition and attributes the score change to the combination.

A single-choice menu prevented a clean baseline and combined cases. Generating an independent variant per checkbox would answer a different experimental question. Reusing the existing source, approval and scoring flow keeps each candidate’s inputs and the held-out rubric paired. Older single-condition receipts retain their case and prompt digests. A newer renderer identifies a host that can only process a single condition before generation.

[Operator guide](../reader/src/datasets.md#test-wording-on-one-task-at-a-time) · [Source and grading regression](../../packages/service/test/gdpval-variation.test.cts)
