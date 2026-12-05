# DASH

[![DASH build and tests](https://github.com/niksacdev/dash/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/niksacdev/dash/actions/workflows/checks.yml?query=branch%3Amain) [![Open bugs](https://img.shields.io/github/issues/niksacdev/dash/bug.svg?label=bugs)](https://github.com/niksacdev/dash/issues?q=is%3Aissue+is%3Aopen+label%3Abug) [![Open enhancements](https://img.shields.io/github/issues/niksacdev/dash/enhancement.svg?label=enhancements)](https://github.com/niksacdev/dash/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement)

**Domain Assessment & Scoring Harness** is a local-first Electron workbench for evaluating model and agent outputs against a business objective. Start with a domain scenario, agree on what a good answer looks like, then compare candidates on the same evidence. The first domain packs cover financial earnings extraction and manufacturing inspection triage.

![DASH workbench in dark mode](docs/design/overview-dark.png)

## Capabilities

| Capability | What you can do |
| --- | --- |
| **1. Run domain-specific use cases** | Check a reported earnings figure in Financial Services. In Manufacturing, compare an inspected part with its drawing or review a robot commissioning packet against its sign-off index. The automotive visual inspection example scores door-panel defects against verified observations. [Replay an earnings case](https://niksacdev.github.io/dash/first-run.html) · [Import a Manufacturing dataset](https://niksacdev.github.io/dash/datasets.html) |
| **2. Task Objective, Success Metrics (AI Optimized)** | Describe a task such as flagging out-of-tolerance bearings. Review AI-suggested metrics for the share of defective parts caught and the share of good parts incorrectly flagged. In Quick compare, enter your own task or start with earnings publication, shaft inspection or a robot commissioning packet. Have the implementer write ambiguity, workflow noise or a source-grounded false premise for your own case. Inspect the highlighted wording and edit the candidate prompt. Then have the domain expert propose success criteria for the original business decision. Approve and choose your models and graders. [Simulate Real World](https://niksacdev.github.io/dash/models.html#simulate-real-world) · [See an annotated request](docs/design/simulated-request-review.png) · [Prepare a Quick compare](https://niksacdev.github.io/dash/models.html#try-one-objective-in-quick-compare) |
| **3. Compare and benchmark multiple models** | Test two models on the same prompt and rubric. Start the next iteration with revised sampling settings and compare against the baseline. Run a local model on your device or on-premises, or connect a closed model through an OpenAI-compatible API. [Connect models](https://niksacdev.github.io/dash/models.html) |
| **4. Grade each answer against your rubric** | Choose reusable **AI Industry Graders** or review a grader drafted from your criteria. Quick compare and Dataset run use the same Starting line, Model roster and grader picker. Allocate 100 points across criteria, set mandatory checks, and reweight saved scores without rerunning models. [Choose graders](https://niksacdev.github.io/dash/graders.html) · [Run a dataset](https://niksacdev.github.io/dash/dataset-runs.html) |
| **5. Traceability and Observability** | Inspect why an answer passed or failed. New live runs publish automatically to the configured Opik OSS project. DASH reads the published case spans and feedback alongside the local trace. Two local reviewers look for unsupported claims, model-turn timing differences and grader calibration issues. Expert Log groups their cited findings by domain for human review. Inspect the evidence, identify the model, agent, prompt or judge to improve, and record an SME correction on a passing or failing grade. [Review the Expert Log](https://niksacdev.github.io/dash/results.html#review-the-expert-log) · [Read case evidence](https://niksacdev.github.io/dash/results.html) · [Inspect a run in Opik](https://niksacdev.github.io/dash/opik.html) |
| **6. Hardware in the Loop · FUTURES** | The planned test connects a physical controller to a simulated motor. Drive commands go to the simulator and speed feedback returns to the controller. |
| **7. Where models run** | Identify where a selected model receives the task. DASH distinguishes models running on your device, at a closed API provider, and on private infrastructure. |

The illustrated **Overview tour** opens once per local profile and can be reopened from the top right of Overview. Its final slide links to the [repository](https://github.com/niksacdev/dash) and the [getting-started walkthrough](https://niksacdev.github.io/dash/first-run.html).

## Run it locally

Install Git, Node.js 22.13 or later and npm. These commands install the locked dependencies, build the public catalogue from the checkout and launch Electron. Allow internet access for the first dependency and Electron downloads. The desktop has been exercised on Apple Silicon macOS.

```sh
git clone https://github.com/niksacdev/dash.git
cd dash/dash-desktop
npm ci
npm start
```

On a fresh profile, open **Dataset run → Earnings release capture → Test the scenario grader with saved answers → Replay saved answers**. This scores eight bundled cases offline. The recorded walkthrough needs no model, account or API key. [First run and optional services](docs/reader/src/first-run.md)

### Bootstrap data and optional downloads

From the repository root, `npm --prefix dash-desktop run bootstrap` generates **`dash-desktop/dist/bootstrap/dash-bootstrap.sqlite`** without opening DASH. It contains the shipped agent instructions and versions, synthetic scenario packs with recorded answers, domain starters, grader definitions and GDPval source pins. The app reads the catalogue and stores operator edits and runs in the local profile. The published guide offers the same build artifact from its published revision. [Download the public SQLite catalogue](https://niksacdev.github.io/dash/downloads/dash-bootstrap.sqlite)

For offline GDPval use, run `npm --prefix dash-desktop run bootstrap:gdpval` while connected. It verifies the public evaluation tasks and occupational context excerpts and saves them under `dash-desktop/dist/bootstrap/gdpval-source/`. Re-run with `-- --offline` to check the cache without network requests. Ordinary builds retain these files. [GDPval tasks and scoring](docs/reader/src/datasets.md#try-a-published-gdpval-task)

For live inference, install LM Studio or Ollama and load a model, or connect your own endpoint in DASH. For the Docker agent samples, start a compatible tool-calling model before using `npm --prefix dash-desktop run agent:pi` or `agent:compare`. To enable local Opik, start Docker and run `npm --prefix dash-desktop run setup:local`. [Model settings](docs/reader/src/models.md#connect-a-candidate) · [Pi and Hermes configuration](docs/reader/src/agent-fixtures.md) · [Local Opik setup](docs/guides/local-opik.md)

On macOS, double-click `Open DASH.command` after installing dependencies to build and open **DASH.app** from your user Applications folder (`~/Applications`). To build it without opening a window, run `npm run package:mac` from `dash-desktop/`. Switch **Light / Dark** beside **New run**. Your choice is saved on this device. [Light appearance](docs/design/overview-light.png)

### Design graders and inspect scores

In either run setup, **Design graders** sits below the automatic checks. Open **Workspace → Graders → Create a grader** to create one independently. Use **Suggest Metrics** and review the optimized evaluation prompt, or select an approved prompt. The designer proposes an observable rubric or an existing grader to reuse. The industry catalogue also lets you test a saved grader on a labeled Financial Services or Manufacturing case. Review the rubric, evidence, threshold and judge, then save the checks you want. Saving from the workspace makes a version available in the library. Confirming from a run also selects that version for the run.

In an agent case, follow a tool call to its issuing model turn and inspect the reasoning text an instrumented Pi owner made available. Direct LM Studio candidates can also expose this text. DASH keeps it in the local trace inspector. [Inspect a model turn](docs/reader/src/agents.md#inspect-why-an-agent-requested-a-tool)

**Occupational experts** give industrial engineers, purchasing agents, financial analysts and accountants separate, versioned instructions. They can consult GDPval for context and use practices a workspace reviewer has approved. [Build an occupational expert](docs/reader/src/models.md#build-an-occupational-expert-from-gdpval)

**GDPval work samples** bring expert-authored industrial engineering, automotive purchasing and financial analysis tasks to Quick compare and Dataset run. DASH verifies the original request and uses selected published point weights to score written responses with a local Opik judge. [Tasks, personas and grading scope](docs/reader/src/datasets.md#try-a-published-gdpval-task)

The Electron renderer, preload and evaluation runner are written in TypeScript. DASH uses Opik’s TypeScript SDK in the main process for exact matches, substring checks and G-Eval. A G-Eval rubric uses the local judge you select. Scenario-specific JSON-field comparisons and ordered agent-action checks use the corresponding reference or trace. Use **Quick compare** for models. Open **Agent EvalBench** to test a Docker-hosted Pi agent, compare Pi with Hermes, or compare two published releases on the same task or dataset. Choose **Connect local Pi sample** to discover the running sample without copying its key. The catalogue groups versions by business purpose, provider and endpoint. Review the returned answer alongside tool evidence, deterministic checks, an independent judge’s assessment and human feedback. Each response retains its own case session, submitted request, final answer and observed tool actions. The Pi trace adds model turns, timing and reported usage so reviewers can locate the step where results diverged. You can also grade an existing agent output with supplied steps in the library. [Evaluate an external agent](https://niksacdev.github.io/dash/agents.html) · [Test the Docker commissioning agent](https://niksacdev.github.io/dash/agent-fixtures.html#run-the-agent-in-docker)

Quick compare and Dataset run can attach local visual evidence to a case. Preview the frames, compare answers on the same scene and score observations against a private answer key. The automotive door example compares Liquid D1 Omni and LFM3 Omni on dents, scratches, paint runs and obstructed views. [Inspect automotive door panels](https://niksacdev.github.io/dash/visual-evaluation.html#inspect-automotive-door-panels) · [Try the three-case visual evaluation](https://niksacdev.github.io/dash/visual-evaluation.html)

**Requested items present** uses a local D1 judge to check each explicitly listed deliverable. The report shows which items were present, absent or uncertain. JSON syntax and runtime stop status use direct checks. Quick compare and Dataset run check the scoring judge against both candidates before launch. [Choose a check by its evidence](https://niksacdev.github.io/dash/graders.html#check-specific-deliverables-with-local-d1)

A **Decision model · yes/no** grader checks one domain criterion with a selected local or hosted decision model. Switch the model by saving another version. Cases with missing required evidence or a probability between the two cutoffs stay unscored. [Decision grader setup](docs/guides/workbench.md#use-a-decision-model-as-a-grader)

Inspect per-case scores and explanations in **Run history**. A winner needs complete scores on the same cases and a lead on at least one rubric with no losses on the others. Ties, mixed results and missing evidence are shown explicitly. [Opik evaluator documentation](https://www.comet.com/docs/opik/reference/typescript-sdk/evaluation/metrics)

### Connect an Opik project

From the desktop directory, run `npm run setup:local` to start the project's Docker services. DASH uses the local dashboard at `http://127.0.0.1:51734`. No Opik account, API key or environment settings are needed. Start and stop the service with `npm run opik:start` and `npm run opik:stop`. Workspace data persists across stops. [Local Opik setup](docs/guides/local-opik.md)

To use an independently managed deployment, set `DASH_OPIK_API_URL` before starting DASH. You can also specify `DASH_OPIK_UI_URL`, `OPIK_WORKSPACE` and `OPIK_PROJECT_NAME`. Only supply `OPIK_API_KEY` if that deployment requires it. The run setup shows the destination and data scope. New evaluations publish automatically when a destination is configured. Disable this in **Developer → Run sync and trace review**. The local reviewers continue to work offline. **Run history** shows delivery and review status and lets you publish older runs individually. Each candidate gets an experiment pinned to the same Opik dataset version. Revisions of an industry/scenario dataset family stay together, including case additions, edits and removals. Syncing a single-case rerun sends the full authored dataset snapshot, including held-out references and SME guidance, plus the recorded results for the cases actually run. Sync does not repeat inference. [Opik experiment logging](https://www.comet.com/docs/opik/evaluation/advanced/log_experiments_with_rest_api)

## What the Overview measures

| Metric | Source |
| --- | --- |
| Device power | An instantaneous reading for the host running DASH. On supported Macs the AppleSmartBattery SystemLoad sensor reports milliwatts, converted to watts. Hover, focus, or tap to see DASH and host CPU, Electron working-set memory, host free memory and storage on the workspace volume. Unsupported sensors show **Unavailable**. |
| Loaded models | Latest local runtime inventory. LM Studio reports loaded instances and Ollama reports its active models. Downloaded models only count when a runtime confirms they are loaded. |
| Dataset snapshots | Versioned entries in the workspace’s SQLite dataset catalog. |
| Total runs | All saved runs in the workspace, including failed runs and recorded-response tests. |

**Workbench → Run history** marks the first evaluation **Baseline · v1**. Both candidate models belong to that run. Repeat it or launch a revised setup to see v2 beside the baseline. **Compare versions** opens the original evidence, the named score reference candidate, and changes on matching cases and grading rules. [Track improvement across runs](docs/reader/src/results.md#track-improvement-across-runs) · [See an example version history](docs/design/run-history-versions.png)

Run history preserves prompt versions, selected models, grader versions and measured telemetry in the Electron user-data directory. For dataset import, add a family, industry, snapshot version and split. A case can contain a prompt or conversation, an optional reference, an SME rationale and a rubric. Model-visible inputs and held-out evidence are stored separately. [Dataset and runtime guide](docs/guides/workbench.md)

## Development

Browse work by GitHub issue label. [`bug`](https://github.com/niksacdev/dash/labels/bug) [`enhancement`](https://github.com/niksacdev/dash/labels/enhancement) [`documentation`](https://github.com/niksacdev/dash/labels/documentation) [`accessibility`](https://github.com/niksacdev/dash/labels/accessibility) [`good first issue`](https://github.com/niksacdev/dash/labels/good%20first%20issue) · [All labels](https://github.com/niksacdev/dash/labels)

DASH pins the TypeScript 7 native compiler as a development dependency. Install optional npm dependencies so npm can select the compiler for your OS and CPU. From `dash-desktop/`, the compiler checks the renderer, main process, and test suite with strict TypeScript. To build and run all desktop checks:

```sh
npm run docs:check
npm run check
```

Tests and fixtures are authored in TypeScript. The compiler emits CommonJS into the ignored `dist/` directory for Node and Electron. A production build clears the compiled test harness. New G-Eval graders use Opik's TypeScript SDK. The optional Python bridge preserves the evaluator for older grader revisions on machines configured for it.

The desktop tests run Electron against isolated temporary profiles. The workflow test simulates model transport and exercises the approval, inference, scoring and report paths. Live model quality and hardware power readings depend on the device and runtime.

| Directory or file | Purpose |
| --- | --- |
| [dash-desktop/](dash-desktop/) | Electron app, local orchestration, SQLite storage, scenario packs, and tests |
| [Decision log](docs/adr/README.md) | Chronological product, design and architecture decisions, including alternatives, status, related ADRs and review history |
| [Documentation index](docs/START_HERE.md) | Workbench guide, specifications, design references, product reviews and original artifacts |
| [CONTRIBUTING.md](.github/CONTRIBUTING.md) | Branch, commit, verification and pull request workflow |

## License

DASH-owned code, documentation and bundled domain packs (including prompts, graders and synthetic cases) are licensed under the [Apache License 2.0](LICENSE). When redistributing these materials, include the license and retain the relevant [attribution notices](NOTICE). The desktop build includes both files in `dash-desktop/dist/`.

Your own datasets and model responses retain their applicable terms. Sharing scores does not require a DASH badge. A full run export can also contain bundled cases or prompts, which retain their applicable license. Third-party components keep their own licenses. The bundled model logos include [LobeHub’s MIT notice](dash-desktop/ui/assets/model-logos/LICENSE.txt).

Copies obtained under the earlier [MIT license](https://github.com/niksacdev/dash/blob/cd71d3a3de38300421eb6bba76da7e5dc3221a5b/LICENSE) remain available under those terms.
