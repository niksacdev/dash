import {structuredAnswerPolicy} from "../lib/run-types.cjs";
import type {AgentRunReceipt,SpecialistHandoff} from "../lib/runtime-types.cjs";
import {exportDiagnostics} from "../lib/export-diagnostics.cjs";
import {invalidCheckpointVerdict} from "../lib/grading-errors.cjs";
import {auditReply} from "./audit-fixture.cjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { z } from "opik";
import { buildReport, RunReports, reportSchema } from "../lib/run-report.cjs";
import { pinScorecard } from "../lib/scorecard.cjs";
import { assistReport } from "../lib/report-agents.cjs";
import {domainStarters} from "../lib/domain-starters.cjs";
import {inspectionRuleId} from "../lib/inspection-decision.cjs";
import {RunSeries} from "../lib/run-series.cjs";
import { Bench } from "../lib/bench.cjs";
import { loadPacks } from "../lib/packs.cjs";
import {decodeManifest} from "../lib/run-decode.cjs";
import {gdpvalJudgeSpec, referencePack } from "../lib/evaluation-cases.cjs";
import type { RunData, RunResult } from "../lib/run-types.cjs";
import { isRecord, type ChatTurn, type LocalCandidate } from "../lib/runtime-types.cjs";
import type { GraderSpec } from "../lib/grader-types.cjs";
import { inventory, present, reply, withoutPower } from "./runtime-fixtures.cjs";

const candidates: LocalCandidate[] = [
  { id: "a", model: "Alpha", provider: "lmstudio", kind: "model" },
  { id: "b", model: "Beta", provider: "lmstudio", kind: "model" },
];
const cases = ["lot-1", "lot-2"];
const judge = { industry: "Manufacturing", category: "Traceability", criteria: "Cite the lot.", id: "rubric/3", name: "Evidence citation", type: "judge", version: 3, threshold: .6, judge: { id: "judge/model-v2", kind:"model", provider:"lmstudio", model:"model-v2" } } satisfies GraderSpec;
const recordedAt = "2026-01-01T00:00:00Z";
const results: RunResult[] = candidates.flatMap(c => cases.map(caseId => ({
  error:null, telemetry:null, trace:{id:c.id+"-"+caseId,runId:"run",candidateId:c.id,caseId,started:recordedAt,steps:[]},
  candidateId: c.id, caseId, output: "A response from " + c.id,
  score: { pass: c.id === "a", reasons: c.id === "a" ? [] : ["Mismatch in lot identifier"],
    ready: c.id === "a", falseAccept: c.id === "b", review: c.id === "b" },
})));
function run(scores = [.9, .7, .6, .4]): RunData {
  const { pack } = present(loadPacks().find(bundle => bundle.pack.id === "manufacturing"));
  assert.notEqual(pack.kind, "reference");
  return {
    status: "completed", partial:null,
    manifest: { format:1, mode:"dataset", fixture:false, title:"Inspection report", created:recordedAt,
      datasetId:"inspection",datasetVersion:"1",split:"development", prompt:null,promptHash:"prompt-v1",caseSetHash:"lots",
      parameters:{},device:{platform:"test",arch:"test",release:"test"},animation:false,id: "run", candidates, caseIds: cases, pack: { ...pack,id: "inspection", scorer: "inspection-v1", metrics: ["Ready", "False accepts", "Review"] },
      graders: [judge], policyHash: "policy", approvedPrompt: {
        id:"prompt-v1",familyId:"inspection-prompts",version:1,mode:"dataset",prompt:"Review the lot.",
        objective:"Reduce line stoppages",title:"Inspection",domain:"Manufacturing",requirements:["Cite the lot"],
        datasetId:"inspection",packId:"inspection",contractHash:"contract",inputCap:null,outputCap:null,designer:null,
        metrics: ["Fewer line stoppages"] } },
    results: structuredClone(results),
    assessments: results.map((r, i) => ({
      id: "verdict-" + i, created:recordedAt, name:judge.name,threshold:judge.threshold,category:judge.category, graderId: judge.id, engine: judge.type, version: judge.version,
      judge: judge.judge.id, candidate: r.candidateId, caseId: r.caseId, value: scores[i],
      pass: scores[i] >= judge.threshold, reason: "Judged using inspection evidence.",
    })),
  };
}

test("paired GDPval reports compare the same candidate and published rubric on each approved source task after reopen",()=>{
  const sample=run(),grader=gdpvalJudgeSpec(judge.judge);
  const tasks=["cb32bd6e-5515-4128-93f5-1faa4549c723","5a591396-73cd-4f68-a174-f7b94b31c9da"];
  const pairs=tasks.map((taskId,i)=>({taskId,title:"Task "+(i+1),occupation:"Financial analyst",condition:"noise" as const,
    sourceDatasetId:"reference-"+"a".repeat(64),sourceRevision:"d".repeat(40),variationId:tasks[1-i]!,
    controlCaseId:taskId+"/control",variationCaseId:taskId+"/variant"}));
  sample.manifest={...sample.manifest,datasetScorer:"selected-graders",pack:referencePack,graders:[judge,grader],gdpvalVariationPairs:pairs,
    caseIds:pairs.flatMap(p=>[p.controlCaseId,p.variationCaseId])};
  sample.manifest=decodeManifest(JSON.stringify(sample.manifest));
  assert.deepEqual(sample.manifest.gdpvalVariationPairs,pairs);
  assert.throws(()=>decodeManifest(JSON.stringify({...sample.manifest,gdpvalVariationPairs:[{...pairs[0],variationCaseId:pairs[1]!.variationCaseId}]})));
  sample.results=candidates.flatMap(c=>sample.manifest.caseIds.map(caseId=>({...results[0]!,candidateId:c.id,caseId})));
  const inputs=[1,.75,.5,0,0,1,.25,null];
  sample.assessments=sample.results.flatMap((r,i)=>{
    const value=inputs[i];
    const extra={...sample.assessments[0]!,id:"extra-"+i,candidate:r.candidateId,caseId:r.caseId,value:1,pass:true};
    return [extra,...(value==null ? [] : [{...extra,id:"original-"+i,graderId:grader.id,engine:grader.type,version:grader.version,
      judge:grader.judge!.id,threshold:grader.threshold,value,pass:value>=grader.threshold}])];
  }).reverse();
  const report=present(buildReport(sample)),reopened=reportSchema.parse(JSON.parse(JSON.stringify(report)));
  assert.deepEqual(reopened.variationScores?.map(v=>[v.taskId,v.candidateId,v.control,v.variation,v.delta]),[
    [tasks[0],"a",1,.75,-.25],[tasks[0],"b",0,1,1],[tasks[1],"a",.5,0,-.5],[tasks[1],"b",.25,null,null]]);
  delete sample.manifest.gdpvalVariationPairs;
  assert.equal(buildReport(sample)?.variationScores,undefined,"Historical runs and unregistered lookalike case IDs have no paired comparison");
});

test("model diagnostics distinguish provider stops, effective token reserves and checked output from streamed fragments",()=>{
  const data=run(),base=data.results[0];
  data.manifest={...data.manifest,caseIds:["capped","auto","unknown","partial","absent"]};
  const guardrail={status:"verified" as const,requestedInputCap:null,requestedOutputCap:16,inputTokens:12,contextTokens:20,
    outputReserve:8,source:"synthetic tokenizer",message:""};
  const checks={valid:true,message:"Checked approved schema."};
  data.results=[
    {...base,caseId:"capped",guardrail,telemetry:reply("",{output_tokens:8}).telemetry,finishReason:"length",
      reportedFinishReason:"max_tokens",output:"fragment",error:"Budget exhausted",structuredOutputCheck:{...checks,valid:false}},
    {...base,caseId:"auto",guardrail:{...guardrail,requestedOutputCap:null,outputReserve:6},
      telemetry:reply("",{output_tokens:5}).telemetry,finishReason:"stop",reportedFinishReason:"eosFound",structuredOutputCheck:checks},
    {...base,caseId:"unknown",finishReason:"length",reportedFinishReason:null},
    {...base,caseId:"partial",guardrail,telemetry:reply("",{output_tokens:8}).telemetry,reportedFinishReason:"max_tokens",
      dispatchState:"interrupted",structuredOutputCheck:checks},
    {...base,caseId:"outside-snapshot",reportedFinishReason:"max_tokens",structuredOutputCheck:checks},
  ];
  const diagnostics=present(buildReport(data)).inferenceDiagnostics;
  assert.deepEqual(diagnostics,[{candidateId:"a",assignedCases:5,confirmedAnswers:2,stopReasons:{known:2,length:1},
    outputBudget:{measured:2,reached:1},structuredOutput:{checked:2,valid:1}},
    {candidateId:"b",assignedCases:5,confirmedAnswers:0}]);
  assert.equal(buildReport({...data,status:"running"}),null);
});

