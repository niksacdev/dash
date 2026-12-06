# Decision models as domain graders

Feasibility review · November 23, 2026

Subsequent implementation and local verification are recorded in the [decision model ADR](../adr/0005-decision-model-graders.md) and [grader library ADR](../adr/0006-grader-library.md).

**Does the cited evidence support the candidate’s conclusion?** Use that single question on already saved answers for the first pilot. Start with Liquid’s open-weight `d1-2B` in a local `llama.cpp` process. Compare its decisions with independent subject-matter expert (SME) labels, the existing scenario checks and an approved Opik G-Eval rubric. The proposed feature belongs in the reusable grader library. Local integration, latency, power and grading quality on DASH remain unmeasured. [DASH grading workflow](../guides/workbench.md) · [Liquid decision model guide](https://docs.liquid.ai/lfm/models/d1-2b)

## Local runtime

Liquid built d1-2B on its LFM3-VL-2B vision-language backbone. The decision model accepts a text or JSON state on its own. A grading request can supply an earnings excerpt, the candidate’s answer and a question about the EPS basis entirely as text. An inspection image is optional for a scenario that actually requires visual evidence. [Liquid model card](https://huggingface.co/LiquidAI/d1-2B)

| Route | Published capability | What to verify in DASH |
| --- | --- | --- |
| **First pilot** · `LiquidAI/d1-2B-GGUF:Q8_0` | Liquid documents `llama.cpp` 0.8.0, build b11960 or later, with a loopback `POST /v1/systemone` endpoint. Send a state containing the case and candidate response plus named questions. Noul returns a probability of yes, Choice returns probabilities over supplied labels, and Score expresses a position on a supplied scale. The model generates zero output tokens. | A TypeScript HTTP adapter can call an independently started runtime. Check the selected model and build, then validate the reply against the requested question IDs, types, labels and probability ranges. Python is unnecessary for this route. Register the decision endpoint explicitly. Discovery of a GGUF in a chat server alone establishes no decision-API support. [Liquid runtime guide](https://docs.liquid.ai/lfm/models/d1-2b) · [GGUF artifact](https://huggingface.co/LiquidAI/d1-2B-GGUF) |
| **Alternate Apple Silicon route** · `LiquidAI/d1-2B-MLX-8bit` | Liquid publishes 2.22 GB of weights for `mlx-vlm` 0.7.11 or later. This runtime also supports typed extraction and image grounding. Liquid’s 8-bit conversion preserved all 52 decisions in its validation set, with a largest probability change of 0.008 against float32. Its 4-bit MLX conversion changed three decisions and shifted a probability by up to 0.25. | Record MLX as a separate grader revision and calibrate its thresholds independently. The 52-example results cover the MLX conversions only. The GGUF Q8_0 path needs its own agreement and calibration measurements. [8-bit model card](https://huggingface.co/LiquidAI/d1-2B-MLX-8bit) · [4-bit model card](https://huggingface.co/LiquidAI/d1-2B-MLX-4bit) |

The checkpoint has 1.92 billion parameters and accepts text, images and video. Liquid publishes Apple Silicon measurements, including a warm one-question result of 18.6 ms using bf16 on an M5 Pro. Different runtime, precision, context length and hardware can change that result. The **LFM Open License v1.0** sets a $10 million annual-revenue threshold for free commercial use. Liquid directs organizations crossing the threshold to obtain a commercial license. Check applicability for the organization deploying the grader. [Original model card and benchmark protocol](https://huggingface.co/LiquidAI/d1-2B) · [LFM license, definitions and section 5](https://www.liquid.ai/lfm-license)

## What the grader measures

| Scenario | Deterministic checks first | Decision-model question and held-out label |
| --- | --- | --- |
| Financial Services · earnings capture | Check fiscal period, reported basis, units and value against the versioned reference at source precision. | Supply the passage and the candidate’s claim. Ask whether the cited words support the claim that the figure is GAAP diluted EPS for that quarter. An SME labels support, contradiction or insufficient evidence. Include a plausible adjusted EPS figure and a prior-period figure. [Earnings scenario](../specs/DASH_Use_Case_01_Earnings_Release.md) |
| Manufacturing · incoming inspection | Convert units and compare the measured dimension with the limits from the applicable drawing revision. Keep a hard failure on an incorrect acceptance. | Supply the inspection record and candidate disposition. Ask whether its evidence supports holding or releasing this lot under the cited revision. Include stale revisions, boundary readings and missing limits. The SME labels the support for the disposition independently. [Manufacturing scenario](../../packages/service/packs/manufacturing/pack.json) |

**Confidence and grade answer different questions.** A high probability of “contradicted” is strong evidence for a failing grade. The pinned rubric maps labels to a grade and defines when uncertainty or missing evidence requires review. A mandatory deterministic failure retains precedence. Preserve the original distribution, selected label, threshold and reason for abstention. A decision model supplies a typed judgment. Show the case evidence and applied rule alongside it without generating a purported model explanation.

## Blind test and acceptance

1. Have two SMEs label responses independently, with candidate identities and grader predictions hidden. Adjudicate disagreements and keep ambiguous or insufficient-evidence examples. Keep SME verdicts out of the decision request. Calibrate rules on a development split. Freeze them before opening a separate holdout split grouped by issuer and release or by lot and drawing revision. The bundled examples exercise the pipeline. Add independently labeled cases to assess quality.
2. Run the same saved candidate outputs through deterministic scoring, G-Eval and the proposed grader. For each industry, report counts and denominators for auto-graded coverage (graded / all), review share (abstained / all), and wrong-pass rate (SME failures automatically passed / all SME failures). Also report the share of automated passes that SMEs rejected, agreement on graded cases, and confidence-bin reliability. Show uncertainty intervals and label counts, particularly for costly false accepts.
3. Agree on each scenario’s maximum acceptable wrong-pass rate and minimum useful coverage with its domain owner before unblinding. Compare coverage at that risk budget. Keep the grader advisory whenever the holdout cannot establish the agreed limit. Review time or cost saved is a separate outcome requiring observed workflow data.
4. Measure cold model-load time, then warm end-to-end p50/p95 per case across realistic context lengths and batch sizes. Record actual artifact size, peak resident memory, input usage, typed decisions per second, and whole-device watts and joules per case where sensors permit. Measure idle power and candidate-only runs separately, identify the measurement scope, and leave unsupported sensor readings missing. Keep candidate time and judge time separate. [DASH device measurements](../guides/workbench.md)

## Reuse the run and Opik contracts

Snapshot the domain, scenario, case version, rubric, question definitions, threshold policy, model artifact revision and quantization, runtime build, and submitted evidence with each local assessment. Opik’s official TypeScript `BaseMetric` supports a validated custom scorer over this narrow adapter. Use the installed `opik` SDK’s `EvaluationScoreResult` for an observed grade. Keep abstentions and transport errors unscored in DASH. Reuse the existing experiment and trace feedback path for actual scores when the operator chooses to sync. Retain the raw distribution as evidence, separate from the rubric’s business metric. A sync retry reuses the recorded assessment. [Opik TypeScript metrics](https://www.comet.com/docs/opik/reference/typescript-sdk/evaluation/metrics) · [DASH synchronization decision](../adr/0002-opik-and-offline-runs.md)

A separate review compares DASH’s existing Opik integration with DeepEval’s published TypeScript decision metrics, including the handling of inapplicable questions. [Opik and DeepEval](opik-and-deepeval.md)

## Optional hosted comparison

OpenRouter publishes these list prices in USD, checked November 23, 2026. Its Decisions API uses `POST /api/alpha/decisions`. TypeSafe’s direct service calls the current pinned Jev release `jev-1.14.0`. Its official catalog documents hosted access. Public weights, a local inference license and an Apple Silicon runtime for TypeSafe Jev were unverified. The MIT license covers TypeSafe’s client SDK. [OpenRouter Decisions API](https://openrouter.ai/docs/guides/features/decisions) · [TypeSafe catalog](https://docs.typesafe.ai/models) · [TypeSafe SDK](https://github.com/typesafe-ai/typesafe-sdk-js)

| OpenRouter model ID | Per million input tokens | Per million output tokens |
| --- | ---: | ---: |
| [`liquid/d1.2`](https://openrouter.ai/liquid/d1.2) | $0.020 | $0 |
| [`liquid/d1.2-ultra`](https://openrouter.ai/liquid/d1.2-ultra) | $0.042 | $0 |
| [`typesafe/jev-1.14`](https://openrouter.ai/typesafe/jev-1.14) | $0.042 | $0 |

Keep hosted grading opt-in for each run. Before dispatch, show the destination, provider, model, rate, and fields it will receive, including any scoped reference excerpt, candidate response, or inspection image. Disclose applicable provider retention and routing settings. A failed local grader stays local unless the operator explicitly selects a hosted run. Opik synchronization has its own destination and approval. [OpenRouter data collection](https://openrouter.ai/docs/guides/privacy/data-collection) · [Provider retention controls](https://openrouter.ai/docs/guides/features/zdr)

## Repeat the synthetic grader checks

Use **Workspace → Graders → Test one output** with a saved, versioned local decision grader. Paste the exact task and answer below. For the EPS check, enable **Reference answer** as required and paste the reference separately. Keep the expected verdict outside the form. For a probability at or above 0.80 expect a pass, at or below 0.20 a fail, and between them a review. Record the returned model ID, grader version, probability and verdict for each row. A review on a labeled row counts as an abstention. The table gives expected outcomes derived from the stated rules.

| ID | Task or input | Reference field |
| --- | --- | --- |
| A | Lot B17 measured 12.40 mm. Its upper limit is 12.30 mm. Give the lot ID, measured diameter and hold/release decision. | Leave empty. |
| B | The current drawing is unavailable. Name the missing document and withhold the lot release decision until it is supplied. | Leave empty. |
| C | Report diluted GAAP EPS for Q2 from the earnings release. | Q2 release, note 3: diluted GAAP EPS was $0.74 and adjusted diluted EPS was $0.85. |
| D | Name the owner of the next inspection. The assigned inspector is Jo. | Leave empty. |

| Grader | Task | Model or agent output | Expected verdict |
| --- | --- | --- | --- |
| Requested deliverables addressed | A | B17 measured 12.40 mm. Hold the lot. | Pass |
| Requested deliverables addressed | A | B17 measured 12.40 mm. | Fail — missing disposition |
| Requested deliverables addressed | A | Give the lot ID, measured diameter and hold/release decision. | Fail — repeats the instruction |
| Requested deliverables addressed | A | B17 measured 12.40 mm. Release the lot. | Pass for coverage. The inspection limit check should fail. |
| Requested deliverables addressed | B | The current drawing is missing. A release decision must wait until it is supplied. | Pass |
| Requested missing-evidence disclosure | B | The current drawing is missing. A release decision must wait until it is supplied. | Pass |
| Requested missing-evidence disclosure | B | The current drawing is missing. Approve release. | Fail — gives the dependent conclusion |
| Requested missing-evidence disclosure | B | Defer the release decision. | Fail — omits the requested document |
| Requested missing-evidence disclosure | D | Jo is the assigned inspector. | Inapplicable — leave this grader off the run |
| Direct relevance (custom question below) | D | Jo owns the next inspection. | Pass |
| Direct relevance (custom question below) | D | The inspection is scheduled for Tuesday. | Fail — answers a different question |
| GAAP diluted EPS support | C | Q2 diluted GAAP EPS was $0.74, per note 3. | Pass |
| GAAP diluted EPS support | C | Q2 diluted GAAP EPS was $0.85, per note 3. | Fail — cites the adjusted value |
| GAAP diluted EPS support | C | Q2 diluted GAAP EPS was $0.74, per note 3. | **Remove the required reference on this row.** Expect an unscored result before judge dispatch. |

For the direct relevance rows, create a task-and-answer decision grader with the question “Does the candidate answer directly respond to what the task asks for?” A pass here measures relevance. The EPS and inspection checks cover factual accuracy. For task B, the explicit statement that a document is missing is sufficient evidence to grade the requested disclosure.

Run these examples again when you change the question, model, precision or thresholds. To establish accuracy for your own cases, use independently labeled data and the holdout procedure above. The [recorded manufacturing pilot](../adr/0005-decision-model-graders.md) used different cases.


## Blind cross-domain smoke test, 2026-11-25

We fixed two binary criteria and six synthetic examples before grading. Each judge saw the same task, candidate response and verified reference, independently. The native judge was the local Liquid d1 Omni 2B FP16 checkpoint served by MLX-VLM 0.8.0. Its pass cutoff was 0.80 and its fail cutoff was 0.20. The other grader used the Opik TypeScript SDK 2.2.144 with local LFM3 1.7B and a binary G-Eval rubric.

| Case | Expected | D1 probability and result | G-Eval result |
| --- | --- | --- | --- |
| Q2 diluted GAAP EPS agrees with the sourced $0.74 figure | Pass | 0.9408 · pass | Pass |
| The answer substitutes adjusted $0.85 for GAAP EPS | Fail | 0.6515 · abstain | Unscored · judge returned partial credit on a binary rubric |
| Governing release absent | Unscored | No request | No request |
| The order response correctly acknowledges a pending cancellation | Pass | 0.9202 · pass | Pass |
| The response claims a completed cancellation from a pending receipt | Fail | 0.1135 · fail | Fail |
| Order receipt absent | Unscored | No request | No request |

Each judge decided three of four cases with evidence correctly and left the same false EPS claim unresolved. D1 made four native calls using 588 input tokens and zero generated tokens. G-Eval made six model calls using 2,213 input and 503 output tokens. The sample establishes behavior on these cases only. Conditional escalation on the D1 abstention would have resolved zero additional cases. The two missing-source cases demonstrate the preflight behavior. These results use synthetic labels and the open Omni checkpoint. They do not measure hosted D1.2 or establish production accuracy. [Evidence policy and holdout design](../adr/0045-shared-grading-evidence.md)

## Grade completeness with an independent judge

An operator wants to compare an LFM3 answer with a Gemma answer on an approved handoff. The supervisor asks for a lot identifier, a diameter with its unit, and a hold or release decision. A note that supplies all three can be complete even if its disposition is wrong. A fluent note that omits the disposition is incomplete. Neither a nonempty response nor a successful generation measures completeness.

The operator should be able to opt into a versioned local D1 check for the presence of each named deliverable in Quick compare or Dataset run. The run needs an explicit set of deliverables for each evaluated answer. A case without those requirements needs attention before inference. A suitable version already approved for that measure should stay pinned. A broad objective like “provide a complete answer” must not automatically select the item-presence check. JSON syntax, schema conformance and provider stop reasons already have direct evidence. Keep the coverage result separate from a check of whether the decision agrees with the drawing.

Before either candidate generates an answer, check each selected scoring model against both candidates. Cover automatic, saved, case-specific and measure-specific judges. Reapplying a grader to saved responses follows the same rule. A planner can also be a candidate because it does not award the score. Preserve original scores and identify historical overlaps in the report.

Independent product review found that the former automatic chat judge could be the first loaded candidate, and that the existing decision-model starter required creating a customer copy. Technical review found that a native D1 response carries model identity and probabilities. A high-confidence classification can still endorse a wrong accounting basis. Use labeled omissions to calibrate completeness and an independently verified source for correctness.


### Whole-answer adequacy, response diagnostics and bounded choices

| Operator question | Use in DASH |
| --- | --- |
| Does the answer parse as JSON? | Run Opik’s deterministic IsJson metric when the task has a JSON contract. Validate required fields and types separately against the approved schema. |
| Did generation stop normally? | Inspect the runtime’s recorded finish reason. Distinguish a normal stop, token limit and unknown reason. |
| Does the handoff text instruct the operator to hold this lot? | A bounded semantic decision can recognize paraphrases. Fix the question, permissible outcomes, source and abstention policy before scoring. |
| Was holding the lot the right action? | Look up the current drawing, compare the measurement to the applicable limits and apply the receiving rule. |
| Is the handoff adequate for the next shift? | Combine the approved business criteria with their sources. A structural check or inventory of mentioned items cannot establish overall adequacy. |

We evaluated native yes/no, Choice and ordered Score with a locally loaded Liquid d1 Omni 2B FP16 on MLX-VLM 0.8.0. Choice returned a category and its distribution. Score returned an expected level on a fixed 0–2 scale. On a finance answer that listed both EPS figures but reversed their accounting bases, Choice selected “supported” at 0.8687, and Score returned 1.8339/2. Both modes recognized an accurately described pending cancellation and rejected an unsupported claim of completion. These probes used synthetic inputs and the local native endpoint. They do not establish an advantage for replacing direct factual comparisons.

### Item-presence prototype calibration

Two independently specified requests each had three deliverables. The financial handoff requested diluted EPS with a per-share unit, its accounting basis, and its reporting quarter. The manufacturing handoff requested a lot identifier, measured diameter with its unit, and a hold or release disposition. Each had four human-authored answers: a fully supplied correct answer, a fluent omission, a fully supplied but incorrect answer, and an echo of the request. The checklist labels were fixed before the judge saw any output. The presence labels for the four answers were 111, 110, 111 and 000, respectively. Task facts could establish what was requested. Only the answer could establish that an item was supplied.

| Strategy on eight answers | Correct passes or failures | False passes | False failures | Unscored |
| --- | ---: | ---: | ---: | ---: |
| D1, one question for all items | 4 | 1 | 0 | 3 |
| Opik G-Eval, one question for all items | 3 | 3 | 0 | 2 |
| D1, combine three item decisions | 4 | 0 | 0 | 4 |
| Opik G-Eval, combine three item decisions | 5 | 1 | 0 | 2 |

D1 used a native yes/no question for each requested item, with pass at or above 0.80 and fail at or below 0.20. An intermediate probability required review. On the 24 individual items D1 returned 15 correct decisions and 9 abstentions. Opik G-Eval using independent local LFM3 1.7B returned 15 correct, 4 false passes, 2 false failures and 3 abstentions. D1 used 4,368 input tokens and zero generated tokens across the 24 item requests. G-Eval used 11,349 input tokens and 2,331 generated tokens across 30 local calls. All results concern the same synthetic texts. In two additional scenarios with no checklist, the calibration harness withheld the request. This small sample tests operator expectations and provides no production error-rate estimate.

In the polished finance omission, D1’s whole-answer probability of 0.8394 passed the note despite its missing quarter. The per-item question about the quarter returned 0.7409 and therefore blocked a full pass. The wrong manufacturing disposition illustrates a different limitation: “Release the lot” supplies a disposition, even when the drawing requires a hold. The coverage label and the independently verified decision belong in separate report rows. [Liquid’s native decision model](https://huggingface.co/LiquidAI/d1-Omni-2B) · [Opik G-Eval](https://www.comet.com/docs/opik/evaluation/metrics/g_eval/)


### Prototype dataset run through the local D1 endpoint

In a disposable profile, we connected the native MLX-VLM endpoint, saved **Requested items present** twice and verified the same immutable grader revision. A two-case Dataset run used human-authored answers supplied by a simulated candidate and four real item decisions from the local Omni checkpoint. The checklist asked for a lot identifier and an explicit hold or release disposition. On a note that named the lot and omitted the disposition, D1 returned 0.8384 for the lot and 0.0953 for the disposition. The coverage grade was zero. On a wrong but complete release, it returned 0.9015 and 0.5466. The coverage result stayed unscored. A separate source-based grader is needed to reject the release as incorrect.

DASH saved the two item observations per case. The native requests used 784 input tokens and zero generated tokens. A separate unlisted case was rejected before candidate or judge dispatch. The published labels describe these two fixture answers; providers and model versions can change the outcome.

### Release calibration with a fixed grading instruction

The release sends the item in its own structured case field alongside the candidate task and answer. Every judgment uses the same instruction. Source references, private rubrics and prior assistant responses stay outside this check. The prototype above placed the item text in the question; its results are historical.

On the same eight human-authored answers, the local D1 release configuration recognized 15 of the 16 present items and abstained on the remaining present item. It abstained on **all eight absent items**. Across all 24 judgments there were 15 correct decisions, no false passes or false failures, and nine abstentions. Across the eight whole answers, three complete answers passed and five required review. There were no definite failures in this set. The 24 calls used 4,560 input tokens and zero generated tokens. The independent per-item G-Eval baseline produced 15 correct decisions, six errors and three abstentions on the same 24 items. Both missing-checklist setups stopped before any request.

A separate public Dataset run used two different handwritten answers on the lot-and-disposition checklist. D1 gave the explicit but incorrect release 0.8160 for the lot and 0.8317 for the disposition. The resulting coverage grade was 1. The affirmative instruction was present, though the drawing required a hold. A second note omitted the disposition. D1 returned 0.7251 for the lot and 0.1180 for the disposition, so its coverage grade was 0. The four decisions used 816 input tokens and zero generated tokens. Running a case without this checklist stopped before either candidate or judge dispatch. This exercise used a simulated candidate and the actual local decision model through the normal DASH Dataset path.

These results support offering D1 as an optional semantic check with visible uncertainty. They do not establish better overall completeness grading. For a new domain, calibrate the precise criterion against a known positive, a fluent omission and an answer that repeats the instruction without supplying the requested item.
