import {checkKeyboardWindow} from "./keyboard-window.cjs";
import {createWorkspaceService} from "../../packages/service/dist/lib/workspace-runtime.cjs";
import {launchEvaluation,type EvaluationLaunchRequest} from "../../packages/service/dist/lib/evaluation-launch.cjs";
import {operationCounts} from "../../packages/service/dist/test/monitor-observations.cjs";
import {checkPlatformTraceWindow} from "./platform-traces-window-smoke.cjs";
import {checkLargeRunWindow} from "./run-window-smoke.cjs";
import {checkKnowledgeWindow} from "./expert-knowledge-window-smoke.cjs";
import {checkProviderReasoning} from "./provider-reasoning-smoke.cjs";
import {checkDatasetSourceEntry} from "./dataset-source-window.cjs";
import {checkGdpvalWindow} from "./gdpval-window-smoke.cjs";
import {checkOverviewTour} from "./overview-tour-smoke.cjs";
import {checkRerunSharing} from "./rerun-sharing-smoke.cjs";
import * as providers from "../../packages/service/dist/lib/providers.cjs";
import {checkExpertLog} from "./expert-log-smoke.cjs";
import {app, BrowserWindow, ipcMain, nativeImage, shell} from "electron";
import {once} from "node:events";
import {existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync} from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import assert from "node:assert/strict";
import {mock} from "node:test";
import {z} from "zod";
import loadTransport = require("../../packages/service/dist/lib/lmstudio-load.cjs");
import {Bench,replayCandidate} from "../../packages/service/dist/lib/bench.cjs";
import {appMonitor} from "../../packages/service/dist/lib/application-monitor.cjs";
import {Graders} from "../../packages/service/dist/lib/graders.cjs";
import {OpikExperiments} from "../../packages/service/dist/lib/opik-experiments.cjs";
import power = require("../../packages/service/dist/lib/power.cjs");
import journal = require("../../packages/service/dist/lib/operations-log.cjs");
import deviceStats = require("../../packages/service/dist/lib/device-stats.cjs");

type RendererEval = (source:string)=>Promise<unknown>;
const pointShape=z.object({x:z.number(),y:z.number()});
const sizeShape=z.object({width:z.number(),height:z.number()});
const rectShape=sizeShape.extend({left:z.number(),right:z.number(),top:z.number(),bottom:z.number()});
const temporary = mkdtempSync(path.join(os.tmpdir(), "dash-desktop-smoke-"));
app.setPath("userData", temporary);
delete process.env.DASH_OTLP_ENDPOINT;
app.dock?.hide();
// Map the test window so the native compositor can capture it without activating the app.
app.on("browser-window-created", (_event, win) => { win.show = () => win.showInactive(); });
globalThis.fetch = async () => { throw Error("Offline replay test"); };
mock.method(power,"readPower",async ():ReturnType<typeof power.readPower>=>({watts:null,source:"QA",at:new Date().toISOString()}));

// Delay only the first readiness observation; the native worker still opens and writes its journal.
const startJournal=journal.startOperationsLog;
let confirmJournal:()=>Promise<void>=async()=>{throw Error("The desktop did not start its operations journal.");};
mock.method(journal,"startOperationsLog",(directory:string)=>{
  const sink=startJournal(directory);
  const pending=mock.getter(sink,"starting",()=>true);
  confirmJournal=async()=>{assert.equal(await sink.ready,true);pending.mock.restore();};
  return sink;
});
const actualSampler = deviceStats.createDeviceSampler;
let detailedSamples = 0;
const countedSampler:typeof actualSampler = options => {
  const sample = actualSampler(options);
  return () => { detailedSamples++; return sample(); };
};
mock.method(deviceStats,"createDeviceSampler",countedSampler);
const delay = (ms:number) => new Promise(resolve => setTimeout(resolve, ms));

async function checkSavedModelTiming(bench:Bench,js:RendererEval,wait:(check:string)=>Promise<void>) {
  const id="timing-sources-fixture",candidate={id:"local-timing",model:"Timing fixture",kind:"model",provider:"lmstudio"};
  const caseIds=["both","observed","invalid","old-other-instance","old-unknown-round","unmatched"],created="2026-02-01T00:00:00Z";
  const manifest={id,format:2,created,title:"Timing sources fixture",mode:"dataset",fixture:false,candidates:[candidate],caseIds,pack:null,
    graders:[],prompt:null,datasetId:null,datasetVersion:null,split:null,policyHash:null,promptHash:"fixture",caseSetHash:"fixture",
    parameters:{},animation:false,device:{platform:"darwin",arch:"arm64",release:"fixture"}};
  const timings=[
    {first_token_ms:70,provider_first_token_ms:20.5,provider_ttft_scope:"single-prediction",model_instance_id:candidate.model},
    {first_token_ms:90},{first_token_ms:-10,provider_first_token_ms:"bad"},
    {provider_first_token_ms:8,model_instance_id:"previous-instance"},{provider_first_token_ms:9,model_instance_id:candidate.model},
    {provider_first_token_ms:10,model_instance_id:"different-model",provider_ttft_scope:"single-prediction"},
  ];
  bench.db.prepare("INSERT INTO runs VALUES(?,?,?,?)").run(id,created,"completed",JSON.stringify(manifest));
  try {
    for(const [i,caseId] of caseIds.entries()){
      const trace={id:id+caseId,runId:id,candidateId:candidate.id,caseId,started:created,steps:[]};
      const row={caseId,candidateId:candidate.id,output:"{}",error:null,score:{pass:true,reasons:[]},trace,telemetry:{latency_ms:150,...timings[i]}};
      bench.db.prepare("INSERT INTO results VALUES(?,?,?,?)").run(id,candidate.id,caseId,JSON.stringify(row));
    }
    for(const gradingCount of [0,1,2]){
      const candidatePartials=caseIds.slice(0,2).map((caseId,i)=>({caseId,candidateId:candidate.id,
        ...(i<gradingCount && {grading:{name:"Published content",version:1}})}));
      const live={status:"running",manifest,results:[],assessments:[],liveLaneProgressVersion:1,candidatePartials};
      const status=await js("new DOMParser().parseFromString(executionProgress("+JSON.stringify(live)+"),'text/html').querySelector('[role=status]').textContent");
      assert.equal(status,"2 executions in progress · "+gradingCount+" being graded");
    }
    const agents=["v2","v3"].map(id=>({id,model:id,provider:"pi",kind:"agent"}));
    const comparison={status:"running",results:[],assessments:[],manifest:{...manifest,candidates:agents,caseIds:["same-input"]},
      liveLaneProgressVersion:1,candidatePartials:agents.map((c,i)=>({candidateId:c.id,caseId:"same-input",agentProgress:{
        status:"running",remoteRunId:"remote-"+c.id,work:{kind:"model",phase:"started",turn:1},
        contact:{state:i?"retrying":"confirmed",lastReplyAt:new Date().toISOString()}}}))};
    const liveText=String(await js("new DOMParser().parseFromString(executionProgress("+JSON.stringify(comparison)+"),'text/html').body.textContent"));
    assert.match(liveText,/1 input case × 2 agent releases = 2 planned executions/);
    assert.match(liveText,/Pi model turn 1 started/);
    assert.match(liveText,/Last status reply at/);assert.match(liveText,/Status check failed · retrying/);
    await js("location.hash='developer/"+id+"'");
    const cell=(heading:string,row:string)=>"(()=>{for(const t of document.querySelectorAll('table')){const col=[...t.querySelectorAll('th')].findIndex(h=>h.textContent==="+JSON.stringify(heading)+");if(col<0)continue;const r=[...t.querySelectorAll('tbody tr')].find(r=>r.cells[0].textContent==="+JSON.stringify(row)+");if(r)return r.cells[col].textContent;}})()";
    await wait(cell("Model TTFT","both")+"==='20.5 ms'");
    assert.equal(await js(cell("DASH first visible output","both")),"70 ms");
    for(const unverified of ["observed","old-other-instance","old-unknown-round","unmatched"])assert.equal(await js(cell("Model TTFT",unverified)),"—");
    assert.equal(await js(cell("DASH first visible output","invalid")),"—");
    assert.equal(await js(cell("Median model TTFT",candidate.model)),"20.5 ms (1/6)");
    assert.equal(await js(cell("Median DASH first visible output",candidate.model)),"80 ms (2/6)");
    const card=async(timing:Record<string,number>)=>String(await js("new DOMParser().parseFromString(planningQueryRow("+JSON.stringify({stage:"Review",model:"test",status:"succeeded",...timing})+"),'text/html').body.textContent"));
    assert.match(await card({modelTtftMs:3.75,firstVisibleOutputMs:9}),/Model TTFT3.75 msDASH first visible output9 ms/);
    const historical=await card({firstTokenMs:15});
    assert.match(historical,/source unrecorded.*15 ms/);assert.doesNotMatch(historical,/Model TTFT|DASH first visible output/);
  } finally {
    bench.db.prepare("DELETE FROM results WHERE run=?").run(id);
    bench.db.prepare("DELETE FROM runs WHERE id=?").run(id);
  }
}