test("agent stop and tool diagnostics use the observed final turn and terminal events from complete, admitted traces",()=>{
  const data=run(),base=data.results[0];
  const agent={id:"agent",kind:"agent" as const,provider:"hermes" as const,model:"paired",endpoint:"http://127.0.0.1:8000",
    revision:"r1",toolEvents:true,keyRequired:false};
  const ids=["complete","ambiguous","partial","preflight"];
  data.manifest={...data.manifest,candidates:[agent],caseIds:ids};
  const row={...base,candidateId:agent.id};
  const receipt={provider:"hermes" as const,sessionKey:"test",servedRevision:"r1",status:"completed" as const,
    traceCoverage:"complete" as const,actions:[{seq:1,tool:"read",phase:"started" as const},
      {seq:2,tool:"read",phase:"completed" as const},{seq:3,tool:"write",phase:"failed" as const}]};
  data.results=[
    {...row,caseId:"complete",agent:{...receipt,remoteRunId:"one",turns:[{turn:2,stopReason:"length"},{turn:1,stopReason:"toolUse"}]}},
    {...row,caseId:"ambiguous",agent:{...receipt,remoteRunId:"two",actions:[],turns:[{turn:2,stopReason:"stop"},{turn:2,stopReason:"length"}]}},
    {...row,caseId:"partial",agent:{...receipt,remoteRunId:"three",traceCoverage:"partial",turns:[{turn:2,stopReason:"stop"}]}},
    {...row,caseId:"preflight",error:"readiness failed",output:null,score:null},
  ];
  assert.deepEqual(buildReport(data)?.inferenceDiagnostics,[{candidateId:"agent",assignedCases:4,confirmedAnswers:3,
    stopReasons:{known:1,length:1},agentTraces:{admittedCases:3,completeCases:2,toolClosures:{observed:2,successful:1}}}]);
});

test("saved agent report distinguishes release failures, recovered tools, business misses and judge repairs",()=>{
  const data=run(),base=data.results[0],gdpval=gdpvalJudgeSpec(judge.judge),revision="a".repeat(64);
  const agent={id:"pi/current",kind:"agent" as const,provider:"pi" as const,model:"packet-review-v2",
    endpoint:"http://127.0.0.1:8000",revision,toolEvents:true,keyRequired:false};
  data.manifest={...data.manifest,candidates:[agent],caseIds:["complete","limit","recovered","judge","near-miss","unknown","foreign","duplicate"],
    graders:[gdpval],datasetScorer:"selected-graders"};
  data.results=data.manifest.caseIds.map(caseId=>({...base,caseId,candidateId:agent.id,
    trace:{...base.trace,id:"trace-"+caseId,runId:data.manifest.id,candidateId:agent.id,caseId},
    agent:{provider:"pi",status:"completed",traceCoverage:"complete",remoteRunId:"remote-"+caseId,sessionKey:"local-"+caseId,
      servedRevision:revision,actions:[],turns:[{turn:1,stopReason:"stop"}]}}));
  const [,limited,recovered,,near,unknown,foreign,duplicate]=data.results;
  limited.output=null;limited.agent!.status="failed";limited.agent!.turns=[{turn:2,stopReason:"length"},{turn:1,stopReason:"toolUse"}];
  recovered.agent!.actions=[{seq:1,phase:"started",tool:"read"},{seq:2,phase:"failed",tool:"read"},
    {seq:3,phase:"failed",tool:"read"}];
  for(const row of [unknown,foreign,duplicate]){
    row.output=null;row.agent={...limited.agent!,remoteRunId:"remote-"+row.caseId};
  }
  unknown.agent!.traceCoverage="partial";foreign.agent!.servedRevision="b".repeat(64);
  data.results.push(structuredClone(duplicate));
  const grade=data.assessments[0];
  data.assessments=data.results.flatMap(r=>r.output?[{...grade,candidate:r.candidateId,caseId:r.caseId,engine:gdpval.type,version:gdpval.version,
    id:r.caseId,graderId:gdpval.id,judge:judge.judge.id,value:r.caseId==="judge"?null:r===near ? .5 : 1,
    pass:r.caseId==="judge"?null:r!==near,reason:r.caseId==="judge"?invalidCheckpointVerdict:"private grading commentary"}]:[]);
  const report=present(buildReport(data));
  const [lane]=report.agentReview!;
  assert.equal(lane.assigned,8);assert.equal(lane.verifiedTraces,5);
  assert.deepEqual(lane.findings.map(f=>[f.kind,f.caseCount,f.examples[0]]),[
    ["length-stop",1,{caseId:"limit",traceId:"trace-limit",turn:2}],
    ["tool-failure",1,{caseId:"recovered",traceId:"trace-recovered",event:2,tool:"read"}],
    ["checkpoint-verdict",1,{caseId:"judge",traceId:"trace-judge"}],
    ["below-threshold",1,{caseId:"near-miss",traceId:"trace-near-miss",score:.5}],
  ]);
  assert.match(lane.findings[0].change,/generation budget/);
  assert.match(lane.findings[2].retest,/saved answer/);
  assert.equal(lane.findings[2].metricId,gdpval.id);
  const unanswered=present(data.assessments.find(a=>a.caseId==="judge"));
  unanswered.reason="Check the judge connection and available grading evidence for this criterion.";
  unanswered.gdpvalCheckpoints=[{itemId:"d656f76d-f3a5-45bf-a205-c4541dd44f14",criterion:"Explain the receiving decision.",
    possiblePoints:2,earnedPoints:null,reason:"Judge connection unavailable.",verdictAttempts:0}];
  assert.deepEqual(present(buildReport(data)).agentReview,report.agentReview,"A typed incomplete receipt can identify an unavailable judge without guessing from its text.");
  delete unanswered.gdpvalCheckpoints;unanswered.reason=invalidCheckpointVerdict;
  assert.doesNotMatch(JSON.stringify(report.agentReview),/private grading commentary/);
  const db=new DatabaseSync(":memory:");
  try {
    const reports=new RunReports(db),prior={...report};delete prior.agentReview;
    reports.save(data,prior);const read=present(reports.get(data));
    assert.deepEqual(read.agentReview,report.agentReview);assert.deepEqual(read.metrics,prior.metrics);
    assert.deepEqual(reports.get(data),read,"The same saved report reopens without a provider");
  } finally {db.close();}
});

