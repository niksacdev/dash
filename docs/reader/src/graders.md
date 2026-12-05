# Choose a grader for a run

Use the collection links beside **Grader library** to jump to **Industry**, **My Graders** or **General**. Each card keeps its rubric details and actions available by keyboard or touch.

## Configure an Opik G-Eval rubric

From an approved Quick compare or Dataset setup, open **Design graders** and review a proposed local Opik rubric. Quick compare also offers a generated rubric for each approved measure. **Judge task introduction** tells the judge what work to evaluate. **Evaluation criteria** describe what earns credit. Edit both before saving or launching. Inspect the pinned instructions in the grader library and run report. **Create a grader** also lets you enter them directly.

For example, the candidate is asked to review a measurement against a drawing and give a receiving decision. The judge task can be “Evaluate whether the receiving recommendation follows the supplied drawing.” The criteria can give 10 for a correct decision with its supporting measurement, 5 for a correct decision without that support, and 0 for a wrong or missing decision. A response that only repeats the measurement earns 0 under this policy. A rubric measuring faithfulness alone would answer a different question.

With **Task and candidate answer**, the judge receives the actual candidate task, including any supplied public source record, and that candidate’s answer when it becomes available. In prompt review, **awaiting a grader** means you can select a scoring rule for this evidence. Use a reference-based check when the comparison depends on a separately verified answer. An older or undetermined measure can initially suggest a reference. Choose **Task and candidate answer** when you verify the needed facts are in the task. A measure explicitly approved against a separate reference keeps that requirement. Use recorded actions to verify tool execution. The **pass threshold** only determines the verdict after scoring. G-Eval normalizes 5/10 to 0.5. With a threshold of 1 this is a scored failure. A missing required reference or a judge that could not run produces no numeric score.

On a synthetic receiving check, the local LFM3 judge gave full credit to all four sample answers under the first rubric, including a wrong decision. With reviewed instructions that named the candidate’s `output` field and gave explicit omission and citation anchors, the same model returned 1 for a supported decision, 0.5 for a decision without the values, and 0 for both an omitted and a wrong decision. On a separate held-out task the unedited generated rubric gave all four answers full credit, even though the judge’s reason recognized the wrong decision. Missing a required separate reference produced no score and no judge call. Use your own positive, partial, wrong and missing-evidence examples to calibrate the judge and rubric you plan to use.

## Supply a case answer key

A **case answer key** records what is true for one example. A **grader** is the reusable rule that scores each answer. For example, “use the active drawing” is a rule. “For this part, revision B allows 9.97–10.03 mm and the reading is 10.04 mm” is evidence for this case.

In **Quick compare → Answer key for this case**, enter the verified answer in your own words. When an inspection check needs precise values, fill in the labeled fields using the case source. The names above each input show which graders use it. Both candidates are scored against the same key. Candidate requests exclude the key. Checks that can read a verified bundled sample use its existing evidence.

In **Dataset run**, the key belongs to the individual case in the selected version. In **Test one output** or a saved-answer review, a field grader asks for the expected value and its type. Choose **Text** for identifiers such as `0012`. Choose **Number** for a numeric measurement. When testing a grader, **Calibration target** is the score you expect the grader to assign to that particular answer.

## Weight a scenario rubric

In Quick compare or Dataset run, select business graders and turn on **Weighted scenario rubric**. Allocate 100 points across criteria. Set **Mandatory** for a requirement that every case must pass, even when its point allocation is zero. Automatic diagnostics such as valid JSON stay visible separately.

For an incoming inspection you could assign 50 points to the disposition, 30 to inspection evidence and 20 to the handoff. The **Inspection evidence coverage** grader checks the drawing revision, lower limit, upper limit and measured dimension. Three correct facts earn 22.5 of its 30 points. A false release still disqualifies the candidate. In Financial Services, **Earnings context coverage** gives one point each for the requested field, period and reporting basis.

Use **Design graders** to propose checks. When the designer supplies priorities, **Why these weights** shows its reasons. You can edit the allocations before GO. Read each criterion’s scoring rule to avoid counting the same fact twice. For a Quick compare G-Eval rubric, expand **Edit rubric and judge**. Choose **Rubric anchors** to allow partial credit, or **Pass or fail only** for a single exact requirement.

