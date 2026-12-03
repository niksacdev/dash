# 0057 · Repeat an approved Quick comparison

**Status** Proposed

## Decision

An operator repeating a Quick comparison needs the exact approved task and original scoring policy available at the starting line. The report previously sent one action through prompt-level preferences and another back to the prompt editor. Neither action carried the original comparison into Run series.

Resolve the repeat from the saved run in the main process. Permit an explicit change of candidates and obtain fresh consent for any hosted grader. Keep private scoring evidence in its original storage form. Create a dedicated series on the first accepted repeat, with the original first lane as the initial baseline. Link each child to its immediate parent. Record repeat intent and creation together, and capture terminal receipts using the existing series comparison rules.

## Alternatives and consequences

Grouping every run with the same prompt would combine unrelated trials. Reusing an arbitrary manual series could change someone’s curated baseline. One canonical repeat series per lineage makes the result predictable while leaving manual collections available. Fixed grader pins make score comparisons easier to interpret. Changing graders starts a separate setup. A failed baseline is visible and yields no improvement claim.

Extends [0052 · Persistent local run series](0052-run-series.md) and [0049 · Saved drafts](0049-workbench-drafts.md). [Scenario and critic findings](../reviews/run-series.md#repeat-a-quick-compare-from-its-report). [Operator workflow](../reader/src/results.md).