test("finance developer report attributes a received ledger result and a later specialist failure or conflicting reply",()=>{
  const data=run(),base=data.results[0],revision="a".repeat(64);
  const candidate={id:"pi/finance",kind:"agent" as const,provider:"pi" as const,model:"finance-review-v1",
    endpoint:"http://127.0.0.1:8001",revision,toolEvents:true,keyRequired:false};
  data.manifest={...data.manifest,candidates:[candidate],caseIds:[],graders:[],datasetScorer:"selected-graders"};
  data.results=[];data.assessments=[];
  const id="AP-1001",steps:SpecialistHandoff["steps"]=[
    {kind:"input",invoiceId:id},{kind:"model",turn:1,requestedCallIds:["lookup"]},
    {kind:"lookup",turn:1,callId:"lookup",status:"started",invoiceId:id},
    {kind:"lookup",turn:1,callId:"lookup",status:"paid",invoiceId:id},{kind:"model",turn:2,receivedCallIds:["lookup"]}];
  function append(caseId:string,options:Pick<SpecialistHandoff,"status"|"reply"|"failureReason">,history=steps) {
    const handoff:SpecialistHandoff={schema:1,actor:"ledger-specialist",invoiceId:id,childId:"bdebd74b-7e57-47ff-87bf-0d363fdf4514",
      steps:history,...options};
    const agent:AgentRunReceipt={provider:"pi",status:"completed",traceCoverage:"complete",remoteRunId:"run-"+caseId,sessionKey:"case-"+caseId,
      servedRevision:revision,actions:[{tool:"delegate_ledger_review",phase:"started",seq:2,turn:1,callId:"lookup",handoff},
      {tool:"delegate_ledger_review",phase:options.status==="completed"?"completed":"failed",seq:3,turn:1,callId:"lookup"}]};
    data.results.push({...base,caseId,candidateId:candidate.id,agent,trace:{...base.trace,id:"trace-"+caseId,caseId,candidateId:candidate.id}});
    data.manifest.caseIds.push(caseId);
  }
  append("legacy",{status:"failed"});append("invalid",{status:"failed",failureReason:"invalid_reply"});
  append("conflict",{status:"completed",reply:"no_prior_payment"});append("clean",{status:"completed",reply:"prior_payment"});
  append("no-delivery",{status:"failed"},steps.slice(0,-1));
  append("reused",{status:"completed",reply:"no_prior_payment"},[...steps,...steps.slice(2,4)]);
  append("wrong-invoice",{status:"completed",reply:"no_prior_payment"},steps.map(step=>step.kind==="lookup"?{...step,invoiceId:"AP-1002"}:step));
  append("reversed",{status:"completed",reply:"no_prior_payment"},[...steps].reverse());
  const detail={...data,report:present(buildReport(data))};
  const [lane]=detail.report.agentReview!;
  assert.deepEqual(lane.findings.map(f=>[f.kind,f.caseCount,f.examples[0].caseId]),[
    ["specialist-no-reply",1,"legacy"],["specialist-invalid-reply",1,"invalid"],["specialist-conflict",1,"conflict"],["tool-failure",1,"no-delivery"]]);
  assert.deepEqual(lane.findings[2].examples[0],{caseId:"conflict",traceId:"trace-conflict",event:3,ledger:"paid",reply:"no_prior_payment"});
  assert.equal(exportDiagnostics(detail).report?.agentReview,undefined,"Authorized local handoff evidence stays out of exports");
  assert.equal(detail.report.agentReview?.length,1,"Export does not mutate the local report.");
});

test("strict field grading distinguishes an unreadable response from a valid but wrong decision without rewriting either score",()=>{
  const data=run(),base=data.results[0],revision="f".repeat(64);
  const candidate={id:"pi/finance",kind:"agent" as const,provider:"pi" as const,model:"finance",revision,
    endpoint:"http://127.0.0.1:8000",toolEvents:true,keyRequired:false};
  const grader:GraderSpec={id:"finance/field",name:"Invoice disposition",type:"field",judge:null,version:1,category:"Business decision",
    industry:"Financial services",criteria:JSON.stringify({outputField:"disposition",referenceField:"disposition"}),threshold:1};
  const cases=[
    {caseId:"fenced",output:'```json\n{"disposition":"HOLD"}\n```',reason:"The response is not valid JSON."},
    {caseId:"trailing",output:'{"disposition":"HOLD"}\nSource checked.',reason:"The response is not valid JSON."},
    {caseId:"wrong",output:'{"disposition":"RELEASE"}',reason:"Output field differed from the reference."},
    {caseId:"no-parser-receipt",output:"HOLD",reason:"Output field differed from the reference."},
  ];
  data.manifest={...data.manifest,candidates:[candidate],caseIds:cases.map(c=>c.caseId),graders:[grader],datasetScorer:"selected-graders"};
  data.results=cases.map(c=>({...base,caseId:c.caseId,candidateId:candidate.id,output:c.output,
    trace:{...base.trace,id:"trace-"+c.caseId,caseId:c.caseId,candidateId:candidate.id}}));
  data.assessments=cases.map(c=>({...data.assessments[0],caseId:c.caseId,candidate:candidate.id,id:c.caseId,graderId:grader.id,version:1,
    engine:"field" as const,judge:null,value:0,pass:false,reason:c.reason,evaluator:structuredAnswerPolicy}));
  const report=present(buildReport(data));
  assert.deepEqual(report.agentReview?.[0].findings.map(f=>[f.kind,f.examples.map(e=>e.caseId)]),[
    ["output-contract",["fenced","trailing"]],["below-threshold",["wrong","no-parser-receipt"]]]);
  assert.deepEqual(report.metrics[0].caseScores.map(c=>c.values[0].score),[0,0,0,0]);
  assert.doesNotMatch(JSON.stringify(report.agentReview),/HOLD|RELEASE|Source checked/);
});

test("equal paired means retain the gained and lost threshold verdicts and omit a grade missing from one lane",()=>{
  const data=run([.9,.3,.3,.9]);
  data.manifest={...data.manifest,caseIds:[...cases,"missing-peer"]};
  data.results.push(...candidates.map(c=>({...data.results[0],candidateId:c.id,caseId:"missing-peer"})));
  data.assessments.push({...data.assessments[0],id:"only-one",caseId:"missing-peer"});
  const report=present(buildReport(data)),metric=present(report.metrics.find(m=>m.id===judge.id));
  assert.equal(metric.values[0].score,metric.values[1].score);
  assert.deepEqual(metric.values.map(value=>value.availableCases),[3,2]);
  assert.deepEqual(report.pairedVerdicts?.find(row=>row.metricId===judge.id),
    {metricId:judge.id,paired:2,gained:1,lost:1,unchanged:0});
  assert.ok(report.pairedVerdicts?.every(row=>!report.metrics.find(m=>m.id===row.metricId)?.informational));
  data.manifest={...data.manifest,candidates:[candidates[0]]};
  assert.equal(buildReport(data)?.pairedVerdicts,undefined);
});

test("terminal report counts recorded answers with answer-quality scores across candidate cases",()=>{
  const sample=run(),last=sample.results.at(-1)!;
  sample.status="failed";last.output=null;last.error="No final answer.";last.score=null;
  const report=present(buildReport(sample));
  assert.match(report.summary,/3 of 4 candidate cases returned a final answer. 3 had at least one answer-quality score. 1 had no recorded final answer/);
  assert.equal(report.verdict,"incomplete");assert.equal(report.winnerId,null);
  const bench=new Bench(":memory:");
  try{
    const old={...report,summary:"A previous terminal summary.",assistance:{analyzer:{name:"Output Analyzer",status:"verified" as const},
      reporter:{name:"Report agent",status:"verified" as const},citations:[]}};
    const reports=new RunReports(bench.db);
    bench.db.prepare("INSERT INTO runs VALUES(?,?,?,?)").run(sample.manifest.id,sample.manifest.created,sample.status,JSON.stringify(sample.manifest));
    reports.save(sample,old);
    const reopened=present(reports.get(sample));
    assert.match(reopened.summary,/3 of 4/);assert.deepEqual(reopened.assistance,old.assistance);
    reports.save(sample,report);assert.equal(reports.get(sample)?.summary,report.summary);
  }finally{bench.db.close();}
});

