// Run from Node or directly with the Electron binary that ships with DASH.
import { execFile, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { findDemoRuntime } from "./demo-runtime.ts";
import type { Bench as DashBench } from "../../dash-desktop/lib/bench.cjs";
import type { openWindow as openDashWindow, openWorkspaceWindow } from "../../dash-desktop/desktop.cjs";
import type { BrowserWindow } from "electron";

const self = fileURLToPath(import.meta.url);
const example = dirname(self);
const pi = process.argv.includes("--pi");
const versions = pi || process.argv.includes("--versions");
const samples = {
  pi: { provider:"pi", file:"pi/compose.yaml", project:"dash-pi-agent", service:"owner", port:18654 },
  hermes: { provider:"hermes", file:"hermes/versions.compose.yaml", project:"dash-packet-versions", service:"owner", port:18652 },
  single: { provider:"hermes", file:"hermes/compose.yaml", project:"dash-packet-agent", service:"agent", port:18651 },
} as const;
type Sample = (typeof samples)[keyof typeof samples];
const sample = pi ? samples.pi : versions ? samples.hermes : samples.single;
const selectedSamples:Sample[] = pi && process.argv.includes("--with-hermes") ? [sample,samples.hermes] : [sample];
const address = (owner:Sample) => "http://127.0.0.1:" + owner.port + "/v1";
const endpoint = address(sample);
const revision = "packet-review-v2";
const profileName = pi ? "DASH Pi Agent EvalBench" : versions ? "DASH Agent Versions Demo" : "DASH Commissioning Demo";
const launchRequestId = "d9982f19-a557-4fa4-90be-18e174972134";
const exec = promisify(execFile);
async function docker(args: string[]): Promise<string> {
  try {
    const { stdout } = await exec("docker", args, { timeout: 15000, maxBuffer: 64 * 1024, encoding: "utf8", windowsHide: true });
    return stdout.trim();
  } catch {
    throw Error("Check that Docker is running locally and the commissioning service is healthy with docker compose ps.");
  }
}

async function readProfileKey(owner:Sample) {
  const {port, project, service} = owner;
  const compose=resolve(example,"..",owner.file);
  const composeCommand="docker compose -f examples/"+owner.file;
  const context = await docker(["context", "show"]);
  const socket = !process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST ||
    await docker(["context", "inspect", context, "--format", "{{.Endpoints.docker.Host}}"]);
  if (!socket.startsWith("unix:///") && !socket.startsWith("npipe:////./pipe/")) {
    throw Error("Choose a local Docker context on this computer before connecting the example.");
  }
  const container = await docker(["compose", "-f", compose, "ps", "-q", service]);
  if (!/^[a-f0-9]{64}$/.test(container)) throw Error("Start the commissioning service with " + composeCommand + " up -d --build --wait.");
  const binding = await docker(["port", container, "8642/tcp"]);
  const health = await docker(["inspect", "--format", "{{.State.Health.Status}}", container]);
  const identity = await docker(["inspect", "--format", '{{index .Config.Labels "com.docker.compose.project"}}/{{index .Config.Labels "com.docker.compose.service"}}', container]);
  if (binding !== "127.0.0.1:" + port || health !== "healthy" || identity !== project + "/" + service) {
    throw Error("The commissioning service must be healthy and published on 127.0.0.1:" + port + ". Check " + composeCommand + " ps.");
  }
  const key = await docker(["exec", container, "cat", "/var/lib/packet-agent/profile-key"]);
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw Error("The commissioning agent key is unavailable. Check the agent service.");
  return key;
}

function acquireDemoProfile(): string | undefined {
  const { app }: typeof import("electron") = createRequire(import.meta.url)("electron");
  app.setName(profileName);
  const directory = join(app.getPath("appData"), profileName);
  // Chromium can initialize its session as soon as Electron emits ready. Isolate it before the first asynchronous read.
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  app.setPath("userData", directory);
  app.setPath("sessionData", directory);
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  return directory;
}

async function desktop(root: string, directory: string) {
  const require = createRequire(join(root, "package.json"));
  const { app, dialog }: typeof import("electron") = require("electron");
  let window: BrowserWindow | undefined;
  app.on("second-instance", () => {
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show(); window.focus();
    }
    console.log(versions ? "Agent EvalBench is already open." : "The demo is already open. Close its window before starting an explicit --next iteration.");
  });
  app.on("window-all-closed", () => app.quit());
  await app.whenReady();

  const { Bench }: { Bench: typeof DashBench } = require(join(root, "dist/lib/bench.cjs"));
  const ui: { openWindow: typeof openDashWindow; openWorkspaceWindow?: typeof openWorkspaceWindow } = require(join(root, "dist/desktop.cjs"));
  if (versions && !ui.openWorkspaceWindow) throw Error("Build the current DASH desktop to open Agent EvalBench.");
  const bench = new Bench(join(directory, "dash.sqlite"));
  let runId: string | undefined, incident: string | undefined;
  try {
    const name = "commissioning-packets.jsonl";
    const cases = await readFile(resolve(example, "../../docs/reader/src", name), "utf8");
    const datasetId = bench.import("reference", name, cases, {
      industry: "Manufacturing", family: "Robot cell commissioning packets", category: "Commissioning records",
      tags: ["synthetic"], source: "Synthetic packet register", parentId: null, changeNote: "",
    });
    const common = { intent: "create", industry: "Manufacturing", category: "Commissioning records", threshold: 1 };
    const graderIds = [
      bench.graders.save({ ...common, name: "Correct commissioning disposition", type: "field",
        criteria: JSON.stringify({ outputField: "disposition", referenceField: "disposition" }) }, []),
      bench.graders.save({ ...common, name: "Commissioning register consulted", type: "trajectory", criteria: "lookup_packet" }, []),
    ];
    const last = versions ? undefined : bench.list().runs.find(row => {
      if (row.datasetId !== datasetId) return false;
      const manifest = bench.detail(row.id).manifest;
      const [agent] = manifest.candidates;
      const pinned = manifest.graders.filter(grader => !grader.library?.automatic);
      return manifest.candidates.length === 1 && agent?.kind === "agent" && agent.endpoint === endpoint &&
        agent.revision === revision && manifest.datasetScorer === "selected-graders" && pinned.length === graderIds.length &&
        graderIds.every(id => pinned.some(grader => grader.id === id));
    });
    runId = last?.id;
    if (!versions && ui.openWorkspaceWindow) window = await ui.openWorkspaceWindow(bench);
    try {
      if (versions) {
        for (const owner of selectedSamples) {
          const key=await readProfileKey(owner);
          const baseUrl=address(owner);
          await bench.agentEndpoints.connect({ baseUrl, key, provider:owner.provider });
          const available = bench.agentEndpoints.list().filter(agent => agent.provider===owner.provider &&
            agent.flow?.id==="commissioning" && agent.flow.endpoint===baseUrl && agent.flow.available && agent.toolEvents && !agent.needsKey);
          if (!["v1","v2"].every(label => available.some(agent => agent.flow?.label===label && agent.model==="packet-review-"+label))) {
            throw Error("Check the published commissioning versions at "+baseUrl+". The example needs v1 and v2 with tool events.");
          }
        }
      } else {
        const key=await readProfileKey(sample);
        const id = await bench.agentEndpoints.connect({ baseUrl: endpoint, key, revision });
        if (!bench.agentEndpoints.list().some(agent => agent.id === id && agent.model === revision && agent.toolEvents && !agent.needsKey)) {
          throw Error("The endpoint must identify the packet-review-v2 agent with recorded tool events.");
        }
        if (!last || process.argv.includes("--next")) {
          runId = await bench.startReviewed({ mode: "dataset", datasetId, datasetScorer: "selected-graders", candidateIds: [id], graderIds,
            launchRequestId: last ? randomUUID() : launchRequestId, ...(last && { lineageParentId: last.id }) }, async () => false);
          console.log("Started commissioning run " + runId);
          // Earlier DASH desktop builds construct their own workspace. Finish and close this writer before opening its report.
          if (!ui.openWorkspaceWindow) await bench.active?.done;
        }
      }
    } catch (error) {
      incident = error instanceof Error ? error.message : "Check the commissioning agent's Docker status.";
    }
    if (versions && ui.openWorkspaceWindow) window = await ui.openWorkspaceWindow(bench);
  } finally {
    if (!window) bench.db.close();
  }
  window ??= await ui.openWindow();
  window.on("page-title-updated", event => event.preventDefault());
  window.setTitle(versions ? "DASH · Agent EvalBench" : "DASH · Commissioning agent demo");
  if (versions || runId) {
    if (runId && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(runId)) throw Error("The saved commissioning run ID is invalid.");
    if (window.webContents.getURL().split("#")[0] !== pathToFileURL(join(root, "dist/ui/index.html")).href) {
      throw Error("DASH could not verify its local report page.");
    }
    // Use DASH’s in-document report route. A second file navigation is blocked by the desktop window.
    await window.webContents.executeJavaScript("location.hash=" + JSON.stringify(versions ? "eval-agent" : "run/" + runId));
    console.log(versions ? "Agent EvalBench · " + directory : "Commissioning run " + runId + " · " + directory);
  }
  if (incident) {
    console.error(incident);
    await dialog.showMessageBox(window, { type: "warning", message: versions ? "The demo could not connect to both commissioning revisions" : "The commissioning agent could not connect or start a new run",
      detail: incident + " Close the demo window and rerun the command after fixing the connection." + (versions ? "" : " An existing report remains available."), buttons: ["OK"] });
  }
}

async function launch() {
  if (versions && process.argv.includes("--next")) throw Error("Use --versions to open Agent EvalBench and choose a comparison there. Use --next by itself for a commissioning iteration.");
  const directory = process.versions.electron ? acquireDemoProfile() : undefined;
  if (process.versions.electron && !directory) return;
  const root = await findDemoRuntime(resolve(example, "../../dash-desktop"), { versions, pi });
  if (directory) return desktop(root, directory);
  const binary: unknown = createRequire(join(root, "package.json"))("electron");
  if (typeof binary !== "string") throw Error("The selected DASH runtime is missing its Electron executable.");
  const child = spawn(binary, [self, ...process.argv.slice(2)], { stdio: "inherit", env: { ...process.env, DASH_DESKTOP_DIR: root } });
  process.exitCode = await new Promise<number>((done, fail) => {
    child.once("error", fail);
    child.once("exit", code => done(code ?? 1));
  });
}

// Electron emits ready after entry-module evaluation. Waiting at the top level would deadlock its startup.
void launch().catch(error => {
  console.error(error instanceof Error ? error.message : "DASH could not open the commissioning example.");
  if (process.versions.electron) createRequire(import.meta.url)("electron").app.exit(1);
  else process.exitCode = 1;
});
