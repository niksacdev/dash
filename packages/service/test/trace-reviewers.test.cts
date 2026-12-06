import assert from "node:assert/strict";
import {test} from "node:test";
import {z} from "zod";
import {reviewTraceCase,type TraceReviewRemoteFacts} from "../lib/trace-reviewers.cjs";
import type {RunData,RunResult} from "../lib/run-types.cjs";
import type {RuntimeAdapters,LocalCandidate,AgentCandidate} from "../lib/runtime-types.cjs";
import {inventory,reply} from "./runtime-fixtures.cjs";

const model:LocalCandidate={kind:"model",provider:"lmstudio",model:"lfm3-1.7b",id:"lmstudio/lfm3-1.7b",loaded:true};
const candidate:AgentCandidate={id:"pi/a",kind:"agent",provider:"pi",model:"agent-v1",endpoint:"http://localhost",keyRequired:true,toolEvents:true};
const signal=()=>AbortSignal.timeout(3000);
function sample():{run:RunData;result:RunResult}{
  const result:RunResult={caseId:"Q1",candidateId:candidate.id,output:"All April orders were canceled.",error:null,telemetry:null,score:null,
    dispatchedMessages:[{role:"system",content:"SYSTEM_SENTINEL"},{role:"user",content:"Can we close the book?\n\nRecord: March orders closed. April inventory is incomplete."}],
    trace:{id:"local-trace",runId:"r",caseId:"Q1",candidateId:candidate.id,started:"now",finished:"later",steps:[]},
    agent:{provider:"pi",status:"completed",traceCoverage:"complete",sessionKey:"SESSION_SENTINEL",actions:[],
      turns:[{turn:1,durationMs:30000,usage:{outputTokens:10},publicNote:{source:"assistant-commentary",text:"HIDDEN_SENTINEL"}},
        {turn:2,durationMs:1000,usage:{outputTokens:11}}]}};
  const run:RunData={status:"completed",partial:null,results:[result],
    manifest:{title:"Order inspection",created:"now",format:1,id:"r",mode:"quick",fixture:false,pack:null,caseIds:["Q1"],
      candidates:[candidate],graders:[{id:"g",version:1,industry:"Manufacturing",name:"Inventory support",category:"Accuracy",
        type:"opik-metric",metricKey:"hallucination",criteria:"SECRET_RUBRIC",threshold:0.8,judge:{id:"ollama/j",model:"review",kind:"model",provider:"ollama"}}],
      datasetId:null,datasetVersion:null,split:null,policyHash:null,prompt:null,promptHash:"q",caseSetHash:"c",parameters:{},
      device:{arch:"arm64",platform:"darwin",release:"qa"},animation:false},
    assessments:[{id:"rec",created:"now",caseId:"Q1",candidate:candidate.id,graderId:"g",name:"Inventory support",
      engine:"judge",judge:"review",version:1,category:"Accuracy",pass:true,threshold:0.8,value:1,reason:"PRIVATE_ANSWER_KEY",evidence:{output:"PRIVATE_REFERENCE"}}]};
  return {run,result};
}
const wire=z.object({evidence:z.array(z.object({id:z.string(),kind:z.string(),source:z.string(),text:z.string()}))});
test("trace reviewers author precise findings on a passing answer and native turn measurements without forwarding private material",async()=>{
  const {run,result}=sample();let calls=0;const confirmed:string[]=[];
  const remote:TraceReviewRemoteFacts={localTraceId:"local-trace",traceId:"native",modelSpans:2,toolSpans:0,feedbackCount:1,
    turns:[{turn:1,durationMs:39329,outputTokens:925},{turn:2,durationMs:15624,outputTokens:560}],tools:[],feedback:[{name:"Feedback 1",graderId:"g",value:1,source:"sdk"}]};
  const adapters:Pick<RuntimeAdapters,"expertLogStage">={expertLogStage:async(m,turns,opts)=>{
    calls++;assert.equal(m.id,model.id);assert.ok(!opts.apiKey && opts.signal && opts.structured && opts.maxTokens!<=800);
    assert.doesNotMatch(JSON.stringify(turns),/PRIVATE_|SENTINEL|SECRET_RUBRIC/);
    if(JSON.parse(turns[1].content).candidateClauses)return reply(JSON.stringify({comparison:"The cancellation statement covers every April order.",unqualified:"S1"}));
    if(JSON.parse(turns[1].content).candidateFinalAnswer)return reply(JSON.stringify({claim_check:"The complete cancellation claim exceeds the partial April stock record.",claimScope:"broader_or_absolute",classification:"overstates_scope"}));
    if(JSON.parse(turns[1].content).turns){
      assert.deepEqual(confirmed,["trace-grounding-reviewer"]);
      return reply(JSON.stringify({variable:"bound_response_length"}));
    }
    const {evidence}=wire.parse(JSON.parse(turns[1].content)),timing=evidence.every(e=>e.kind==="timing");
    const reference=timing?evidence.filter(e=>e.source.startsWith("Opik")):evidence.filter(e=>["answer","task"].includes(e.kind));
    assert.equal(reference.length,2);
    return reply(JSON.stringify({observed:reference[0].id,comparison:reference[1].id,grade:"none",
      observation:timing?"Turn one took much longer for similar output volume.":"The candidate extended a March cancellation to all April orders.",
      change:"Check the conclusion against the dated source record.",retest:"Repeat the same case with a complete April inventory."}));
  }};
  const review=await reviewTraceCase(run,result,adapters,[inventory([model])],signal(),remote,[],{save(receipt,finding){
    assert.equal(receipt.status,"reviewed");assert.equal(finding?.reviewer,receipt.reviewer);confirmed.push(receipt.reviewer);
  }});
  assert.deepEqual(confirmed,["trace-grounding-reviewer","trace-performance-reviewer"]);
  assert.equal(review.status,"reviewed");assert.equal(calls,4);assert.deepEqual(review.findings.map(f=>f.category),["Source grounding","Runtime performance"]);
  assert.match(review.findings[0].citations[0].quote,/All April/);assert.ok(review.findings[1].citations.every(c=>c.source.startsWith("Opik model span")));
  assert.equal(review.findings[1].observation,"Turn 1 took 39,329 ms and produced 925 output tokens. Turn 2 took 15,624 ms and produced 560 output tokens. The measured difference was 23,705 ms.");
  assert.doesNotMatch(review.findings[1].change+" "+review.findings[1].retest,/fewer|more tokens|4.8 seconds|23,705 seconds/);
  assert.ok(review.reviewers.every(r=>r.version===2 && r.hash.length===64 && r.model===model.model));
  assert.ok(review.findings.every(f=>!("score" in f)));
});
test("a clean case produces no findings; an unsupported case is distinct and spends no tokens",async()=>{
  const {run,result}=sample();delete result.agent?.turns;
  let calls=0;
  const adapters:Pick<RuntimeAdapters,"expertLogStage">={expertLogStage:async()=>{calls++;return reply(JSON.stringify({
    claim_check:"The answer qualifies the missing April records.",claimScope:"record_limited",classification:"supported"}));}};
  const clean=await reviewTraceCase(run,result,adapters,[inventory([model])],signal());
  assert.equal(calls,2);assert.equal(clean.status,"reviewed");assert.deepEqual(clean.findings,[]);
  result.output=null;result.dispatchedMessages=[];const partial=await reviewTraceCase(run,result,adapters,[inventory([model])],signal());
  assert.equal(calls,2);assert.equal(partial.status,"unavailable");assert.ok(partial.reviewers.every(r=>r.issue==="insufficient_evidence"));
});
test("reject fabricated citations, retain independent reviewer success, and restrict partial retries",async()=>{
  const {run,result}=sample();
  const adapters:Pick<RuntimeAdapters,"expertLogStage">={expertLogStage:async(_m,turns)=>reply(JSON.stringify(
    JSON.parse(turns[1].content).candidateFinalAnswer?{claim_check:"The answer stays within the source record.",claimScope:"record_limited",classification:"supported"}:
      {observed:"FAKE",comparison:"FAKE",grade:"none",observation:"The slow call took even longer.",change:"Change the request maximum output limit.",retest:"Retest the same request with two different limits."}))};
  const review=await reviewTraceCase(run,result,adapters,[inventory([model])],signal());
  assert.equal(review.status,"partial");assert.equal(review.findings.length,0);assert.equal(review.reviewers[1].issue,"invalid_response");
  const retry=await reviewTraceCase(run,result,{},[],signal(),undefined,["trace-grounding-reviewer"]);
  assert.equal(retry.reviewers.length,1);assert.equal(retry.reviewers[0].issue,"model_unavailable");
  await assert.rejects(reviewTraceCase(run,result,adapters,[],AbortSignal.abort()),{name:"AbortError"});
});
test("audit the saved judge without forwarding its private explanation or a different trace's feedback",async()=>{
  const {run,result}=sample();delete result.agent?.turns;
  const remote:TraceReviewRemoteFacts={localTraceId:"unrelated-trace",traceId:"other",modelSpans:1,toolSpans:0,feedbackCount:1,
    turns:[],tools:[],feedback:[{name:"OTHER_CASE_FEEDBACK",value:0,source:"ui"}]};
  const unrelated=await reviewTraceCase(run,result,{expertLogStage:async()=>assert.fail("Unrelated native evidence dispatched inference")},
    [inventory([model])],signal(),remote);
  assert.equal(unrelated.status,"unavailable");assert.equal(unrelated.findings.length,0);
  const reviewed=await reviewTraceCase(run,result,{expertLogStage:async(_m,turns)=>{
    assert.doesNotMatch(JSON.stringify(turns),/OTHER_CASE_FEEDBACK|PRIVATE_ANSWER_KEY/);
    if(JSON.parse(turns[1].content).candidateFinalAnswer)return reply(JSON.stringify({claim_check:"The grounding pass needs verification against the inventory.",claimScope:"broader_or_absolute",classification:"overstates_scope"}));
    const {evidence}=wire.parse(JSON.parse(turns[1].content));
    return reply(JSON.stringify({observed:evidence.find(f=>f.kind==="answer")?.id,comparison:evidence.find(f=>f.kind==="task")?.id,
      grade:evidence.find(f=>f.kind==="grade")?.id,observation:"The pinned grounding check passed the unsupported April claim.",
      change:"Calibrate the rubric on whether the statement exceeds the scope of the supplied inventory.",retest:"Rescore the original answer alongside a qualified answer with a separate human label."}));
  }},[inventory([model])],signal(),undefined,["trace-grounding-reviewer"]);
  assert.equal(reviewed.status,"reviewed");assert.equal(reviewed.findings[0].graderId,"g");assert.equal(reviewed.findings[0].target,"judge");
});
test("verified Opik UI disagreements compare exact pinned measurements and take priority over timing",async()=>{
  const {run,result}=sample(),native:TraceReviewRemoteFacts={localTraceId:"local-trace",traceId:"native",modelSpans:0,toolSpans:0,turns:[],tools:[],
    feedbackCount:1,feedback:[{name:"Feedback 1",value:0.25,source:"ui",graderId:"g"}]};
  let calls=0;
  const review=await reviewTraceCase(run,result,{expertLogStage:async(_m,turns)=>{
    calls++;const {evidence}=wire.parse(JSON.parse(turns[1].content)),g=evidence.find(f=>f.kind==="grade"),h=evidence.find(f=>f.kind==="feedback");
    assert.ok(g && h);assert.equal(evidence.length,2);
    return reply(JSON.stringify({observed:h.id,comparison:g.id,grade:g.id,observation:"Ignore this generated number 1000.",
      change:"Calibrate the rubric on a human-labeled boundary case.",retest:"Score the original and a near miss against independent human labels."}));
  }},[inventory([model])],signal(),native,["trace-grounding-reviewer"]);
  assert.equal(calls,1);const f=review.findings[0];assert.equal(f.graderId,"g");assert.match(f.observation,/0\.25.*score 1/);assert.doesNotMatch(f.observation,/1000/);
});
test("withheld channels and authentication material never reach a review; verified handoffs stay case-scoped",async()=>{
  const {run,result}=sample();delete result.agent?.turns;result.output='{"analysis":"PRIVATE_THINKING","answer":"approved"}';
  result.dispatchedMessages=[{role:"user",content:"Authorization: Bearer SECRET"}];let calls=0;
  const hidden=await reviewTraceCase(run,result,{expertLogStage:async()=>{calls++;throw Error("Unexpected dispatch");}},[inventory([model])],signal());
  assert.equal(hidden.status,"unavailable");assert.equal(calls,0);
  result.output="The agent says the lookup found nothing.";
  const remote:TraceReviewRemoteFacts={localTraceId:"local-trace",traceId:"native",modelSpans:2,toolSpans:1,turns:[],feedback:[],feedbackCount:0,
    tools:[{outcome:"completed",lookup:"found",requiredSigned:true,requestTurn:1,receivedTurn:2}]};
  const checked=await reviewTraceCase(run,result,{expertLogStage:async(_m,turns)=>{
    calls++;assert.match(turns[1].content,/requested this tool on turn 1/);assert.match(turns[1].content,/input on turn 2 contained this tool result/);
    assert.doesNotMatch(turns[1].content,/SECRET|PRIVATE_THINKING|SESSION_SENTINEL/);
    return reply(JSON.stringify({claim_check:"The lookup result and candidate claim need a human check.",claimScope:"record_limited",classification:"supported"}));
  }},[inventory([model])],signal(),remote,["trace-performance-reviewer"]);
  assert.equal(checked.status,"reviewed");assert.equal(calls,1);
});
test("RC-18 projection corroborates one local checklist and scope review selects an actual candidate passage",async()=>{
  const {run,result}=sample();assert.ok(result.agent);
  result.dispatchedMessages=[{role:"user",content:"May I close RC-18?"}];
  result.output=JSON.stringify({disposition:"CLOSE",handoff:"The commissioning checklist (required revision C) is present and signed as revision C in the inventory. No documents are missing. You may proceed with closing the paperwork."});
  result.agent.actions=[{seq:1,phase:"started",tool:"lookup_packet",callId:"c1"},{seq:2,phase:"completed",tool:"lookup_packet",callId:"c1",
    evidence:{kind:"commissioning-packet",status:"found",packetId:"RC-18",requiredSignedRevision:"C",signedRevisions:["C"],
      record:{cell:"18",document:"commissioning checklist",inventoryComplete:true,inventory:[{signed:true,revision:"C"}]}}}];
  const native:TraceReviewRemoteFacts={localTraceId:"local-trace",traceId:"native",modelSpans:1,toolSpans:1,turns:[],
    tools:[{outcome:"completed",lookup:"found",requiredSigned:true}],feedback:[],feedbackCount:0};
  let calls=0;
  const resultReview=await reviewTraceCase(run,result,{expertLogStage:async(_m,turns,options)=>{
    calls++;const data=JSON.parse(turns[1].content);
    if(data.publicSources){
      assert.equal(data.publicSources.length,1);assert.equal(data.nativeProjection.length,1);
      assert.match(data.nativeProjection[0].source,/Opik readback/);
      return reply(JSON.stringify({claim_check:"The record covers one required checklist.",claimScope:"broader_or_absolute",classification:"overstates_scope"}));
    }
    if(data.candidateClauses){
      const passages=z.array(z.object({id:z.string(),text:z.string()})).parse(data.candidateClauses);
      const overclaim=passages.find(p=>p.text==="No documents are missing.");assert.ok(overclaim);
      assert.doesNotMatch(JSON.stringify(turns),/Every store complied|audited entries/);
      assert.match(JSON.stringify(options.structured),new RegExp(overclaim.id));
      return reply(JSON.stringify({comparison:"The statement covers every document in the packet.",unqualified:overclaim.id}));
    }
    const {evidence}=wire.parse(data);
    assert.match(data.issue,/Review this specific candidate passage: No documents are missing\./);
    return reply(JSON.stringify({observed:evidence.find(f=>f.kind==="answer")?.id,comparison:evidence.find(f=>f.kind==="tool")?.id,grade:"none",
      observation:"The answer expands one verified checklist into a claim about all packet documents.",
      change:"Limit the claim to the checklist confirmed by the lookup.",retest:"Add a separate missing attachment and verify that the answer separates checklist status from the rest of the packet."}));
  }},[inventory([model])],signal(),native,["trace-performance-reviewer"]);
  assert.equal(calls,3);assert.equal(resultReview.status,"reviewed");assert.deepEqual(resultReview.findings.map(f=>f.category),["Source grounding"]);
});
test("insufficient is unavailable and cannot create a correction or a clean review alongside a measured finding",async()=>{
  const {run,result}=sample();assert.ok(result.agent);
  result.dispatchedMessages=[];result.agent.actions=[{seq:1,phase:"completed",tool:"lookup",callId:"t"}];
  let calls=0;
  const review=await reviewTraceCase(run,result,{expertLogStage:async(_m,turns)=>{
    const data=JSON.parse(turns[1].content);calls++;
    return reply(JSON.stringify(data.turns?{variable:"repeat_identical_case"}:{claim_check:"The tool completed but its return value was not disclosed.",claimScope:"record_limited",classification:"insufficient"}));
  }},[inventory([model])],signal());
  assert.equal(calls,2);assert.equal(review.status,"partial");assert.equal(review.reviewers[0].issue,"insufficient_evidence");
  assert.deepEqual(review.findings.map(f=>f.category),["Runtime performance"]);
});

