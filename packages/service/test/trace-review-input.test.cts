import assert from "node:assert/strict";
import {setTimeout as wait} from "node:timers/promises";
import {test} from "node:test";
import {Bench} from "../lib/bench.cjs";
import {OpikExperiments} from "../lib/opik-experiments.cjs";
import type {PublishedCase} from "../lib/opik-review-read.cjs";
import type {SyncReceipt} from "../lib/opik-types.cjs";
import {startPostRunServices} from "../lib/post-run.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {openTraceReviewSource} from "../lib/trace-review-input.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

async function recorded(){
  let candidates=0,judges=0;
  const models:LocalCandidate[]=["first","second","lfm3-1.7b"].map(model=>({id:"ollama/"+model,kind:"model",provider:"ollama",model,loaded:true}));
  const bench=new Bench(":memory:",{discover:async()=>[{...inventory(models),checkedAt:new Date().toISOString()}],
    invoke:async()=>{candidates++;return reply("Hold the lot.");},
    expertLogStage:async()=>{judges++;return reply(JSON.stringify({claim_check:"The recorded receiving rule supports holding this lot.",
      claimScope:"record_limited",classification:"supported"}));}},withoutPower);
  await bench.refresh();
  const datasetId=bench.import("reference","Receiving checkpoints",["lot-1","lot-2"].map(case_id=>JSON.stringify({case_id,
    dataset_version:"1",split:"development",prompt:"Receiving policy requires a hold. Give the operator the requested disposition.",reference:"Hold the lot."})).join("\n"));
  const grade=bench.graders.save({name:"Hold disposition",industry:"General",category:"Disposition",type:"contains",criteria:"Hold",threshold:1},[]);
  const id=bench.start({mode:"dataset",candidateIds:models.slice(0,2).map(m=>m.id),datasetId,datasetScorer:"exact-reference",graderIds:[grade]});
  await present(bench.active).done;
  return {bench,id,calls:()=>({candidates,judges}),original:bench.detail(id),grade};
}

test("manual post-run analysis and native review process all three healthy cases in a four-case evaluation with corrupt case and grade rows",async t=>{
  const {bench,id,calls,original}=await recorded();
  assert.equal(calls().candidates,4);
  const seen:string[]=[];
  class RecordedNative extends OpikExperiments{
    override async readReviewCase(row:PublishedCase){
      seen.push(row.localTraceId);
      return {traceId:row.traceId,localTraceId:row.localTraceId,modelSpans:1,toolSpans:0,feedbackCount:0,feedback:[],tools:[],turns:[]};
    }
  }
  const opik=new RecordedNative(bench,{env:{DASH_OPIK_API_URL:"http://127.0.0.1:1/api"},makeApi:()=>assert.fail("Unexpected network request.")});
  assert.ok(opik.config.configured);
  const experiments=original.manifest.candidates.map(candidate=>{
    const experiment=opik.stableId("experiment/"+id+"/"+candidate.id);
    for(const r of original.results.filter(r=>r.candidateId===candidate.id)){
      const prefix="experiment/"+experiment+"/case/"+r.caseId;
      opik.stableId(prefix+"/trace");opik.stableId(prefix+"/span");
    }
    return {id:experiment,name:"QA",candidate:candidate.model,traces:2,scores:2};
  });
  const receipt:SyncReceipt={runId:id,projectId:"QA",datasetId:"native-dataset",datasetName:"Receiving",versionId:"version",version:"1",
    caseCount:2,experiments,syncedAt:new Date().toISOString()};
  bench.db.prepare("INSERT INTO opik_export_jobs(destination,run,state,receipt) VALUES(?,?,'synced',?)").run(opik.config.key,id,JSON.stringify(receipt));
  const [damaged,...healthy]=original.results;
  bench.db.prepare("UPDATE results SET record='{' WHERE run=? AND candidate=? AND case_id=?").run(id,damaged.candidateId,damaged.caseId);
  const first=healthy[0];
  bench.db.prepare("INSERT INTO assessments VALUES(?,?,?,?,?,?)").run("bad-grade",id,first.candidateId,first.caseId,new Date().toISOString(),"{");
  assert.throws(()=>bench.detail(id));
  const services=startPostRunServices(bench,opik);
  t.after(async()=>{await services.stop();bench.db.close();});
  services.analyze(id);
  await services.reviewers.whenIdle();
  assert.equal(services.reviewers.summary(id).local.reviewed,3);
  const limit=Date.now()+5000;
  while(services.reviewers.summary(id).opik.reviewed!==3 && Date.now()<limit){
    services.native.wake();
    await wait(15);
    await services.reviewers.whenIdle();
  }
  assert.deepEqual(seen.sort(),healthy.map(r=>r.trace.id).sort());
  assert.equal(services.reviewers.summary(id).opik.reviewed,3);
  assert.deepEqual(services.native.status(id),{ready:3,pending:0,unavailable:1});
  for(const r of healthy){
    assert.equal(services.reviewers.summary(id,r.trace.id).local.reviewed,1);
    assert.equal(services.reviewers.summary(id,r.trace.id).opik.reviewed,1);
  }
  assert.equal(calls().candidates,4);assert.ok(calls().judges>=3);
});

