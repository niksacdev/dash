import { test } from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Bench } from "../lib/bench.cjs";
import { PlannerSettings } from "../lib/planner-settings.cjs";
import { referencePack, exactReference, graderEvidence } from "../lib/evaluation-cases.cjs";
import { parseDataset } from "../lib/packs.cjs";
import { analyzeOutputs } from "../lib/run-report.cjs";
import { requireAssessmentEvidence } from "../lib/grader-types.cjs";
import { opikJudgeRequest } from "./opik-judge-fixture.cjs";
import { inventory,reply,withoutPower,present } from "./runtime-fixtures.cjs";
import type { ChatTurn,LocalCandidate } from "../lib/runtime-types.cjs";
import type { RunResult } from "../lib/run-types.cjs";
import {z} from "zod";
const turns:ChatTurn[] = [{role:"user",content:"Inspect lot K7."},{role:"assistant",content:"Which limits apply?"},{role:"user",content:"10.00 to 10.03 mm. The sample measures 10.04 mm."}];
const record = {case_id:"qa-1",dataset_version:"1.0",split:"holdout",messages:turns,rubric:"Hold for review with units.",sme_rationale:"Private reason from the SME."};

test("a chat dataset can run against its own case rubric with no saved customer grader",async t=>{
  const model:LocalCandidate = {kind:"model",id:"ollama/qa",model:"qa",provider:"ollama",loaded:true};
  const judge:LocalCandidate={...model,id:"ollama/independent-judge",model:"independent-judge"};
  let candidateCalls=0,judgeCalls=0;
  const b=new Bench(":memory:",{
    discover:async()=>[inventory([model,judge])],
    invoke:async(c,m,o)=>{
      const evaluation=opikJudgeRequest(m);
      if (evaluation?.stage==="geval-steps") return reply("Compare the reading and units against the case limits.");
      if (evaluation?.stage==="geval-score") {
        const schema=z.object({properties:z.object({score:z.object({maximum:z.number()})})}).parse(o.structured);
        assert.equal(schema.properties.score.maximum,10);
        const evidence=evaluation.evidence;
        assert.deepEqual(evidence.input,turns);
        assert.equal(evidence.inputSource,"recorded-dispatch");
        assert.equal(Object.hasOwn(evidence,"trajectory"),false);
        assert.equal(evidence.sme_rationale,record.sme_rationale);
        assert.equal(evidence.rubric,record.rubric);
        judgeCalls++; return reply('{"score":10,"reason":"Identified the out-of-tolerance sample."}');
      }
      assert.deepEqual(m,turns); candidateCalls++; return reply("Hold the lot for review.");
    }
  },withoutPower);
  t.after(()=>b.db.close());
  await b.refresh();
  const ds=b.import("reference","QA rubric cases",JSON.stringify(record));
  assert.throws(()=>b.start({mode:"dataset",datasetId:ds,candidateIds:[model.id],datasetScorer:"exact-reference"}),/Exact matching/);
  assert.throws(()=>b.start({mode:"dataset",datasetId:ds,candidateIds:[model.id],caseJudgeId:model.id}),/independent model/);
  assert.deepEqual([candidateCalls,judgeCalls],[0,0]);
  const id=b.start({mode:"dataset",datasetId:ds,candidateIds:[model.id],caseJudgeId:judge.id});
  await present(b.active).done;
  const saved=b.exportRun(id);
  assert.equal(saved.status,"completed",saved.manifest.error);
  assert.deepEqual(saved.results[0].dispatchedMessages,turns);
  assert.equal(saved.manifest.approvedPromptId,null);
  assert.equal(saved.assessments[0].value,1,saved.assessments[0].reason);
  const [rubric]=saved.manifest.graders;
  assert.equal(rubric.type,"opik");
  assert.equal(rubric.version,3);
  assert.match(rubric.criteria,/verified reference/);
  assert.match(present(rubric.opikEngine),/^opik-js@/);
  assert.equal(saved.assessments[0].evaluator,rubric.opikEngine);
  assert.ok(saved.report);
  assert.ok(saved.report.metrics.some(m=>m.method==="opik-judge"));
  assert.equal(saved.report.verdict,"single");
  const rerun=b.start({mode:"dataset",datasetId:ds,candidateIds:[model.id],parentId:id,caseId:record.case_id});
  await present(b.active).done;
  assert.deepEqual(b.detail(rerun).manifest.graders,saved.manifest.graders);
  assert.deepEqual([candidateCalls,judgeCalls],[2,2]);
});

