# 0089. Use pinned GDPval tasks for domain evaluation

**Status** Accepted

Extends [dataset families](0012-domain-dataset-families.md), [shared run setup](0041-shared-run-setup.md) and [weighted scenario grading](0047-weighted-scenario-rubrics.md).

## Decision

Give operators authentic professional requests and source-based success criteria before they supply company data. Start with an industrial engineer, an automotive electronics purchasing role and a financial analyst. Operators can inspect the original request and load the same task in Quick compare and Dataset run. Both pin the source identity. The automotive collection preserves its original Manufacturing sector.

Select tasks with no separate required reference files. Fetch source data on explicit selection, validate it against release and content fingerprints, then reuse the local snapshot. Store upstream identifiers and verification code in Git. A source revision or grading projection change requires a new binding. Shipping the entire gold dataset would add large files and material outside these occupation-specific trials.

The candidate receives the professional request and an explicit instruction about the text deliverable DASH supports. The domain planner can use the selected public task. The scoring and grader-design agents can read the applicable published rubric items. Use Opik G-Eval with a separately selected local judge on each eligible item, award its published positive points and display the selected coverage. Hold back grading items from candidate messages. A text-only response cannot establish the presence of a valid PDF, Word document or executable notebook.

This creates a reproducible DASH comparison across versions of the same task and grading policy. Comparing a percentage with the official full-deliverable benchmark would require the omitted evidence and its original evaluation procedure.

## Acceptance and evidence

This decision takes effect when its implementation merges into main. The maintainer requested actual GDPval tasks in both run modes, published grading criteria, and one financial persona alongside manufacturing and automotive. Independent product and implementation reviews confirmed the text-only scope and source attribution. In the live financial case, a Muse Glimmer answer earned four of five selected points from a separate Gemma judge. Reopening the run preserved all four item receipts, including zero credit for single-name pricing considerations. [Implementation and reviews](https://github.com/niksacdev/dash/pull/105)

[Operator workflow and coverage](../reader/src/datasets.md#try-a-published-gdpval-task) · [Original dataset release](https://openai.com/index/gdpval/) · [Source snapshot](https://huggingface.co/datasets/openai/gdpval/tree/11e7900cdcac61bc4daf59e65feb238acda98fbf)
