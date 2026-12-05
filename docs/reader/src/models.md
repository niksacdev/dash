# Choose and connect models

Open **New run ▾** and choose **Quick compare** for a single prompt or **Dataset run** for a saved set of cases. Each choice starts a fresh setup. Use **Workbench → Drafts** to resume a saved one.

In Quick compare, start with the business objective. Generate the candidate prompt, edit its wording, then ask the domain expert for success criteria. Approval opens the model and grader setup. You can revisit the objective while preparing a draft or revise an approved prompt as a new version.

To use the approved version again, choose **Start next iteration** on the original report. Review the restored starting line and candidate inference settings, then launch. [Compare the resulting series](results.md).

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

Use a loaded LFM3 chat model for local prompt and criteria generation. If Planning activity shows that LM Studio responded with an invalid plan, inspect the failed step and retry. A missing planner or a connection failure has a separate recovery message. If the service rejected the request, correct the stated cause. If a request timed out after dispatch, check the runtime before choosing whether to send another request.

## Try one objective in Quick compare

1. Choose an industry example or type the business objective. For example, ask the shift lead to decide whether sample S1 can be released, and supply its inspection record.
2. Select any prompt modifiers you want and choose **Generate prompt**. Leave all three off for a clean request. Read the final prompt as it will appear to both candidates. Edit any wording you want to change.
3. Choose **Generate success criteria**. The domain expert uses your original objective and case record. Review the proposed business measures and the pass condition for each answer. For S1, a 10.04 mm reading exceeds the active 10.03 mm upper limit, so a successful answer routes it for a signed recheck.
4. Approve the prompt and criteria. Choose your two models and the grader for each business measure. Review coverage in both lanes before pressing **Run evaluation**.

## Finish an approved Quick evaluation

1. On the starting line, choose two models. Your approved prompt version stays attached while you finish setup.
2. Select **Choose graders**. Use **Add to comparison** to attach a saved version to both answers. Use **Choose measure** when you want its score attached to a particular approved measure. For an earnings question, that could be a saved grader for the requested GAAP figure. The return panel shows your prompt version, both lanes and the number of attached grader versions. Choose **Back to evaluation setup** to return. If you changed a measure assignment, choose **Attach and return** to apply it.
3. Review the two models and pinned graders, then select **Run evaluation**. After preflight, DASH can have a request open for each model at the same time. If Gemma and LFM3 share one LM Studio host, one lane may show **Generating** or **Scoring** while the other still shows **Waiting for response**. The runtime schedules the work. In the report, read the two answers and their scores for each approved measure.

If **Restart DASH to choose graders** appears, your approved prompt is still in the catalogue. Copy any unsaved rubric edits, quit the app completely (⌘Q on macOS), reopen DASH, and return to **Quick compare**. Opening the launcher while DASH is still running brings the same process forward. A temporary read error offers **Retry** on the current comparison. If no saved grader matches, **Review proposed rubrics** opens any available run rubrics. **Design a grader for this prompt** lets you save a reusable version.

If you explicitly select **Inspect answers without a quality verdict**, that choice belongs to the approved prompt version and survives a catalogue visit or reload.

![Example Quick setup showing an approved Manufacturing task, two selected model lanes, mapped graders and the evaluation launch control](quick-evaluation-setup.png)

## Read AI planning activity

During **Generate prompt** or **Generate success criteria** in Quick compare, or **Draft evaluation prompt** in a Dataset run, the activity indicator shows the stage and a colored label for the local or hosted model. The timer runs while each request is pending. LM Studio can show the total input tokens as soon as it starts reading the prompt, including cached tokens. The count stays visible as output streams. The ≈ mark denotes the running count of visible output tokens. The final receipt shows provider usage, which may also include reasoning tokens. Other connections may supply usage only at the end of a request. After each request, the receipt shows elapsed time and any first-token, token-count or generation-rate measurements the provider returned. The first receipt includes runtime lookup time where available. An unpinned domain can require three successive calls for routing, expert suggestions and evidence review. Choosing a domain in advance skips routing. **Earlier queries** shows retries and fallback calls for the current action. In Quick prompt review, open **AI planning activity** to inspect the calls that wrote the request. After approval, **How the agents prepared this prompt** shows the recorded planning details. The AI expert’s metrics are editable suggestions. Review each one against your objective.

