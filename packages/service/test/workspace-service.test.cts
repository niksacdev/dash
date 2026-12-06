import type {UiPlanningEvent, UiRunDetail, UiStartRun} from "../contracts/index.cjs";
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {existsSync,linkSync,mkdtempSync,rmSync,unlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test,type TestContext} from "node:test";
import {promisify} from "node:util";
import {agentProviderAdapters,agentRuntimeOperations} from "../lib/agent-provider-registry.cjs";
import type {AgentRunReceipt} from "../lib/runtime-types.cjs";
import {WorkspaceProfileError} from "../lib/workspace-ownership.cjs";
import {isWorkspaceOperation,openWorkspace} from "../lib/workspace-service.cjs";
import {present,reply} from "./runtime-fixtures.cjs";
import {modelTransport,prepareQuick,privateMarker,publicTask,savedOutcome} from "./workspace-service-fixture.cjs";

function profile(t:TestContext){
  const dir=mkdtempSync(join(tmpdir(),"dash-workspace-api-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test("untrusted operation names, arity and input fail before dispatch; optional arguments work with a Node client",async t=>{
  const {adapters,calls}=modelTransport();
  const service=openWorkspace({profileDirectory:profile(t),adapters,backgroundProcessing:false});
  try {
    for(const name of ["constructor","toString","__proto__","beginShutdown","invented",{},null]){
      assert.equal(isWorkspaceOperation(name),false);
      await assert.rejects(service.dispatch(name,[]));
    }
    for(const args of [[],["not-a-run","extra"],{},null])await assert.rejects(service.dispatch("detail",args));
    await assert.rejects(service.dispatch("start",[{mode:"quick",candidateIds:[0]}]),/Choose a supported model or agent lineup/);
    await assert.rejects(service.dispatch("start",[{mode:"quick",candidateIds:["one"],graderIds:Array(9).fill("grader")}]),/eight saved grader/);
    const saved=await service.invoke("list");
    const dataset=present(saved.datasets[0]).id;
    assert.deepEqual(await service.invoke("datasetGraderOptions",dataset),await service.invoke("datasetGraderOptions",dataset,undefined));
    assert.deepEqual(await service.invoke("listRunSeries"),await service.invoke("listRunSeries",undefined));
    await assert.rejects(service.invoke("openRepository"));
    await assert.rejects(service.invoke("openMonitoringFolder"));
    await assert.rejects(service.invoke("import","reference"));
    assert.equal(calls.length,0);
    assert.deepEqual((await service.invoke("list")).runs,[]);
  } finally {await service.close();}
});

test("a second profile linked to an active database cannot open, interrupt its run or submit a candidate", async t => {
  const original = modelTransport(), competing = modelTransport();
  const directory = profile(t), other = profile(t);
  let entered!: () => void, release!: () => void;
  const admitted = new Promise<void>(resolve => {entered = resolve;});
  const gate = new Promise<void>(resolve => {release = resolve;});
  const service = openWorkspace({profileDirectory: directory, backgroundProcessing: false, adapters: {
    ...original.adapters, invoke: async (model, messages, options) => {
      const result = await original.adapters.invoke(model, messages, options);
      if (!options.planning && original.calls.some(call => call.id === model.id)) {
        entered();
        await gate;
      }
      return result;
    },
  }});
  try {
    const request = await prepareQuick(service);
    const run = await service.invoke("start", request);
    await Promise.race([admitted, service.waitForRun(run).then(() => assert.fail("The run stopped before candidate admission"))]);
    const databaseAlias = join(other, "dash.sqlite");
    linkSync(join(directory, "dash.sqlite"), databaseAlias);
    try {
      assert.throws(() => openWorkspace({profileDirectory: other, adapters: competing.adapters, backgroundProcessing: false}), WorkspaceProfileError);
      assert.equal(existsSync(join(other, "dash-owner.sqlite")), false);
      assert.equal((await service.invoke("detail", run)).status, "running");
      assert.equal(competing.calls.length, 0);
    } finally {
      unlinkSync(databaseAlias);
    }
    release();
    await service.waitForRun(run);
    assert.equal((await service.invoke("detail", run)).status, "completed");
    assert.equal(original.calls.length, request.candidateIds.length);
  } finally {
    release();
    await service.close();
  }
});

test("the headless entry point can open, list and close without loading the Electron runtime",async t=>{
  const source=`
    const Module=require("node:module"),original=Module._load;
    const attempts=[];
    Module._load=function(name,...args){if(name==="electron"||name.startsWith("electron/")){
      attempts.push(name);throw Error("Electron runtime loaded by headless host");}return original.call(this,name,...args);};
    (async()=>{
      const {openWorkspace}=require(process.argv[1]);
      const service=openWorkspace({profileDirectory:process.argv[2],backgroundProcessing:false});
      try {require("node:assert/strict").ok((await service.invoke("list")).datasets.length);}
      finally {await service.close();}
      require("node:assert/strict").deepEqual(attempts,[]);
    })().catch(e=>{console.error(e);process.exitCode=1;});`;
  await promisify(execFile)(process.execPath,["-e",source,require.resolve("../lib/workspace-service.cjs"),profile(t)],{timeout:15000});
});

test("an approved Quick run saves both scored answers, emits planning events and reopens without repeating inference",async t=>{
  const {adapters,calls}=modelTransport(),directory=profile(t),events:UiPlanningEvent[]=[];
  const options={profileDirectory:directory,adapters,backgroundProcessing:false};
  const service=openWorkspace({...options,onPlanningStage:e=>events.push(e)});
  let saved:UiRunDetail;
  let request:UiStartRun;
  try {
    request=await prepareQuick(service);
    assert.ok(events.some(e=>e.status==="succeeded"));
    assert.equal(calls.length,0);
    const probe=adapters.probeChatJudge;
    adapters.probeChatJudge=async()=>{throw Error("private-runtime-diagnostic");};
    await assert.rejects(service.invoke("start",request),/No evaluation started.*independent-judge.*Judge readiness unverified/);
    assert.equal((await service.invoke("list")).runs.length,0);
    assert.equal(calls.length,0);
    adapters.probeChatJudge=probe;
    const id=await service.invoke("start",request);
    await service.waitForRun(id);
    saved=await service.invoke("detail",id);
    assert.equal(saved.status,"completed");
    assert.equal(saved.manifest.approvedPromptId,request.approvedPromptId);
    assert.deepEqual(calls.map(c=>c.id).sort(),[...request.candidateIds].sort());
    assert.equal(calls[0].input,calls[1].input);
    assert.ok(calls.every(c=>c.input.includes(publicTask) && !c.input.includes(privateMarker)));
    const grades=saved.assessments.filter(g=>g.graderId===request.graderIds[0]);
    assert.deepEqual(grades.map(g=>g.value).sort(),[0,1]);
  } finally {await service.close();}
  const reopened=openWorkspace(options);
  try {
    await reopened.waitForRun(saved.manifest.id);
    const replay=await reopened.invoke("detail",saved.manifest.id);
    assert.deepEqual(savedOutcome(replay),savedOutcome(saved));
    assert.equal(calls.length,2);
  } finally {await reopened.close();}
});

test("a dataset run pins the owner-deployed agent, retains its tool evidence and excludes the held-out reference",async t=>{
  const directory=profile(t),root="http://127.0.0.1:8123/v1",digest="a".repeat(64),model="packet-reviewer";
  const release=agentProviderAdapters.hermes.releaseEndpoint(root,digest),inputs:string[]=[];
  let retired=false;
  const operations=agentRuntimeOperations({...agentProviderAdapters,hermes:{...agentProviderAdapters.hermes,
    discover:async endpoint=>{
      const profile={model,keyRequired:false,toolEvents:true};
      if(endpoint===root)return {...profile,catalog:{schema:1,flowId:"packet",name:"Packet review",description:"Fictional commissioning case.",
        versions:retired?[]:[{digest,model,label:"Version one"}]}};
      assert.equal(endpoint,release);
      return {...profile,version:{flowId:"packet",digest}};
    },
    check:async candidate=>{assert.equal(candidate.flow?.digest,digest);assert.equal(candidate.endpoint,release);},
    invoke:async(candidate,input,opts)=>{
      assert.equal(candidate.revision,digest);inputs.push(input);
      const agent:AgentRunReceipt={provider:"hermes",sessionKey:opts.sessionKey,remoteRunId:"native-"+opts.sessionKey,
        status:"completed",servedRevision:digest,traceCoverage:"complete",actions:[{seq:1,tool:"lookup_packet",phase:"completed"}]};
      opts.onReceipt(agent);opts.onConfirmedAnswer?.("HOLD",agent);
      return {...reply("HOLD",{},"completed"),agent};
    },
  }});
  const row={case_id:"packet",dataset_version:"1",split:"development",prompt:publicTask,reference:privateMarker,sme_rationale:"private-manufacturing-rationale"};
  const source={name:"receiving.jsonl",text:JSON.stringify(row)};
  const service=openWorkspace({profileDirectory:directory,adapters:{...modelTransport().adapters,...operations},
    host:{chooseDatasetFile:async()=>source},backgroundProcessing:false});
  try {
    const agentId=await service.invoke("connectAgent",{provider:"hermes",baseUrl:root,key:""});
    const imported=present(await service.invoke("import","reference"));
    const datasetId=await service.invoke("commitImport",imported.token,{industry:"Manufacturing",family:"Receiving",category:"Commissioning",tags:[],changeNote:"",source:"Synthetic",parentId:null});
    const graderId=await service.invoke("saveGrader",{intent:"create",name:"Inventory consulted",criteria:"lookup_packet",type:"trajectory",category:"Evidence",industry:"Manufacturing",threshold:1});
    const request:UiStartRun={mode:"dataset",candidateScope:"agents",candidateIds:[agentId],graderIds:[graderId],datasetId,animation:false};
    const id=await service.invoke("start",request);
    await service.waitForRun(id);
    const run=await service.invoke("detail",id);
    assert.equal(run.status,"completed");
    assert.equal(run.manifest.candidates[0].flow?.digest,digest);
    assert.equal(run.manifest.candidates[0].revision,digest);
    assert.equal(run.manifest.graders.find(g=>g.id===graderId)?.version,1);
    assert.equal(run.results[0].agent?.actions[0].tool,"lookup_packet");
    assert.equal(run.assessments.find(g=>g.graderId===graderId)?.value,1);
    assert.equal(inputs.length,1);assert.match(inputs[0],/receiving packet K17/);
    assert.ok(!inputs[0].includes(privateMarker));assert.ok(!inputs[0].includes(row.sme_rationale));
    retired=true;
    await service.invoke("refreshAgentVersions",{provider:"hermes",baseUrl:root});
    await assert.rejects(service.invoke("start",request));
    assert.equal(inputs.length,1);
    assert.equal((await service.invoke("detail",id)).manifest.candidates[0].flow?.digest,digest);
  } finally {await service.close();}
});

test("the profile owner holds the lock until the host journal has drained", async t=>{
  const profileDirectory=profile(t);
  let entered=()=>{},finish=()=>{};
  const draining=new Promise<void>(resolve=>{entered=resolve;});
  const gate=new Promise<void>(resolve=>{finish=resolve;});
  const workspace=openWorkspace({profileDirectory,backgroundProcessing:false,host:{
    stopMonitoring:async()=>{entered();await gate;}
  }});
  const closing=workspace.close();
  try {
    await draining;
    assert.throws(()=>openWorkspace({profileDirectory}),/workspace is already open/i);
  } finally {finish();await closing;}
  await openWorkspace({profileDirectory,backgroundProcessing:false}).close();
});
