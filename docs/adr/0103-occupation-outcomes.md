# 0103 · Occupation-led outcomes and published comparison cases

**Status** Proposed

## Decision

A manager can start with their own professional task, adapt a GDPval example to local conditions, or run an occupational dataset against models or agent releases. Present industry, occupation and task separately. Use the repository’s display name for the occupation picker and preserve the source occupation in the provenance. A published sample may occur in many independent workplace evaluations.

An editable copy uses the existing Quick preparation, review, grading and draft storage. Copy the public task and written success criteria into separate fields. Keep the source prompt as its parent for provenance and start an independent version family for the copy. Managers can edit their criteria and add evidence before approval. Model endpoints support the existing visual attachments. Agent endpoints currently support text. Published runs keep the original scoring basis. Choose graders identifies the active source scorer and judge separately from optional checks.

In Agent EvalBench, selecting a released agent before choosing the cases is a confirmed lineup. After source approval, advance to grading if those releases are eligible. While a different sample is under review, the operator must approve it or return to their setup before advancing. Domain agents opens the occupational directory. Industry-wide settings remain available through a separate link.

## Alternatives and trade-offs

Making every edit a revision in the published family would make independent copies compete for the latest revision. Editing the imported snapshot would invalidate earlier comparisons. A separate editor would duplicate preparation and discard behavior. The existing workflow supports editable business criteria and versioned approval with a distinct family.

This extends [Define outcome and source rubric review](0096-define-outcome-and-review-rubric.md). [Acceptance scenario](../reviews/outcome-workflow.md#an-occupation-manager-adapts-a-published-example) · [Operator guide](../reader/src/models.md#write-a-custom-objective)
