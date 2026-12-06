import assert from "node:assert/strict";
import {test} from "node:test";
import {hash} from "../lib/content-hash.cjs";
import {referencePack} from "../lib/evaluation-cases.cjs";
import {expertReceipt,expertReceiptProjection} from "../lib/expert-receipt.cjs";
import type {GraderSpec} from "../lib/grader-types.cjs";
import type {CaseRow,RunData} from "../lib/run-types.cjs";

const when="2026-01-01T00:00:00.000Z",ref={run:"run",trace:"trace",grader:"scenario/policy"};
const row:CaseRow={case_id:"lot",dataset_version:"v3",reference:"Hold",sme_rationale:"The inspection is overdue."};
function scenario():RunData {
  return {status:"completed",partial:null,manifest:{
    id:ref.run,format:2,created:when,mode:"dataset",fixture:false,title:"Receiving",parameters:{},device:{platform:"test",arch:"test",release:"test"},
    candidates:[{id:"candidate",kind:"model",provider:"ollama",model:"inspection-model",revision:"digest"}],
    caseIds:[row.case_id],pack:referencePack,graders:[],datasetScorer:"exact-reference",datasetId:"snap-1",datasetVersion:row.dataset_version ?? null,
    prompt:null,promptHash:"snapshot-prompt-hash",caseSetHash:"cases",policyHash:"policy",split:"development",animation:false,
  },assessments:[],results:[{candidateId:"candidate",caseId:"lot",output:"Release",error:null,score:{pass:false,reasons:["Different from reference"]},
    dispatchedMessages:[{role:"user",content:"Decide whether this overdue lot can be released."}],trace:{id:"trace",caseId:"lot",candidateId:"candidate",runId:"run",started:when,finished:when,steps:[]},telemetry:null}]};
}
function graded(g:GraderSpec,value:number,reason:string):RunData {
  const run=scenario();run.manifest.graders=[g];run.manifest.datasetScorer="selected-graders";
  run.assessments=[{candidate:"candidate",caseId:row.case_id,id:"original-receipt",created:when,name:g.name,version:g.version,threshold:g.threshold,
    value,pass:value>=g.threshold,judge:g.judge?.id ?? null,graderId:g.id,category:g.category,reason,engine:g.type}];return run;
}
const base={id:"measure",name:"Disposition",industry:"Manufacturing",category:"Receiving",version:3,threshold:.8};
const rubric:GraderSpec={...base,type:"opik",criteria:"The right lot and the safe disposition",checkpoints:["Correct lot","Correct disposition"],opikEngine:"opik-js",
  judge:{id:"judge-2",model:"reviewer",revision:"v2",provider:"lmstudio",kind:"model"}};
const rubricRef={...ref,grader:base.id};

test("local receipt compares observed and expected disposition and attributes the actual input, independently of queue text",()=>{
  const run=scenario(),before=structuredClone(run);
  const {view,publicTargets}=expertReceiptProjection(run,ref,row);
  const [model,prompt,rule]=view.targets;
  assert.deepEqual(view.targets.map(t=>t.target),["model","prompt","grader"]);
  assert.equal(view.score,0);assert.equal(view.threshold,1);
  assert.match(model.identity,/inspection-model.*digest/);assert.match(model.observation,/expected “Hold”.*answer was “Release”/);
  assert.match(model.change,/Release.*Hold/);assert.match(model.retest,/lot.*same prompt/);
  assert.match(prompt.identity,new RegExp(hash(run.results[0].dispatchedMessages)));
  assert.match(prompt.observation,/overdue lot can be released/);assert.match(prompt.change,/If two interpretations fit/);
  assert.match(rule.identity,/Exact reference match/);assert.match(rule.observation,/Hold.*Release/);
  assert.ok(view.evidence.some(e=>e.label==="Case SME rationale" && e.value===row.sme_rationale));
  assert.doesNotMatch(JSON.stringify(publicTargets),/Release|Hold|overdue lot|inspection is overdue/);
  assert.deepEqual(run,before);

  run.results[0].score={pass:true,reasons:[]};run.results[0].output="Hold";
  assert.equal(expertReceipt(run,ref,row).score,1);
  delete run.results[0].dispatchedMessages;delete run.manifest.candidates[0].revision;
  assert.match(expertReceipt(run,ref,row).targets[1].identity,/dispatch unavailable.*snapshot-prompt-hash/);
  assert.match(expertReceipt(run,ref,row).targets[0].identity,/revision unreported/);
});

