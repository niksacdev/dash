# Catch an incorrect earnings figure

<a id="start-with-a-recorded-case"></a>
A release reports two figures for the same quarter. Both are real numbers from the source. Only one belongs in the GAAP column.

**Evaluation method** · [Inspect the earnings error](#find-an-incorrect-earnings-figure) · [Install DASH](#open-the-desktop-app) · [Get optional datasets and services](#prepare-optional-sources-and-services)

| In the synthetic Q2 release | Diluted earnings per share |
| --- | ---: |
| GAAP | $0.74 |
| Adjusted | $0.85 |

A saved answer reports **$0.85 as GAAP**. An analyst reviewing that answer needs to check which basis the quoted passage supports. Here is how to see that check in DASH.

## Find an incorrect earnings figure

1. Open **New run → Dataset run**. Under **Define outcome**, expand **Use a saved dataset**. For **Saved dataset version**, choose **Earnings development seed**, version **0.1-dev**, with eight cases.
2. Expand **Test the scenario grader with saved answers** and choose **Replay saved answers**. If DASH asks **Save this evaluation draft?**, choose **Discard changes** for this walkthrough. DASH scores the eight recorded answers without a model or API key.
3. In the report, expand **Run configuration and telemetry**. Under **Cases**, open **eps-gaap**, marked **Failed check**. The **Candidate output** labels $0.85 as GAAP but quotes adjusted EPS. Expand **Held-out grading evidence**. Its **Expected response** gives $0.74 and quotes the GAAP figure.
4. To reopen the evidence later, select **Earnings release capture** in **Run history** and choose **Open run details**. [Synthetic release and expected figures](https://github.com/niksacdev/dash/blob/31cd2eb855e13af48fe95c877d539afda10aea5a/dash-desktop/packs/earnings/financial_eval_dev_seed.jsonl) · [Recorded answers](https://github.com/niksacdev/dash/blob/31cd2eb855e13af48fe95c877d539afda10aea5a/dash-desktop/packs/earnings/replay.json)

Replay shows whether the grading rule catches this error. To see whether *your model* makes the same mistake, connect it and run the same dataset live. Keep the release, expected figures and grading rule fixed when comparing models. [Connect a model](models.md#connect-a-candidate) · [Run a dataset](dataset-runs.md#run-a-bundled-scenario)

## Open the desktop app

Install Git, Node.js 22.16 or later, and npm. The first installation downloads the app dependencies and Electron. From a terminal, run the following commands.

```sh
git clone https://github.com/niksacdev/dash.git
cd dash/dash-desktop
npm ci
npm start
```

Use a graphical desktop on Windows or Linux. The TypeScript 7 native compiler builds the app for Electron. The workbench uses the Node runtime embedded in Electron for local files and SQLite. Device energy is available on supported Macs with a readable power sensor. On Ubuntu installations that restrict user namespaces, the Electron executable needs an administrator-approved Chromium sandbox configuration. [Chromium guidance for Ubuntu](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md)

### Use the keyboard in a run

The first two Tab stops let you **Skip to workspace content** or **Jump to a workspace action**. You can also open **Keyboard shortcuts** beside the version number. In that list, press a listed letter to focus its control. Press Enter to activate the control, or Escape to return to the button that opened the list.

| While the shortcuts list is open | Focus this control |
| --- | --- |
| N | New run |
| S | Save draft |
| T | The current evaluation stage |
| C | The available primary action, named in the list |
| R | Candidate outputs in a saved report |
| E | Evaluation scores and evidence in a saved report |

You can leave the shortcuts list open while a run finishes. R and E appear as their report sections become available. If the same report refreshes while either section has focus, you can continue using the keyboard from that section.

**Quick compare**, **Agent EvalBench** and **Dataset run** use the same stage controls. With a stage button focused, Left and Right move focus through available stages. Home and End reach the first and last available stage. Press Enter or Space to switch. Within **New run** and the shortcuts list, use Up and Down to move between choices. The letters above apply only inside the shortcuts list, so you can type them normally in a task or answer field.

### Open DASH from Finder on macOS

After `npm ci`, double-click **Open DASH.command** in `dash-desktop/`. This creates a launcher in `~/Applications/DASH.app`. Look for the turquoise D on a graphite tile in Finder and beside the Overview heading. Keep the checkout on your Mac. If you move it, run the launcher setup again.

### Prepare optional sources and services

The recorded earnings example is ready after installation. Add a service when you have a task that needs it. Run these commands from the repository root.

| To do this | What you need |
| --- | --- |
| Get fresh answers from a model | Load a model in LM Studio or Ollama, or connect your team’s hosted endpoint. [Model setup](models.md#connect-a-candidate) |
| Use GDPval examples offline | While connected, run `npm run bootstrap:gdpval --workspace @dash/service` to fetch five evaluation assignments and 16 occupational context excerpts. Run `npm run bootstrap:gdpval --workspace @dash/service -- --offline` to verify every pinned entry without a network connection. Downloads live in `packages/service/dist/bootstrap/gdpval-source/`. When upgrading an existing checkout, the build restores verified entries from `dash-desktop/dist/bootstrap/gdpval-source/`. The existing `npm --prefix dash-desktop run bootstrap:gdpval` command also works. |
| Test the sample agent | Start Docker and a local model that supports tool calls, then run `npm --prefix dash-desktop run agent:pi`. [Commissioning agent setup](agent-fixtures.md#run-the-agent-in-docker) |
| Share results with an Opik workspace | Review the data that will be sent and choose a destination. For a local service with Docker, run `npm --prefix dash-desktop run setup:local`. [Sharing settings](opik.md#control-automatic-sync) |

### Prepare the public catalogue

To inspect the shipped agents, scenarios and grading rules, download the public SQLite catalogue. To build the same file from your checkout after installing dependencies, run `npm run bootstrap --workspace @dash/service` from the repository root. It writes `packages/service/dist/bootstrap/dash-bootstrap.sqlite`. Your own changes and evaluation history live in your local profile. [Download the public catalogue](https://niksacdev.github.io/dash/downloads/dash-bootstrap.sqlite)

### When the desktop cannot open

If DASH reports a missing or damaged bundled catalogue, rebuild it with the command above and restart the app. For a workspace access error, check that the profile folder is available and writable. Keep the profile so you can recover its saved runs.
