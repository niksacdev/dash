# Sync runs and review traces

New live evaluations sync automatically to the Opik destination configured for this workspace. Before you launch Quick compare, Agent EvalBench or Dataset run, read **After this run** for the API address, workspace, project and data included. You can follow the delivery and read the reviewers’ findings in DASH.

**What is shared.** Even for a one-case rerun, Opik receives the **full pinned dataset**, including held-out references and SME guidance. It also receives the evaluated prompts, answers, trace measurements and grades. An approved candidate prompt is versioned in Opik. Visual file bytes remain on the device. Sync uses the saved run and consumes no candidate tokens.

## Control automatic sync

Open **Developer → Run sync and trace review**. Clear **Automatically sync new evaluations to Opik** to stop automatic publication and pause queued deliveries. The setting persists when you quit DASH. Turning it back on applies to new runs. Existing data already delivered to Opik stays at its destination. Local Expert Log review continues when sync is off. Automatic reads of native Opik evidence pause with the switch.

In **Run history**, select the run and open **Trace review and sync**. A queued, publishing or retrying status means the local result is ready while delivery is pending. An unavailable Opik service can resume from saved checkpoints after it recovers. If the destination changed, restore the original destination for automatic delivery or review the destination shown before manually publishing. Runs started before this feature, while sync was off, or without a configured destination are available for individual publication.

## Start the local service

With Docker running and Compose 2.24.4 or later available, run `npm run setup:local` from `dash-desktop/`. Wait for **Local dashboard and API ready**. If DASH was open during the first setup, reopen it. Use `npm run opik:status` to check the services. For setup, storage and troubleshooting, see the [local Opik guide](https://github.com/niksacdev/dash/blob/main/docs/guides/local-opik.md).

## Inspect a Pi evaluation

**Trace review and sync** distinguishes **Local trace reviewers** from **Opik trace review**. Once the configured Opik service confirms delivery, DASH retrieves published spans and feedback for the matching case and candidate. You can open **Review findings in Expert Log** directly. If an SME adds a score in Opik later, choose **Check Opik for new feedback** on the run. DASH retrieves its current evidence. A changed snapshot goes to the local reviewers. An unchanged snapshot reuses its review. Feedback links to a specific grader only when its published name uniquely matches a pinned revision for that trace. An Opik SDK grader can score locally while the server is stopped. Only a confirmed delivery and native readback establish that the published trace was reviewed. [Review the Expert Log](results.md#review-the-expert-log)

For the native span view, open the candidate experiment in Opik and select a case trace. For an instrumented Pi run, the first model span’s **Output** lists the observed tool requests. Its case-scoped call reference also appears in the tool span’s **Input**. The tool span’s **Output** shows the operation outcome. For the commissioning sample it can also show whether the lookup found a record and whether the required revision appeared on the signed list. Look for the same reference under **Input** on a later model span to verify that the result was included in that model request. Compare the trace’s final answer with its grader scores. A missing score can indicate a judge error, independently of how the agent performed.

The local DASH inspector retains the owner’s published request and register details. Shared spans omit the packet identifier from tool arguments, the returned inventory and raw session handles. Public candidate text and answers may themselves name the packet. Previously synchronized experiments retain their original spans.

## Publish one saved evaluation to your chosen destination

Use this for an older evaluation or a run that paused before publication.

1. In **Run history**, select the finished run. Open **Opik experiments** and review the workspace, project, API destination and disclosure.
2. **Sync saved run to Opik** sends the **full saved dataset snapshot**, including references and SME guidance, plus inputs, outputs, timing, usage and scores for evaluated cases. When the run has an approved candidate-facing prompt, sync also versions that prompt in Opik’s prompt registry and links it to the experiments. A one-case rerun still sends the full snapshot. Sync uses recorded results and does not repeat candidate inference.
3. Choose **Open Opik dashboard** to see a candidate experiment for each model on the pinned dataset version. After an interrupted sync, use **Resume saved run sync** for that same run and destination.

For a Pi case, the experiment trace can contain a child LLM span for each model turn with a recorded start and finish. Inspect its duration, serving model, reported usage, stop reason and any reported thinking-token count alongside observed tool spans. Reasoning tokens are part of the model output usage when reported and are displayed as a measurement. Local agent notes and register records stay in DASH. The public final answer is included in the case output.

To show a metric in the DASH report, [attach its grader revision before starting the run](graders.md#add-an-opik-score-to-a-dataset-run). A score added independently in Opik does not flow back into the saved DASH report.

## Which engine grades a response?

| Grader chosen in DASH | What executes |
| --- | --- |
| Opik G-Eval | The official TypeScript SDK applies the approved criteria through the selected local judge. It returns a normalized score and explanation. DASH applies the saved pass threshold. |
| Answer relevance, usefulness, hallucination or moderation | The corresponding Opik metric scores the response. DASH keeps the native score and direction. A high hallucination or moderation risk translates into a low quality score. |
| Exact match or contains | The Opik matching metric compares the response with the expected text. This needs no judge call. |
| Industry rule, field comparison or ordered tool calls | DASH checks the domain evidence or the recorded actions with the versioned rule. A decision-model grader calls its configured decision endpoint. The separate local LLM judge method uses DASH’s score-and-reason request. |

Before reusing a judgment-heavy rubric, try a known pass, a decisive failure and a case missing the evidence it requires. Check both the score and the explanation. For example, if using adjusted EPS in place of reported GAAP EPS must receive zero, a judge that awards partial credit still misses the rubric even when its score falls below the pass threshold. Use a field comparison or the earnings scenario rule when the expected value and basis are available in structured data.

Grading runs in the workbench using the selected inference destination. You can grade locally with self-hosted Opik stopped. Synchronization later publishes recorded experiments, traces and scores to the configured Opik service. A planning suggestion is a draft rubric. To use it for scoring, save its version and select it for the run. [Choose graders](graders.md) · [Opik TypeScript metrics](https://www.comet.com/docs/opik/reference/typescript-sdk/evaluation/metrics)

When you synchronize a run, an inference span with a cache receipt includes `cache_read_input_tokens` alongside the full prompt and completion counts. Its total remains prompt plus completion. Older runs and providers without a measured breakdown omit the cache count.

For a scene comparison, see [Attach and grade visual evidence](visual-evaluation.md).
