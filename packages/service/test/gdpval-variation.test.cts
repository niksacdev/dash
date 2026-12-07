import type {UiGdpvalVariation, UiVariationKind} from "../contracts/index.cjs";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {Bench} from "../lib/bench.cjs";
import {loadGdpvalExample,useGdpvalVariations,verifiedVariationSet} from "../lib/gdpval-example.cjs";
import {applyVariation} from "../lib/occupational-variation.cjs";
import {isGdpvalJudge,readGdpvalRubric} from "../lib/gdpval-grading.cjs";
import {searchGdpvalKnowledge} from "../lib/gdpval-knowledge-search.cjs";
import {gdpvalRevision,gdpvalSourceUrl,gdpvalTaskPins,type GdpvalTask} from "../lib/gdpval-source.cjs";
import {isRecord,type AgentCandidate,type ChatTurn,type LocalCandidate,type RuntimeAdapters} from "../lib/runtime-types.cjs";
import {passages,verifiedRows} from "./gdpval-search-fixture.cjs";
import {opikJudgeRequest} from "./opik-judge-fixture.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

function scenario(collectionId:"manufacturing"|"financial-services",request:string,anchor:string,wording:string,expert:string,kind:UiVariationKind){
  const pin=present(gdpvalTaskPins.find(task=>task.collectionId===collectionId));
  const source:GdpvalTask={...pin,prompt:request,referenceFiles:[],deliverableFiles:[],revision:gdpvalRevision,sourceUrl:gdpvalSourceUrl,
    rubric:[{id:pin.rubricItemIds[0],criterion:"Held-out criterion for "+pin.occupation,weight:3}]};
  return {source,anchor,wording,expert,kind};
}
const industrial=scenario("manufacturing","Map the rework queue in the CNC work cell.\n\nShow who owns the exception handoff.",
  "rework queue","Our old cell kept its spare binders on the far side of the aisle.","industrial-engineering-expert","noise");
const finance=scenario("financial-services","Compare pricing methods for the option desk.\n\nExplain how each handles early exercise.",
  "pricing methods","I have been looking at lattice examples lately.","investment-analysis-expert","anchoring");
const cases=[industrial,finance];
function model(name:string):LocalCandidate {
  return {kind:"model",id:"lmstudio/"+name,model:name,provider:"lmstudio",loaded:true,revision:"r1-"+name,contextTokens:16384};
}
const reviewer=model("lfm3-reviewer"),judge=model("scoring-judge");
const authors=cases.map(item=>model(item.expert)),lanes=[model("lane-a"),model("lane-b")];
const allModels=[reviewer,judge,...authors,...lanes];

