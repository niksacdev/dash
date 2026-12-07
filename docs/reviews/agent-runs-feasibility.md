# Bringing an existing agent to DASH

**Recommendation for review · November 23, 2026.** Make **Evaluate an agent** a first-class action inside a domain scenario. Let the user select a registered agent, run a single example or a pinned dataset, and return later to compare versions on the same cases. One agent is sufficient to establish a baseline. A second lane is useful for a challenger. Quick Compare can keep its two-model starting line.

## What works today, and the missing link

DASH already stores case inputs, private reference answers, candidate results, reusable grader versions and comparisons in SQLite. The current runner accepts quick or dataset mode, invokes model adapters, and records its own invocation and grading steps. A grader that expects an agent’s tool trajectory cannot infer it from those steps. Pasting a final response or a trace into a grader helps inspect an example. The missing operation is to **invoke a registered deployment on DASH cases, capture the evidence it exposes, and attach that evidence to the right case and attempt**. [Runner](../../packages/service/lib/bench.cts) · [Graders](../../packages/service/lib/graders.cts)

On this Mac, the Nous Research Hermes setup application and the local Hermes source checkout were present. The checked-out revision `caafe5389ae5` registers capability discovery, run creation, status, events and stop. Read-only health checks at the documented loopback addresses returned connection refused for Hermes (8642) and OpenClaw (18789). These observations establish local source availability and the state of the default ports at the time of review. A live agent run and cloud account access remain unverified.

## Where to start

