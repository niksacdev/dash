# Score a scenario with an approved rubric

The operator wants to distinguish a correct but incomplete inspection handoff from an incorrect release, and reproduce the decision after revising a prompt or grading policy. Both launch paths must expose the same scorecard before dispatch.

- Anchor each semantic criterion in the approved objective and available evidence. An exact decision stays binary. A compound, independently checkable requirement can receive partial credit.
- Review each business criterion, its percentage and any mandatory threshold. Diagnostics carry no weight. Keep all grading revisions and the policy identity with the run.
- An illustrative inspection assigns 50 points to the decision, 30 to four verified facts and 20 to handoff. A correct decision with three facts and a complete handoff earns 92.5 points. A false release fails a mandatory gate on that case. Missing source evidence prevents a comparable total.
- Show the paired cases, points, reasons and gate failures. A change to weights can reuse original receipts without candidate or judge inference. A change to grading criteria needs separate grading receipts.
- Check both launch paths, old reports, invalid weights, missing evidence, uncertain native decisions and persisted revisions. Exercise Opik feedback serialization with an isolated destination.

A four-case local calibration used Opik G-Eval from the installed TypeScript SDK 2.2.144 with LM Studio’s loaded LFM3 1.7B. On a synthetic Quality handoff, the full answer scored 1, the near miss 0.5 and absent source evidence remained unscored. The incorrect shipping instruction earned 0.5 against an SME target of 0. This mismatch motivated the explicit contradictory-answer anchor and demonstrates why exact, source-backed dispositions should use deterministic comparators. With an explicit shipping counterexample in the generated Quick rubric, the same local model scored shipping correctly at zero but undercredited the complete and near-miss answers (0.5 and 0). Use the observed labels to reject or revise that judge/rubric pairing. The deterministic field-coverage tests matched the expected anchors.

Product review identified overlapping checks and false releases hidden by averages. Technical review identified independently matched metric denominators, stale grader identities and synchronization privacy. Use distinct business criteria, per-case calculations, immutable receipt-backed scores and the existing Opik SDK path.