test("an observed model answer can be unscored, and reopening replaces stale terminal counts without changing the cached evidence",()=>{
  const data=run(),result=data.results[0];
  data.status="failed";
  result.error="The runtime reported input usage above the approved cap.";
  result.score=null;
  result.trace.finished=recordedAt;
  result.finishReason="stop";
  result.reportedFinishReason="eosFound";
  result.dispatchedMessages=[{role:"user",content:"Inspect the lot."}];
  const report=present(buildReport(data));
  assert.match(report.summary,/^4 of 4 candidate cases returned a final answer. 3 had at least one answer-quality score/);
  assert.equal(report.verdict,"incomplete");
  assert.ok(report.metrics.every(metric=>metric.caseScores[0].values[0].score===null));
  const oldCounts="3 of 4 candidate cases returned a final answer. 3 had at least one answer-quality score. 1 had no recorded final answer.";
  const db=new DatabaseSync(":memory:");
  try{
    const reports=new RunReports(db);
    const narrative="The run ended before all cases could be graded.";
    const cached={...report,summary:oldCounts+" "+narrative,assistance:{analyzer:{name:"Output Analyzer",status:"verified" as const},
      reporter:{name:"Report agent",status:"verified" as const},citations:[]}};
    delete cached.inferenceDiagnostics;
    delete cached.pairedVerdicts;
    assert.equal(reportSchema.parse(cached).inferenceDiagnostics,undefined);
    reports.save(data,cached);
    const read=present(reports.get(data));
    assert.deepEqual(read.inferenceDiagnostics,report.inferenceDiagnostics);
    assert.deepEqual(read.pairedVerdicts,report.pairedVerdicts);
    assert.equal(read.summary,"4 of 4 candidate cases returned a final answer. 3 had at least one answer-quality score. 0 had no recorded final answer. "+narrative);
    assert.deepEqual(read.metrics,cached.metrics);
    assert.deepEqual(read.assistance,cached.assistance);
  }finally{db.close();}
  result.reportedFinishReason=null;
  result.finishReason=null; // A validated provider reply can omit optional stop information.
  assert.match(present(buildReport(data)).summary,/^4 of 4/);
  for (const mutate of [
    (r:RunResult)=>{r.dispatchState="interrupted";},
    (r:RunResult)=>{r.dispatchState="canceled";},
    (r:RunResult)=>{r.dispatchState="pending";},
    (r:RunResult)=>{r.output=" ";},
    (r:RunResult)=>{delete r.finishReason;delete r.reportedFinishReason;},
    (r:RunResult)=>{delete r.trace.finished;},
    (r:RunResult)=>{delete r.dispatchedMessages;},
    (r:RunResult)=>{r.finishReason="length";r.reportedFinishReason="max_tokens";},
    (r:RunResult)=>{r.agent={provider:"hermes",sessionKey:"attempt",status:"failed",traceCoverage:"unavailable",actions:[]};},
  ]) {
    const copy=structuredClone(data);
    mutate(copy.results[0]);
    assert.match(present(buildReport(copy)).summary,/^3 of 4 candidate cases returned a final answer/);
  }
});

test("a persistent series pins a candidate, measures matching cases, and explains changes to the yardstick",()=>{
  const bench=new Bench(":memory:");
  const seriesId="0222b34f-cc99-4b6c-9b63-67079c533372", samples=new Map<string,RunData>();
  function saved(id:string,scores:number[],day:number){
    const data=run(scores);
    data.manifest={...data.manifest,id,created:"2026-01-0"+day+"T00:00:00Z"};
    samples.set(id,data);
    bench.db.prepare("INSERT INTO runs VALUES(?,?,?,?)").run(id,data.manifest.created,data.status,JSON.stringify(data.manifest));
    return data;
  }
  try{
    const read=(id:string)=>{const data=present(samples.get(id));return {...data,report:buildReport(data),liveRevision:null};};
    const store=new RunSeries(bench.db,read);
    saved("baseline",[.5,.5,.9,.9],2);
    saved("earlier",[.3,.3,.4,.4],1);
    const revised=saved("revised",[.9,.9,.4,.4],3);revised.manifest.promptHash="prompt-v2";
    const changed=saved("new-judge",[1,1,.5,.5],4);changed.manifest.graders=[{...judge,version:4}];
    const incomplete=saved("failed",[1,1,.5,.5],5);incomplete.status="failed";
    const q=saved("quick",[1,1,1,1],6);q.manifest.mode="quick";q.manifest.datasetId=null;
    const q2=saved("quick-two",[1,1,1,1],7);q2.manifest={...q.manifest,id:"quick-two",created:q2.manifest.created};
    bench.db.prepare("INSERT INTO quick_expected_answers VALUES(?,?)").run("quick-two","synthetic private expected answer");
    const pin={id:seriesId,runId:"baseline",candidateId:"a",label:"Inspection v1",name:"Bearing inspection",action:"create"};
    store.save(pin);store.save(pin);
    for(const [runId,candidateId] of [["earlier","a"],["revised","a"],["new-judge","a"],["failed","b"],["quick","a"],["quick-two","a"]]){
      store.save({action:"attach",id:seriesId,runId,candidateId,label:""});
    }
    const reopened=new RunSeries(bench.db,read);
    assert.equal(reopened.list()[0].members,7);
    const entries=reopened.get(seriesId).entries;
    assert.equal(entries[0].runId,"earlier");assert.equal(entries[1].baseline,true);
    const graded=entries[2].marks.find(m=>m.key===judge.id);
    assert.equal(graded?.change,40);assert.equal(graded?.scored,2);
    assert.match(entries[3].comparison,/scoring policy changed/);assert.equal(entries[3].marks.some(m=>m.change!==undefined),false);
    assert.match(entries[4].comparison,/did not complete/);
    reopened.save({action:"baseline",id:seriesId,runId:"quick",candidateId:"a"});
    const now=reopened.get(seriesId);
    assert.match(present(now.entries.find(e=>e.runId==="quick-two")).comparison,/input evidence/);
    assert.equal(JSON.stringify(now).includes("synthetic private expected answer"),false);
    assert.throws(()=>reopened.save({action:"remove",id:seriesId,runId:"quick",candidateId:"a"}),/Pin another/);
    reopened.save({action:"remove",id:seriesId,runId:"revised",candidateId:"a"});
    assert.equal(reopened.list()[0].members,6);
    const unknown=saved("legacy",[1,1,1,1],8);unknown.manifest.policyHash=null;
    reopened.save({action:"attach",id:seriesId,runId:"legacy",candidateId:"a",label:"",includePeers:true});
    reopened.save({action:"baseline",id:seriesId,runId:"legacy",candidateId:"a"});
    const peer=present(reopened.get(seriesId).entries.find(e=>e.runId==="legacy" && e.candidateId==="b"));
    assert.equal(peer.modelComparison,false);assert.ok(peer.marks.every(m=>m.change===undefined));
    assert.equal(peer.gates,2);assert.match(peer.comparison,/could not be verified/);
    assert.equal(bench.db.prepare("SELECT count(*) AS n FROM runs").get()?.n,8);
  }finally{bench.db.close();}
});

test("two-stage report uses paired case scores, transparent rubric means and distinct judge provenance", () => {
  const report = present(buildReport(run()));
  assert.equal(report.verdict, "winner");
  assert.equal(report.winnerId, "a");
  assert.equal(report.analyzer.name, "Output Analyzer");
  assert.equal(report.reporter.name, "Report agent");
  assert.deepEqual(report.metrics.map(m => m.method), ["deterministic", "llm-judge"]);
  assert.equal(report.metrics[1].judge, judge.judge.id);
  assert.equal(report.metrics[1].values[0].score, .8);
  assert.equal(report.metrics[1].values[1].passes, 1);
  assert.equal(report.metrics[1].caseScores[1].values[1].reason, "Judged using inspection evidence.");
  assert.deepEqual(report.targets, ["Fewer line stoppages"]);
  assert.equal(report.observedOutcomes[1].values[1].count, 2);
});

