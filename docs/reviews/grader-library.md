# A reusable grader library for domain outcomes

## Operator workflow

A team evaluating an earnings extractor or an inspection reviewer needs to see which checks run automatically, which concern its domain, and which were approved for this particular objective. The local DASH workspace is the customer boundary. Financial Services and Manufacturing are the initial industry packs.

| Library section | What an operator can do | Execution |
| --- | --- | --- |
| General | Inspect standard output checks and configure common Opik metrics using a local judge | Fresh evaluations automatically pin response presence and completion. A declared JSON contract adds syntax validation. An operator can enable an approved cross-industry Opik metric revision for future runs. |
| Industry | Select an expert-authored check from the scenario it understands, inspect its criterion, or customize it | The runner verifies the domain and scenario before it pins the selection. The built-in scenario acceptance policy also runs. |
| My graders | Write a new grader, review a proposal from an outcome and metrics, fork a shipped grader, or revise a workspace grader | Each run records the immutable revision. The same revision can appear on many runs. An edit creates a new revision or an independent family with a parent link. |

## Acceptance examples

- A generic Quick comparison accepts prose. A syntactically valid reply alone cannot win a business-outcome evaluation. A missing provider stop reason stays unknown.
- On the Financial Services earnings fixture, a basis/value check catches adjusted EPS of 0.85 substituted for GAAP EPS of 0.74. A labeled nondisclosure can have a correct null value.
- On the Manufacturing fixture, an inspection using the superseded drawing remains a false accept even when a general quality metric rewards the prose. Cases include a boundary measurement, converted units and a missing rule.
- A customer can accept an applicable existing revision or review new criteria from a business outcome. A fork records its parent, remains independently editable and cannot change earlier runs. An old case rerun retains its original manifest even after a library upgrade.
- Opik owns its SDK metrics, datasets, experiments and feedback. DASH owns domain applicability, the reviewed definitions and local pins. Never infer readiness, factual accuracy or observed agent tool use from response syntax. Never send held-out grading context to a candidate.

A first-time operator can open **Create a grader**, request a proposal, edit it and save. The receipt identifies each version, offers a one-output test where applicable and opens the regular Dataset run form for eligible graders. Choosing a snapshot preserves the exact grader version, even after a successor is published. Saving and setting up the run each require a separate operator action from starting inference.

## Browse by industry

From Workspace → Graders, an inspector can find Manufacturing by its name and icon, scan short descriptions, and inspect the criterion and pass threshold with a pointer, keyboard or touch. Each shipped revision has three direct actions. Create Version saves a workspace-owned copy after review. Test scores a pasted response against a case from a compatible snapshot. Use in Run pins the revision to ordinary dataset setup and waits for GO. My Graders holds operator-created versions. General retains standard checks and Opik templates. Create a grader is the first workspace action.

Verify the earnings and inspection packs, the absence of compatible snapshots, older revisions and saved customer copies. The catalogue shows only industries represented by shipped graders. Browsing and choosing a case should issue no inference call.

## Review findings

The product and technical reviewers found that keyword overlap could attach a literal grader to an unrelated Quick task and that lowercased display names coupled unrelated grader histories. Require an explicit business selection, stable family identity and an exact saved revision. Score structural checks as diagnostics and preserve domain-specific failures in the comparison. Inspect both working paths and missing-evidence cases with synthetic data. Use the actual SDK behind scoring and verify the Electron review, version and reuse flow.

## Calibration of agent-designed rubrics

On the development Mac, a live LM Studio LFM3 1.7B designed a Manufacturing rubric from the requested share of inspection notes that name the lot and give the next action. In an isolated workspace the operator renamed the proposal, set its threshold to 0.8 and confirmed it twice. Both confirmations returned the same revision. Native Opik G-Eval from the TypeScript SDK evaluated the following synthetic notes with that local model.

| Candidate answer | Expected | Observed |
| --- | --- | --- |
| Lot K7: hold for engineer review. | Pass | 1.0 |
| Lot K7. | Fail | 0.0 |
| Inspection note available. | Fail | 0.0 |

In the earlier calibration, the task itself gave the next action. The judge incorrectly credited the second note for it. The released rubric pins its evidence view to **Answer only** for this presence check. Reference-based correctness checks can use the case evidence. Three synthetic examples verify this wiring and boundary. Broader judge calibration needs representative cases for each rubric.

## Cross-industry local decisions

An operator comparing two responses can enable a saved, general-purpose yes/no criterion that is meaningful across domains and can be evaluated with the input and response. Both candidates use the same grader version, judge configuration and thresholds. An automatically added decision receives the candidate-visible task and answer. Explicit selection retains the grader's normal case evidence. Each run pins that scope for regrading and case reruns. A measured probability in the review interval or an unavailable judge produces an unscored assessment. Deterministic domain acceptance rules still run. Hosted decision graders and criteria requiring a reference or observed trajectory remain explicit selections. A generic default cannot stand in for a case-specific SME rubric. [Decision record](../adr/0030-local-decision-defaults.md)


## Review the scoring backend

