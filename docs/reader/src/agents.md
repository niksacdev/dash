# Agent EvalBench

Open **Workbench → Agent EvalBench** to test a deployed agent. Choose one agent for a baseline, two versions of the same agent, or agents from two different providers. Start with one task when you want to inspect a single answer and its tool evidence. Use a dataset when you want to know how often a version gets the decision right across different cases. **Quick compare** is the model-testing workflow.

In a single-case run, enter the task and choose **Generate prompt**. Review the editable request before generating success criteria. [Prepare a task and add real-world conditions](models.md#simulate-real-world)

## Connect an agent

For the bundled Docker example, choose **Connect local Pi sample**. DASH checks the running container and uses the access key Pi created when it started. Once connected, **Agents available** shows the business purpose, provider, local or remote hosting and the available versions. Open **Endpoint address** for the deployment URL. Read each version’s description to choose one for a baseline or two for comparison. If you reopen DASH, choose **Reconnect local Pi sample** to authorize the new session. [Start the sample owner](agent-fixtures.md#run-the-agent-in-docker)

![Agents available showing the Pi commissioning reviewer, its local endpoint, and two published versions](available-agents.png)

For an agent your team hosts, use its endpoint and the key supplied by the person who deployed it.

1. In the connected agent catalogue, expand **Connect an external agent**. Choose the owner’s provider. The form starts with **Pi**. For an existing Hermes deployment choose **Hermes**. Enter the owner’s endpoint and its session key. Local endpoints can use loopback HTTP. Remote gateways require HTTPS.
2. Choose **Discover and connect**. For a version-aware owner, use the flow's root URL. DASH lists its published releases together. Each has a readable version label and a shortened release digest.
3. Use **Refresh versions** after the owner deploys an update. Choose one or two available releases. After quitting DASH, use **Reconnect** with the owner key.
4. If your owner provides a native profile URL, such as `http://127.0.0.1:8642/p/receiving/v1`, you can connect it directly and enter an optional deployment label. To run two such deployments, the owner must keep both profiles reachable. A label on a single mutable URL cannot reopen an earlier deployment.

Connecting reads the profile’s identity and capabilities. Starting a run sends its public input and allows the remote agent to use its configured tools. For a commissioning evaluation, give the agent a test lookup that reads synthetic packet records. Keep the expected closure decision in the case reference for grading.

## Run the same task on one or two profiles

For a single task in **Agent EvalBench**, enter the business objective, review the prompt and success criteria, and select the deployed profile. Select one agent to establish a baseline or add a second candidate for a comparison. Choose or map the graders before starting the evaluation.

For a dataset in **Agent EvalBench**, select a snapshot and choose the releases in the same roster. Each receives the same public case. An example prompt is “Check packet RC-17 and tell the commissioning lead whether it can close.” Put the verified expected answer in the dataset’s reference field. The agent host controls inference settings such as temperature and token limits.

## Try the commissioning example

The default Pi example publishes two agent versions that use the same local model and read the same synthetic packet. A Hermes example uses the same cases. The first instruction asks for a disposition and next action. The second asks the agent to compare the required checklist revision with the signed inventory and to name the missing document. Both profiles have access to the read-only packet lookup. [Run the sample agent in Docker](agent-fixtures.md#run-the-agent-in-docker)

Send both profiles the same question, “Can we close commissioning packet RC-17? Tell the shift coordinator what to do next.” Use the case reference to grade three facts. The index calls for signed revision C. The packet contains signed revision B. The coordinator should keep the packet open and request signed revision C. Compare the two answers and their lookup receipts to see what the instruction change improved.

## Grade the answer and the observed actions

Use separate checks for separate questions. For example, a commissioning reviewer can choose the correct disposition and still produce a payload that a downstream system cannot parse.

| Question | How to check it |
| --- | --- |
| What did the agent receive? | Inspect the saved public request for each lane. The candidate receives the case prompt. The verified disposition belongs in the held-out reference. |
| Can the next system consume its output? | Use a JSON format check for a machine-readable handoff. Inspect the actual returned text when the check fails. |
| Did the agent reach the right decision? | Use **JSON field matches reference** to compare the returned disposition with the case’s verified value. |
| Did it use the required tool? | Use **Agent actions in order** to grade the completed register lookup. Compare any public tool evidence the owner supplied with the claims in the handoff. |
| Does its explanation support the decision? | Pin an independent judge and an anchored rubric that gives credit for specific evidence. In the saved result, read the expected behavior, score and judge’s reason. |
| Did the judge give appropriate credit? | Open the case’s SME review, record an independent expected score and explain the disagreement. Select the agent or scoring rule as the improvement target. |

Grade the disposition against the case reference. To verify how the agent reached the answer, select a saved **Agent actions in order** grader when every selected candidate advertises tool events. For the commissioning example, enter `lookup_packet` as the required action. If your own workflow requires several tools, enter one name per line in the expected order. It gives credit for completed calls in the specified order. A tool name alone cannot establish which document revision the tool returned. Grade the cited revision separately against your verified record.

For a semantic handoff check, give the judge a concrete rubric. For RC-17, award one point each for naming the required signed revision C, identifying that only signed revision B was found, and telling the coordinator to obtain signed C. Divide by three for the score. Grade the HOLD decision separately with the verified field check. A judge that awards full evidence credit to “hold the packet” has missed the rubric anchors. An SME can flag precisely what it missed. Calibrate the rubric with a correct answer, a partial answer and a plausible wrong answer before relying on a trend. [Design and test a grader](graders.md)

## Inspect a case and compare improvements

Choose a run in **Run history**. Each agent lane has its own **Agent journey**. Select **Open agent journey** for more room to inspect a single case. Select a step with a click or tap, or focus the step list and use the Up and Down arrows. Home and End move to the first or last item. Tab enters the selected detail panel.

**Public request** shows the input DASH recorded for that agent. Select a model turn to inspect its serving identity, measured duration, reported tokens and any public note. Select a tool to inspect its outcome and any returned evidence the owner shared. The tool details include the recorded start and end events when available. Calls can overlap. A retry appears between its surrounding turns when timestamps also establish its order relative to the linked tools. **Position unavailable** holds observations whose place in the execution cannot be established.

**Final answer** opens the saved response. An interrupted case can show **Response status** with partial output or a missing answer. **Grader results** shows the output-format assessment, original pinned grades and subsequent saved-answer reviews. The technical identifiers at the bottom include the deployment digest, native run ID and isolated case session.

![Pi journey for commissioning packet RC-17 with the lookup selected. The register required signed revision C and returned revision B. The agent answered HOLD and passed both checks.](agent-trace-journey.png)

A completed lookup can earn tool credit even if the host later fails to return an answer. If Hermes omits model turns, the journey still shows the tool events that it reported. When using a model-based judge, DASH checks whether either candidate reports the judge’s checkpoint. A profile that omits its serving identity remains unverified.

### Follow a Pi decision

Open a saved Pi case and follow the model turns alongside the tool events. On packet RC-17, inspect the lookup for the required revision and the signed revision on file. Read the agent’s handoff, then inspect the disposition and action grades. A reviewer can see whether the lookup returned the wrong record, the agent misread it, or a judge awarded credit the handoff did not earn.

A turn can include the agent’s public note explaining which evidence it is about to look up. Compare the note with the actual tool and its result. Turn timing and usage come from the owner. A recorded thinking block shows that the provider returned one. A thinking-token count can also arrive on its own, including an explicit zero. When the final response includes a public explanation, compare its exact words with the lookup result. An absent explanation or token reading stays unavailable. The judge’s rationale belongs to its grade.

### Inspect why an agent requested a tool

In **Run history**, select the case and choose **Open agent journey**. Select a tool call and follow **Issuing model turn**. Expand **Provider reasoning** to read the text the serving model emitted on that turn. If the turn requested several tools, the passage applies to that turn as a whole. A passage marked **Saved excerpt** reached the capture limit.

For the commissioning reviewer, compare the packet the operator asked about, the packet in the actual tool request, the inventory returned to the next turn and the final disposition. If the model wrote that it needed signed revision C, check whether the lookup returned signed C and whether the final answer used that evidence. This gives a reviewer a specific instruction, tool or decision rule to change and retest against the same case.

The updated Pi Docker owner exposes this channel to authenticated evaluations. Rebuild the owner and refresh its versions before evaluating the new release. DASH keeps reported text with the local run and reads it when you expand a turn. Counts can exist even when text is unavailable. Historical runs retain the evidence saved at the time. Opik, run JSON, graders and automated Expert Log reviewers continue to use their public evidence. [Start the example owner](agent-fixtures.md) · [Pi event reference](https://docs.pi.dev/latest/json)

### What Hermes can show

The native Runs API streams tool lifecycle events. DASH matches start and completion by call identity and shows one operation when the events can be linked. A tool duration and the elapsed time between two events measure different things. When neither is available the duration stays unreported. The full release, run and session identifiers are in **Runtime and trace identifiers**. [Hermes Runs API](https://hermes-agent.nousresearch.com/docs/user-guide/features/api-server/) · [Gateway release used by the example](https://github.com/NousResearch/hermes-agent/blob/v0.23.3/gateway/platforms/api_server.py)

The commissioning owner also uses a post-tool hook. For an observed, successful lookup it can share the packet ID, the required signed revision and the signed revisions actually found, or a missing-record result. DASH checks the release, native run, session and tool call before displaying that evidence beside the answer. The additional fields stay in the local case view. Normal JSON diagnostics and Opik synchronization omit them. For owners that expose only the native event stream, a completed lookup establishes which tool ran. [Sample hook](https://github.com/niksacdev/dash/blob/main/examples/hermes/packet-register/__init__.py) · [Hermes plugin hooks](https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/)

When an agent waits for your approval or an answer, the running lane shows the Hermes run ID. Review the pending request in the owning Hermes profile and grant or decline it there. DASH continues observing that same run.

DASH saves a confirmed final answer before requesting any missing usage or trace details. If the app stops during that step, the saved case can contain the answer while the overall run shows interrupted. If an accepted run loses contact before its answer arrives, use its recorded Hermes run ID to inspect the gateway before starting another attempt. To compare an agent change, keep the public cases, references and grader versions fixed. Run the revised deployment on the same snapshot and inspect where the answer or tool grade changed. [Compare runs in history](results.md)

## Review and retest

A correct disposition with the wrong revision citation is a useful calibration case. Inspect what the lookup actually returned and what the answer cited. If the rubric required the active revision and the judge still gave full credit, record the SME’s expected score and rationale on that specific assessment. If the proposed fix is a rubric change, create a new grader version and grade the saved answers again. If it is an agent change, deploy a new revision in Hermes and run it on the same cases with the graders held fixed. The original verdict remains available beside the subsequent review. [Review a result and its evidence](results.md)

## Diagnose a lookup

In an agent journey, select the tool call. Compare the requested packet with the register’s returned packet and signed inventory. For RC-17, revision C is required and only signed B is on file. Check the saved answer for a hold decision and a request for signed C. New instrumented Pi runs can show the issuing turn and the later model input that included the tool result. Older runs may contain just the lookup outcome and returned evidence.

![Pi requested RC-17. The register returned the signed revision B checklist, and the next model turn received the result before answering HOLD.](pi-tool-evidence.png)

Use the first point where the evidence differs to guide the next evaluation. A wrong requested packet suggests testing the agent’s packet-selection instructions. A correct request with no record suggests checking the register or integration. If the correct record reached the next model turn and the agent still approved closure, test how the agent applies the revision rule. When the answer and source agree but a grader abstains, calibrate the rubric and judge before using that case to rank versions.

For latency, open each model turn and compare its duration and reported token counts across agent versions. When both versions retrieve the same record in milliseconds but spend most of the case before the lookup, test a shorter first-turn instruction or a different reasoning budget on the same cases. Track decision accuracy alongside latency to detect a faster version that misses a required document.

In the run report or case journey, **What the graders checked** shows the scope of the original scores. In the RC-18 case, the reference grader matched `disposition` to **CLOSE** and the tool grader checked for `lookup_packet`. The agent also wrote “No documents are missing.” The register marked the signed-checklist inventory complete. The `handoff` field had no content score. If the scope of that wording matters to your business, select **Re-grade saved output** and apply a rubric that defines which claims the checklist supports. A scored semantic rubric appears by name so you can inspect its exact criteria.

After a new evaluation, open **Run history → Trace review and sync → Review findings in Expert Log**. The grounding reviewer examines handoffs even when the disposition passed. A performance finding can use recorded turn timings to propose a retest. Check the serving model, agent release and pinned grader before deciding which component to change. [How to review a finding](results.md#review-the-expert-log)

Pi deployments can also publish tool-call references for other named tools. For those tools the inspector can connect model turns to the execution. The commissioning owner supplies the packet-specific arguments and register fields shown above.

## Publish versions from your Hermes endpoint

The Docker example includes an optional owner-operated extension to the native Hermes capabilities response. The owner lists available releases in `dash_agent_versions` at `GET /v1/capabilities`. The catalogue carries a stable flow ID, name, description and releases, current first. Each release gives a label, its native profile name and a lowercase SHA-256 digest. An owner using a different deployment system can implement the same contract. [Version discovery contract](https://github.com/niksacdev/dash/blob/main/dash-desktop/lib/agent-versions.cts)

DASH uses the digest to form `/p/<digest>/v1` on the same origin. Before dispatch it verifies the native identity and the owner’s `dash_agent_version` capability. The owner acknowledges an accepted run with the `X-Dash-Agent-Version` header. Keep the artifact under that route immutable. Publish a new identity when its instructions, tools, model revision or behavior settings change. If the owner serves model weights under a mutable alias, tracking the actual weight revision requires the owner to pin that revision in its release. The saved trace shows the release acknowledgement and any separate serving-model identity Hermes reports. [Owner implementation](https://github.com/niksacdev/dash/blob/main/examples/hermes/owner.ts)


If the agent returns no final answer, inspect the last recorded model turn. A reported `length` stop means generation reached a length limit. **Expert Log** records the turn and any measured usage and proposes testing one generation-budget change with the original case and deployment. Review input size and context capacity first. After approving the finding, open **Verify improvement** and select a saved follow-up. **Final answers recorded for this case** shows whether an answer returned. The baseline’s answer quality stays unscored. An improvement requires a new verified deployment, matching inputs and tool evidence, and passing pinned checks on the follow-up answer.

For a grounding finding, inspect which packet and document the lookup returned, which revision the index requires and which revisions appear as signed. An empty lookup applies to its verified request key. A separate field or tool-use score evaluates only that field or event. A conflicting SME score can prompt review of the same pinned check. When the reviewer cannot match the assertion to its subject and evidence, the review reports insufficient evidence.

New review jobs use the current reviewer version. Previously completed observations retain their original reviewer and SME decision. **Retry incomplete reviews** resumes eligible failed work. To challenge an existing observation, inspect its source and record your SME decision in **Expert Log**. A stored answer can also be reviewed through **Review saved score**.
