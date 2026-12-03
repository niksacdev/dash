# 0048. Enter one answer key per case and move hosting guidance into Overview

**Status** Accepted

Nik requested a clear distinction between a case’s expected result and a grader’s rule, and moved the hosting legend into the Overview carousel.

## Decision

In Quick compare the case has one private key for both candidates. Named inspection fields and a plain-language reference serve different checks. The shared editor shows the consumers for each part, and the backend sends only the applicable part when grading. Verified sample evidence can satisfy its own inspection check. Test one output and saved-answer review use the same field controls when an exact value is needed. Dataset runs use the expected answer on each versioned row. The run and its existing grades remain reproducible.

Use entered or already verified facts. An objective alone cannot establish the correct result, and using a candidate to invent a key would reward agreement without establishing correctness. Worked examples belong in guidance. The fields start empty for a new case. Historical raw references retain their original interpretation. Hosted judges continue to use the existing consent boundary.

The three hosting illustrations now live in the Overview carousel, preserving roster badges and connection controls at the point of selection. Hover or keyboard focus must leave action targets in place. In the grader catalogue, **Inspect scoring** opens the full details. On Overview, activating the device readout opens live statistics. A native hover hint can summarize these controls.

## Review and evidence

The product critic identified duplicated requirements and ambiguity between the grader’s rule and the data for a case. The technical critic identified type preservation, incompatible private evidence and legacy JSON collisions. See the [acceptance scenario](../reviews/case-answer-keys.md). Extends [shared run setup](0041-shared-run-setup.md), [shared grading evidence](0045-shared-grading-evidence.md) and [weighted scenario rubrics](0047-weighted-scenario-rubrics.md).
