# Review recurring evaluation failures

A receiving lead needs a reproducible record of the model, case and failed check when reviewing a shaft disposition. A Financial Services reviewer can use the same workflow for an unsupported earnings figure.

- Capture each confirmed below-threshold business check on a completed candidate response after Quick compare or Dataset run. Use the existing report’s case scores, including native scenario scores. Passing, unscored, fixture and informational results are outside the queue.
- Preserve the run, candidate revision when known, case, trace, grader/version, score and cutoff. Separate a score observation from a proposed investigation. A judge giving a low score establishes what that grader returned. It does not establish the cause.
- Use the configured local domain expert when a suitable model is already loaded. Limit its input to rubric identity, scores and confirmed trace milestones. Keep raw task text, response, provider errors, tool parameters, grading rationale and references in their owning records. Show the source of each focus. Agent action claims require independent tool receipts.
- The reviewer can inspect the exact case trace, edit the category or investigation, then approve or dismiss the entry. Repeat reads, retries and restart preserve the review. Rotate bounded retries across damaged historical records so a repaired older run can rejoin the index. The queue does not change model configuration, score receipts or external systems.
- Verify mixed outcomes across cases and candidates, missing grades, offline generation, local advice, disputed evidence, stale reviewer submissions, and navigation to the case. Exercise the shared Quick and Dataset paths.

The independent product critique emphasized distinguishing a failed grader from a proven model defect. Technical review identified that the trace position can move across parallel lanes and a judge rationale can repeat private references. Use trace identity for links and derive the expert input from allowlisted facts.

A synthetic local LM Studio calibration used the loaded LFM3 1.7B for both domains. For a flagged receiving disposition, the expert selected a paired test just inside and outside the documented inspection limit. For a financial reporting basis score, it selected changing a verified source value and comparing the resulting decision with an independently labeled answer. The expert receives structured evidence and selects the intervention and comparison separately; no generated explanation can establish a past action or cause.

## Follow an observation to the change to test

The reviewer should be able to answer three questions from a card. What did this candidate do on this case? Which versioned component might need a change? What repeatable test would tell the team whether that change helped?

In a receiving evaluation, both original judgments could pass even when one answer says to release a part and the other says to hold it. Open the passing judgment on the incorrect lane, compare the saved input and output with the controlling reference and original rubric, and record the SME's expected score and evidence. Only that receipt should enter the queue. A reviewer can also leave a separate note on the candidate or its dispatched prompt. The original score, judge and candidate answer remain independently inspectable.

- Automatically queue observed below-threshold business checks. Make each valid scored receipt available for a manual review, including passing scores. Do not manufacture a finding for an unavailable measurement or a fixture.
- Keep case evidence local. Show the exact target identity to the extent recorded, with observed receipts and an actionable change and retest. Separate agent deployment, reported model and observed tool events. Missing instrumentation leaves the action unknown.
- Name human feedback separately from model-generated suggestions. A reviewed judgment can disagree with the original without changing its threshold verdict. Keep the score scale, justification and reviewer together. Opening a receipt or adding feedback must make zero inference calls.
- Both review queues group by business domain. A reviewer can move through adjacent cards by keyboard and preserve in-progress input when navigating. Follow-up on a previously reviewed receipt must preserve the earlier decision.
- Check a false pass, a true failure, partial tool coverage, a local human correction, and replay of existing history. Check that private case excerpts stay out of automatic expert messages and the default clipboard export.

The product critic identified false passes as the missing route to judge calibration. The technical critic identified the difference between a host-reported tool event, a model's account of it, and an unknown action. They also distinguished SME annotations on original scores from new candidate runs and saved-answer regrading. [Decision record](../adr/0073-expert-log-improvement-targets.md)

The version 2 expert ran locally on LFM3 1.7B for two synthetic cases with deliberately incorrect candidate answers. For the 24 mm release against an 18–22 mm range it proposed testing both sides of the limit against independent labels. For unrestricted cash reported as 10 instead of 7 it proposed varying one source value and checking a separately verified answer. The scorers ran locally. The expert received typed scores, signals and target roles. Its weight revision was unreported.
