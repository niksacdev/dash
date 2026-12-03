# 0054 · Optimize Quick compare business objectives

**Status** Accepted

Nik requested this workflow on 2026-12-03. Extends [0001 · Domain scenarios](0001-domain-workbench.md).

## Decision

The domain implementer authors a complete candidate task for the operator’s business decision. The original objective and proposed task remain available at review. A labeled case record is attached verbatim. A free-form brief can mix constraints with observations, so DASH retains operator context when needed. A rejected rewrite for a labeled case gets one focused revision before review. If both proposals fail, DASH keeps the original objective. The review screen explains when the original was retained. Approval pins the exact task, response format, agent revisions and model identity using the existing workflow.

Keeping the earlier append-only design made a writing instruction look like a finished deliverable. Rewriting the whole case would let an optimizer change the evidence that the candidates must interpret. Keeping the model’s instruction separate from the case addresses both problems. Dataset scenarios retain their existing per-row contracts.

The product review required a visible optimization action and a truthful retained-original state. Independent review reproduced a proposal prescribing release before inspection, an echoed objective bypassing revision, and bindings pointing to text removed by the rewrite. Open-choice checks, a shared initial/revision validator and final-text binding validation cover those failures. A rewritten inspection task still requires an explicit answer key when the recorded request cannot establish the bundled grading source. See the [workflow specification](../reviews/outcome-workflow.md) and [operator guide](../reader/src/models.md#optimize-a-business-objective).