async function checkCaseConcurrency(service:ReturnType<typeof createWorkspaceService>,window:BrowserWindow,js:RendererEval,wait:(check:string)=>Promise<void>) {
  const form="document.querySelector('#case-concurrency')";
  const select=form+"?.querySelector('select')",button=form+"?.querySelector('button')",status=form+"?.querySelector('[role=status]')";
  const choose=async(value:string)=>{await js("(()=>{const s="+select+";s.value="+JSON.stringify(value)+";s.dispatchEvent(new Event('change',{bubbles:true}));})()");};
  const limit=()=>service.invoke("caseConcurrencySettings");
  await wait(select+"?.value==='auto'");
  assert.equal(await js(select+".labels[0].textContent.includes('Maximum concurrent cases')"),true);
  assert.equal(await js(select+".options.length"),5);
  assert.match(String(await js("document.querySelector('#case-concurrency-help').textContent")),/GiB|Hardware capacity is unavailable/);
  const dispatch=service.dispatch.bind(service);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  let failNext=false;
  const delayed=mock.method(service,"dispatch",async(name:unknown,args:unknown)=>{
    if(name==="setCaseConcurrency"){
      if(failNext){failNext=false;throw Error("Simulated setting write failure");}
      await gate;
    }
    return dispatch(name,args);
  });
  try {
    await choose("2");
    await js(button+".click()");
    await wait(status+"?.textContent==='Saving case limit…'");
    await choose("3");
    release();
    await wait(status+"?.textContent.includes('later change is unsaved')");
    assert.equal(await js(select+".value"),"3");
    assert.equal((await limit()).limit,2);
    failNext=true;
    await js(button+".click()");
    await wait(status+"?.textContent.includes('Couldn’t save')");
    assert.equal(await js(select+".value"),"3");
    assert.equal((await limit()).limit,2);
    await js(button+".click()");
    await wait(status+"?.textContent==='Saved 3.'");
    assert.equal((await limit()).limit,3);
  } finally {release();delayed.mock.restore();}
  window.webContents.reload();
  await wait(select+"?.value==='3' && "+button+"?.disabled");
  await choose("auto");
  await js(button+".click()");
  await wait(status+"?.textContent==='Saved Automatic.'");
  assert.equal((await limit()).mode,"auto");
  let readsAvailable=false;
  const unavailable=mock.method(service,"dispatch",async(name:unknown,args:unknown)=>{
    if(name==="caseConcurrencySettings" && !readsAvailable)throw Error("Simulated temporary read failure");
    return dispatch(name,args);
  });
  try {
    window.webContents.reload();
    const retry="document.querySelector('[aria-labelledby=case-concurrency-title] [data-act=retry-read]')";
    await wait(retry+"?.textContent==='Retry case limit'");
    readsAvailable=true;
    await js(retry+".click()");
    await wait(select+"?.value==='auto'");
  } finally {unavailable.mock.restore();}
}

async function checkMonitoring(window:BrowserWindow,js:RendererEval,wait:(check:string)=>Promise<void>) {
  const panel="document.querySelector('#application-monitoring')";
  const refresh=panel+".querySelector('[data-act=refresh-monitoring]')";
  const announcement=panel+".querySelector('[data-monitor-announcement]')";
  assert.equal(await js("window.dash.list().then(s=>s.runs.length)"),0);
  await wait(panel+"?.innerText.includes('External export is off.') && "+panel+".innerText.includes('opening the local operations log')");
  await confirmJournal();
  // Exercise a real preparation IPC failure before any candidate runs.
  const failureCount=()=>appMonitor.snapshot().rows.find(row=>row.operation==="prompt.prepare")!.failed;
  const prior=failureCount();
  assert.equal(await js("window.dash.generatePrompt({mode:'private-monitoring-fixture'}).then(()=>false,()=>true)"),true);
  assert.equal(failureCount(),prior+1);
  const before=appMonitor.snapshot().recent;
  const client=window.webContents.debugger;
  client.attach("1.3");
  try {
    await client.sendCommand("Emulation.setFocusEmulationEnabled",{enabled:true});
    await js(refresh+".focus()");
    for(const type of ["keyDown","keyUp"])await client.sendCommand("Input.dispatchKeyEvent",{
      type,key:"Enter",code:"Enter",windowsVirtualKeyCode:13,...(type==="keyDown" && {text:"\r"}),
    });
    await wait(announcement+".textContent==='Monitoring refreshed.'");
    await wait(panel+".innerText.includes('across restarts')");
    assert.equal(await js("document.activeElement==="+refresh),true);
  } finally {client.detach();}
  assert.deepEqual(appMonitor.snapshot().recent,before,"Reading the monitor must not add operations to its log");
  assert.equal(await js("Array.from("+panel+".querySelectorAll('tbody tr')).some(r=>r.cells[0].textContent==='Prepare candidate prompt' && r.cells[3]?.textContent==='1')"),true);
  assert.doesNotMatch(z.string().parse(await js(panel+".textContent")),/private-monitoring-fixture|127\.0\.0\.1/);
  const folder=mock.method(shell,"openPath",async(_directory:string)=>"");
  try {
    await js(panel+".querySelector('[data-act=open-monitoring-folder]').click()");
    for(let i=0;i<30 && !folder.mock.callCount();i++)await delay(20);
    assert.deepEqual(folder.mock.calls.map(call=>realpathSync(call.arguments[0])),[realpathSync(path.join(temporary,"logs"))]);
  } finally {folder.mock.restore();}
  const failed=mock.method(appMonitor,"snapshot",()=>{throw Error("private local profile");});
  try {
    await js(refresh+".click()");
    await wait(panel+".innerText.includes('Refresh monitoring to try again')");
    assert.doesNotMatch(z.string().parse(await js(panel+".textContent")),/private local profile/);
  } finally {failed.mock.restore();}
  await js(refresh+".click()");
  await wait(announcement+".textContent==='Monitoring refreshed.' && "+panel+".innerText.includes('Prepare candidate prompt')");
}

async function checkLaunchChannels(window:BrowserWindow,bench:Bench) {
  const snapshot=bench.list().datasets.find(item=>item.pack==="earnings");
  assert.ok(snapshot);
  const request={mode:"dataset",candidateIds:[replayCandidate.id],datasetId:snapshot.id,caseId:"eps-gaap"} satisfies EvaluationLaunchRequest;
  const before=operationCounts("run.admit").completed;
  const desktopId=z.string().parse(await window.webContents.executeJavaScript("window.dash.start("+JSON.stringify(request)+")"));
  await bench.active?.done;
  const headlessId=await launchEvaluation(bench,request);
  await bench.active?.done;
  const desktop=bench.detail(desktopId),headless=bench.detail(headlessId);
  assert.notEqual(desktopId,headlessId);
  assert.equal(desktop.status,"completed");
  assert.equal(headless.status,"completed");
  assert.equal(headless.manifest.caseSetHash,desktop.manifest.caseSetHash);
  assert.equal(headless.manifest.promptHash,desktop.manifest.promptHash);
  assert.deepEqual(headless.manifest.graders,desktop.manifest.graders);
  assert.equal(desktop.results.length,1);
  assert.equal(headless.results.length,1);
  assert.ok(desktop.results[0].output && desktop.results[0].score);
  assert.equal(headless.results[0].output,desktop.results[0].output);
  assert.deepEqual(headless.results[0].score,desktop.results[0].score);
  assert.equal(operationCounts("run.admit").completed-before,2);
}

async function checkIpc(window:BrowserWindow) {
  const contents = window.webContents;
  assert.equal(await contents.executeJavaScript("typeof window.dash.invoke"), "undefined");
  assert.equal(await contents.executeJavaScript("typeof window.require"), "undefined");
  await assert.rejects(contents.executeJavaScript("window.dash.start({mode:'quick',candidateIds:[0,'other']})"), /Invalid run configuration\. Choose a supported model or agent lineup/);
  await assert.rejects(contents.executeJavaScript("window.dash.power('all')"), /measurement scope/);
  const foreign = new BrowserWindow({show:false,webPreferences:{
    preload:path.join(__dirname,"../dist/preload.cjs"),sandbox:true,contextIsolation:true,nodeIntegration:false
  }});
  try {
    await foreign.loadURL("about:blank");
    await assert.rejects(foreign.webContents.executeJavaScript("window.dash.list()"),/Invalid sender/);
  } finally { foreign.destroy(); }
}

