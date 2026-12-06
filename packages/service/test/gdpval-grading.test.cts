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