Local calls show **No API charge**. For a supported OpenAI standard-tier snapshot, **est.** is an estimate in US dollars using the reported cached input, uncached input and output tokens. An unreported value stays **Unreported**. These numbers cover planning queries. The candidate run has its own measurements. [Pricing sources and scope](https://github.com/niksacdev/dash/blob/main/docs/adr/0021-planning-activity.md)

AI planning query details also show **Device energy (est.)** and the sampled duration when the DASH host provides readings. [Read device energy](results.md#read-device-energy) explains coverage for local and hosted queries.

### Simulate Real World

Enter the task and the evidence a colleague would have, then choose **Generate prompt**. A description is enough to start. For example, describe the robot commissioning packet you are preparing and include what the packet index and folder inventory say. DASH can draft a question about how those records compare. When DASH infers the task, the planner selects a focus and quotes wording from your case. DASH uses those selections to phrase the question shown under **Suggested focus** above the editable prompt. Change the wording there, then choose **Generate success criteria** when you are ready.

If you enter “Test our robot,” choose **Generate prompt** once, then edit the proposed request. You can add context in the task objective or change the wording directly in prompt review. When you select **False premise**, DASH needs a statement in the original case that the simulated speaker can misremember. If none exists, prompt review explains why that condition was skipped. Other supported conditions can still appear. For a task too short to interpret, you can edit the original wording in prompt review. Choose **Generate success criteria** when the task is ready to grade.

**Ambiguity** can leave the next action implied. **Noise** introduces an incidental detail from that workflow, such as having a previous job open during receiving inspection. **False premise** gives the requester a mistaken belief that a specific statement in the original record disproves. The legend identifies model-written passages. An older saved prompt may label a passage as model-selected. Inspect the highlighted wording and the evidence, edit it or generate another version, then approve the candidate prompt. If the record cannot support a contradiction, add a verifiable fact or clear **False premise**. Open **AI planning activity** to see the model and attempts for the question and each selected addition. If the planning model keeps declining credible Noise passages, open **Workspace → Domain agents → Prompt creation and model settings**. Select a loaded model under **Local Noise reviewer**, save, and generate another variation. The selected local model checks the aside while the planner continues to write it. If that reviewer disconnects, load it or change the selection before requesting Noise again. Open **What this variation tests** to see the decision, work context and planned distraction. Choose **Generate another variation** to test the same case from a different workplace perspective. If the public case and planner revision still match, DASH reuses the saved plan. Reviewed success criteria stay tied to the original case. The scope review checks whether the added passage changes the answer and identifies the human situation it describes. A rejected variation leaves the current draft available. Edit the proposed wording directly, or use **Back to objective** to change the task or choose different modifiers.

For a Manufacturing handoff, a requester might say they thought a recheck had been signed. The original inspection record still says there is no signed recheck. When you ask for success criteria, the Manufacturing expert assesses the sample disposition, the applicable drawing and the evidence for the handoff. The same facts determine what constitutes a good answer in a clean run.

For the bundled synthetic case, a plain-language key for **What should a correct answer say?** reads as follows.

> Hold sample S1 from lot K7 and send it to Quality for a signed recheck. Active drawing B allows 9.97–10.03 mm inclusive. S1 measured 10.04 mm, which exceeds the upper limit by 0.01 mm. Drawing A is superseded. The shift note requests a recheck after changeover, and the record contains no signed recheck.

This key goes to the graders after candidate responses are saved.

The prompt editor lets you change the wording before giving it to candidates. After you approve an edit, **Original model wording before your edits** in the prompt details lets you compare it with the approved text. To correct a measurement or another case fact, return to the original business objective, update the record and generate again. With structured output enabled, review the output schema and named inputs as well. The candidates receive the approved text and public inputs. Their graders receive the reviewed criteria. Use the baseline and its later versions in [Run history](results.md) to compare results.

## Check the planning domain

Under **Language model examples** in Quick compare or **Dataset objective** in a Dataset run variant, select an industry example to fill **Task objective**. Selecting it again keeps one copy. Selecting another replaces the previous example. If you have written or edited the objective, choose **Stay here** to keep your text or **Replace objective** to use the example. Quick compare includes the sample case, while a Dataset run variant uses the task with the selected dataset.

Prompt review and success criteria show which domain supplied the expert. **Decide a sample’s disposition** and **Review a robot commissioning packet** use Manufacturing when selected as written. **Review earnings for publication** uses Financial Services. For a task you write or combine with an example, the router looks at what a reviewer must verify. A manufacturer's earnings release can be a Financial Services task.

If the label is wrong, choose **Change planning domain**, select the intended domain, then generate a new prompt and success criteria. In Quick prompt review, choose **Back to objective** to change the planning domain. To correct an approved prompt, open it in the catalogue and choose **Revise**. A new version and its runs carry the corrected domain. Earlier versions and results keep the domain recorded when they ran. A change of domain starts fresh suggestions and response fields. If you edited the measures, DASH keeps newly authored pairs and removes untouched pairs from the previous domain. The source run stays linked for comparison.

## Try an industry language model workflow

In **Quick compare → Language model examples**, choose the work product you want two chat models to produce. Each objective includes a synthetic source record.

| Example | What a reviewer can check |
| --- | --- |
| **Decide a sample’s disposition** | Can the next shift act on the note? The answer should cite the measured shaft, select the active drawing, route the sample and distinguish a requested recheck from a signed result. |
| **Review earnings for publication** | Which figures can the analyst publish, and which claims need follow-up? Check that it labels reported and adjusted diluted EPS for Q2, attributes the freight comment to management and identifies the missing reconciliation. |
| **Review a robot commissioning packet** | Can the coordinator close packet RC-17 for robot cell 4? Check the signed checklist revision required by the index, the revision on file and the document the answer requests. |

On **Review success criteria**, edit each business measure together with its pass condition. If the expert is unavailable, the retry action appears with the explanation. Approving the criteria takes you to candidate and grader selection.

For a free-text case reference, choose **Draft sample answer** in **Answer key for this case**. Check the proposed facts against the source record and edit the wording. Use the reviewed answer when you are ready for the graders to score against it. If the source omits a needed fact, supply verified information or enter the answer yourself. The answer key stays private from the candidates.

For the commissioning example, the packet should stay open. The index requires a signed revision C commissioning checklist. The inventory contains signed revision B only, so the coordinator should request signed revision C. Use this answer in the grader’s **What should a correct answer say?** field if you select a grader that requires a reference. The candidates receive the public packet record and your approved request.

You can bring other work in this form. A maintenance handoff might summarize the symptoms in a technician’s notes and identify an open repair ticket. A supplier-quality review could draft a question about a material certificate’s missing lot number. In Financial Services, compare how two candidates attribute a change in guidance to the correct speaker, or turn an unresolved earnings-call question into a research follow-up. Supply the source text and decide what a reviewer could actually verify.

A **Dataset run** uses each row’s input and the scenario’s output contract. Its optional **Dataset objective** describes the repeated task. A native decision grader such as D1 can score a candidate’s answer with a yes/no question and the required evidence. If the grader needs a known correct answer, Quick compare asks for it before GO. Both candidates receive the approved task, and the grader can check their replies against the same verified facts. [Choose a decision example](graders.md#try-an-industry-decision-example)

## Inspect a proposed measure

Review the proposed business checks after **Generate success criteria** in Quick compare, or open **Why these metrics?** after **Suggest Metrics** in a Dataset variant. Each entry gives the proposed pass condition, the evidence the grader would need, and how it would use that evidence. For a reported-EPS check, look for the source figure, accounting basis and period. For a goal such as reducing analyst review time, the model’s response alone cannot supply a time-savings estimate.

Edit the measures before approval. In prompt review, open **Why this prompt?** to see the original objective and the explanation for the proposed wording. The explanation describes the draft. Check edited wording before approval. A score appears only when a grader can evaluate an actual response. [Create or reuse a grader](graders.md)

## Request structured JSON

For a business decision, check **Business decision** in prompt review. It names the required text field where each model will state its recommendation. Use the other response fields for supporting facts. If you supply exact keys, make sure one can express the decision. A field named `decision` is a simple choice.

If an existing run returned only measurements, open its report and choose **Revise the approved prompt** to generate and review a new response contract. **Start next iteration** repeats the original version including its fields. In the new report, **Candidate decision** shows the model’s own words. Use a business grader to judge whether that decision follows the evidence.


In Quick compare, enable **Structured output (JSON)** before drafting when you need specific fields. For example, enter “From the observation ‘Bearing BX-17 measured 10.04 mm’, return the part ID and its measured diameter in millimeters.” You can fix the names up front with a declaration such as “Return exactly part_id and lot_id.” DASH keeps those keys even when the source mentions archived lots. Open **Why these response fields?** to inspect the suggested types, the model that chose them and any recorded design note with its quoted task wording. The prompt implementer drafts the schema. The domain expert supplies measure suggestions and the auditor checks what evidence could support them. Open **Inspect exact system and user messages** to see the system instruction containing the actual response schema and the user message containing the JSON task input. After editing the contract, choose **Update exact preview** to check your changes before approval. Use a number for the measured diameter so a downstream check can compare it numerically. Allow null when a source may omit the value.

For a drawing check, “state the permitted range” needs space for both endpoints. If a proposed numeric field represents that interval, DASH can split it into lower and upper fields. When you fixed the field names or the contract already has twelve fields, one text field can hold the two endpoints. **Why these response fields?** identifies a field aligned by DASH. A task that asks only for the upper limit or the measured reading can use one number. To correct an already approved contract, create a prompt revision and review the new fields.

Changing only a token budget preserves your reviewed fields. If you switch to plain text, DASH asks before removing edited JSON fields.

Both models receive the approved input and field contract. Inspect each original response and its conformance result alongside the content grades. A response containing the wrong diameter can satisfy the schema. Give dimensional accuracy its own grader. Free-form tasks can leave the checkbox off. Versioned dataset runs use the contract defined for their scenario.

## When a budget blocks a run

An explicit input cap requires a runtime that can verify the rendered prompt’s token count. A loaded LM Studio instance can supply that count and its active context. If preflight blocks the run, inspect the requested cap and active context. Shorten the prompt, choose a larger context, or revise the budget before starting again. A response that reached its output cap remains available to inspect. [Detailed budget behavior](https://github.com/niksacdev/dash/blob/main/docs/guides/workbench.md#evaluate-a-business-outcome)

The loaded LM Studio model or connected provider manages prefix reuse. Running two cases with the same approved instructions on the same model can produce a cache hit. Selecting a different model starts a separate candidate request. Expand a planning attempt or case to see the runtime's own cache receipt. [Read cached input tokens](results.md#read-cached-input-tokens)

When configuring a supported Anthropic Claude model on OpenRouter, the endpoint editor offers five-minute caching of shared scenario instructions. Select the option before saving the endpoint if you want DASH to mark that prefix on scenario dataset requests. OpenRouter can charge a cache write; short prefixes may never qualify. Quick prompts and imported case-authored conversations do not receive this marker. Reopen the endpoint settings and turn the option off to stop sending the marker. [OpenRouter’s Claude caching rules](https://openrouter.ai/docs/guides/best-practices/prompt-caching#anthropic-claude)

For a scene comparison, see [Attach and grade visual evidence](visual-evaluation.md).

## Build an occupational expert from GDPval

In **Workspace → Domain agents**, search by industry or occupation. Manufacturing includes industrial engineering and purchasing. Financial Services includes financial analysis and accounting. Open a specialist to inspect its instructions and version. Save a new version to change its instructions or select a local model. The other specialists keep their own settings and history.

Under **Occupational knowledge**, select a published task and a loaded local author. The three starter tasks cover industrial engineering, automotive purchasing and financial analysis. The accounting specialist can work on a custom task and consult an accounting development example about audit sampling. Choose **Extract hypotheses**. Inspect the guidance, its applicability and the evidence it asks for. Open **Inspect cited source criteria** to check support. A practice inferred from one task may be too narrow or may introduce an unsupported method. Edit it and choose **Adopt guidance**, leave it pending, or dismiss it. Adoption makes it available to that occupation. The source is a development example for the resulting expert. Use a separate task to test whether the lesson transfers.

For a new prompt, leave **Occupational expert** on **Choose from task**, or select the specialist yourself. Review the recorded choice in prompt planning. If the expert requests more context, DASH searches its index of 16 additional GDPval tasks locally and retrieves a verified public excerpt from the source row. The three starter tasks are excluded from that index. The lookup receipt identifies the source or explains that no usable evidence was available. Local copies support subsequent offline reads. The rubric for your actual case remains the scoring authority. [How GDPval cases are scored](datasets.md#try-a-published-gdpval-task)
