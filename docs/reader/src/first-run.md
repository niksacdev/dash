# Start with a recorded case

Use the bundled earnings example to see a failure your team would care about. On a fresh workspace, this walkthrough works without a model, an API key or an Opik server.

## Open the desktop app

Install Git, Node.js 22.13 or later, and npm. From a terminal, run:

```sh
git clone https://github.com/niksacdev/dash.git
cd dash/dash-desktop
npm ci
npm start
```

The **Overview tour** opens on the first Overview visit in a profile. Choose **Next** to read it or **Close tour** to work through the recorded case below. You can reopen it from the top right of Overview.

The initial install needs internet access for npm packages and the matching Electron executable. To download Electron ahead of an offline launch, run `npm exec --no -- install-electron` inside `dash-desktop/` after `npm ci`. DASH has been exercised on Apple Silicon macOS.

### Prepare the public catalogue

`npm start` builds the catalogue and launches DASH. To generate the catalogue on its own, run this command **from the repository root** after installing dependencies.

```sh
npm --prefix dash-desktop run bootstrap
```

The output is `dash-desktop/dist/bootstrap/dash-bootstrap.sqlite`. The `agents` table holds shipped versions, instructions and fingerprints. The `domain_packs` table includes earnings, incoming inspection and support-routing cases and their replay answers. The `catalog_data` table holds domain starters, grader definitions and the pinned GDPval source index. You can inspect the published catalogue with a SQLite reader. DASH keeps workspace edits, imported cases and run evidence in each operator’s profile. [Download the public SQLite catalogue](https://niksacdev.github.io/dash/downloads/dash-bootstrap.sqlite)

### Prepare optional sources and services

Run the commands in this section **from the repository root**. The recorded earnings walkthrough below is ready after the basic install.

| To use | Setup |
| --- | --- |
| Published GDPval tasks and expert context offline | Run `npm --prefix dash-desktop run bootstrap:gdpval` while connected. It checks source revision and content fingerprints and saves the public files under `dash-desktop/dist/bootstrap/gdpval-source/`. Run `npm --prefix dash-desktop run bootstrap:gdpval -- --offline` to verify them with networking disabled. A failed download retains previously verified entries. To prepare another checkout of the same revision, copy only this public cache directory into its matching location. [GDPval work samples](datasets.md#try-a-published-gdpval-task) |
| Local model inference | Install LM Studio or Ollama, download the weights you intend to evaluate and start the local server. DASH discovers LM Studio on loopback port `1234` and Ollama on `11434`. Open **Workspace → Local runtimes** and refresh to see what is loaded. For a hosted or private OpenAI-compatible model, choose **Connect a model endpoint**, enter its base URL, exact model identifier and any required session key. [Connect models](models.md#connect-a-candidate) |
| Pi or Hermes agent samples | Start Docker with Compose and a loaded tool-calling model. Run `npm --prefix dash-desktop run agent:pi` for Pi or `npm --prefix dash-desktop run agent:compare` for Pi and Hermes. The repository includes the owners, tools, versioned prompts and Compose files. Each owner generates its local sample key during setup. Set `DASH_PI_MODEL` and, for Hermes, `DASH_AGENT_MODEL` if the loaded model differs from the sample default. [Agent setup and model address](agent-fixtures.md) |
| Opik trace publication | With Docker and Compose running, `npm --prefix dash-desktop run setup:local` downloads verified configuration and pinned service images, then records the local connection. Reopen DASH and review the destination. For a managed service, set `DASH_OPIK_API_URL` before starting DASH and supply `OPIK_API_KEY` if required. [Opik setup and destination](opik.md) |

### Open DASH from Finder on macOS

After `npm ci`, double-click **Open DASH.command** in `dash-desktop/`. It builds the workbench, installs the matching Electron executable from cache or download, and opens a local **DASH.app** launcher. Allow an internet connection on first launch if the runtime is uncached. To build without opening a window, run `npm run package:mac`. In Finder, choose **Go → Go to Folder** and enter `~/Applications/DASH.app`. This local destination keeps signed resources outside synced project folders. Building from another checkout updates the launcher to use that checkout. Keep the checkout and its dependencies on this Mac. Rebuild the launcher if you move the checkout or update DASH.

Finder shows the red D launcher. The running workbench uses the same Dock mark, the title **DASH — Domain Assessment & Scoring Harness**, and the tagline in **About DASH**. The launcher starts the installed Electron development runtime, which macOS may identify as Electron in system tools. Both launch methods use the existing DASH profile.

### When the desktop cannot open

If the startup dialog identifies the bundled catalogue, run `npm --prefix dash-desktop run bootstrap` from the repository root, then restart DASH. This rebuilds the shipped defaults and preserves your workspace. For an interrupted file read, make the checkout and installed dependencies available locally. For a permissions or disk error, check the workspace drive and profile folder. Keep the existing profile so its saved runs can be recovered. When a command says the running version is outdated, copy any unsaved objective or edits, quit DASH completely, and reopen the launcher. Opening the launcher while DASH is running focuses the existing process.

## Find an incorrect earnings figure

1. Open **Dataset run** and choose **Earnings release capture**.
2. Expand **Test the scenario grader with saved answers** and choose **Replay saved answers**. DASH scores eight bundled synthetic cases. An existing workspace can also have a model-backed grader enabled by default.
3. Under **Cases**, open **eps-gaap**. The source lists diluted GAAP EPS of **0.74** and adjusted diluted EPS of **0.85**. The recorded response selected **0.85** for a request that specified GAAP.
4. Read the expected answer, the recorded output and the grader’s explanation. The answer contains a figure from the release and still fails the requested accounting basis.

Replay exercises the grader with recorded outputs. To measure model latency, tokens or power, [connect a model](models.md) and [start a live dataset run](dataset-runs.md).
