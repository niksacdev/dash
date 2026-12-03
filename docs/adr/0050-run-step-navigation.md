# 0050 · Revisit completed steps and choose a new run type

**Status** Accepted

[PR #56](https://github.com/niksacdev/dash/pull/56) shipped this workflow on `main` at [ad5fcd4](https://github.com/niksacdev/dash/commit/ad5fcd43653dab1b40b91e859b6eb9869b6bfb5c).

Nik reported that a saved evaluation showed completed steps that could not be opened and that New run always opened a dataset. A reviewer needs to see the approved business outcome and return to the same lineup.

Keep the displayed step independent of the approved version and launch state. Reached steps are navigable in either direction. Inspecting a step performs no design, approval or dispatch. Explicit edits use the existing prompt preparation and version rules.

New run opens a two-choice disclosure. Choosing a mode creates a fresh setup through the existing departure guard. The sidebar continues to open the current setup. Using direct links alone would reuse same-route state. Treating a step click as a revision would clear input and candidate choices just to read them.

Extends [0032](0032-workflow-navigation.md), [0041](0041-shared-run-setup.md) and [0049](0049-workbench-drafts.md). See the [operator scenario and critic findings](../reviews/workbench-drafts.md#revisit-a-step-or-start-another-run).