test("malformed records that claim a sibling trace cannot authorize that identity, and grade receipts must belong to their saved SQL row",async t=>{
  const {bench,id,original,grade}=await recorded();
  t.after(()=>bench.db.close());
  const [first,second,third,fourth]=original.results;
  const update=bench.db.prepare("UPDATE results SET record=? WHERE run=? AND candidate=? AND case_id=?");
  update.run(JSON.stringify({trace:{id:second.trace.id}}),id,first.candidateId,first.caseId);
  update.run(JSON.stringify({...third,trace:{...third.trace,candidateId:"other"}}),id,third.candidateId,third.caseId);
  const record=original.assessments.find(a=>a.candidate===fourth.candidateId && a.caseId===fourth.caseId && a.graderId===grade);
  assert.ok(record);
  bench.db.prepare("INSERT INTO assessments VALUES(?,?,?,?,?,?)").run("foreign-row",id,fourth.candidateId,fourth.caseId,record.created,JSON.stringify(record));
  const source=openTraceReviewSource(bench.db,id);
  for(const invalid of [first,second,third])assert.equal(source.read(invalid.candidateId,invalid.caseId,invalid.trace.id),undefined);
  const snapshot=present(source.read(fourth.candidateId,fourth.caseId,fourth.trace.id));
  assert.deepEqual(snapshot.results.map(r=>r.trace.id),[fourth.trace.id]);
  assert.equal(snapshot.assessments.filter(a=>a.graderId===grade).length,1);
});

test("a reviewer reads only the indexed case and its grader receipts in a sparse 300,000-case run",async t=>{
  const {bench,id,original}=await recorded();
  t.after(()=>bench.db.close());
  const selected=original.results[0];
  bench.db.prepare(`WITH RECURSIVE cases(n,id) AS (
    VALUES(1,'lot-1') UNION ALL SELECT n+1,'lot-'||(n+1) FROM cases WHERE n<300000)
    UPDATE runs SET manifest=json_set(manifest,'$.caseIds',json((SELECT json_group_array(id) FROM cases))) WHERE id=?`).run(id);
  const source=openTraceReviewSource(bench.db,id),page=present(source.read(selected.candidateId,selected.caseId,selected.trace.id));
  assert.deepEqual(page.manifest.caseIds,[selected.caseId]);
  assert.deepEqual(page.results.map(r=>r.trace.id),[selected.trace.id]);
  assert.ok(page.assessments.every(a=>a.candidate===selected.candidateId && a.caseId===selected.caseId));
  assert.equal(source.read(selected.candidateId,"lot-300000",selected.trace.id),undefined);
  assert.equal(source.reviewable(),true);
});