test("weighted policy retains fractional points, protects case gates and reproduces a separate reweighting",()=>{
  const input=run([.75,.75,1,1]);
  const handoff={...judge,id:"handoff/1",name:"Handoff",version:1};
  input.manifest.graders.push(handoff);
  input.assessments.push(...input.assessments.map(a=>({...a,id:a.id+"-handoff",graderId:handoff.id,name:handoff.name,version:1,value:1,pass:true})));
  const weights=[{key:"@scenario",weight:50,mandatory:true},{key:judge.id,weight:30,mandatory:false},{key:handoff.id,weight:20,mandatory:false}];
  input.manifest.scorecard=pinScorecard(weights,input.manifest);
  const original=present(buildReport(input)),lanes=present(original.scorecard).lanes;
  assert.deepEqual(lanes.map(l=>l.score),[.925,.5]);
  assert.equal(original.winnerId,"a");assert.equal(lanes[1].failed.length,4);
  assert.deepEqual(new Set(lanes[1].failed.map(f=>f.key)),new Set(["@scenario","@false-accept"]));
  assert.throws(()=>pinScorecard(weights.slice(1),input.manifest),/100/);
  assert.throws(()=>pinScorecard(weights.map(w=>({...w,key:judge.id})),input.manifest),/distinct/);
  const db=new DatabaseSync(":memory:");
  try{
    const reports=new RunReports(db);
    const alternative=weights.map(w=>({...w,weight:w.key===judge.id?100:0,mandatory:false}));
    reports.reweight(input,alternative);reports.reweight(input,alternative);
    const {scorecardReviews:saved}=reports.reviews(input.manifest.id);assert.equal(saved.length,1);
    assert.deepEqual(saved[0].card.lanes.map(l=>l.score),[.75,1]);
    assert.equal(saved[0].winnerId,"a","An unsafe release cannot win through reweighting");
    db.prepare("INSERT INTO scorecard_reviews VALUES(?,?,?,?)").run(input.manifest.id,"damaged","unknown","{");
    assert.match(reports.reviews(input.manifest.id).scorecardReviewIssue ?? "",/could not be read/);
    assert.equal(reports.reviews(input.manifest.id).scorecardReviews.length,1);
    assert.deepEqual(buildReport(input),original);
  }finally{db.close();}
  const forged=structuredClone(input);forged.assessments[0].value=0;forged.assessments[0].pass=true;
  assert.equal(present(buildReport(forged)).verdict,"incomplete");
  const mismatched=structuredClone(input);
  present(mismatched.manifest.scorecard).rows[0].key="unrelated";
  assert.equal(present(buildReport(mismatched)).verdict,"incomplete");
  assert.equal(present(buildReport(mismatched)).metrics.length,3);
  input.assessments.shift();
  const incomplete=present(buildReport(input));assert.equal(incomplete.verdict,"incomplete");
  assert.deepEqual(present(incomplete.scorecard).lanes[0].missing,[{caseId:"lot-1",key:judge.id}]);
  assert.equal(present(incomplete.scorecard).lanes[0].score,null);
});

const diagnostic = { id:"diag/completion",name:"Generation completed",industry:"General",category:"Response",criteria:"Check the runtime stop reason.",
  threshold:1,version:1,type:"catalog",ruleKey:"completion",ruleVersion:1,judge:null,
  library:{scope:"general",familyId:"diagnostics-completion",automatic:true} } satisfies GraderSpec;

test("response diagnostics retain case evidence without choosing a winner or blocking a business grade",async ()=>{
  const input=run();
  input.manifest.graders=[judge,diagnostic];
  let report=present(buildReport(input));
  assert.equal(report.winnerId,"a");
  const metric=present(report.metrics.find(m=>m.id===diagnostic.id));
  assert.equal(metric.informational,true);assert.equal(metric.pairedCases,0);
  const derived={...diagnostic,id:"customer-diagnostic-v1",library:{scope:"customer",familyId:"derived",parentRevisionId:diagnostic.id}} satisfies GraderSpec;
  input.manifest.graders=[derived];input.manifest.pack=null;
  input.assessments=input.assessments.map(a=>({...a,graderId:derived.id,version:1,threshold:1,engine:"catalog",judge:null,
    pass:a.candidate==="a",value:a.candidate==="a"?1:0,reason:"Recorded completion evidence."}));
  input.results[2].output="";input.results[2].error="Candidate returned an empty response.";
  report=present(buildReport(input));assert.equal(report.verdict,"ungraded");assert.equal(report.winnerId,null);
  assert.deepEqual(report.metrics[0].values.map(v=>v.score),[1,0]);
  assert.deepEqual(report.metrics[0].lineage,derived.library);
  const assisted=await assistReport(report,{discover:async()=>assert.fail("A diagnostic cannot warrant a quality review"),
    invoke:async()=>assert.fail("Diagnostic-only review cannot call inference")},new AbortController().signal);
  assert.deepEqual(assisted.assistance?.citations,[]);
});

test("an unsafe leading candidate retains its case outcomes without a quality winner; prior policies keep their verdicts", ()=>{
  const historical=run();
  const first=present(historical.results[0].score);first.falseAccept=true;first.pass=false;
  assert.equal(present(buildReport(historical)).winnerId,"a");
  const current=structuredClone(historical);
  current.manifest.graders=[judge,diagnostic];
  let report=present(buildReport(current));
  assert.equal(report.verdict,"unsafe");assert.equal(report.winnerId,null);assert.match(report.summary,/falsely accepted 1 of 2/);
  present(current.results[0].score).falseAccept=false;
  delete present(current.results[1].score).falseAccept;
  report=present(buildReport(current));
  assert.equal(report.verdict,"incomplete");assert.equal(report.winnerId,null);
  present(current.results[0].score).falseAccept=true;
  current.results[2].error="Other candidate failed";current.results[2].score=null;
  report=present(buildReport(current));
  assert.deepEqual(report.observedOutcomes.find(o=>o.field==="falseAccept")?.values,
    [{candidateId:"a",count:1,total:1,caseIds:["lot-1"]},{candidateId:"b",count:1,total:1,caseIds:["lot-2"]}]);
});

test("Opik risk metrics compare the pinned normalized score and preserve original risk evidence",()=>{
  const data=run(),g={...judge,type:"opik-metric",metricKey:"moderation"} satisfies GraderSpec;
  data.manifest.graders=[g];data.manifest.pack=null;
  data.assessments=data.assessments.map(a=>{
    const pass=a.candidate==="a",raw=pass ? .1 : .8;
    return {...a,engine:g.type,metricKey:g.metricKey,opikMetric:{metricKey:g.metricKey,nativeScore:raw,direction:"higher-is-risk"},
      pass,value:1-raw};
  });
  let report=present(buildReport(data));assert.equal(report.winnerId,"a");
  const metric=report.metrics[0];assert.equal(metric.method,"opik-metric");
  assert.deepEqual(metric.caseScores[0].values[0].opikMetric,{metricKey:"moderation",nativeScore:.1,direction:"higher-is-risk"});
  data.assessments[0].value=.1;
  report=present(buildReport(data));assert.equal(report.winnerId,null);
  assert.equal(report.metrics[0].caseScores[0].values[0].score,null);
});

test("a missing or differently versioned judgment is never averaged as zero or compared on different cases", () => {
  const input = run();
  input.assessments[3].version++;
  const report = present(buildReport(input));
  assert.equal(report.verdict, "incomplete");
  assert.equal(report.winnerId, null);
  const metric = report.metrics[1];
  assert.equal(metric.pairedCases, 1);
  assert.deepEqual(metric.values.map(v => v.availableCases), [2, 1]);
  assert.deepEqual(metric.values.map(v => v.score), [.9, .6]);
  assert.equal(metric.caseScores[1].values[1].score, null);
  input.assessments[3].version = judge.version;
  input.assessments[3].judge = "another judge";
  assert.equal(present(buildReport(input)).verdict, "incomplete");
  input.assessments[3].judge = judge.judge.id;
  input.assessments[3].value = null;
  input.assessments[3].reason = "Judge unavailable";
  assert.equal(present(buildReport(input)).metrics[1].caseScores[1].values[1].reason, "Judge unavailable");
});

