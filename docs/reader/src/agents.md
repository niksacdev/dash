# Evaluate an external Hermes agent

Use **Quick compare** to test a single Hermes profile on an approved task. Use **Dataset run** to compare two deployments on the same cases. The agent host owns its instructions, model, tools and permissions. Each case opens a fresh session on each selected profile.

## Connect the deployed profile

1. Open **Workspace → Local runtimes** and expand **Connect an external agent**. You can also connect a profile from the run setup.
2. Enter the **Hermes profile URL** and its **Profile key for this session**. Use the URL your agent owner provides, such as `http://127.0.0.1:8642/p/receiving/v1` for a local profile. A remote gateway requires HTTPS.
3. Enter an optional **Deployment revision**, such as `receiving-v2`. Use a different revision whenever the deployed instructions, tools or backing model change. This label comes from you. The case trace shows the serving model separately when Hermes supplies it.
4. Choose **Discover and connect**. Check the discovered profile name and its tool-event capability. Repeat with the second profile if you want a comparison. DASH retains the profile registration across restarts. Enter its key again after quitting DASH.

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