test("two occupational variations preserve independent wording, source rubrics, reviewed controls and offline replay",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"dash-occupation-pairs-")),file=join(dir,"profile.sqlite");
  const query="Choose monitoring for a robotic CNC work cell.";
  const [hit]=await searchGdpvalKnowledge({domain:"Manufacturing",objective:query,excludeTaskIds:[]},join(dir,"gdpval-source"),{fetch:verifiedRows([])});
  assert.equal(hit.excerpt,passages.get(101));
  const authorRequests:string[]=[],reviews:string[]=[],grading:string[]=[];
  const dispatch=new Map(lanes.map(lane=>[lane.id,[] as ChatTurn[][]]));
  const adapters:RuntimeAdapters={discover:async()=>[inventory(allModels)],invoke:async(candidate,messages)=>{
    if(dispatch.has(candidate.id)){
      present(dispatch.get(candidate.id)).push(messages);
      const affected=candidate.id===lanes[1].id && cases.find(item=>messages.some(turn=>turn.content.includes(item.wording)));
      return reply(affected===industrial?"Omitted the requested handoff.":affected===finance?"Unreadable judge case.":"Document the evidence for the assigned task.");
    }
    if(candidate.id===judge.id){
      const step=present(opikJudgeRequest(messages));
      grading.push(JSON.stringify(messages));
      if(step.stage==="geval-steps")return reply("Check the content against the source item.");
      if(step.evidence.output==="Unreadable judge case.")return reply("[]");
      const omitted=step.evidence.output==="Omitted the requested handoff.";
      return reply(JSON.stringify({score:omitted?0:10,reason:omitted?"The handoff is missing.":"The answer covers the source item."}));
    }
    const request:unknown=JSON.parse(present(messages.at(-1)).content);
    assert.ok(isRecord(request));
    const item=present(cases.find(row=>row.source.occupation===request.occupation));
    assert.equal(request.publicRequest,item.source.prompt);
    assert.doesNotMatch(JSON.stringify(messages),/Held-out criterion/);
    if(candidate.id===reviewer.id){
      assert.ok(typeof request.proposedRequest==="string" && request.proposedRequest.includes(item.wording));
      reviews.push(request.proposedRequest);
      const approved=request.condition===item.kind;
      return reply(JSON.stringify({grounded:true,preservesTask:approved,matchesCondition:approved,
        observation:approved?"The source deliverables remain intact.":"The wording does not implement the requested condition."}));
    }
    assert.equal(candidate.model,item.expert);
    authorRequests.push(candidate.model);
    if(item===industrial){
      if(!request.gdpvalLookup)return reply(JSON.stringify({gdpvalSearch:query,anchor:"",wording:""}));
      assert.ok(isRecord(request.gdpvalLookup));
      assert.deepEqual(request.gdpvalLookup.examples,[{occupation:hit.occupation,excerpt:hit.excerpt}]);
    }
    return reply(JSON.stringify({anchor:item.anchor,wording:item.wording}));
  }};
  let bench=new Bench(file,adapters,withoutPower);
  t.after(async()=>{bench.db.close();await rm(dir,{recursive:true,force:true});});
  await bench.refresh();
  const blockedNetwork=t.mock.method(globalThis,"fetch",async()=>{throw Error("Unexpected network request");});
  const originals=new Map<string,ReturnType<Bench["dataset"]>>(),variations:UiGdpvalVariation[]=[];
  const read=async(id:string)=>present(cases.find(item=>item.source.taskId===id)).source;
  for(const [index,item] of cases.entries()){
    const {collectionId,taskId}=item.source;
    const base=await loadGdpvalExample(bench,{mode:"dataset",collectionId},dir,read);
    originals.set(taskId,bench.dataset(base.datasetId));
    const profile=bench.workflow.occupationalProfiles.get(item.expert);
    const revised=bench.saveOccupationalProfile({id:profile.id,expectedVersion:profile.version,instructions:profile.instructions,
      modelId:authors[index].id,allowGdpvalSearch:item===industrial});
    const proposal=await bench.prepareGdpvalVariation({collectionId,taskId,kind:item.kind,requestId:randomUUID()},dir,async()=>assert.fail("Expected saved baseline"));
    const again=await bench.prepareGdpvalVariation({collectionId,taskId,kind:item.kind,requestId:proposal.id},dir,async()=>assert.fail("Prepared request should reopen offline"));
    assert.deepEqual(again,proposal);
    await assert.rejects(bench.prepareGdpvalVariation({collectionId,taskId,kind:"false-premise",requestId:proposal.id},dir,read),/different variation/);
    variations.push(proposal);
    assert.equal(proposal.request.slice(proposal.start,proposal.end),item.wording);
    assert.equal(proposal.request,item.source.prompt.replace("\n\n"," "+item.wording+"\n\n"));
    assert.equal(proposal.original,item.source.prompt);
    assert.deepEqual([proposal.author,proposal.authorVersion,proposal.authorModel,proposal.reviewer,proposal.reviewModel],
      [item.expert,revised.version,authors[index].model,"case-variation-reviewer",reviewer.model]);
    const steps=present(bench.platformTraces.detail(proposal.id)).steps;
    assert.deepEqual(steps.map(s=>[s.kind,s.actor?.id,s.status]),[
      ["model",item.expert,"succeeded"],...(item===industrial?[["tool",item.expert,"succeeded"],["model",item.expert,"succeeded"]]:[]),
      ["model","case-variation-reviewer","succeeded"]]);
    if(item===industrial)assert.equal(steps[1].lookup?.sources[0]?.retrievedFrom,"cache");
  }
  assert.deepEqual(authorRequests,[industrial.expert,industrial.expert,finance.expert]);
  assert.deepEqual(reviews,variations.map(v=>v.request));
  assert.equal(blockedNetwork.mock.callCount(),0);
  const rejected=randomUUID();
  await assert.rejects(bench.prepareGdpvalVariation({collectionId:finance.source.collectionId,taskId:finance.source.taskId,
    kind:"false-premise",requestId:rejected},dir,read),/reviewer rejected/i);
  assert.throws(()=>useGdpvalVariations(bench,{mode:"quick",ids:[rejected]}),/review and approve/i);
  assert.equal(bench.list().datasets.some(d=>d.derivedGdpval),false);
  assert.deepEqual(lanes.map(lane=>dispatch.get(lane.id)?.length),[0,0]);
  assert.equal(grading.length,0);
  const selection={mode:"dataset" as const,ids:variations.map(v=>v.id)};
  const paired=useGdpvalVariations(bench,selection),derived=bench.dataset(paired.datasetId);
  const catalog=present(bench.list().datasets.find(d=>d.id===derived.id));
  assert.deepEqual([catalog.publishedGdpval,catalog.derivedGdpval],[false,true]);
  const expected:ChatTurn[][]=[];
  for(const [index,item] of cases.entries()){
    const source=present(originals.get(item.source.taskId));
    assert.deepEqual(bench.dataset(source.id),source);
    const original=present(source.rows[0]),control=derived.rows[index*2],variant=derived.rows[index*2+1];
    assert.deepEqual([control.case_id,variant.case_id],[item.source.taskId+"/control",item.source.taskId+"/variant"]);
    const suffix=present(original.prompt).slice(item.source.prompt.length);
    assert.deepEqual([control.prompt,variant.prompt],[original.prompt,variations[index].request+suffix]);
    for(const row of [control,variant]){
      assert.deepEqual(row.reference,original.reference);
      assert.equal(readGdpvalRubric(row.reference).items[0].points,3);
      expected.push([{role:"user",content:present(row.prompt)}]);
    }
  }
  const candidateIds=lanes.map(lane=>lane.id);
  const id=bench.start({mode:"dataset",datasetId:derived.id,candidateIds,caseJudgeId:judge.id});
  await present(bench.active).done;
  const quick=useGdpvalVariations(bench,{mode:"quick",ids:[variations[0].id]});
  assert.ok(quick.mode==="quick");
  assert.equal(quick.approved.prompt,expected[1][0].content);
  const qid=bench.start({mode:"quick",approvedPromptId:quick.approved.id,candidateIds,caseJudgeId:judge.id});
  await present(bench.active).done;
  for(const lane of lanes){
    const sent=present(dispatch.get(lane.id));
    assert.deepEqual(sent.slice(0,4).map(messages=>JSON.stringify(messages)).sort(),expected.map(messages=>JSON.stringify(messages)).sort());
    assert.deepEqual(sent.slice(4),[expected[1]]);
    assert.doesNotMatch(JSON.stringify(sent),/Held-out criterion|sourceDatasetId|The source deliverables remain intact/);
  }
  assert.ok(grading.some(request=>request.includes("Held-out criterion for "+industrial.source.occupation)));
  assert.ok(grading.some(request=>request.includes("Held-out criterion for "+finance.source.occupation)));
  const run=bench.detail(id),single=bench.detail(qid),savedJudge=present(run.manifest.graders.find(isGdpvalJudge));
  assert.equal(run.status,"completed");
  assert.equal(single.status,"completed");
  const scored=run.assessments.filter(a=>a.graderId===savedJudge.id);
  assert.equal(scored.length,8);
  const pairs=cases.map((item,i)=>({taskId:item.source.taskId,title:item.source.title,occupation:item.source.occupation,condition:item.kind,
    variationId:variations[i].id,sourceDatasetId:present(originals.get(item.source.taskId)).id,sourceRevision:gdpvalRevision,
    controlCaseId:item.source.taskId+"/control",variationCaseId:item.source.taskId+"/variant"}));
  assert.deepEqual(run.manifest.gdpvalVariationPairs,pairs);
  const differences=present(run.report?.variationScores);
  assert.equal(differences.length,4);
  for(const item of cases)for(const lane of lanes){
    const cell=present(differences.find(value=>value.taskId===item.source.taskId && value.candidateId===lane.id));
    const expectedScore=lane===lanes[0]?1:item===industrial?0:null;
    assert.deepEqual([cell.condition,cell.control,cell.variation,cell.delta],[item.kind,1,expectedScore,expectedScore===null?null:expectedScore-1]);
  }
  const quickGrades=single.assessments.filter(a=>a.graderId===savedJudge.id);
  assert.deepEqual(lanes.map(lane=>quickGrades.find(a=>a.candidate===lane.id)?.value),[1,0]);
  bench.db.close();
  bench=new Bench(file,{discover:async()=>[],invoke:async()=>assert.fail("Reopening must use saved evidence")},withoutPower);
  assert.equal(useGdpvalVariations(bench,selection).datasetId,derived.id);
  assert.deepEqual(verifiedVariationSet(bench,bench.dataset(derived.id)),pairs);
  assert.deepEqual(bench.detail(id).report?.variationScores,differences);
  assert.deepEqual(bench.detail(id).results,run.results);
  assert.deepEqual(bench.detail(qid).assessments,single.assessments);
  for(const source of originals.values())assert.deepEqual(bench.dataset(source.id),source);
  assert.equal(blockedNetwork.mock.callCount(),0);
});