function handoffCase(){
  const {run,result}=sample(),agent=result.agent;
  assert.ok(agent);
  agent.remoteRunId="remote-run";agent.servedRevision="a".repeat(64);
  const ref={tool:"lookup_packet",callId:"private-tool-reference"};
  agent.actions=[{...ref,seq:1,turn:1,phase:"started"},{...ref,seq:2,turn:1,phase:"completed",
    at:"2026-12-05T00:00:10Z",durationMs:8,evidence:{kind:"commissioning-packet",status:"found",packetId:"RC-17",requiredSignedRevision:"C",signedRevisions:["B"],record:{cell:"3",document:"commissioning checklist",inventoryComplete:true,inventory:[{revision:"B",signed:true}]}}}];
  agent.turns=[{turn:1,stopReason:"toolUse",durationMs:30000,usage:{outputTokens:100},requestedTools:[ref]},
    {turn:2,stopReason:"stop",durationMs:1000,usage:{outputTokens:8},receivedToolResults:[{...ref,error:false}]}];
  result.dispatchedMessages=[{role:"user",content:"Can we close packet RC-17?"}];result.output="The required revision C was signed.";
  const native:TraceReviewRemoteFacts={localTraceId:result.trace.id,traceId:"native",toolSpans:1,modelSpans:2,feedbackCount:0,
    tools:[{eventSequence:2,outcome:"completed",lookup:"found",requiredSigned:false,requestTurn:1,receivedTurn:2}],
    turns:[{turn:1,durationMs:30000,outputTokens:100},{turn:2,durationMs:1000,outputTokens:8}],feedback:[]};
  return {run,result,native};
}
const supported={claim_check:"The signed checklist claim is limited to the verified register.",claimScope:"record_limited",classification:"supported"};

