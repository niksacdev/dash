# Publish experiments and inspect the evidence in Opik

<a id="sync-runs-and-review-traces"></a>
DASH uses the Opik TypeScript SDK to grade responses and can publish recorded runs to an Opik project. Those operations can happen at different times. A local G-Eval judge can score a written handoff while the Opik service is stopped. Publishing later lets the team inspect the dataset version, candidate answers, traces and feedback together. [Opik’s traces and spans](https://www.comet.com/docs/opik/tracing/concepts)

**Grading and improvement** · [See what Opik grades](#which-engine-grades-a-response) · [Review what gets shared](#control-automatic-sync) · [Follow a Pi trace](#inspect-a-pi-evaluation)

## Which engine grades a response?

| Question | What executes |
| --- | --- |
| Does the handoff justify its recommendation? | Opik G-Eval sends the approved task introduction and evaluation criteria to the selected local judge. DASH records the normalized score, explanation and threshold verdict. |
| How relevant or useful is the response? | The selected native Opik metric scores it. For risk metrics such as hallucination, check the direction of the scale. |
| Does the response match known text? | An Opik matching metric can check exact text or containment without model inference. |
| Does this figure use the right reporting basis? Did the agent consult the register? | A versioned DASH scenario or field rule checks the relevant evidence. An action grader checks the recorded calls. |

Select the grader version when preparing the run. Failed inference, a missing judge result and a failed publication require different recovery actions. [Configure and calibrate G-Eval](graders.md#configure-an-opik-g-eval-rubric) · [Opik TypeScript metrics](https://www.comet.com/docs/opik/reference/typescript-sdk/evaluation/metrics)

## Control automatic sync

New live evaluations publish automatically when a destination is configured and automatic sync is enabled. Before launch, read **After this run** for the API address, workspace, project and data scope. **Even a one-case rerun sends the full pinned dataset**, including its held-out answers and expert grading guidance. Opik also receives the evaluated inputs and outputs, available timing and usage, grades, and the approved candidate prompt when present. A reference hidden from candidates can still be visible to the Opik workspace.

If the destination is unavailable, DASH keeps the saved jobs and waits 15 seconds before probing it again. Consecutive outages increase the interval up to one hour. One worker probes that destination when its interval expires. A run-specific conflict or pending indexing delays only the affected job. You can continue inspecting completed cases locally.

To stop publishing new evaluations to Opik and pause queued deliveries, clear **Automatically sync new evaluations to Opik** under **Developer → Run sync and trace review**. Existing published data stays at its destination. You can still review local results and Expert Log findings. Inference has its own destinations. A hosted candidate receives the task, and a hosted decision grader can receive the reference if its evidence settings include it. Review the data in the grading confirmation before sending it.

## Inspect a Pi evaluation

Open a candidate experiment and follow one case. For an instrumented Pi run, the first model span can show a tool request. Match its call reference to the tool span, then to the next model span’s input. That sequence can establish whether the lookup succeeded and whether its result reached the next model turn. Compare the final handoff with the original scores.

Shared spans can include timing, model identity, reported usage and selected outcome fields. Raw register details, local provider notes, private tool arguments and visual frame bytes stay local. Public prompts and answers may themselves identify the packet or repeat its contents. Inspect the local case for the detailed register receipt. [Diagnose a lookup](agents.md#diagnose-a-lookup)

If a subject-matter expert adds feedback in Opik, choose **Check Opik for new feedback** in the saved run. Review any resulting finding in **Expert Log**. An external feedback score can prompt a rubric revision. The original DASH grade remains available for comparison. [Review and verify a finding](results.md#review-the-expert-log)

## Publish one saved evaluation to your chosen destination

In **Run history → Opik experiments**, verify the destination and disclosure, then choose **Sync saved run to Opik**. This publishes saved data without another candidate request. If delivery was interrupted, use **Resume saved run sync** for the same run and destination. Inspect delivery status before starting a second experiment.

## Start the local service

With Docker running and Compose 2.24.4 or later, run `npm run setup:local` from `dash-desktop/`. Wait for the dashboard and API to become ready. Use `npm run opik:status` to check them. [Opik’s self-hosting guide](https://www.comet.com/docs/opik/self-host/local_deployment) · [Local Opik setup and recovery](https://github.com/niksacdev/dash/blob/main/docs/guides/local-opik.md)
