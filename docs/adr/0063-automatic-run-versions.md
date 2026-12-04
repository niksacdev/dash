# 0063 · Version evaluations from their first run

**Status** Accepted

Adopted on 2026-12-04 in [PR #74](https://github.com/niksacdev/dash/pull/74) at `bb6c501`.

## Decision

A new live Quick compare or Dataset evaluation starts a run history with an immutable baseline, v1. A subsequent launch explicitly derived from a saved run appends one version with its source run ID. Both candidates belong to the same version. Preparation, rubric edits and saved drafts do not create a run. New evaluations with similar names, candidate IDs or prompt text can answer different business questions and start independent histories.

Use the existing Run history browser and shared report to show the baseline, versions and their original evidence. Keep lineage separate from the candidate used as a score reference. Original marks, case coverage and comparability rules still determine whether a delta can be shown. A failed version remains useful evidence of an attempt. Fixture replays receive their own labelled baselines and versions, isolated from live inference. Preserve the optional curated collections and historical records.

This extends [0052 · Persistent local run series](0052-run-series.md) and [0057 · Repeat an approved Quick comparison](0057-repeat-quick-comparisons.md). It replaces the workflow that created a dedicated series only on the first repeat. Comparing by prompt similarity would misgroup unrelated tests. Requiring a manual collection introduces a second workflow before the first result can be followed. See [operator acceptance scenarios](../reviews/run-series.md#follow-a-first-run-and-its-versions-in-run-history).
