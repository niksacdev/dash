# DASH

[![DASH build and tests](https://github.com/niksacdev/dash/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/niksacdev/dash/actions/workflows/checks.yml?query=branch%3Amain) [![Open bugs](https://img.shields.io/github/issues/niksacdev/dash/bug.svg?label=bugs)](https://github.com/niksacdev/dash/issues?q=is%3Aissue+is%3Aopen+label%3Abug) [![Open enhancements](https://img.shields.io/github/issues/niksacdev/dash/enhancement.svg?label=enhancements)](https://github.com/niksacdev/dash/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement)

**Domain Assessment & Scoring Harness** is a local-first workbench for testing whether a model or agent can handle a business task. Give candidates the same records, check their answers against agreed criteria and compare the next version against the baseline.

**[Read the DASH guide on GitHub Pages →](https://niksacdev.github.io/dash/)**

## How an evaluation works

[OpenAI’s GDPval dataset](https://huggingface.co/datasets/openai/gdpval) provides professional assignments and expert-written scoring criteria. DASH evaluates five of those assignments across industrial engineering, automotive purchasing and financial analysis. It uses [Opik G-Eval](https://www.comet.com/docs/opik/evaluation/metrics/g_eval) with an independent local judge to score selected written criteria using their original points. In an automotive sourcing proposal, for example, two points depend on explaining which pricing modules need revision when a design changes after the supplier has been nominated. The report identifies the criterion and the judge’s explanation so a purchasing specialist can challenge the score. [Original G-Eval paper](https://aclanthology.org/2023.emnlp-main.153/) · [Original automotive assignment and rubric](https://huggingface.co/datasets/openai/gdpval/viewer/default/train?row=15)

Other tasks have directly verifiable answers. In the recorded earnings example, the saved answer quotes $0.85 of adjusted diluted EPS when the analyst asked for GAAP diluted EPS of $0.74. The grader checks the reporting basis as well as the number. In a commissioning review, DASH can check both the agent’s disposition and whether it consulted the packet register.

## Explore the guide

| Topic | Where to start |
| --- | --- |
| Evaluation method | [Replay the earnings case and install DASH](https://niksacdev.github.io/dash/first-run.html) |
| Models and datasets | [Compare models on a manufacturing decision](https://niksacdev.github.io/dash/models.html) · [Choose a GDPval task](https://niksacdev.github.io/dash/datasets.html#try-a-published-gdpval-task) · [Test robustness to wording](https://niksacdev.github.io/dash/datasets.html#test-wording-on-one-task-at-a-time) · [Inspect automotive defects](https://niksacdev.github.io/dash/visual-evaluation.html) |
| Agent evaluation | [Test an agent and follow its tool calls](https://niksacdev.github.io/dash/agents.html) |
| Grading and improvement | [Calibrate a rubric](https://niksacdev.github.io/dash/graders.html) · [Compare results against a baseline](https://niksacdev.github.io/dash/results.html#track-improvement-across-runs) · [Review what goes to Opik](https://niksacdev.github.io/dash/opik.html#control-automatic-sync) |

## Development

The [contributor guide](.github/CONTRIBUTING.md) covers building, testing and submitting changes. The [engineering index](docs/START_HERE.md) links to specifications, architecture decisions and review records. From the repository root, run `npm ci`, `npm run docs:check` and `npm run check`. The [architecture diagram](https://niksacdev.github.io/dash/architecture.html) follows a case from admission through candidate execution, grading and report delivery. The [evaluation service](packages/service/package.json) owns the runner, grading, providers and shared contracts. The [Electron workbench](dash-desktop/package.json) and the headless CI command use its public API. To rebuild the public site, follow the [reader publishing guide](docs/reader/README.md).

## License

DASH-owned code, documentation and bundled domain packs (including prompts, graders and synthetic cases) are licensed under the [Apache License 2.0](LICENSE). When redistributing these materials, include the license and retain the relevant [attribution notices](NOTICE). The desktop build includes both files in `dash-desktop/dist/`.

Your own datasets and model responses retain their applicable terms. Sharing scores does not require a DASH badge. A full run export can also contain bundled cases or prompts, which retain their applicable license. Third-party components keep their own licenses. The bundled model logos include [LobeHub’s MIT notice](dash-desktop/ui/assets/model-logos/LICENSE.txt).

Copies obtained under the earlier [MIT license](https://github.com/niksacdev/dash/blob/cd71d3a3de38300421eb6bba76da7e5dc3221a5b/LICENSE) remain available under those terms.
