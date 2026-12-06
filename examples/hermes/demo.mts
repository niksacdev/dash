// Run from Node or directly with the Electron binary that ships with DASH.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { localAgentSamples as samples, readSampleProfileKey, sampleAddress as address, type LocalAgentSample } from "../../packages/service/lib/sample-owner-key.mts";
import { findDemoRuntime } from "./demo-runtime.ts";
import type { desktopWorkspace } from "../../dash-desktop/dist/desktop.cjs";
import type { openWindow as openDashWindow } from "../../dash-desktop/dist/desktop.cjs";
import type { BrowserWindow } from "electron";

const self = fileURLToPath(import.meta.url);
const example = dirname(self);
const pi = process.argv.includes("--pi");
const versions = pi || process.argv.includes("--versions");
const sample = pi ? samples.pi : versions ? samples.hermes : samples.single;
const selectedSamples:LocalAgentSample[] = pi && process.argv.includes("--with-hermes") ? [sample,samples.hermes] : [sample];
const endpoint = address(sample);
const revision = "packet-review-v2";
const profileName = pi ? "DASH Pi Agent EvalBench" : versions ? "DASH Agent Versions Demo" : "DASH Commissioning Demo";
const launchRequestId = "d9982f19-a557-4fa4-90be-18e174972134";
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

  const ui:{desktopWorkspace:typeof desktopWorkspace;openWindow:typeof openDashWindow}=require(join(root,"dist/desktop.cjs"));
  if(typeof ui.desktopWorkspace!=="function")throw Error("Build the current DASH desktop to open the demo in its owned workspace.");
  const workspace=ui.desktopWorkspace();
  try {
    const name="commissioning-packets.jsonl";
    const cases=await readFile(resolve(example,"../../docs/reader/src",name),"utf8");
    const preview=await workspace.invoke("import","reference",{name,text:cases});
    if(!preview)throw Error("The commissioning dataset import was canceled.");
    const datasetId=await workspace.invoke("commitImport",preview.token,{
      industry:"Manufacturing",family:"Robot cell commissioning packets",category:"Commissioning records",
      tags:["synthetic"],source:"Synthetic packet register",parentId:null,changeNote:"",
    });
    const common={intent:"create",industry:"Manufacturing",category:"Commissioning records",threshold:1} as const;
    const graderIds=[
      await workspace.invoke("saveGrader",{...common,name:"Correct commissioning disposition",type:"field",
        criteria:JSON.stringify({outputField:"disposition",referenceField:"disposition"})}),
      await workspace.invoke("saveGrader",{...common,name:"Commissioning register consulted",type:"trajectory",criteria:"lookup_packet"}),
    ];
    let runId:string|undefined,incident:string|undefined;
    if(!versions){
      for(const row of (await workspace.invoke("list")).runs){
        if(row.datasetId!==datasetId)continue;
        const {manifest}=await workspace.invoke("detail",row.id);
        const [agent]=manifest.candidates;
        const pinned=manifest.graders.filter(grader=>!grader.library?.automatic);
        if(manifest.candidates.length===1 && agent?.kind==="agent" && agent.endpoint===endpoint &&
            agent.revision===revision && manifest.datasetScorer==="selected-graders" && pinned.length===graderIds.length &&
            graderIds.every(id=>pinned.some(grader=>grader.id===id))){runId=row.id;break;}
      }
      window=await ui.openWindow();
    }
    try{
      if(versions){
        for(const owner of selectedSamples){
          const key=await readSampleProfileKey(owner),baseUrl=address(owner);
          await workspace.invoke("connectAgent",{baseUrl,key,provider:owner.provider});
          const endpoints=(await workspace.invoke("list")).agentEndpoints ?? [];
          const available=endpoints.filter(agent=>agent.provider===owner.provider && agent.flow?.id==="commissioning" &&
            agent.flow.endpoint===baseUrl && agent.flow.available && agent.toolEvents && !agent.needsKey);
          if(!["v1","v2"].every(label=>available.some(agent=>agent.flow?.label===label && agent.model==="packet-review-"+label)))
            throw Error("Check the published commissioning versions at "+baseUrl+". The example needs v1 and v2 with tool events.");
        }
      }else{
        const key=await readSampleProfileKey(sample);
        const id=await workspace.invoke("connectAgent",{baseUrl:endpoint,key,revision});
        const endpoints=(await workspace.invoke("list")).agentEndpoints ?? [];
        if(!endpoints.some(agent=>agent.id===id && agent.model===revision && agent.toolEvents && !agent.needsKey))
          throw Error("The endpoint must identify the packet-review-v2 agent with recorded tool events.");
        if(!runId || process.argv.includes("--next")){
          runId=await workspace.invoke("start",{mode:"dataset",datasetId,datasetScorer:"selected-graders",candidateIds:[id],graderIds,animation:false,
            launchRequestId:runId ? randomUUID() : launchRequestId,...(runId && {lineageParentId:runId})});
          console.log("Started commissioning run "+runId);
        }
      }
    }catch(error){
      incident=error instanceof Error ? error.message : "Check the commissioning agent's Docker status.";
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
  } catch(error){
    await workspace.close();
    throw error;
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