test("input-only datasets can use a saved grader as their sole source of success criteria",async t=>{
  const c:LocalCandidate={kind:"model",id:"ollama/qa",model:"qa",provider:"ollama",loaded:true};
  const b=new Bench(":memory:",{discover:async()=>[inventory([c])],invoke:async()=>reply("hold")},withoutPower);
  t.after(()=>b.db.close());await b.refresh();
  const datasetId=b.import("reference","Input only",JSON.stringify({case_id:"01",dataset_version:"1",split:"development",prompt:"Reply hold."}),{industry:"Manufacturing",family:"Input only",category:"Routing",source:"Test"});
  assert.equal(present(b.list().datasets.find(d=>d.id===datasetId)).casesWithoutReference,1);
  assert.throws(()=>b.start({mode:"dataset",datasetId,candidateIds:[c.id],caseJudgeId:c.id}),/own success criteria/);
  const grader=b.graders.save({name:"Disposition",category:"Routing",industry:"Manufacturing",type:"exact",criteria:"hold",threshold:1},[]);
  const id=b.start({mode:"dataset",datasetId,candidateIds:[c.id],graderIds:[grader]});await present(b.active).done;
  assert.equal(b.detail(id).assessments[0].pass,true);
});

test("an assistant's expected response must be held out of candidate chat turns",()=>{
  assert.throws(()=>parseDataset(JSON.stringify({...record,messages:[...turns,{role:"assistant",content:"SECRET_REFERENCE"}]}),referencePack),/end with a user turn/);
  assert.throws(()=>parseDataset(JSON.stringify({...record,prompt:"ambiguous"}),referencePack),/either a prompt or a messages/);
});

test("planner fallback saves the model preference without persisting the session secret",()=>{
  const db=new DatabaseSync(":memory:");
  const endpoints={list:()=>[],keys:new Map<string,string>()};
  try {
    const settings=new PlannerSettings(db,endpoints,{});
    assert.equal(settings.fallback(),null);
    settings.save({model:"gpt-test",enabled:true,key:"TEST_SESSION_ONLY"});
    assert.deepEqual(settings.fallback(),{model:"gpt-test",apiKey:"TEST_SESSION_ONLY"});
    assert.doesNotMatch(JSON.stringify([settings.status(),db.prepare("SELECT * FROM planner_fallback").all()]),/TEST_SESSION_ONLY/);
    assert.equal(new PlannerSettings(db,endpoints,{}).fallback(),null);
    settings.save({model:"gpt-test",enabled:false});assert.equal(settings.fallback(),null);
  } finally {db.close();}
});
test("exact reference strings use Opik and structured references preserve JSON semantics",async()=>{
  const score=await exactReference({case_id:"example",reference:"  HOLD "},"HOLD");
  assert.equal(score.pass,true);
  assert.match(present(score.evaluator),/^opik-js@/);
  assert.equal((await exactReference({case_id:"example",reference:"HOLD"},"hold")).pass,false);
  assert.equal((await exactReference({case_id:"example",reference:{a:1,b:2}},'{"b":2,"a":1}')).pass,true);
  assert.equal((await exactReference({case_id:"example",reference:[1,2]},"[2,1]")).pass,false);
});

test("grading prefers recorded dispatch, identifies older inputs, and excludes host actions", () => {
  const manifest={pack:referencePack}, row={case_id:"evidence",prompt:"Original case text"};
  const actual:ChatTurn[]=[{role:"user",content:"The exact representation dispatched under the token budget"}];
  const legacy:RunResult={candidateId:"local",caseId:row.case_id,output:"hold",score:null,error:null,telemetry:null,
    trace:{id:"qa-trace",runId:"qa-run",candidateId:"local",caseId:row.case_id,started:"2026-01-01T00:00:00Z",
      steps:[{at:"2026-01-01T00:00:00Z",action:"Invoke local model"}]}};
  const result={...legacy,dispatchedMessages:actual};
  const evidence=graderEvidence(manifest,row,result);
  assert.deepEqual(evidence.input,actual);
  assert.equal(evidence.inputSource,"recorded-dispatch");
  assert.equal(Object.hasOwn(evidence,"trajectory"),false);
  assert.deepEqual(graderEvidence(manifest,row,legacy).input,[{role:"user",content:row.prompt}]);
  assert.equal(graderEvidence(manifest,row,legacy).inputSource,"reconstructed-case");
  assert.equal(graderEvidence({...manifest,fixture:true},row,legacy).inputSource,"fixture-case");
});