async function captureScreenshot(client:Electron.Debugger, name:string) {
  const frame=await client.sendCommand("Page.captureScreenshot",{format:"png"});
  const {data}=z.object({data:z.string().min(1)}).parse(frame);
  const png=Buffer.from(data,"base64");
  assert.ok(!nativeImage.createFromBuffer(png).isEmpty(),name+" should contain a decodable screenshot.");
  writeFileSync(path.join(temporary,name),png);
}

async function checkActionSpacing(window:BrowserWindow,js:RendererEval,selector:string,kind:"toolbar"|"trace"|"form") {
  const client=window.webContents.debugger;
  client.attach();
  try{
    for(const width of [1700,390]){
      await client.sendCommand("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
      const layout=await js(`(() => {
        const group=document.querySelector(${JSON.stringify(selector)});
        const rect=e=>e.getBoundingClientRect(),box=rect(group),controls=[...group.querySelectorAll("button,a")].map(rect).filter(r=>r.width && r.height);
        const meta=group.querySelector(".run-metadata"),actions=group.querySelector(".run-actions");
        const direction=meta && actions ? (rect(actions).top>=rect(meta).bottom?"stacked":"inline"):null;
        return {fits:controls.length>0 && controls.every(r=>r.left>=0 && r.right<=innerWidth+.5 && r.left>=box.left-.5 && r.right<=box.right+.5),
          adjacent:group.nextElementSibling ? rect(group.nextElementSibling).top-box.bottom : null,
          controlsOverlap:controls.some((a,i)=>controls.slice(i+1).some(b=>a.left<b.right && b.left<a.right && a.top<b.bottom && b.top<a.bottom)),
          width:box.width,inset:Math.max(parseFloat(getComputedStyle(group).paddingTop),parseFloat(getComputedStyle(group).marginTop)),direction,
          groupGap:meta && actions ? (direction==="stacked"?rect(actions).top-rect(meta).bottom:rect(actions).left-rect(meta).right):null};
      })()`);
      const g=z.object({fits:z.boolean(),adjacent:z.number().nullable(),controlsOverlap:z.boolean(),width:z.number(),inset:z.number(),direction:z.string().nullable(),groupGap:z.number().nullable()}).parse(layout);
      assert.ok(g.fits && !g.controlsOverlap,selector+" controls fit and remain distinct at "+width+"px");
      if(kind==="form")assert.ok(g.inset>=8,selector+" separates fields from their actions at "+width+"px");
      else assert.ok(g.adjacent!==null && g.adjacent>=12,selector+" leaves space before the following content at "+width+"px");
      if(kind==="toolbar"){
        if(width<=680)assert.equal(g.direction,"stacked");
        if(g.width>=950)assert.equal(g.direction,"inline");
        assert.ok(g.groupGap!==null && g.groupGap>=8,"Metadata and actions stay grouped at "+width+"px");
      }
    }
  }finally{await client.sendCommand("Emulation.clearDeviceMetricsOverride");client.detach();}
}

/** Exercise a saved response and its apply-grader action at actual desktop and phone widths. */
async function checkGradeReceipts(window:BrowserWindow,js:RendererEval,wait:(source:string)=>Promise<void>){
  const client=window.webContents.debugger;
  const record=Graders.prototype.record;
  let release=()=>{};
  const pending=new Promise<void>(resolve=>{release=resolve;});
  let calls=0;
  const held=mock.method(Graders.prototype,"record",async function(this:Graders,...args:Parameters<typeof record>){
    calls++;await pending;return record.call(this,...args);
  });
  const readButton=async()=>rectShape.parse(await js("document.querySelector('#grade-case button').getBoundingClientRect().toJSON()"));
  client.attach();
  try{
    await js(`(() => {
      const form=document.getElementById("grade-case");
      const base={name:"Measurement and controlling revision",version:2,candidate:"lmstudio/candidate",judge:"lmstudio/local-judge",caseId:"inspection",engine:"opik",threshold:.8};
      form.insertAdjacentHTML("beforebegin",scoreRows([
        {...base,value:.25,pass:false,reason:"1 of 4 checks met.\\nMatched the active revision B.\\nThe reported limit was wrong."},
        {...base,value:0,pass:false,reason:"The record identifies B but the candidate used the old drawing."},
        {name:"Archived check",version:1,reason:"Source missing",value:null,pass:null},
        {...base,engine:"decision",value:.85,pass:true,reason:"Bounded choice",decision:{provider:"local",actualModel:"native",requestedModel:"native",probabilityYes:.85,passAt:.8,failAt:.2}}
      ]));
      const receipts=form.previousElementSibling;
      receipts.id="synthetic-grade-receipts";
      const rows=[...receipts.children];
      if(!rows[0].innerText.includes("25% partial credit") || !rows[0].innerText.includes("Below threshold") ||
        !rows[0].innerText.includes("Pass threshold 80%") || !rows[0].innerText.includes("Judge · lmstudio/local-judge") ||
        !rows[0].innerText.includes("Candidate · lmstudio/candidate") || rows[1].querySelector(".grade-result strong").textContent!=="0%" ||
        rows[2].querySelector(".grade-result").innerText!=="Unscored" || rows[3].innerText.includes("partial credit"))throw Error("Grade provenance, scale or uncertainty lost");
      const picker=form.querySelector("select");
      picker.value=state.graders.find(g=>g.ruleKey==="response-present").id;
      picker.dispatchEvent(new Event("change",{bubbles:true}));
    })()`);
    for(const width of [1700,390]){
      await client.sendCommand("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
      await wait("innerWidth==="+width);
      const layout=await js(`(() => {
        const root=document.getElementById("synthetic-grade-receipts"),row=root.firstElementChild;
        root.scrollIntoView({block:"center"});
        const rect=s=>row.querySelector(s).getBoundingClientRect(),grade=rect(".grade-result"),evidence=rect(".grade-evidence"),id=rect(".grade-identity");
        const panel=root.parentElement.getBoundingClientRect();
        return {fits:root.scrollWidth<=root.clientWidth+1 && panel.right<=innerWidth && panel.left>=0,wide:evidence.left>=grade.right,
          stacked:evidence.top>=Math.max(grade.bottom,id.bottom),evidenceWidth:evidence.width,spaceOnRight:innerWidth-panel.right,
          lines:getComputedStyle(row.querySelector(".grade-evidence p")).whiteSpace};
      })()`);
      const geometry=z.object({fits:z.boolean(),wide:z.boolean(),stacked:z.boolean(),evidenceWidth:z.number(),spaceOnRight:z.number(),lines:z.string()}).parse(layout);
      assert.ok(geometry.fits && geometry.evidenceWidth>200);
      assert.equal(geometry.lines,"pre-wrap");
      assert.ok(width>1000 ? geometry.wide && geometry.spaceOnRight<80 : geometry.stacked);
      await captureScreenshot(client,"grader-receipts-"+width+".png");
      await js("document.querySelector('#grade-case button').scrollIntoView({block:'center'})");
      const before=await readButton();
      await client.sendCommand("Input.dispatchMouseEvent",{type:"mouseMoved",x:before.left+4,y:before.top+4});
      assert.deepEqual(await readButton(),before);
      assert.ok(before.left>=0 && before.right<=width && before.height>=44);
    }
    const before=await readButton();
    await js("document.querySelector('#grade-case button').click()");
    await wait("document.querySelector('#grade-case[aria-busy=true] select:disabled') && document.querySelector('#grade-case button:disabled').textContent==='Grading…'");
    assert.deepEqual(await readButton(),before,"Pending action retains its footprint");
    const route=z.string().parse(await js("location.hash"));
    await js("location.hash='history'");
    await wait("!document.querySelector('#grade-case')");
    await js("location.hash="+JSON.stringify(route));
    await wait("document.querySelector('#grade-case[aria-busy=true] select:disabled') && document.querySelector('#grade-case button:disabled').textContent==='Grading…'");
    await js("document.querySelector('#grade-case').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))");
    release();
    await wait("document.querySelector('#grade-case:not([aria-busy])') && !document.getElementById('synthetic-grade-receipts')");
    assert.equal(calls,1,"Repeated submit never dispatched a duplicate grade");
  }finally{
    release();held.mock.restore();
    await client.sendCommand("Emulation.clearDeviceMetricsOverride");client.detach();
  }
}

/** Exercise the same cards as a saved report using controlled, independently scored cases. */
async function checkMeasuredTracks(window:BrowserWindow, js:RendererEval) {
  const client=window.webContents.debugger;
  const theme=z.enum(["light","dark"]).parse(await js("document.documentElement.dataset.appearance"));
  client.attach();
  try {
    await js(`(() => {
      const candidates=[{id:"a",label:"Candidate A"},{id:"b",label:"Candidate B"}];
      const metric=(id,label,scores,informational=false)=>({id,label,method:"deterministic",threshold:1,
        pairedCases:scores[0]===null?0:2,totalCases:2,informational,
        values:scores.map((score,i)=>({candidateId:candidates[i].id,score,passes:score===null?0:score*2,scoredCases:score===null?0:2,availableCases:score===null?0:2}))});
      const metrics=[metric("basis","Correct earnings basis",[0,.5]),metric("citation","Source citation",[null,null]),
        metric("response","Response present",[1,1],true)];
      const host=document.createElement("section");
      host.id="measured-tracks-test";host.className="panel history-report";
      const manifest={id:"synthetic",mode:"dataset",caseIds:["one","two","three","four"],pack:{scorer:"synthetic"},candidates:candidates.map(c=>({...c,model:c.label,provider:"local"}))};
      const run={manifest,results:manifest.caseIds.flatMap((caseId,i)=>candidates.map((c,lane)=>({
        candidateId:c.id,caseId,telemetry:{latency_ms:lane?250:125,start_evidence:i===2 && lane?"inventory-unloaded":"inventory-loaded"},
        score:i===3&&lane?null:{pass:false,reasons:lane?["Response is invalid JSON","Expected a JSON object"]:["Mismatch in reading"],...(lane?{}:{review:true})}
      }))),report:null};
      const parsed=new DOMParser().parseFromString(scenarioResults(run),"text/html");
      if(!parsed.body.textContent.includes("0 passed · 3 failed · 1 unscored") ||
        !parsed.body.textContent.includes("Unmeasured") || !parsed.querySelector('a[href="#run/synthetic/1"]'))throw Error("Missing failure evidence or coverage");
      const support={...run,manifest:{...manifest,pack:{accept:"route",review:"clarify",metrics:["Correct auto-routes","Incorrect auto-routes","Clarification rate"]}},results:[
        {caseId:"one",candidateId:"a",score:{pass:true,review:true,reasons:[]}},
        {caseId:"two",candidateId:"a",score:{pass:false,review:true,falseAccept:true,reasons:["Mismatch in queue"]}},
        {caseId:"three",candidateId:"a",score:{pass:true,reasons:[]}}]};
      const routing=new DOMParser().parseFromString(scenarioResults(support),"text/html").querySelector(".routing-summary").textContent;
      if(!routing.includes("Clarification rate") || !routing.includes("100% (2 / 2)") || !routing.includes("correct clarify decision"))throw Error("Incorrect interpretation of the scenario’s routing policy");
      const history=historyTrend({candidates:manifest.candidates,history:[{id:"older",created:"2026-01-01",scores:[]},
        {id:"newer",created:"2026-01-02",scores:[{candidate:"a",scored:0,passed:null}]}]});
      if(!history.includes("No saved result") || !history.includes("Unscored"))throw Error("Missing historical evidence must remain distinguishable");
      const summary={fixture:false,candidates:manifest.candidates.map(c=>({...c,starts:[{state:"warm",median:125,p95:250,count:2}],input:5,inputCount:2,output:8,outputCount:2}))};
      host.innerHTML=qualityLatencyPanel(run)+performanceCharts(summary)+
        reportMetricGroups(metrics.map((metric,index)=>({metric,index})),{candidates,metrics},"example",true);
      document.querySelector("#screen").prepend(host);
      host.scrollIntoView();
    })()`);
    const baseline=await js(`(() => {
      const table=new DOMParser().parseFromString(baselineComparison(
        [{current:{pass:true},baseline:{pass:false}},{current:{pass:false},baseline:{pass:false}}],
        "Alpha","Beta"),"text/html");
      return [...table.querySelectorAll("tbody tr")].map(row=>[row.cells[0].textContent,
        [...row.querySelectorAll("[role=meter]")].map(m=>m.getAttribute("aria-valuetext")),row.cells[3].textContent]);
    })()`);
    assert.deepEqual(baseline,[["Passed cases",["1 / 2","0 / 2"],"+1"],["False accepts",[],"No paired measurements"]]);
    for (const mode of ["light","dark"] as const) {
      await js(`document.querySelector('#appearance input[value="${mode}"]').closest('label').click()`);
      const facts=await js(`(() => {
        const root=document.getElementById("measured-tracks-test");
        const meters=[...root.querySelectorAll("[role=meter]")];
        const positions=meters.map(m=>m.querySelector(".timing-marker").getAttribute("x1"));
        return {positions,labels:meters.map(m=>m.getAttribute("aria-valuetext")),
          unavailable:root.querySelectorAll(".er-score-line strong").length-meters.filter(m=>m.closest(".er-score-line")).length,
          equal:root.querySelector(".er-equal").textContent,
          animation:meters.every(m=>getComputedStyle(m.querySelector(".timing-marker")).animationName==="none"),
          matched:root.querySelector(".tradeoff p").textContent,
          points:root.querySelectorAll(".tradeoff svg title").length,
          resource:root.querySelector("details.usage-table").open,
          visible:meters.every(m=>m.querySelector(".timing-marker").getBoundingClientRect().height>5)};
      })()`);
      const reading=z.object({positions:z.array(z.string()),labels:z.array(z.string()),unavailable:z.number(),
        equal:z.string(),animation:z.boolean(),matched:z.string(),points:z.number(),resource:z.boolean(),visible:z.boolean()}).parse(facts);
      assert.deepEqual(reading.positions,["0%","50%","100%","100%"]);
      assert.deepEqual(reading.labels,["0%","50%","100%","100%"]);
      assert.equal(reading.unavailable,2);
      assert.equal(await js("Array.from(document.querySelectorAll('#measured-tracks-test .er-score-line')).filter(row=>row.querySelector('strong').textContent==='Unscored').every(row=>row.textContent.includes('No case grades recorded') && !row.textContent.includes('passed'))"),true);
      assert.equal(reading.equal,"Equal scores on this measure");
      assert.ok(reading.animation && reading.visible);
      assert.match(reading.matched,/2 of 4 cases/);
      assert.equal(reading.points,2);
      assert.equal(reading.resource,false);
      await captureScreenshot(client,"measured-tracks-"+mode+".png");
    }
  } finally {
    await js(`document.getElementById("measured-tracks-test")?.remove();document.querySelector('#appearance input[value="${theme}"]').closest('label').click()`);
    client.detach();
  }
}

async function checkResponseSections(window:BrowserWindow, js:RendererEval) {
  const client=window.webContents.debugger;
  const theme=z.enum(["light","dark"]).parse(await js("document.documentElement.dataset.appearance"));
  client.attach();
  try {
    for(const width of [1800,390]){
      await client.sendCommand("Emulation.setDeviceMetricsOverride",{width,height:950,deviceScaleFactor:1,mobile:false});
      for(const mode of ["light","dark"]){
        await js(`document.querySelector('#appearance input[value="${mode}"]').closest('label').click()`);
        const facts=await js(`(() => {
          const panel=document.querySelector(".er-responses");
          panel.scrollIntoView();
          const lanes=[...panel.querySelectorAll(".er-response-card")].map(e=>e.getBoundingClientRect());
          const links=[...panel.querySelectorAll(".er-response-actions")[0].children].map(e=>e.getBoundingClientRect());
          const color=selector=>getComputedStyle(panel.querySelector(selector)).color;
          return {lanes:lanes.map(r=>[Math.round(r.x),Math.round(r.y)]),
            linksSeparate:links.length===2 && (links[1].left-links[0].right>=6 || links[1].top-links[0].bottom>=6),
            fits:lanes.every(r=>r.width>0 && r.left>=0 && r.right<=innerWidth) && panel.scrollWidth<=panel.clientWidth,
            panelWidth:panel.getBoundingClientRect().width,
            colors:[color(".er-answer-section h4"),color(".er-grades-section h4"),color(".er-grade-evidence p")],
            actions:links.every(r=>r.height>=44),bannerInk:color(".racer-header p")===color(".racer-header p strong")};
        })()`);
        const observed=z.object({lanes:z.array(z.tuple([z.number(),z.number()])).length(2),linksSeparate:z.boolean(),
          fits:z.boolean(),panelWidth:z.number(),colors:z.array(z.string()),actions:z.boolean(),bannerInk:z.boolean()}).parse(facts);
        if(width===390)assert.ok(await js(`(() => {
          const rows=document.querySelector('.er-case-comparison');
          return rows.getBoundingClientRect().width>0 && rows.querySelectorAll('dt').length===2 &&
            rows.getBoundingClientRect().bottom<=document.querySelector('.er-answer-section').getBoundingClientRect().top;
        })()`),"Both candidate scores appear before the first long response");
        assert.ok(observed.fits && observed.linksSeparate && observed.actions,"Report and separated trace actions must fit "+width+" "+mode);
        assert.ok(observed.bannerInk,"The lane summary must stay legible on its dark photo in both themes");
        assert.equal(new Set(observed.colors).size,3,"Answer heading, grader heading and evidence must be visually distinct");
        assert.equal(observed.lanes[0][0]===observed.lanes[1][0],width===390,"Stack the two lanes on narrow screens");
        if(width===1800)assert.ok(observed.panelWidth>1470,"Use space available outside the navigation rail");
        await captureScreenshot(client,"grader-sections-"+width+"-"+mode+".png");
      }
    }
  } finally {
    await client.sendCommand("Emulation.clearDeviceMetricsOverride");
    await js(`document.querySelector('#appearance input[value="${theme}"]').closest('label').click()`);
    client.detach();
  }
}

async function checkLocalRuntime(window:BrowserWindow, js:RendererEval, wait:(source:string)=>Promise<void>) {
  const client=window.webContents.debugger;
  client.attach();
  const original=globalThis.fetch;
  const key="liquid/lfm3-smoke";
  let loaded=false,loads=0;
  let finishLoad=()=>{};
  const pendingLoad=new Promise<void>(resolve=>{finishLoad=resolve;});
  const load=mock.method(loadTransport,"loadSdkModel",async(modelKey:string)=>{
    assert.equal(modelKey,key);
    loads++;await pendingLoad;loaded=true;
    return {modelKey:key,identifier:key};
  });
  globalThis.fetch=async (input,options)=>{
    assert.notEqual(options?.method,"POST");
    const url=new URL(input instanceof Request ? input.url : input);
    if (url.href==="http://127.0.0.1:1234/api/v1/models") return Response.json({models:[
      {key,type:"llm",loaded_instances:loaded?[{id:key,config:{context_length:2048}}]:[]},
      {key:"gemma-smoke",type:"llm",loaded_instances:[]}]});
    if (url.href==="http://127.0.0.1:1234/v1/models") return Response.json({data:[{id:"compatible-catalog-only"}]});
    if (url.href==="http://127.0.0.1:11434/api/tags") throw Error("Ollama is offline");
    throw Error("Unexpected HTTP request.");
  };
  try {
    await js("location.hash='providers'");
    await wait("document.querySelector('h1')?.textContent==='Local runtimes'");
    await js("document.querySelector('[data-act=refresh]').click()");
    await wait("document.querySelector('[data-act=load-local-model]')?.dataset.key==='liquid/lfm3-smoke'");
    const badge=(label:string) => `document.querySelector('.tag[data-status="${label}"]')`;
    for (const label of ["Connected","Offline","On disk","Load state unknown"]) {
      assert.equal(await js(badge(label)+".textContent"),label);
    }
    assert.equal(await js(badge("Loaded and ready")),null);
    await js("document.querySelector('[data-act=load-local-model]').click()");
    await wait(badge("Loading")+"?.textContent==='Loading'");
    finishLoad();
    await wait(badge("Loaded and ready")+"?.closest('.runtime-model').textContent.includes('liquid/lfm3-smoke')");
    assert.equal(await js(badge("Loaded and ready")+".closest('.runtime-model').querySelector('button')"),null);
    for (const theme of ["dark","light"]) {
      await js(`document.querySelector('#appearance input[value="${theme}"]').closest('label').click()`);
      await wait(`getComputedStyle(document.documentElement).colorScheme === "${theme}"`);
      const ink=await js(`getComputedStyle(${badge("Loaded and ready")}).color`);
      const rgb=z.string().parse(ink).match(/^rgb\((\d+), (\d+), (\d+)\)$/);
      assert.ok(rgb && Number(rgb[2])>Number(rgb[1]) && Number(rgb[2])>Number(rgb[3]),
        "The loaded-and-ready label should be green in "+theme+" appearance");
      await captureScreenshot(client,"runtimes-"+theme+".png");
    }
    assert.equal(loads,1);
  } finally {
    finishLoad();load.mock.restore();
    client.detach();
    globalThis.fetch=original;
    await js("window.dash.refresh()");
  }
}

async function checkReadRecovery(js:RendererEval,wait:(source:string)=>Promise<void>) {
  const id=z.string().parse(await js("window.dash.list().then(s=>s.runs[0].id)"));
  let readFails=true,live=true,polls=0,terminalWriteFailed=true;
  const status=OpikExperiments.prototype.status;
  const opik=mock.method(OpikExperiments.prototype,"status",function(this:OpikExperiments,key:string) {
    if(readFails)throw Error("The saved experiment receipt could not be read.");
    return status.call(this,key);
  });
  const detail=Bench.prototype.detail;
  const run=mock.method(Bench.prototype,"detail",function(this:Bench,key:string) {
    const data=detail.call(this,key);
    if(key===id && terminalWriteFailed) return {...data,status:"interrupted" as const,
      results:data.results.map((row,index)=>index===0 ? {...row,dispatchState:"interrupted" as const,output:null,error:"Unknown after dispatch"} : row)};
    return key===id && live?{...data,status:"running" as const,liveRevision:4}:data;
  });
  const progress=mock.method(Bench.prototype,"runLaneProgress",()=>{
    polls++;if(polls===1)throw Error("The progress connection was interrupted.");
    live=false;return {kind:"refresh" as const};
  });
  try{
    await js("location.hash="+JSON.stringify("history/"+id));
    await wait("document.querySelector('[data-read-error]')?.textContent.includes('saved experiment receipt')");
    assert.equal(await js("!!document.querySelector('#history-run') && document.querySelectorAll('.scenario-outcomes,.metric-chart').length>0"),true);
    assert.doesNotMatch(z.string().parse(await js("document.querySelector('[data-read-error]').textContent")),/Error invoking remote method/);
    assert.equal(await js("!!document.querySelector('#screen [data-status=interrupted]')"),true);
    assert.equal(await js("document.querySelector('#screen').innerText.includes('1 without a confirmed final response')"),true);
    terminalWriteFailed=false;
    readFails=false;
    await js("document.querySelector('[data-read-error] button').click()");
    await wait("!document.querySelector('[data-read-error]') && !!document.querySelector('#history-run')");
    await js("document.querySelector('.history-summary[aria-current=page]').closest('li').querySelector('.history-choice').click()");
    await wait("document.querySelector('#live-read-status [role=alert]')?.textContent.includes('progress connection')");
    assert.equal(await js("!!document.querySelector('[data-act=stop]')"),true);
    await wait("document.querySelector('[data-act=export]') && !document.querySelector('#live-read-status')");
    assert.equal(polls,2);
    assert.equal(await js("window.dash.list().then(s=>s.runs.length)"),2);
    await js("location.hash='roles'");
    await wait("!!document.querySelector('#planner-fallback')");
    await js("(() => {const f=document.querySelector('#planner-fallback');f.closest('details').open=true;f.elements.model.value='invalid model name';f.requestSubmit()})()");
    await wait("document.querySelector('#planner-fallback [role=alert]')?.textContent.includes('valid OpenAI model ID')");
    assert.equal(await js("document.querySelector('#planner-fallback [name=model]').value"),"invalid model name");
    assert.doesNotMatch(z.string().parse(await js("document.querySelector('#planner-fallback [role=alert]').textContent")),/Error invoking remote method/);
    await js("location.hash='run/nonexistent-test-run'");
    await wait("document.querySelector('[data-act=retry-read]')?.textContent==='Try again'");
    assert.equal(await js("!!document.querySelector('[data-act=export]')"),false);
  } finally {opik.mock.restore();run.mock.restore();progress.mock.restore();}
}

async function waitForSamples(minimum:number) {
  for (let i=0;i<100;i++) {
    if (detailedSamples>=minimum) return;
    await delay(100);
  }
  assert.fail("Device details did not request a new measurement.");
}

async function checkOverview(window:BrowserWindow, js:RendererEval, wait:(source:string)=>Promise<void>) {
  const client = window.webContents.debugger;
  client.attach();
  const send = (method:string, args:Record<string,unknown>):Promise<unknown> => client.sendCommand(method, args);
  const point = async (selector:string) => pointShape.parse(await js(`(() => {
    const target = document.querySelector(${JSON.stringify(selector)});
    target.scrollIntoView({block:"center"});
    const r=target.getBoundingClientRect();
    return {x: r.x + r.width / 2, y: r.y + r.height / 2};
  })()`));
  const key = async (name:string, code:number) => {
    for (const type of ["keyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", {type, key:name, code:name, windowsVirtualKeyCode:code, ...(name==="Enter" && type==="keyDown" ? {text:"\r"} : {})});
  };
  const selectTheme = (value:"light"|"dark") =>
    js(`document.querySelector('#appearance input[value="${value}"]').closest('label').click()`);
  const themeIs = (value:"light"|"dark") =>
    `document.documentElement.dataset.appearance === "${value}" &&
     document.querySelector('#appearance input[value="${value}"]').checked &&
     getComputedStyle(document.documentElement).colorScheme === "${value}"`;
  const manifest: unknown = JSON.parse(readFileSync(path.join(__dirname, "../package.json"), "utf8"));
  const {version} = z.object({version:z.string()}).parse(manifest);
  async function checkControlColors() {
    const versionLabel = await js(`document.querySelector(".version-tools .app-version")?.textContent.trim()`);
    const prefix = "DASH version v" + version;
    assert.ok(typeof versionLabel === "string" && versionLabel.startsWith(prefix));
    const build = versionLabel.slice(prefix.length);
    if (existsSync(path.join(__dirname, "../..", ".git"))) {
      assert.match(build, /^ · build [a-f0-9]{8,64}(?:-modified)?$/, "The build ID is visible beside the release");
    } else {
      assert.equal(build, "", "An archive build shows its release without a revision");
    }
    const colors = await js(`(() => {
      const fill = element => getComputedStyle(element).backgroundColor;
      return {
        action: fill(document.querySelector('.header-actions .button')),
        actionBorder: getComputedStyle(document.querySelector('.header-actions .button')).borderTopColor,
        appearance: document.documentElement.dataset.appearance,
        readout: fill(document.querySelector('.device-stat')),
        selected: fill(document.querySelector('#appearance input:checked + span')),
        idle: fill(document.querySelector('#appearance input:not(:checked) + span')),
        tour: fill(document.querySelector('#tour-open')),
      };
    })()`);
    const palette = z.object({action:z.string(), actionBorder:z.string(), appearance:z.enum(["light","dark"]), readout:z.string(), selected:z.string(), idle:z.string(), tour:z.string()}).parse(colors);
    assert.equal(palette.action, "rgb(255, 207, 0)");
    if (palette.appearance === "light") assert.equal(palette.actionBorder, "rgba(0, 0, 0, 0)", "The light primary action has a solid fill and no dark resting stroke");
    assert.notEqual(palette.selected, palette.idle, "The selected theme has a distinct surface");
    for (const fill of [palette.readout, palette.selected, palette.idle, palette.tour])
      assert.notEqual(fill, palette.action, "Presentation controls have a separate style from New run");
  }
  const open = "document.querySelector('#device-details').matches(':popover-open')";

  try {
    await send("Emulation.setDeviceMetricsOverride", {width:1310, height:850, deviceScaleFactor:1, mobile:false});
    await send("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    await js("location.hash='home'");
    const overviewLoaded=once(window.webContents,"did-finish-load");
    window.webContents.reload();
    await overviewLoaded;
    await wait("document.querySelector('#overview-total-runs')?.textContent === '3'");
    await wait(themeIs("light"));
    await key("Tab", 9);
    const actionFocus = await js(`(() => {
      const action = document.querySelector("#new-run-trigger");
      action.focus();
      const style = getComputedStyle(action);
      return {visible:action.matches(":focus-visible"), style:style.outlineStyle, width:style.outlineWidth, offset:style.outlineOffset};
    })()`);
    assert.deepEqual(actionFocus, {visible:true, style:"solid", width:"2px", offset:"3px"}, "The borderless light action retains visible keyboard focus");
    await js("document.querySelector('#new-run-trigger').blur()");
    assert.equal(window.getTitle(), "DASH — Domain Assessment & Scoring Harness");
    assert.equal(await js("Promise.all(Array.from(document.querySelectorAll('.brand img'), img => img.decode())).then(() => document.querySelectorAll('.brand img').length)"), 1);


    assert.equal(await js("!!document.querySelector('.capability-reel, #overview-tour:modal')"),false,"Overview stays clear after dismissing the tour");
    await checkControlColors();
    await captureScreenshot(client,"overview-light.png");
    const lightCanvas = await js("getComputedStyle(document.documentElement).backgroundColor");

    await selectTheme("dark");
    await wait(themeIs("dark"));
    const loaded = once(window.webContents, "did-finish-load");
    window.webContents.reload();
    await loaded;
    await wait("document.querySelector('#overview-total-runs')?.textContent === '3'");
    await wait(themeIs("dark"));
    assert.notEqual(await js("getComputedStyle(document.documentElement).backgroundColor"), lightCanvas);
    const choices = await js("Array.from(document.querySelectorAll('#appearance input'), r => ({label:r.parentElement.textContent.trim(),value:r.value,checked:r.checked}))");
    assert.deepEqual(choices, [
      {label:"Light",value:"light",checked:false},
      {label:"Dark",value:"dark",checked:true},
    ],"Appearance choices and checked label must survive a restart");
    await checkControlColors();
    await captureScreenshot(client,"overview-dark.png");

    assert.equal(detailedSamples,0,"Idle Overview must only request the lightweight power reading");
    const device = await point(".device-stat");
    await send("Input.dispatchMouseEvent", {type:"mouseMoved", ...device});
    await wait("!" + open);
    assert.ok(await js("document.querySelector('.device-stat').title.includes('RAM')"),"Hover exposes a native device summary");
    const quickLink = await point('.tiles a[href="#compare"]');
    await send("Input.dispatchMouseEvent",{type:"mouseMoved",...quickLink});
    assert.equal(await js("document.elementFromPoint("+quickLink.x+","+quickLink.y+")?.closest('a')?.hash"),"#compare",
      "Moving across device stats leaves the workflow link reachable");
    assert.equal(detailedSamples,0,"Passing over the readout leaves live sampling idle");
    await send("Emulation.setFocusEmulationEnabled", {enabled:true});
    await js("document.querySelector('.device-stat').focus()");
    await wait("document.activeElement.matches('.device-stat') && !" + open);
    await key("Enter",13);
    await wait(open);
    await waitForSamples(1);
    await wait("Array.from(document.querySelectorAll('#device-details dt')).some(n=>n.textContent==='Data volume' && n.nextElementSibling.textContent.includes('GiB'))");
    await key("Escape",27);
    await wait("!" + open);

    await send("Emulation.setTouchEmulationEnabled", {enabled:true,maxTouchPoints:1});
    for(const width of [360,375,390]){
      await send("Emulation.setDeviceMetricsOverride", {width, height:844, deviceScaleFactor:1, mobile:false});
      await wait("innerWidth === "+width);
      const bounds=await js(`(() => {
        const rect=selector=>document.querySelector(selector).getBoundingClientRect();
        const viewport=document.documentElement.clientWidth,menu=rect('#nav-toggle'),actions=['#appearance','#repository-link','#new-run-trigger','#keyboard-open','.app-version'].map(rect);
        const order=(a,b)=>Boolean(document.querySelector(a).compareDocumentPosition(document.querySelector(b)) & Node.DOCUMENT_POSITION_FOLLOWING);
        return {overflow:document.documentElement.scrollWidth-viewport,namedNav:menu.width>0 && menu.left>=0,
          controlsFit:actions.every(r=>r.width>0 && r.left>=0 && r.right<=viewport),
          launchesFirst:order('.tiles','.overview-runs') && !document.querySelector('.capability-reel')};
      })()`);
      assert.deepEqual(bounds,{overflow:0,namedNav:true,controlsFit:true,launchesFirst:true},"Overview controls at "+width+" px");
    }
    await js("document.querySelector('#nav-toggle').focus()");
    await key("Enter",13);
    await wait("document.querySelector('#workspace-sidebar').matches(':popover-open') && document.activeElement.getAttribute('aria-current')==='page'");
    assert.ok(await js("document.querySelector('#work a[href=\"#eval-agent\"]').textContent.includes('Agent EvalBench')"));
    assert.ok(await js(`(async()=>{
      const agent=document.querySelector('#work a[href="#eval-agent"]');
      agent.focus();
      await render();
      return agent.isConnected && document.activeElement===agent && document.querySelector('#workspace-sidebar').matches(':popover-open');
    })()`),"A live redraw on the same page retains the focused destination in the open navigation");
    await key("Escape",27);
    await wait("!document.querySelector('#workspace-sidebar').matches(':popover-open') && document.activeElement.id==='nav-toggle'");
    const repository="https://github.com/niksacdev/dash";
    const opened=mock.method(shell,"openExternal",async (_url:string)=>{});
    try {
      const currentUrl=window.webContents.getURL();
      assert.equal(await js("document.querySelector('#repository-link').href"),repository);
      assert.equal(await js("document.querySelector('#repository-link img').decode().then(()=>true)"),true);
      await js("document.querySelector('#repository-link').focus()");
      await key("Enter",13);
      for(let i=0;i<30 && !opened.mock.callCount();i++)await delay(30);
      assert.deepEqual(opened.mock.calls.map(call=>call.arguments[0]),[repository]);
      assert.equal(window.webContents.getURL(),currentUrl);
    } finally { opened.mock.restore(); }
    await js("document.querySelector('#new-run-trigger').focus()");
    await key("Enter",13);
    await wait("document.querySelector('#new-run-choices').matches(':popover-open')");
    const menuBounds=rectShape.parse(await js("document.querySelector('#new-run-choices').getBoundingClientRect().toJSON()"));
    assert.ok(menuBounds.left>=0 && menuBounds.right<=390,"The run menu fits at phone width");
    await wait("document.activeElement.dataset.newRun==='quick'");
    await key("Tab",9);await wait("document.activeElement.hasAttribute('data-new-agent-bench')");
    await key("Tab",9);await wait("document.activeElement.dataset.newRun==='dataset'");
    await key("Escape",27);await wait("!document.querySelector('#new-run-choices').matches(':popover-open')");
    assert.equal(await js("document.activeElement.id"),"new-run-trigger");
    await js("document.activeElement.blur()");
    const tap = async (position:z.infer<typeof pointShape>) => {
      await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[position]});
      await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    };
    const beforeTap=detailedSamples;
    await tap(await point(".device-stat"));
    await wait(open);
    const popup = rectShape.parse(await js("document.querySelector('#device-details').getBoundingClientRect().toJSON()"));
    const viewport = sizeShape.parse(await js("({width:innerWidth,height:innerHeight})"));
    assert.ok(popup.width > 0 && popup.left >= 0 && popup.right <= viewport.width &&
      popup.top >= 0 && popup.bottom <= viewport.height, "Device popover outside viewport: "+JSON.stringify({popup,viewport}));
    await waitForSamples(beforeTap+2);
    await tap(await point(".overview-work h1"));
    await wait("!" + open);
    const closedSamples=detailedSamples;
    await delay(3700);
    assert.equal(detailedSamples,closedSamples,"Detailed sampling must stop when the popover closes");
    await selectTheme("light");
    await wait(themeIs("light"));
  } finally {
    client.detach();
  }
}
app
  .whenReady()
  .then(async () => {
    process.env.DASH_OPIK_API_URL="http://127.0.0.1:18492/api";
    process.env.OPIK_WORKSPACE="rerun-workspace";process.env.OPIK_PROJECT_NAME="rerun-tests";
    delete process.env.OPIK_API_KEY;delete process.env.DASH_OPIK_UI_URL;
    const bench=new Bench(path.join(temporary,"dash.sqlite"),{...providers});
    // On the full smoke path, hold the first runtime scan while the operator opens monitoring.
    const fullSmoke=process.argv.slice(2).length===0;
    let releaseInventory=()=>{};
    const inventoryGate=new Promise<void>(resolve=>{releaseInventory=resolve;});
    const refresh=bench.refresh.bind(bench);
    const heldInventory=fullSmoke?mock.method(bench,"refresh",async()=>{await inventoryGate;return refresh();}):null;
    // A new profile can start on Developer. Its first successful Overview visit still owns the welcome tour.
    process.argv.push("--developer");
    let workspace!:ReturnType<typeof createWorkspaceService>;
    const window = await (await import("../dist/desktop.cjs")).openWorkspaceWindow(options=>workspace=createWorkspaceService(bench,options,()=>{}));
    process.argv.pop();
    // The smoke navigates and reloads before the first compositor frame can
    // fire ready-to-show on Xvfb. Map the loaded test window before those actions.
    window.webContents.setBackgroundThrottling(false);
    window.showInactive();
    const js:RendererEval = async source => {
      try { return await window.webContents.executeJavaScript(source); }
      catch (error) { throw new Error("Renderer assertion failed: " + source, {cause:error}); }
    };
    const wait = async (check:string) => {
      for (let i = 0; i < 110; i++) {
        if (await js(check)) return;
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      throw Error(
        "UI check timed out: " +
          check +
          " | " +
          (await js("document.body.innerText.slice(-1200)")),
      );
    };
    if(process.argv.includes("--saved-run-pages")){
      await checkLargeRunWindow(bench,js,wait);console.log("Large history, paging, report and trace links verified.");app.exit(0);return;
    }
    if(process.argv.includes("--model-timing")){
      await checkSavedModelTiming(bench,js,wait);
      console.log("Developer and planner timing sources confirmed on offline reopen.");app.exit(0);return;
    }
    if(process.argv.includes("--case-concurrency")){
      await checkCaseConcurrency(workspace,window,js,wait);
      ipcMain.removeHandler("dash:caseConcurrencySettings");
      window.webContents.reload();
      await wait("document.querySelector('[aria-labelledby=case-concurrency-title]')?.innerText.includes('Quit DASH completely') && !!document.querySelector('#application-monitoring')");
      console.log("Developer case limit round trip passed.");app.exit(0);return;
    }
    if(process.argv.includes("--shared-launch")){
      await wait("document.querySelector('#application-monitoring')?.innerText.includes('Open workspace')");
      await checkLaunchChannels(window,bench);
      console.log("Desktop IPC and headless launch confirmed identical saved case, rule and result.");app.exit(0);return;
    }
    if(process.argv.includes("--platform-traces")){
      await checkProviderReasoning(path.join(temporary,"dash.sqlite"),bench,js,wait);
      await checkPlatformTraceWindow(bench,window,js,wait,temporary);
      console.log("Developer platform trace window passed; screenshots in "+temporary);app.exit(0);return;
    }
    if(process.argv.includes("--expert-knowledge")){
      await checkKnowledgeWindow(bench,js,wait);console.log("Occupational knowledge window smoke passed");app.exit(0);return;
    }
    if(process.argv.includes("--dataset-sources")){
      await checkDatasetSourceEntry(bench,js,wait);console.log("Dataset source entry passed");app.exit(0);return;
    }
    if(process.argv.includes("--gdpval")){
      await checkGdpvalWindow(bench,js,wait);console.log("GDPval window smoke passed");app.exit(0);return;
    }
    await wait("location.hash==='#developer' && document.querySelector('h1')?.textContent==='Developer'");
    try {
      if(heldInventory)await wait("document.querySelector('[data-check-inventory]')?.getAttribute('aria-busy')==='true'");
      await checkMonitoring(window,js,wait);
    } finally {releaseInventory();heldInventory?.mock.restore();}
    await checkCaseConcurrency(workspace,window,js,wait);
    await checkSavedModelTiming(bench,js,wait);
    assert.equal(await js("localStorage.getItem('dash.overviewTour.seen')"),null);
    assert.equal(await js("!!document.querySelector('#overview-tour:modal,#tour-open:not([hidden])')"),false);
    await js("location.hash='home'");
    await checkOverviewTour(window,js,wait);
    await checkKeyboardWindow(window,js,wait,"entry");
    await wait("document.querySelector('.overview-work h1')?.textContent==='Overview'");
    await wait("document.querySelector('#overview-total-runs')?.textContent === '0'");
    await checkIpc(window);
    assert.ok(window.isVisible(),"The workspace needs a mapped window for native screen capture.");
    await wait("document.visibilityState==='visible' && document.fonts.status==='loaded'");
    await js("requestAnimationFrame(()=>requestAnimationFrame(()=>document.querySelector('.overview-work')?.setAttribute('data-smoke-painted','true')));true");
    await wait("document.querySelector('.overview-work')?.getAttribute('data-smoke-painted')==='true'");
    const client=window.webContents.debugger;
    client.attach();
    try {await captureScreenshot(client,"home.png");}
    finally {client.detach();}
    async function clickVisibleLabel(selector:string,label:string) {
      const control="Array.from(document.querySelectorAll("+JSON.stringify(selector)+")).find(el=>el.checkVisibility() && el.textContent.trim()==="+JSON.stringify(label)+")";
      await wait("!!"+control);
      await js(control+".click()");
    }
    await js("document.querySelector('#new-run-trigger').click()");
    await clickVisibleLabel("#new-run-choices button b","Dataset run");
    await clickVisibleLabel("summary","Use a saved dataset");
    await js(`(() => {
      const label=Array.from(document.querySelectorAll("label")).find(el=>el.checkVisibility() && el.querySelector("span")?.textContent==="Saved dataset version");
      const field=label?.querySelector("select");
      const option=field && Array.from(field.options).find(el=>el.textContent==="Earnings development seed · 0.1-dev · DASH synthetic fixture · development · 8 cases");
      if(!option)throw Error("The documented eight-case Earnings development seed is unavailable.");
      field.value=option.value;
      field.dispatchEvent(new Event("change",{bubbles:true}));
    })()`);
    await wait("document.querySelector('#wf-fixture')");
    await checkActionSpacing(window,js,".wf-actions:has(#wf-variant)","form");
    await checkKeyboardWindow(window,js,wait,"dataset");
    const sourceId=z.string().min(1).parse(await js("document.querySelector('#ds').value"));
    await clickVisibleLabel("summary","Test the scenario grader with saved answers");
    assert.equal(bench.db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n,0);
    await clickVisibleLabel("button","Replay saved answers");
    const confirmReplay=async(label:"Stay here"|"Discard changes")=>{
      await wait("document.querySelector('dialog[open] h2')?.textContent==='Save this evaluation draft?'");
      assert.equal(bench.db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n,0,"A dirty fixture replay must ask before dispatch");
      await clickVisibleLabel("dialog[open] button",label);
    };
    await confirmReplay("Stay here");
    await wait("location.hash==='#new' && !document.querySelector('dialog[open]') && document.querySelector('#wf-fixture')?.disabled===false");
    assert.equal(await js("document.querySelector('#ds').value"),sourceId);
    assert.equal(bench.db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n,0,"Stay keeps the setup without running the fixture");
    await clickVisibleLabel("button","Replay saved answers");
    let finishReplay!:()=>void;
    const replayGate=new Promise<void>(resolve=>{finishReplay=resolve;});
    const execute=bench.execute.bind(bench);
    const heldReplay=mock.method(bench,"execute",async(...args:Parameters<typeof execute>)=>{
      await replayGate;return execute(...args);
    });
    try{
      await confirmReplay("Discard changes");
      await wait("location.hash.startsWith('#run/') && document.querySelector('.er-response-heading h2')?.textContent==='Case status'");
      await checkKeyboardWindow(window,js,wait,{finishReplay});
    }finally{finishReplay();heldReplay.mock.restore();}
    const [fixtureRun]=z.array(z.object({id:z.string()})).length(1).parse(bench.db.prepare("SELECT id FROM runs").all());
    assert.equal(await js("location.hash"),"#run/"+fixtureRun.id,"Discard opens the one requested fixture replay");
    assert.equal(bench.detail(fixtureRun.id).manifest.datasetId,sourceId);
    await checkActionSpacing(window,js,".workspace-toolbar","toolbar");
    async function checkEarningsEvidence() {
      await clickVisibleLabel("summary","Run configuration and telemetry");
      const caseRow="Array.from(document.querySelectorAll('tr')).find(row=>row.checkVisibility() && row.querySelector('a')?.textContent==='eps-gaap')";
      await wait(caseRow+"?.innerText.includes('Failed check') && "+caseRow+"?.innerText.includes('Mismatch in value')");
      await clickVisibleLabel("a","eps-gaap");
      await wait("document.querySelector('h1')?.textContent==='eps-gaap'");
      const output=z.string().parse(await js("Array.from(document.querySelectorAll('h3')).find(h=>h.textContent==='Candidate output').nextElementSibling.innerText"));
      const actual=z.object({basis:z.literal("GAAP"),value:z.literal("0.85"),evidence:z.literal("Adjusted diluted EPS: 0.85")});
      actual.parse(JSON.parse(output));
      await clickVisibleLabel("summary","Held-out grading evidence");
      const expected=z.string().parse(await js("Array.from(document.querySelectorAll('h3')).find(h=>h.textContent==='Expected response').nextElementSibling.innerText"));
      z.object({value:z.literal("0.74"),evidence:z.literal("Diluted GAAP EPS: 0.74")}).parse(JSON.parse(expected));
    }
    await checkEarningsEvidence();
    await clickVisibleLabel("a","Run history");
    await wait("!!document.querySelector('#history-run')");
    bench.db.prepare("INSERT INTO runs VALUES('damaged-history','2000-01-01','completed','{')").run();
    const reloaded=once(window.webContents,"did-finish-load");
    window.webContents.reload();
    await reloaded;
    await clickVisibleLabel("summary","1 saved run has unreadable history metadata");
    await wait("Array.from(document.querySelectorAll('details[open] code')).some(el=>el.textContent==='damaged-history')");
    await clickVisibleLabel(".history-choice strong","Earnings release capture");
    await wait("location.hash.startsWith("+JSON.stringify("#run/"+fixtureRun.id+"/history")+") && !!document.querySelector('.er-responses')");
    await js("history.back()");
    await wait("document.activeElement?.matches('.history-choice') && !!document.querySelector('.history-summary[aria-current=page]')");
    await js("document.activeElement.click()");
    await wait("!!document.querySelector('.run-history-return') && !!document.querySelector('.er-responses')");
    await checkEarningsEvidence();
    assert.equal(bench.db.prepare("SELECT COUNT(*) AS n FROM runs").get()?.n,2,"Reading the saved verdict must not replay the cases");
    const traceRoute=await js("(()=>{const [,id,record]=trail();const index=runResponseIndex(current,record);const trace=expertTraceId(current.results[index]);return trace?'run/'+id+'/trace-'+trace:null;})()");
    assert.equal(typeof traceRoute,"string","The numeric case has a stored trace");
    await js("location.hash="+JSON.stringify(traceRoute));
    await wait("document.querySelector('h1')?.textContent==='eps-gaap' && !!document.querySelector('a[href^=\"#expert-log/\"]')");
    await checkActionSpacing(window,js,".row:has([data-act=rerun])","trace");
    await checkGradeReceipts(window,js,wait);
    await js("document.querySelector('[data-act=rerun]').click()");
    await wait(
      "document.querySelector('.candidate-race-lane')?.textContent.includes('1 / 1 case recorded')",
    );
    await js("location.hash='history'");
    await wait("document.querySelectorAll('.listrow').length===2");
    await wait("document.querySelector('#history-run')?.textContent.includes('Fixture · Baseline · v1') && document.querySelector('#history-run')?.textContent.includes('Fixture · v2')");
    assert.equal(await js("document.querySelectorAll('#history-run [data-run-group]').length"),1,"A case trace rerun belongs to its fixture baseline");
    await checkActionSpacing(window,js,".inspected-run .workspace-toolbar","toolbar");
    await js("location.hash='graders'");
    await wait("document.getElementById('grader-authoring')");
    await checkKeyboardWindow(window,js,wait,"catalog");
    await js("document.querySelector('#grader-authoring>summary').click();document.querySelector('[name=grader-authoring-mode][value=manual]').click()");
    await checkActionSpacing(window,js,"#grade-create .gc-actions","form");
    await js("location.hash='developer'");
    await wait("document.querySelector('h1')?.textContent==='Developer' && document.querySelector('.stack details summary')");
    await wait("document.querySelector('#application-monitoring')?.innerText.includes('Execute run') && document.querySelector('#application-monitoring').innerText.includes('Save case record')");
    await wait("document.querySelector('[data-automatic-opik]')?.checked===true");
    await js("document.querySelector('[data-automatic-opik]').click()");
    await wait("document.querySelector('#opik-sharing-scope')?.textContent.includes('sync is off')");
    assert.equal(await js("window.dash.list().then(s=>s.automaticOpik.enabled)"),false);
    await js("location.hash='history'");
    await wait("!!document.querySelector('#history-run')");
    await js("location.hash='developer'");
    await wait("document.querySelector('[data-automatic-opik]')?.checked===false");
    await js("document.querySelector('[data-automatic-opik]').click()");
    await wait("document.querySelector('[data-automatic-opik]')?.disabled===false && !document.querySelector('#opik-sharing-scope').textContent.includes('sync is off')");
    await js("document.querySelector('.stack details summary').click()");
    await wait("document.body.innerText.includes('Mismatch in value')");
    assert.equal(
      await js("document.querySelectorAll('#developer-run option').length"),
      2,
    );
    await checkMeasuredTracks(window,js);
    await checkReadRecovery(js,wait);
    await checkLargeRunWindow(bench,js,wait);
    await checkLocalRuntime(window,js,wait);
    await checkOverview(window, js, wait);
    await checkExpertLog(path.join(temporary,"dash.sqlite"),js,wait,()=>checkResponseSections(window,js));
    await checkRerunSharing(bench,js,wait);
    await checkProviderReasoning(path.join(temporary,"dash.sqlite"),bench,js,wait);
    await checkPlatformTraceWindow(bench,window,js,wait,temporary);
    await checkGdpvalWindow(bench,js,wait);
    await checkDatasetSourceEntry(bench,js,wait);
    await checkKnowledgeWindow(bench,js,wait);
    await checkLaunchChannels(window,bench);
    // Older main processes lack newer Developer operations. Other evidence remains readable.
    ipcMain.removeHandler("dash:applicationMonitoring");
    ipcMain.removeHandler("dash:caseConcurrencySettings");
    await js("location.hash='developer'");
    await wait("document.querySelector('dialog[open] button[value=leave], #application-monitoring')");
    await js("document.querySelector('dialog[open] button[value=leave]')?.click()");
    await wait("document.querySelector('#application-monitoring')?.innerText.includes('Quit DASH completely') && !!document.querySelector('#developer-run')");
    assert.equal(await js("document.querySelector('[aria-labelledby=case-concurrency-title]')?.innerText.includes('Quit DASH completely')"),true);
    console.log("Light/dark Overview previews: "+temporary);
    console.log(
      "Desktop smoke passed: home, new dataset run, failed EPS case, rerun and history. Screenshot: " +
        path.join(temporary, "home.png"),
    );
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
