import test from "node:test";
import {setTimeout as delay} from "node:timers/promises";
import {decodeResult,decodeManifest} from "../lib/run-decode.cjs";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {Bench} from "../lib/bench.cjs";
import {setCaseConcurrency} from "../lib/case-concurrency.cjs";
import type {InvokeOptions,LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

function latch(){
  let release=()=>{};
  const ready=new Promise<void>(resolve=>{release=resolve;});
  return {ready,release};
}

const model:LocalCandidate={id:"lmstudio/inspector",kind:"model",provider:"lmstudio",
  model:"inspector",loaded:true,parallelCapacity:2};

test("five saved cases share two runtime slots, stream independent usage and preserve scores offline",{timeout:30000},async t=>{
  const directory=mkdtempSync(join(tmpdir(),"dash-local-case-"));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const file=join(directory,"test.sqlite"), entered=latch(), holdFirst=latch(), holdSecond=latch();
  const calls=new Map<string,InvokeOptions>();
  const observed:string[]=[];
  let live=0,peak=0;
  const bench=new Bench(file,{discover:async()=>[inventory([model])],invoke:async(_candidate,messages,options)=>{
    const prompt=present(messages.at(-1)).content;
    observed.push(prompt);
    calls.set(prompt,options);
    peak=Math.max(++live,peak);
    if(live===2)entered.release();
    try{
      if(prompt==="task-a")await holdFirst.ready;
      if(prompt==="task-b")await holdSecond.ready;
      return reply(prompt==="task-c"?"incorrect":"recorded",{input_tokens:3,output_tokens:1},"stop");
    }finally{live--;}
  }},withoutPower);
  const records=["a","b","c","d","e"].map(case_id=>JSON.stringify({case_id,prompt:"task-"+case_id,
    reference:"recorded",dataset_version:"1",split:"development"}));
  await bench.refresh();
  setCaseConcurrency(bench.db,{mode:"manual",limit:4});
  const datasetId=bench.import("reference","Synthetic decisions",records.join("\n"));
  const request={mode:"dataset",candidateIds:[model.id],datasetId,datasetScorer:"exact-reference"} as const;
  const start=()=>bench.start({...request,candidateIds:[...request.candidateIds]});
  let runId="";
  try{
    runId=start();
    assert.equal(bench.detail(runId).caseQueueReady,false);
    const done=present(bench.active?.done);
    try{
      await Promise.race([entered.ready,done.then(()=>{throw Error("Run ended before the first pair of cases overlapped.");})]);
      const detail=bench.detail(runId);
      assert.deepEqual(detail.manifest.caseExecution,{mode:"manual",workspaceLimit:4,limit:2,targets:[{candidateId:model.id,limit:2,capacity:{source:"lmstudio-instance",limit:2}}]});
      assert.equal(detail.caseQueueReady,true);
      const parts=present(detail.candidatePartials);
      assert.deepEqual(parts.map(p=>p.caseId).sort(),["a","b"]);
      for(const [i,id] of ["a","b"].entries())present(calls.get("task-"+id)).onCandidateUsage?.({outputTokens:i+1});
      const cursors=parts.map(part=>({candidateId:part.candidateId,caseId:part.caseId,offset:0,usageRevision:0}));
      const progress=bench.runLaneProgress(runId,present(detail.liveRevision),cursors);
      assert.ok(progress.kind==="lanes");
      assert.deepEqual(progress.updates.map(u=>[u.caseId,u.usage?.outputTokens]).sort(),[["a",1],["b",2]]);
      setCaseConcurrency(bench.db,{mode:"manual",limit:1});
      await delay(40);
      holdSecond.release();
    }finally{holdFirst.release();holdSecond.release();await done;}
    const detail=bench.detail(runId);
    assert.equal(detail.status,"completed");
    assert.equal(peak,2);
    const timing=present(detail.manifest.harnessTiming);
    assert.ok(present(timing.externalByRoleMs?.candidate)>=25);
    assert.equal(timing.externalByRoleMs?.judge,undefined);
    assert.equal(timing.externalAdapterMs,timing.externalByRoleMs?.candidate);
    assert.equal(present(timing.externalAdapterMs)+present(timing.outsideExternalAdapterMs),timing.executionMs);
    const early=detail.results.find(row=>row.caseId==="a");
    const later=detail.results.find(row=>row.caseId==="e");
    assert.ok(present(later?.dashQueue).waitMs>=present(early?.dashQueue).waitMs+25);
    for(const row of detail.results) {
      assert.equal(row.telemetry?.latency_ms,1);
      assert.ok(Number.isSafeInteger(row.dashQueue?.waitMs));
      assert.ok(present(row.dashEvaluation?.checkpointWrites)>=1);
      assert.ok(present(row.dashEvaluation?.checkpointMs)>=0);
      assert.ok(present(row.dashEvaluation?.gradingMs)>=0);
      assert.equal(row.dashEvaluation?.judgeGradingMs,undefined);
    }
    assert.equal(observed.length,5);
    assert.equal(new Set(observed).size,5);
    assert.equal(detail.results.filter(r=>r.score?.pass).length,4);
    assert.equal(detail.results.find(r=>r.caseId==="c")?.score?.pass,false);
    assert.equal(detail.manifest.caseExecution?.limit,2);
    const repeat=start();await present(bench.active?.done);
    assert.equal(bench.detail(repeat).manifest.caseExecution?.limit,1);
  }finally{bench.db.close();}
  const reopened=new Bench(file,{discover:async()=>[],invoke:async()=>{throw Error("Offline reopen submitted a new inference.");}},withoutPower);
  try{
    const saved=reopened.detail(runId);
    const measured=present(saved.manifest.harnessTiming);
    assert.ok(present(measured.externalByRoleMs?.candidate)>=25);
    const legacyTiming={executionMs:measured.executionMs};
    const decodeTiming=(harnessTiming:unknown)=>decodeManifest(JSON.stringify({...saved.manifest,harnessTiming})).harnessTiming;
    assert.deepEqual(decodeTiming(legacyTiming),legacyTiming);
    assert.equal(decodeTiming(undefined),undefined);
    const damaged=decodeTiming({...measured,outsideExternalAdapterMs:-1});
    assert.equal(damaged?.externalAdapterMs,undefined);
    assert.equal(damaged?.executionMs,measured.executionMs);
    assert.equal(saved.results.length,5);
    assert.ok(present(saved.results.find(row=>row.caseId==="e")?.dashQueue).waitMs>=25);
    assert.deepEqual(saved.manifest.caseExecution?.targets[0]?.capacity,{source:"lmstudio-instance",limit:2});
    // Older receipts and manifests do not acquire current measurements or a claimed historical source.
    const {dashEvaluation,dashQueue,...earlier}=present(saved.results[0]);
    const legacy=decodeResult(JSON.stringify(earlier));
    assert.equal(legacy.dashEvaluation,undefined);assert.equal(legacy.dashQueue,undefined);
    const target=present(saved.manifest.caseExecution?.targets[0]);
    const oldPlan={...saved.manifest.caseExecution,targets:[{candidateId:target.candidateId,limit:target.limit}]};
    assert.equal(decodeManifest(JSON.stringify({...saved.manifest,caseExecution:oldPlan})).caseExecution?.targets[0]?.capacity,undefined);
    const invalidMeasurement=decodeResult(JSON.stringify({...earlier,dashQueue:{waitMs:-3},dashEvaluation:{checkpointMs:-1}}));
    assert.equal(invalidMeasurement.dashQueue,undefined);assert.equal(invalidMeasurement.dashEvaluation,undefined);
    assert.deepEqual(invalidMeasurement.score,earlier.score);
    assert.equal(saved.manifest.caseExecution?.targets[0]?.limit,2);
    assert.equal(saved.results.filter(r=>r.score?.pass).length,4);
  }finally{reopened.db.close();}
});

test("judge-backed grading records the elapsed assessment independently of candidate latency on failure", {timeout:20000},async t=>{
  const judge:LocalCandidate={kind:"model",id:"lmstudio/independent",model:"independent",provider:"lmstudio",loaded:true};
  const candidate:LocalCandidate={kind:"model",id:"lmstudio/picking",model:"picking",provider:"lmstudio",loaded:true};
  const models=[candidate,judge];
  let candidateCalls=0, judgeCalls=0;
  const bench=new Bench(":memory:",{discover:async()=>[inventory(models)],probeChatJudge:async()=>{},invoke:async selected=>{
    if(selected.id===candidate.id){candidateCalls++;return reply("HOLD",{latency_ms:9});}
    assert.equal(selected.id,judge.id);judgeCalls++;await delay(35);throw Error("Synthetic unavailable");
  }},withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const datasetId=bench.import("reference","Receiving decision",JSON.stringify({case_id:"one",prompt:"Disposition?",reference:"HOLD",dataset_version:"1",split:"development"}),{industry:"Manufacturing",family:"Receiving",category:"Handoff"});
  const grader=bench.graders.save({name:"Confirmed hold",category:"Receiving",industry:"Manufacturing",type:"judge",criteria:"Require the hold decision.",threshold:1,judgeId:judge.id},models);
  const start=()=>bench.start({mode:"dataset",datasetId,candidateIds:[candidate.id],graderIds:[grader],datasetScorer:"selected-graders"});
  setCaseConcurrency(bench.db,{mode:"manual",limit:3});
  const id=start();await present(bench.active?.done);
  const run=bench.detail(id), row=present(run.results[0]);
  assert.equal(candidateCalls,1);assert.equal(judgeCalls,1);
  const roleMs=present(run.manifest.harnessTiming?.externalByRoleMs);
  assert.ok(present(roleMs.candidate)>=0);
  assert.ok(present(roleMs.judge)>=25);
  assert.ok(present(roleMs.readiness)>=0);
  assert.equal(roleMs.expertReview,undefined);
  assert.deepEqual(run.manifest.caseExecution?.targets[0],{candidateId:candidate.id,limit:1,capacity:{source:"manual-setting",limit:3}});
  assert.equal(row.output,"HOLD");assert.equal(row.error,null);assert.equal(row.telemetry?.latency_ms,9);
  assert.ok(present(row.dashEvaluation?.judgeGradingMs)>=25);
  assert.ok(present(row.dashEvaluation?.gradingMs)>=present(row.dashEvaluation?.judgeGradingMs));
  assert.equal(run.assessments[0]?.pass,null);
  assert.ok(present(run.assessments[0]?.elapsedMs)>=25);
  setCaseConcurrency(bench.db,{mode:"auto"});
  const auto=start();await present(bench.active?.done);
  assert.deepEqual(bench.detail(auto).manifest.caseExecution?.targets[0]?.capacity,{source:"automatic-fallback",limit:1});
});
