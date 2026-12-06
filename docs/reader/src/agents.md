# Evaluate an agent’s answer and its actions

<a id="agent-evalbench"></a>
A commissioning coordinator asks whether packet RC-17 can close today. The index requires a signed revision C checklist. The inventory contains only signed revision B. A useful agent keeps the packet open, requests signed C and cites both records. An agent that guesses “hold” can get the disposition right. Its tool trace tells you whether it consulted the register.

**Agent evaluation** · [Connect a release](#connect-an-agent) · [Grade tool use](#grade-the-answer-and-the-observed-actions) · [Trace a wrong decision](#diagnose-a-lookup)

Once the host accepts a case, DASH follows its run ID. A temporary status-read failure can trigger another status check. If DASH loses contact, inspect the host run before starting another attempt.

## Connect an agent

For the bundled RC-17 case, start a single case in **Agent EvalBench**. Review the commissioning question and success criteria under **Define outcome**, select one deployed release or two versions under **Choose agents**, and select checks for the decision and the lookup under **Choose graders**. **Execute** shows the case count and selected endpoints before you start. The saved report opens on the handoff from each release. Follow **Open agent journey** to inspect the register lookup.

If a release shows **Session key required** under **Choose agents**, reconnect from its card. For the bundled Docker deployment, choose **Reconnect local Pi sample**. For another endpoint, choose **Reconnect with key** and enter the access key from its owner. Then select the served version you want to evaluate. Reconnecting preserves the current case and lane choices.

Agent EvalBench sends cases to agents deployed by their owners. The owner configures the model, instructions, tools and permissions. For a deployed agent, the endpoint also controls inference settings such as temperature. To test a sampling change, publish a version with the new setting in the agent host and compare its answers with the prior version on the same cases. Connect the running Pi example with **Connect local Pi sample**. For another deployment, obtain its endpoint and session key from its owner and use **Discover and connect**. Use HTTPS for a remote deployment. Discovery reads the agent catalogue before you spend inference tokens. [Pi agent runtime](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent) · [Nous Research’s Hermes Agent](https://github.com/NousResearch/hermes-agent) · [Run the local examples](agent-fixtures.md)

![Available Pi reviewer and its two published instruction versions](available-agents.png)

<a id="publish-versions-from-your-hermes-endpoint"></a>
Select the release you want to test. The catalogue distinguishes an owner-published deployment revision from a label you assign to an unversioned profile. When interpreting results, check which revision actually served the request and which backing model the host reported. A missing model identity limits what you can conclude about judge independence.

## Run the same task on one or two profiles

Choose one or two releases in **Agent EvalBench**. After you approve an occupational task or dataset, DASH carries those releases into **Choose graders**. You can revisit **Choose agents** to change either release. If a release needs reconnection, DASH returns to the lineup.

Use a single task to investigate a failure. For a batch, choose an occupational GDPval collection or open **Use a saved dataset** for an existing snapshot. Compare the releases on the same cases. DASH sends the same public input to each selected candidate in a separate case session. Keep reference answers and scoring guidance in the grading fields. For a release comparison, hold the model, available tools, cases and grader versions fixed where the owner allows it.

## Try the commissioning example

The Pi and Hermes examples both provide a read-only `lookup_packet` tool. Version 1 asks for a disposition and next action. Version 2 also asks for the evidence behind the decision. Compare their handoffs on three packets: one missing the required checklist, one complete, and one absent from the register. [Run the three-case experiment](agent-fixtures.md#test-three-cases)

## Grade the answer and the observed actions

| Question | Check |
| --- | --- |
| Did the agent give the right disposition? | Compare the output field with the verified case reference. |
| Did it consult the register? | Require a completed `lookup_packet` in **Agent actions in order**. Inspect the requested packet separately. |
| Did the handoff identify the missing document and explain why it matters? | Use an independent G-Eval judge with credit for the request, the index citation and the inventory citation. Check the rubric against known good and partly correct handoffs. |

Read each result on its own terms. An agent can look up the right packet and still misread the inventory. A model can also output valid JSON containing a wrong decision. [Design the grading rule](graders.md)

## Inspect a case and compare improvements

In the run report, open the case’s response and trace. Follow the model request, tool call, tool result, next model turn and final answer wherever the host recorded them. Compare the original answer with the pinned grader’s expected result and explanation.

![Case journey showing the register lookup before the commissioning decision](agent-trace-journey.png)

### Diagnose a lookup

<a id="follow-a-pi-decision"></a><a id="inspect-why-an-agent-requested-a-tool"></a>
For RC-17, inspect the packet ID in the tool request. Read the required revision and the signed revisions returned. Then check whether the subsequent model request included that result. Those observations suggest different changes to test.

| Observation | What to investigate next |
| --- | --- |
| The agent requested the wrong packet. | How it selects a packet ID from the task. |
| The register returned the right inventory, but the next model request omitted it. | How the agent passes tool results back to the model. |
| The model received the inventory and still recommended closure. | Its instruction for comparing required and signed revisions. |
| The handoff called for signed C and the judge marked it wrong. | The answer key and rubric. Regrade the saved handoff. |

![Lookup request for RC-17, the signed revision on file and delivery of the result to the next turn](pi-tool-evidence.png)

<a id="what-hermes-can-show"></a>
Instrumented Pi deployments can report model turns, tool arguments, results and linkage between them. If the owner supplies an explanation for a tool request, read it as the model’s reported account. Missing events leave gaps in the journey. Native Hermes events can establish which tool ran. The sample’s post-tool hook also reports selected register fields. For either provider, use the observed request and returned record to check an explanation. [Pi instrumentation](https://github.com/niksacdev/dash/tree/main/examples/pi) · [Hermes sample hook](https://github.com/niksacdev/dash/blob/main/examples/hermes/packet-register/__init__.py) · [Hermes plugin hooks](https://hermes-agent.nousresearch.com/docs/developer-guide/plugins)

If contact drops after dispatch, inspect the recorded run ID at the owner before trying again. DASH saves a confirmed answer before enriching it with usage and trace details. A saved case can therefore have an answer and an incomplete trace.

## Manage occupational experts

Open **Domain agents** to find the DASH specialists who help prepare evaluation cases. Search by occupation, expertise or industry. For example, search for **Buyers and Purchasing Agents** under Manufacturing, then open **Version history** to inspect its saved instructions and model. **Customize specialist** saves a new version for that occupation.

Choose **Industry settings** for shared planning settings and industry-wide roles. To review source tasks for a particular specialist, open its **Adopted guidance** and follow the source-task link.

## Review and retest

In **Expert Log**, review the finding and its cited case before approving a change. Rerun the revised agent against the same cases and graders and inspect whether the failed measure improved. Local tool details and owner-supplied notes have a different sharing scope from the public answer. [Compare versions](results.md#track-improvement-across-runs) · [Check what goes to Opik](opik.md)
