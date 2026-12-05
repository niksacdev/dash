# Evaluate an external Hermes agent

Open **Workspace → Agents** to see the agents connected to this DASH workspace. Select one version and choose **Quick compare** to try it on a single task. Select two versions of the same agent to compare their answers to that task. Choose **Dataset run** to test the selections across a saved set of cases. **Set up evaluation → Model and agent roster → Agents** offers the same selection inside a run.

## Connect an agent

1. In **Workspace → Agents**, expand **Connect an external agent**. Enter the Hermes endpoint from the owner and its session key. Local endpoints can use loopback HTTP. Remote gateways require HTTPS.
2. Choose **Discover and connect**. For a version-aware owner, use the flow's root URL. DASH lists its published releases together. Each has a readable version label and a shortened release digest.
3. Use **Refresh versions** after the owner deploys an update. Choose one or two available releases. After quitting DASH, use **Reconnect** with the owner key.
4. If your owner provides a native profile URL, such as `http://127.0.0.1:8642/p/receiving/v1`, you can connect it directly and enter an optional deployment label. To run two such deployments, the owner must keep both profiles reachable. A label on a single mutable URL cannot reopen an earlier deployment.

Connecting reads the profile’s identity and capabilities. Starting a run sends its public input and allows the remote agent to use its configured tools. For a commissioning evaluation, give the agent a test lookup that reads synthetic packet records. Keep the expected closure decision in the case reference for grading.

## Run the same task on one or two profiles

In **Quick compare**, generate the candidate prompt and success criteria, approve them, and select the profile in the **Model and agent roster**. Select one agent to establish a baseline or add a second candidate for a comparison. Choose or map the graders before starting the evaluation.

In **Dataset run**, select a snapshot and choose the profiles in the same roster. Each receives the same public case. An example prompt is “Check packet RC-17 and tell the commissioning lead whether it can close.” Put the verified expected answer in the dataset’s reference field. The agent host controls inference settings such as temperature and token limits.

## Try the commissioning example

The repository includes two Hermes profiles that use the same local model and read the same synthetic packet. The first instruction asks for a disposition and next action. The second asks the agent to compare the required checklist revision with the signed inventory and to name the missing document. Both profiles have access to the read-only packet lookup. [Run the sample agent in Docker](agent-fixtures.md#run-the-agent-in-docker)

Send both profiles the same question, “Can we close commissioning packet RC-17? Tell the shift coordinator what to do next.” Use the case reference to grade three facts. The index calls for signed revision C. The packet contains signed revision B. The coordinator should keep the packet open and request signed revision C. Compare the two answers and their lookup receipts to see what the instruction change improved.

## Grade the answer and the observed actions

Grade the disposition against the case reference. To verify how the agent reached the answer, select a saved **Agent actions in order** grader when every selected candidate advertises tool events. For the commissioning example, enter `lookup_packet` as the required action. If your own workflow requires several tools, enter one name per line in the expected order. It gives credit for completed calls in the specified order. A tool name alone cannot establish which document revision the tool returned. Grade the cited revision separately against your verified record.

## Inspect a case and compare improvements

Open the saved run in **Run history** and open the response and trace for a case. **Agent trace · Hermes** shows the remote run ID, isolated case session, trace coverage and tool actions. A tool can start and then fail. A complete trace with no tool calls establishes that Hermes observed none. An incomplete trace can confirm completed actions it captured, but a missing required action remains unscored. **Public input sent to Hermes** shows what DASH actually dispatched. The final answer can still receive its own grade when tool history is unavailable. When using a model-based judge, DASH waits for the candidates’ serving identities. If Hermes reports that either agent used the judge’s checkpoint, that judge cannot score either lane. A profile that omits its serving identity remains unverified. If the host fails after a successful lookup, the ordered-action grader can credit the observed lookup. Answer grades remain unavailable, and the run still shows the host failure.

When an agent waits for your approval or an answer, the running lane shows the Hermes run ID. Review the pending request in the owning Hermes profile and grant or decline it there. DASH continues observing that same run.

DASH saves a confirmed final answer before requesting any missing usage or trace details. If the app stops during that step, the saved case can contain the answer while the overall run shows interrupted. If an accepted run loses contact before its answer arrives, use its recorded Hermes run ID to inspect the gateway before starting another attempt. To compare an agent change, keep the public cases, references and grader versions fixed. Run the revised deployment on the same snapshot and inspect where the answer or tool grade changed. [Compare runs in history](results.md)

## Publish versions from your Hermes endpoint

The Docker example includes an optional owner-operated extension to the native Hermes capabilities response. The owner lists available releases in `dash_agent_versions` at `GET /v1/capabilities`. The catalogue carries a stable flow ID, name, description and releases, current first. Each release gives a label, its native profile name and a lowercase SHA-256 digest. An owner using a different deployment system can implement the same contract. [Version discovery contract](https://github.com/niksacdev/dash/blob/main/dash-desktop/lib/agent-versions.cts)

DASH uses the digest to form `/p/<digest>/v1` on the same origin. Before dispatch it verifies the native identity and the owner’s `dash_agent_version` capability. The owner acknowledges an accepted run with the `X-Dash-Agent-Version` header. Keep the artifact under that route immutable. Publish a new identity when its instructions, tools, model revision or behavior settings change. If the owner serves model weights under a mutable alias, tracking the actual weight revision requires the owner to pin that revision in its release. The saved trace shows the release acknowledgement and any separate serving-model identity Hermes reports. [Owner implementation](https://github.com/niksacdev/dash/blob/main/examples/hermes/owner.ts)
