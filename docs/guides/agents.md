# Editing and deploying DASH agents

The checked-in [agent manifest](../../packages/service/agents/manifest.json) maps stable IDs and release numbers to [Markdown prompts](../../packages/service/agents/prompts/). These files supply the instructions DASH actually sends when it designs prompts, suggests a check, designs graders or explains a run. An agent definition can reference source material. DASH configures tool access separately from these references.

These definitions run inside DASH’s existing planning, grading and reporting stages. Changing a prompt changes the instructions for that stage on the next deployment. To evaluate a deployed Pi or Hermes agent, register its provider and select its release in Agent EvalBench. The host owns the deployed agent’s instructions and tools. The grader workspace can also assess previously recorded outputs and tool steps. [External agent guide](../reader/src/agents.md) · [Provider design](../reviews/agent-runs-feasibility.md)

## Where to edit

| Purpose | Agent IDs |
| --- | --- |
| Domain expertise and implementation | `financial-services-expert`, `financial-services-implementer`, `manufacturing-expert`, `manufacturing-implementer`, `general-expert`, `general-implementer` |
| Planning and shared assignments | `workflow-router`, `workflow-expert`, `workflow-expert-assignment`, `workflow-implementer`, `workflow-implementer-assignment` |
| Suggestions, grading and reporting | `prompt-guide`, `grader-designer`, `report-analyzer`, `report-reporter` |

To change how a Manufacturing expert reasons, edit its Markdown. To change how every expert translates a business goal into measurable criteria, edit the shared workflow expert. The expert assignment supports the literal placeholder `{{objective}}`. The runner supplies the operator's objective when preparing the request.

The [grading evidence guide](../../packages/service/agents/prompts/grading-evidence-v3.md) supplies the observable anchors and G-Eval authoring rules used by the current expert, auditor and grader designer. The manifest pins the guidance version used by each role. Their existing agent pins hash both the role and the effective guide. To revise the guide, add its next version, point the affected roles to it, and increment those role versions. Candidate-facing prompt writers have independent instructions.

1. Edit the appropriate Markdown or source references. Increment that agent's integer `version` in the manifest and retain its ID. Preserve each domain role's `legacyHash`. It identifies the original SQLite default during migration.
2. Build and test from the repository root using the commands in the [setup guide](../../README.md). The build writes active agent metadata, effective Markdown and version hashes to `packages/service/dist/bootstrap/dash-bootstrap.sqlite`. The desktop registry reads this catalog in read-only mode. Review the change and its synthetic test through a pull request.
3. Restart DASH with the new build. Agent definitions are loaded once per process. A new prompt approval records the effective domain role revisions, instruction hashes, and workflow agent pins. A pin records the manifest ID, version, path and SHA-256 of the normalized instructions and definition metadata. Use the matching Git revision to inspect that bundle.

## Occupational specialists

Use **Workspace → Domain agents** to find a specialist by occupation, inspect its instructions and save a local version. Planning can select the occupation from the business task. A specialist can request a GDPval lookup for additional context. DASH searches its development index locally and retrieves the matching public source by row. The lookup is enabled by default and can be disabled for an individual specialist. At review time, inspect the cited criteria and edit or dismiss any proposed practice before adopting it. Verify the changed specialist on an unfamiliar case.

The shipped occupational notes cite development tasks from the pinned GDPval release. Check the cited source row and criterion before applying a lesson to another task. The four occupations have separate sources for auditing, purchasing, financial analysis and industrial engineering. [Public catalogue and verified offline sources](../reader/src/first-run.md#prepare-the-public-catalogue)

Use **Developer → Platform agent traces** to inspect the selected specialist, model turns and source lookups. Developer and saved customer runs share the journey controls. Each view reads its evidence from its own local records. [Occupational expert instructions](../reader/src/models.md#build-an-occupational-expert-from-gdpval) · [Trace guide](../reader/src/results.md)

## Optional hosted planning

A fresh workspace uses local planning even when an OpenAI key is available. Under **Domain agents → Prompt creation**, choose a model, enable direct OpenAI fallback and save the settings to authorize metered requests. This preference survives restarts. A key entered in the panel lives in memory for the current session. The app can also use an environment key or a configured OpenAI endpoint’s session key.

When local LFM3 is unavailable or a planning stage cannot produce a valid result, the enabled fallback sends the stage’s messages to `https://api.openai.com/v1/chat/completions`. Each request contains the active agent instructions, applicable source references, request schema, and operator-supplied objective including any text pasted into it. Depending on the operation, the brief includes:

- **Metric suggestions and prompt preparation** send success measures, criteria, token budgets, and the public scenario instructions, output schema and metric definitions. The implementer also receives the expert’s findings.
- **Prompt revisions** can include the preceding approved prompt, its metrics and aggregate results from a selected run, including truncation and token-budget observations.
- **Grader design** sends the objective, measures, requirements, evaluation target, available output and reference field names, existing scorer name and any permitted literal checks derived from the brief. The hosted planner can see the published catalog criteria supplied with DASH. Customer rubric names and definitions stay in local planning. An operator can still include customer text explicitly in the task objective or success measures.

Planning fallback, a hosted candidate selected for inference, and uploading a completed run to Opik are separate destinations. Review each where you enable it.

## Local overrides and old runs

Editing a domain agent in the desktop workspace writes a new role revision to that workspace's SQLite database. On startup a newer bundled version appends a role revision for an untouched default. An administrator's local override remains active, with its local instructions and previous provenance. To adopt updated wording for that workstation, review the bundled Markdown and save the desired instructions in the workspace as a new local revision.

Historical role rows, approved prompts, and run records keep their original identifiers. Existing workspaces identify original defaults by their content hashes. DASH preserves older customized roles even when their records predate explicit origin metadata. A changed domain definition with an already applied release number stops startup with a request to increment its version.

## Add an external evaluation provider

A provider connects DASH to an agent the owner already deployed. The backing model, tools, retrieval and credentials belong to that deployment. A lane can use a different provider from its peer. Both receive the same public case and are graded against the same pinned checks.

Start with the [adapter contract](../../packages/service/lib/agent-providers.cts) and [production registry](../../packages/service/lib/agent-provider-registry.cts). The [shared Runs client](../../packages/service/lib/agent-provider.cts) implements the transport Pi and Hermes currently share. Implement the owner-facing operations for discovery, availability checks and one inference attempt. Adapt the native service to the DASH case receipt. Record which provider issued the remote run ID, which release answered and which tool or model events were actually observed. Keep cancellation, retries and credential routing specific to the native transport. Validate receipt, release and case identity before recording a result.

Test one candidate alone and alongside an existing provider with matching display names and distinct credentials. Verify identical public input, isolated sessions, comparable grades, and independent timing and evidence. Reopen the saved results offline. For a hosted agent backed by OpenAI, identify the deployed agent and its authorized trace interface before advertising support. A connection to a model alone does not identify a deployed agent.

[Provider decision](../adr/0080-pi-agent-provider.md) · [Commissioning comparison](../reader/src/agent-fixtures.md#compare-a-pi-agent-with-a-hermes-agent)