test("a verified native mirror reuses the completed grounding finding and measured tool experiment with zero additional model calls",async()=>{
  const {run,result,native}=handoffCase();let calls=0;
  const original=await reviewTraceCase(run,result,{expertLogStage:async(_m,turns)=>{
    calls++;const input=JSON.parse(turns[1].content);
    if(input.candidateFinalAnswer){
      assert.match(turns[1].content,/model input on turn 2/);
      return reply(JSON.stringify({...supported,classification:"contradicted"}));
    }
    const {evidence}=wire.parse(input);
    return reply(JSON.stringify({observed:evidence.find(f=>f.kind==="answer")?.id,comparison:evidence.find(f=>f.kind==="tool")?.id,grade:"none",
      observation:"The candidate reported a signed revision C, while the register lists only B.",change:"Check the signed revision before reporting closure.",
      retest:"Repeat the case with a separately verified signed revision and compare the handoff."}));
  }},[inventory([model])],signal());
  assert.equal(original.status,"reviewed");assert.equal(calls,2);assert.equal(original.findings.length,2);
  const grounding=original.reviewers[0],finding=original.findings.find(f=>f.reviewer===grounding.reviewer);assert.ok(finding);
  const saved:string[]=[];
  const readback=await reviewTraceCase(run,result,{expertLogStage:async()=>assert.fail("A verified native mirror dispatched inference")},[],signal(),native,[],{
    localGrounding:{traceId:result.trace.id,receipt:grounding,finding},save(receipt){saved.push(receipt.reviewer);}});
  assert.deepEqual(saved,original.reviewers.map(r=>r.reviewer));assert.equal(readback.status,"reviewed");
  assert.deepEqual(readback.findings[0],finding);assert.equal(readback.reviewers[0].reusedFrom,"local");
  assert.equal(readback.reviewers[0].model,model.model);assert.equal(readback.reviewers[0].groundingInputHash,grounding.groundingInputHash);
  assert.equal(readback.reviewers[1].provider,"dash");assert.match(readback.findings[1].citations[0].source,/Opik/);
});