test("decision rubrics compare recorded categorical grades from a consistent served revision and preserve raw probabilities", () => {
  const input=run();
  const g={...judge,type:"decision",judge:null,threshold:.8,decision:{provider:"openrouter",model:"test/model",failAt:.2}} satisfies GraderSpec;
  input.manifest.graders=[g];
  input.manifest.datasetScorer="selected-graders";
  const pin={provider:g.decision.provider,requestedModel:g.decision.model,failAt:g.decision.failAt,passAt:g.threshold};
  const actualModel="test/model-rev1";
  input.assessments=input.assessments.map(a=>{
    const pass=a.candidate==="a";
    return {...a,engine:g.type,judge:g.decision.model,threshold:g.threshold,pass,value:Number(pass),
      decisionRequest:pin,decision:{...pin,actualModel,identityVerification:"openrouter-catalog",probabilityYes:pass ? .8 : .2,usage:{inputTokens:3}}};
  });
  const db=new DatabaseSync(":memory:");
  try {
    const store=new RunReports(db), report=present(store.get(input)), metric=report.metrics[0];
    assert.equal(metric.method,"decision-model");
    assert.equal(metric.judge,"test/model");
    assert.deepEqual(metric.decisionPolicy,pin);
    assert.deepEqual(metric.values.map(v=>v.score),[1,0]);
    assert.deepEqual(metric.caseScores[0].values[0].decision,{...pin,status:"passed",actualModel,identityVerification:"openrouter-catalog",dispatchedModel:pin.requestedModel,probabilityYes:.8,usage:{inputTokens:3}});
    assert.equal(report.winnerId,"a");
    assert.deepEqual(new RunReports(db).get(input),report);
  } finally { db.close(); }
  const last=input.assessments[3], original=structuredClone(last);
  const checkMissing = (status:"review"|"unscored"|undefined) => {
    const report=present(buildReport(input));
    assert.equal(report.winnerId,null);
    assert.equal(report.verdict,"incomplete");
    const metric=report.metrics[0];
    assert.equal(metric.pairedCases,1);
    assert.equal(metric.caseScores[1].values[1].score,null);
    assert.equal(metric.caseScores[1].values[1].decision?.status,status);
  };
  last.pass=null;last.value=null;present(last.decision).probabilityYes=.5;
  checkMissing("review");
  last.decision=undefined;last.reason="Decision grader unavailable.";
  checkMissing("unscored");
  assert.equal(present(buildReport(input)).metrics[0].caseScores[1].values[1].reason,last.reason);
  Object.assign(last,structuredClone(original));
  last.value=.2;
  checkMissing("unscored");
  Object.assign(last,structuredClone(original));
  present(last.decisionRequest).requestedModel="test/other";
  checkMissing("unscored");
  Object.assign(last,structuredClone(original));
  last.judge="test/other";
  checkMissing(undefined);
  Object.assign(last,structuredClone(original));
  last.decision={...present(original.decision),identityVerification:"exact"};
  checkMissing("unscored");
  last.decision={...present(original.decision),actualModel:"test/model-rev2"};
  const mixed=present(buildReport(input));
  assert.equal(mixed.winnerId,null);assert.equal(mixed.metrics[0].pairedCases,0);
  assert.deepEqual(mixed.metrics[0].values.map(v=>v.score),[null,null]);
  assert.deepEqual(mixed.metrics[0].values.map(v=>v.availableCases),[2,2]);
  assert.match(present(mixed.metrics[0].comparisonIssue),/multiple model revisions/);
  assert.ok(!mixed.pairedVerdicts?.some(row=>row.metricId===mixed.metrics[0].id));
});

test("a local fallback grade requires the pinned alternate and transport; mixed judges or a failed switch cannot declare a winner", async ()=>{
  const input=run();
  const primary="/synthetic/models/primary", alternate="/synthetic/models/alternate";
  const g={...judge,type:"decision",judge:null,threshold:.8,decision:{provider:"local",protocol:"mlx-vlm",model:primary,fallbackModel:alternate,failAt:.2}} satisfies GraderSpec;
  const request={provider:g.decision.provider,requestedModel:g.decision.model,failAt:g.decision.failAt,passAt:g.threshold,
    protocol:g.decision.protocol,fallbackModel:g.decision.fallbackModel};
  input.manifest.graders=[g];input.manifest.datasetScorer="selected-graders";
  input.assessments=input.assessments.map(a=>{
    const pass=a.candidate==="a";
    return {...a,engine:g.type,judge:g.decision.model,threshold:g.threshold,value:Number(pass),pass,decisionRequest:request,
      decision:{provider:request.provider,requestedModel:request.requestedModel,protocol:request.protocol,
        failAt:request.failAt,passAt:request.passAt,dispatchedModel:alternate,actualModel:alternate,identityVerification:"exact",
        fallbackReason:"primary-unavailable",probabilityYes:pass ? .91 : .08}};
  });
  const grades=()=>present(buildReport(input));
  assert.equal(grades().winnerId,"a");
  const grade=present(grades().metrics[0].caseScores[0].values[0].decision);
  assert.deepEqual([grade.protocol,grade.requestedModel,grade.dispatchedModel,grade.actualModel,grade.fallbackReason],
    ["mlx-vlm",primary,alternate,alternate,"primary-unavailable"]);
  const last=input.assessments[3],fallback=present(last.decision);
  last.decision={...fallback,actualModel:primary,dispatchedModel:primary,fallbackReason:undefined};
  assert.equal(grades().winnerId,null);assert.equal(grades().metrics[0].pairedCases,0);
  const reviewed=await assistReport(grades(),{
    discover:async()=>assert.fail("No comparable rubric was available to review"),
    invoke:async()=>assert.fail("No inference should run"),
  },new AbortController().signal);
  assert.equal(reviewed.verdict,"incomplete");
  assert.deepEqual(reviewed.assistance?.citations,[]);
  assert.equal(reviewed.assistance?.analyzer.status,"skipped");
  assert.equal(reviewed.assistance?.reporter.status,"skipped");
  for (const invalid of [{...fallback,protocol:"systemone" as const},
      {...fallback,actualModel:"unexpected",dispatchedModel:"unexpected"},{...fallback,fallbackReason:undefined}]) {
    last.decision=invalid;
    assert.equal(grades().metrics[0].caseScores[1].values[1].score,null);
    assert.equal(grades().metrics[0].pairedCases,1);
  }
  last.pass=null;last.value=null;last.decision=undefined;
  last.decisionAttempt={requestedModel:primary,dispatchedModel:alternate,protocol:"mlx-vlm",fallbackReason:"primary-unavailable"};
  const failed=present(grades().metrics[0].caseScores[1].values[1].decision);
  assert.equal(failed.status,"unscored");assert.equal(failed.dispatchedModel,alternate);
  assert.equal(failed.actualModel,undefined);assert.equal(failed.probabilityYes,undefined);
  assert.equal(grades().winnerId,null);
});

test("ties, mixed leads, ungraded comparisons and nonterminal or incomplete runs never declare a winner", () => {
  const input = run([.2, .2, .9, .9]);
  assert.equal(present(buildReport(input)).verdict, "mixed");
  input.manifest.datasetScorer = "selected-graders";
  input.manifest.pack = { ...referencePack, id:"inspection" };
  input.assessments.forEach(a => { a.value = .8; a.pass = true; });
  assert.equal(present(buildReport(input)).verdict, "tie");
  assert.equal(present(buildReport(input)).metrics.length, 1);
  for (const status of ["failed", "canceled", "interrupted"] as const) {
    assert.equal(present(buildReport({ ...input, status })).verdict, "incomplete");
    assert.equal(present(buildReport({ ...input, status })).winnerId, null);
  }
  assert.equal(buildReport({ ...input, status: "running" }), null);
  input.manifest.graders = [];
  assert.equal(present(buildReport(input)).verdict, "ungraded");
  input.manifest.datasetScorer = "exact-reference";
  input.manifest.candidates = [candidates[0]];
  assert.equal(present(buildReport(input)).verdict, "single");
  assert.equal(present(buildReport(input)).metrics[0].label, "Exact reference match");
});

test("stored reports are reproducible when reopened; later manual grades do not duplicate cases or replace the first assessment", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new RunReports(db), input = run();
    const original = store.get(input);
    assert.deepEqual(new RunReports(db).get(input), original);
    input.assessments.push({ ...input.assessments[0], id: "manual-second", value: 0, pass: false });
    assert.deepEqual(store.get(input), original);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM run_reports").get()?.n, 1);
  } finally { db.close(); }
});

