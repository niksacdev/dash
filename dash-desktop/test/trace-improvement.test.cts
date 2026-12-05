import assert from "node:assert/strict";
import {test} from "node:test";
import {agentNoAnswer,agentLengthStop,lastLengthLimitedTurn} from "../lib/agent-length-stop.cjs";
import {decodeResult} from "../lib/run-decode.cjs";
import {publicProviderError} from "../lib/export-diagnostics.cjs";
import {executeAgentCase} from "../lib/agent-case.cjs";
import {linkedToolExperiment} from "../lib/trace-improvement.cjs";
import {reviewTraceCase,type TraceReviewRemoteFacts} from "../lib/trace-reviewers.cjs";
import type {RunData,RunResult} from "../lib/run-types.cjs";
import type {AgentCandidate} from "../lib/runtime-types.cjs";

function example(){
  const candidate:AgentCandidate={id:"pi/local",kind:"agent",provider:"pi",model:"packet reviewer",endpoint:"http://localhost",keyRequired:true,toolEvents:true};
  const ref={callId:"private-call-id",tool:"lookup_packet"};
  const result:RunResult={caseId:"case",candidateId:candidate.id,output:"Keep the packet open.",error:null,telemetry:null,score:null,
    trace:{id:"t",runId:"run",caseId:"case",candidateId:candidate.id,started:"now",finished:"later",steps:[]},
    agent:{provider:"pi",remoteRunId:"r",servedRevision:"a".repeat(64),sessionKey:"session",status:"completed",traceCoverage:"complete",
      actions:[{seq:1,turn:1,phase:"started",...ref},{seq:2,turn:1,phase:"completed",...ref,
        evidence:{kind:"commissioning-packet",status:"not_found"}}],
      turns:[{turn:1,stopReason:"toolUse",durationMs:25000,usage:{outputTokens:850},thinking:{tokens:800},requestedTools:[ref]},
        {turn:2,stopReason:"stop",durationMs:4500,usage:{outputTokens:145},receivedToolResults:[{...ref,error:false}]}]}};
  const run:RunData={status:"completed",partial:null,manifest:{id:"run",title:"Inspection",format:1,fixture:false,mode:"dataset",pack:null,
    candidates:[candidate],graders:[],caseIds:["case"],datasetId:null,datasetVersion:null,split:null,policyHash:null,prompt:null,promptHash:"p",
    caseSetHash:"c",parameters:{},device:{arch:"arm64",platform:"darwin",release:"test"},animation:false,created:"now"},assessments:[],results:[result]};
  return {result,run};
}
function pair(native=false){
  const name=native?"Opik model span · turn ":"Model turn ";
  return [{id:"a",source:name+"1",text:"First timing",turn:1,durationMs:25000,outputTokens:850},
    {id:"b",source:name+"2",text:"Second timing",turn:2,durationMs:4500,outputTokens:145}] as const;
}
function native():TraceReviewRemoteFacts {
  return {localTraceId:"t",traceId:"opik",modelSpans:2,toolSpans:1,feedbackCount:0,turns:[],feedback:[],
    tools:[{outcome:"completed",lookup:"not_found",requestTurn:1,receivedTurn:2}]};
}
test("verified slow tool selection proposes a single change and uses zero model calls even with the reviewer offline",async()=>{
  const {result,run}=example();let calls=0;
  const actual=await reviewTraceCase(run,result,{expertLogStage:async()=>{calls++;throw Error("unexpected model call");}},[],
    AbortSignal.timeout(3000),undefined,["trace-grounding-reviewer"]);
  assert.equal(calls,0);assert.equal(actual.status,"reviewed");
  assert.deepEqual([actual.reviewers[0].provider,actual.reviewers[0].model],["dash",null]);
  const [finding]=actual.findings;
  assert.deepEqual(finding.measuredTurns,{slow:1,fast:2});
  assert.match(finding.observation,/25,000 ms and produced 850 output tokens/);assert.match(finding.observation,/tool-selection/);
  assert.match(finding.observation,/800 reasoning tokens/);
  assert.match(finding.change,/resolve the required lookup key for the lookup_packet tool/);
  assert.match(finding.change,/defer the explanation/);assert.match(finding.retest,/compare the tool arguments and result for both variants/);
  assert.match(finding.retest,/No scored business check/);
  assert.ok(finding.citations.some(c=>c.source==="Pi model context · tool handoff"));
  assert.doesNotMatch(JSON.stringify(finding),/PRIVATE|private-call-id|850 words/);
});
test("native evidence supports an unnamed tool or a post-tool final answer with a quality control",()=>{
  const {result}=example(),remote=native(),[pre,post]=pair(true);
  const check={id:"g",source:"Pinned business check",text:"Case disposition v1: passed."};
  const found=linkedToolExperiment(result,[{...post,durationMs:45000},{...pre,durationMs:3000}],[check],remote);
  assert.ok(found);assert.match(found.observation,/post-tool answer/);assert.match(found.change,/citing the returned evidence/);
  assert.match(found.retest,/business score/);assert.match(found.citations[2].source,/Opik/);assert.equal(found.citations[3].quote,check.text);
  assert.doesNotMatch(found.change,/lookup_packet/);
  const receiver=result.agent?.turns?.[1];assert.ok(receiver);receiver.stopReason="toolUse";
  assert.equal(linkedToolExperiment(result,[{...post,durationMs:45000},pre],[check],remote),undefined);
});
test("reused call IDs, missing handoff, missing timing direction, wrong case or tool error cannot identify a slow tool phase",()=>{
  const {result}=example(),agent=result.agent,remote=native();assert.ok(agent);
  const ref=agent.turns?.[0].requestedTools?.[0];assert.ok(ref);
  agent.actions.push({seq:3,phase:"started",...ref});
  assert.equal(linkedToolExperiment(result,pair(),[]),undefined);
  assert.equal(linkedToolExperiment(result,pair(true),[],{...remote,localTraceId:"other"}),undefined);
  assert.equal(linkedToolExperiment(result,pair(true),[],{...remote,tools:[{outcome:"completed",requestTurn:1}]}),undefined);
  assert.equal(linkedToolExperiment(result,pair(true),[],{...remote,tools:[{outcome:"failed",requestTurn:1,receivedTurn:2}]}),undefined);
  assert.equal(linkedToolExperiment(result,pair(true),[],{...remote,tools:[remote.tools[0],remote.tools[0]]}),undefined);
});

