import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Graders} from "../lib/graders.cjs";
import {gdpvalJudgeSpec} from "../lib/evaluation-cases.cjs";
import type {GdpvalContentRubric} from "../lib/gdpval-grading.cjs";
import type {LocalCandidate,RuntimeAdapters} from "../lib/runtime-types.cjs";
import {opikJudgeRequest} from "./opik-judge-fixture.cjs";
import {present,reply} from "./runtime-fixtures.cjs";

test("published content points survive Opik pinning, partial credit, abstention and threshold decisions",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const graders=new Graders(db);
  const judge:LocalCandidate={kind:"model",id:"lmstudio/source-judge",provider:"lmstudio",model:"source-judge"};
  const spec=gdpvalJudgeSpec(judge);
  const rubric:GdpvalContentRubric={kind:"gdpval-content-v1",revision:"a".repeat(40),taskId:"80537a7b-9e8b-44a5-8369-246c0dcc122f",
    items:[{id:"17dad3bb-bea3-4fc8-9d38-997ac433ee37",criterion:"Explain why a backlog stops release.",points:3},
      {id:"4cc6a0a0-9a98-40fc-bda7-2a10b9120980",criterion:"Identify the observed bottleneck.",points:1}],totalItems:12};
  const input="Review the queue and explain the disposition.";
  for(const [output,expected] of [["backlog and bottleneck",1],["backlog",.75],["unrelated",0]] as const){
    const visited:string[]=[];
    const runtime:RuntimeAdapters={discover:async()=>[],invoke:async(_model,messages)=>{
      const request=present(opikJudgeRequest(messages));
      if(request.stage==="geval-steps")return reply("Compare the single criterion with the submitted response.");
      assert.deepEqual(request.evidence,{input,output});
      const item=present(rubric.items.find(i=>messages.at(-1)?.content.includes("Score exactly this checkpoint: "+i.criterion)));
      visited.push(item.id);
      const met=output.includes(item.points===3?"backlog":"bottleneck");
      return reply(JSON.stringify({score:met?10:0,reason:met?"The answer supplies the requested evidence.":"The requested evidence is missing."}));
    }};
    const grade=await graders.record(spec,{input,output,reference:rubric},{run:"pilot",candidate:"candidate",caseId:output},runtime,AbortSignal.timeout(5000));
    assert.equal(grade.value,expected,grade.reason);
    assert.equal(grade.pass,expected>=spec.threshold);
    assert.deepEqual(visited,rubric.items.map(i=>i.id));
    assert.match(grade.reason,/2 of 12 published criteria/);
    assert.ok(rubric.items.every(i=>grade.reason.includes(i.id)));
  }
  const unavailable:RuntimeAdapters={discover:async()=>[],invoke:()=>assert.fail("bad rubric must be rejected before inference")};
  for(const reference of [undefined,{...rubric,items:[]},{...rubric,items:[rubric.items[0],rubric.items[0]]}]){
    const grade=await graders.assess(spec,{input,output:"candidate",reference},unavailable,AbortSignal.timeout(5000));
    assert.equal(grade.value,null);
    assert.equal(grade.pass,null);
    assert.match(grade.reason,/pinned GDPval task rubric.*Reload its source task/);
  }
});

test("GDPval v2 corrects only an unusable verdict, retains evidence and leaves historical pins intact",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const graders=new Graders(db);
  const judge:LocalCandidate={kind:"model",id:"lmstudio/checkpoint-verdict",provider:"lmstudio",model:"checkpoint-verdict"};
  const spec=gdpvalJudgeSpec(judge);
  assert.equal(spec.version,2);
  const items=[
    {id:"0b407374-ba53-47f1-9027-1dfb5f22eef8",criterion:"Identify the received document.",points:3},
    {id:"4383ae9f-6c07-44b5-be14-292a16fc84c6",criterion:"Explain the timeline.",points:2},
    {id:"4f17b090-56c5-4bd1-975a-689bbdf57055",criterion:"Describe the release decision.",points:1},
  ];
  const reference:GdpvalContentRubric={kind:"gdpval-content-v1",revision:"f".repeat(40),taskId:"1e6efab9-8da4-40ba-b333-503cb33a6bd8",items,totalItems:3};
  const evidence={input:"Review the delivery.",output:"Signed document received; hold for three months.",reference};
  for(const scenario of ["corrected","still-invalid","provider-error","legacy"] as const){
    const selected=scenario==="legacy"?{...spec,version:1}:spec;
    const calls:number[]=[];
    const transport:RuntimeAdapters={discover:async()=>[],invoke:async(model,messages,options)=>{
      assert.equal(model.id,judge.id,"only the judge may receive a submission");
      const request=present(opikJudgeRequest(messages));
      if(request.stage==="geval-steps")return reply("Inspect the requested item.");
      assert.deepEqual(request.evidence,{input:evidence.input,output:evidence.output});
      const properties=options.structured?.properties;
      assert.ok(properties && typeof properties==="object" && "score" in properties && properties.score && typeof properties.score==="object");
      assert.deepEqual("enum" in properties.score?properties.score.enum:undefined,scenario==="legacy"?undefined:[0,10]);
      const i=items.findIndex(item=>messages.at(-1)?.content.includes("Score exactly this checkpoint: "+item.criterion));
      assert.notEqual(i,-1);
      calls.push(i);
      if(i===1 && scenario==="provider-error")throw Error("private provider text");
      const score=i===0?10:i===1 && (scenario!=="corrected" || calls.filter(n=>n===1).length===1)?1:0;
      return reply(JSON.stringify({score,reason:"Checked the submitted text."}));
    }};
    const grade=await graders.record(selected,evidence,{run:"receipt-tests",caseId:scenario,candidate:"saved-agent",source:"saved-output"},transport,AbortSignal.timeout(5000));
    const saved=present(graders.recorded("receipt-tests").find(a=>a.caseId===scenario));
    assert.equal(saved.source,"saved-output");assert.deepEqual(saved.gdpvalCheckpoints,grade.gdpvalCheckpoints);
    if(scenario==="legacy"){
      assert.deepEqual(calls,[0,1]);assert.equal(saved.gdpvalCheckpoints,undefined);assert.equal(saved.value,null);
      continue;
    }
    const receipts=present(saved.gdpvalCheckpoints);
    assert.deepEqual(receipts.map(r=>r.itemId),items.slice(0,receipts.length).map(item=>item.id));
    assert.deepEqual(calls,scenario==="provider-error"?[0,1]:[0,1,1,2]);
    assert.deepEqual(receipts.map(r=>r.verdictAttempts),scenario==="provider-error"?[1,1]:[1,2,1]);
    assert.deepEqual(receipts.map(r=>r.earnedPoints),scenario==="corrected"?[3,0,0]:scenario==="provider-error"?[3,null]:[3,null,0]);
    assert.equal(saved.value,scenario==="corrected"?.5:null);
    assert.equal(saved.pass,scenario==="corrected"?false:null);
    assert.ok(!JSON.stringify(saved).includes("private provider text"));
  }
});