test("a partial-credit judge receipt keeps the first matching original and identifies missed and met checkpoints",()=>{
  const run=graded(rubric,.5,"1 of 2 checkpoints met.\nMet · Correct lot — right number\nMissed · Correct disposition — released the lot");
  run.assessments.unshift({...run.assessments[0],id:"other-version",version:4,value:1,pass:true,reason:"Different version"});
  run.assessments.push({...run.assessments[1],id:"subsequent-manual",value:1,pass:true,reason:"Subsequent manual grade"});
  const view=expertReceipt(run,rubricRef,row),judge=view.targets.find(t=>t.target==="judge");
  assert.equal(view.score,.5);assert.match(judge?.identity ?? "",/Disposition.*revision 3.*lmstudio.*reviewer.*v2/);
  assert.match(judge?.observation ?? "",/met: Correct lot.*missed: Correct disposition/);
  assert.match(judge?.retest ?? "",/same answers.*SME labels/);
  assert.ok(view.evidence.some(e=>e.value==="original-receipt"));assert.doesNotMatch(JSON.stringify(view),/Different version|Subsequent manual grade/);
});

test("field comparisons and partial agent traces expose only the recorded evidence",()=>{
  const field:GraderSpec={...base,type:"field",judge:null,criteria:JSON.stringify({outputField:"part.route",referenceField:"routing"})};
  const run=graded(field,0,"Output differed.");run.results[0].output='{"part":{"route":"release"}}';
  const measure=expertReceipt(run,rubricRef,{...row,reference:{routing:"hold"}});
  assert.match(measure.targets[0].observation,/Verified routing = hold. Candidate part.route = release/);
  run.results[0].output='{"part":{"route":"release","route":"hold"}}';
  const ambiguous=expertReceipt(run,rubricRef,{...row,reference:{routing:"hold"}});
  assert.match(ambiguous.targets[0].observation,/repeats a JSON field/);
  assert.doesNotMatch(ambiguous.targets[0].observation,/Candidate part.route =/);
  const trajectory:GraderSpec={...base,type:"trajectory",judge:null,criteria:"read_drawing"};
  const agent=graded(trajectory,1,"Required actions occurred in order.");
  agent.manifest.candidates=[{id:"candidate",kind:"agent",provider:"hermes",model:"inspector",revision:"deploy-4",endpoint:"https://private.invalid",keyRequired:true,toolEvents:true}];
  agent.results[0].agent={provider:"hermes",status:"completed",sessionKey:"session",remoteRunId:"run-4",traceCoverage:"partial",
    runtime:{provider:"owner-service",model:"served-checkpoint"},actions:[{seq:1,tool:"read_drawing",phase:"completed"},{seq:2,tool:"write_result",phase:"started"}]};
  const receipt=expertReceipt(agent,rubricRef,row);
  assert.deepEqual(receipt.targets.map(t=>t.target),["agent","prompt","grader"]);
  assert.match(receipt.targets[0].observation,/Required completed actions: read_drawing. Recorded completions: read_drawing. Host trace coverage: partial/);
  assert.doesNotMatch(receipt.targets[0].observation,/write_result/);
  assert.ok(receipt.evidence.some(e=>e.value.includes("write_result · started")));
  assert.ok(receipt.evidence.some(e=>e.value==="owner-service · served-checkpoint"));
  assert.doesNotMatch(JSON.stringify(receipt),/private.invalid/);
});

test("unscored, informational, synthetic, pending or mismatched receipts cannot become SME evidence",()=>{
  const run=scenario();
  assert.throws(()=>expertReceipt(run,ref,{...row,case_id:"different"}),/unavailable/);
  assert.throws(()=>expertReceipt(run,ref,{...row,dataset_version:"another"}),/unavailable/);
  for(const mutate of [
    (x:RunData)=>{x.status="running";},(x:RunData)=>{x.manifest.fixture=true;},(x:RunData)=>{x.results[0].score=null;},
    (x:RunData)=>{delete x.results[0].trace.finished;},(x:RunData)=>{x.results[0].trace.candidateId="neighbor";},
    (x:RunData)=>{x.results.push({...x.results[0],trace:{...x.results[0].trace,id:"other-trace"}});},
  ]){const copy=structuredClone(run);mutate(copy);assert.throws(()=>expertReceipt(copy,ref),/unavailable/);}
  const info:GraderSpec={...base,type:"catalog",criteria:"Response present",ruleKey:"response-present",ruleVersion:1,judge:null};
  assert.throws(()=>expertReceipt(graded(info,1,"Present"),rubricRef),/unavailable/);
});

test("pasted links, image bytes and source paths stay outside both local advice and receipt excerpts",()=>{
  const run=scenario();
  run.results[0].output="Attachment: data:image/png;base64,SHOULD_NOT_SURVIVE";
  run.results[0].score={pass:false,reasons:["See https://private.example/path"]};
  run.results[0].dispatchedMessages=[{role:"user",content:"See /Users/operator/Private Clip.mov"}];
  const view=expertReceipt(run,ref,{...row,reference:{value:"Hold",sourcePath:"/Users/private",bytes:[11,12]}});
  assert.doesNotMatch(JSON.stringify(view),/base64|SHOULD_NOT|private\.example|Private Clip|\/Users\/|11,12/);
});