A Manufacturing operator approves a handoff task requiring the lot ID and next action. The designer proposes a graded rubric. During review the operator may keep its partial-credit anchors and pick a connected local Opik judge, or explicitly write a single binary criterion and select a locally discovered native decision model. Both authoring paths use the same scoring engines and immutable library versions. Reusing an existing version keeps the original judge.

Acceptance requires the selected evaluator to receive both candidates' eligible evidence. A task-and-answer decision must exclude any held-out reference, and an answer-only rule must also exclude the task. A grader requiring an unavailable reference stays unscored without an inference request. Save/reopen, approval retries and deriving a new version must preserve the earlier policy and scores. Optional editable completeness and missing-evidence questions need domain-specific calibration. The latter applies only when the task explicitly identifies the gap and requests disclosure and withholding.

See the [scoring backend decision](../adr/0034-review-grader-backend.md) and [operator workflow](../reader/src/graders.md#choose-the-scoring-model).

## Review a scoring rule and supply its expected answer

An operator opens a General, Industry or My Graders card and inspects its saved rule or judge rubric before selecting it. The summary describes what it checks. Details reveals the complete rule for that version, the evidence it needs and how to interpret the decision. Each collection uses the available width and keeps the same actions on a narrow screen.

A receiving inspector approves a Quick comparison and selects a grader that checks the sample disposition against verified inspection facts. Setup asks once for the expected answer before GO. Both candidates see the approved task. Only selected graders requiring the expected answer receive it. A task-and-answer check can run without it. Changing the grader or intentionally leaving the measure unscored updates readiness. A direct or older client cannot start a reference-dependent run without the evidence. An older runner must not silently discard the answer.

A standalone grader test asks for missing evidence before scoring an existing response. A dataset uses each row’s own expected answer and reports missing coverage before inference. A record from an earlier run keeps its original score; an operator can test its saved answer with evidence. Product review identified collapsed warnings and mixed datasets as sources of late surprises. Technical review required enforcing the rule at the main-process boundary and keeping assessor-only text outside candidate dispatch and ordinary diagnostic exports.

## Review the judge task and evaluation criteria

The receiving lead compares two answers to a synthetic drawing check. Both candidates see the same drawing limit, reading and disposition request. The approved metric covers the decision and its evidence. Before saving, the operator can read and edit the judge task and the rubric, select a local chat judge, and choose which data that judge receives. Open the saved grader again and inspect the same instructions and version. Revisions preserve earlier scores and prompts.

- A new proposal and a Quick measure rubric use the approved scoring target. The judge role contains reusable instructions. The dispatched task, case-specific records and candidate answer enter at scoring time.
- A correct disposition with supporting evidence earns full credit under the example rubric. A correct disposition missing its citation earns partial credit. A recital of the measurements with the decision omitted earns the rubric’s omission score. A well-formed wrong decision earns zero under a decision-correctness check. A score of 0.5 with a threshold of 1 remains visible as a scored failure.
- A task-and-answer run can use source facts in the task. Verify that an unrelated held-out reference never enters that judge’s SDK request, even when another selected grader uses it. A measure requiring a private reference or observed actions still enforces that requirement. Verify that a true reference requirement cannot be bypassed through a forged measure assignment or the legacy combined Quick request. A combined Opik rubric must receive the verified key when one is required. Older chat checks that cannot enforce that dependency direct the operator to a compatible grader.
- Planning counts checks whose evidence basis is already task-and-answer as awaiting a grader. An explicitly reference-based or undetermined check can still require evidence review.
- Open both Quick and Dataset setup, select the version, dispatch and inspect its per-answer receipt. An unavailable pinned judge has a missing score with a runtime reason. Preserve any successful candidate output for a later review.

## Give credit for independently verifiable facts

An inspector reviewing a mixed-quality response can identify exactly which facts were correct. For the Manufacturing starter, credit the governing revision, lower limit, upper limit and measured diameter independently. A response that correctly names drawing B alone earns 1/4 for that measure. Accepting the out-of-limit sample earns zero on the separate disposition check. A reference-based grader with no reference returns no number. Test the same rubric on a fully correct response, a mixed response and an unsupported premise. Confirm old rubric IDs and their scores survive a restart.

Product review identified an ambiguous zero-credit instruction and a verdict labeled “Review” on a graded answer. Technical review traced the saved numeric score, separate threshold decision and bounded judge explanation. Keep decision probabilities separate from factual credit. Use the shared report and trace renderers, show the full recorded rationale and reserve visible space for actions throughout loading and at narrow widths.

## Recover an invalid GDPval checkpoint

A saved automotive purchasing answer received an intermediate integer on a published yes-or-no requirement. The candidate had already finished. Retest judge revision 2 on the recorded answer and verify that only 0 and 10 are permitted on the provider wire. If the provider returns an intermediate number, permit one correction for that criterion. Record the number of verdict requests. A second invalid response leaves the full rubric unscored. The case report retains the valid criterion receipts and identifies the unresolved item. A transport failure or cancellation stops further submissions. Original assessments and revision 1 remain reproducible.

Calibrate the revised judge with an answer that earns all selected points, one that earns some, an incorrect answer and a missing rubric. Check the original point weights, denominator and threshold. Separately exercise an uncertain transport failure and confirm that its call count stays at one.
