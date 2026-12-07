# Design a grader you can trust

<a id="choose-a-grader-for-a-run"></a>
Start with a claim you can verify. For a shaft measuring 10.04 mm against a 10.03 mm upper limit, a comparison with the active drawing can establish that the part is out of tolerance. Judging whether a written handoff explains the next action clearly takes a different kind of assessment. A model can earn credit for one and fail the other.

**Grading and improvement** · [Choose the grading method](#match-a-grader-to-the-claim) · [Write a G-Eval rubric](#configure-an-opik-g-eval-rubric) · [Calibrate a judge](#calibrate-an-llm-judge)

When the response contract or a field comparison requires one JSON value, repeated keys make the answer ambiguous. For example, two `disposition` fields saying `HOLD` and `RELEASE` fail that check. A JSON syntax check alone can still pass.

## Match a grader to the claim

<a id="from-an-objective-to-a-score"></a><a id="choose-the-grading-method"></a>
| What you need to know | Evidence | Grading method |
| --- | --- | --- |
| Is the reported GAAP figure correct for the requested quarter? | Verified release figure, period and basis | Earnings scenario rule or exact field comparison |
| Can a downstream system read the response? | Actual response and approved schema | JSON validation |
| Does a handoff explain why the packet must stay open? | Candidate answer, document index, signed inventory and a rubric | Opik G-Eval with an independent judge |
| Did the agent consult the register before answering? | Completed tool calls reported by the agent host | **Agent actions in order** |
| Did the answer include every requested item? | Explicit list of deliverables and the candidate answer | A calibrated yes/no decision check per item |

A grader measures the claim you give it. A successful tool call can earn full action credit even if the agent misreads the result. A complete, valid response can contain the wrong figure.

### Choose graders for this run

Start with **Automatic checks** to see what will run for this case. For example, a completed response can pass a format check and still give the wrong disposition. Match each business measure to a check that can distinguish an acceptable answer from a plausible error.

If a business measure needs a new rule, open **Design your grader** directly below the automatic checks. To reuse a saved grader, review up to three recommendations or expand **Other graders**, then choose **Add** beside the version you want. Check the selected versions before execution. A recommendation can only use the evidence available for the case. For example, a signed-revision check needs the index and inventory for the packet being scored.

## Configure an Opik G-Eval rubric

<a id="understand-the-proposed-rubric"></a>
G-Eval uses a **task introduction** to tell the judge what work to assess and **evaluation criteria** to define what earns credit. The judge evaluates the candidate answer with the evidence authorized for that grader. DASH records the score, explanation and grader version. The pass threshold determines how to interpret the score. [Original G-Eval paper](https://aclanthology.org/2023.emnlp-main.153/) · [Opik’s G-Eval documentation](https://www.comet.com/docs/opik/evaluation/metrics/g_eval)

For a receiving handoff, an example introduction is “Assess whether the recommendation follows the active drawing and receiving rule.” The team could approve these scoring anchors:

| Judge score | What the answer establishes |
| --- | --- |
| 10 | Sends the out-of-limit sample to Quality for a signed recheck and supports the decision with the active limit and reading. |
| 5 | Gives the correct next action but omits the supporting measurements. |
| 0 | Releases the sample or omits the decision. |

Opik normalizes 5/10 to 0.5. With a pass threshold of 1, that answer earns partial credit and falls below the required standard. This rubric assesses a single handoff. To score each fact independently, use separate checkpoints. [Opik’s TypeScript scoring implementation](https://github.com/comet-ml/opik/blob/cbc0c11195a51951ad472dde4bb82cab47b21ab6/sdks/typescript/src/opik/evaluation/metrics/llmJudges/gEval/GEval.ts)

## Grade a GDPval response

GDPval supplies the occupational task, human-authored criteria and their original point weights. For a published work sample, DASH uses an independent local G-Eval judge to assess each selected written criterion. A met criterion earns its published points. The total is earned points divided by the selected points available. An invalid or missing judgment leaves the combined score unavailable. [Tasks and coverage](datasets.md#try-a-published-gdpval-task)

DASH grader revision 2 asks the judge for 10 or 0 on each selected criterion. If the judge sends an unusable verdict, DASH requests one correction for that criterion against the same saved answer. The receipt keeps the valid item scores. A missing verdict leaves the total unscored. A connection failure stops further judge calls. To reassess a completed answer, open its saved case, choose **GDPval written criteria** under **Rubric from this run**, then **Grade this output**. DASH reuses the recorded judge and stores a separate assessment. The original grade stays in the report.

For the automotive sourcing task, limiting repricing to the affected modules when a design changes after supplier nomination is worth 2 points. If the judge awards those points to an answer that merely says “review costs,” inspect its explanation against the actual passage. Test that near miss before using the score to choose a model. [Purchasing rubric in GDPval](https://huggingface.co/datasets/openai/gdpval/viewer/default/train?row=15)

## Supply a case answer key

<a id="what-counts-as-an-expected-answer"></a>
The **grader** is the reusable rule. The **answer key** holds the verified facts for one case. For example, “check the signed revision against the index” applies to many packets. “RC-17 requires signed C and contains only signed B” belongs to one packet. Both candidates are assessed against the same key. It stays out of the request sent to each candidate.

If a selected grader requires a private reference, use the missing-evidence action in setup to reach the affected case. In Quick compare, write the verified answer in **Answer key for this case**, or choose **Generate answer key** for a source-backed draft. Check the quoted passages, edit the draft and choose **Use reviewed answer**. The same action is available when grading saved Quick responses against an approved text case. A disabled action explains which evidence to supply. In Dataset run, supply the reference on each row. When the public task already contains the governing facts, a suitable G-Eval rubric can use **Task and candidate answer**. A grader requiring an independent reference needs that reference before the run.

For an automotive panel inspection, review the source frames in camera-relative order. In **Verified panel inventory**, mark each zone as visible and clean, visibly defective, or obscured. Select the observed defects in each visibly defective zone. Choose **Confirm all zones visible and defect-free** only after checking the entire panel. An untouched inventory has no scoreable reference.

## Score independent facts

An inspection evidence check might ask for four facts: the active drawing, lower limit, upper limit and measured diameter. Naming only the correct drawing earns **1/4**, or 25%, under equal-credit checkpoints. Grade the disposition separately so the report shows both the useful fact and the incorrect action. Missing required evidence in the case leaves a check unscored. A candidate that omits a fact available in the source can earn zero for that fact.

## Weight a scenario rubric

Allocate 100 points across the business measures. For example, give the disposition 50 points, inspection evidence 30, and the handoff 20. Three correct evidence facts out of four contribute **22.5 of 30**. Mark the disposition **Mandatory** if any false release should disqualify a model regardless of its total. Review the weights for double counting before approving. [Read a weighted result](results.md#read-a-weighted-result)

## Find an industry grader

<a id="map-a-quick-compare-measure"></a><a id="add-an-opik-score-to-a-dataset-run"></a>
Use **Choose graders** from the run you are preparing. Inspect a saved grader’s full rule, required evidence, version and threshold. Attach it to the relevant measure and return to setup. **General** includes format and completion checks, **Industry** contains scenario rules, and **My Graders** holds your versions. For a dataset, attach a native Opik metric such as answer relevance in this same step. Removing an optional grader from a run leaves its library version available.

### Create a grader with an agent

<a id="reuse-or-revise-a-policy"></a>
Use **Design your grader** in a run or **Graders → Create a grader** in the library. Give the designer the task and its success criteria. Review any suggested rule against what the candidate will actually receive and what the judge can verify. Choose the evidence, method, judge and threshold before saving. Select the saved version for the run. A new revision lets you change the rule later and retain the meaning of earlier grades.

For a new chat-based grader, DASH preselects a loaded Gemma from LM Studio or Ollama. Quick compare, Agent EvalBench and Dataset run check the judge against the selected candidates. If no independent Gemma is available, load an independent Gemma or choose another local judge in the grader settings. Quick and Dataset GDPval cases use the same default. Each saved grader version records the judge you approved.

## Calibrate an LLM judge

<a id="calibrate-an-ai-rubric"></a>
Use **Test one output** before relying on a new rubric. Provide a known pass, a partially correct answer, a plausible but wrong answer and a case missing required evidence. Record the subject-matter expert’s expected score under **Calibration target**. Compare both the numerical grade and the judge’s reason with the expectation.

One DASH test found that a local judge gave full credit for a false acceptance even when the active limits were supplied. Where the policy follows directly from verified fields, use the rule that computes the result. For a judgment about prose, write explicit score anchors and try the revised rubric on a fresh example.

## Verify an inspection handoff against the active drawing

For the shipped structured inspection case, **Active drawing range and reading** checks drawing B, 9.97–10.03 mm and the 10.04 mm reading. **Inspection sample decision** checks whether the answer sends the part to Quality for a signed recheck. The shift note requests a recheck. The record contains no signed result. For a different part, provide its own current drawing, reading and verified receiving rule.

## Check specific deliverables with local D1

<a id="try-an-industry-decision-example"></a><a id="run-a-local-decision-check-on-both-candidates"></a>
A local decision model can judge a bounded question such as “Does the handoff state a hold or release instruction?” In **Graders → General**, configure **Requested items present** with a native local decision judge. Give the candidate an explicit list of required deliverables. Inspect each item’s result. A probability reflects the judge’s confidence about that item. A separate reference check establishes whether the instruction was correct.

For a reusable yes/no check, set the pass and fail cutoffs and test an answer between them. The judge can leave that answer unscored. Verify the native decision endpoint before selecting it for both candidates. [Decision grader setup](https://github.com/niksacdev/dash/blob/main/docs/guides/workbench.md#use-a-decision-model-as-a-grader)

For MLX-VLM, use **Find decision models** to read the preloaded checkpoint from the local server. Save the absolute path reported by the server with the grader revision.

## When a judge cannot score

<a id="choose-the-scoring-model"></a>
Before starting, check coverage for each case and make sure the selected judge is available and independent of the candidates. **Fix setup** lets you supply missing evidence or load the model. **Continue without these scores** still spends candidate tokens and saves answers for later grading. After correcting the issue, grade the saved answers with the intended version. Deterministic checks require no judge call. [Grade saved answers](results.md#grade-saved-answers)
