# DASH outcome workflow

## What a user can do

Start Quick compare or Dataset run with a sentence describing a decision and what a good answer would accomplish. A receiving inspector might ask, “Flag incoming lots outside the active drawing tolerance and send uncertain readings to review.” A financial analyst might ask, “Extract reported diluted EPS with its period and basis, and flag any adjusted figure presented as GAAP.”

The Overview track reads **Business outcome → Success metrics → Evaluation runs → Refine & rerun**.

## Reviewed workflow

| Step | What happens | What the workbench keeps |
| --- | --- | --- |
| Describe the outcome | The operator writes the objective and, optionally, a plain-English measure and per-response input or output limit. Quick compare infers the industry. A supported dataset industry selects its profile automatically. | Original objective and requested measure |
| Prepare the prompt | The expert proposes measures and a second agent audits their measurability. The implementer drafts candidate instructions from the operator’s objective, public scenario contract and token limits. The grader retains the reviewed measures and expected answers. | Model identity, role versions, requirements, proposed measures and draft |
| Review and approve | The operator edits the candidate prompt and measures. Dataset runs show the separate, fixed scenario contract. Model selection opens after approval. | An immutable catalog revision with its domain, limits, parent and applicable dataset snapshot |
| Evaluate | Quick compare runs two selected models on the same approved text. Dataset runs evaluate one or two candidates on the chosen snapshot. Runtimes apply their own chat templates. | Prompt revision, inputs, scenario and grader versions, replies, scores, available telemetry and errors |
| Refine | On a finished run, the operator can start the next revision. For a same-domain revision, the expert receives aggregate observed counts for the previous candidates and graders. The implementer can receive a budget or truncation signal. The operator reviews the resulting revision again. | Source run, measured counts and prompt lineage. Historical prompts can also be reused exactly. |

## Inspect a planning query

In Quick compare or a dataset prompt variant, **Suggest Metrics** and **Draft evaluation prompt** show the active stage and the local or hosted model. A small animated indicator stops when the call settles and becomes static when reduced motion is enabled. The latest call stays visible after completion. Each retry or hosted fallback gets its own entry with the input and output tokens reported for that attempt, even when DASH rejects the generated text. Local inference has no API charge. A supported hosted model can show a labeled estimate from reported usage and standard pricing. Missing counts and prices stay unavailable. Suggested metrics are attributed to the AI expert with a review notice, and built-in supplementary criteria retain their source.

## Review the evidence behind a proposal

For a synthetic earnings release, an expert can propose checking the reported GAAP EPS. The auditor should identify the expected value and basis needed to grade the answer, and how the grader would compare them. A downstream goal such as increasing investor confidence needs observations outside the run. Unsupported KPIs stay outside the default run checks. A successful model call alone must never certify a metric.

The operator can expand **Why these metrics?** before drafting. Edits to the selected checks require a fresh assessment or a clear indication that the explanation describes the original proposal. **Why this prompt?** shows the starting objective, the instruction added and the basis for the change. Explanations are separate from candidate instructions. Dataset reference answers, protected grader data and private model deliberation do not belong in the prompt.

## Decisions from specification and critique

- **Keep suggested measures distinct from evidence.** “Reduce false accepts” is an objective. The inspection grader can count incorrect proposed accepts on a labeled case set. Broader operational effects require their own measurements.
- **Give each role domain-specific work.** The Financial Services pair handles periods, units, GAAP versus adjusted measures and source attribution. The Manufacturing pair handles active drawing revisions, tolerances, unit conversion and ambiguous inspection rules. These profiles include sources and can refer to relevant industry tools. Live industry systems are not connected by this workflow.
- **Protect the evaluation.** Preparation gets the public scenario contract. Storage identifiers, case rows and gold answers are excluded from the model-visible dataset brief. At evaluation, the candidate receives the case input and source locator. Reference answers reach the grader. Run-informed revision passes only measured aggregates back to the planner.
- **Make approval authoritative.** The runner resolves the approved revision on the main process. Case reruns pin the original prompt. Later role edits affect future preparations. The administrator is the owner of this local desktop workspace.
- **Make a strict budget meaningful.** Before a capped run generates any candidate response, every lane and case must pass a count with its loaded LM Studio model and template. Output limits work independently. A budget or provider failure is visible in the run evidence.

## Verification

A live LM Studio test used LFM3 1.7B to prepare and execute the five synthetic Manufacturing inspection cases. Two passed the scenario grader, two returned incorrect proposed accepts and one further response failed grading. Tokenizer preflight matched reported input usage on all five. This test used an isolated database.

The desktop integration tests exercise the Quick compare and Dataset interfaces, approval, prompt and role revisions, request formatting across two adapters, dataset grading, run-informed revision, and historical replay. Their model responses are deterministic. See the [contributor guide](../../.github/CONTRIBUTING.md) for test commands.

## Author a grader from the same business outcome

