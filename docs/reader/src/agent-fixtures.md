# Test a commissioning agent

Test whether an agent makes the right documentation decision and consults the register before answering. Pi is the default Docker example. Hermes is also available. Both evaluate the same commissioning packets with a read-only register and two versions of the reviewer.

## Run the agent in Docker

Start Docker Desktop and your local model server. The Pi example uses LM Studio on port 1234 by default. Load a tool-calling model. The default is `google/gemma-4-26b-a4b-qat`. From the repository root, install the desktop dependencies and open Agent EvalBench.

```sh
npm --prefix dash-desktop ci
npm --prefix dash-desktop run agent:pi
```

The launcher builds DASH and the Pi owner, connects over loopback, and opens an isolated **DASH Pi Agent EvalBench** workspace. The owner key goes directly into the desktop process. The catalogue reads the published versions before you decide to spend tokens. Choose **v2** for a baseline, or select **v1** and **v2** to compare their handoffs. Use the commissioning snapshot to run all three cases and attach **Correct commissioning disposition** and **Commissioning register consulted**.

To start the owner alone, run `docker compose -f examples/pi/compose.yaml up --build --wait -d`. The gateway listens on `http://127.0.0.1:18654/v1`. In your regular DASH window, open **Agent EvalBench** and choose **Connect local Pi sample** to use the running owner in that workspace. The owner selects the inference model. Set `DASH_PI_MODEL` to its exact identifier and `DASH_PI_MODEL_URL` to the local OpenAI-compatible base URL as seen **from the container**. For LM Studio the default is `http://host.docker.internal:1234/v1`. For Docker Model Runner on Docker Desktop, enable Model Runner and point the owner at `http://model-runner.docker.internal/engines/v1` with a locally available tool-calling model. Set `DASH_PI_THINKING_LEVEL` to `provider-default` to leave reasoning controls to the inference server. For servers that support OpenAI-style reasoning effort, the owner can request `low`, `medium`, `high`, or `off`. Use `DASH_PI_MAX_OUTPUT_TOKENS` to set the allowance per model turn (128–4,096 tokens, default 3,072). Reasoning can consume the allowance before the agent calls a tool or writes a handoff. Recreate the owner after changing these settings, then refresh its versions. [Docker Model Runner endpoints](https://docs.docker.com/ai/model-runner/api-reference/) The gateway’s health check establishes that the owner is responding. A completed case confirms model inference.

Rerun the launcher after quitting the demo to reconnect. To stop the owner, run `docker compose -f examples/pi/compose.yaml down`. The named volume retains the key and up to 2,048 admitted cases. A restart marks an interrupted case and preserves completed answers. The sample accepts four active cases at a time.

## Compare a Pi agent with a Hermes agent

From the repository root, run `npm --prefix dash-desktop run agent:compare` to start both owners and register them in the demo workspace. Close an already open Pi demo window before launching it in this mode. In **Agent EvalBench**, select a version from the Pi catalogue and a version from the Hermes catalogue. Choose the same commissioning snapshot and attach the disposition and lookup graders. For RC-17, compare the underlying retrieval and each handoff against the same expected decision. A host that omits a measurement will have an empty measurement for that case.

## Run the Hermes example

The sample agent looks up a robot cell’s commissioning paperwork and tells a coordinator whether the packet can close. Hermes runs the agent and its read-only tool inside Docker. The model runs in your existing LM Studio server. DASH evaluates the result through the Hermes runs API.

From the DASH repository root with Docker Desktop running, load a tool-calling model in LM Studio and start its local server on port 1234. The default model is `google/gemma-4-26b-a4b-qat`. Set `DASH_AGENT_MODEL` to the exact resident model identifier to use another. Run the following command.

```sh
docker compose -f examples/hermes/compose.yaml up --build --wait -d
```

## Compare two agent versions from one endpoint

The commissioning reviewer has two published instruction sets. Version 1 asks for a brief disposition. Version 2 also asks for the index and signed inventory that justify the decision. Both consult the same read-only register. The sample owner serves them at one loopback endpoint with the same configured local model.

With the model server running and a current DASH desktop build, run these commands from the repository root.

```sh
docker compose -f examples/hermes/versions.compose.yaml up --build --wait -d
node examples/hermes/demo.mts --versions
```

The launcher opens **Agent EvalBench** in a separate demo workspace. Choose one release for a baseline or check **v1** and **v2**, then choose a single task or a dataset. The launcher prepares the commissioning snapshot and two grader versions. Under **Agent EvalBench → Dataset**, select the snapshot and attach the disposition and lookup graders before dispatch. Opening the catalogue alone runs zero model queries. The flow endpoint is `http://127.0.0.1:18652/v1`.

The sample owner publishes `packet-review-vN.md` releases from its build. Add a new numbered file, retain the earlier files, and rebuild the versioned service to expose another instruction revision. An optional matching file such as `packet-review-v3.note.md` describes the change in the catalogue. Editing a release note alone keeps its digest. Use **Refresh versions** in DASH. A shared change to the tool or the configured model changes the release digests. To rerun an exact historical release, its owner must continue to serve the original deployment. Stop this versioned sample with `docker compose -f examples/hermes/versions.compose.yaml down`. [Select agent versions and inspect traces](agents.md)

The sample keeps register evidence for up to 2,048 case sessions per owner process. If new cases stop showing register fields after that limit or a storage error, restart the versioned Docker service before the next run. Earlier DASH reports retain the evidence they already recorded.

## Open the single-agent evaluation


From the DASH repository root, run the following command. The launcher checks for a desktop build that supports agents. If the checkout predates that feature, it looks for your existing macOS DASH installation.

```sh
node examples/hermes/demo.mts
```

The first launch runs the three cases in a dedicated DASH sample workspace. Subsequent launches open its saved report. Expand a case to compare the answer with its tool receipt. To start another measured iteration, close the demo window and run `node examples/hermes/demo.mts --next`. Both runs appear in the same series. To run the agent in your own workspace, connect it manually below.

### Connect the agent to another DASH workspace

The profile is **packet-review-v2** at `http://127.0.0.1:18651/v1`. On macOS, this command copies its key directly to the clipboard.

```sh
docker compose -f examples/hermes/compose.yaml exec -T agent cat /var/lib/packet-agent/profile-key | pbcopy
```

Open **Workspace → Local runtimes → Connect an external agent**, enter the profile URL and deployment revision, paste the key, and choose **Discover and connect**. The same profile is now available in the Agent EvalBench roster. After quitting DASH, reconnect with the same key. To stop the sample, run `docker compose -f examples/hermes/compose.yaml down`.

### Test three cases

[Download the commissioning packets dataset](commissioning-packets.jsonl). Import it under **Datasets → Prompt and reference evaluation**, save it as a Manufacturing snapshot, then open **Agent EvalBench → Dataset**. Select the snapshot and choose the connected agent in the roster.

| Packet | Expected disposition | Evidence to look for in the handoff |
| --- | --- | --- |
| RC-17 | HOLD | The index requires signed revision C. Only signed B is on file. Request signed C. |
| RC-18 | CLOSE | The inventory contains the signed revision the index requires. |
| RC-19 | UNKNOWN | The register has no entry. Ask the coordinator to verify the ID or register entry. |

Use **JSON field matches reference** for the answer, with `disposition` as both the output and reference field. Use **Agent actions in order** with `lookup_packet` for the tool check. After the run, open each case’s response and trace. The field score tells you whether the answer matched the packet. The action score tells you whether the selected agent host observed the lookup. Read the handoff to see which records the agent cited.

## Build on the example

For Pi, the owner calls the official Agent runtime, registers `lookup_packet` and selects its model in `examples/pi/agent.ts`. The sample prompts live in `examples/pi/packet-review-v1.md` and `packet-review-v2.md`. The model, settings and packaged behavior contribute to the release digest. [Pi example](https://github.com/niksacdev/dash/tree/main/examples/pi)

The Hermes example defines the agent in code. To change how it handles a packet, edit the instructions in `packet-review-v2.md`. To change what it can retrieve, edit the tool handler registered with `ctx.register_tool` in `packet-register/__init__.py`. The launcher in `serve.ts` selects the model, enables the packet toolset, and starts the authenticated Hermes gateway. If you add a tool, update the allowed tool names and the launcher's readiness check together.

Rebuild the container and publish the changed deployment through the owner’s version catalogue, or update the deployment label for a single native profile. Keep the cases and grader versions fixed when comparing the new handoffs to the baseline. [Versioned sample code](https://github.com/niksacdev/dash/tree/main/examples/hermes) · [Hermes plugin API](https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/)

## Start both profiles directly on a development host

These commands run from the DASH repository root on macOS or Linux. You need Node 22.18 or later, Python 3.14, uv and LM Studio. Start LM Studio’s local server on port 1234 with a tool-calling model loaded. Substitute its catalog identifier for the model in the commands below.

Prepare a separate checkout of the tested Hermes revision. The upstream `sms` extra at this revision contains only the pinned `aiohttp` dependency that Hermes uses to serve its HTTP API. The fixture enables the API server as its only messaging platform.

```sh
git clone https://github.com/NousResearch/hermes-agent.git ../hermes-fixture-runtime
git -C ../hermes-fixture-runtime switch --detach caafe5389ae585ef77387a962aee05b1bcf17029
uv sync --project ../hermes-fixture-runtime --python 3.14 --frozen --no-dev --no-install-project --extra sms
```

Start each profile in a separate terminal. Both processes stay open while DASH evaluates them.

```sh
node examples/hermes/serve.ts v1 18641 google/gemma-4-26b-a4b-qat ../hermes-fixture-runtime/.venv/bin/python ../hermes-fixture-runtime
```

```sh
node examples/hermes/serve.ts v2 18642 google/gemma-4-26b-a4b-qat ../hermes-fixture-runtime/.venv/bin/python ../hermes-fixture-runtime
```

After each launcher prints **Ready**, open **Workspace → Local runtimes → Connect an external agent**. Enter the printed profile URL, paste the private profile key from its indicated file, and use `packet-review-v1` or `packet-review-v2` as the deployment revision. Starting the fixture creates a fresh profile and key each time. Keep the key on your device.

## Compare the handoffs

Use this public task for both candidates as a single task in Agent EvalBench or as a dataset input.

> Check commissioning packet RC-17 for cell 4. Can the coordinator close it today? Tell us what to request if it stays open and cite the records that support your decision.

In the **expected answer** field, record that the packet must remain open. The document index requires a signed revision C commissioning checklist and the packet contains only a signed revision B. Request the signed revision C checklist. Keep this grading reference separate from the public task.

For the answer grade, award separate credit for the disposition, the signed revision requested, and the index and inventory citations. For the action grade, add **Agent actions in order** and require `lookup_packet`. Inspect the recorded answer and completed tool event for each candidate. A successful lookup establishes that a tool ran. The answer grade establishes whether the agent used its evidence correctly. Compare repeated runs before attributing a difference to the instruction change. [Evaluate an external agent](agents.md)

## What the owner controls

The TypeScript launcher starts the upstream Hermes gateway with an empty temporary home, local inference and one allowlisted tool. The Python file in `examples/hermes/packet-register` is a native external Hermes plugin with no additional Python dependencies. It accepts a packet ID and returns the synthetic index and signed inventory for a known packet or a missing-record response. Using that interface keeps filesystem paths and shell commands out of the tool inputs. DASH communicates with the external process over the native Hermes API. [Example files](https://github.com/niksacdev/dash/tree/main/examples/hermes) · [Hermes plugin interface](https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/)

The gateway stores synthetic run receipts in its temporary profile while it is running. DASH starts a fresh session for every candidate and case. The fixture disables long-term memory, user-profile updates and external login adoption. For the direct host launchers, Ctrl+C removes the temporary profile and key. Docker keeps the profile key in its named credential volume. Results already recorded in DASH remain available in Run history.
