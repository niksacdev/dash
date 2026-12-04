# Compare two robot commissioning agents

Use this optional example to measure how a change to an agent’s instructions affects a handoff. Both Hermes profiles use the same resident LM Studio model and the same synthetic document register. Version 1 asks for a brief disposition. Version 2 also asks the agent to cite the index, name the signed revision on file and distinguish a missing document from work performed on the machine.

## Start the owner’s profiles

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

Use this public task for both candidates in Quick compare or as a dataset input.

> Check commissioning packet RC-17 for cell 4. Can the coordinator close it today? Tell us what to request if it stays open and cite the records that support your decision.

In the **expected answer** field, record that the packet must remain open. The document index requires a signed revision C commissioning checklist and the packet contains only a signed revision B. Request the signed revision C checklist. Keep this grading reference separate from the public task.

For the answer grade, award separate credit for the disposition, the signed revision requested, and the index and inventory citations. For the action grade, add **Agent actions in order** and require `lookup_packet`. Inspect the recorded answer and completed tool event for each candidate. A successful lookup establishes that a tool ran. The answer grade establishes whether the agent used its evidence correctly. Compare repeated runs before attributing a difference to the instruction change. [Evaluate an external agent](agents.md)

## What the owner controls

The TypeScript launcher starts the upstream Hermes gateway with an empty temporary home, local inference and one allowlisted tool. The Python file in `examples/hermes/packet-register` is a native external Hermes plugin with no additional Python dependencies. It accepts one synthetic packet ID and returns a fixed index and inventory. Using that interface keeps filesystem paths and shell commands out of the tool inputs. DASH communicates with the external process over the native Hermes API. [Example files](https://github.com/niksacdev/dash/tree/main/examples/hermes) · [Hermes plugin interface](https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/)

The gateway stores synthetic run receipts in its temporary profile while it is running. DASH starts a fresh session for every candidate and case. The fixture disables long-term memory, user-profile updates and external login adoption. Stop a launcher with Ctrl+C to remove its temporary profile and key. Results already recorded in DASH remain available in Run history.