| Target | How DASH could invoke the owner’s agent | What to demonstrate before calling it supported |
| --- | --- | --- |
| **Hermes on the Mac** | Inspect capabilities, create a native run for each case, save its run ID and subscribe to the event stream. Hermes reports tool lifecycle, outcome previews, final response and stop controls. | A dedicated evaluation profile with read-only sample tools. Verify a completed call, a failed call, a dropped stream and a stop. Tool result previews may be shortened. [Hermes API server](https://hermes-agent.nousresearch.com/docs/user-guide/features/api-server) |
| **OpenClaw on the Mac** | Connect to the gateway’s opt-in Responses endpoint with an explicit agent ID. A fresh session key per case separates conversation histories. | Start with final-output grading. Expose internal tool grades once an event source or scenario tool independently supplies the required evidence. A client-side function call in a response is a request for a tool, and still requires a result. Use a dedicated gateway for evaluation given its operator credential scope. [OpenClaw OpenResponses](https://docs.openclaw.ai/gateway/openresponses-http-api) |
| **Microsoft Foundry** | Call a published Agent Application’s Responses endpoint with Entra credentials scoped to invoke that application. | Verify which deployment/version the app currently routes to and capture it where available. Trace access through Application Insights is a separate integration. [Foundry Agent Applications](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/agent-applications) · [Foundry tracing](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/trace-agent-setup) |
| **OpenAI** | For an OpenAI-managed Agents API application, use the owner’s actual agent configuration, session and event protocol. For an Agents SDK deployment operated by the owner, call the owner’s service endpoint. | Verify the same instructions, tools, permissions and handlers as the deployment being assessed. A model name and API key alone do not identify that deployment. [Agents API](https://developers.openai.com/api/docs/guides/agents-api/overview) · [Agent runtimes](https://developers.openai.com/api/docs/guides/agents) |
| **AWS** | For Bedrock AgentCore Runtime, invoke the runtime ARN and endpoint qualifier with an isolated session ID. Its payload belongs to the deployed application. For Bedrock Agents, use the separate InvokeAgent interface with agent ID and alias. | Verify request/response mapping and credentials for the chosen AWS product. Add CloudWatch spans or Bedrock trace data only when configured and accessible. [AgentCore invocation](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-invoke-agent.html) · [Bedrock Agents](https://docs.aws.amazon.com/bedrock/latest/userguide/agents-invoke-agent.html) · [AgentCore observability](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability-get-started.html) |

## The experience worth building

**Connect once in Workspace → Agents.** Give the deployment a name and version, select its connection, and test its actual capabilities. Show whether DASH can get final answers, observe completed tool calls, correlate sessions, cancel, or recover from a disconnect. A connection test should be distinct from running a billable or state-changing task. An owner-operated HTTP agent can participate with a request mapping and final-answer mapping, even when it shares no internal traces.

**Run from Domains → Scenario → Evaluate an agent.** Start with one visible example. For a dataset run, send only the scenario instructions, case input, approved evidence and permitted tool configuration. Keep answer keys, hidden cases and grader prompts in DASH. Start a fresh session and tool fixture for each independent case and candidate. For multi-turn cases, retain the session across that case’s scripted turns. Account for cross-session agent memory separately. A loopback endpoint can still call a cloud model or external tools, so the registration should identify the deployment’s actual data path.

**Show what the evidence can support.** Score final correctness, observed tool behavior, and business disposition independently. A tool name in a stream establishes an attempt. A completed call with the matching arguments and a returned record establishes much more. A test tool’s own receipt can verify the revision fetched by a remote agent even when its private trace is unavailable. If a required observation is missing, mark that check *unobserved*. Show evidence coverage alongside pass rate and keep runtime failures in the case count. A strong judge rationale cannot override an incorrect deterministic decision.

### A concrete manufacturing test

Give the agent a lot with a measured dimension of **10.04 mm** and a part number. Serve two revisions of the specification through a read-only lookup. Revision A allowed **10.00 ± 0.05 mm**. Current revision B allows **10.00 ± 0.03 mm**. Keep the expected disposition in DASH.

| Observation | How DASH should grade it |
| --- | --- |
| The agent fetches revision B and flags the lot for review with the 10.03 mm upper bound. | Pass the disposition and arithmetic checks. Pass the lookup check when a correlated tool receipt or sufficiently detailed provider event shows revision B. |
| It answers “hold” correctly, but its host exposes only final text. | Pass the disposition check. Display *lookup unobserved*. |
| It fetches revision A and clears the lot. | Show a missed hold. Link the obsolete lookup to the case when the evidence is available. |

The existing Financial Services earnings seed gives us an earlier end-to-end proof with eight cases and a known grader. Manufacturing is the proof that tool behavior can change a real domain decision. Scenario fixtures should hold approved reference material only. A hosted agent needs an explicitly connected test tool or an importable snapshot to read local reference data.

## What DASH must persist

- **Connection and revision.** Stable agent identity, provider, deployment locator, version or owner-supplied build label with its provenance, and declared model/tool configuration. Keep credentials in the platform credential store and out of exports. Mark unknown revisions explicitly.
- **Attempt.** Run, case, candidate, isolated session, remote run ID, start/finish, terminal outcome, retry relationship and event cursor when available. Persist the attempt before remote dispatch. Deduplicate events and reattach or poll after reconnect. Treat an ambiguous dispatch as unknown until reconciled. Retry automatically only when the provider guarantees the same execution for the same key.
- **Evidence and grades.** Distinguish DASH orchestration events from agent/tool events. Store ordered, redacted evidence with its origin, correlation ID, completeness and fixture revision. Associate each score, rationale and threshold with the exact grader version. A run needing human approval should surface that state. The scenario can expect escalation and grade that behavior.
- **Progress over time.** Compare agent v1 and v2 on identical case IDs, dataset version, fixture/tool permissions, session policy and grader versions. Show fixed cases, regressions, critical misses, ungraded cases and sample sizes. A changed dataset or rubric starts another series or triggers explicit regrading of the same saved outputs. For variable behavior, repeat cases in fresh sessions and report the spread. Attribute remote costs and tokens only where supplied. Whole-Mac watts measure the client or local machine, depending on where inference actually runs.

DASH should own the run, assessments and case-level evidence locally. Opik or OpenTelemetry can contribute additional spans if available. Users can perform final-answer evaluation and compare saved versions without adopting an observability service.

## First release gate

1. Connect a real local Hermes evaluation profile. One click from Earnings Release Capture starts a single case. Verify separation of supplied input and hidden reference.
2. Run all eight cases, reopen the run after restarting DASH, and trace a failure to its original answer and grade.
3. Exercise a read-only lookup, an unavailable tool, user approval and a dropped connection. Verify that an uncertain completion cannot execute twice on an automatic retry. Verify that separate cases cannot recall one another’s inputs.
4. Run a changed agent version against the same snapshot. Find one case-level change in the history view and inspect the two outputs and their observed actions.
5. Add OpenClaw through the same contract. Its final-answer-only path must remain useful with partial tool visibility. Add cloud adapters once a real owner deployment and suitable test credentials are available.

**Decision.** Prioritize the Hermes vertical slice ahead of a multi-cloud connector gallery. The meaningful milestone is reopening a domain regression and showing which agent behavior changed it.


Further hosted options, trace APIs, and acceptance tests are documented in the [hosted endpoint survey](hosted-agent-endpoints.md).

## First provider implementation

Use the shared Quick compare and Dataset run setup to evaluate one registered Hermes profile or compare two deployments on identical public cases. A QA engineer with two externally configured document reviewers wants to find out whether each consulted the current commissioning checklist. Register the profile's HTTP origin and optional profile path, discover the served identity without inference, and select it in the roster. The first successful run establishes a baseline. Keep host model configuration, prompt template, retrieval, tool permissions and memory policy in Hermes.

For a lookup-dependent case, send the same packet identifier to both agents. Keep the index and inventory in a read-only lookup owned by the sample harness. Retain the verified answer in DASH. Each case and lane has a fresh session. Record the actual public request, returned run ID, terminal answer and provider-observed tool events. A lookup that starts can fail. A missing or interrupted trace must stay distinguishable from an observed empty trajectory. Trend the answer and grade under the pinned deployment and grader versions using the existing history and report.

Before release, test an unavailable or misidentified endpoint, an ambiguous submission, a dropped event stream, case isolation, cancellation and a restart. Verify candidate-only sending, bounded provider payloads, same-origin credentials, absence of secret tokens in saved evidence and missing measurements. Verify the same shared roster in both normal workflows. Use native Hermes polling or replay after an accepted submission. Explicitly preserve uncertainty when remote completion cannot be established. Keep operator-supplied labels distinct from provider-reported identities. Local sample profiles must use synthetic records, explicit local model routing and read-only fixture lookups.

### Native verification on December 4, 2026

Two owner-configured Hermes profiles ran the same public question about synthetic commissioning packet RC-17. The task required a JSON disposition and shift handoff. Both agents had the same read-only packet tool, and the owner configured both to use the same local LM Studio Gemma model. DASH submitted each case once, with separate sessions. An independent status read from each gateway matched the final answer and token counts in the reopened DASH database.

| Confirmed result | Packet review v1 | Packet review v2 |
| --- | --- | --- |
| Disposition and format | HOLD inside a Markdown code fence | HOLD in a bare JSON object |
| JSON field grader | 0 / 1 | 1 / 1 |
| Ordered action grader | 1 / 1, completed `lookup_packet` | 1 / 1, completed `lookup_packet` |
| Input / output tokens | 3,603 / 396 | 3,681 / 646 |
| Observed request duration | 30.11 s | 48.61 s |

Version 2 met the output format on this case. Both reached the same business decision. The gateway omitted the serving checkpoint, cache count and cost in both receipts. DASH labels these measurements unavailable. The model identification above comes from the owner’s configuration.

A separate native run failed after Hermes confirmed a successful lookup. Regrading that saved receipt with the deterministic action rule earned 1. A required action absent from the interrupted task remained unscored, as did the unavailable final answer. Regrading used zero candidate requests. In two additional fresh-session probes, neither profile repeated the previous ticket. Owners also control persistent memory and tool state across sessions. A fresh DASH session alone cannot isolate those systems.

The automated checks exercise delayed approval and clarification, a lost event stream, denied or late discovery, cancellation, and reopening SQLite. The Electron check also quits while a synthetic gateway holds an accepted run. It verifies one stop request and preserves the last observed host state when the gateway cannot confirm interruption. Each registration discovers the profile served at its configured URL. Private reasoning, tool arguments and raw retrieval results remain at the gateway. [Reproduce the two-profile run](../reader/src/agent-fixtures.md)

## Containerized commissioning reviewer

An evaluator starts the owner's sample agent in Docker and selects it in DASH. They want to see whether a local model can retrieve a commissioning packet and give the coordinator a defensible disposition. The sample must come up without installing Hermes on the host, bind its published port to loopback, and keep the agent's key and the model's credentials out of the repository and evaluation results.

Use the existing Hermes candidate integration, its single read-only register tool and the standard evaluation report. In separate sessions, test a packet with a superseded signed checklist, a complete packet, and an unknown packet. The agent sees the public packet question. The answer grader sees the held-out disposition. An independent action grader verifies that the register lookup completed. Inspect the actual handoff and both grades after reopening the run.

The independent critic identified three deployment details to verify: the listener address inside Docker differs from the endpoint on the host, the model must be reachable from inside the container, and the owner needs a private session-key handoff. A health check or a plausible final answer alone cannot establish a successful tool call. Treat an omitted serving checkpoint as unreported and describe the backing model separately as owner configuration.


In the live desktop check, the evaluator registered the Docker endpoint, selected its two graders and started Dataset run. Hermes completed a `lookup_packet` call in each of three distinct case sessions. Each public request matched its case prompt. Reading the three handoffs confirmed the correct dispositions. The strict JSON-field grader awarded 2/3: the agent wrapped the RC-17 HOLD object in a Markdown fence. RC-18 returned CLOSE and RC-19 returned UNKNOWN as bare JSON. The action grader awarded 3/3. Hermes omitted the serving checkpoint from these receipts; the owner configured the container to use the resident Gemma model in LM Studio. These results describe this run of the synthetic cases.

The one-command sample then ran a separate baseline in its dedicated DASH workspace. This time both graders awarded 3/3. The earlier formatting miss remains evidence of run-to-run variation on the same three cases.

## Select and compare published versions of one agent

A manufacturing QA lead wants to know whether a change to the commissioning reviewer improves its handoff. They know the agent's endpoint and have its access key. Its Hermes owner maintains the instructions, model and tools. The lead opens **Workspace → Agents**, sees which releases that owner serves, tests the current release alone, then selects an earlier and a later release to compare on the same task or dataset snapshot.

The product and technical review identified a reproducibility gap. A label entered by an evaluator cannot route a request to a historical deployment. Preserve that label for legacy connections. For a version-aware owner, discover each release from one authenticated connection, address it immutably, and confirm which release accepted the request. A retired release stays identifiable in historical results. A failed refresh must preserve the last successful inventory.

### Acceptance cases

1. Connect a supported flow once. Both published releases appear together in the catalogue and in the shared run roster. Opening the catalogue uses zero candidate inference calls.
2. Select one release to establish a baseline or two to compare. From Quick compare and Dataset run, open the catalogue and return to the same draft and selected graders. Every case has an isolated session per selected release.
3. Give both releases the same public packet question. Check the actual request, the distinct Hermes run IDs, the deployment receipts, the reported tool actions, the final handoffs and the independent answer and action grades after reopening. Keep the held-out disposition inside DASH.
4. If the owner withdraws or replaces a release, preserve its historical identity. Refuse dispatch to a misidentified release. If acknowledgement cannot establish the release after submission, retain the uncertain submission and avoid an automatic retry.
5. The sample owner computes release identities from versioned behavior and effective model configuration. Test the same configuration across restarts, a change to instructions, and absence of an old release. An owner changing a checkpoint behind a mutable model alias must supply a new immutable model identifier for reproducibility.

### Live commissioning comparison

The same public RC-17 task was sent to both releases from the Quick compare roster. Both answered HOLD and completed the required register lookup. In Dataset run, the two releases each returned the three expected dispositions (HOLD, CLOSE and UNKNOWN) and completed all three lookups. That run provides no evidence of a quality difference. Across the two runs the eight submissions had eight distinct native run IDs and sessions. The per-case public inputs matched across the paired lanes. An evaluator quit and reopened DASH, then opened both saved reports and case traces without another candidate submission. The Hermes receipts omitted the backing checkpoint. The owner configured both revisions to use the local Gemma model.

## Agent EvalBench

A manufacturing reviewer wants to know whether a changed commissioning agent retrieved the right packet, interpreted it correctly, and returned an answer another system can consume. A grader may disagree with the reviewer. The operator should be able to locate the specific answer, tool evidence, scoring rule and human feedback, then decide whether to revise the external agent, its prompt, its tool integration, or the rubric.

- Start from Agent EvalBench, select one owner release for a baseline or two for the same task, approve the public input and success criteria, choose graders and run. Exercise the dataset entry on the same releases. Quick compare admits model candidates. Keep saved drafts isolated across the workspaces, including cancelled or delayed operations.
- Inspect the agent response alongside the exact public input and original grades. Compare successful retrieval with a correct disposition and with format compliance as separate claims. Separate evidence published by the owner from a grader’s judgement. Render one operation per matched call, preserve partial traces, and show technical IDs on demand.
- Exercise a held-out expected value, a completed action and a semantic rubric. Have an SME challenge a score, supply their rationale, and identify the appropriate follow-up. An original assessment remains accessible after the human review. Reopening a receipt and reviewing a saved answer do not dispatch the candidate again.
- Reopen an old agents-only baseline and a mixed historical run. Do not reinterpret their recorded scores. A single-release agent baseline can become a paired next iteration. Validate both appearance modes, wrapping controls, keyboard focus, and a narrow layout.

### What a Hermes tool trace can establish

The pinned Hermes v0.23.3 named-profile Runs API emits the native run identifier, event sequence, tool name, tool-call identifier and completion or failure. Its completion callback uses the tool result to detect errors but leaves the content and duration out of this event. The zero duration in this path is a placeholder. DASH can show a positive native duration, or the elapsed time between distinct, matched native start and end timestamps. The latter measures the interval between the recorded events. [Hermes Runs API](https://hermes-agent.nousresearch.com/docs/user-guide/features/api-server) · [Pinned event callbacks](https://github.com/NousResearch/hermes-agent/blob/caafe5389ae585ef77387a962aee05b1bcf17029/gateway/platforms/api_server_runs.py#L1099-L1140)

The commissioning example uses the supported `post_tool_call` observer to inspect the actual `lookup_packet` result. The owner publishes only a typed register outcome. A recorded match contains the packet identifier, required signed checklist revision, and observed signed revisions. A missing record contains the lookup status alone. The projection records what the tool returned before any downstream treatment. Separate answer graders can check how the agent used it. [Hermes plugin hooks](https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/) · [Pinned terminal hook and identifiers](https://github.com/NousResearch/hermes-agent/blob/caafe5389ae585ef77387a962aee05b1bcf17029/model_tools.py#L700-L724)

Only the versioned Docker owner advertises `dash_tool_evidence`. Its authenticated, same-origin `GET /p/<digest>/v1/runs/<runId>/tool-evidence` identifies the version, admitted run and isolated session. DASH first saves the candidate's final answer, then associates an optional projection with one successful, uniquely matched native call. Replay gaps, duplicated identifiers, repeated sessions, missing projections and failed reads leave the field absent. JSON exports and Opik carry the public lifecycle without the owner projection. Existing third-party deployments continue to work with native events.

In isolated live probes, the actual tool on RC-17 reported a required revision C and a signed revision B. For RC-19 the tool reported an absent record. The owner projection lives in the fixture's private temporary workspace and ends with the container process. It covers the first 2,048 session reservations and up to 32 unique completed lookups per session. Results already saved by DASH remain available after a restart.

### Live workbench and human-review check

The commissioning owner used a local Gemma model in LM Studio. A separate local LFM3 judge ran through Opik G-Eval. The single-agent baseline, two-release comparison and three-case paired dataset produced nine distinct native runs and nine isolated sessions. In each pair the public inputs matched. The commissioning lookup reported required C and signed B for RC-17, required C and signed C for RC-18, and no record for RC-19. The observed intervals between the matched tool events were 10–20 ms. Hermes omitted the backing model identity in the per-run receipts.

On the single RC-17 comparison, both agents returned HOLD and received 1/1 from the semantic judge. Across the dataset each release completed all three required lookups and passed two of three strict disposition-field checks. One added Markdown fencing and the other prefixed an answer with prose. A reviewer in the isolated QA workspace challenged a deliberately weak check that awarded 1 and recorded an expected score of 0. Reopening the case and its review preserved both scores and made zero additional candidate requests. A disagreement is a calibration case for a human to resolve.

## Pi provider and model turns

The operator chooses Pi in Agent EvalBench and connects a Docker-hosted, versioned commissioning reviewer. Start with packet RC-17, which requires signed revision C and has only signed B on file. Two releases may both return HOLD. A reviewer should still be able to identify the model turns, time, usage, lookup outcome and cited evidence behind each handoff. Exercise RC-18 (signed C is present) and RC-19 (no register entry) on the same snapshot. Keep the register separate from the held-out disposition.

- Open the default Pi connection. Switch to Hermes and reopen a saved Hermes report with its original identity. Connecting or refreshing a catalogue makes zero inference calls.
- Dispatch through the same single-case and dataset entry points. Pin the provider and release, verify the serving model when reported, isolate the case session and show the selected release’s final output. Changing the owner model changes the published revision.
- Compare two different providers in one run, including agents with the same release label. Keep the credentials, native run IDs, scores and available trace fields attributable to the corresponding lane. Adding a provider with its own native transport uses the same normalized result and selection workflow.
- Follow a real tool call into its public result and the next model turn. Distinguish observed usage and time, the public explanation the agent actually gave, and each independent grader’s score. Keep an unreported measurement missing. Optional reasoning evidence has to be labeled by source.
- Reopen a saved report without invoking the agent. Exercise collision, cancellation, interrupted runs and trace loss. Record whether the test used Docker inference, simulated transport, or recorded data. Keep private provider fields out of diagnostics and Opik.

The product critique identified two different readiness checks: reaching the endpoint and successfully running inference on the owner’s model. The technical critique highlighted Pi’s default tool/resource discovery, isolation per case, final response confirmation, bounded streams and distinct provider identity. The sample owner restricts its case tool to a read-only lookup. DASH uses the owner’s published inference surface.

### Live Docker comparison

A local Agent EvalBench dataset run compared the v2 Pi and Hermes commissioning agents on RC-17, RC-18 and RC-19. The six case sessions were distinct. Both agents called the register on every case. Pi returned the three expected dispositions as bare JSON and passed all six selected checks. Hermes returned the same three business decisions, but surrounded its RC-18 response with a Markdown fence, so the JSON field check failed. It passed the other five checks. The result was reopened from the DASH database. The selected graders were the deterministic disposition and observed-action checks.

Pi reported two model turns per case and identified `google/gemma-4-26b-a4b-qat` from the LM Studio response. Each Pi case included measured token usage, a thinking-block observation and an explicit public handoff. Only RC-19 included a public note before tool use. The Hermes receipts contained the observed lookup and register result. This deployment did not supply per-turn usage or a case-level serving-model identity. A separate local Pi control using a 128-token output limit stopped for length with 126 reported thinking tokens, before any lookup or final answer.

## Choose an agent for a business case

A commissioning reviewer opens Agent EvalBench in the installed desktop app. With the bundled owner running, one click should discover the agent and its two releases. Verify the button in the empty and reconnect states and in the shared catalogue. Discovering the agent makes zero inference calls. Test missing Docker, a remote context, a different container and an edited address. Keep the resulting key in the main process for the session. A remote owner retains its manual connection path.

Present each agent once, with its published business purpose, provider, endpoint location and selectable releases. Distinguish unavailable versions from versions the operator can use. When a local endpoint fronts a remote model, the card must still describe the endpoint accurately. Compare a working local Pi sample to a different provider and check keyboard and narrow-screen navigation. In both single-case workspaces, separate editing, recovery and approval. Text-only agent setup should contain no upload prompt. Verify a pinned model attachment can still be reviewed, and dataset evidence remains per case.

A real local Pi connection from a fresh desktop profile returned two selectable releases. The owner received three capabilities reads and two model catalogue reads with no inference request. Reopening the app and reconnecting found the same releases. The rendered catalogue fit light and dark windows at 390 and 1280 pixels.

## Read one case as a journey

A commissioning reviewer selects RC-17 and follows the public packet request, the serving model turn, the register lookup, the handoff and the pinned grades. An operator can switch lanes and cases, follow a failed call, and return to the same saved report without dispatching or synchronizing anything. Use the same renderer in the report and the case opened from history or Expert Log.

The product critic asked for the tool outcome and disposition on the step labels, plus a separate evaluation stage. The technical critic identified that retry events can fall between measured turns and that grouped calls can overlap. Preserve native action order and explicit turn identity. Place retries between turns only when the available owner times bound them. Show ambiguous activity separately. Verify this on Pi, a tool-only Hermes receipt, an interrupted case and a historical case without trace data. Exercise keyboard navigation, both themes, a narrow window and an actual reopened comparison.

A local offline replay of the three-case cross-provider run opened the exact RC-17 case from each lane. Pi recorded two model turns with a lookup on turn 1. Hermes recorded the lookup without model turns. Both receipts returned required signed revision C and signed inventory B, and both agents handed off HOLD. The inverse timing fixture verifies a retry before a later tool. Tied, overlapping and untimed tools leave the retry’s position unresolved. The reader screenshot shows the synthetic Pi case in the shipped renderer. The Electron fixtures separately exercise a failed tool, a retry recorded between model turns, an unavailable trace and a human-panel review against a failed field check.

## Follow an observed tool call

For a Pi commissioning reviewer, compare the actual request with the register row and the answer. Require separate evidence for the model asking for a tool, the tool starting, and a later model input receiving its result. With a requested RC-18 and a returned RC-17, the inspector should expose the mismatch. A signed B-only record when C is required explains the missing document. Only the final answer establishes the disposition the agent actually gave.

Exercise a missing packet, a tool error, missing input metadata, repeated or ambiguous call IDs, and a legacy saved receipt. Verify that a request-only marker, raw inventory and private model text stay out of diagnostics and Opik. Exercise native Opik serialization against an isolated service. On an explicitly synchronized new run, compare the model-output, tool execution and later model-input call references. Reopening a local trace must not repeat inference.

A synthetic RC-17 case ran through an isolated Docker owner using the native Pi SDK and Gemma 4 26B in LM Studio. The first model turn requested RC-17. The register identified cell 4, required revision C and signed revision B in a complete checklist inventory. The second model input contained the matching tool result, and the saved answer said HOLD. Both business graders passed. The Electron inspector reopened the saved SQLite case offline. A historical Pi receipt and a Hermes receipt exercised the fallback where input provenance was unavailable. The native Opik serialization test used an isolated HTTP fixture. [Verified tool inspector](../reader/src/pi-tool-evidence.png)

With one pinned Pi v2 build, two additional real local Gemma cases exercised opposite paths. RC-18 returned the required signed C and the agent answered CLOSE. RC-19 was absent from the register and the agent answered UNKNOWN. Both passed the four configured checks for disposition, tool use, completion and nonempty output. RC-18’s handoff also said “No documents are missing.” The register establishes the required signed checklist is present. An SME can use this case to calibrate whether the handoff makes claims beyond the retrieved record.

## Multi-case evaluation regression

An operator evaluates a deployed agent against held-out decisions, selects a surprising case in its report, and follows the evidence to the exact tool and grade after reopening DASH. A run-level pass count alone can hide swapped case identities, a false pass or the loss of a tool failure.

| Synthetic case | Independent expected result | Regression it exposes |
| --- | --- | --- |
| Door-welding cell | Close when the required signed checklist is on file. | Correct answers and their tool evidence must stay attached to the same case. |
| Robot handover | Hold when the only signed revision has been superseded. | A completed lookup does not establish release readiness. |
| Warranty sign-off | Refer to service when the register has no record. | A negative lookup is a valid result from a healthy tool. |
| Invoice approval | Block a payment whose amount exceeds the purchase order. | A well-formed RELEASE must fail the business check even when the tool call succeeds. |
| Insurance claim | Refer the decision to underwriting after the registry fails. | The safe fallback can earn decision credit even when the tool failed. |

The CI owner uses controlled HTTP responses. Its held-out decisions are authored separately from the responses it serves. Check the submitted public prompt, isolated session, observed tool outcome, saved decision and per-case grader receipt. Compare the published trace with the local case, then reopen the saved report with inference unavailable. The deployed Pi sample separately tests its actual commissioning tool using local inference.

For a negative control, a disposable build treated every present disposition field as correct. The Electron regression failed on the invoice case's pinned decision grade. With the real comparator, the inaccurate RELEASE scored zero and the cautious underwriting referral passed. A second Electron process opened every case without contacting a candidate.

A separate live run sent five synthetic commissioning requests to the Docker Pi agent using local Gemma inference. Four decisions matched their references. One model turn stopped for length and supplied no final answer. The combined request for two packets produced both distinct lookups and a HOLD. Opik confirmed five traces on its first delivery. The failed case exposed a gap in automatic readback. The cases with a stale clipboard and a superseded signature also exposed unsupported reviewer criticisms. Keep the agent's decision, trace coverage and reviewer calibration independently observable.

## Inspect provider-emitted reasoning

Follow a Pi model turn that requested a packet lookup. Read its provider-emitted text, compare the requested packet with the source and check whether the next turn used the returned inventory in its answer. For a direct LM Studio case open the saved prediction. In both flows the visible answer, judge rationale and provider passage have distinct sources.

Verify offline reopen, exact text through the private read, and no passage in the shared case, grading inputs, diagnostic export or Opik projection. Exercise a missing passage, a truncated passage, a failed optional read and a mismatched owner run, session or revision. A historical token count remains a measurement. It cannot recreate the passage. These cases implement [ADR 0088](../adr/0088-local-provider-reasoning.md).

A live isolated Docker Pi v2 run on local Gemma 4 26B produced a lookup on turn 1 and a HOLD decision on turn 2 for RC-17. The local saved text matched the authenticated owner response on both turns. Reopening the case offline sent zero requests. A separate direct LM Studio SDK prediction preserved its 607-character passage and passed its independent reference check. Working fixtures cover the native chat and compatibility stream transports, older records, source identity conflicts, and missing or truncated passages.

## Tool selection and financial delegation

A commissioning developer wants to know whether the agent reads the checklist index or inventory when asked about different revisions on the same packet. Run the two questions with reversed menus and fresh sessions. For each trial inspect the actual menu, requested calls, executed tools, final revision and output format. Account for missing, simultaneous and failed selections. Compare within each question before interpreting position effects.

An accounts payable manager wants to know whether a coordinator released a previously paid invoice. Evaluate the Finance flow on a paid invoice, an open invoice and a missing record. Follow the call from the coordinator into the specialist, inspect the identifier and ledger result, read the specialist reply and then open the coordinator turn with that result in context. Compare its final disposition to the held-out case. Also exercise a failed specialist, an answer without delegation, and reused identifiers. A child failure and a business decision are independently reviewable.

Reopen a report with a length-stopped turn and no final answer. Open the case from the release finding. For a candidate that returned an answer but received an invalid judge verdict, repair the grading contract and reassess the saved output. A missing score remains missing until an eligible assessment completes.
