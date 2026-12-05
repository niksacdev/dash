# 0080. Select an external agent provider and observe Pi model turns

**Status** Accepted

The maintainer chose Pi as the default and requested comparisons across agent providers.

Extends [external agent inference](0071-external-agent-inference.md), [owner-published versions](0077-owner-published-agent-versions.md) and [Agent EvalBench](0078-agent-evalbench.md).

## Decision

Use Pi as the initial selection for new external agent connections. Host the reference agent with the official Pi runtime in an owner-operated Docker service. The owner selects the inference endpoint and model and publishes an immutable release identity. DASH registers a release, sends a public case and observes the run through an authenticated provider interface. Keep Hermes available in the same catalogue. Interpret historical Hermes registrations and receipts using their original provider.

Model the common discovery, version selection, case admission, cancellation and receipt handling once. Verify the provider identity at the endpoint and retain it with the case. The Pi owner translates its SDK events into the run interface. Keep Pi process control and tools inside the owner deployment.

Preserve observed model turns, tool outcomes, returned public evidence and the final answer together. The source and availability of each observation matter. Use the agent’s public explanation and explicitly shareable summaries where provided. The existence of thinking events, a reasoning-token count or a grader’s explanation cannot establish the agent’s reasoning text. Keep unrestricted provider messages, tool payloads and credentials at the owner. Keep local review material out of default diagnostics and synchronization.

## Adding another agent provider

A comparison lane pins its own provider, deployment and credential. A Pi lane can share a public case and graders with a Hermes lane. Each retains its own session, real traces and available measurements. For a provider with a different API, implement discovery, preflight and inference in its adapter and return the same validated case receipt. Keep provider-specific request, authentication, stop and event semantics in the adapter. A future hosted OpenAI agent needs an owner-deployed agent endpoint or an owner-controlled adapter that exposes that deployment. An OpenAI model identifier alone identifies a model. Enable a provider in the catalogue after a real conformance run.

## Alternatives and consequences

Running Pi inside Electron would let an evaluated agent operate in the harness process. Exposing unrestricted Pi process RPC would also let evaluation clients change sessions or runtime settings. A narrowly scoped owner API gives DASH a consistent evaluation path and lets the owner choose its model independently. It adds a deployment and requires a conformance test for each provider. Trace depth can differ across providers and models.

[Operator scenario and acceptance criteria](../reviews/agent-runs-feasibility.md#pi-provider-and-model-turns) · [Pi session events](https://docs.pi.dev/latest/json) · [Pi SDK](https://docs.pi.dev/latest/sdk)