To calibrate a grader, open **Test** and enter the SME’s expected score under **Calibration target (optional)**. Test a known pass, a near miss and missing source evidence. DASH records the target separately from the judge input and shows expected and observed scores together. A correct answer can earn partial credit when its evidence is incomplete. A missing reference can leave a case unscored.

[Read a weighted result](results.md#read-a-weighted-result)

The **AI Industry Graders** step in the Overview uses versions from **Workspace → Graders**. Choose an existing industry check or review a proposal from the grader designer. Start with the evidence a domain expert needs to decide whether the answer is correct.

## Find an industry grader

Open **Workspace → Graders**. **Create a grader** stays at the top. The **Industry catalogue** groups the shipped checks under Financial Services and Manufacturing. General, Industry and My Graders use the same card layout. Each saved version previews its scoring rule. Open **Inspect scoring** to expand the complete rubric, see the evidence it uses and read the pass condition. Decision cards show the yes/no question and cutoffs. Opik metric cards explain how DASH interprets the native score.

From Quick compare or Dataset run, open **Choose graders**. The return panel identifies the approved prompt or dataset snapshot and its selected lanes. **Add to comparison** or **Add to dataset run** attaches a saved version in place. Use **Attach and return** when reviewing its assignment. **Back to evaluation setup** returns to the same draft. If a measure assignment has unapplied edits, **Stay here** lets you finish it.

Both setups show **Selected graders** even when empty. **Change** opens the catalogue to replace a specific revision and keeps the current grader until you confirm. **×** removes that version from the run. **Restore** undoes the most recent removal during editing. **Automatic checks** lists the defaults that will run. Open **Design graders** directly beneath that list to propose another check. When an older running version cannot verify coverage, quit and reopen DASH to resume the saved setup. A temporary catalogue read error offers **Retry**.

In **Quick compare → Graders**, select **×** beside a measure to remove its grader for this comparison. The measure stays visible as **Unscored**. **Restore** brings its grader back during editing. After a reload, use **Choose** to select a grader again. Removing the last check that needs verified facts also removes the reference requirement. You can remove an additional saved grader with **×** and add it again from the catalogue. In **Design graders for this prompt**, use **×** or **Restore** before confirming the proposals to save. Automatic checks remain active, and saved library versions stay available for other runs.

When you edit a manual grader or type a new answer for an industry case or a single-output test, DASH asks before navigation discards those edits. Choose **Stay here** to keep typing, or discard the edits to open the destination. An assessment you already submitted continues while you browse. Its result appears under **Test one output**.


- **Test** lets you pick a compatible dataset snapshot and case, inspect the source and expected response format, and paste an answer. Scoring uses the selected case and rubric and returns its score and explanation. An earlier model run is optional.
- **Use in Run** carries the exact grader version into Dataset run. Choose your candidates and press **Run evaluation** when ready.
- **Create Version** opens an editable copy of a shipped grader. Save it to **My Graders**. Earlier run reports keep the revision they used.

**My Graders** includes your own rules, saved rubric versions and copies of industry checks. **General** contains cross-industry diagnostics and Opik metric templates.

## From an objective to a score

1. Open **Create a grader**. Describe what a good response must do. Choose **Suggest Metrics** to have the domain expert propose measures and the auditor review their evidence. Edit the measures, draft the evaluation prompt, then choose **Approve prompt & propose graders**. If you choose an existing approved prompt, go straight to **Propose graders**. **Write manually** is available when you already have a rule.
2. Open **Reasoning summary** to see which measures an automatic grader covers, its version and why it applies. If all measures are covered, choose **Done**. Select **Save** on the new or reused checks you want. **Ready to evaluate** shows each saved name and version. You can also pick an existing version directly from the library.
3. Choose **Test one output** to paste a task and an existing answer. Select **Score this output** to see the grade and rationale. You can browse elsewhere in DASH while scoring is in progress and return to **Test one output** for the result. If the assessment fails, the draft stays in the current DASH session for editing, retry or discard. When a grader requires an expected answer or recorded agent steps, supply them before scoring. You can make this test using an answer you already have.
4. To evaluate model responses across cases, choose **Use in a dataset run** on the save receipt, or **Use in Run** on its card. DASH opens its source snapshot when applicable. If several snapshots match, choose the family, version, split and industry. Review the selected grader versions, select the candidate models, and press **GO**. You can add or remove graders before starting. Each run records the versions used.
5. Open the completed run’s **Case scores and rationale** to see which answer passed, failed or lacked enough evidence to score.

### Understand the proposed rubric

The proposed grader shows the **Scoring rubric** or **Scoring rule** and the threshold it will use. Open **Reasoning summary** beneath the designer model name to see the recorded justification for each choice and any measures that lack sufficient evidence.

For an earnings task, a grader can check whether the answer identifies diluted GAAP EPS as **$0.74**, identifies **$0.85** as adjusted EPS, and flags a missing reconciliation if the supplied release says none is available. Whether the team reduced analyst review time requires separate timing records. An unmeasurable business figure can stay unscored while an observable answer requirement gets its own rubric.

**Runtime and format checks** are diagnostics. **Generation completed** means the runtime reported a normal stop. **Response present** means the model returned text. Inspect the domain rubric and case result to assess the quality of that text.

## What counts as an expected answer?

An expected answer, also called a *case reference*, is what a reviewer considers correct for this particular task. It can be a short fact or an accepted decision. For example, “The active drawing caps the diameter at 10.03 mm. The 10.04 mm sample goes to Quality for a signed recheck.” The **rubric** says which parts of a response earn credit. The **expected answer** supplies the facts needed to apply that rule.

Quick compare shows the names of the checks that need your expected answer. You can also choose a grader that works from the task and response, or leave that measure unscored. Before GO, an unsent expected answer stays in the current editing session. Enter it again after reloading. Once you start, DASH saves it with the local run. A selected hosted decision grader can receive it after you confirm its destination.

## Map a Quick compare measure

From an approved Quick comparison, choose **Choose graders** to open the catalogue for that specific draft. Attach a compatible version, then return to the comparison to see it beside the two chosen models. When you open the catalogue independently, **Use in Run** still offers the dataset workflow.

After approving the task prompt, inspect each measure and its pass condition before selecting **Run evaluation**. A saved deterministic check can answer a literal question. Choose a dedicated Opik rubric and judge when several phrasings can satisfy the condition. Read its full-credit and failure conditions. For a check that needs a known correct answer, fill in **Answer key for this case** once. Both candidates receive the same approved task. DASH supplies what you entered to the graders that require it after the candidates respond. For a dataset, supply the answer on each row. A business outcome that needs later operational data stays unscored until you have that evidence.

Both candidates receive the same task and each returned answer goes to the same pinned grader versions. A prompt with two independent model-judged measures and two candidates can require four assessments. Additional automatic diagnostics appear separately in the results. Earlier prompt versions can still use their original combined rubric.

## Choose the grading method

| Success criterion | Grader to use |
| --- | --- |
| The model must return a specific label such as `HOLD`. | Match the reference exactly on a labeled dataset. |
| The model must use the requested GAAP figure or the active drawing revision. | Attach the matching **Industry** grader. Inspect the expected fields or evidence for that scenario. |
| The answer should address the user’s question or help them act. | Configure Opik **Answer relevance** or **Usefulness** with a local judge. |
| The response must be grounded in the approved evidence. | Use Opik **Hallucination** with a nonempty case reference. DASH also offers **Moderation** for content-risk checks. |
| An SME describes several qualities in plain English. | Use an Opik G-Eval rubric, or ask the grader designer to propose checks from your objective and success measures. Review thresholds and evidence before confirming a revision. |

## Add an Opik score to a dataset run

1. Open **Workspace → Graders → General → Opik metric templates**. Pick **Configure metric** on **Answer relevance**.
2. Choose a local **Judge model**, review the pass threshold and select **Save grader version**. The version fixes the judge and grading policy used for the run.
3. Choose **Use in a dataset run** on the receipt or **Use in Run** on the saved card. In a run you already have open, **Choose graders** opens the catalogue for that evaluation. Under **Manage version**, **Use on new runs** enables the revision as a cross-industry default for eligible future runs.
4. Run your candidates, then open **Run history → Evaluation result**. Open **Case scores and rationale** in the detailed report to see the native score, direction and judge’s explanation.

For earnings extraction, pair relevance with a grader that checks the requested accounting basis. An answer can address EPS directly and still quote adjusted EPS when the question asks for GAAP.

## Choose the scoring model

In **Create a grader**, the AI designer can propose a rubric. Review **Scoring method** on each proposed check. **Judge model · local scoring runtime** chooses the model that will score answers with Opik. You can choose a different model from the one that drafted the rubric or the candidates you plan to compare. **Write manually** uses the same local judge list. Saving pins the grader version, runtime and model identity, including a model revision when the runtime reports one. **Use this exact version** keeps an existing judge. Derive a customer version to change it.

For a single yes/no question, choose **Decision model · yes/no**, write the question so “yes” means pass, and select the native protocol and loopback endpoint. **Find decision models** lists the models that endpoint advertises for native decisions. Choose one, check the fail and pass cutoffs, and review which evidence it will receive. **Task and candidate answer** hides held-out labels, SME notes and agent traces, even when a case has them. **Candidate answer only** also hides the task. If a task-and-answer grader receives an empty task, DASH records the case as unscored without calling either scoring backend. If dataset rows have individual SME rubrics, also select a grader that receives case evidence. The decisions protocol returns a probability. Scores are 1 above or at the pass cutoff, 0 below or at the fail cutoff, and unscored between them. Switching a proposed multi-level rubric to a binary check asks you to write the new criterion. Switching back restores the original rubric. A derived grader inherits the source evidence scope and any required reference or agent trace. Review the evidence setting to change which fields the scoring model receives.

| What you want to measure | Suggested method and evidence |
| --- | --- |
| A required literal, exact answer, valid JSON, or required JSON fields | Use a deterministic check or the approved JSON contract. Answer presence and generation completion are separate diagnostics. |
| Financial values, basis, period, currency, citation locator or review routing | Use the Financial Services catalogue with its labeled release. Manufacturing has corresponding labeled checks for drawing and lot identity, normalized readings, disposition and routing. |
| Whether the response addresses *each requested deliverable* | Under **Write manually → Start with a yes/no grader**, try **Requested deliverables addressed**. It evaluates coverage from the task and answer. Check factual accuracy separately against trusted evidence. |
| Whether the response flags a missing source and withholds a dependent conclusion | Try **Requested missing-evidence disclosure** only on cases that explicitly identify the gap and request both actions. You decide whether that prerequisite applies. Omit this check on other cases. |
| Overall answer relevance, usefulness, moderation or hallucination | Configure the available Opik metric with a local judge. Hallucination needs source context. Choose G-Eval with anchored scores for partial credit or several dimensions. |
| Whether an agent called a tool in the required order | Use the deterministic trajectory check with recorded calls. To judge whether the returned tool evidence supports the answer, explicitly require observed agent actions and calibrate a separate decision or rubric against labeled traces. |

The cross-industry decision questions are editable experimental starters. They have no measured accuracy rating or default attachment. Use **Test one output** with a labeled pass, a plausible near miss and a missing-evidence case before attaching a version. For example, ask for the lot ID and hold instruction. An answer listing only the ID should fail completeness. If the task says the drawing is missing and asks whether the lot can be released, a disclosure check should distinguish an explicit hold pending the drawing from an answer that notes the missing drawing but approves release. Missing evidence required by a reference-based grader leaves that case unscored before inference. [Repeat the synthetic grader checks](https://github.com/niksacdev/dash/blob/main/docs/reviews/decision-model-graders.md#repeat-the-synthetic-grader-checks).

## Try an industry decision example

Open **Workspace → Graders → Create a grader → Write manually → Decision examples · grade an answer**. Select **GAAP diluted EPS support** to judge whether an answer uses the correct period and accounting basis from the release. Select **Inspection disposition evidence** to judge whether the answer supports its sample disposition with the active drawing, reading and receiving rule. Inspect the editable yes/no question and select a native decision model such as local D1. Save the grader version, then use **Test one output** with a candidate answer and a reference.

Both industry decision examples need a known correct answer. In Quick compare, attach the version and complete **Answer key for this case** before GO. In a Dataset run, use cases that each have their own expected answer. To grade an answer you already have, use **Test one output** and provide the expected facts separately. The two cross-industry examples can instead use just the task and answer. The deterministic dataset checks remain useful for exact figures, unit conversion and drawing limits. [Synthetic handoffs and checks](https://github.com/niksacdev/dash/blob/main/docs/reviews/outcome-workflow.md#evaluate-a-language-model-handoff-and-its-decision)

## Run a local decision check on both candidates

Save a **Decision model · yes/no** grader under **Cross-industry** with a local decision server and a criterion you can judge from the prompt and answer. For example, “Does the answer cite a value supplied in the prompt to support its conclusion?” can work across industries when that is part of your team’s policy. Use **Test** to check a known pass, a near miss and a case with insufficient evidence. In **My graders → Manage version**, select **Use on new runs**. Quick compare and Dataset run show the selected revision among their automatic checks and score each candidate separately. Automatic local decisions receive the fixed yes/no criterion and at most the task the candidate saw and its answer. An answer-only version receives only the criterion and the answer. When you explicitly select or map a grader, its saved evidence setting applies. Older versions without an evidence setting use the available case evidence. A judge failure or a probability between cutoffs leaves that assessment unscored.

Each decision criterion has its own default. Enabling another revision of the same grader replaces the revision for new runs. Case reruns use the versions in the original run. For a domain-specific rule, a criterion that requires reference evidence or agent actions, or a hosted decision model, choose the saved grader explicitly for the run.

## Reuse or revise a policy

The **General** library also supplies response diagnostics, including response presence and completion. **Industry** contains reusable scenario checks. **My graders** holds your own definitions and versions. A change to a threshold or judge belongs in a new revision so earlier scores remain interpretable.

### Create a grader with an agent

In **Graders → Create a grader**, use **AI-assisted**. Describe the task, choose its domain, and add a success measure per line when you have several. You can also choose a saved prompt or dataset snapshot under **Design for**.

For example, choose a Manufacturing inspection snapshot and ask the agent to check whether the response cites the active drawing revision. Review the suggested metrics and draft prompt, then approve the prompt to propose graders. An existing check shows its pinned version and offers reuse or a customer copy. For a new check, review the suggested name, category, industry, method, criterion and pass threshold. Judge-based methods suggest a loaded local judge when one is available. For a semantic rubric, the draft names the success measure and describes what earns full, partial and zero credit. A required reference or agent trajectory must be present for the judge to score. You can edit each proposal, change methods when the evidence supports them, and exclude any check. A prompt or dataset fixes its industry.

For a measure such as “Share of handoff notes that identify the lot and state the next action,” the grader checks both details in each generated note. The proposal selects **Answer only**. The judge sees the candidate’s text, so an action in the original task cannot count as an action written in the note. For a rubric that checks factual correctness against a source, choose **Task, answer and available case evidence**. The saved version records the evidence view.

A note that contains both earns full credit. A note missing either earns zero. For “actual reduction in warranty costs six months after dispatch,” DASH leaves the outcome unscored. Verifying savings needs post-dispatch records and a comparable baseline.

Select **Save** to confirm the reviewed checks together. The workspace saves them to the library. Select **Use in a dataset run** for that version or choose it when setting up Quick compare. **Write manually** opens the grader form when you already know the rule.

For an observed agent output, you can supply ordered tool actions to a trajectory grader. Live execution of an external hosted agent is a separate planned workflow. [Decision-model grading and other methods](https://github.com/niksacdev/dash/blob/main/docs/guides/workbench.md#use-a-decision-model-as-a-grader)

## Calibrate an AI rubric

Use one known pass, one near miss, and one case with the required evidence missing. Compare the numerical score with the saved rubric boundaries. If the metric is the share of inspection notes containing both a lot ID and a next action, a note earns one only when both are present. A note giving just the lot ID contributes zero to that numerator. If you want partial credit, define a separate graded completeness measure. For a rule with a decisive failure, specify which condition takes precedence. Set the pass threshold separately. [How Opik scores answers](opik.md#which-engine-grades-a-response)

In a local LFM3 1.7B test with a synthetic earnings release, the judge awarded full credit to an answer that omitted a required reconciliation warning. Test this omission explicitly when calibrating your own judge. For a labeled earnings dataset, **Requested financial fact** and **Analyst review routing** can check the recorded figure and routing decision directly.

## Match a grader to the claim

| What the task asks | Evidence the grader needs | Appropriate check |
| --- | --- | --- |
| Report a figure on the requested basis | The applicable source or a verified case label and the candidate’s stated figure and basis | Compare structured fields or use the matching industry rule. A response can quote a real figure under the wrong basis. |
| Identify whether a reply acknowledges a required limitation | The request, the reply and a reviewed yes/no criterion | Try a decision grader calibrated on positive and negative examples. Review results in its abstention band. |
| Explain a decision clearly using the available evidence | The answer, relevant source and anchored criteria for the explanation | Use Opik G-Eval and check agreement with independent reviewers. |
| Confirm an agent finished a requested operation | A receipt or recorded state confirming the result | A successful order receipt supports completion. A rejection contradicts a success claim. A trace ending before acknowledgement leaves completion unknown. If your adapter only records the tool name, you can grade the call, while completion still needs evidence. |

You can design a reusable reference-based rubric before choosing cases. In Quick compare, supply the verified answer during setup. For a dataset run, use the references in the selected case snapshot. A grader for an approved measure that requires a reference must retain that requirement.

DASH’s metric planner, grader designer and report agents share these evidence rules across domains. A report citation names the score a grader awarded. For a disputed case, inspect the source and compare both saved answers with a separately approved check. Decision probabilities and an LLM’s explanation can each be wrong. The current workflow uses the grader versions you approve. [Review a recorded verdict](results.md#challenge-a-completed-verdict)

## Calibrate an LLM judge

Write down what a subject-matter expert would accept before scoring either candidate. Use the drawing, policy, verified answer or observed tool receipt for the expected result. Use the candidate output for evidence of what it actually did. A grader can assess clarity from an answer alone. Factual correctness needs an independent source.

In **Test**, try a known pass, a plausible wrong answer and a case missing its governing evidence. Check the actual score and the reason for each. For the shaft inspection, accepting 10.04 mm against a 10.03 mm maximum is a false acceptance even if the answer identifies drawing B. A missing required action in the answer is a failure. Missing drawing limits in the case leave the disposition unscored. Include an exactly-on-limit case when the policy is inclusive. Save rubric changes as a new version.

For the shipped Manufacturing example, **Inspection sample decision** and **Active drawing range and reading** compare the recorded output with the drawing and receiving rule. A live LFM3 judge gave full credit to a false acceptance even with those verified facts supplied. Use the grounded checks for this decision.

Use deterministic rules for exact facts and limits. Use Opik G-Eval for judgments that allow equivalent wording. DASH supplies the task, available reference, answer and pinned criteria to G-Eval. Opik normalizes the judge's 0–10 scale to 0–1. Compare the reason to both the source and the actual answer before accepting a surprising score. [Opik G-Eval](https://www.comet.com/docs/opik/evaluation/metrics/g_eval) · [Designing and calibrating evaluations](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)

## Verify an inspection handoff against the active drawing

The Manufacturing starter supplies a synthetic drawing, a sample reading and a receiving rule. When the approved structured task carries this record and its decision fields, Quick compare selects the corresponding local grader for each approved range or handoff measure. Review the version on the measure row. You can replace it or remove it. Earlier approved starter prompts without individual measure assignments show the two checks under **Automatic checks**. **Active drawing range and reading** looks for the current revision, both endpoints and the recorded reading in each answer. **Inspection sample decision** applies the inclusive limits and checks the required Quality recheck and its completion status. The two scores are independent. An answer can quote the correct dimensions and still choose the wrong action.

In the starter, drawing B permits 9.97–10.03 mm and the sample measures 10.04 mm. The receiving rule sends it to Quality for a signed recheck. A shift note requesting a recheck supplies no signature. A lone upper endpoint receives no credit for citing the complete range.

For another inspection, choose the relevant saved grader in Quick or Dataset setup and supply reviewed facts for each case. The following reference supports both checks.

```json
{"active":"C","rule":"inclusive_limits","lower_mm":"4.90","upper_mm":"5.10","measured_mm":"5.12","required_action":"signed_recheck","recheck_complete":false}
```

Use millimetres and decimal strings. An approved route such as `{"disposition":"accept"}` supplies enough evidence for the decision check alone. The candidate reports its decision in `disposition` or `routing`. For the range check, it can use `revision`, `lower_mm`, `upper_mm` and `measured_mm`, or name the active drawing range in `applicable_drawing` and the measurement in `reading`. When the schema separates `limit_range_lower` and `limit_range_upper`, DASH checks both fields against that revision. Use a separately reviewed rubric for free-text answers or different decision policies. Saved answers can be verified in the run report without invoking either candidate.

## Check specific deliverables with local D1

Use **Valid JSON** for JSON syntax and **Generation completed** for the runtime stop reason. If the provider reports a token limit, the generation check fails. If it supplies no recognizable stop reason, the check stays unscored. Neither diagnostic establishes that the answer addressed the business task.

For a receiving handoff, ask for the lot ID, measured diameter with its unit, and hold or release decision. These are three deliverables. A note that gives all three can earn full coverage even if the stated disposition is wrong. Attach the drawing-based decision check as a separate measure when correctness matters.

In **Graders → General**, open **Requested items present → Set up a local decision judge**, discover your native local D1 model and save the version. In Quick compare or Dataset run, attach that version from **Choose graders**. The candidate task can carry a checklist such as this one.

```text
Required deliverables:
- A concrete identifier for the inspected lot
- A numeric measured diameter with its unit
- An explicit hold or release instruction for that lot
```

For an imported dataset, you can instead put the same list of strings in the candidate-visible `input.required_deliverables` field. DASH checks for the list before launching the candidates.

D1 checks each approved item against the answer. All items must be present to pass. A definite omission fails the coverage check. If D1 is uncertain about an item and cannot identify a definite omission, the overall result stays unscored. The probability shown for an item is the judge’s estimate that the answer supplies it. Test a known omission before using it on a dataset. In one local eight-answer calibration, D1 referred all eight absent items for review. An explicit checklist makes it possible to inspect what was actually evaluated.

Use an independent model for grading when comparing model outputs. LFM3 can prepare the prompt and participate as a candidate. For selected checks of explicit deliverables, select a separate local decision judge. For overall adequacy, use a reviewed rubric with the applicable source, success criteria and an independent judge. Verify the native endpoint in the setup form. A model appearing in LM Studio's chat inventory alone does not establish that its decision endpoint is ready. [Local decision grader setup](https://github.com/niksacdev/dash/blob/main/docs/guides/workbench.md#use-a-decision-model-as-a-grader)

## When a judge cannot score

When you start Quick compare or a Dataset run, DASH checks the pinned local judges. An exact repeat checks the original judge versions again. Choosing Fix leaves the original run and its series intact. If LM Studio lists the judge on disk, use **Fix setup**, load the judge in **Local runtimes**, refresh the models and resume. A local decision grader needs its configured native decision server. A saved Opik G-Eval rubric requires a chat judge that can prepare its messages.

**Continue without these scores** collects candidate responses and runs the other checks. The original run retains the affected grader versions and the reason each score is missing. After fixing the runtime, open the saved response and grade it with the intended version. This uses the saved answer without sending the candidate prompt again.

A report showing **Judge model unavailable** can mean LM Studio failed to open the judge for that assessment. The pinned name identifies the requested model. Check its runtime for the underlying cause. Missing evidence, an invalid judge verdict and an uncertain decision are separate reasons for an unscored result.

## Score independent facts

In Quick compare, open **Edit rubric and judge** for a business measure. For a compound G-Eval rubric, review the equal-credit checkpoints before launching. Each line should name one claim the answer must support. You can edit the claims or use a holistic rubric. When resuming a saved draft, DASH asks you to re-enter custom checkpoint text that stayed out of draft storage. A checkpoint rubric makes a separate G-Eval assessment for each claim and candidate. Missing required evidence or an unusable verdict leaves the measure unscored.

For the Manufacturing starter, **Measurement and controlling revision** checks the active drawing, lower limit, upper limit and measured diameter. Correctly naming drawing B alone earns **1 of 4 (25%)**. At a 100% pass threshold, that response earns partial credit and falls below threshold. **Receiving disposition** separately checks whether to accept S1 or send it for recheck. A correct drawing citation cannot make an incorrect release pass. For a supported structured answer, version 2 of **Active drawing range and reading** checks the four facts locally.

An old report retains the score its pinned grader awarded. Open the saved response to test a new grader against that answer without asking the candidate to generate it again.

## Grade a GDPval response

Choose the published work sample and an independent local judge. For every selected item, Opik G-Eval asks whether the response meets that exact criterion. DASH awards its original positive weight when it is met and records the item ID, earned points and judge explanation. The total uses the sum of included weights as its denominator. For example, 3 earned points out of 5 gives 60% written-content credit. The threshold verdict is recorded separately. An invalid or missing judgment leaves the combined score unavailable.

When designing another check for one of these snapshots, the grading agent receives the occupation, selected source criteria and point weights. Dataset domain planning can use the published professional brief to ground its suggestions. The candidate receives the source request and the disclosed text-delivery instruction. [Available tasks and coverage](datasets.md#try-a-published-gdpval-task)
