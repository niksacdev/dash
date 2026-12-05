# 0078. Give agent evaluations a dedicated workbench

**Status** Accepted

Extends [owner-published agent versions](0077-owner-published-agent-versions.md), [selection controls](0020-selection-controls.md) and the [Expert Log](0073-expert-log-improvement-targets.md). The maintainer chose the name **Agent EvalBench** and requested a model-only Quick compare, a complete agent-testing workflow and reviewable tool evidence.

## Context

A successful tool call cannot establish that the agent used the right record or made the right decision. The previous detail panel showed a started event, a completed event and technical identities. Comparing a held-out answer, tool evidence and a judge’s award required moving between views. The same roster also mixed the operator’s two distinct intentions of testing a model and evaluating a deployed agent.

## Decision

Provide a dedicated workspace for selecting a deployed agent or two retained versions, preparing a single task or dataset, attaching graders, reviewing case evidence and starting a new iteration. Keep Quick compare focused on models. Reuse the existing planner, single-case and dataset runners, grader library, persisted results and Opik synchronization. Preserve workspace intent through draft, picker, run and return navigation.

Show the public request and final output with distinct evidence for format, factual or semantic correctness, and tool execution. Derive an operation from events with a matching call identity. If the owner supplies a bounded public record linked to the actual observed tool call, present it as tool evidence. Preserve missing measurements and unavailable evidence, including in old runs. Technical IDs remain inspectable. Private reasoning, unrestricted session history, raw tool payloads and credentials remain at the host.

Keep the original judge receipt immutable. A reviewer can inspect its rule, score and rationale, record an independent assessment targeted to the agent or judge, and regrade saved answers or evaluate a new owner release on the same public case.

## Alternatives and trade-offs

Creating an agent-building interface would move deployment ownership into DASH. Reimplementing the runner and report would make the same case less comparable across workflows. Full native transcripts can include retrieved documents, private prompts and credentials. Owner-approved fields tied to a particular call support more precise inspection while retaining control of disclosure. Older receipts can show only the events they recorded.

## Evidence

[Operator guide](../reader/src/agents.md) · [Acceptance cases](../reviews/agent-runs-feasibility.md#agent-evalbench)
