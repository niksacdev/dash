import {operationCounts} from "./monitor-observations.cjs";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Bench} from "../lib/bench.cjs";
import {ExpertLog,flaggedCases,consultExpert} from "../lib/expert-log.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

test("a scored case produces a durable reviewed observation, filters independently scored lanes, and keeps the source private",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"dash-expert-log-")),file=join(dir,"state.sqlite");t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const models:LocalCandidate[]=["lfm3-fake","other"].map(id=>({id,model:id,kind:"model",provider:"ollama",loaded:true,revision:id+"-v2"}));
  let dispatches=0,consultations=0;
  const bench=new Bench(file,{
    discover:async()=>[inventory(models)],
    invoke:async model=>{dispatches++;return reply(model.id==="other"?"yes":"SECRET_CANDIDATE_ANSWER");},
    expertLogStage:async (model,turns)=>{
      consultations++; assert.equal(model.id,"lfm3-fake");
      assert.match(turns[0].content,/manufacturing workflow/);
      assert.doesNotMatch(JSON.stringify(turns),/SECRET_|secret-case/);
      assert.deepEqual(JSON.parse(turns[1].content).cases[0].grade,{score:0,threshold:1});
      return reply(JSON.stringify({findings:[{id:0,target:"model",citations:["grade","response"],investigation:"Test whether changing a verified source value changes the matching answer."}]}));
    },
  },withoutPower);
  await bench.refresh();
  const data={case_id:"secret-case",dataset_version:"v1",split:"development",prompt:"SECRET_TASK",reference:"yes",sme_rationale:"SECRET_REASON"};
  const id=bench.import("reference","Temperature release V1",JSON.stringify(data),{industry:"Manufacturing",family:"Temperature release",category:"Receiving"});
  const reviews=operationCounts("expert.review");
  const run=bench.start({mode:"dataset",datasetId:id,candidateIds:models.map(m=>m.id),datasetScorer:"exact-reference"});
  await present(bench.active).done;
  const get=()=>bench.expertLog.list({status:"pending"},id=>bench.detail(id));
  const row=present(get().entries[0]),original=bench.detail(run);
  assert.ok(present(original.manifest.harnessTiming?.externalByRoleMs?.expertReview)>=0);
  assert.equal(get().total,1);assert.equal(row.run,run);assert.equal(row.score,0);assert.equal(row.threshold,1);
  assert.equal(row.trace,original.results.find(r=>r.candidateId==="lfm3-fake")?.trace.id);
  assert.equal(row.revision,"lfm3-fake-v2");assert.equal(row.graderVersion,original.report?.metrics[0].version);
  assert.deepEqual(row.citations,["grade","response"]);assert.match(row.focus,/Exact reference match.*changing a verified/);
  assert.equal(consultations,1);assert.match(row.source,/Manufacturing expert.*model-authored investigation/);assert.ok(row.expertRevision);
  assert.equal(row.improvement?.target,"model");assert.match(row.improvement.retest,/changing a verified source value/);
  assert.doesNotMatch(JSON.stringify(row),/SECRET_/);
  assert.equal(bench.expertLog.approvedText({}),"");
  const changes={id:row.id,category:"Source grounding",decision:"approved",focus:"Test the revised calibration independently."};
  bench.expertLog.decide(changes);
  bench.expertLog.decide(changes);
  assert.throws(()=>bench.expertLog.decide({...changes,decision:"dismissed"}),/already reviewed/);
  bench.db.prepare("DELETE FROM expert_log_runs WHERE run=?").run(run);
  assert.equal(get().entries.length,0);assert.equal(consultations,1);assert.equal(dispatches,2);
  const flagged=flaggedCases(original);
  assert.equal(flagged.length,1);
  const failed=original.results.find(r=>r.candidateId===row.candidateId)!;
  assert.equal(flaggedCases({...original,manifest:{...original.manifest,fixture:true}}).length,0);
  assert.equal(flaggedCases({...original,results:[{...failed,error:"Unobserved completion"}]}).length,0);
  assert.equal(flaggedCases({...original,results:[{...failed,score:null}]}).length,0);
  const sequence={...failed,trace:{...failed.trace,steps:[
    {at:failed.trace.started,action:"Check model capacity"},{at:failed.trace.started,action:"Invoke ollama"},
    {at:failed.trace.started,action:"SECRET_PROVIDER_REASON"},{at:failed.trace.started,action:"Grade with "+present(original.manifest.pack).scorer},
  ]}};
  const journey=flaggedCases({...original,results:[sequence]})[0].entry.evidence.filter(item=>["capacity","dispatch","scenario"].includes(item.id));
  assert.deepEqual(journey.map(item=>item.id),["capacity","dispatch","scenario"]);
  assert.deepEqual(journey.map(item=>item.source.split(" · ").pop()),["step 1","step 2","step 4"]);
  assert.doesNotMatch(JSON.stringify(journey),/SECRET/);
  const mismatch={...failed,trace:{...failed.trace,candidateId:"a different candidate"}};
  assert.equal(flaggedCases({...original,results:[mismatch]}).length,0);
  const disabled=flaggedCases(original);
  await consultExpert(disabled,bench.workflow.roles(),[],bench.adapters,new AbortController().signal);
  assert.equal(disabled[0].entry.source,"Trace and scoring rule");assert.equal(consultations,1);
  const forged=flaggedCases(original);
  await consultExpert(forged,bench.workflow.roles(),[inventory(models)],{...bench.adapters,expertLogStage:async()=>reply('{"findings":[{"id":0,"option":99}]}')},new AbortController().signal);
  assert.equal(forged[0].entry.source,"Trace and scoring rule");
  assert.deepEqual(operationCounts("expert.review"),{...reviews,completed:reviews.completed+1,failed:reviews.failed+1});
  for(const unsafe of [
    {citations:["grade","disposition"],investigation:"Test whether the rule changes with another measurement."},
    {citations:["grade"],target:"judge",investigation:"Compare prior years using the same inspection."},
  ]){
    await consultExpert(forged,bench.workflow.roles(),[inventory(models)],{...bench.adapters,expertLogStage:async()=>reply(JSON.stringify({findings:[{id:0,target:"model",...unsafe}]}))},new AbortController().signal);
    assert.equal(forged[0].entry.source,"Trace and scoring rule");
  }
  const paired=[...flaggedCases(original),...flaggedCases(original)];
  const second=paired[1].entry;second.metric="Evidence citation";second.score=0.5;
  second.evidence[0].fact="Evidence citation scored 0.5 against a pass threshold of 1.";
  const investigations=["Compare the cited source before and after changing one field in the case.","Check whether the reviewer agrees with a score of 0.5 when the answer cites a secondary source."];
  await consultExpert(paired,bench.workflow.roles(),[inventory(models)],{...bench.adapters,expertLogStage:async()=>reply(JSON.stringify({
    findings:investigations.map((investigation,id)=>({id,target:"model",citations:["grade","response"],investigation})),
  }))},new AbortController().signal);
  assert.equal(paired[0].entry.category,second.category);
  for(const [id,flag] of paired.entries()){
    assert.match(flag.entry.source,/Manufacturing expert/);assert.ok(flag.entry.focus.endsWith(investigations[id]));
  }
  const unsupported=flaggedCases(original);
  await consultExpert(unsupported,bench.workflow.roles(),[inventory(models)],{...bench.adapters,expertLogStage:async()=>reply(JSON.stringify({findings:[{id:0,target:"model",citations:["grade"],investigation:"Compare human and grader judgments at a score of 17."}]}))},new AbortController().signal);
  assert.match(unsupported[0].entry.focus,/same prompt, evidence and pinned/);assert.doesNotMatch(unsupported[0].entry.focus,/17/);
  assert.match(unsupported[0].entry.source,/model-selected target, receipt-based retest/);
  const targetFlags=[...flaggedCases(original),...flaggedCases(original),...flaggedCases(original)];
  const withDispatch=targetFlags[0],withoutDispatch=targetFlags[1],ruleFlag=targetFlags[2];
  withoutDispatch.hasDispatchInput=false;
  withDispatch.entry.metric="SECRET_RUBRIC_LABEL";
  withDispatch.entry.evidence[0].fact="SECRET_RUBRIC_LABEL and private imported text";
  const promptAdvice={id:0,target:"prompt",
    citations:["grade","response"],investigation:"Compare decisions after clarifying which record governs the answer."};
  const ruleAdvice={id:2,target:"grader",
    citations:["grade"],investigation:"Compare two rubric versions on the same independently labeled answers."};
  await consultExpert(targetFlags,bench.workflow.roles(),[inventory(models)],{...bench.adapters,expertLogStage:async(_model,turns)=>{
    assert.doesNotMatch(turns[1].content,/SECRET|secret-case|lfm3-fake|private imported/);
    assert.match(turns[1].content,/"targets":\["model","prompt","grader"\]/);
    assert.match(turns[1].content,/"targets":\["model","grader"\]/);
    return reply(JSON.stringify({findings:[promptAdvice,{...promptAdvice,id:1},ruleAdvice]}));
  }},new AbortController().signal);
  assert.equal(withDispatch.entry.improvement?.target,"prompt");
  assert.equal(withDispatch.entry.improvement.identity,withDispatch.targets.find(t=>t.target==="prompt")?.identity);
  assert.equal(withoutDispatch.entry.source,"Trace and scoring rule");
  assert.equal(ruleFlag.entry.improvement?.target,"grader");assert.ok(ruleFlag.entry.improvement.retest.endsWith(ruleAdvice.investigation));
  const asksForPrivateGrade=flaggedCases(original);
  await consultExpert(asksForPrivateGrade,bench.workflow.roles(),[inventory(models)],{...bench.adapters,expertLogStage:async()=>reply(JSON.stringify({
    findings:[{id:0,target:"model",citations:["grade"],investigation:"Test whether the model correctly identifies that the grader scored 0 against a pass threshold of 1."}],
  }))},new AbortController().signal);
  assert.match(asksForPrivateGrade[0].entry.source,/receipt-based retest/);
  assert.doesNotMatch(asksForPrivateGrade[0].entry.focus,/correctly identifies/);
  const historical=new DatabaseSync(":memory:");
  try{
    historical.exec("CREATE TABLE runs(id TEXT PRIMARY KEY, created TEXT, status TEXT); CREATE TABLE expert_log_runs(run TEXT PRIMARY KEY,state TEXT NOT NULL)");
    const historyLog=new ExpertLog(historical);
    for(const n of [1,2,3,4])historical.prepare("INSERT INTO runs VALUES(?,?,'completed')").run("r"+n,String(n));
    let repaired=false;
    const read=(id:string)=>{
      if(id!=="r1" || !repaired)throw Error("Synthetic damaged record");
      return {...original,manifest:{...original.manifest,id,fixture:true}};
    };
    historyLog.list({status:"pending"},read);assert.equal(historyLog.list({status:"pending"},read).unreadable,4);
    repaired=true;
    historyLog.list({status:"pending",retryUnavailable:true},read);
    assert.equal(historyLog.list({status:"pending",retryUnavailable:true},read).unreadable,3);
    assert.equal(historical.prepare("SELECT state FROM expert_log_runs WHERE run='r1'").get()?.state,"indexed");
  }finally{historical.close();}
  bench.db.close();
  const reopened=new DatabaseSync(file);try{
    const log=new ExpertLog(reopened);
    assert.equal(log.list({status:"approved",trace:row.trace},()=>assert.fail("Indexed runs should not need another read")).total,1);
    assert.match(log.approvedText({}),/Test the revised calibration/);assert.match(log.approvedText({}),new RegExp(row.trace));
    assert.doesNotMatch(log.approvedText({}),/SECRET_/);
    assert.equal(log.approvedText({category:"Decision policy"}),"");
  }finally{reopened.close();}
});