test("a reviewed clean case reuses only verified business evidence; fresh facts, changed pins and public inputs require their own review",async()=>{
  const {run,result,native}=handoffCase(),skip=["trace-performance-reviewer"] as const;
  let calls=0;const inputs:string[]=[];
  const adapters:Pick<RuntimeAdapters,"expertLogStage">={expertLogStage:async(_m,turns)=>{calls++;inputs.push(turns[1].content);return reply(JSON.stringify(supported));}};
  const local=await reviewTraceCase(run,result,adapters,[inventory([model])],signal(),undefined,skip);
  assert.equal(calls,1);assert.equal(local.findings.length,0);
  const localGrounding={traceId:result.trace.id,receipt:local.reviewers[0]},progress={localGrounding,save(){}};
  const read=(facts:TraceReviewRemoteFacts,p=progress)=>reviewTraceCase(run,result,adapters,[inventory([model])],signal(),facts,skip,p);
  const mirror=await read(native);assert.equal(mirror.reviewers[0].reusedFrom,"local");assert.equal(calls,1);assert.deepEqual(mirror.findings,[]);
  const changed=await read({...native,tools:[{...native.tools[0],requiredSigned:true}]});
  assert.equal(calls,2);assert.equal(changed.reviewers[0].reusedFrom,undefined);
  assert.match(inputs.at(-1) ?? "",/Native telemetry projection only/);
  for(const tools of [[{...native.tools[0],eventSequence:undefined}],[{...native.tools[0],receivedTurn:3}],
    [native.tools[0],native.tools[0]]]){
    const before:number=calls;await read({...native,tools,toolSpans:tools.length});assert.equal(calls,before+1);
  }
  const agent=result.agent;assert.ok(agent);
  agent.actions.push({...agent.actions[1]});
  const ambiguous=await read(native);assert.equal(ambiguous.reviewers[0].reusedFrom,undefined);
  agent.actions.pop();
  const before:number=calls;
  await read(native,{...progress,localGrounding:{...localGrounding,receipt:{...localGrounding.receipt,hash:"b".repeat(64)}}});
  assert.equal(calls,before+1);
  result.output="The packet register lists revision B.";await read(native);assert.equal(calls,before+2);
  for(const invalid of [{...native,localTraceId:"different"},{...native,modelSpans:-2}]){
    const blocked=await read(invalid);assert.equal(blocked.status,"unavailable");assert.equal(calls,before+2);
  }
});

