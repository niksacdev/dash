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

The current publisher sends an entire pinned dataset version in one atomic update. Its local input budget is 500 cases and 32 MiB of source data and saved run records. The case limit applies to the full source snapshot even when a run selects one of its cases. Above either limit, DASH shows the reason in the run and keeps the scores, traces and expert review available on the device. To share a smaller evaluation through Opik, import a smaller snapshot and run it. Existing local results retain their original case identities. When reusing a dataset on a shared Opik destination, DASH reads up to 500 cases and 64 MiB of native case data to verify the immutable version. The native representation contains both the source row and its searchable fields. A larger existing version requires a smaller dataset family for publication.

## Start the local service

With Docker running and Compose 2.24.4 or later, run `npm run setup:local` from `dash-desktop/`. Wait for the dashboard and API to become ready. Use `npm run opik:status` to check them. [Opik’s self-hosting guide](https://www.comet.com/docs/opik/self-host/local_deployment) · [Local Opik setup and recovery](https://github.com/niksacdev/dash/blob/main/docs/guides/local-opik.md)

## Find a slow or failed DASH operation

Open **Developer → Application monitoring** and select **Refresh monitoring**. If an answer arrived but the report is delayed, compare inference, grading and publication with **Save case record**. This operation counts writes of dispatch progress, answers and later case updates. A matched agent answer completes inference when DASH saves it, even if optional usage or trace reads fail afterward. An operation can complete successfully and still give the candidate a failing business grade. The session counts start again when DASH restarts. **Open log folder** opens the logs directory inside the local DASH profile. While the log is opening, session counts are available. Select **Refresh monitoring** to see when disk logging is active. The current file is `operations.log`, with one rotated `operations.old.log` at approximately 1 MiB each. Keep the run report for the original answer, grade and evaluation trace.

For central monitoring, point `DASH_OTLP_ENDPOINT` at an OpenTelemetry Collector base URL before starting DASH. For example, use `http://127.0.0.1:4318` for a local collector. Remote endpoints require HTTPS. DASH sends application logs, spans and metrics through OTLP/HTTP. Leaving the variable unset keeps application monitoring local. The collector can forward different signals to multiple destinations and controls retention and access for exported telemetry. [OpenTelemetry Collector configuration](https://opentelemetry.io/docs/collector/configuration/)

| Destination | Collector route |
| --- | --- |
| Seq | Send logs and spans through an HTTP/protobuf or gRPC exporter. For Seq HTTP use its `/ingest/otlp` base and configure its API key on the collector. The collector translates DASH’s OTLP/HTTP JSON into the encoding Seq accepts. [Seq OTLP ingestion](https://datalust.co/docs/ingestion-with-opentelemetry) |
| Grafana Cloud | Use the OTLP endpoint and credentials for the Grafana stack on the collector. Route logs, traces and metrics through that exporter. [Grafana Cloud OTLP](https://grafana.com/docs/grafana-cloud/send-data/otlp/send-data-otlp/) |
| Application Insights | Use the Collector Contrib Azure Monitor exporter and supply its Application Insights connection string at the collector. This exporter documents beta support for all three signals. [Azure Monitor exporter](https://github.com/open-telemetry/opentelemetry-collector-contrib/blob/main/exporter/azuremonitorexporter/README.md) |
