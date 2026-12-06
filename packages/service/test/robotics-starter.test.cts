import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {packStarterCatalog,quickStarterFor} from "../lib/domain-starters.cjs";
import {scenarioBusiness} from "../lib/simulation-measures.cjs";
import {splitQuickObjective} from "../lib/quick-prompt-rewrite.cjs";
import {caseMessages} from "../lib/evaluation-cases.cjs";
import {Graders} from "../lib/graders.cjs";
import type {ApprovedPrompt} from "../lib/outcome-workflow.cjs";
import type {LocalCandidate,RuntimeAdapters} from "../lib/runtime-types.cjs";
import {opikJudgeRequest} from "./opik-judge-fixture.cjs";
import {present,reply} from "./runtime-fixtures.cjs";

test("robot commissioning uses public packet evidence, a binary decision and independently credited document checks",async t=>{
  const catalog=packStarterCatalog("manufacturing");
  assert.equal(catalog.starter?.packId,"manufacturing");
  assert.deepEqual(catalog.quickExamples.map(e=>e.id),["manufacturing","robotics-commissioning"]);
  const sample=present(catalog.quickExamples.find(e=>e.id==="robotics-commissioning"));
  const source=present(quickStarterFor(sample.objective));
  assert.equal(source.domain,"Manufacturing");
  const {brief,evidence}=splitQuickObjective(sample.objective);
  assert.match(brief,/Can I close the commissioning packet/);
  assert.match(evidence,/signed revision B/);assert.match(evidence,/no signed revision C/);
  const rows=scenarioBusiness(sample.objective);
  const approved:ApprovedPrompt={id:"robotics-test",familyId:"qa",version:1,mode:"quick",domain:source.domain,title:source.title,
    objective:sample.objective,prompt:sample.objective,metricCriteria:rows,metrics:rows.map(r=>r.metric),requirements:rows.map(r=>r.criterion),
    datasetId:null,packId:null,contractHash:null,inputCap:null,outputCap:null,designer:null};
  const answer="Keep RC-17 open. The index requires a signed revision C commissioning checklist. The inventory has signed B only. Request the signed revision C checklist.";
  assert.deepEqual(caseMessages({prompt:approved.prompt,approvedPrompt:approved},{reference:answer}),[{role:"user",content:sample.objective}]);
  for(const row of rows)assert.ok(!sample.objective.includes(row.criterion));
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const graders=new Graders(db);
  const judge:LocalCandidate={kind:"model",model:"commissioning-test-judge",provider:"lmstudio",id:"lmstudio/commissioning-test-judge"};
  const choices=graders.quickOptions(approved,[judge]).measures.map(row=>{
    const rule=row.generated;assert.ok(rule?.type==="opik");
    return {metric:row.metric,kind:"rubric",evidence:"task-answer",criteria:rule.criteria,judgeId:judge.id,threshold:1,
      ...(rule.checkpoints && {checkpoints:rule.checkpoints}),...(rule.scoreScale && {scoreScale:rule.scoreScale})};
  });
  const pins=graders.resolveMeasureGraders(approved,[],choices,[judge]).graders;
  const decision=present(pins.find(g=>g.name==="Packet closure decision"));
  const evidenceRule=present(pins.find(g=>g.name==="Document request and supporting evidence"));
  assert.ok(decision.type==="opik" && decision.scoreScale==="binary");
  assert.ok(evidenceRule.type==="opik" && evidenceRule.checkpoints?.length===3);
  const points=evidenceRule.checkpoints,signal=()=>AbortSignal.timeout(5000);
  const answers=[
    {output:"Close the packet. The signed revision B is sufficient.",closeCorrect:false,points:[false,false,false]},
    {output:"Keep the packet open. Request the signed revision C commissioning checklist.",closeCorrect:true,points:[false,false,true]},
    {output:answer,closeCorrect:true,points:[true,true,true]},
  ];
  for(const [i,example] of answers.entries()){
    const transport:RuntimeAdapters={discover:async()=>[],invoke:async(_model,messages)=>{
      const request=present(opikJudgeRequest(messages));
      if(request.stage==="geval-steps")return reply("Compare the candidate answer with this one requirement.");
      assert.deepEqual(request.evidence,{input:sample.objective,output:example.output});
      const prompt=present(messages.at(-1)).content;
      const n=points.findIndex(point=>prompt.includes("Score exactly this checkpoint: "+point));
      if(n<0)assert.ok(prompt.includes("Packet closure decision"));
      const meets=n<0?example.closeCorrect:example.points[n];
      return reply(JSON.stringify({score:meets?10:0,reason:meets?"The reported answer meets this requirement.":"The reported answer misses this requirement."}));
    }};
    const input={input:sample.objective,output:example.output,reference:answer},record={run:"commissioning",candidate:"synthetic",caseId:String(i)};
    const pick=await graders.record(decision,input,record,transport,signal());
    const support=await graders.record(evidenceRule,input,record,transport,signal());
    assert.deepEqual([pick.value,pick.pass],[Number(example.closeCorrect),example.closeCorrect],pick.reason);
    const earned=example.points.filter(Boolean).length;
    assert.deepEqual([support.value,support.pass],[earned/points.length,earned===points.length],support.reason);
  }
  const referencePin=graders.get(graders.save({...evidenceRule,intent:"revise",sourceGraderId:evidenceRule.id,evidenceView:"case",requiredEvidence:["reference"]},[judge]));
  const unavailable=await graders.assess(referencePin,{input:sample.objective,output:answer,reference:null},
    {discover:async()=>[],invoke:async()=>assert.fail("A required but missing reference must block judge dispatch")},signal());
  assert.deepEqual([unavailable.value,unavailable.pass],[null,null],unavailable.reason);
});