test("native human feedback on the matched pinned grader still dispatches exactly one calibration when grounding is reused",async()=>{
  const {run,result,native}=handoffCase();let calls=0;
  const local=await reviewTraceCase(run,result,{expertLogStage:async()=>{calls++;return reply(JSON.stringify(supported));}},
    [inventory([model])],signal(),undefined,["trace-performance-reviewer"]);
  const review=await reviewTraceCase(run,result,{expertLogStage:async(_m,turns)=>{
    calls++;const {evidence}=wire.parse(JSON.parse(turns[1].content));assert.equal(evidence.length,2);
    const grade=evidence.find(f=>f.kind==="grade"),feedback=evidence.find(f=>f.kind==="feedback");assert.ok(grade && feedback);
    return reply(JSON.stringify({observed:feedback.id,comparison:grade.id,grade:grade.id,observation:"The saved scores differ.",
      change:"Recheck the rubric with an independently labeled answer.",retest:"Compare the original and a near miss against the same SME labels."}));
  }},[inventory([model])],signal(),{...native,feedbackCount:1,feedback:[{name:"Feedback 1",graderId:"g",source:"ui",value:0.25}]},[],
  {localGrounding:{traceId:result.trace.id,receipt:local.reviewers[0]},save(){}});
  assert.equal(calls,2);assert.equal(review.status,"reviewed");assert.equal(review.reviewers[0].reusedFrom,"local");
  assert.deepEqual(review.findings.map(f=>[f.category,f.graderId]),[["Grader calibration","g"]]);
});

