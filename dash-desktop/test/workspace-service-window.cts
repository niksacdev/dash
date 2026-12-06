import {createWorkspaceService} from "../../packages/service/dist/lib/workspace-runtime.cjs";
import assert from "node:assert/strict";
import {execFile,fork} from "node:child_process";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import {existsSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {mock} from "node:test";
import {z} from "zod";
import {Bench} from "../../packages/service/dist/lib/bench.cjs";
import {openWorkspace,workspaceOperations} from "@dash/service";
import {modelTransport,prepareQuick,privateMarker,publicTask,savedOutcome} from "../../packages/service/dist/test/workspace-service-fixture.cjs";
import {present,withoutPower} from "../../packages/service/dist/test/runtime-fixtures.cjs";

async function prepareInNode(profileDirectory:string){
  assert.equal(process.versions.electron,undefined);
  const {adapters,calls}=modelTransport();
  const row={case_id:"incoming",dataset_version:"1",split:"development",prompt:publicTask,reference:"HOLD",sme_rationale:privateMarker};
  const service=openWorkspace({profileDirectory,adapters,backgroundProcessing:false,
    host:{chooseDatasetFile:async()=>({name:"receiving.jsonl",text:JSON.stringify(row)})}});
  try {
    const id=await service.invoke("start",await prepareQuick(service));
    await service.waitForRun(id);
    assert.equal((await service.invoke("detail",id)).status,"completed");
    assert.equal(calls.length,2);
    const imported=present(await service.invoke("import","reference"));
    const datasetId=await service.invoke("commitImport",imported.token,{industry:"Manufacturing",family:"Receiving",category:"Intake",
      tags:[],source:"Synthetic",changeNote:"",parentId:null});
    const datasetRun=await service.invoke("start",{mode:"dataset",datasetId,candidateScope:"models",candidateIds:calls.map(c=>c.id),
      graderIds:[],animation:false,datasetScorer:"exact-reference"});
    await service.waitForRun(datasetRun);
    const outcome=await service.invoke("detail",datasetRun);
    assert.equal(outcome.status,"completed");assert.deepEqual(outcome.results.map(r=>r.score?.pass).sort(),[false,true]);
    assert.equal(calls.length,4);
    return {quick:id,dataset:datasetRun};
  } finally {await service.close();}
}

async function holdRunInNode(profileDirectory:string,sourceRun:string){
  assert.equal(process.versions.electron,undefined);
  const {adapters,calls}=modelTransport();
  const invoke=adapters.invoke;
  let admit=()=>{},finish=()=>{};
  const admitted=new Promise<void>(resolve=>{admit=resolve;});
  const allowFinish=new Promise<void>(resolve=>{finish=resolve;});
  adapters.invoke=async(...args)=>{admit();await allowFinish;return invoke(...args);};
  const service=openWorkspace({profileDirectory,adapters,backgroundProcessing:false});
  try {
    const previous=await service.invoke("detail",sourceRun);
    await service.invoke("refresh");
    const run=await service.invoke("start",{mode:"dataset",datasetId:previous.manifest.datasetId,candidateScope:"models",
      candidateIds:[previous.manifest.candidates[0].id],graderIds:[],datasetScorer:"exact-reference",animation:false});
    await admitted;
    const release=once(process,"message");
    assert.ok(process.send);
    process.send("live-case");
    const [message]=await release;
    assert.equal(message,"finish");
    assert.equal((await service.invoke("detail",run)).status,"running");
    finish();
    await service.waitForRun(run);
    assert.equal((await service.invoke("detail",run)).status,"completed");
    assert.equal(calls.length,1);
  } finally {finish();await service.close();if(process.connected)process.disconnect?.();}
}

async function whileNodeHoldsCase(directory:string,sourceRun:string,check:()=>Promise<void>){
  const child=fork(__filename,["--hold",directory,sourceRun],{execPath:"node",execArgv:[],timeout:30000,killSignal:"SIGKILL"});
  const exited=once(child,"exit");
  try {
    const [state]=await Promise.race([once(child,"message"),exited]);
    assert.equal(state,"live-case");
    await check();
    child.send("finish");
    const [code,signal]=await exited;
    assert.equal(code,0);assert.equal(signal,null);
  } finally {
    if(child.exitCode===null && child.signalCode===null)child.kill("SIGKILL");
    await exited;
  }
}

async function checkDesktop(directory:string,sources:{quick:string;dataset:string}){
  const {app,BrowserWindow}=await import("electron");
  app.setPath("userData",directory);
  app.setAppLogsPath(join(directory,"logs"));
  app.dock?.hide();
  app.on("browser-window-created",(_e,window)=>{window.show=()=>{};});
  delete process.env.DASH_OTLP_ENDPOINT;
  globalThis.fetch=async()=>{throw Error("Synthetic offline workspace");};
  const sourceId=sources.quick;
  await app.whenReady();
  await whileNodeHoldsCase(directory,sources.dataset,async()=>{
    const desktop=await import("../dist/desktop.cjs");
    await assert.rejects(desktop.openWorkspaceWindow(),/workspace is already open/i);
    assert.equal(desktop.currentWindow(),null);
  });
  const {adapters,calls}=modelTransport();
  const bench=new Bench(join(directory,"dash.sqlite"),adapters,withoutPower);
  const window=await (await import("../dist/desktop.cjs")).openWorkspaceWindow(options=>createWorkspaceService(bench,options,()=>{}));
  const js=(source:string):Promise<unknown>=>window.webContents.executeJavaScript(source);
  // Headless and preloaded surfaces must agree on every public command, including new ones.
  assert.deepEqual(await js("Object.keys(window.dash).sort()"),[...workspaceOperations,"onPlanningStage","onJudgeReadinessDismissed"].sort());
  assert.equal(await js("typeof window.dash.dispatch"),"undefined");
  const foreign=new BrowserWindow({show:false,webPreferences:{preload:join(__dirname,"../dist/preload.cjs"),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  try {
    await foreign.loadURL("about:blank");
    await assert.rejects(foreign.webContents.executeJavaScript("window.dash.list()"),/Invalid sender/);
  } finally {foreign.destroy();}
  await js("window.dash.refresh()");
  const readDetail=(id:string):Promise<UiRunDetail>=>window.webContents.executeJavaScript("window.dash.detail("+JSON.stringify(id)+")");
  const original=await readDetail(sourceId);
  assert.equal(original.status,"completed");assert.equal(calls.length,0);
  const approved=present(original.manifest.approvedPrompt);
  const grader=present(original.manifest.graders.find(g=>g.name==="Receiving disposition"));
  const request:UiStartRun={mode:"quick",candidateScope:"models",datasetId:null,approvedPromptId:approved.id,
    candidateIds:original.manifest.candidates.map(m=>m.id),graderIds:[grader.id],
    measureGraders:approved.metrics.map(metric=>({metric,kind:"saved",graderId:grader.id})),expectedAnswer:privateMarker,animation:false};
  const id=z.uuid().parse(await js("window.dash.start("+JSON.stringify(request)+")"));
  await bench.active?.done;
  const desktop=await readDetail(id);
  assert.equal(desktop.status,"completed");assert.notEqual(id,sourceId);
  assert.deepEqual(savedOutcome(desktop),savedOutcome(original));
  assert.equal(calls.length,2);
  assert.ok(calls.every(call=>call.input.includes(publicTask) && !call.input.includes(privateMarker)));
  const dataset=await readDetail(sources.dataset);
  const datasetRequest:UiStartRun={mode:"dataset",datasetId:dataset.manifest.datasetId,candidateScope:"models",
    candidateIds:dataset.manifest.candidates.map(m=>m.id),graderIds:[],animation:false,datasetScorer:"exact-reference"};
  const datasetRun=z.uuid().parse(await js("window.dash.start("+JSON.stringify(datasetRequest)+")"));
  await bench.active?.done;
  const secondDataset=await readDetail(datasetRun);
  assert.equal(secondDataset.status,"completed");
  assert.deepEqual(savedOutcome(secondDataset),savedOutcome(dataset));
  assert.equal(calls.length,4);
  assert.ok(calls.every(call=>!call.input.includes(privateMarker)));
  const requestId=randomUUID();
  const eventRequest={mode:"quick",domain:"Manufacturing",objective:publicTask,metrics:"",requestId};
  const seen=await js("(async()=>{const events=[];window.dash.onPlanningStage(e=>{if(e.requestId==="+JSON.stringify(requestId)+")events.push(e.status)});"+
    "await window.dash.suggestMetrics("+JSON.stringify(eventRequest)+");return events;})()");
  assert.ok(z.array(z.string()).parse(seen).includes("succeeded"));
  // A lost document cannot pass a judge decision to the next document in the same window.
  adapters.probeChatJudge=async()=>{throw Error("PRIVATE_JUDGE_DIAGNOSTIC");};
  const startWithMissing=()=>js("globalThis.reviewDeclined=false;void window.dash.start("+JSON.stringify(request)+").then(id=>{globalThis.reviewedRun=id},()=>{globalThis.reviewDeclined=true});true");
  const waitFor=async(expression:string,label:string)=>{
    const until=Date.now()+10000;
    while(Date.now()<until){if(await js(expression))return;await new Promise(resolve=>setTimeout(resolve,25));}
    throw Error(label);
  };
  const modal="document.querySelector('#judge-readiness')?.matches(':modal')";
  const before=bench.list().runs.length;
  await startWithMissing();await waitFor(modal,"The pinned judge needs review");
  assert.ok(!z.string().parse(await js("document.querySelector('#judge-readiness').textContent")).includes("PRIVATE_JUDGE_DIAGNOSTIC"));
  const loaded=once(window.webContents,"did-finish-load");window.webContents.reload();await loaded;
  assert.equal(bench.list().runs.length,before);
  assert.equal(calls.length,4);
  await startWithMissing();await waitFor(modal,"The reloaded window gets a fresh decision");
  await js("document.querySelector('#judge-readiness button[value=cancel]').click()");
  await waitFor("globalThis.reviewDeclined","Cancel returns a declined launch");
  assert.equal(bench.list().runs.length,before);assert.equal(calls.length,4);
  const client=window.webContents.debugger;client.attach();
  const affirmative='#judge-readiness button[value=continue]';
  const pointer=async(selector:string)=>{
    const point=z.object({x:z.number(),y:z.number()}).parse(await js("(()=>{const r=document.querySelector("+JSON.stringify(selector)+").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()"));
    for(const type of ["mousePressed","mouseReleased"])await client.sendCommand("Input.dispatchMouseEvent",{type,button:"left",clickCount:1,...point});
  };
  const key=async(key:string,code:number)=>{
    for(const type of ["keyDown","keyUp"])await client.sendCommand("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode:code,...(key==="Enter" && type==="keyDown" && {text:"\r"})});
  };
  try {
    await startWithMissing();await waitFor(modal,"A new launch asks again after Cancel");
    await js("document.querySelector("+JSON.stringify(affirmative)+").click()");
    assert.equal(await js(modal),true);
    await js("document.querySelector('#judge-readiness').close('continue')");
    await waitFor("globalThis.reviewDeclined","Scripted dismissal returns to setup");
    assert.equal(bench.list().runs.length,before);assert.equal(calls.length,4);
    await startWithMissing();await waitFor(modal,"Review after scripted dismissal");
    // An unrelated real click must not authorize the page to infer a positive reply.
    await js("document.querySelector('#judge-readiness button[value=cancel]').addEventListener('click',()=>document.querySelector("+JSON.stringify(affirmative)+").click(),{once:true})");
    await pointer("#judge-readiness button[value=cancel]");
    await waitFor("globalThis.reviewDeclined","Trusted Cancel still declines");
    assert.equal(bench.list().runs.length,before);assert.equal(calls.length,4);
    await startWithMissing();await waitFor(modal,"Review with the exact issued copy");
    await js("document.querySelector("+JSON.stringify(affirmative)+").textContent='Preview these scores'");
    await pointer(affirmative);
    assert.equal(await js(modal),true,"A relabeled control cannot collect consent");
    await js("document.querySelector('#judge-readiness').close()");
    await waitFor("globalThis.reviewDeclined","Dismissing the relabeled prompt declines");
    await startWithMissing();await waitFor(modal,"Review with the current document");
    await js("document.querySelector('#judge-readiness').remove()");
    await waitFor("globalThis.reviewDeclined","Removing the issued dialog declines its launch");
    assert.equal(bench.list().runs.length,before);assert.equal(calls.length,4);
    for(const method of ["keyboard","pointer"]){
      await js("delete globalThis.reviewedRun");
      await startWithMissing();await waitFor(modal,"Explicit approval by "+method);
      if(method==="keyboard"){
        await key("Tab",9);
        assert.equal(await js("document.activeElement===document.querySelector("+JSON.stringify(affirmative)+")"),true);
        await key("Enter",13);
      }else await pointer(affirmative);
      await waitFor("typeof globalThis.reviewedRun==='string'","Trusted "+method+" activation admits a run");
      const reviewedId=z.uuid().parse(await js("globalThis.reviewedRun"));
      await bench.active?.done;
      const reviewed=await readDetail(reviewedId);
      assert.deepEqual(bench.detail(reviewedId).manifest.skippedJudges,[{graderId:grader.id,issue:"unverified"}]);
      const scores=present(reviewed.report?.metrics.find(metric=>metric.id===grader.id));
      assert.ok(present(scores.caseScores)[0].values.every(value=>value.score===null && value.reason.includes("operator continued")));
    }
    assert.equal(calls.length,8);assert.equal(bench.list().runs.length,before+2);
  }finally{client.detach();}
  console.log("Node and authenticated Electron returned matching pinned Quick and Dataset outcomes. Verified profile ownership during active inference, workspace command names, planning events and foreign-window rejection.");
}

// Let the outer Node process remove Chromium's profile after Electron has exited.
async function exerciseBothHosts(){
  const appData=mkdtempSync(join(tmpdir(),"dash-node-electron-api-"));
  const directory=join(appData,"DASH Commissioning Demo");
  try {
    const source=await prepareInNode(directory);
    const electron=z.string().parse(require("electron"));
    assert.equal(existsSync(join(directory,"logs")),false);
    await whileNodeHoldsCase(directory,source.dataset,async()=>{
      await assert.rejects(promisify(execFile)(electron,[__filename,"--demo",appData],{
        timeout:30000,killSignal:"SIGKILL",env:{...process.env,DASH_DESKTOP_DIR:resolve(__dirname,"..")}
      }),error=>error instanceof Error && "code" in error && error.code===1 &&
          "stderr" in error && typeof error.stderr==="string" && /workspace is already open/i.test(error.stderr));
    });
    assert.equal(existsSync(join(directory,"logs")),false,"A rejected demo must not start a journal in the live profile");
    const offline=await promisify(execFile)(electron,[__filename,"--demo-offline",appData,"--versions"],{
      timeout:30000,killSignal:"SIGKILL",env:{...process.env,DASH_DESKTOP_DIR:resolve(__dirname,".."),DASH_OTLP_ENDPOINT:"",
        DOCKER_CONTEXT:"",DOCKER_HOST:"https://unsupported.invalid"}
    });
    assert.match(offline.stdout,/Versioned demo retained the commissioning dataset and graders/);
    const {stdout}=await promisify(execFile)(electron,[__filename,"--desktop",directory,source.quick,source.dataset],{timeout:60000,killSignal:"SIGKILL"});
    process.stdout.write(stdout);
  } finally {rmSync(appData,{recursive:true,force:true,maxRetries:3,retryDelay:30});}
}

if(process.argv[2]==="--demo" || process.argv[2]==="--demo-offline"){
  // Run the shipped example script against a disposable appData root and its real persistent profile name.
  const {app,dialog}:typeof import("electron")=require("electron");
  app.setPath("appData",z.string().min(1).parse(process.argv[3]));
  if(process.argv[2]==="--demo-offline"){
    app.on("browser-window-created",(_event,window)=>{window.show=()=>{};});
    mock.method(dialog,"showMessageBox",async(window:import("electron").BrowserWindow,options:import("electron").MessageBoxOptions)=>{
      assert.match(options.message,/could not connect/);
      assert.equal(new URL(window.webContents.getURL()).hash,"#eval-agent");
      const state:UiState=await window.webContents.executeJavaScript("window.dash.list()");
      assert.ok(state.datasets.some(d=>d.name==="commissioning-packets.jsonl"));
      assert.ok(state.graders.some(g=>g.name==="Commissioning register consulted"));
      assert.ok(state.graders.some(g=>g.name==="Correct commissioning disposition"));
      assert.equal(state.runs.length,0);
      console.log("Versioned demo retained the commissioning dataset and graders in its authenticated workspace.");
      setImmediate(()=>app.quit());
      return {response:0,checkboxChecked:false};
    });
  }
  void import(pathToFileURL(resolve(__dirname,"../../examples/hermes/demo.mts")).href)
    .catch(error=>{console.error(error);app.exit(1);});
} else if(process.argv[2]==="--hold"){
  void holdRunInNode(z.string().min(1).parse(process.argv[3]),z.uuid().parse(process.argv[4]))
    .catch(e=>{console.error(e);if(process.connected)process.disconnect?.();process.exitCode=1;});
} else if(process.argv[2]==="--desktop"){
  const sources={quick:z.uuid().parse(process.argv[4]),dataset:z.uuid().parse(process.argv[5])};
  void checkDesktop(z.string().min(1).parse(process.argv[3]),sources).then(async()=>{(await import("electron")).app.quit();},async e=>{console.error(e);(await import("electron")).app.exit(1);});
} else {
  void exerciseBothHosts().catch(e=>{console.error(e);process.exitCode=1;});
}