test("an unrelated quicker turn cannot hide a verifiable slower tool-selection experiment",async()=>{
  const {result,run}=example();
  result.agent?.turns?.push({turn:3,durationMs:100,stopReason:"stop"});
  const actual=await reviewTraceCase(run,result,{},[],AbortSignal.timeout(3000),undefined,["trace-grounding-reviewer"]);
  assert.deepEqual(actual.findings[0]?.measuredTurns,{slow:1,fast:2});
  assert.equal(actual.reviewers[0].provider,"dash");
});

test("a failed pinned agent with a terminal length stop reports the observed limit, preserves an unscored answer and proposes a bounded retest offline",async()=>{
  const {result,run}=example();
  assert.ok(result.agent?.turns);
  result.output=null;result.error=agentNoAnswer;
  result.agent.status="failed";
  for(const event of result.agent.actions)delete event.evidence;
  result.agent.turns[1]={turn:2,stopReason:"length",durationMs:78418,usage:{outputTokens:2776},thinking:{tokens:2774}};
  // An earlier private request and a changed label cannot appear in the operator message.
  const reopened=decodeResult(JSON.stringify(result));
  assert.equal(reopened.error,agentLengthStop);assert.equal(publicProviderError(reopened.error),agentLengthStop);
  assert.equal(reopened.output,null);assert.equal(reopened.score,null);
  const scoped=native();scoped.turns=[{turn:2,durationMs:78500,outputTokens:2776,lengthLimited:true}];
  for(const evidence of [undefined,scoped]){
    const review=await reviewTraceCase(run,result,{},[],AbortSignal.timeout(2000),evidence);
    assert.equal(review.status,"partial");assert.equal(review.reviewers[0].issue,"insufficient_evidence");
    assert.equal(review.reviewers[1].provider,"dash");assert.equal(review.reviewers[1].model,null);
    assert.equal(review.findings.length,1);
    const [finding]=review.findings;
    assert.match(finding.observation,/2,776 output tokens, including 2,774 reasoning tokens/);
    assert.match(finding.change,/context limit and input size/);assert.match(finding.retest,/Grade any completed answer/);
    assert.match(finding.citations[0].source,evidence?/Opik/:/Agent/);
    assert.doesNotMatch(JSON.stringify(finding),/private-call-id|session/);
  }
  const preserved={...result,agent:{...result.agent,turns:[...result.agent.turns,{turn:3,stopReason:"stop" as const}]}};
  assert.equal(lastLengthLimitedTurn(preserved),undefined);
  assert.equal(lastLengthLimitedTurn({...result,dispatchState:"interrupted"}),undefined);
  assert.equal(lastLengthLimitedTurn({...result,output:"Existing public answer"}),undefined);
  assert.equal(lastLengthLimitedTurn({...result,error:"Answer withheld"}),undefined);
  assert.equal(lastLengthLimitedTurn({...result,agent:{...result.agent,traceCoverage:"partial"}}),undefined);
});

test("agent dispatch saves a safe operator reason from an actual failed receipt",async()=>{
  const {result,run}=example(),candidate=run.manifest.candidates[0];assert.equal(candidate.kind,"agent");if(candidate.kind!=="agent")return;
  const agent=result.agent;assert.ok(agent?.turns);
  const revision="a".repeat(64);const versioned={...candidate,flow:{id:"qa",name:"review",description:"test",endpoint:"http://localhost",label:"v2",digest:revision,available:true,current:true}};
  result.output=null;delete result.agent;
  const dispatch=executeAgentCase(versioned,[{role:"user",content:"Check the record."}],result,async(_target,_input,options)=>{
    options.onReceipt({...agent,actions:[],sessionKey:options.sessionKey,servedRevision:revision,status:"failed",turns:[{turn:1,stopReason:"length"}]});
    throw Error("provider-specific private text");
  },undefined,AbortSignal.timeout(2000),()=>{});
  await assert.rejects(dispatch);assert.equal(result.error,agentLengthStop);assert.equal(result.output,null);assert.equal(result.dispatchState,undefined);
});