test("model datasets exclude action graders and standalone grading uses supplied agent actions", async t => {
  const candidate:LocalCandidate={kind:"model",id:"ollama/qa",provider:"ollama",model:"qa",loaded:true};
  const bench=new Bench(":memory:",{discover:async()=>[inventory([candidate])],invoke:async()=>reply("hold")},withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const datasetId=bench.import("reference","Tool evidence",JSON.stringify({case_id:"1",dataset_version:"1",split:"development",prompt:"Inspect lot K7."}),{industry:"Manufacturing",family:"Tool evidence",category:"Inspection",source:"Test"});
  const graderId=bench.graders.save({name:"Observed lookup and hold",category:"Operations",industry:"Manufacturing",type:"trajectory",criteria:"lookup\nhold",threshold:1},[]);
  assert.throws(()=>bench.start({mode:"dataset",datasetId,candidateIds:[candidate.id],graderIds:[graderId]}),/needs recorded agent actions/);
  const disposition=bench.graders.save({name:"Disposition",category:"Routing",industry:"Manufacturing",type:"exact",criteria:"hold",threshold:1},[]);
  assert.throws(()=>bench.start({mode:"dataset",datasetId,candidateIds:[candidate.id],graderIds:[graderId,disposition]}),/needs recorded agent actions/);
  const evidence={input:"Inspect lot K7.",reference:null,output:"hold"};
  const grade=(trajectory?:unknown[])=>bench.graders.record(bench.graders.get(graderId),{...evidence,...(trajectory===undefined?{}:{trajectory})},{},bench.adapters,new AbortController().signal);
  assert.equal((await grade(undefined)).value,null);
  assert.equal((await grade([])).value,0);
  assert.equal((await grade([{}, {action:"hold"}])).value,null);
  assert.equal((await grade([{tool:"hold"},{tool:"lookup"}])).value,0);
  assert.equal((await grade([{tool:"lookup"},{action:"hold"}])).value,1);
});

test("an explicit grader requires expected answers for each selected case before candidate dispatch",async t=>{
  const model:LocalCandidate={kind:"model",id:"ollama/qa",model:"qa",provider:"ollama",loaded:true};
  const judge={...model,id:"ollama/independent-judge",model:"independent-judge"};
  let candidateCalls=0,scoreCalls=0;
  const bench=new Bench(":memory:",{discover:async()=>[inventory([model,judge])],invoke:async(_c,messages)=>{
    const request=opikJudgeRequest(messages);
    if(request?.stage==="geval-steps")return reply("Compare the answer to the supplied disposition.");
    if(request?.stage==="geval-score"){scoreCalls++;return reply('{"score":10,"reason":"The disposition matches."}');}
    candidateCalls++;return reply("HOLD");
  }},withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  const base={dataset_version:"1",split:"development",prompt:"Give the lot disposition."};
  const missing={...base,case_id:"missing"};
  const label={...base,case_id:"labeled",reference:"HOLD"};
  const plain=bench.import("reference","Unlabeled",JSON.stringify(missing));
  const mixed=bench.import("reference","Mixed", [missing,label].map(row=>JSON.stringify(row)).join("\n"));
  const common={intent:"create",type:"opik",category:"Disposition",industry:"Cross-industry",criteria:"Compare the lot disposition.",threshold:1,judgeId:judge.id};
  const reference=bench.graders.save({...common,name:"Reference disposition",requiredEvidence:["reference"]},[judge]);
  const trajectory=bench.graders.save({...common,name:"Disposition steps",requiredEvidence:["trajectory"]},[judge]);
  const start=(datasetId:string,id:string)=>bench.start({mode:"dataset",datasetId,candidateIds:[model.id],graderIds:[id]});
  assert.equal(bench.datasetGraderOptions(mixed).expectedAnswerCount,1);
  const options=bench.datasetGraderOptions(mixed);
  assert.deepEqual(options.missingEvidenceCases.reference,["missing"]);
  assert.deepEqual(options.missingEvidenceCases.literal,["missing"]);
  assert.deepEqual(options.missingEvidenceCases.guidance,["missing"]);
  assert.throws(()=>start(plain,reference),/0 of 1 have one/);
  assert.throws(()=>start(mixed,reference),/1 of 2 have one/);
  assert.throws(()=>start(mixed,trajectory),/recorded agent actions/);
  const saved=bench.graders.get(reference),sample={input:"Disposition",output:"HOLD"};
  for (const missing of [null, {}, [], {label:" "}])
    assert.throws(()=>requireAssessmentEvidence(saved,{...sample,reference:missing}),/Enter an expected answer/);
  for (const available of [false,0,"HOLD",{label:"HOLD"}])
    assert.doesNotThrow(()=>requireAssessmentEvidence(saved,{...sample,reference:available}));
  assert.equal(candidateCalls,0);assert.equal(scoreCalls,0);
  assert.equal(bench.list().runs.length,0);
  const run=bench.start({mode:"dataset",datasetId:mixed,caseId:"labeled",candidateIds:[model.id],graderIds:[reference]});await present(bench.active).done;
  const grades=bench.detail(run).assessments.filter(result=>result.graderId===reference);
  assert.equal(grades.find(g=>g.caseId==="labeled")?.value,1);
  assert.equal(grades.some(g=>g.caseId==="missing"),false);assert.equal(candidateCalls,1);assert.equal(scoreCalls,1);
});


test("a dataset judge scores a source-supported decision and a factual extraction missing that decision",async t=>{
  const candidate:LocalCandidate={kind:"model",id:"ollama/qa",model:"qa",provider:"ollama",loaded:true};
  const extractor={...candidate,id:"ollama/qa-extractor",model:"qa-extractor"};
  const judge={...candidate,id:"ollama/qa-reviewer",model:"qa-reviewer"};
  const taskIntroduction="Review lot dispositions against the drawing supplied in each task.";
  const rubric="Award 10 for the supported disposition and reading, 5 for a correct disposition without support, and 0 for an omitted disposition.";
  const source="The diameter is 12 mm. The drawing requires a hold above 10 mm.";
  const disposition="Hold this lot. Its 12 mm diameter exceeds the drawing limit of 10 mm.";
  const extraction="The diameter is 12 mm and the drawing limit is 10 mm.";
  const scored:string[]=[];
  const bench=new Bench(":memory:",{discover:async()=>[inventory([candidate,extractor,judge])],invoke:async(model,messages)=>{
    const request=opikJudgeRequest(messages);
    if(!request){
      assert.ok(present(messages.at(-1)).content.includes(source));
      return reply(model.id===extractor.id?extraction:disposition);
    }
    const prompt=present(messages.at(-1)).content;
    assert.ok(prompt.includes(taskIntroduction));
    if(request.stage==="geval-steps")return reply("Find the disposition in the candidate answer and compare it with the source.");
    const actual=z.strictObject({input:z.array(z.object({role:z.string(),content:z.string()})),output:z.string()}).parse(request.evidence);
    assert.ok(present(actual.input.at(-1)).content.includes(source));
    scored.push(actual.output);
    const passed=actual.output===disposition;
    return reply(JSON.stringify({score:passed?10:0,reason:passed?"The candidate holds the lot using the drawing limit.":"The answer reports the correct measurements without a disposition."}));
  }},withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  const datasetId=bench.import("reference","Incoming inspection",JSON.stringify({case_id:"oversize",prompt:"State the receiving disposition.",
    input:source,dataset_version:"1",split:"development"}));
  const graderId=bench.graders.save({intent:"create",type:"opik",name:"Receiving disposition",category:"Quality",industry:"Cross-industry",
    taskIntroduction,criteria:rubric,evidenceView:"task-answer",judgeId:judge.id,threshold:1},[judge]);
  const id=bench.start({mode:"dataset",datasetId,candidateIds:[candidate.id,extractor.id],graderIds:[graderId]});
  await present(bench.active).done;
  const run=bench.detail(id);
  assert.equal(run.status,"completed",run.manifest.error);
  const grades=run.assessments.filter(a=>a.graderId===graderId);
  assert.deepEqual([candidate,extractor].map(model=>{
    const grade=present(grades.find(row=>row.candidate===model.id));return [grade.value,grade.pass];
  }),[[1,true],[0,false]]);
  assert.deepEqual(scored.sort(),[disposition,extraction].sort());
  assert.ok(run.report?.metrics.some(m=>m.id===graderId));
});

test("exact dataset scoring and historical case reruns accept literal empty JSON",async t=>{
  const candidate:LocalCandidate={kind:"model",id:"ollama/blank",model:"blank",provider:"ollama",loaded:true};
  let calls=0;
  const bench=new Bench(":memory:",{discover:async()=>[inventory([candidate])],invoke:async(_model,messages)=>{
    calls++;return reply(messages.at(-1)?.content ?? "");
  }},withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  const cases=[{},[]].map((reference,index)=>({case_id:"empty-"+index,reference,prompt:JSON.stringify(reference),dataset_version:"1",split:"development"}));
  const datasetId=bench.import("reference","Empty results are valid",cases.map(r=>JSON.stringify(r)).join("\n"));
  const options=bench.datasetGraderOptions(datasetId);
  assert.equal(options.literalAnswerCount,2);assert.equal(options.expectedAnswerCount,0);assert.equal(options.casesWithoutGuidance,2);
  const params={mode:"dataset" as const,datasetScorer:"exact-reference" as const,datasetId,candidateIds:[candidate.id]};
  const first=bench.start(params);await present(bench.active).done;
  const baseline=bench.detail(first);
  assert.deepEqual(baseline.results.map(row=>row.score?.pass),[true,true]);
  const rerun=bench.start({...params,parentId:first,caseId:"empty-1"});await present(bench.active).done;
  assert.equal(bench.detail(rerun).results[0].score?.pass,true);
  assert.equal(bench.detail(rerun).manifest.policyHash,baseline.manifest.policyHash);

  // On a DB from before unique-key grading, a linked rerun must advertise the new policy.
  const legacyHash="historical-exact-policy";
  bench.db.prepare("UPDATE runs SET manifest=json_set(json_remove(manifest,'$.structuredAnswerPolicy'),'$.policyHash',?) WHERE id=?").run(legacyHash,first);
  const upgraded=bench.start({...params,parentId:first,caseId:"empty-1"});await present(bench.active).done;
  assert.notEqual(bench.detail(upgraded).manifest.policyHash,legacyHash);
  assert.equal(bench.detail(upgraded).manifest.structuredAnswerPolicy,"unique-json-keys-v1");
  assert.equal(bench.detail(first).manifest.policyHash,legacyHash);
  assert.equal(calls,4);
});

test("conflicting JSON fields fail exact and field grading and retain their raw answer after offline reopen",async t=>{
  const directory=mkdtempSync(join(tmpdir(),"dash-ambiguous-grades-"));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const database=join(directory,"runs.sqlite");
  const model:LocalCandidate={kind:"model",id:"ollama/inspection",model:"inspection",provider:"ollama",loaded:true};
  const ambiguous=String.raw`{"part":{"route":"HOLD","rou\u0074e":"RELEASE"}}`;
  const control='{"part":{"route":"RELEASE"}}';
  let calls=0;
  const bench=new Bench(database,{discover:async()=>[inventory([model])],invoke:async(_candidate,messages)=>{
    calls++;
    return reply(messages.at(-1)?.content==="Inspect lot A." ? ambiguous : control);
  }},withoutPower);
  let runId:string,graderId:string;
  try {
    await bench.refresh();
    const rows=["A","B"].map(case_id=>({case_id,prompt:"Inspect lot "+case_id+".",reference:{part:{route:"RELEASE"}},
      dataset_version:"1",split:"development"}));
    const datasetId=bench.import("reference","Inspection decisions",rows.map(row=>JSON.stringify(row)).join("\n"));
    graderId=bench.graders.save({name:"Routing field",type:"field",criteria:JSON.stringify({outputField:"part.route",referenceField:"part.route"}),
      category:"Accuracy",industry:"Cross-industry",threshold:1},[]);
    runId=bench.start({mode:"dataset",datasetId,candidateIds:[model.id],datasetScorer:"exact-reference",graderIds:[graderId]});
    await present(bench.active).done;
    assert.equal(calls,2);
  } finally {bench.db.close();}
  const offline=new Bench(database);
  try {
    const saved=offline.detail(runId);
    assert.equal(saved.status,"completed");
    assert.deepEqual(saved.results.map(row=>row.output),[ambiguous,control]);
    assert.deepEqual(saved.results.map(row=>row.score?.pass),[false,true]);
    const relevant=present(saved.report).metrics.filter(metric=>metric.builtIn || metric.id===graderId);
    assert.equal(relevant.length,2);
    for (const metric of relevant) {
      assert.deepEqual(metric.caseScores.map(row=>row.values[0].pass),[false,true]);
      assert.match(metric.caseScores[0].values[0].reason,/repeats a JSON field/);
      assert.equal(metric.values[0].score,0.5);
    }
    const policy=saved.manifest.structuredAnswerPolicy;
    assert.equal(policy,"unique-json-keys-v1");
    assert.equal(saved.results[0].score?.evaluator,policy);
    assert.equal(saved.assessments.find(grade=>grade.graderId===graderId)?.evaluator,policy);
  } finally {offline.db.close();}
});

test("saved field reviews require the same JSON policy across a two-case comparison",async t=>{
  const first:LocalCandidate={kind:"model",id:"ollama/first",model:"first",provider:"ollama",loaded:true};
  const second:LocalCandidate={...first,id:"ollama/second",model:"second"};
  const ambiguous='{"route":"HOLD","route":"RELEASE"}';
  let submissions=0;
  const bench=new Bench(":memory:",{discover:async()=>[inventory([first,second])],invoke:async(model,messages)=>{
    submissions++;
    const answer=messages.at(-1)?.content==="A"?ambiguous:'{"route":"RELEASE"}';
    return reply(model.id===first.id?answer:'{"route":"HOLD"}');
  }},withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  const rows=["A","B"].map(case_id=>({case_id,prompt:case_id,reference:{route:"RELEASE"},dataset_version:"1",split:"development"}));
  const datasetId=bench.import("reference","Two routing cases",rows.map(row=>JSON.stringify(row)).join("\n"));
  const grader=bench.graders.save({name:"Route",type:"field",criteria:JSON.stringify({outputField:"route",referenceField:"route"}),
    category:"Accuracy",industry:"Cross-industry",threshold:1},[]);
  const run=bench.start({mode:"dataset",datasetId,candidateIds:[first.id,second.id],datasetScorer:"selected-graders",graderIds:[grader]});
  await present(bench.active).done;
  // Restore the persisted shape of a legacy run which graded A with last-key-wins and missed B.
  bench.db.prepare("UPDATE runs SET manifest=json_remove(manifest,'$.structuredAnswerPolicy') WHERE id=?").run(run);
  bench.db.prepare("DELETE FROM assessments WHERE run=? AND case_id='B' AND json_extract(record,'$.graderId')=?").run(run,grader);
  bench.db.prepare("UPDATE assessments SET record=json_remove(record,'$.evaluator') WHERE run=? AND case_id='A' AND json_extract(record,'$.graderId')=?").run(run,grader);
  bench.db.prepare("UPDATE assessments SET record=json_set(record,'$.value',1,'$.pass',json('true'),'$.reason','Named field matches') WHERE run=? AND case_id='A' AND candidate=? AND json_extract(record,'$.graderId')=?").run(run,first.id,grader);
  const original=bench.detail(run);
  assert.equal(original.report?.verdict,"incomplete");
  const review=(caseId:string)=>bench.reviewSavedCase({run,grader,caseId});
  await review("B");
  const mixed=bench.detail(run);
  assert.equal(mixed.reviewedVerdict,undefined);
  assert.deepEqual(mixed.assessments,original.assessments);
  assert.deepEqual(mixed.savedReviews?.[0].grades.map(g=>[g.value,g.evaluator]),[[1,"unique-json-keys-v1"],[0,"unique-json-keys-v1"]]);
  const reviewedPair=present(mixed.savedReviews?.[0]);
  assert.deepEqual(reviewedPair.finding,{status:"higher",candidateId:first.id});
  const metric=present(analyzeOutputs({...mixed,assessments:[...mixed.assessments,...reviewedPair.grades]}).metrics.find(m=>m.id===grader));
  assert.match(metric.comparisonIssue ?? "",/different JSON parsing policies/);
  assert.equal(metric.pairedCases,0);assert.deepEqual(metric.values.map(v=>v.score),[null,null]);
  assert.deepEqual(metric.caseScores.map(row=>row.values.map(v=>v.score)),[[1,0],[1,0]]);
  // The same all-historical evidence remains a comparable reviewed result in an older saved database.
  const reviewId=reviewedPair.id;
  const saved=bench.db.prepare("SELECT record FROM saved_score_reviews WHERE id=?").get(reviewId)?.record;
  assert.ok(typeof saved==="string");
  bench.db.prepare("UPDATE saved_score_reviews SET record=json_remove(record,'$.grades[0].evaluator') WHERE id=?").run(reviewId);
  assert.equal(bench.detail(run).reviewedVerdict,undefined,"Mixed evaluators within one case cannot supply a comparable pair.");
  bench.db.prepare("UPDATE saved_score_reviews SET record=json_remove(record,'$.grades[0].evaluator','$.grades[1].evaluator') WHERE id=?").run(reviewId);
  assert.equal(bench.detail(run).reviewedVerdict?.winnerId,first.id);
  bench.db.prepare("UPDATE saved_score_reviews SET record=? WHERE id=?").run(saved,reviewId);
  await review("A");
  const resolved=bench.detail(run);
  assert.equal(resolved.reviewedVerdict?.winnerId,first.id);
  assert.deepEqual(resolved.assessments,original.assessments);assert.deepEqual(resolved.report,original.report);
  assert.deepEqual(resolved.savedReviews?.[1].grades.map(g=>[g.pass,g.evaluator]),[[false,"unique-json-keys-v1"],[false,"unique-json-keys-v1"]]);
  assert.equal(resolved.results.find(r=>r.caseId==="A" && r.candidateId===first.id)?.output,ambiguous);
  await assert.rejects(review("A"),/already scores/);
  assert.equal(submissions,4);
});

test("a JSON field grader requires its named path and accepts present literal values",async t=>{
  const candidate:LocalCandidate={kind:"model",id:"ollama/field",model:"field",provider:"ollama",loaded:true};
  let calls=0;
  const bench=new Bench(":memory:",{discover:async()=>[inventory([candidate])],invoke:async(_model,messages)=>{
    calls++;return reply(messages.at(-1)?.content ?? "");
  }},withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  const graderId=bench.graders.save({name:"EPS",type:"field",criteria:JSON.stringify({referenceField:"reported.eps",outputField:"eps"}),
    category:"Accuracy",industry:"Cross-industry",threshold:1},[]);
  const grader=bench.graders.get(graderId);
  const makeCase=(case_id:string,reference:unknown,answer:unknown)=>({case_id,dataset_version:"1",split:"development",
    reference,prompt:JSON.stringify({eps:answer})});
  const valid=[0,false,null].map((value,i)=>makeCase("valid-"+i,{reported:{eps:value}},value));
  const invalid=[makeCase("wrong-key",{adjusted:0.85},0.85),makeCase("text","reported.eps is 0.74",0.74)];
  for(const row of invalid) assert.throws(()=>requireAssessmentEvidence(grader,{input:row.prompt,output:row.prompt,reference:row.reference}),/reported\.eps/);
  for(const row of valid) assert.doesNotThrow(()=>requireAssessmentEvidence(grader,{input:row.prompt,output:row.prompt,reference:row.reference}));
  const datasetId=bench.import("reference","Field values",[...valid,...invalid].map(r=>JSON.stringify(r)).join("\n"));
  const params={mode:"dataset" as const,datasetId,candidateIds:[candidate.id],graderIds:[graderId]};
  assert.equal(bench.datasetGraderOptions(datasetId).fieldCoverage["reported.eps"],3);
  assert.throws(()=>bench.start(params),/reported\.eps.*3 of 5/);
  assert.equal(calls,0);assert.equal(bench.list().runs.length,0);
  for(const row of valid) {
    const run=bench.start({...params,caseId:row.case_id});await present(bench.active).done;
    assert.equal(bench.detail(run).assessments.find(a=>a.graderId===grader.id)?.value,1);
  }
});
