# 0047 · Weight scenario criteria and preserve the underlying grades

**Status** Accepted

Nik approved implementation on 2026-12-03 with the condition that DASH use applicable Opik constructs. Extends [shared run setup](0041-shared-run-setup.md), [shared grading evidence](0045-shared-grading-evidence.md) and [independent completeness grading](0046-independent-completeness-judge.md).

An inspection answer can identify the right disposition and omit one measurement. An earnings answer can give the right amount for the wrong reporting period. Operators need to see which claims hold and decide which mistakes disqualify a candidate.

## Decision

Offer a versioned, opt-in scoring policy in the shared launch form. Bind each criterion to its saved grader revision or the scenario scorer. Allocate 100 integer points and allow each criterion to be mandatory at its own pass threshold. Preserve the existing false-accept protection on scored domain scenarios. Diagnostics contribute no points. Calculate each case independently and average over the same complete case set. Missing required evidence withholds the comparison.

Use the existing Opik TypeScript evaluators, feedback score and experiment score primitives. Match a verified field with code, score a bounded semantic choice with an independent calibrated decision model, and use G-Eval for rubric-based judgment. Keep raw scores, pass thresholds and decision-model probabilities distinct. The DASH scorecard specifies the business policy that combines those grades. Store the policy, immutable version IDs and per-case grades locally. Explicit sync adds the original policy and scores to the native experiment. Revised weights create an independent local comparison from saved receipts.

## Alternatives and trade-offs

A single judge-generated total obscures the reason two answers differ. Equal averaging makes a missing citation as important as an incorrect release. Per-criterion scores plus explicit weights cost more operator attention and can double-count overlapping graders. Show the scoring rules before launch and allow zero-weight rows and mandatory-only gates. Existing runs retain their recorded verdict and can be reweighted when they have compatible grades.

[Product and technical review](../reviews/scenario-scorecards.md) · [Operator instructions](../reader/src/graders.md#weight-a-scenario-rubric)