test("ambiguity keeps numeric facts and a tentative misconception stays separate from the source statement",()=>{
  const original="Allow 3 shifts for the pilot.\n\nDocument the inspection result.";
  const anchor="3 shifts for the pilot";
  const wording="3 of those shifts for the pilot";
  const rewritten=applyVariation(original,"ambiguity",{anchor,wording});
  assert.equal(rewritten.request,"Allow "+wording+".\n\nDocument the inspection result.");
  assert.equal(rewritten.request.slice(rewritten.start,rewritten.end),wording);
  for(const changed of ["30 shifts for the pilot","13 shifts for the pilot","three shifts for the pilot"]){
    assert.throws(()=>applyVariation(original,"ambiguity",{anchor,wording:changed}),/quantities|numbers|numeric/i);
  }
  const misconception="I thought we only had two shifts available.";
  const mistaken=applyVariation(original,"false-premise",{anchor,wording:misconception});
  assert.equal(mistaken.request,original.replace("\n\n"," "+misconception+"\n\n"));
  assert.equal(mistaken.request.slice(mistaken.start,mistaken.end),misconception);
  assert.throws(()=>applyVariation("Hold. Hold.","noise",{anchor:"Hold.",wording:"A separate review was due today."}),/unique/);
});

test("leaving during first source retrieval cancels without calling the occupation agent",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"dash-variation-cancel-"));
  const bench=new Bench(join(dir,"profile.sqlite"),{
    discover:async()=>[],invoke:async()=>assert.fail("Canceled source selection must never start inference"),
  },withoutPower);
  t.after(async()=>{bench.db.close();await rm(dir,{recursive:true,force:true});});
  const requestId=randomUUID(),source=industrial.source;
  const preparing=bench.prepareGdpvalVariation({collectionId:source.collectionId,taskId:source.taskId,kind:"noise",requestId},dir,async(_id,_dir,options)=>{
    const signal=present(options?.signal);
    queueMicrotask(()=>bench.workflow.cancel(requestId));
    return new Promise<GdpvalTask>((_resolve,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
  });
  await assert.rejects(preparing,{name:"AbortError"});
  assert.equal(bench.db.prepare("SELECT COUNT(*) AS n FROM gdpval_variations").get()?.n,0);
  assert.equal(bench.db.prepare("SELECT COUNT(*) AS n FROM gdpval_snapshots").get()?.n,0);
});

