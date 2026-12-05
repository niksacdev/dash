# Read scores and timings

A finished report opens with its recorded quality verdict. In **Responses and grader results**, select a case to read its candidate answers and individual checks. At narrow widths, both candidate names and recorded scores appear together above the answers. A request time appears when one was measured.

In **Expert Log**, select a finding in the business domain to read the observation, next test and proposed change. **Open case trace** leads back to the evidence. Expand **Observation source** for the reviewer and full recorded identity, then approve or dismiss the proposed follow-up.

When you review saved answers, the selected grader can reuse the case’s verified evidence. If a value is missing, enter the value for that case using the same controls as a grader test. [Supply a case answer key](graders.md#supply-a-case-answer-key)

For a failed or interrupted run, the report counts candidate cases that returned a final answer, answers with a recorded quality score, and cases without a recorded final answer. A tool check can pass even when the agent returns no answer.

## Start the next iteration

Choose **Start next iteration** on a finished Quick compare or Dataset run. This opens the saved setup for review. To test the same prompt, select the candidates, edit **Candidate inference settings**, then launch. Use the prompt revision action when you want to change the question. The first run remains **Baseline · v1**. Each submitted iteration has a new run ID and shares the series correlation ID.

For example, keep both models, the inspection record and the four grading checkpoints fixed. Change temperature from 0 to 0.35 and compare the scores in **Version history**. Both candidate models receive the same inference settings. The judge uses its pinned grading configuration. If you change the prompt, model or rubric at the same time, read the other differences before attributing a score change to sampling.

**Temperature** controls sampling variation. **Top-p** limits the cumulative probability mass available for the next token. **Top-k** limits how many tokens are considered. With temperature zero, changing the filters alone may make little difference. The local LM Studio and Ollama connections support all three controls. An unverified endpoint disables overrides for the shared lineup. **Reset to defaults** restores DASH temperature 0 and hands top-p and top-k back to the runtime. The history records requested settings. Actual runtime defaults can vary by model. [LM Studio prediction settings](https://lmstudio.ai/docs/typescript/api-reference/llm-prediction-config-input) · [Ollama parameters](https://docs.ollama.com/modelfile)

## Track improvement across runs

Open **Workbench → Run history**. The first run for an evaluation appears as **Baseline · v1**. Both candidate responses belong to that version. For example, after testing a revised incoming-inspection prompt, the same group will contain v1 and v2. Choose **Compare versions** to see each run, its parent, its status and the original candidate results. **Run ID** identifies one attempt. The **Correlation ID** identifies the group. Fixture replays have their own baseline and versions.

**Quick compare.** Choose **Start next iteration** in the report or Run history to open the original approved prompt, candidate lanes, private answer key and pinned graders. You can replace a candidate and launch, choose **Change graders for the next run version**, or **Revise the approved prompt**. Review the evidence when changing graders. A hosted decision judge asks for consent again.

**Dataset run.** Choose **Start next iteration** to reopen the source snapshot, selected models, scoring method, grader choices, weights and token settings. Change the setup and select **Run evaluation**. **Rerun case** from a single response records a linked version for that case. Its narrower case coverage is visible in the comparison.

Editing, preparing and saving a draft spend no candidate tokens and create no run version. DASH assigns the next number at launch. Open a saved draft again after launching it to prepare another version from that run. Failed, stopped and interrupted runs keep their place. Repeating v1 after v2 records v3 with v1 as its source. A new independent objective starts a fresh baseline. Reusing a saved prompt in an identified prompt family can continue its evaluation history.

**Curated series.** To compare a hand-picked collection of saved candidates, choose **Add to a curated series** from the run or open **Workbench → Curated series**. Name the collection and choose a reference candidate. **Pin as baseline** changes its comparison candidate. **Remove from series** removes a saved candidate from that collection. The original run and its automatic version remain available in Run history.

**Progress across runs** compares each recorded iteration to the named score reference candidate. In automatic history this is the first candidate in v1. If model B in v2 improves over model A in v1, this comparison alone cannot establish that B improved over its own v1 result. **Models on the same task** compares other candidates that share its prompt, case evidence and grading policy. The **What changed** column identifies other differences, including input or inference settings that could not be verified. Read each original measure with its case coverage. A change of **+10 pp** means the mean grade rose from, for example, 70% to 80% on the same fully scored cases under the same grading conditions. Revisions to a Dataset prompt can be compared on a fixed snapshot. A changed Quick input, reference answer, grader or weight can change what the test measures. The series still shows those entries and gives the reason it withheld a delta. An optional deployment label is your own annotation. A model or agent version is verified only to the extent the original endpoint recorded it.

Grouping and re-pinning use saved scores locally. Select **Open original report** to inspect its per-case grades, timings and Opik synchronization details.

## Read a weighted result

The **Approved scorecard** shows each candidate’s points out of 100, the contribution from each criterion, and failures by case. Expand **Points by case** to inspect individual totals. Each case has equal weight. An eligible candidate must pass every mandatory check across the run. Missing required scores prevent a winner.

To ask whether different priorities would change the outcome, open **Reweight saved scores**, change points or gates and select **Save weighted comparison**. The original verdict stays visible alongside the separate local comparison. This operation reads the original grader receipts and makes zero model calls. Changing a grader’s rubric or judge requires grading the saved answers again.

## Interpret model comparisons in Run history

Select a saved run under **Workbench → Run history**. For a domain pack, **Full-case pass rate** counts answers that passed every required scenario check. If both models show 0% with eight failed cases each, all sixteen answers were scored. Open a count in **Why cases failed** to see an original response and its checks. A case can appear under several reasons. A format failure can prevent field checks from running.

**Scenario routing** estimates review workload. The earnings pack flags a case if any required check fails or if the answer calls for review. Each domain supplies its own routing actions. For example, the support pack tracks requests for clarification. An appropriate request for review can pass all checks. Each fraction uses cases with that routing flag recorded. The run does not record a person taking action.

**Quality vs. latency** plots mean case grade against median end-to-end response time. Choose a saved business measure and, when available, a start state. Each model uses the same subset of cases with both timings and scores across candidates in that group. The table gives exact values when points overlap. An unknown start means residency was unverified. A single case can describe the observed run. More cases and repeated runs are needed to establish a trend. [Pipette comparison methodology](https://pipette.liquid.ai/docs/reading-results)

**Responses and grader results** opens the candidate answers and their pinned checks. **Response latency by start** shows median, P95 and sample count on a common scale. With eight timed cases, nearest-rank P95 is the slowest observed case. Expand **Resource usage** for input and output tokens, host energy and power. Different tokenizers can assign different counts to the same prompt.

The **Traceability and Observability** slide uses a GAAP-versus-adjusted EPS mismatch as an example. Inspect the grader reason locally or [sync the run to Opik OSS](opik.md) to follow a case trace with latency, available token counts and grader scores.

## Read the finish and the timing

Open a finished Quick compare or Dataset run, or open it from **Run history**. Each lane keeps its model name, runtime and team colors as you switch cases. **This case** shows the recorded weighted score when available, or the business checks that passed. Expand the checks under the answer for individual grades. The run verdict applies to the full set of cases and its mandatory checks.

Expand the timing directly under an answer. **Request to completion** runs from the candidate prediction call until DASH has the completed response. For streaming responses, **Until first visible output** and **First visible output to completion** split that interval. Prep checks are timed separately before dispatch. Load, prompt processing, generation and runtime first-token times appear when supplied by the provider and can overlap the request clock. Grading runs after inference.

A downloaded model can give a different first-case time than its later cases. **Warm** means a matching model was resident at the check. **Cold at check** means the local inventory showed it unloaded immediately before dispatch. **Cold · runtime loaded weights** means LM Studio reported loading the model for this request. **Start unknown** covers unavailable evidence, including older runs and hosted endpoints. Performance groups medians by start state and shows the number of timed requests. Compare two warm groups to study recurring latency. Use the cold group for the operator's first wait. [LM Studio response fields](https://lmstudio.ai/docs/developer/rest/chat)

## Follow a running evaluation

In **Evaluation in progress**, each selected model has a labeled lane. **Waiting for response** means DASH has dispatched the request. **Generating** appears when that candidate returns output. **Scoring** names the active grader. One model can finish while another is still generating.

On a Dataset run, the marker shows how many case results have been recorded for that candidate, including errors. Quick compare shows a brief movement when output arrives. An open request has no percentage. **Answers received** counts successful responses. **Grader assessments recorded** includes unscored checks. All labels and measurements are available with reduced motion.

For a direct LM Studio candidate, choose **Open response and trace** in the case report and expand **Provider reasoning**. Read the text alongside the recorded response and grader decision. Availability depends on the serving model and the fields its runtime returned. Each local passage holds up to 8,192 UTF-16 code units. Reopening the case reads the saved passage offline. [LM Studio response fields](https://lmstudio.ai/docs/developer/rest/chat)

A live candidate can show **Input tokens** with the label **checked** when its local tokenizer measured the formatted prompt before dispatch. Quick compare and the active Dataset case show counts as the runtime reports them. The input total usually stays fixed for one request. A native LM Studio run can show a growing **≈** output count from its prediction fragments, including tokens spent on reasoning. Only the answer text is displayed. First visible output records the delay before answer text arrived. An endpoint that only supplies final usage leaves the running token count pending. Completed results use the provider’s final receipt. In **Run history → Resource usage**, each token column shows its per-model average and the number of measured responses. An unreported count stays out of its average.

### Inspect a case’s token counts

Open the candidate’s case detail. For example, LM Studio can count 394 input tokens before dispatch and report 395 at completion. DASH shows both counts beside the response when it accepts that one-token increase. The final count must fit any explicit input cap and leave room for the full output allocation in the verified context. The runtime must report a normal stop, visible output and an output count within its allocation. The selected graders then evaluate the answer. A missing final count or another input-count difference leaves the answer available for inspection without a business score. Previously recorded runs retain their original outcome.


## Compare two answers by business measure

In Quick compare, the report pairs each approved measure with the criterion and grader version used on both answers. Inspect the two scores, the corresponding outputs and the assessment evidence. For example, one earnings answer might give the correct GAAP EPS and omit the reporting period. A second might cite the period and use adjusted EPS. If these are separate pass/fail checks, the scores are 1 and 0 for the EPS check, and 0 and 1 for the period check. The verdict is mixed. Use a labeled dataset when you need a pass rate over many cases.

A marker shows the measured score on a shared scale. Two markers at 100% on **Response present** mean that both models returned an answer. Their business grades appear separately. A zero has a marker at the origin. An unscored answer has no marker. Choose **See why cases have no comparable score** to inspect missing evidence.

## Grade saved answers

If a report says **Incomplete comparison**, open **Grade saved answers**. Choose the affected case when the run has several. DASH lists which candidate and business check lack a score. For example, both candidates may have supplied a reporting period, while the period grader lacked an expert-confirmed date.

1. Keep the original grader version selected to review that measure. If you want to ask a different question, choose a different saved grader version.
2. Enter the **Expected answer or verified facts** when required. The same facts go to the grader for both saved answers. For a dataset case that already has verified facts, leave the additional field empty. Confirm the destination if the grader uses OpenRouter.
3. Choose **Grade saved answers**. A model-based grader may use judge tokens. DASH reads the recorded candidate responses and saves each graded lane. See the scores under **Saved-answer reviews**.

When every missing case has a complete review under the original rubric versions and the original decision rule can resolve the result, DASH shows a separate **Reviewed verdict**. A supplementary rubric, a judge abstention or a still-missing case cannot establish the original winner. If the decision server selected different model revisions for the two answers, both receipts stay visible. Make one revision available for both and grade the saved pair again. In a dataset, use the serving revision named above the grader for every outstanding case. DASH preserves cases already scored on that revision. A case with two scores from a different revision remains available for an explicit review. The original run, export and synchronized Opik experiment retain their recorded scores. If a lane has no completed answer, inspect its trace. A Dataset case can be rerun explicitly to generate a new response.

## Challenge a completed verdict

**Equal scores from the original graders** means those graders assigned equal scores. Read each pinned scoring rule and pass condition beside the saved answer. **Judge score** and **Recorded judge reason** show what the judge actually credited. **Pinned judge** names the configured evaluator. When a decision server reports its identity, **Serving judge** names the model that returned that score. A fallback also shows the requested model. A grader can give full credit for an incorrect decision. The expected answer indicator distinguishes a held-out answer from instructions or case facts contained in the task. For a Quick check that uses a private expected answer, read the full grading reason here. A JSON export carries its score and a local-only notice because the reason may quote the private answer.

Choose **Challenge verdict** on the case. Select a different grader version, inspect its evidence requirements, then choose **Grade saved answers**. For the shipped Manufacturing inspection sample, DASH can use its versioned case facts to check the disposition independently. An unrelated inspection requires its own verified facts. The range check evaluates the active drawing revision, both endpoints and the observed reading. The disposition check evaluates the decision, required action and recheck status. You can apply both versions to the same pair. Each deterministic check uses no model tokens. A model-based check invokes its pinned evaluator after submission.

If a candidate also judged an earlier comparison, the original result remains visible. Choose an independent judge or a deterministic grader under **Challenge verdict** to check both saved answers. This uses the grader alone and preserves the original scores.

The report shows the supplementary result and reason beside each answer. **Scored higher on this check** applies to that case and grader version. If the decision cannot be established, the check stays unscored. The original rubric grades, winner or tie, and Opik experiment retain their recorded values.

A canceled or interrupted candidate may have saved a **Partial candidate output**. Inspect its case trace before requesting another response. For a historical provider failure, DASH shows the recoverable HTTP status or a short diagnostic and action.

## Explain a failed case

1. Open the metric in **Evaluation report** and expand **Case scores and rationale**. Check the grader revision, judged case, candidate and explanation.
2. Open the case. Compare the actual dispatched input, returned answer and held-out reference. If an earlier run reports a missing case reference, the grader lacked the correct answer for that case. Return to **Grade saved answers** to provide it once for all saved responses. Use **Test one output** in the Grader library for a separate single-response trial. An interrupted request can also leave a case **Unscored**. A score of zero records an evaluated failure.
3. For Opik risk metrics such as Hallucination, higher native values mean higher risk. DASH also shows a quality score, calculated as one minus risk, so higher quality reads consistently across the comparison.

A winner requires complete scores on the same cases, a lead on at least one rubric and no losses on the others. Read the coverage and missing evidence when the report shows a tie, mixed results or an inconclusive comparison.

## Recover from a failed step

| What happened | What to do |
| --- | --- |
| DASH lost contact with a candidate after sending a case. | Open the case and inspect its last saved output. The model may have executed. Choose a linked rerun only if you want a second request. |
| The candidate answered but a grader could not complete. | Open the case to see its saved answer and the grader’s reason. Review the required evidence, judge and output budget before testing the grader again. Missing grades remain unscored. |
| The run screen could not read progress. | Refresh the run status to check the existing job. A failed status read alone says nothing about whether the model completed. |
| The local result is available but the Opik service failed. | Inspect the case scores in DASH. Follow the sync message for the selected destination and resume the saved sync when available. |
| DASH reports a workspace write failure. | Check drive space and folder access. Inspect the last durable case in Run history before deciding which work to repeat. |

## Read device energy

For a two-candidate run, both lanes share one host measurement window. It begins after preflight and covers both workers, including their graders, until they settle. Read the energy and sampled duration as a whole-device estimate for that interval. The host sensor cannot say how many joules Gemma or LFM3 consumed individually.

For a single candidate or an AI planning query, **Device energy (est.)** can appear beside the request’s tokens. For example, **12 J · 1.5 s sampled** means that the DASH host used an estimated 12 joules during 1.5 seconds covered by whole-device power readings. The observation window can include adapter preparation or a failed request. Other applications contribute to the reading. For a hosted request, the value covers your local device only. The provider’s server energy is unavailable.

DASH integrates successive power readings about one second apart. A sensor failure or a gap longer than three seconds breaks the interval. A single watt reading can show device power but cannot establish energy. A short planning query may finish before two readings arrive. **Pending** changes to the recorded estimate or **Unmeasured** when the observation ends. Older runs display any energy already recorded. Fixture replay supplies no inference measurements.

Run history’s per-candidate energy averages use cases with a request-level measurement. A shared run reading contributes no per-candidate sample. Compare the sampled durations along with the joules. The grader verdict depends on the approved success measures.

## Find measured performance

| Question | Where to look |
| --- | --- |
| How quickly does each candidate answer? | **Run history → Performance → Response latency by start** shows median and 95th percentile per response, alongside the measured count. |
| How long did one call take? | **Open run details → Telemetry** shows request latency and time to first visible output when available. On a shared runtime, these times can include waiting for capacity. Two overlapping latencies cannot be added to calculate run duration. For an isolated timing baseline, repeat the same Dataset snapshot with one candidate per run. **Developer → Case telemetry** provides additional detail. |
| How much work did the model do? | The report shows input and output tokens when supplied. Power reflects the whole DASH host during the call on supported devices. |
| How long did preflight, all inference, judges and reporting take together? | DASH currently has no end-to-end elapsed-time chart or separate duration for each stage. Per-response latency alone cannot answer this question. |

In **Run history**, expand **Dataset pass rates on earlier runs** to inspect compatible prior runs. In a Dataset run, choose a compatible **Saved baseline** to compare passed cases and false accepts. The two lanes use only cases measured on both sides. **Change in count** gives the current count minus the baseline count.

These charts use local records. A recorded-answer replay has no measured candidate inference timing. An unavailable sensor reading stays missing. To inspect the same run as experiments in Opik, [sync the saved run](opik.md).

## Read cached input tokens

Open a candidate response or its case telemetry and look beside **Input tokens**. **Cached input tokens** tells you how much of that same prompt the runtime reused. For example, **503 cached** out of **1,019 input** means the model received all 1,019 input tokens. Keep the full input count when setting a context budget. **0** means the runtime reported a cache miss. **Pending** means a live request is waiting for a measurement. **Unreported** means the completed request supplied no usable count.

A provider may report cache use during prompt processing or only with the final receipt. Each model, case and planning attempt has its own count. A cache read can reduce prompt processing time or the input charge under a provider's pricing plan. DASH shows an estimated monetary cost only when it has the required usage and supported rates. [Prompt caching at OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching)

## Review the Expert Log

Open **Workbench → Expert Log → Needs review**. The list groups observations by business domain. Select a case to see its improvement card. Use **Previous** and **Next** to move through the queue. **Approved** uses the same layout for findings ready to act on.

For one run, open **Run history → Trace review and sync → Review findings in Expert Log**. The queue shows which saved case traces were reviewed locally and which have retrieved Opik evidence. A review can finish without finding an issue. Queued, partial and unavailable reviews are counted separately. For an older run, choose **Analyze saved traces** in its report. If the reviewer model is unavailable, load a compatible local LFM3 chat model and use **Retry incomplete reviews** in Expert Log.

| Starter reviewer | What to inspect in its finding |
| --- | --- |
| **Grounding reviewer** | The specific claim in the final answer and the public case record or reported tool result that supports a narrower or different claim. |
| **Performance and grading reviewer** | Measured model turns from the same case, or a pinned grade and evidence supporting a calibration check. A slow turn alone cannot establish its cause. |

Open a finding to see its reviewer version, actual model when available, cited evidence, improvement target and proposed retest. Use **Open case trace** to inspect its source. For a supported follow-up, edit the proposed investigation and select **Approve for follow-up**. Choose **Dismiss** when the evidence does not support it. This review preserves the original answer and grader score.

Start with the recorded answer and the business check. The receipt identifies the candidate and its revision when available, the prompt actually dispatched, the original rubric and its score. An agent receipt also shows the runtime and tool events the host reported. You can inspect the evidence locally even when Opik is offline.

**Example.** A receiving rule requires a hold. One model says “Hold” and another says “Release.” The judge awards full credit to both because both answers name a disposition. Open the passing grade on the “Release” lane from **Responses and grader results**. Choose the judge as the improvement target. Record your name, an expected score of 0 on the 0–1 scale, and the evidence that contradicts the judgment. A useful next test is to grade the same two answers with a rubric that checks the disposition against the receiving rule. The original judgments and the other lane remain available for comparison.

In Agent EvalBench, read the public input, observed tool operations and final answer together before attributing a failure. A valid response can express the wrong decision. A successful lookup can return a record the agent interprets incorrectly. If the host shared only an operation receipt, the retrieved content remains unknown. [Evaluate an agent case](agents.md)

Choose the target that owns the proposed change. For a **model**, identify the missed requirement and retest the next model revision on the same case. For an **agent**, check the recorded tool evidence and retest its deployment in a fresh session. For a **prompt**, inspect the actual instruction and compare one wording change with the model and grader held fixed. For a **judge or scoring rule**, compare its original result with the SME’s expected score and rationale. You can leave separate feedback on more than one target for the same receipt.

Confirmed below-threshold business checks enter the queue automatically. Starter reviewers can also find grounding or timing issues on a case whose grades passed or remain unscored. Only findings become review cards. An SME can still open a passing receipt and flag a discrepancy the reviewers missed. Recording feedback uses the saved evidence and makes no inference call. A missing tool event in a partial trace leaves that action unknown.

Approve a proposed follow-up when someone can reproduce the observation and tell whether the change helps. **Copy approved observations** copies a summary for the development team. The copy includes the approved wording and investigation. Evidence excerpts and receipt-level SME notes remain in the local detail view. Use the trace link to inspect them there.

### Verify an approved finding

An approved trace finding shows **Awaiting retest** until there is a linked result. Under **Verify improvement**, select a saved agent release or model revision from the same version history, choose the measure, then select **Verify with saved results**. The baseline report’s **Start next iteration** action prepares a follow-up if one does not exist. Comparing saved results makes zero candidate or judge calls.

For example, a new release might use fewer first-turn output tokens to look up missing packet RC-19 while still returning the expected **UNKNOWN**. This is a measured change on one case. Repeat on additional held-out cases before treating it as a release-wide improvement.

The card links both case traces and shows the measured change alongside the business checks scored on both answers. A faster model turn with a worse disposition yields **Mixed result**. Different source evidence, incomplete tool receipts, missing measurements or changed grader pins can make a comparison **Incomparable**. A repeat on the same revision measures variation. Results apply to the matched case. For a judge or grader finding, use **Review saved score** and assess the original answer under the rule you plan to change.

## Read a partly correct answer

Open **Responses and grader results** to read the original candidate output. In its grader results, compare the expected condition with the recorded judge reason. When a grader has equal-credit checkpoints, its evidence lists the points earned and missed. **25% credit** and **Below threshold** can both be true. A missing score means the grader could not establish a result. Use **Open response and trace** to inspect the saved case. **Review in Expert Log** opens observations for that trace. Use **Review this score** on a specific grader result to dispute a passing or failing judgment. [Set up checkpoint grading](graders.md#score-independent-facts)

### Find help during run setup

In Quick compare or Dataset run, use **Search models** to find a candidate. Quick compare uses two lanes. Dataset run accepts one or two. Read the status beside the launch button to find out which setup step still needs attention.

Focus, hover over or tap the help control for a sampling setting or the weighted rubric. For example, **Top-k** limits how many next-token options the runtime considers at each step. The output token budget limits the length of the whole answer. Press **Escape** to close the tip and continue where you were.

For a scene comparison, see [Attach and grade visual evidence](visual-evaluation.md).

## Inspect a DASH platform agent

Open **Developer → Platform agent traces** after planning a task. Select an execution and follow the specialist's model calls and GDPval lookups in order. Inspect the occupational version, evidence consulted, result, timing and available token usage. A model's own reasoning is available for inspection when its provider returns a separate reasoning channel. A missing channel leaves the reasoning unavailable. Use the trace to locate an instruction or evidence problem, then create an expert version and compare it on new tasks. Use **Previous step** and **Next step** or the arrow keys to move through the journey. These controls also work in a saved customer agent evaluation under **Run history**. Open the tool exchange to inspect the requested search terms and the public evidence returned. The portable source receipt contains the lookup status and verified citations. Search arguments and model excerpts are available in the local inspector. An excerpt can reflect details from the task.