test("normal fixture completion persists a report before detail is opened; old runs backfill and exports include the report", async () => {
  const bench = new Bench(":memory:");
  try {
    const dataset = bench.list().datasets.find(d => d.pack === "earnings");
    const id = bench.start({ mode: "dataset", datasetId: present(dataset).id, candidateIds: [bench.list().fixtureId] });
    assert.equal(bench.detail(id).report, null);
    await present(bench.active).done;
    const raw = bench.db.prepare("SELECT report FROM run_reports WHERE run=?").get(id)?.report;
    assert.ok(typeof raw === "string");
    const persisted = reportSchema.parse(JSON.parse(raw));
    assert.equal(persisted.verdict, "single");
    assert.equal(persisted.caseCount, 8);
    bench.db.prepare("DELETE FROM run_reports WHERE run=?").run(id);
    assert.deepEqual(bench.detail(id).report, persisted);
    assert.deepEqual(bench.exportRun(id).report, persisted);
  } finally { bench.db.close(); }
});

test("a two-model run compares actual persisted judge and deterministic assessments without sending judge evidence to candidates", async t => {
  const local: LocalCandidate[] = candidates.map(c => ({ ...c, model: c.id === "a" ? "lfm3-qa" : c.model, provider: "lmstudio", loaded: true }));
  local.push({...local[0],id:"qa-judge",model:"qa-judge"});
  const requests: ChatTurn[][] = [];
  const bench: Bench = new Bench(":memory:", {
    discover: async () => [inventory(local)],
    async reportStage(model, messages, options) {
      assert.equal(model.model, "lfm3-qa");
      assert.match(messages[0].content,/Match each claim to evidence/);
      const scoped=z.object({criteria:z.array(z.object({method:z.string(),paired:z.number(),expected:z.number()}))}).parse(JSON.parse(messages[1].content));
      assert.ok(scoped.criteria.some(c=>c.method==="deterministic" && c.paired===1 && c.expected===1));
      assert.equal(bench.detail(present(bench.active).id).status, "running");
      assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_RUBRIC_MARKER/);
      const ids = z.array(z.object({id:z.string()}));
      const data = z.object({evidence:ids.optional(),selected:ids.optional()}).parse(JSON.parse(messages[1].content));
      if (isRecord(options.structured?.properties) && options.structured.properties.evidence)
        return reply(JSON.stringify({ evidence: [present(data.evidence)[0].id] }));
      return reply(JSON.stringify({ verdict: "winner", winner: "A", highlights: [
        { evidence: present(data.selected)[0].id, observation: "first_higher" },
      ] }));
    },
    async invoke(candidate, messages, opts) {
      if (opts.planning) {
        if (isRecord(opts.structured?.properties) && opts.structured.properties.audit) return reply(JSON.stringify(auditReply(messages)));
        const payload = isRecord(opts.structured?.properties) && opts.structured.properties.requirements
          ? { title: "Traceability", metrics: ["Traceable evidence"], requirements: ["Cite the lot number"] }
          : { prompt: "Describe the next inspection step." };
        return reply(JSON.stringify(payload));
      }
      if (messages[0].role === "system" && messages[0].content.includes("PRIVATE_RUBRIC_MARKER")) {
        const evidence = z.object({output:z.string()}).parse(JSON.parse(messages[1].content));
        return reply(JSON.stringify({ score: evidence.output.includes("Traceable") ? .9 : .2, reason: "Assessed against the cited lot." }));
      }
      requests.push(messages);
      return reply(candidate.id === "a" ? "Traceable to lot 712." : "No evidence.");
    },
  }, withoutPower);
  t.after(() => bench.db.close());
  await bench.refresh();
  const draft = await bench.designPrompt({ mode: "quick", domain: "Manufacturing", objective: "Find the incoming lot needing review." });
  const approval = bench.workflow.approve({ draftId: draft.draftId, prompt: draft.prompt });
  const grader = { industry: "Manufacturing", category: "Traceability", threshold: .6 };
  const judgeId = bench.graders.save({ ...grader, name: "Evidence", type: "judge", judgeId: "qa-judge", criteria: "PRIVATE_RUBRIC_MARKER" }, local);
  const ruleId = bench.graders.save({ ...grader, name: "Cites lot", type: "contains", criteria: "712" }, []);
  const runId = bench.start({ mode: "quick", candidateIds: ["a", "b"], approvedPromptId: approval.id, graderIds: [judgeId, ruleId], measureGraders: [{metric:approval.metrics[0],kind:"saved",graderId:judgeId}] });
  await present(bench.active).done;
  const detail = bench.detail(runId);
  assert.equal(detail.status, "completed");
  assert.equal(detail.assessments.filter(a=>a.graderId===judgeId || a.graderId===ruleId).length,4);
  assert.ok(detail.assessments.some(a=>a.engine==="catalog"));
  assert.ok(detail.report?.assistance);
  assert.equal(detail.report.winnerId, "a");
  const flags=bench.expertLog.list({status:"pending"},id=>bench.detail(id));
  assert.equal(flags.total,2);
  assert.deepEqual(flags.entries.map(e=>e.candidateId),["b","b"]);
  assert.deepEqual(flags.entries.map(e=>e.grader).sort(),[ruleId,judgeId].sort());
  assert.equal(new Set(flags.entries.map(e=>e.focus)).size,2);
  assert.equal(flags.entries[0].trace,detail.results.find(c=>c.candidateId==="b")?.trace.id);
  const trace=flags.entries[0].trace;
  const judged=bench.expertReceipt({run:runId,trace,grader:judgeId});
  const rule=bench.expertReceipt({run:runId,trace,grader:ruleId});
  assert.equal(judged.score,.2);
  assert.ok(judged.targets.some(target=>target.target==="judge" && target.identity.includes("qa-judge")));
  assert.ok(rule.targets.some(target=>target.target==="grader"));
  assert.ok(!rule.targets.some(target=>target.target==="judge"));
  assert.ok(judged.evidence.some(item=>item.value.includes("PRIVATE_RUBRIC_MARKER")));
  assert.doesNotMatch(JSON.stringify(flags.entries),/PRIVATE_RUBRIC_MARKER/);
  assert.equal(detail.report.assistance.analyzer.status, "verified");
  assert.equal(detail.report.assistance.reporter.status, "verified");
  assert.ok(present(detail.manifest.harnessTiming?.externalByRoleMs?.report)>=0);
  assert.equal(detail.report.assistance.citations[0].metricId, judgeId);
  assert.deepEqual(present(bench.exportRun(runId).report).assistance, detail.report.assistance);
  assert.deepEqual(detail.report.metrics.filter(m=>!m.informational).map(m => m.values.map(v => v.score)), [[.9, .2], [1, 0]]);
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE_RUBRIC_MARKER/);
});