In Create a grader, an inspection lead selects a Manufacturing snapshot, asks the shared domain expert to suggest success metrics, and reviews the metric auditor’s evidence requirements. The operator can edit the draft to require an active drawing citation and the actual lot ID before approving it. The grader designer receives that exact approved prompt version and the final measures. Proposals remain editable until the operator saves them. Choosing an existing approved prompt uses that version directly. Changing source keeps prepared suggestions scoped to their originating objective and snapshot. Grader planning leaves a simultaneous Quick compare draft and its candidate selections intact. [Decision record](../adr/0026-reuse-grader-planning.md)

## Compare the same measures across model outputs

An earnings analyst defines two measures before selecting candidates. One checks whether the response reports the diluted GAAP EPS from the supplied excerpt; another checks whether the response names the correct reporting period. Each has its own observable pass condition. Both candidates receive the approved task. Each returned answer goes through the same immutable grader revision for a given measure. The report can therefore show a model passing the EPS check and failing the period check while its competitor does the reverse. One evaluated prompt supplies two per-answer results for each model. Estimating success rates across production cases requires a representative dataset.

Before GO the operator can inspect which grader will score each measure, review its criterion, or leave a measure unscored. The run retains the approved metric-to-grader assignments. A failed candidate, absent reference or unavailable judge stays visible with its measured coverage. Historical composite rubrics keep the single score actually recorded. The planning activity should identify the active model and stage, distinguish corrective attempts, and disclose measured timings and usage without copying private generated content into progress events.

## Approve a structured extraction

A Manufacturing lead compares two models on extracting a part ID and diameter from a supplied observation. With structured output selected, the operator can inspect the task data and required response fields during prompt review. The same approved JSON input and schema reach both candidates. An answer with a missing field, a wrong type or an extra field fails conformance and remains inspectable. An incorrect diameter with a valid numeric type needs a content grader to detect it. Approval and run history preserve the original contract when the operator later revises a prompt. Free-form Quick comparisons and existing dataset contracts continue to work. [Decision record](../adr/0029-approved-json-contract.md)

On a Manufacturing handoff, the task asks for the drawing limit and measurement. Its selected success criterion requests the permitted range. If the implementer proposes a single numeric interval field, the draft must give both endpoints a place in the public response contract. Both candidates receive the approved shape without the private grading criterion. With two required endpoint keys, a response omitting the lower one fails conformance. A wrong numeric value still needs a content grader. A request for the upper threshold alone keeps a numeric field even when the drawing includes two bounds. An earlier approved one-number contract and its hash remain available for reproduction.

## Finish a Quick evaluation after approving the prompt

An inspection lead has approved a two-field extraction prompt. They want to pick two models, attach a specific saved grader, and run both answers through it without starting over. The approved objective and its version identify the draft setup. Opening the grader catalogue, viewing a grader, using Back, navigating through the sidebar and returning to Quick compare must preserve that setup. Before dispatch, show both selected models, the attached grader versions and what is still required to start. A measured setup step may show a count. A pending model operation without a denominator uses an indeterminate indicator. Once dispatch begins, use observed candidate and assessment records to show progress.

For structured extraction the prompt review should make field selection understandable without knowledge of JSON Schema. Show who proposed the contract, what task evidence supports each field, and how to inspect the actual schema instruction and JSON user message before approval. Indicate operator edits. A historical approval without recorded reasoning must never acquire an invented model explanation. [Decision record](../adr/0031-quick-evaluation-setup.md)

For a live LM Studio planning call, the input total reported while reading the prompt stays visible as output arrives. When the final receipt supplies different counts, it takes precedence. With no reported input total, the UI waits for usage. A verified pre-dispatch candidate count is labeled separately from final usage. [Planning activity](../adr/0021-planning-activity.md)

## Return from grader selection and protect unsaved edits

An operator adds an inspection grader to one approved Manufacturing comparison, changes a second assignment and then uses the return action. The panel identifies the prompt version, model lanes and attached count. Staying preserves the edited assignment. Discarding returns to the same setup with the first attachment intact. Choosing **Attach and return** applies the selected measure directly.

A manual grader author can use the sidebar or browser Back, keep an unsaved rule with focus on its field, then discard it on a second attempt. Forward reopens the grader page from its saved state. Normal navigation retains the task objective and both lanes. Replacing an unapproved objective with a different prompt requires a separate decision. The navigation decision issues no model or scoring requests. [Decision record](../adr/0032-workflow-navigation.md)

A runtime refresh can finish while the leave dialog is open. Accepting the original destination opens it once. Saving a grader while a separate test answer is being edited shows the new version’s receipt and retains the test answer. During a settings or grader save, the submitted controls remain locked until the write completes. In the dataset catalogue, cancelling a replacement file picker preserves the original metadata; selecting a new file opens its own form. A form from the previous file cannot register rows under the replacement file’s metadata.

## Route an industry decision to the right expert

