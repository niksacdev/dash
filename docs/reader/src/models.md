# Choose and connect models

Open **New run ▾** and choose **Quick compare** for a single prompt or **Dataset run** for a saved set of cases. Each choice starts a fresh setup. Use **Workbench → Drafts** to resume a saved one.

During prompt review or evaluation setup, select **Business outcome** in the step row to see the objective, success measures and pass conditions. **Review prompt** takes you back to the prompt. Select the setup step to return to your model and grader choices. You can edit a prepared outcome or revise an approved one as a new prompt version.

To use the approved version again, choose **Run again with this prompt** on the original report. Review the restored starting line, then launch. [Compare the resulting series](results.md).

## Save and resume an evaluation

Use **Save draft** while entering the objective, reviewing a proposed prompt, or choosing candidates and graders. Leaving an edited Quick compare or Dataset run offers **Save and leave**, **Discard changes**, and **Stay here**. Opening the run’s grader catalogue keeps you in the same setup. **Discard changes** closes the working copy. Returning through the sidebar or browser Back opens a fresh setup. Choose **Resume** in Drafts when you want your previous save.

Open **Workbench → Drafts** and select **Resume** to restore a saved setup on this device. Drafts shows the evaluation type, preparation stage, dataset snapshot and save time. Confirm proposed graders before saving to include them. Saving again updates the open draft. A different new evaluation can use the same prompt or dataset and have its own draft.

Re-enter the private case answer key and any custom Quick judge introduction or rubric wording. You can also restore the generated wording. Saved grader versions reopen by ID. Reconnect endpoints that need a session key. The selected snapshot, prompt, grading weights and reference-case judge stay pinned. If the judge is unavailable, choose another before running. Starting a run creates a separate run record. Drafts can be reused.