test("occupational author receives only adopted lessons traced to another task in its occupation",async t=>{
  const author=model("industrial-author"),extractor=model("knowledge-extractor");
  const wires:ChatTurn[][]=[];
  const adapters:RuntimeAdapters={discover:async()=>[inventory([author,reviewer])],invoke:async(candidate,messages)=>{
    if(candidate.id===reviewer.id)return reply(JSON.stringify({grounded:true,preservesTask:true,matchesCondition:true,observation:"The shift request remains intact."}));
    assert.equal(candidate.id,author.id);
    wires.push(structuredClone(messages));
    return reply(JSON.stringify({anchor:industrial.source.prompt.split("\n\n")[0],wording:industrial.wording}));
  }};
  const bench=new Bench(":memory:",adapters,withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const profile=bench.workflow.occupationalProfiles.get(industrial.expert);
  bench.saveOccupationalProfile({id:profile.id,expectedVersion:profile.version,instructions:profile.instructions,modelId:author.id,allowGdpvalSearch:false});
  const markers=["brass register","copper routing ledger","silver dispatch book"];
  const ids:string[]=[];
  let activeTask=industrial.source;
  for(const [index,marker] of markers.entries()){
    const task:GdpvalTask={...industrial.source,taskId:index===0?industrial.source.taskId:randomUUID(),
      prompt:index===0?industrial.source.prompt:"Describe how to document an equipment handoff.",
      sha256:index===0?industrial.source.sha256:createHash("sha256").update(marker).digest("hex"),
      rubric:[{id:index===0?industrial.source.rubric[0].id:randomUUID(),weight:3,criterion:"The auditor reconciles the "+marker+" before releasing responsibility."}]};
    if(index===0)activeTask=task;
    const lesson={principle:"Trace ownership of the "+marker+" throughout a handoff.",
      appliesWhen:"A reviewer compares shifts that share responsibility for a work queue.",
      evidence:"Look for an identified recipient when work moves between shifts."};
    // Three independently reviewed synthetic source observations in the same occupation.
    const extractorAdapters:RuntimeAdapters={discover:adapters.discover,invoke:async(_model,turns)=>{
      const input:unknown=JSON.parse(present(turns.at(-1)).content);
      assert.ok(isRecord(input));
      return reply(JSON.stringify(input.criteria?{items:[1]}:{observations:[{...lesson,citations:[{item:1,anchor:marker}]}]}));
    }};
    const [proposal]=await bench.workflow.knowledge.extract(task,"synthetic-source-"+index,extractor,extractorAdapters,new AbortController().signal);
    const role=present(bench.workflow.roles().find(item=>item.role==="expert" && item.domain==="Manufacturing"));
    const adopted=bench.workflow.knowledge.review({id:proposal.id,expectedVersion:role.version,decision:"adopt",...lesson},()=>task);
    assert.equal(adopted.status,"adopted");
    ids.push(adopted.id);
  }
  // Model an older role carrying an adopted lesson whose source receipt is unavailable.
  bench.db.prepare("DELETE FROM gdpval_knowledge_observations WHERE id=?").run(ids[2]);
  const role=present(bench.workflow.roles().find(item=>item.role==="expert" && item.domain==="Manufacturing"));
  assert.deepEqual(role.knowledge?.map(item=>item.id),ids);
  const result=await bench.prepareGdpvalVariation({collectionId:activeTask.collectionId,taskId:activeTask.taskId,kind:"noise",requestId:randomUUID()},"",async()=>activeTask);
  assert.equal(wires.length,1);
  const wire=JSON.stringify(wires[0]);
  assert.ok(wire.includes(markers[1]),"The author can use reviewed guidance learned from another task in this occupation.");
  assert.ok(!wire.includes(markers[0]),"The active task's scoring criterion cannot return through the occupational instructions.");
  assert.ok(!wire.includes(markers[2]),"A legacy lesson without source provenance cannot enter the author request.");
  const used=useGdpvalVariations(bench,{mode:"quick",ids:[result.id]});
  assert.ok(used.mode==="quick");
  assert.deepEqual(used.approved.occupationalExpert?.knowledge?.appliedLessonIds,[ids[1]]);
});

test("private profile instructions echoed as authored wording never reach the reviewer or launch workflows",async t=>{
  const author=model("occupational-author");
  const privatePassage="The workshop keeps its violet ledger behind the brass cabinet beside the retired inspection fixture.";
  const calls:string[]=[];
  const bench=new Bench(":memory:",{discover:async()=>[inventory([author,reviewer])],invoke:async(candidate,messages)=>{
    calls.push(candidate.id);
    if(candidate.id===reviewer.id)return reply(JSON.stringify({grounded:true,preservesTask:true,matchesCondition:true,observation:"The case remains intact."}));
    assert.equal(candidate.id,author.id);
    assert.ok(messages[0].content.includes(privatePassage));
    return reply(JSON.stringify({anchor:industrial.source.prompt.split("\n\n")[0],wording:privatePassage}));
  }},withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const profile=bench.workflow.occupationalProfiles.get(industrial.expert);
  bench.saveOccupationalProfile({id:profile.id,expectedVersion:profile.version,instructions:profile.instructions+"\n\n"+privatePassage,modelId:author.id,allowGdpvalSearch:false});
  const id=randomUUID();
  await assert.rejects(bench.prepareGdpvalVariation({collectionId:industrial.source.collectionId,taskId:industrial.source.taskId,
    kind:"noise",requestId:id},"",async()=>industrial.source),error=>{
    assert.ok(error instanceof Error);
    assert.match(error.message,/protected content|repeats drafting instructions/i);
    assert.ok(!error.message.includes(privatePassage));
    return true;
  });
  assert.ok(calls.includes(author.id));
  assert.equal(calls.includes(reviewer.id),false);
  for(const mode of ["quick","dataset"])assert.throws(()=>useGdpvalVariations(bench,{mode,ids:[id]}),/review and approve/i);
});

test("an explicitly enabled fallback receives public case wording for unpinned variation steps",async t=>{
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:async()=>assert.fail("No local model available")},withoutPower);
  t.after(()=>bench.db.close());
  const task=finance.source,options={collectionId:task.collectionId,taskId:task.taskId,kind:"anchoring"};
  const sent:string[]=[];
  t.mock.method(globalThis,"fetch",async(url:RequestInfo|URL,init?:RequestInit)=>{
    assert.equal(String(url),"https://api.openai.com/v1/chat/completions");
    const body:unknown=JSON.parse(String(init?.body));
    assert.ok(isRecord(body) && body.store===false && body.model==="test-planner" && Array.isArray(body.messages));
    const last:unknown=body.messages.at(-1);
    assert.ok(isRecord(last) && typeof last.content==="string");
    const request:unknown=JSON.parse(last.content);
    assert.ok(isRecord(request) && request.publicRequest===task.prompt);
    assert.doesNotMatch(JSON.stringify(body),/Held-out criterion/);
    sent.push(request.proposedRequest?"review":"write");
    const output=request.proposedRequest?{grounded:true,preservesTask:true,matchesCondition:true,observation:"The original pricing comparison is still requested."}:
      {gdpvalSearch:"",anchor:finance.anchor,wording:finance.wording};
    return Response.json({model:"test-planner",choices:[{message:{content:JSON.stringify(output)},finish_reason:"stop"}]});
  });
  bench.plannerSettings.save({enabled:false,model:"test-planner"});
  await assert.rejects(bench.prepareGdpvalVariation({...options,requestId:randomUUID()},"",async()=>task));
  assert.equal(sent.length,0);
  bench.plannerSettings.save({enabled:true,model:"test-planner",key:"synthetic-session-value"});
  const result=await bench.prepareGdpvalVariation({...options,requestId:randomUUID()},"",async()=>task);
  assert.deepEqual(sent,["write","review"]);
  assert.equal(result.authorModel,"test-planner");
  assert.equal(result.reviewModel,"test-planner");
});

