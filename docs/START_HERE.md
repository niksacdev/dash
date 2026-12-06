# DASH documentation

For installation and a first evaluation, open the [DASH Operator Guide](https://niksacdev.github.io/dash/). The [evaluation overview](../README.md#how-an-evaluation-works) explains how DASH compares models and deployed agents. The guide’s [Markdown chapters](reader/src/SUMMARY.md) are also available here. The [workbench guide](guides/workbench.md) covers model selection, grader approval, dataset imports, case reruns, and device measurements.

The [runtime agent guide](guides/agents.md) explains how to edit, version and ship agent instructions. The [TypeScript architecture decision](adr/0003-typescript-runtime.md) records the UI, runner and Opik boundaries.

## Specifications and original artifacts

These seven Library artifacts were verified on November 22, 2026. Revisions refer to the original Library files. The earnings pack reads the original synthetic seed directly.

| Artifact | Purpose | Library revision |
| --- | --- | --- |
| [Platform specification](specs/Financial_AI_Eval_Lab_Spec.md) | Desktop architecture, workflows, design and acceptance criteria | 12 |
| [Earnings release scenario](specs/DASH_Use_Case_01_Earnings_Release.md) | Business outcomes, financial evidence and scoring policy for the first domain scenario | 0 |
| [Synthetic earnings cases](../packages/service/packs/earnings/financial_eval_dev_seed.jsonl) | Eight development cases with model input and held-out labels | 0 |
| [Offline prototype](design/DASH_Design_Prototype.html) | Simulated UI and placeholder results | 0 |
| [Approved design preview](design/DASH_Design_Preview.png) | Original visual reference | 8 |
| [Race animation](design/DASH_Run_Animation.gif) | Simulated in-progress comparison | 2 |
| [Archived logo exploration](design/archive/Eval_Bench_Logo_Concepts.png) | Early concepts retained for provenance | 0 |

## Design and architecture

Follow a case across the client, workspace service, external model or agent host, grading and persistence in the [animated architecture guide](reader/src/architecture.md).

The [service package](../packages/service/package.json) owns the evaluation runner, grading, providers, persistence and public contracts. The [desktop host](../dash-desktop/desktop.cts) connects Electron to the same service that a CI job can use. See the [source layout decision](adr/0101-service-package-layout.md).

Read the [chronological decision log](adr/README.md) for status, rationale, related decisions and the PR that reviewed each material product, design or architecture choice. The [workspace service plan](reviews/workspace-service.md) covers desktop and headless execution, proposed durable run admission and crash recovery. Use the [workspace API](guides/headless.md) to call DASH from TypeScript or [run an evaluation from CI](reader/src/ci.md) with the foreground Node client.

The [design assets](design/README.md) include screenshots of the running app and the source of the circuit artwork. Accepted decisions cover the [domain hierarchy](adr/0001-domain-workbench.md) and [Opik integration](adr/0002-opik-and-offline-runs.md). The [decision grader ADR](adr/0005-decision-model-graders.md) explains model selection, missing evidence and abstention.

The [grader library ADR](adr/0006-grader-library.md) and [feature specification](reviews/grader-library.md) explain automatic checks, industry criteria, customer forks and review.

The product reviews cover the [domain workbench](reviews/domain-workbench.md), [outcome-to-run workflow](reviews/outcome-workflow.md), [live agent feasibility](reviews/agent-runs-feasibility.md), and [local decision models for domain grading](reviews/decision-model-graders.md). For implementation changes, follow the [contributor guide](../.github/CONTRIBUTING.md).

For development, follow the [pre-commit review workflow](guides/precommit-review.md) and its [acceptance scenarios](reviews/repository-quality.md). The [error-handling review](reviews/error-handling.md) traces failures from external services to the operator.

The [visual comparison specification](reviews/visual-case-evidence.md) covers local image evidence in both run workflows.

The [production regression audit](reviews/production-debt-audit.md) covers grading, local storage, external dependencies and release checks.
