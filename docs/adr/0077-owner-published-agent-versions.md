# 0077. Select owner-published agent versions from one connection

**Status** Accepted

Extends [external agent inference](0071-external-agent-inference.md) and the [containerized commissioning reviewer](0075-containerized-commissioning-agent.md).

## Context

An evaluator wants to test one agent or compare two revisions of that agent on identical cases. A human-entered deployment label identifies a past run for its operator, but a mutable URL can serve different code on its next call. A reproducible comparison needs a route to each retained revision and evidence for which revision handled the case.

## Decision

Expose owner-published releases in a workspace agent catalogue and the shared Quick compare and Dataset run roster. Discover releases at the owner's authenticated Hermes endpoint. Use a content digest to address a release on the same origin, check its advertised profile, and save the version acknowledged on dispatch with the case. The owner deploys and retains the releases. DASH keeps the selected release, public input, response and observed tool events with the existing run and graders. An agent release identifies a deployment. A baseline and its iterations identify evaluations.

The commissioning owner packages the release catalogue and immutable routes alongside the real Hermes profiles in Docker. A separately published instructions file provides a new selectable revision. Changes to shared behavior or the configured model can also produce new digests. Reconnection can discover owner updates. Digest comparisons depend on the owner's release inputs and attestation. Actual serving-model identity remains a separate, optional provider measurement.

## Alternatives and trade-offs

Registering a separate URL for every release leaves discovery and revision naming to each evaluator. Keeping editable agent definitions or rebuilding old profiles in DASH would transfer deployment ownership and permissions to the evaluation harness. The selected approach adds a small optional owner contract. Native Hermes profiles remain eligible for single-profile testing. Historical reports remain readable when a release is retired, and another live run requires a retained deployment.

## Evidence

The [scenario and acceptance cases](../reviews/agent-runs-feasibility.md#select-and-compare-published-versions-of-one-agent) and the [operator guide](../reader/src/agents.md) describe the checks and the operator path.