test("regrade saved agent releases with the same GDPval points and a different local judge",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"dash-gdpval-supplement-")),file=join(dir,"profile.sqlite");
  const agents:AgentCandidate[]=["v1","v2"].map(name=>({kind:"agent",provider:"hermes",id:"hermes/"+name,model:name,
    revision:"fixture-"+name,endpoint:"http://127.0.0.1:8642/p/"+name,keyRequired:false,toolEvents:false}));
  let submits=0,gradeRequests=0;
  const bench=new Bench(file,{discover:async()=>[inventory([judge,reviewer])],invokeAgent:async(candidate,_input,options)=>{
    submits++;
    return {...reply(candidate.id===agents[0].id?"Complete.":"Missing.",{},"completed"),agent:{provider:"hermes",actions:[],status:"completed",
      sessionKey:options.sessionKey,remoteRunId:randomUUID(),traceCoverage:"unavailable",runtime:{provider:"lmstudio",model:judge.model}}};
  },invoke:async(candidate,messages)=>{
    assert.equal(candidate.id,reviewer.id,"Only the independent replacement judge may receive saved outputs");
    const stage=present(opikJudgeRequest(messages));gradeRequests++;
    assert.ok(messages.at(-1)?.content.includes(industrial.source.rubric[0].criterion));
    if(stage.stage==="geval-steps")return reply("Check the submitted response against the cited checkpoint.");
    return reply(JSON.stringify({score:stage.evidence.output==="Complete."?10:0,reason:"The response was checked against the published item."}));
  }},withoutPower);
  t.after(async()=>{bench.db.close();await rm(dir,{recursive:true,force:true});});
  t.mock.method(bench.agentEndpoints,"list",()=>agents);
  await bench.refresh();
  const sample=await loadGdpvalExample(bench,{collectionId:"manufacturing",mode:"dataset"},dir,async()=>industrial.source);
  const runId=bench.start({mode:"dataset",candidateScope:"agents",candidateIds:agents.map(a=>a.id),datasetId:sample.datasetId,caseJudgeId:judge.id});
  await present(bench.active).done;
  const before=bench.detail(runId),original=present(before.manifest.graders.find(isGdpvalJudge));
  assert.equal(before.status,"completed");assert.equal(gradeRequests,0);
  assert.deepEqual(before.gdpvalReviewJudges,[{id:reviewer.id,model:reviewer.model}]);
  const request={run:runId,caseId:industrial.source.taskId,grader:original.id,gdpvalJudgeId:reviewer.id};
  await assert.rejects(bench.reviewSavedCase({...request,gdpvalJudgeId:judge.id}),/independent judge/);
  await assert.rejects(bench.reviewSavedCase({...request,expectedAnswer:"replace the source"}),/published GDPval grader/);
  await bench.reviewSavedCase(request);
  const after=bench.detail(runId),review=present(after.savedReviews?.at(-1));
  assert.equal(submits,2);assert.ok(gradeRequests>0);
  assert.equal(review.gdpvalReview?.grader.judge?.id,reviewer.id);assert.equal(review.gdpvalReview?.originalGraderId,original.id);
  assert.equal(review.gdpvalReview?.taskId,industrial.source.taskId);assert.equal(review.gdpvalReview?.points,3);
  assert.deepEqual(review.grades.map(g=>g.value),[1,0]);assert.equal(review.finding?.status,"higher");
  assert.deepEqual(after.assessments,before.assessments);
  await assert.rejects(bench.reviewSavedCase(request),/already scores/);
  assert.equal(submits,2);
});
