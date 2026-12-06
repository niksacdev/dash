# Interpret a result and test an improvement

<a id="read-scores-and-timings"></a>
Two models give opposite instructions for an out-of-limit part. Both responses are valid JSON and both contain a disposition. If the report shows a tie, read which checks earned the points. A format check can pass both answers. A check against the active drawing should catch the false release.

**Grading and improvement** · [Interpret a score](#compare-two-answers-by-business-measure) · [Compare versions](#track-improvement-across-runs) · [Challenge a verdict](#challenge-a-completed-verdict)

If a saved run has unreadable history metadata, **Run history** lists its ID separately. You can still open other reports. The ID identifies the original record if you restore a workspace backup.

### Where the evidence is saved

DASH keeps each local workspace in the Electron profile’s `dash.sqlite`. SQLite stores the run identity, candidate results, grader receipts and trace relationships. JSON columns preserve the fields each provider returned. Attached frames are stored separately as binary data. A per-run JSON file is created when you choose **Export run JSON** and select a destination. An exported dataset run can include its case references. The public GDPval download cache holds verified task material and occupational excerpts. Local Opik setup also saves its connection port in a small configuration file. Connected services have their own storage and retention settings. [Opik publication scope](opik.md)

For a full workspace backup, close DASH and copy the profile folder, including any SQLite sidecar files. For a backup while the app is running, use SQLite’s online backup mechanism. A JSON run export is for sharing a report. [SQLite backup documentation](https://sqlite.org/backup.html)

## Compare two answers by business measure

A response can finish and still breach its token budget. **Answers received** counts the observed final response. The run records the budget error separately and withholds the quality grade.

Read **Candidate outputs** first. Each card identifies the model or deployed agent and shows its saved answer for the selected case. Open **Grader scores and evidence** for a model or **Agent trace and grader evidence** for an agent. The run also groups **Performance and usage**, **Evaluation scores and evidence**, and **Run configuration and telemetry** beneath the verdict.

<a id="read-a-partly-correct-answer"></a><a id="explain-a-failed-case"></a>
Use **Read full task objective** to inspect the approved assignment behind the run title. For a GDPval run, **Approved source rubric** reopens the criteria and points saved with that case. For a custom run, review the approved measures and pass conditions.

In **Responses and grader results**, select the same case for both candidates. Read the request and each original answer, then compare the expected result, grader version, score and recorded reason. For financial extraction, check the figure, basis and period separately. A model that reports $0.85 adjusted as GAAP has made a substantive error even if it copied the quote correctly.

| What you see | What it means for the decision |
| --- | --- |
| Zero | The check ran and awarded no credit. Inspect the expected and actual answers. |
| Partial credit below threshold | Some requirements were met. Inspect which ones were missed and whether a mandatory condition failed. |
| Unscored | The check produced no usable result. Inspect missing references, judge availability or the recorded reason. |
| Equal grades | The selected rules awarded equal credit. Check whether they actually distinguish the decisions you care about. |

## Compare a control with its wording variation

In a paired GDPval dataset report, find the **Source task**, **Condition** and **Candidate** in **Control and variation scores**. Read across the row to compare the candidate’s **Control** and **Variation** scores against the same published written-content criteria. A control score of 100% and a variation score of 75% produce a **Change** of −25 percentage points. Inspect both answers and their grader receipts to find which criterion lost credit. If either grade is **Unscored**, the change is **Unavailable**.

## Read a weighted result

The **Approved scorecard** gives points out of 100, the contribution of each criterion and the mandatory checks that failed. Cases have equal weight. A high average can coexist with a disqualifying false release. Open **Points by case** to find it. **Reweight saved scores** tests different priorities on the existing grades. To change what a criterion measures, use a new grader revision. [Choose weights and mandatory checks](graders.md#weight-a-scenario-rubric)

## Track improvement across runs

Open **Run history** and choose **Compare versions** for the evaluation. The first run is **Baseline · v1**. Each subsequent launch in that series gets its own run ID and shares a correlation ID. **What changed** records differences in the prompt, candidates, settings or scoring. A separately curated series lets you choose a different reference candidate for a collection of saved results.

Read the named baseline candidate and the number of matched, scored cases. A rise from 70% to 80% is ten percentage points when the measure and case set are comparable. Comparing model B this week to model A last week answers a different question from whether B improved. Where the inputs, references or grading rules changed, DASH may withhold a score difference. Inspect the individual versions to understand why.

## Start the next iteration

Choose **Start next iteration** on the original report. To test a prompt revision, keep the model, cases and scoring rules fixed. To test a new agent release, keep the prompt and cases fixed and verify which deployment served each run. For a sampling experiment, change a supported setting such as temperature while keeping the other settings fixed. Repeat on additional cases before attributing improvement to the change.

## Interpret model comparisons in Run history

**Full-case pass rate** asks how many answers met every required scenario check. Zero of eight *passed* can mean all eight were scored and each failed at least one check. Look under **Why cases failed**. In the earnings pack, **Scenario routing** flags cases that failed a required check or whose answer called for review. The fraction describes potential analyst workload. To establish actual time saved, measure the work analysts did.

**Quality vs. latency** compares the selected grade with median response time on cases that have both measurements for both candidates. Check the case count and warm/cold grouping. A single fast, correct answer is a reason to test more cases.

## Grade saved answers

For an **Incomplete comparison**, find the missing check and its reason. Supply verified facts if the grader lacked a reference, or restore its judge. Choose **Grade saved answers** to apply the rule to the original outputs. A model judge may use tokens. The candidates do not need to generate again. The report retains the original and the later assessments. If a run used an older rule for reading JSON fields, grade each remaining case with the current rule to get a comparable verdict. Each case keeps its original score.

## Challenge a completed verdict

If a judge awarded full credit to an incorrect answer, open **Challenge verdict** on the case. Compare the source, both answers, original rubric and judge explanation. Apply an independent field check or a revised rubric to the same saved outputs. Record the subject-matter expert’s expected score and reason. Changing the judge or rubric is a test of the evaluation itself.

## Review the Expert Log

A trace can show where to investigate. If the agent requested the wrong packet, test how it selects the packet. If the right inventory reached the agent and it still recommended closure, test how it applies the document rule. If the handoff was correct and the grader penalized it, review the grader. Tie each proposed change to a specific answer, tool result or judgment.

In **Expert Log → Needs review**, open the linked case before approving a finding. Check the target, cited evidence and proposed retest. Edit the investigation, **Approve for follow-up** or dismiss it. A trace with missing tool output may support a question for the agent owner even when it cannot establish the cause. [Inspect an agent journey](agents.md#diagnose-a-lookup)

### Verify an approved finding

Under **Verify improvement**, choose the follow-up from the same version history and the measure you intended to improve. Compare the original and follow-up traces. A faster agent that now releases the wrong part has a **Mixed result**. Changed evidence, missing scores or a different grader can make the comparison **Incomparable**. Use additional held-out cases to check whether the improvement transfers.

## Find measured performance

<a id="read-the-finish-and-the-timing"></a><a id="follow-a-running-evaluation"></a>
During a run, check which candidates have been dispatched and whether DASH is waiting for a response or grading a saved answer. For a finished case, use the measured intervals below.

| Question | How to interpret the measurement |
| --- | --- |
| How long did a user wait? | **Request to completion** covers the candidate request through the final response. When streaming, time to first visible output and time for the rest of the answer explain the wait. Grading follows generation. |
| Will the first request be slower? | Compare **Warm** requests with models already loaded and **Cold** requests that needed loading. DASH distinguishes residency at the check from a load the runtime reported. Keep unknown starts separate. |
| How consistent is response time? | Inspect median, 95th percentile and sample count. With eight timed cases the nearest-rank 95th percentile is the slowest observation. Concurrent requests to one host may include time waiting for capacity. |
| How much did the model process? | Input and output tokens describe usage. Different tokenizers can give different counts for the same text. A price estimate needs both measured usage and applicable rates. |

### Read cached input tokens

<a id="inspect-a-cases-token-counts"></a>
A cache read is part of the input total. If a runtime reports 503 cached out of 1,019 input tokens, the prompt still used 1,019 tokens of context. A reported zero means a cache miss. An absent reading means the runtime did not supply the count.

### Read device energy

DASH estimates energy in joules from power samples on supported hardware. For two overlapping candidates, the shared measurement includes work on the DASH host during the sampled interval, including grading. It cannot allocate energy separately to each model or measure electricity used by a remote provider. Check the sampling duration and compare isolated runs when you need a per-model measurement.

## Recover from a failed step

<a id="find-help-during-run-setup"></a>
For an issue before dispatch, [review model and grader setup](models.md#finish-an-approved-quick-evaluation). If a request lost contact after dispatch, inspect the last saved answer and the runtime before repeating it. If only the judge failed, grade the saved answer. If only publication failed, resume the saved sync. Each action repeats a different kind of work. [Opik publication and recovery](opik.md)

## Inspect a DASH platform agent

When an expert proposes an unsuitable prompt or measure, open **Developer → Platform agent traces**. Inspect which occupational expert was selected, the public GDPval material it retrieved and the proposal that followed. Revise its instructions if the evidence supports a change, then test the new version on an unfamiliar task. To inspect an external agent being evaluated, open the case journey in **Run history**.