An inspection lead starts **Prepare a quality handoff**. Both **Suggest Metrics** and the draft use the Manufacturing expert, the implementer uses the same pack, and the approved version filters graders and categorizes runs under Manufacturing. The earnings starter follows the same path under Financial Services. Selecting a starter twice leaves one copy. Switching between untouched starters replaces the objective. A written or edited objective requires confirmation before replacement. Manually combining or changing the task returns it to inference unless an operator explicitly selects a domain. On free text, a manufacturer’s GAAP disclosure and a factory’s drawing tolerance require different verification work. An unclassified summary can use General. A cross-domain correction retains the original prompt and source run links. Its expert and implementer start without the previous domain’s generated measures, grader observations or output fields.

A commissioning coordinator chooses **Review a robot commissioning packet** in Quick compare. The Manufacturing expert handles the original packet under [ADR 0033](../adr/0033-domain-routing-provenance.md). The dataset selector continues to offer the objective for its selected pack. Check that choosing the example makes zero model calls, selecting it twice keeps one copy, and replacing an edited task asks the operator.

For packet RC-17, score the closure decision separately from the supporting evidence. Closing with signed revision B fails the decision. Keeping the packet open and requesting signed revision C earns the request checkpoint. Citing the revision required by the index and what the inventory contains earns the two other checkpoints. A grader configured to require a verified reference leaves an absent reference unscored before judge dispatch.

On December 4, 2026, DASH scored three synthetic answers through Opik G-Eval with the resident LM Studio model `google/gemma-4-26b-a4b-qat`. Closing on revision B scored 0 for closure and 0 of 3 evidence checkpoints. Keeping RC-17 open and requesting signed revision C, without citing the index or inventory, scored 1 for closure and 1 of 3 checkpoints. An answer that also cited both sources scored 1 for closure and 3 of 3 checkpoints. The compound grader’s pass threshold was 1. A separate automated check confirmed that a required but missing reference causes zero judge calls.

## Read energy for an observed request

An inspector compares model answers on the same lot and opens their input and output counts. Each completed request shows estimated whole-device joules and sampled seconds when at least one valid interval exists. A contemporaneous planning attempt can have different coverage or no measurable interval. A hosted candidate exposes the DASH device’s own consumption only. Fixture replays, an unreported sensor and legacy power-only records have no measured energy. The same case receipt is available in Run history and case detail. An interrupted planning query or failed sensor read must not dispatch another model request. [Measurement decision](../adr/0035-request-energy.md)

## Evaluate a language model handoff and its decision

