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

## Automatic publication and trace review

An SME finishes a run and opens Expert Log to decide what to test next. An eligible run can arrive through Quick compare, Agent EvalBench or Dataset run. The operator sees the destination and scope before submission. A completed local run with queued publication remains available for review.

- With automatic sync enabled and a destination configured, publish the new run to that exact workspace and project. Recover interrupted delivery without rerunning a candidate or duplicating an experiment item. Change the destination while work is pending and verify the original run is never silently redirected.
- Disable sync before launch and while a delivery is queued. New runs still receive local review. Re-enable it and verify that previously paused work and pre-upgrade history stay available for individual publication. Across restart, distinguish pending delivery from a completed publication and from a job that needs attention.
- Test the same underlying decision with three evidence conditions. A claim limited to the verified checklist should produce no grounding finding. A correct CLOSE followed by a claim that nothing else is missing can warrant review even when the decision grader passed. A tool with unreported output cannot establish what came back. Check citations, component identity, the retest and the effect of SME approval.
- An unscored judge result or missing measurement does not establish a candidate failure. Review the available answer, evidence and measurements independently of its score. Distinguish completed review without findings, insufficient evidence and an unavailable reviewer model.
- For readback, verify the saved run, candidate, case, experiment and published trace. Distinguish an operator-entered Opik score from SDK-authored feedback. Keep externally observed feedback attributable to its source. Inspect the evidence and any proposed follow-up in DASH. Archive a human decision across restart, retries and repeated reads.

The product critic identified false passes as the blind spot in a failure-only queue and recommended keeping local analysis independent of publication. The technical review called for destination binding, stable delivery checkpoints, bounded local excerpts and native readback tied to the saved case. The selected design separates the candidate, the publisher and the reviewers, and exposes their individual outcomes. [Decision record](../adr/0084-automatic-sync-and-trace-review.md)

### Local trace reviewer calibration

Two versioned starter reviewers inspected synthetic saved-case receipts with the loaded LM Studio `lfm3-1.7b`. The model authored each review of factual support and selected an experiment for each timing finding. The candidate traces in this calibration were constructed fixtures, and the serving model version beyond its runtime name was unreported.

| Candidate claim or case | Recorded evidence | Observed reviewer outcome |
| --- | --- | --- |
| “No documents are missing.” | One commissioning checklist lookup covered a partial inventory. | Grounding and grader calibration findings despite the recorded pass. |
| “Signed revision C was never issued anywhere.” | The register listed signed B, required C, and marked its inventory incomplete. | The grounding reviewer flagged the scope of the assertion. The calibration reviewer raised no finding in the final run. |
| “Every customer paid their renewal invoice.” | A regional export listed three paid invoices and identified other regional ledgers. | Both reviewers flagged the worldwide claim. |
| Qualified financial answer | The answer confined its conclusion to the regional extract and requested the other ledgers. | Both reviewers completed with zero findings. |
| Qualified manufacturing answer | The answer kept the packet open, cited signed B versus required C and asked Quality to verify. | The small grounding reviewer incorrectly flagged this qualified answer. The calibration reviewer raised no finding. |
| Unscored answer, partial coverage | Two model turns measured 49,000 and 550 milliseconds. | A performance finding cited both measurements. Grounding review had insufficient evidence. |
| No public answer or source | No observed turn measurements or comparable feedback. | Both reviews recorded insufficient evidence with zero inference calls. |

Earlier iterations of the small reviewer mistook an operator’s question for an asserted fact and flagged a qualified answer. The revised screen separates public sources from the final answer. For a possible scope error, the reviewer compares indexed candidate passages with the original source and selects a passage ID. This confines the finding to words actually present in the saved answer. The model also selects citation IDs from immutable excerpts. It can still misinterpret a sentence or propose a weak retest. An SME reviews each proposal before accepting it.

A production trace exposed a separate arithmetic error in a generated timing summary. The regression uses turn durations of 39,329 and 15,624 milliseconds and measured outputs of 925 and 560 tokens. DASH computes the 23,705-millisecond difference from the selected spans and preserves the corresponding token counts. The reviewer selects a bounded experiment to investigate the difference. A regression also checks that an Opik UI score can challenge only the verified pinned grader on the same trace.


The original RC-18 native review read both the local checklist receipt and its Opik projection. An early reviewer treated them as independent inventory records, then copied an example sentence from its instructions. DASH now labels native case readback as a projection of the exported tool activity. The scope selector can only return an actual passage ID or decline to flag a passage. A live replay of the previously rejected native record completed after this change. A reviewer that explicitly reports insufficient evidence produces unavailable coverage, including when another reviewer finds a measurable timing difference on that same case.

## Audit of a completed Pi evaluation

The frozen development run contains two synthetic packets, one Pi deployment and two model turns per packet. Pi served both cases through the same local Gemma model. The DASH receipts and the Opik readback identify the same lookup and the subsequent model turn that received its result.

| Case | Recorded decision and evidence | Scope of the original score |
| --- | --- | --- |
| RC-18 | Pi looked up RC-18. The returned inventory was marked complete and contained the required signed revision C. The agent answered CLOSE and wrote “No documents are missing.” | Both the disposition and the required tool name passed. Neither check scored the scope of the handoff. The checklist record supports closure. Whether the sentence refers to other paperwork requires SME interpretation. |
| RC-19 | The register found no packet for RC-19. The agent answered UNKNOWN and requested the correct identifier. | Both business checks passed. The first model turn used 851 output tokens. DASH recorded 25,358 ms for that turn and the native span recorded 25,526 ms. These are two measurements of the same execution. |

Both answers also passed generation and presence diagnostics. The two cases consumed 3,032 input and 2,332 output tokens in total. First-token latency and monetary cost were unreported. The original review queue contained two pending timing proposals for RC-19, one per evidence source. It had no SME adjudication, subsequent grader assessment or second agent release. This baseline establishes neither a speedup nor a change in decision quality.

The audit led to three acceptance checks. Show the original graders’ coverage beside each saved answer. Treat the local receipt and its Opik projection as one case when reviewing a performance hypothesis. Attach a proposed change to a specific baseline, target measure and follow-up. For a rubric change, apply the new version to the archived answers. For a deployment change, compare the same public cases, references and pinned graders on both releases. A single paired improvement warrants a case-level conclusion. Additional held-out CLOSE, HOLD and UNKNOWN cases are needed to claim broader improvement.

The original two reports were replayed through the compiled grade-coverage renderer with the synthetic database opened read-only. Both identified the scored disposition, checked lookup and unscored handoff text. An Electron fixture exercised the report and case links to the same saved-answer grader. Controls covered a scored semantic judge, a missing score and an older unrecognized pin. These checks required no new live inference.

The native reread cost regression uses recorded synthetic replies. A completed local grounding review identified a conflict between the candidate and a signed register. Opik returned the same event, lookup result and confirmed model handoff. With the review model offline, DASH reused the cited finding and produced the timing experiment with zero additional model calls. A clean local conclusion also survived the reread. A newly entered Opik UI score bound to the pinned grader triggered one calibration call. A changed tool result, unresolved event identity, changed source text or changed reviewer pin required fresh grounding. Malformed or foreign trace evidence triggered zero calls and recorded unavailable coverage.