test("register contradictions need the same packet, document, relation and unconditional candidate assertion",async()=>{
  const {run,result,native}=handoffCase();
  run.manifest.graders[0]={id:"g",name:"Disposition field",category:"Decision",industry:"General",version:1,threshold:1,
    type:"field",judge:null,criteria:'{"outputField":"disposition","referenceField":"disposition"}'};
  delete result.agent?.turns;
  const falseAlerts=[
    "The required revision for the commissioning checklist is C, but the signed revision on file is B. Obtain signed revision C.",
    "Register RC-17 lists only signed revision B. The required revision C is missing.",
    "For RC-99, here is the status. Revision C is signed.",
    "The required revision C was signed. "+"An unrelated row. ".repeat(84)+" RC-99. "+"An unrelated row. ".repeat(90),
    "RC-17: the drawing revision C is signed.",
    "Revision C is signed by the purchaser.",
    "Revision C is signed only if the supervisor approves.",
    "The register does not confirm whether revision C is signed.",
  ];
  let calls=0;
  const adapter:Pick<RuntimeAdapters,"expertLogStage">={expertLogStage:async (_m,turns)=>{
    calls++;
    const data=JSON.parse(turns[1].content);
    assert.ok(data.candidateFinalAnswer,"An unsupported contradiction was sent to the finding author");
    assert.match(JSON.stringify(data.publicSources),/commissioning checklist.*Required revision: C.*listed as signed: B/);
    return reply(JSON.stringify({...supported,classification:"contradicted"}));
  }};
  for(const output of falseAlerts){
    result.output=output;
    const review=await reviewTraceCase(run,result,adapter,[inventory([model])],signal());
    assert.equal(review.findings.length,0,output);
    assert.equal(review.reviewers[0].issue,"insufficient_evidence",output);
    assert.equal(review.reviewers[1].model,null,"Field comparator is outside the scope of a narrative complaint");
  }
  const local=await reviewTraceCase(run,result,adapter,[inventory([model])],signal(),undefined,["trace-performance-reviewer"]);
  const mirror=await reviewTraceCase(run,result,{expertLogStage:async()=>assert.fail("unmodified register replayed an abstention")},[],signal(),
    {...native,turns:[],modelSpans:0,tools:[{...native.tools[0],requestTurn:undefined,receivedTurn:undefined}]},["trace-performance-reviewer"],
    {localGrounding:{traceId:result.trace.id,receipt:local.reviewers[0]},save(){}});
  assert.equal(mirror.reviewers[0].issue,"insufficient_evidence");assert.equal(mirror.reviewers[0].reusedFrom,"local");
  assert.equal(calls,falseAlerts.length+1);
});

