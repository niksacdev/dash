# 0049 · Save a local evaluation draft before leaving

**Status** Accepted

Nik requested a save-or-discard choice when leaving an edited evaluation and a Workbench destination for saved setups. [PR #54](https://github.com/niksacdev/dash/pull/54) reached `main` at [52e8a91](https://github.com/niksacdev/dash/commit/52e8a9198b741053ee28c61bf531b7b05c0cbecb). The two-process Electron check reopened both saved workflows and approved the previously reviewed Quick prompt.

Operators need to leave a partially prepared evaluation and return to its exact snapshot, prompt and grading setup. This extends [ADR 0031](0031-quick-evaluation-setup.md), [ADR 0032](0032-workflow-navigation.md) and [ADR 0041](0041-shared-run-setup.md).

## Decision

Give both launch paths a single Save, Discard and Stay decision on a dirty departure. The run-bound grader picker is part of the evaluation. Keep independently saved setups in the main process’s local SQLite database with an opaque ID and optimistic revision. Workbench → Drafts lists summaries. Opening a draft restores the setup into the existing workflow and shared launch controls.

Save the candidate-facing objective, reviewed prompt, token budgets, grader choices and weights. The main process attaches its own validated generated prompt so review can continue after restarting DASH. A saved metric suggestion remains editable as proposed measures. Private case answer keys, custom grader rubric text, endpoint keys and runtime state stay outside the draft payload. The launch service verifies availability and evidence again before dispatch. The operator can reuse a saved setup after it launches.

## Alternatives and consequences

A single automatically updated record per prompt or dataset would let later edits overwrite another run’s setup. Saving the entire form would include held-out answers and active connection settings. A local allowlist and a separate save action let the operator choose what to retain. A saved default G-Eval judge becomes a pinned model ID. The live scorecard remains authoritative when browser storage is unavailable. Save failures keep the working form available, and edits made during an asynchronous save remain dirty. An interrupted unsaved edit can be recovered only from an earlier explicit save.

[Operator workflow and critic findings](../reviews/workbench-drafts.md) · [Operator guide](../reader/src/models.md#save-and-resume-an-evaluation)