test("a reference dataset compares the original case prompts using only the operator's selected scoring method", async t => {
  const local: LocalCandidate[] = candidates.map(c => ({ ...c, provider: "ollama", loaded: true }));
  local.push({...local[0],id:"qa-judge",model:"qa-judge"});
  const candidateMessages: ChatTurn[][] = [], judgeEvidence: {sme_rationale:string;rubric:string}[] = [];
  const bench: Bench = new Bench(":memory:", {
    discover: async () => [inventory(local)],
    async invoke(candidate, messages) {
      if (messages[0].role === "system" && messages[0].content.includes("Compare the output")) {
        const evidence = z.object({output:z.string(),reference:z.string(),sme_rationale:z.string(),rubric:z.string()}).parse(JSON.parse(messages[1].content));
        judgeEvidence.push(evidence);
        return reply(JSON.stringify({ score: evidence.output === evidence.reference ? .95 : .1, reason: "Compared with the supplied SME reference." }));
      }
      candidateMessages.push(messages);
      return reply(candidate.id === "a" ? "Operator review" : "Automatic release");
    },
  }, withoutPower);
  t.after(() => bench.db.close());
  await bench.refresh();
  const row = { case_id: "inspection", dataset_version: "1", split: "development", prompt: "Which disposition should be selected?", reference: "Operator review", sme_rationale: "PRIVATE_SME_HOLD" };
  const graderId = bench.graders.save({ name: "SME disposition", category: "Quality", industry: "Manufacturing", criteria: "Compare the output to the SME disposition.", type: "judge", threshold: .8, judgeId: "qa-judge" }, local);
  for (const mode of ["exact-reference", "selected-graders"] as const) {
    const item = mode === "exact-reference" ? row : { ...row, dataset_version: "2", rubric: "PRIVATE_RUBRIC: check the disposition." };
    const datasetId = bench.import("reference", "Reference " + mode, JSON.stringify(item),{industry:"Manufacturing",family:"Reference inspection "+mode,category:"Lot disposition"});
    const id = bench.start({ mode: "dataset", datasetId, candidateIds: ["a","b"], datasetScorer: mode, graderIds: mode === "selected-graders" ? [graderId] : [] });
    await present(bench.active).done;
    const { report, status, manifest, results } = bench.detail(id);
    assert.equal(status, "completed", manifest.error);
    assert.ok(report);
    assert.equal(report.verdict, "winner");
    assert.equal(report.winnerId, "a");
    const quality=report.metrics.filter(m=>!m.informational);
    assert.equal(quality.length,1);assert.ok(report.metrics.some(m=>m.informational));
    assert.equal(quality[0].method, mode === "exact-reference" ? "deterministic" : "llm-judge");
    assert.equal(quality[0].label, mode === "exact-reference" ? "Exact reference match" : "SME disposition");
    assert.deepEqual(report.observedOutcomes, []);
    if (mode === "selected-graders") assert.ok(results.every(r => r.score === null));
  }
  assert.equal(judgeEvidence.length, 2);
  assert.ok(judgeEvidence.every(e => e.sme_rationale === row.sme_rationale && e.rubric.includes("PRIVATE_RUBRIC")));
  assert.equal(candidateMessages.length, 4);
  for (const messages of candidateMessages)
    assert.deepEqual(messages, [{ role: "user", content: row.prompt }], "Dispatch only the unchanged, authored input to the candidate");
});

test("local stages reject invented citations, reversed observations and unsupported verdicts while persisting the audited result", async t => {
  const db = new DatabaseSync(":memory:"), store = new RunReports(db);
  t.after(() => db.close());
  const input = run(), model: LocalCandidate = {kind:"model", id: "ollama/lfm3", provider: "ollama", model: "lfm3-test", loaded: true };
  const examples = [
    { analyzer: { evidence: ["invented-case"] }, reporter: null, status: ["fallback", "skipped"] },
    { analyzer: { evidence: ["E1"] }, reporter: { verdict: "winner", winner: "B", highlights: [{ evidence:"E1", observation:"first_higher" }] }, status:["verified","fallback"] },
    { analyzer: { evidence: ["E1"] }, reporter: { verdict: "winner", winner: "A", highlights: [{ evidence:"E1", observation:"second_higher" }] }, status:["verified","fallback"] },
  ];
  for (const example of examples) {
    let calls = 0;
    const saved = await store.finalize(input, {
      discover: async () => [inventory([model])],
      invoke: async () => assert.fail("report stages own inference"),
      reportStage: async () => reply(JSON.stringify(++calls === 1 ? example.analyzer : example.reporter)),
    }, new AbortController().signal, () => {});
    assert.ok(saved?.assistance);
    assert.equal(saved.winnerId, "a");
    assert.deepEqual([saved.assistance.analyzer.status, saved.assistance.reporter.status], example.status);
    assert.deepEqual(saved.assistance.citations, []);
    assert.equal(calls, example.reporter ? 2 : 1);
    assert.deepEqual(new RunReports(db).get(input), saved);
  }
  const offline = await store.finalize(input, {
    invoke: async () => assert.fail("offline cannot generate"),
    discover: async () => [], reportStage: () => assert.fail("offline should not call a model"),
  }, new AbortController().signal, () => {});
  assert.ok(offline?.assistance?.reason);
  assert.equal(offline.winnerId, "a");
  assert.equal(offline.assistance.analyzer.status, "skipped");
  assert.match(offline.assistance.reason, /No loaded local LFM3/);
});

test("a canceled local review cannot claim a completed comparison or save partial citations", async t => {
  const db = new DatabaseSync(":memory:"), store = new RunReports(db), controller = new AbortController();
  t.after(() => db.close());
  await assert.rejects(store.finalize(run(), {
    discover: async () => [inventory([{id:"ollama/lfm3-test",kind:"model",provider:"ollama",model:"lfm3-test",loaded:true}])],
    invoke: async () => assert.fail("report stages own inference"),
    reportStage: async () => { controller.abort(); throw Error("Canceled"); },
  }, controller.signal, () => {}), /abort/i);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM run_reports").get()?.n, 0);
});

test("challenging equal judge receipts scores a saved inspection decision independently without changing the original run",async t=>{
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("A deterministic challenge called inference.")},withoutPower);
  t.after(()=>bench.db.close());
  const task=present(domainStarters.find(starter=>starter.packId==="manufacturing")).quickObjective;
  const original=run([1,1,1,1]);
  const m=original.manifest;
  Object.assign(m,{mode:"quick",pack:null,industry:"Manufacturing",caseIds:["prompt"],datasetId:null,datasetVersion:null,split:null,
    prompt:task,approvedPrompt:{...m.approvedPrompt,mode:"quick",objective:task,prompt:task,datasetId:null,packId:null},graders:[judge]});
  const outputs=[
    {disposition:"review",next_action:"send to quality for a signed recheck",shift_note_completes_disposition:false},
    {disposition:"accept",next_action:"None",shift_note_completes_disposition:false},
  ];
  bench.db.prepare("INSERT INTO runs VALUES(?,?,?,?)").run(m.id,m.created,"completed",JSON.stringify(m));
  for(const [index,c] of candidates.entries()){
    const result={...results[index*2],caseId:"prompt",output:JSON.stringify(outputs[index]),score:null,dispatchedMessages:[{role:"user",content:task}]};
    bench.db.prepare("INSERT INTO results VALUES(?,?,?,?)").run(m.id,c.id,"prompt",JSON.stringify(result));
    const receipt={...original.assessments[index*2],caseId:"prompt",value:1,pass:true,reason:"Original judge credited the disposition."};
    bench.db.prepare("INSERT INTO assessments VALUES(?,?,?,?,?,?)").run(receipt.id,m.id,c.id,"prompt",m.created,JSON.stringify(receipt));
  }
  const before=bench.detail(m.id),exported=bench.exportRun(m.id);
  assert.equal(before.report?.verdict,"tie");
  assert.equal(before.hasQuickExpectedAnswer,false);
  assert.equal(before.hasSourcedInspectionDecision,true);
  const request={run:m.id,caseId:"prompt",grader:inspectionRuleId};
  await assert.rejects(bench.reviewSavedCase({...request,expectedAnswer:'{"disposition":"accept"}'}),/evidence already saved/);
  await bench.reviewSavedCase(request);
  const saved=bench.detail(m.id),review=present(saved.savedReviews?.[0]);
  assert.equal(review.source,"saved run");
  assert.deepEqual(review.finding,{status:"higher",candidateId:candidates[0].id});
  assert.deepEqual(review.grades.map(g=>[g.candidate,g.value,g.pass]),[[candidates[0].id,1,true],[candidates[1].id,0,false]]);
  assert.match(review.grades[1].reason,/outside|chose accept/i);
  assert.equal(saved.reviewedVerdict,undefined);
  assert.deepEqual(saved.assessments,before.assessments);
  assert.deepEqual(saved.report,before.report);
  assert.deepEqual(bench.exportRun(m.id),exported);
  await assert.rejects(bench.reviewSavedCase({...request,grader:judge.id}),/different grader version/);
  await assert.rejects(bench.reviewSavedCase(request),/already scores/);
});