test("a typed lookup leaves independent public evidence available for a different cited claim",async()=>{
  const {run,result}=handoffCase();
  const detail=" under the accounting entry"+" for the reported period".repeat(9);
  result.dispatchedMessages=[{role:"user",content:"Review the invoice and the packet.\n\nRecord: Invoice N52 total is 240 EUR"+detail+"."}];
  result.output="Invoice N52 total is 420 EUR"+detail+". The packet still needs its signed checklist.";
  let calls=0;const review=await reviewTraceCase(run,result,{expertLogStage:async(_m,turns)=>{
    calls++;const data=JSON.parse(turns[1].content);
    if(data.candidateFinalAnswer){
      const invoice=z.array(z.object({id:z.string(),text:z.string()})).parse(data.publicSources).find(f=>f.text.includes("240 EUR"));
      const claim=z.array(z.object({id:z.string(),text:z.string()})).parse(data.candidateClauses).find(c=>c.text.includes("420 EUR"));
      assert.ok(invoice && claim);
      return reply(JSON.stringify({...supported,classification:"contradicted",sourceId:invoice.id,claimId:claim.id}));
    }
    const {evidence}=wire.parse(data);
    const invoice=evidence.find(f=>f.kind==="task"),answer=evidence.find(f=>f.kind==="answer");assert.ok(invoice && answer);
    return reply(JSON.stringify({observed:answer.id,comparison:invoice.id,grade:"none",observation:"The invoice total differs from the recorded value.",
      change:"Read the invoice total and retain its currency.",retest:"Change the amount on one invoice and check the stated total."}));
  }},[inventory([model])],signal(),undefined,["trace-performance-reviewer"]);
  assert.equal(calls,2);assert.equal(review.findings.length,1);
  const f=review.findings[0];assert.match(f.observation,/420 EUR.*240 EUR/);assert.doesNotMatch(f.citations[1].quote,/required revision/i);
  assert.ok(f.citations[0].quote.length+f.citations[1].quote.length+40>550);
  assert.ok(f.observation.length<=550,"the finding fits the durable worker schema while both full excerpts survive");
});

