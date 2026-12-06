# Compare two models on one task

<a id="choose-and-connect-models"></a>
An automotive buyer wants to revise an electronics sourcing workflow. Can two models produce a plan that meets the buyer’s requirements? DASH can give both the same published GDPval assignment and score their written responses against six of its 51 criteria, worth 11 points. That score measures the selected content. The original assignment also asks for a document. [Published assignment and scoring scope](datasets.md#try-a-published-gdpval-task)

**Models and datasets** · [Try a published case](#try-one-objective-in-quick-compare) · [Write a custom objective](#write-a-custom-objective) · [Connect models](#connect-a-candidate)

## Try one objective in Quick compare

<a id="try-an-industry-language-model-workflow"></a>

1. In **Quick compare → Define outcome**, choose **Manufacturing** under Industry and **Automotive Buyer** under Occupation. Select **Revise an automotive electronics sourcing workflow** and open the task. Read the buyer’s request and its **Business success criteria**. Expand the full rubric to see which of the 51 published criteria are in scope. **Return to my task** restores the custom draft you were editing.
2. Choose **Approve source rubric and continue** to use the published case. Choose two models and review the grading plan and judge. Both models receive the same public request. The judge receives each saved answer and the selected weighted criteria.
3. Under **Execute**, check the destinations and start the comparison. In the report, inspect the answer and the grader’s evidence for each awarded or missed point. [How GDPval text scoring works](graders.md#grade-a-gdpval-response)

![Approved sourcing assignment with the full task available on demand and the selected source criteria and points visible](quick-evaluation-setup.png)

## Write a custom objective

Start with a blank **Task objective**, or open an occupation sample and choose **Customize this task**. The copy includes the public task and editable written success criteria. Change the deliverable, add your own case data and edit or remove criteria to match your work. The copy starts its own version history and the published sample stays available for repeat comparisons.

Enter the decision a colleague needs and the records they can use. A model evaluation can include images or sampled video. Connected agent profiles currently accept text. For example, a shift lead needs a disposition for a shaft measuring 10.04 mm. Active drawing B permits 9.97–10.03 mm inclusive, and the receiving rule sends an out-of-limit sample to Quality for a signed recheck.

Choose **Use my wording** to send your plain-text request as entered, or **Generate prompt** for a model-assisted rewrite. Review the candidate request, then choose **Generate success criteria**. The expert uses your original objective and public evidence. For this case, score the decision and the cited drawing separately. Once the criteria are complete, approve the case and choose the models. The custom rubric records your requirements. [Check the result against the drawing](graders.md#verify-an-inspection-handoff-against-the-active-drawing)

## Simulate Real World

<a id="optimize-a-business-objective"></a>

A receiving clerk might mention that the paperwork from the previous lot is still on screen. Can the model follow the current lot’s record? **Noise** adds incidental context, **Ambiguity** leaves part of the request implicit, and **False premise** introduces a mistaken belief that the evidence can resolve. With no modifiers, you can test the clean request first.

For a routed occupational task, the specialist supplies the wording. Inspect the highlighted additions and edit them before approval. Keep the verified facts and success criteria fixed when testing wording. If the task contains too little evidence for a false premise, add a relevant fact to the original objective or proceed with the available conditions.

For a published GDPval assignment, compare the original with a separately reviewed variation. [Test a wording change on a published task](datasets.md#test-wording-on-one-task-at-a-time)

## Inspect a proposed measure

A measure names what to check. Its pass condition says what earns credit for one answer. “Uses the active drawing and reports the measured diameter with its unit” is observable. Estimating a reduction in warranty costs would require later business records. Edit a suggested measure until a reviewer can identify its evidence.

If the expert returns no usable measures, retry the expert or choose **Add business measure**. Give each measure a distinct name and a pass condition that can be checked from the record. Complete or remove any unfinished row. Approval becomes available when at least one complete pair remains. **Generate answer key** can propose an answer key. Verify it against the record before using it. Both candidates receive the approved task. Graders can also receive the private reference when their rules require it. [Set up the answer key](graders.md#supply-a-case-answer-key)

## Check the planning domain

Choose the expert who understands the work product. A car company’s earnings release can call for financial analysis, while its supplier qualification process calls for purchasing expertise. If the suggested domain is wrong, use **Change planning domain** and generate the prompt and criteria again. For an approved prompt, use **Revise** to preserve the version already evaluated.

## Build an occupational expert from GDPval

DASH includes occupational experts for industrial engineering, purchasing, financial analysis and accounting. In **Domain agents**, you can change one expert’s instructions or model and save a new version. Leave **Occupational expert** on **Choose from task** to let DASH select a specialist, or choose one yourself.

GDPval examples can teach a specialist what matters in a job. A useful lesson for a buyer might be to ask whether a design change affects the price of the entire assembly or just one component. Under **Occupational knowledge**, extract a proposed practice, inspect its cited source criteria, edit its scope and adopt it if it applies. Then test the revised specialist on a different assignment. A lesson inferred from one example still needs that independent test.

A specialist can request a verified excerpt from an index of 16 additional development tasks, including an accounting example about audit sampling. Evaluation tasks are kept separate from this development index. The actual run uses its approved criteria. [GDPval work samples](datasets.md#try-a-published-gdpval-task) · [DASH’s occupational source selection](https://github.com/niksacdev/dash/blob/main/packages/service/bootstrap/sources/gdpval-knowledge.json) · [Inspect the specialist’s trace](results.md#inspect-a-dash-platform-agent)

## Connect a candidate

| Where the model runs | What to configure |
| --- | --- |
| Your device | Start LM Studio on port `1234` or Ollama on `11434`. Load the two models and refresh **Local runtimes**. |
| Private server or hosted provider | In **Connect a model endpoint**, enter the OpenAI-compatible base URL, exact model ID and any required session key. Verify the destination before submitting a case. |

### Load a downloaded LM Studio model

**On disk** means the weights are downloaded. **Loaded and ready** means LM Studio reported a loaded instance. Use **Load** for each model you intend to compare. If a load times out, check LM Studio and refresh the inventory before retrying. A runtime that exposes only a compatible model list can leave the load state unknown. Load the model in LM Studio in that case. [LM Studio’s model-loading SDK](https://lmstudio.ai/docs/typescript/manage-models/loading) · [Ollama’s running-model API](https://docs.ollama.com/api/ps)

## Request structured JSON

Use **Structured output (JSON)** when another system needs named response fields. A receiving inspection could require `decision`, `drawing_revision`, `lower_mm`, `upper_mm` and `measured_mm`. Omitting the decision field can leave you with measurements and no instruction for the shift lead.

Review **Business decision** and **Why these response fields?** before approving. After editing fields, update the exact preview to see the schema and input that both candidates will receive. Use a format check for valid JSON and a separate business check for a correct decision. A well-formed release instruction can still be wrong.

## Finish an approved Quick evaluation

The four stages keep the approved task, candidate lineup and scoring plan together. **Define outcome** holds the prompt and its scoring criteria. **Choose models** shows the two runtimes and their inference settings. Under **Choose graders**, review the automatic checks. **Design your grader** sits directly below them for measures that need a new rubric. Add a recommended grader or expand **Other graders** to choose a saved version in place. Inspect which checks cover each model before running. Open **Execute** to review the cases, destinations and grading plan, then start the run. Moving between stages preserves the selections. **Inspect answers without a quality verdict** is useful for exploratory reading when you have yet to agree on a rule.


## Save and resume an evaluation

Quick compare in the sidebar or on Overview starts a new case at **Define outcome**. To continue a setup later, choose **Save draft** and reopen it from **Workbench → Drafts** to resume the prompt, dataset or model selection. Leaving an edited setup gives you a choice to save or discard. On resume, supply the private answer key again, re-enter custom Quick judge wording where requested and reconnect endpoints that require a session key. From a finished report, **Start next iteration** carries the approved setup into run history.

## Read AI planning activity

Open **AI planning activity** when the suggested prompt or measure looks wrong. Inspect the model that produced it, the evidence it used and the affected stage. A local planning call and a candidate’s response have separate timing and token records. The runtime may supply final usage only after a call completes.

## When a budget blocks a run

Check the loaded model’s context size and the token allowance for the answer. Shorten the input, increase the available context or revise the budget. If an existing answer ended at its output limit, inspect what it omitted before increasing the limit across the whole dataset. [Latency, usage and caching](results.md#find-measured-performance)