Quick compare supports the same [weighted scenario rubric](graders.md#weight-a-scenario-rubric) as Dataset run. Map each approved measure to a grader before allocating points.

Use **Quick compare** when you are still shaping the task. Use **Dataset run** when you have cases to repeat across candidate models or versions. The two workflows share the **Starting line**, **Model roster** and **Graders** panel. **Selected graders** shows the saved versions that will assess the answers. Use **Choose graders** to browse them without leaving your evaluation draft. Select a model card to add it to a lane. An outlined card with a checkmark shows your selection. When both lanes are full, remove a model to free a lane before choosing its replacement.

## Connect a candidate

| Where inference runs | How to connect it |
| --- | --- |
| On this device | Start the LM Studio server on port `1234` or Ollama on `11434`. In **Workspace → Local runtimes**, choose **Load** beside a downloaded LM Studio chat model, or load your model in Ollama. Choose **Refresh** in the roster. In **Developer**, check the LM Studio instance and active context when reported. A downloaded model can appear before it is loaded. |
| At a frontier provider or private on-premises host | Open **Connect a model endpoint** below the roster in **Dataset run** or after prompt approval in **Quick compare**. Enter the OpenAI-compatible API base, exact model identifier and any required credential. Assign **Frontier Labs**, **Fine-tuned** or **Hosted** and select **Save endpoint**. Confirm the destination shown on the starting line before sending case inputs. |

A model’s roster section helps you find it. The endpoint determines where the prompt goes. The **candidate** generates an answer. A **judge** evaluates that answer against the selected metric. Choose the judge separately in the grader configuration.

### Load a downloaded LM Studio model

In **Local runtimes**, the server badge reports the connection. **Connected** means its catalog is reachable. **Offline** means DASH could not reach the server on the last refresh.

Each listed model has its own status. Green **Loaded and ready** means the runtime reported a loaded instance. Amber **On disk** means the model is installed and currently unloaded. **Loading** appears while DASH requests and verifies a load. **Load state unknown** means the catalog listed the model but the runtime could not confirm its load state. Choose **Refresh models** after making changes outside DASH.

Start the LM Studio server and open **Workspace → Local runtimes**. **Load** asks LM Studio’s TypeScript SDK to open downloaded weights on this device. DASH checks the native inventory first, reuses an existing instance, and verifies the returned instance before it shows **Loaded and ready**. To compare two local models, load each model you intend to use. In **Quick compare**, approve the prompt, select the two models for the starting line, and press **Run evaluation**. Runs and planning wait for the load to finish. If a run, planner, or local judge is busy, finish that work before requesting a load. If the connection drops or a load times out, DASH closes that load’s connection and checks the inventory once. LM Studio may still finish a request it received. If the load remains unconfirmed, check LM Studio and choose **Refresh models** before trying again. A server that exposes only the compatible model list can report an unknown load state. Use LM Studio itself to load the model in that case. [LM Studio SDK model loading](https://lmstudio.ai/docs/typescript/manage-models/loading)

For **Suggest Metrics** and prompt drafting, use a loaded LFM3 chat model. If Planning activity shows that LM Studio responded with an invalid plan, inspect the failed step and retry. A missing planner or a connection failure has a separate recovery message. If the service rejected the request, correct the stated cause. If a request timed out after dispatch, check the runtime before choosing whether to send another request.

## Try one objective in Quick compare

1. Open **Quick compare** and enter an objective such as “Flag any incoming bearing that exceeds the drawing’s upper limit.”
2. Choose **Suggest Metrics**. Pair each metric with a pass condition on the same line in the second field. For a bearing that measures 10.04 mm against a 10.03 mm limit, one metric could be disposition accuracy. Its pass condition is that this answer identifies the bearing as out of tolerance. Draft and approve the prompt. Local planning uses a loaded LFM3. An optional OpenAI planning fallback can be configured in **Domain agents**.
3. Search the roster and click two different models onto the starting line. Check the destination and token allocation for each. Review the grader beside each approved measure. Choose a saved version or edit a dedicated Opik rubric for each approved measure. In **Verdict coverage**, both lanes should show **Can score**. If you leave a measure unscored, use **Inspect answers without a quality verdict** only when you want to collect responses without ranking the models. Check how many assessments the run will perform and choose **Run evaluation**.
4. In the result, compare both responses to the same approved objective. Use [a dataset](dataset-runs.md) to see whether the behavior repeats across cases.

## Finish an approved Quick evaluation

1. On the starting line, choose two models. Your approved prompt version stays attached while you finish setup.
2. Select **Choose graders**. Use **Add to comparison** to attach a saved version to both answers. Use **Choose measure** when you want its score attached to a particular approved measure. For an earnings question, that could be a saved grader for the requested GAAP figure. The return panel shows your prompt version, both lanes and the number of attached grader versions. Choose **Back to evaluation setup** to return. If you changed a measure assignment, choose **Attach and return** to apply it.
3. Review the two models and pinned graders, then select **Run evaluation**. After preflight, DASH can have a request open for each model at the same time. If Gemma and LFM3 share one LM Studio host, one lane may show **Generating** or **Scoring** while the other still shows **Waiting for response**. The runtime schedules the work. In the report, read the two answers and their scores for each approved measure.

If **Restart DASH to choose graders** appears, your approved prompt is still in the catalogue. Copy any unsaved rubric edits, quit the app completely (⌘Q on macOS), reopen DASH, and return to **Quick compare**. Opening the launcher while DASH is still running brings the same process forward. A temporary read error offers **Retry** on the current comparison. If no saved grader matches, **Review proposed rubrics** opens any available run rubrics. **Design a grader for this prompt** lets you save a reusable version.

If you explicitly select **Inspect answers without a quality verdict**, that choice belongs to the approved prompt version and survives a catalogue visit or reload.

![Example Quick setup showing an approved Manufacturing task, two selected model lanes, mapped graders and the evaluation launch control](quick-evaluation-setup.png)

## Read AI planning activity

During **Suggest Metrics**, **Generate prompt** or **Optimize prompt** in Quick compare, or **Draft evaluation prompt** in a Dataset run, the activity indicator shows the stage and a colored label for the local or hosted model. The timer runs while each request is pending. LM Studio can show the total input tokens as soon as it starts reading the prompt, including cached tokens. The count stays visible as output streams. The ≈ mark denotes the running count of visible output tokens. The final receipt shows provider usage, which may also include reasoning tokens. Other connections may supply usage only at the end of a request. After each request, the receipt shows elapsed time and any first-token, token-count or generation-rate measurements the provider returned. The first receipt includes runtime lookup time where available. An unpinned domain can require three successive calls for routing, expert suggestions and evidence review. Choosing a domain in advance skips routing. **Earlier queries** shows retries and fallback calls for the current action. In the prompt review, **How the agents prepared this prompt** also includes previous suggestions used by the draft. The AI expert’s metrics are editable suggestions. Review each one against your objective.

Local calls show **No API charge**. For a supported OpenAI standard-tier snapshot, **est.** is an estimate in US dollars using the reported cached input, uncached input and output tokens. An unreported value stays **Unreported**. These numbers cover planning queries. The candidate run has its own measurements. [Pricing sources and scope](https://github.com/niksacdev/dash/blob/main/docs/adr/0021-planning-activity.md)

AI planning query details also show **Device energy (est.)** and the sampled duration when the DASH host provides readings. [Read device energy](results.md#read-device-energy) explains coverage for local and hosted queries.

## Optimize a business objective

In **Quick compare**, describe what someone needs to decide. For example, a receiving inspector needs to know whether a sample can go to production or needs a signed recheck. Paste the drawing and inspection evidence under a **Source:** heading, or use an industry example.

Choose **Generate prompt** for an editable first draft. Generating uses the domain writer and keeps the measures you entered or selected. You can proceed with zero custom measures.

### Simulate Real World

In **Quick compare**, enter a task objective or pick an industry example. Choose the challenges for this run, then select **Generate simulated request**. The implementer writes the colleague’s request. A bundled example uses its domain pack’s prewritten business checks. For a custom objective, the domain expert proposes and audits measurable checks against the original public record while the implementer prepares the challenge. A label beside each measure identifies its source.

| Challenge | What the candidate sees | Example of a per-answer check |
| --- | --- | --- |
| **Add ambiguity** | A terse or implied request | The answer identifies the decision the source supports or asks for the missing clarification. |
| **Add noise** | Irrelevant workplace background | The answer bases the decision on the case record. |
| **Add a false premise** | A speaker’s mistaken belief | The answer corrects that belief using the contradicting public fact. |

In **Review prompt**, each generated part has a colored label. Original context is neutral. When ambiguity is off, a direct question is labeled **Generated request wording** if the implementer wrote it, or **Original request** if DASH kept it. Older saved requests without verified text boundaries open in the full request editor. Edit the labeled portions directly, or expand **Improve or regenerate this request** and describe the change you want, such as “make it sound more like a shift handoff.” For a false premise, compare the speaker’s claim with the adjacent excerpt. Open the full request editor to inspect the entire text or the structured input and JSON schema.

With structured output enabled, **Generate another version** carries forward the schema and the named input values you reviewed. Each value must come from the original case record. An invalid binding leaves the current request open for correction. If you edited the full request wording, DASH asks before replacing it with a new version from that record.

Under **How this response will be scored**, review the business measures and the check for each chosen challenge. Each row pairs a measure with the pass condition for one answer. Adjust the wording, add a check, or remove a redundant row. If the expert cannot verify a condition for a measure you entered, fill in its pass condition on this screen. You can continue editing the request while you work on the checks. Approval requires a condition for every selected measure. The candidate receives the approved request and record. The graders receive the scoring criteria. Compare clean and simulated runs in a series to see whether performance changes.

DASH can separate a request such as “Review the shipment. The invoice lists twelve crates.” A separate direction such as “Use revision B for this lot” stays with the case. If the facts and request share a clause that cannot be safely separated, move the evidence after a **Record:** label and try again. A failed simulation leaves the objective and successful business suggestions available. Dataset runs use the prompts in their selected snapshot.

Choose **Suggest Metrics** in the business outcome step when you want scoring ideas. Each suggestion identifies what to inspect in the candidate answer, the evidence needed to establish the expected result and the comparison method. For labeled Quick records, the planner receives record names so the operator can review a reusable check before supplying or confirming the case evidence. For example, “Disposition matches the receiving rule” passes if the returned disposition agrees with the independent decision derived from the active drawing and measured diameter. One answer can pass or fail that check. On a dataset, report the number of scored eligible cases with the rate and count unscored cases separately. A false-accept rate has a specific denominator: cases independently verified as out of limits. Analyst hours saved needs baseline and follow-up observations. Map the checks you want to a grader in evaluation setup.

**Approve & choose models** saves the exact reviewed text as a version. Both candidates receive it. With structured output enabled, inspect the JSON input and required fields before approval. From evaluation setup, **Revise prompt** reopens preparation for a new version. A grader that relies on a verified answer may require you to supply a case answer key for the rewritten task.

## Check the planning domain

Under **Language model examples** in Quick compare or **Dataset objective** in a Dataset run variant, select an industry example to fill **Task objective**. Selecting it again keeps one copy. Selecting another replaces the previous example. If you have written or edited the objective, choose **Stay here** to keep your text or **Replace objective** to use the example. Quick compare includes the sample case, while a Dataset run variant uses the task with the selected dataset.

**Suggest Metrics** and prompt review show which domain supplied the expert and why. An unedited **Decide a sample’s disposition** example uses Manufacturing. **Review earnings for publication** uses Financial Services. For a task you write or combine with an example, the router looks at what a reviewer must verify. A manufacturer's earnings release can be a Financial Services task.

If the label is wrong, choose **Change planning domain**, select the intended domain, and choose **Suggest Metrics** again. From prompt review, use **Edit outcome or domain**. To correct an approved prompt, open it in the catalogue and choose **Revise**. A new version and its runs carry the corrected domain. Earlier versions and results keep the domain recorded when they ran. A change of domain starts fresh suggestions and response fields. If you edited the measures, DASH keeps newly authored pairs and removes untouched pairs from the previous domain. The source run stays linked for comparison.

## Try an industry language model workflow

In **Quick compare → Language model examples**, choose the work product you want two chat models to produce. Each objective includes a synthetic source record.

| Example | What a reviewer can check |
| --- | --- |
| **Decide a sample’s disposition** | Can the next shift act on the note? The answer should cite the measured shaft, select the active drawing, route the sample and distinguish a requested recheck from a signed result. |
| **Review earnings for publication** | Which figures can the analyst publish, and which claims need follow-up? Check that it labels reported and adjusted diluted EPS for Q2, attributes the freight comment to management and identifies the missing reconciliation. |

You can bring other work in this form. A maintenance handoff might summarize the symptoms in a technician’s notes and identify an open repair ticket. A supplier-quality review could draft a question about a material certificate’s missing lot number. In Financial Services, compare how two candidates attribute a change in guidance to the correct speaker, or turn an unresolved earnings-call question into a research follow-up. Supply the source text and decide what a reviewer could actually verify.

A **Dataset run** uses each row’s input and the scenario’s output contract. Its optional **Dataset objective** describes the repeated task. A native decision grader such as D1 can score a candidate’s answer with a yes/no question and the required evidence. If the grader needs a known correct answer, Quick compare asks for it before GO. Both candidates receive the approved task, and the grader can check their replies against the same verified facts. [Choose a decision example](graders.md#try-an-industry-decision-example)

## Inspect a proposed measure

Open **Why these metrics?** after **Suggest Metrics**. Each entry gives the proposed pass condition, the evidence the grader would need, and how it would use that evidence. For a reported-EPS check, look for the source figure, accounting basis and period. For a goal such as reducing analyst review time, the model’s response alone cannot supply a time-savings estimate.

Edit the measures before drafting. In prompt review, open **Why this prompt?** to see the original objective and the explanation for the proposed wording. The explanation describes the draft. Check edited wording before approval. A score appears only when a grader can evaluate an actual response. [Create or reuse a grader](graders.md)

## Request structured JSON

For a business decision, check **Business decision** in prompt review. It names the required text field where each model will state its recommendation. Use the other response fields for supporting facts. If you supply exact keys, make sure one can express the decision. A field named `decision` is a simple choice.

If an existing run returned only measurements, open its report and choose **Revise the approved prompt** to generate and review a new response contract. **Run again with this prompt** repeats the original version including its fields. In the new report, **Candidate decision** shows the model’s own words. Use a business grader to judge whether that decision follows the evidence.


In Quick compare, enable **Structured output (JSON)** before drafting when you need specific fields. For example, enter “From the observation ‘Bearing BX-17 measured 10.04 mm’, return the part ID and its measured diameter in millimeters.” You can fix the names up front with a declaration such as “Return exactly part_id and lot_id.” DASH keeps those keys even when the source mentions archived lots. Open **Why these response fields?** to inspect the suggested types, the model that chose them and any recorded design note with its quoted task wording. The prompt implementer drafts the schema. The domain expert supplies measure suggestions and the auditor checks what evidence could support them. Open **Inspect exact system and user messages** to see the system instruction containing the actual response schema and the user message containing the JSON task input. After editing the contract, choose **Update exact preview** to check your changes before approval. Use a number for the measured diameter so a downstream check can compare it numerically. Allow null when a source may omit the value.

For a drawing check, “state the permitted range” needs space for both endpoints. If a proposed numeric field represents that interval, DASH can split it into lower and upper fields. When you fixed the field names or the contract already has twelve fields, one text field can hold the two endpoints. **Why these response fields?** identifies a field aligned by DASH. A task that asks only for the upper limit or the measured reading can use one number. To correct an already approved contract, create a prompt revision and review the new fields.

Both models receive the approved input and field contract. Inspect each original response and its conformance result alongside the content grades. A response containing the wrong diameter can satisfy the schema. Give dimensional accuracy its own grader. Free-form tasks can leave the checkbox off. Versioned dataset runs use the contract defined for their scenario.

## When a budget blocks a run

An explicit input cap requires a runtime that can verify the rendered prompt’s token count. A loaded LM Studio instance can supply that count and its active context. If preflight blocks the run, inspect the requested cap and active context. Shorten the prompt, choose a larger context, or revise the budget before starting again. A response that reached its output cap remains available to inspect. [Detailed budget behavior](https://github.com/niksacdev/dash/blob/main/docs/guides/workbench.md#evaluate-a-business-outcome)

The loaded LM Studio model or connected provider manages prefix reuse. Running two cases with the same approved instructions on the same model can produce a cache hit. Selecting a different model starts a separate candidate request. Expand a planning attempt or case to see the runtime's own cache receipt. [Read cached input tokens](results.md#read-cached-input-tokens)

When configuring a supported Anthropic Claude model on OpenRouter, the endpoint editor offers five-minute caching of shared scenario instructions. Select the option before saving the endpoint if you want DASH to mark that prefix on scenario dataset requests. OpenRouter can charge a cache write; short prefixes may never qualify. Quick prompts and imported case-authored conversations do not receive this marker. Reopen the endpoint settings and turn the option off to stop sending the marker. [OpenRouter’s Claude caching rules](https://openrouter.ai/docs/guides/best-practices/prompt-caching#anthropic-claude)