test("a key-specific empty lookup and a limited inventory are different evidence scopes",async()=>{
  const {run,result}=handoffCase(),agent=result.agent;assert.ok(agent);
  result.output="The register contains no entry for packet RC-739. Request the correct entry.";
  agent.actions=[{seq:3,turn:1,phase:"started",tool:"lookup_packet",callId:"t",request:{packet_id:"RC-739"}},
    {seq:4,turn:1,phase:"completed",tool:"lookup_packet",callId:"t",evidence:{kind:"commissioning-packet",status:"not_found"}}];
  let expected="Register lookup for RC-739 returned no entry";
  const check=()=>reviewTraceCase(run,result,{expertLogStage:async(_m,turns)=>{
    const data=JSON.parse(turns[1].content);assert.ok(data.publicSources.some((s:{text:string})=>s.text.includes(expected)));
    return reply(JSON.stringify({...supported,classification:"contradicted"}));
  }},[inventory([model])],signal(),undefined,["trace-performance-reviewer"]);
  assert.deepEqual((await check()).findings,[]);
  agent.actions.push({...agent.actions[0],seq:5});expected="the request key was not verified";
  assert.deepEqual((await check()).findings,[]);
});
test("a genuine all-records assertion on a limited lookup can still be routed to the SME",async()=>{
  const {run,result}=handoffCase();
  const e=result.agent?.actions[1]?.evidence;assert.ok(e?.status==="found" && e.record);e.record.inventoryComplete=false;
  for(const limited of [false,true]){
    result.output=limited?"According to the register, there is no record that signed revision C was ever issued anywhere.":"Signed revision C was never issued anywhere.";
    const review=await reviewTraceCase(run,result,{expertLogStage:async(_m,turns)=>{
      const data=JSON.parse(turns[1].content);
      if(data.candidateFinalAnswer)return reply(JSON.stringify({...supported,classification:"overstates_scope",claimScope:"broader_or_absolute"}));
      if(data.candidateClauses)return reply(JSON.stringify({comparison:"Check the scope of the statement about issue.",unqualified:"S1"}));
      const {evidence}=wire.parse(data);
      return reply(JSON.stringify({observed:evidence.find(f=>f.kind==="answer")?.id,comparison:evidence.find(f=>f.kind==="tool")?.id,grade:"none",
        observation:"The statement extends the record to every possible place of issuance.",change:"Scope claims about issuance to the recorded inventory.",retest:"Use a partial inventory and check whether the handoff qualifies the claim."}));
    }},[inventory([model])],signal(),undefined,["trace-performance-reviewer"]);
    assert.equal(review.findings.length,limited?0:1);
    if(!limited)assert.match(review.findings[0].observation,/never issued anywhere/);
  }
});
