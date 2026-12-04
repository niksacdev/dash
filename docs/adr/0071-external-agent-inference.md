# 0071. Evaluate a deployed agent through its harness

**Status** Accepted

Extends [shared run setup](0041-shared-run-setup.md) and [concurrent candidate workers](0043-concurrent-candidate-workers.md). A robotics documentation team wants to compare how two deployed reviewers find the current packet record and use it to decide whether the packet is complete. Agent configuration and its deployment lifecycle belong to the team operating the harness.

## Decision

Represent each connected deployment as an agent candidate. Start with the native Hermes Runs API. Discover the primary profile at its explicitly registered URL. A single profile can establish a baseline in Quick compare. Two deployments can receive the same public case in separate lanes. Dataset run uses the same roster, pinned graders and report. Preserve model selection and historical model runs.

Send one isolated public task to each agent. Keep its instructions, underlying model, tools, memory and retrieval configuration at the endpoint. DASH supplies its scenario or an existing transcript as case data. Keep private SME references and grader prompts inside the evaluation. Capture the public body sent, the owner-supplied revision and the actual runtime when Hermes reports it. A per-case session isolates chat turns. Cross-session memory and external tool state require isolation at the host.

Save the attempt locally before dispatch and save the native run ID on acceptance. Status and event reads can recover the result of an accepted submission. An uncertain completion stays visible with its original run ID when available. Keep bounded tool lifecycle metadata and trace coverage. A known successful tool call and a correct final answer have separate grading evidence. Tool arguments, raw result previews, private reasoning and credentials are outside the saved trace. The official Opik TypeScript SDK represents an agent invocation and observed tool operations within the existing optional experiment sync.

## Alternatives and trade-offs

An OpenAI-compatible chat completion can return an agent answer, but its model catalogue and tool protocol do not establish deployment identity or which internal lookups completed. Pi provides a local subprocess protocol. OpenClaw provides an HTTP Responses surface. Either could implement the candidate contract with its own identity, authentication and evidence support. Native Hermes offers these properties together through a profile-scoped HTTP API and keeps the framework outside the DASH distribution. Requiring a separate profile URL and key for each deployment preserves the owner's access boundary.

A saved tool name and outcome can verify a lookup occurred. Verifying the document revision it returned requires separate trusted evidence. Missing events remain observable gaps. A new deployment can change its underlying model after registration. Record the host-reported serving identity when available and attribute any revision label to its owner.

[Operator workflow](../reader/src/agents.md) · [Implementation and acceptance scenarios](../reviews/agent-runs-feasibility.md#first-provider-implementation) · [Hermes API](https://hermes-agent.nousresearch.com/docs/user-guide/features/api-server)
