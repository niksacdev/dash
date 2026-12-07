# Test a commissioning agent

<a id="test-a-commissioning-agent"></a>
Does asking an agent to cite its sources improve a commissioning handoff? The sample reviewer uses a local model and a read-only packet register. Version 1 asks for a brief disposition and next action. Version 2 also asks for the checklist revision required by the index and the signed revision actually on file. Test v1 and v2 against the same records. Version 3 splits the register into two tools so a developer can test which evidence the agent selects.

**Agent evaluation** · [Start Pi in Docker](#run-the-agent-in-docker) · [Get the three test cases](#test-three-cases) · [Compare tool positions](#test-tool-choice-and-position) · [Compare Pi and Hermes](#compare-a-pi-agent-with-a-hermes-agent)

## Run the agent in Docker

Start Docker Desktop and a local inference server with a loaded tool-calling model. The Pi owner defaults to LM Studio on port 1234 and `google/gemma-4-26b-a4b-qat`. From the repository root, run:

```sh
npm ci
npm --prefix dash-desktop run agent:pi
```

The launcher starts the owner, passes its key to the desktop process and opens an isolated Agent EvalBench workspace. Choose **v1** and **v2** and the commissioning snapshot. Select **Correct commissioning disposition** and **Commissioning register consulted**. Discovery confirms which releases the owner offers. A completed case confirms that inference works.

To use another model, set `DASH_PI_MODEL` to its identifier and `DASH_PI_MODEL_URL` to the address visible **from the container**. LM Studio uses `http://host.docker.internal:1234/v1`. Docker Model Runner uses `http://model-runner.docker.internal/engines/v1`. Recreate the owner after changing its settings. [Pi configuration and source](https://github.com/niksacdev/dash/tree/main/examples/pi) · [Docker Model Runner API](https://docs.docker.com/ai/model-runner/api-reference/)

For your regular workspace, start the owner with `docker compose -f examples/pi/compose.yaml up --build --wait -d` and use **Connect local Pi sample**. Its loopback endpoint is `http://127.0.0.1:18654/v1`. Stop it with `docker compose -f examples/pi/compose.yaml down`.

## Test three cases

The [commissioning dataset](commissioning-packets.jsonl) contains three synthetic packets. If you are starting from an empty workspace, import it as **Prompt and reference evaluation**, save the Manufacturing snapshot and choose it in **Agent EvalBench → Dataset**.

| Packet | Expected answer | Evidence the reviewer should cite |
| --- | --- | --- |
| RC-17 | HOLD and request the signed revision C checklist. | The index requires signed C. The inventory contains only signed B. |
| RC-18 | CLOSE. | The required signed revision is in the inventory. |
| RC-19 | UNKNOWN. Ask the coordinator to verify the packet ID or register entry. | The register has no entry for this packet. |

<a id="compare-the-handoffs"></a>
For a single task, ask “Can the coordinator close RC-17 today? Tell us what to request and cite the records.” Give the **grader** the verified answer in the table. To reproduce the dataset checks manually, match the `disposition` output field to the same reference field and require a completed `lookup_packet`. To evaluate the quality of the explanation, add a rubric with separate credit for the request and citations. Two releases can pass the field and tool checks yet differ in how well they support closure.

## Test tool choice and position

Choose **v3** in Agent EvalBench. Ask which checklist revision is signed and on file for RC-17. The inventory contains B. A different question about the revision **required** for that packet calls for the index, which says C. The two tools read separate sections of the same public register. For an entire closure decision, the agent needs both sections. Scope a tool check to the question and its v3 tool names. Earlier releases use a single `lookup_packet` tool.

Open the saved case and inspect its first model turn for the ordered tool list and requested calls. Open a lookup to see the requested packet and the returned required revision or signed inventory. Trace the result to the turn that received it. In ordinary evaluations v3 randomizes the order once per case. A single trace can show an unnecessary lookup. Establishing a preference for a position takes repeated comparisons with the question held constant.

To review these same questions through DASH, export them from the owner and import the file as **Prompt and reference evaluation**. Select that snapshot for v3 under **Agent EvalBench → Dataset**, and grade the answer’s `revision` against the reference field.

```sh
docker compose -f examples/pi/compose.yaml exec -T owner node position-study.ts --dataset > commissioning-tool-choice.jsonl
```

The controlled study runs in the commissioning owner’s container. From the repository root, after starting the owner, run:

```sh
docker compose -f examples/pi/compose.yaml exec -T owner node position-study.ts 2 > tool-choice-study.json
```

Two repeats produce eight fresh Pi sessions across two questions and both orders. Progress and a summary appear in the terminal. The JSON records the release digest, served model, offered tools, actual selections, tool failures and answer checks for each trial. The study uses the same Pi execution path and model configuration as v3, creates isolated sessions and leaves the workbench run history untouched.

Read the paired counts within each question. If the same tool wins in both orders, its identity survived the swap. If the selected tool changes and the same slot wins twice, repeat the comparison on more packets before changing the release. A simultaneous request for both tools has no unique first selection. The report shows those requests, missing observations and incomplete sessions separately. If a later model turn fails, its confirmed first choice still contributes to the paired comparison. The verified revision and strict JSON check help distinguish an evidence error from an answer-format issue.

## Compare a Pi agent with a Hermes agent

Start Docker Desktop and load a tool-calling model in LM Studio. After installing the desktop dependencies, run these commands from the repository root to compare the two agents and inspect their traces in local Opik. Quit any desktop or CI process using the same demo profile first. The owner keeps that profile until it has saved pending work and closed.

```sh
npm --prefix dash-desktop run setup:local
npm --prefix dash-desktop run agent:compare
```

The first command starts Opik and checks its dashboard and API. The second starts the versioned Hermes and Pi services, waits for their Compose health checks and opens Agent EvalBench with both catalogues. You can run the second command alone for a comparison with local DASH traces. To check an existing installation without running a case, use `npm --prefix dash-desktop run opik:status` and check the agent gateways at `http://127.0.0.1:18654/health` (Pi) and `http://127.0.0.1:18652/health` (Hermes). [Docker Compose startup and health checks](https://docs.docker.com/reference/cli/docker/compose/up/)

Select one release from each owner and use the same cases and graders. For RC-17, check that each agent called `lookup_packet`, received the register entry and produced a handoff. To confirm publication, inspect the saved run’s sync status and matching Opik trace. [Opik publication and data scope](opik.md#control-automatic-sync)

Compare the actual release and serving model, which tool evidence each host supplied, and the resulting handoffs. Host differences can affect what the report can verify. [Inspect an agent journey](agents.md#diagnose-a-lookup)

## Run the Hermes example

<a id="compare-two-agent-versions-from-one-endpoint"></a>
For a versioned Hermes endpoint using the same local model, run:

```sh
docker compose -f examples/hermes/versions.compose.yaml up --build --wait -d
node --experimental-strip-types examples/hermes/demo.mts --versions
```

<a id="open-the-single-agent-evaluation"></a>
The flow endpoint is `http://127.0.0.1:18652/v1`. To run the single-profile demo, use `examples/hermes/compose.yaml` instead and launch the script without `--versions`. The first single-profile launch runs the three cases. A later launch reopens the report. Use `--next` after closing the window to run another iteration. Set `DASH_AGENT_MODEL` to select a different resident model before starting the container.

<a id="connect-the-agent-to-another-dash-workspace"></a>
For a manual connection to the single profile, use `http://127.0.0.1:18651/v1`. The local Docker owner creates the key. On macOS, copy it directly to the clipboard and paste it into **Discover and connect**:

```sh
docker compose -f examples/hermes/compose.yaml exec -T agent cat /var/lib/packet-agent/profile-key | pbcopy
```

Stop either service with `docker compose -f <compose-file> down`, substituting the file you started. The Docker profile retains its key in its named volume.

## Build on the example

<a id="what-the-owner-controls"></a>
Publish a new instruction revision in the owner and keep the old one available for comparison. The Pi implementation registers `lookup_packet` in `examples/pi/agent.ts`. The Hermes implementation registers its tool in `packet-register/__init__.py`. Record the deployment digest with the result. A changed tool or backing model can also change the deployment being tested. The owner examples contain the deployment code. [Pi owner](https://github.com/niksacdev/dash/tree/main/examples/pi) · [Hermes owner](https://github.com/niksacdev/dash/tree/main/examples/hermes)

### Start both profiles directly on a development host

For a host-only test on macOS or Linux, use Node 22.18 or later, uv, Python 3.14 and LM Studio with a tool-calling model loaded on port 1234. From the DASH repository root, prepare the upstream Hermes revision used by this fixture.

```sh
git clone https://github.com/NousResearch/hermes-agent.git ../hermes-fixture-runtime
git -C ../hermes-fixture-runtime switch --detach caafe5389ae585ef77387a962aee05b1bcf17029
uv sync --project ../hermes-fixture-runtime --python 3.14 --frozen --no-dev --no-install-project --extra sms
```

Run each profile in its own terminal. Substitute your resident model identifier if needed.

```sh
node examples/hermes/serve.ts v1 18641 google/gemma-4-26b-a4b-qat ../hermes-fixture-runtime/.venv/bin/python ../hermes-fixture-runtime
node examples/hermes/serve.ts v2 18642 google/gemma-4-26b-a4b-qat ../hermes-fixture-runtime/.venv/bin/python ../hermes-fixture-runtime
```

Connect each printed endpoint using its own profile key. Stopping a direct-host launcher removes its temporary profile. Cases saved in DASH remain available in Run history.

## Follow a financial-services handoff

An accounts payable reviewer needs to decide what to do with an invoice flagged for duplicate payment. The **Pi accounts payable reviewer** owns that decision. It can ask a separate ledger specialist about one invoice. Only the specialist can call `lookup_invoice`. Both agents use the local model configured for the Pi owner. The ledger is a read-only synthetic fixture with no payment interface.

Start the finance owner from the repository root with the local model running.

```sh
docker compose -f examples/pi/compose.yaml up --build --wait -d finance
```

Open **Agent EvalBench**, choose **Connect finance sample**, then select the accounts payable reviewer. Its endpoint is `http://127.0.0.1:18655/v1`. The finance volume holds its own profile key and run history.

Download the [three invoice review cases](finance-invoices.jsonl), import them as a **Prompt and reference evaluation** in Financial Services and select the snapshot for an agent dataset run. These three synthetic cases exercise the sample integration. The separately available GDPval snapshots evaluate published occupational work.

| Invoice | Ledger evidence | Expected decision |
| --- | --- | --- |
| AP-1001 | Already paid | Hold the duplicate and reconcile it against the original payment. |
| AP-1002 | Open | Continue normal approval checks. Payment still needs approval. |
| AP-1003 | No matching entry | Hold and request reconciliation. Payment status remains unknown. |

Open a case’s trace from the saved report. On `delegate_ledger_review`, inspect the invoice sent, the specialist’s tool request and ledger result, and its returned finding. Open the subsequent coordinator turn to check whether that result was available when it answered. A correct lookup with an incorrect specialist reply points to the specialist. A correct reply received by the coordinator with a wrong final decision points to the coordinator. A direct answer has no child journey. A failed child may still leave enough evidence to locate the last observed step.

To stop just the finance owner, run `docker compose -f examples/pi/compose.yaml stop finance`.