The operator compares the work product of two chat candidates under the same objective. A model grader can then evaluate a specific business measure on each answer. The current [Quick objectives](../../packages/service/lib/domain-starters.cts) use invented records. The language task and a decision about its resulting answer have separate entry points under [model comparisons](../reader/src/models.md#try-an-industry-language-model-workflow) and [graders](../reader/src/graders.md#try-an-industry-decision-example).

**Manufacturing.** A shift lead needs a usable handoff for shaft sample S1 from lot K7. The active drawing B allows 9.97–10.03 mm inclusive. Drawing A, now superseded, allowed 9.95–10.05 mm. The recorded reading is 10.04 mm. The supplied receiving rule routes such a sample to Quality for a signed recheck. The shift note requests one, and the record contains no signature. An example answer is “Sample S1 measured 10.04 mm, above drawing B’s 10.03 mm upper limit, so send it to Quality. The shift note requests a recheck, and the signed result is still outstanding.” A wrong disposition, an unsupported claim that Quality already signed, and a whole-lot release are distinct errors a reviewer can flag.

**Financial Services.** The Q2 release lists diluted GAAP EPS of $0.74 and adjusted diluted EPS of $0.85. The CFO called freight a headwind. The excerpt supplies no reconciliation or quantified freight effect. An example answer is “Q2 release note 3 reports diluted EPS of $0.74 on a GAAP basis and $0.85 adjusted. The CFO cited freight pressure without quantifying its EPS effect, so request the reconciliation before attributing the difference.” Distinguish accurate accounting basis and period from supported commentary when choosing graders.

| Check with a labeled reference | Expected pass | Near miss or missing evidence |
| --- | --- | --- |
| **Inspection disposition evidence** | Refer the sample to Quality using drawing B and the 10.04 mm reading. With a boundary reading of exactly 10.03 mm, accept the sample under the stated inclusive rule. | Accepting 10.04 mm under retired drawing A should fail. Omitting the required reference produces an unscored assessment before dispatch. |
| **GAAP diluted EPS support** | Report $0.74 diluted GAAP EPS for Q2 and distinguish the adjusted $0.85 figure. | Labeling $0.85 as GAAP should fail. Giving $0.74 correctly while inventing a freight explanation calls for a separate source-grounding check. Omitting the required reference produces an unscored assessment before dispatch. |

Use the same sample question, model revision, evidence and thresholds for both answers. These example verdicts follow the supplied rules. The Electron workflow applies the shipped inspection question to the two sampled-shaft answers. Its simulated native judge returns 0.92 for the supported disposition and 0.08 for the superseded-revision near miss. DASH stores grades 1 and 0 under the chosen cutoffs. Removing the reference leaves the grade missing and sends zero judge requests. The examples do not establish D1 accuracy on shift notes or earnings commentary.

In a local Quick compare check, LFM3 1.7B completed both synthetic tasks. It reported Q2 GAAP and adjusted EPS correctly, then described the freight effect as “one-time” without supporting evidence. For shaft S1, it quoted 10.04 mm and the 10.03 mm cap yet also called the sample accepted. The earnings call used 140 input and 214 output tokens, and the inspection call used 168 input and 203 output tokens. Both stopped normally under the 440-token output cap. These two candidate observations illustrate what an evidence or disposition grader could catch. D1 did not grade these outputs.

Mercedes-Benz described a pilot for querying production and quality data in its MO360 system. This motivated the quality handoff around competing evidence. [Mercedes-Benz pilot description](https://media.mercedes-benz.com/en/article/dd57aac5-7911-48bb-b61a-7c3d54cdfdff)

LSEG describes earnings-call analysis that identifies speakers, statements and topics in transcripts. The analyst briefing exercises this attribution skill using a short invented quotation. [LSEG earnings-call analysis](https://www.lseg.com/en/insights/data-analytics/ai-unlock-investment-risk-management-opportunities-earnings-call-transcripts)

## Observe candidate usage during dispatch

An inspection operator opens a running Quick comparison or a dataset case. An SDK-backed candidate reports the effective input size and approximate generated tokens during prediction. A compatible provider can report input and output in separate usage frames. Text by itself supplies no token count. Switching lanes or cases resets the display, and completed rows and history use durable final measurements. An older runner still streams previously supported progress and explains how to enable live usage.

## Read prompt cache usage on a repeated case

A manufacturing operator evaluates two inspection cases on the same model. The cases share their approved system instructions. Beside the full input and output counts, the operator can see how many input tokens that request read from the runtime's prompt cache. When a runtime reports 800 cached out of 1,200 input tokens, the input budget remains 1,200. The operator can distinguish a measured zero from a missing counter, inspect the saved case after restart, and synchronize the same measurement to Opik. A runtime that reports usage only at completion shows a pending measurement during generation.

On an already-loaded LM Studio LFM3 1.7B instance, two synthetic inspection requests each used 1,019 input tokens and produced four output tokens. The native SDK reported zero cached on the first request and 503 on the second. The live observations matched the completed receipts. The native REST endpoint on that installation supplied input and output totals but omitted a cache breakdown.

## Follow the selected candidates during a run

Start a Quick comparison with two models and hold the second response open. The first lane should show its saved response, the second should identify its active runtime, and the report should wait for the remaining assessments. Reading the same data with reduced motion should convey the same phase. On a Dataset run, a completed case moves only its candidate’s count. An interrupted case contributes one recorded result and zero successful answers.

Independent critique called out three misleading signals to avoid. A candidate still awaiting dispatch must remain queued. A token budget gives no denominator for inference progress. A recorded assessment can be unscored. The operator sees the actual candidate or judge, measured case and assessment counts, and a final verdict only after reporting. [Interaction decision](../adr/0040-evaluation-race-lanes.md)

A recorded zero appears at the scale origin, equal measurements align exactly and missing values have no marker. During a Quick request, only incoming output can trigger a short visual signal. Pausing updates or switching to reduced motion keeps the display still. The Overview model comparison uses the circuit photograph. [Timing display](../adr/0042-motorsport-timing-display.md)

## Calibrate a manufacturing judge against drawing B

A shaft reading of 10.04 mm exceeds the active maximum of 10.03 mm. The decision key calls for Quality to perform a signed recheck. The shift note records a request and the source contains no signed completion. Assess the disposition and the citation separately. Giving only the upper limit fails a request to cite both bounds. Accepting the part fails the decision even if the answer names the correct drawing.

In a local LFM3 1.7B Q8_0 calibration, providing these verified facts to G-Eval still produced full credit for a false acceptance and for the correct review decision. A missing required reference returned unscored. Both deterministic checks distinguished the two saved synthetic answers. This identifies a judge and task combination with a known failure. The original judge receipts remain available for inspection. Do not treat a reference, a plausible reason, or a low sampling temperature as proof of calibration.

## Use the same starting line for a prompt and a dataset

An operator selects two candidates for a Manufacturing inspection, checks the automatic response diagnostics and attaches a saved quality grader. On either run path, the automatic checks and selected graders are visible, and **Design your grader** is available directly below the automatic checks. Recommendations and the other available versions follow the designer. Opening the catalogue, removing a grader or choosing Back keeps the draft's models and scoring choices. Reopening the Dataset draft restores the snapshot and optional prompt variant. Dispatch pins the selected grader revision for both candidates. Both run modes open the same result view with each candidate's score against that revision. Switch from a snapshot with verified facts to one missing a required field and immediately open Choose graders. Even with a delayed catalogue read, the picker and Back link must refer to the new snapshot. The preceding snapshot’s eligible grader cannot be attached or dispatched.

## Recover a comparison with a missing business score

For a Quick manufacturing inspection, remove the grader for the approved disposition measure and select two candidates. Both lanes must name the missing check. A scored submission must reach neither candidate. The operator can map a compatible grader, revise an externally measured objective, or explicitly choose answer inspection. In Dataset run inspect the same lane coverage against the selected case set and snapshot evidence.

Open a historical two-candidate earnings comparison whose period grader lacked the reference for both answers. Enter one verified reporting period, grade the saved answers with their original grader version, and observe two judge assessments and zero new candidate calls. The original report stays incomplete. If all other pinned measures have comparable scores, the reviewed verdict uses the new pair. A grader with a different revision remains a separate assessment. A missing candidate answer requires a new candidate response and cannot be repaired with a judge.

## Run two candidates against the same inspection

An inspection lead selects LFM3 and Gemma for the same bearing-disposition question and pinned grader. Hold both candidate responses in a simulated transport. After full preflight, Quick compare must dispatch both requests before either responds. Release one answer first. Its grader can work while the other candidate still waits. Saving the scores in either order must associate each one with the correct model, grader revision and case. Request completion order does not decide the verdict.

Repeat from Dataset run with two ordered inspection cases. Hold one candidate on its first case. The other can finish grading its first answer and dispatch its second case. At most two workers may be active. An ordinary candidate error stays with the affected case. Stop the job with two requests outstanding, then check preserved answers and unresolved dispatches after restart. Recovery must issue no candidate requests. A fatal checkpoint failure must prevent the workers from picking up further cases.

A shared local runtime may service two open requests one at a time. Withhold streaming output from one candidate and ensure the UI can show it waiting while the other generates. A simulated sensor window shared by the workers appears once for the run and yields no candidate-level energy estimate. Missing measurements stay missing. This scenario verifies client scheduling. Live hardware parallelism requires evidence from the runtime. [Scheduling decision](../adr/0043-concurrent-candidate-workers.md)

## Quick compare prompt optimization

The operator gives a business objective and case evidence. A manufacturing reviewer can request a receiving disposition, or a financial analyst can ask which earnings claims are supported. Optimize prompt produces a fresh candidate instruction for that decision. Preserve source records and explicit constraints. Show the original objective, an editable proposal and an honest status when a proposal cannot be used. Approve one version and send the same reviewed task to both candidates. Dataset variants continue to respect the row’s existing prompt and scenario contract. See [ADR 0054](../adr/0054-quick-prompt-optimization.md).

## Generate, optimize and score separately

Quick compare generates an editable task from the operator’s objective. Only an explicit Suggest Metrics request proposes new evaluation measures. Generate keeps operator-entered measures and existing reviewed pairs. In prompt review, an optional optimization proposes alternate wording for the current edited instruction. The operator can approve the initial draft, keep their edits or use the proposal. Source records, bound inputs and the response schema survive optimization. The metric audit distinguishes an observable per-answer check from an aggregate that needs eligible cases or an external KPI that needs operational evidence. See [ADR 0055](../adr/0055-separate-prompt-actions.md).

The bundled earnings and receiving examples were exercised through the local LM Studio `lfm3-1.7b` planner. Both generated a task with zero automatic metrics. Finance produced a reviewable wording alternative. Manufacturing sometimes repeated its current task and retained the draft. The live metric auditor initially described an absent candidate response and separately compared an income total to diluted EPS. Metric design now requests the future answer field and a source comparison. Regression cases reject premature observations and the substitution of total income for reported EPS. These are planning checks. A proposal still needs operator review and a matching, calibrated grader before it can support an observed score. The Electron workflows exercise approval and candidate dispatch with simulated model transports.

## A decision must fit the response contract

A receiving lead asks whether a synthetic part can be accepted or needs inspection. Both candidates must have a required field for their recommendation alongside the facts used to reach it. A planner that proposes only measurements triggers contract repair before review. The same rule applies to a financial publication decision. An extraction request on the same records keeps its requested fields. Exact field lists remain under operator control, and a repeat dispatches its original contract.

The report shows the candidate's returned decision beside the raw response and keeps format validation separate from business grading. A missing decision fails the inferred contract. An incorrect recommendation can be valid JSON and requires a business grader to assess it.

## Simulate a real-world request

An incoming inspector wants to evaluate whether two models read the controlling drawing even when the handoff is terse, digressive, or contains a mistaken belief. From Quick review, select any combination of ambiguity, noise and false premise. Review the alternative, including the fallible belief beside its public source passage. Use it or keep the baseline. Verify both candidates receive the accepted request and immutable record, in plain text and structured JSON. Keep approved success measures, criteria, schema, bound values and evidence-based graders. The proposal may be rejected if the only copy of the source is mixed with instructions. Keep both drafts usable after a failed, canceled or declined proposal. [ADR 0061](../adr/0061-real-world-prompt-simulation.md)

### Simulate a request from the business outcome

The following describes ADR 0064 and earlier saved drafts. New Quick evaluations follow the [sequential prompt workflow](#prepare-an-editable-request-before-defining-success).

A receiving lead writes a quick question about releasing a lot. The initial Quick compare screen offers ordinary drafting and a simulated request with independent ambiguity, noise and false-premise choices. One submission prepares the request and its business measures. The review groups business and robustness measures with their per-answer pass conditions. A reviewer can change the wording, request an improvement, retain their business criteria, or generate another version. Trace specific generated portions by label and color and keep public evidence visually neutral. Repeated words in the source do not inherit the color of the operator's additions.

Creating a draft spends planning inference only. Approval and GO remain explicit. Neither branch may discard a successful sibling or existing operator edits if a planner fails. The reviewer can retry the simulation or enter measurable checks; require a business check and one check per selected challenge before approving this workflow. Keep direct Generate, manual measures, Dataset and grader preparation available through their established paths. See [ADR 0064](../adr/0064-simulate-from-business-outcome.md).

## Prepare an editable request before defining success

The receiving lead must decide whether sample S1 can be released. Start with the Manufacturing sample or write the objective and case facts. Select any combination of ambiguity, noise and a false premise, including none. One **Generate prompt** action calls the configured writer. Display one editable candidate prompt with additions marked in the text. Preserve original public evidence and show which markings still apply after an edit.

**Generate success criteria** is a second, explicit action. Give the Manufacturing expert the original objective and case facts. For S1 the reviewer should verify the controlling drawing, measured diameter, disposition and signed recheck. Test a clean and a noisy handoff against the same facts. The expert must not see the edited aside, injected belief, candidate answer or grader key. Show a usable explanation and retain the editor when a planner fails. Require a reviewed business condition before approval. Map the approved measures to graders in the shared setup. No candidate inference occurs until the operator launches the evaluation.

Verification includes zero and three modifiers, a custom objective, a partial or unavailable author, editing across highlight boundaries, changing the authoritative source, Back/Discard and saved-draft restoration. Compare the actual candidate messages and the private scoring inputs. A wrong disposition and a correct disposition on the same immutable record must have different scores under the pinned disposition rule. The first run is the baseline and a subsequent revision preserves its parent.

### Review a published or custom outcome under one stage

An automotive buyer chooses a purchasing assignment in **Define outcome**. Show the occupation, public request, source and six selected weighted text criteria from the original 51. The selected points total 11. The candidates receive the same public task. The grader receives each answer and the pinned source rubric. Reading published criteria requires no planning inference. If the source cannot be retrieved, keep the current draft and offer retry. Keep the baseline and every separately approved wording variation linked to the source and grading basis.

A practitioner entering a custom shaft inspection objective generates the candidate request before asking for success criteria. Keep the edited request and reviewed facts when the expert is unavailable. Give the operator a retry and a way to enter an observable measure and pass condition. Approval requires at least one complete pair and distinct measure names. Exercise removing the last pair, editing an incomplete pair, pressing Enter, retrying a failed expert and reopening the saved draft. Verify the actual candidate request and pinned grading evidence independently of the visible labels.

Keep one evaluation stage navigator in Quick compare and Agent EvalBench. Prompt preparation, review and repair live inside **Define outcome**, with contextual actions to go back. A fresh Dataset run or agent batch starts with occupation-based GDPval choices. Open saved datasets explicitly to see the incoming inspection development fixture. Verify the first screen, saved-draft restoration, retry after a failed source load and each snapshot’s per-case rules. Check that each launch path reaches its own candidate lineup. In **Choose graders**, show which checks run by default, surface relevant additions and retain the operator’s pinned choices. If a selected rule needs an answer key, exercise its recovery action from Execute, supply the case facts and return to a ready run without losing the selection. [Decision](../adr/0096-define-outcome-and-review-rubric.md)

### Distinguish a neighboring record from evidence for the current case

A receiving lead asks about S1 with the previous job’s part number still visible in the handoff form. An analyst reviews Q2 while the workbook still shows an older quarter’s tab. An operator writing their own objective might describe copying a whole row because they could not find the right field. Noise should belong to the same work and be incidental to the requested decision.

Exercise Noise alone, with Ambiguity, with False premise, and off. Inspect the actual request and marked words. A neighboring identifier needs an identifiable owner outside the target record. A note about using the form should sound plausible for someone trying to enter the request. Reject an unrelated coffee-machine anecdote, a new current-case measurement or status, and a direction to act on a different part. Removing a noise passage must preserve the authoritative source, expected business decision and scoring basis. An earlier approved prompt retains its original wording and attribution. [Decision](../adr/0066-workflow-noise.md)

### Author challenges from a new business task

An inspector asking about shaft S1 and an archivist asking whether a bound ledger can be scanned should each receive a request that sounds like their own workflow. Supply the operator's original public objective and evidence to the implementer. Every selected challenge must use newly authored words. Let the operator inspect and edit the result before approval.

Check that incidental workflow notes stay incidental. The aside must not switch the target, introduce a new measurement for it or ask for a second decision. A requester's mistaken belief needs an exact quote from the original record that disproves it. Keep that record verbatim with the approved prompt. Removing the marked passages should leave the same business decision and scoring criteria.

Exercise a custom objective, missing counterevidence, an invalid model draft, a failed request and legacy saved prompts. Inspect the normal authoring payload and the later criteria payload separately. Keep grader keys, candidate answers and prior injected beliefs out of authoring. Planning must not dispatch candidates or graders. Inspect actual local model output in context before adopting the new agent revision.

During calibration of the separate writers, before introducing the scene planner, a local LM Studio `lfm3-1.7b` Manufacturing run asked “What's the next step for shaft sample S1?” and added a remark about two inspection sheets and rereading the drawing. The requester then remembered a signed recheck. The original record said the record contains no signed recheck. The three author calls used 760 input and 101 output tokens on this trial. Generating the criteria separately produced Receiving disposition, Measurement and controlling revision, and Recheck evidence. Those expert calls received the clean inputs.

An archive operator's custom ledger task produced a question about the next step on the bound ledger, a note about archive tabs and a recollection that the intake register contained signed conservation clearance. The original register said it had no signed clearance, so scanning still had to wait. All three authors finished on their first attempt in this trial. A custom Financial Services task generated an aside about opening two similar invoice drafts while another person entered data. The unchanged records still supported CAD for the current invoice. Token counts and first-attempt outcomes describe these particular synthetic cases.

### Plan the workplace situation before writing a variation

A robot manufacturer asks a documentation coordinator whether a commissioning package is ready to close. The turnover packet contains a signed revision B and the index calls for revision C. The requested decision concerns the packet’s evidence. A discrepancy from a prior handoff, a colleague remembering a different cover sheet or a production note about other paperwork could distract the recipient. None can count as a signed revision C. The simulator should understand the work from this custom prompt, even without a dedicated robotics pack.

1. Read this case’s public task and original evidence. A commissioning packet index and folder inventory can support a request to compare the documents even when neither establishes authority to close the packet. Also exercise an unfamiliar work item and a brief such as “Test our robot.” One Generate action in Quick compare or Agent EvalBench single-case must open an editable prompt when preparation succeeds. If a false premise lacks a source fact, explain its omission in review and apply other supported choices. Keep the original wording available. Exercise saving, Discard, and resuming an older draft with a pending question. An unsubmitted reply stays out of planning, candidates and graders. Verify that generating the prompt makes zero scoring calls. [Decision](../adr/0079-draft-before-asking.md)
   Check the wording as well as the screen transition. Put an explicit request after the records in one case and before them in another. A handoff asking whether a file can close and which record to obtain must preserve both requests and identify the right work item. A generic question about the coordinator fails this check even if it opens in the editor.
2. Plan a plausible perspective for the requested variation. Use the circumstances of the task. Keep the signed or current evidence authoritative. Optional incorrect recollections need contrary evidence. Provide several distinct perspectives on repeat requests, and inspect the actual passages for realism.
3. Use the implementer to author the candidate-facing wording and validate it against that plan. Discard a failed proposal without injecting a stock aside. Show its marked passages to the operator for review before the candidates see them. Derive business criteria from the original case in a separate action.
4. Keep the case-level contract usable for a future dataset reader. Exercise two independent public row inputs with different tasks and sources. Keep the row’s private SME reference, expected answer and other rows outside planning and authoring. Quick compare is the current operator entry point.

On December 5, fresh Electron profiles used the resident LM Studio `lfm3-1.7b` to exercise the commissioning packet and an unfamiliar museum case. The bundled RC-17 task with Ambiguity produced the model-authored question “What's the next step on the commissioning packet?” For the implicit museum reconciliation, the model selected comparison and the museum loan manifest. DASH phrased “How do ‘The crate list’ and ‘The packing slip’ compare for ‘museum loan manifest’?” Each candidate preview kept the complete public record. Each preparation used two planning requests and zero scoring requests. With Noise enabled, the local writer generated a separate aside and the selected local Gemma model reviewed its scope. The tests also reject a planner response that selects a record’s “rejected designation” instead of its offered work-item label.

### First-click commissioning check

On the earlier build, entering “Test our robot,” choosing Noise and pressing Generate opened an answer box before a planner call. In a fresh Electron profile the revised flow opened a single editable prompt. A separate live case put the close decision and the request for a missing record at the end of the objective. Another put a named equipment file and handoff at the beginning. A proposed rewrite that reduced either task to a question about the coordinator lost the business request. The corrected previews kept the requested handoff, identifiers and record facts. Generating these previews created zero candidate runs or assessments. The bundled robot-cell example also produced a model-authored question and a marked false recollection about a signed checklist. Its original record still showed which revision was signed.

The local LFM3 router also initially treated two industrial commissioning tasks as Financial Services or General. Router v3 routes by what the evidence verifies. In a paired six-task check of the versioned instructions, the new router selected Manufacturing for both commissioning tasks and a pump inspection, Financial Services for a machinery maker’s earnings, and General for two administrative tasks. These observations describe this calibration set.

### Live case variation verification

The team exercised the normal Quick compare path on two held-out business scenarios and the bundled shaft sample. Initial calibration allowed a prior-shift phrase to outweigh a scope objection. It produced previews in four of four robot attempts, three of four archive attempts and one of one shaft attempts. Independent review showed that an earlier shift could still assert clearance for the very same ledger. The release requires the reviewer to identify surrounding work and an unchanged decision. A regression keeps an earlier shift’s claim about granting clearance on the active ledger out of a preview.

With local LM Studio `lfm3-1.7b` both writing and reviewing, that stricter check declined all four robot attempts, all four archive attempts and the shaft attempt. Several declined remarks described ordinary prior-work experience. A separate run used the same author and explicitly selected the resident local `google/gemma-4-26b-a4b-qat` as the Noise reviewer.

| Public case | Accepted with the separate reviewer | What the operator saw |
| --- | --- | --- |
| Robot vision false-reject pilot with verified and pending trays | 3 of 4 | Repeated, similar professional history was declined on the second request. |
| Archive digitization requiring signed conservation clearance | 4 of 4 | One accepted remark about “today’s ledger scans” left the particular ledger ambiguous. Edit the sentence to identify a separate job before approval. |
| Shaft S1 receiving inspection with all three difficulties | 1 of 1 | An indirect question, work context and a mistaken recollection accompanied the unchanged inspection record. |

All eight accepted drafts preserved the public evidence verbatim. Each request receipt identified the actual author or reviewer. These trials dispatched zero candidate evaluations, scoring calls or paid hosted requests. A long archive narrative without an assignment prompted for the missing decision before an author ran. Adding a request to summarize the procedure produced an editable prompt. These trials cover the stated cases and model versions. A perspective label cannot establish whether a story is distinct, plausible or suitable for an evaluation.

## Create and improve a platform occupational expert

A plant purchasing manager needs an expert that understands supplier quotations. A colleague studying throughput needs a different specialist in the same industry. The operator finds either expert by industry, occupation or search, can review its instructions, and can save an independent local revision. A relevant new objective selects that occupation automatically. A verified published occupation or an explicit operator selection provides stronger evidence than wording alone. An ambiguous task retains its industry expert. An existing approved run keeps its recorded specialist and policy versions.

A workspace administrator opens a real GDPval task, selects a local author and requests hypotheses about reusable professional practice. The author identifies what the occupation checks, when the check applies, and what evidence would support it. Each proposal points to actual human-written criteria in the verified task. A reviewer can reject an unsupported method, edit a useful practice and adopt it for that occupation. The revision must survive a restart and stay out of unrelated work. Using the source case again is development evidence. Evaluate transfer on an unseen task and inspect regressions before claiming better expert performance.

When a specialist identifies an evidence gap it can request a read-only search of the GDPval collection. Exercise a confident answer, cited result, no match, unavailable source and cancellation. Remote requests identify public source rows only. The candidate answers the approved public task and has no direct access to private scoring criteria. Developer traces distinguish DASH's own specialist, planner and tool activity from agents being evaluated. Preserve observed model output and available provider-issued reasoning locally. A source citation or a count of tokens cannot establish why the model chose an action.

## Install and inspect shipped agent data

A new workspace can load the four occupational experts and its bundled examples from the public catalogue without access to another user's workspace. Generate the store from a clean checkout, open it read-only and confirm a representative expert, synthetic case, catalogue rule and published source pin. Verify that recorded local edits still win after a new bundled revision. Two fresh profiles should be able to use the same default data without sharing private revisions.

Check the agent-authoring stage on a professional task where GDPval has relevant evidence, one with an unrelated occupation, and one without sufficient evidence. A source excerpt can ground the occupational context. A semantic grader proposal should separately identify the task introduction, rubric criterion, evidence and anchors. Verify source task identity and published weight before attributing a criterion to GDPval. Check that synthetic starters keep DASH attribution. Reopen the guide's public SQLite download with a standard reader.

### An occupation manager adapts a published example

Find a task by industry and occupation, inspect the verified request, then customize its objective, public evidence and business success criteria in Quick compare or Agent EvalBench. Approve it as a separate workplace evaluation with a link to the source prompt. Two managers can fork the same published task independently. Model runs may attach visual evidence. Agent endpoints currently receive text. Dataset runs use the original occupational snapshot and case-specific source points.
