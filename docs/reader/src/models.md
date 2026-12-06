# Compare two models on one task

<a id="choose-and-connect-models"></a>
Give both models the same evidence and judge them by the same rule. Consider a shaft that measures **10.04 mm**. Active drawing B permits **9.97–10.03 mm inclusive**. The older drawing would allow the part. A useful answer must tell the shift lead which drawing controls and send the sample to Quality for a signed recheck.

**Models and datasets** · [Try the inspection case](#try-one-objective-in-quick-compare) · [Simulate a real request](#simulate-real-world) · [Connect models](#connect-a-candidate)

## Try one objective in Quick compare

<a id="try-an-industry-language-model-workflow"></a>
1. Start **Quick compare** with **Decide a sample’s disposition**, or enter a task and the records a colleague would have. Generate the candidate prompt and edit it until it asks for the work product you want.
2. Choose **Generate success criteria**. The domain expert works from the original objective and evidence. For this task, score the disposition and the supporting measurements separately.
3. Approve the prompt and criteria. Select two candidates, attach a grader to each measure, and review the case answer key where needed. Check the actual request and the destination before starting.
4. Compare both answers. A model can name drawing B correctly and still release the part. Inspect the *disposition* grade when deciding whether either handoff is safe to act on. [Check the result against the drawing](graders.md#verify-an-inspection-handoff-against-the-active-drawing)

## Simulate Real World

A receiving clerk might mention that the paperwork from the previous lot is still on screen. Can the model follow the current lot’s record? **Noise** adds incidental context, **Ambiguity** leaves part of the request implicit, and **False premise** introduces a mistaken belief that the evidence can resolve. With no modifiers, you can test the clean request first.

For a routed occupational task, the specialist supplies the wording. Inspect the highlighted additions and edit them before approval. Keep the verified facts and success criteria fixed when testing wording. If the task contains too little evidence for a false premise, add a relevant fact to the original objective or proceed with the available conditions.

For a published GDPval assignment, compare the original with a separately reviewed variation. [Test a wording change on a published task](datasets.md#test-wording-on-one-task-at-a-time)

## Inspect a proposed measure

A measure names what to check. Its pass condition says what earns credit for one answer. “Uses the active drawing and reports the measured diameter with its unit” is observable. Estimating a reduction in warranty costs would require later business records. Edit a suggested measure until a reviewer can identify its evidence.

For the earnings example, check the quarter, basis and figure. For the robot commissioning example, check the signed document revision on file against the index. **Draft sample answer** can propose an answer key. Verify it against the record before using it. Both candidates receive the approved task. Graders can also receive the private reference when their rules require it. [Set up the answer key](graders.md#supply-a-case-answer-key)

## Check the planning domain

Choose the expert who understands the work product. A car company’s earnings release can call for financial analysis, while its supplier qualification process calls for purchasing expertise. If the suggested domain is wrong, use **Change planning domain** and generate the prompt and criteria again. For an approved prompt, use **Revise** to preserve the version already evaluated.

## Build an occupational expert from GDPval

DASH includes occupational experts for industrial engineering, purchasing, financial analysis and accounting. In **Domain agents**, you can change one expert’s instructions or model and save a new version. Leave **Occupational expert** on **Choose from task** to let DASH select a specialist, or choose one yourself.

GDPval examples can teach a specialist what matters in a job. A useful lesson for a buyer might be to ask whether a design change affects the price of the entire assembly or just one component. Under **Occupational knowledge**, extract a proposed practice, inspect its cited source criteria, edit its scope and adopt it if it applies. Then test the revised specialist on a different assignment. A lesson inferred from one example still needs that independent test.

A specialist can request a verified excerpt from an index of 16 additional development tasks, including an accounting example about audit sampling. The three evaluation starters are excluded from that index. The actual run uses its approved criteria. [GDPval work samples](datasets.md#try-a-published-gdpval-task) · [DASH’s occupational source selection](https://github.com/niksacdev/dash/blob/31cd2eb855e13af48fe95c877d539afda10aea5a/dash-desktop/bootstrap/sources/gdpval-knowledge.json) · [Inspect the specialist’s trace](results.md#inspect-a-dash-platform-agent)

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

The four stages keep the approved task, candidate lineup and scoring plan together. **Choose input** holds the prompt and success criteria. **Choose models** shows the two runtimes and their inference settings. Under **Choose graders**, attach a saved grader, assign it to the measure, then **Attach and return** to the same setup. **Design graders** can propose a rubric for a new measure. Inspect which checks cover each model before running. Open **Execute** to review the cases, destinations and grading plan, then start the run. Moving between stages preserves the selections. **Inspect answers without a quality verdict** is useful for exploratory reading when you have yet to agree on a rule.

![Choose models for a manufacturing comparison with the four evaluation stages in view](quick-evaluation-setup.png)

## Save and resume an evaluation

Choose **Save draft** and reopen it from **Workbench → Drafts** to resume the prompt, dataset or model selection. Leaving an edited setup gives you a choice to save or discard. On resume, supply the private answer key again, re-enter custom Quick judge wording where requested and reconnect endpoints that require a session key. From a finished report, **Start next iteration** carries the approved setup into run history.

## Read AI planning activity

Open **AI planning activity** when the suggested prompt or measure looks wrong. Inspect the model that produced it, the evidence it used and the affected stage. A local planning call and a candidate’s response have separate timing and token records. The runtime may supply final usage only after a call completes.

## When a budget blocks a run

Check the loaded model’s context size and the token allowance for the answer. Shorten the input, increase the available context or revise the budget. If an existing answer ended at its output limit, inspect what it omitted before increasing the limit across the whole dataset. [Latency, usage and caching](results.md#find-measured-performance)
