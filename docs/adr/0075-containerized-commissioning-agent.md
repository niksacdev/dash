# 0075. Run the sample commissioning agent in Docker

**Status** Accepted

Extends [external agent inference](0071-external-agent-inference.md). An evaluator wants to test an agent with a real tool and a local model, without setting up an additional Python environment on the desktop.

## Decision

Package the existing synthetic commissioning reviewer and its Hermes gateway as an optional owner-operated container. Use Hermes's native authenticated runs and event API. The owner selects the local model and exposes the gateway on host loopback. DASH continues to discover the deployment, start a fresh session per case and save the final answer and tool events through the existing agent connector.

The public cases ask the same question about different records. The register supplies the index and signed inventory for known packets. DASH holds the expected disposition separately. Evaluate the output field and the completed lookup independently. A successful retrieval may still lead to the wrong decision. A missing record and a known incomplete packet require different answers.

## Alternatives and trade-offs

A second agent framework or a new gateway protocol would add an integration to maintain. The existing native Hermes fixture remains suitable for owners developing plugins directly. Running inference in the same container would tie the example to its accelerator backend. An owner-selected model service lets the agent container use an Apple GPU through a native server and keeps the model weights outside the example image.

## Evidence

The [operator example](../reader/src/agent-fixtures.md) and [acceptance scenarios](../reviews/agent-runs-feasibility.md#containerized-commissioning-reviewer) cover deployment, the case inputs and how to interpret the saved evidence.

Accepted through [PR #90](https://github.com/niksacdev/dash/pull/90), merged as `7fdb87d`.
