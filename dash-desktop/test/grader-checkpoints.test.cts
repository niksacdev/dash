import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Graders,decodeGraderSpec} from "../lib/graders.cjs";
import {domainStarters} from "../lib/domain-starters.cjs";
import type {ApprovedPrompt} from "../lib/outcome-workflow.cjs";
import type {LocalCandidate,RuntimeAdapters} from "../lib/runtime-types.cjs";
import {opikJudgeRequest} from "./opik-judge-fixture.cjs";
import {present,reply} from "./runtime-fixtures.cjs";

const judge:LocalCandidate={kind:"model",id:"lmstudio/checkpoint-judge",provider:"lmstudio",model:"test-judge"};
const checkpoints=["Identify the controlling revision.","Report the lower limit.","Report the upper limit.","Identify the recorded reading."];
const def={type:"opik",name:"Measurement and drawing",category:"Approved measure",industry:"Manufacturing",criteria:"Use the active drawing and inspection record.",
  threshold:1,judgeId:judge.id,evidenceView:"task-answer",checkpoints};
const task="Active drawing B permits 9.97 to 10.03 mm. Reading 10.04 mm.";
const hidden="HIDDEN-REFERENCE";
const signal=()=>AbortSignal.timeout(5000);

test("the approved measurement checkpoints pin and score independently of the threshold and receiving decision",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const library=new Graders(db);
  const source=present(domainStarters.find(s=>s.packId==="manufacturing"));
  const criteria=source.simulationChecks;
  const approved:ApprovedPrompt={id:"original",familyId:"synthetic",version:1,mode:"quick",domain:source.domain,title:source.title,
    objective:source.quickObjective,metrics:criteria.map(row=>row.metric),requirements:criteria.map(row=>row.criterion),prompt:source.quickObjective,
    metricCriteria:criteria.map(({metric,criterion})=>({metric,criterion})),datasetId:null,packId:null,contractHash:null,inputCap:null,outputCap:null,designer:null};
  const measurement=present(library.quickOptions(approved,[judge]).measures.find(r=>r.metric==="Measurement and controlling revision")).generated;
  assert.ok(measurement?.type==="opik" && measurement.checkpoints);
  const choice={metric:measurement.name,kind:"rubric",judgeId:judge.id,criteria:measurement.criteria,threshold:1,evidence:"task-answer"};
  const skips=criteria.filter(r=>r.metric!==measurement.name).map(row=>({metric:row.metric,kind:"skip"}));
  const pin=library.resolveMeasureGraders(approved,[],[...skips,{...choice,checkpoints:measurement.checkpoints}],[judge]).graders[0];
  assert.ok(pin.type==="opik");assert.deepEqual(pin.checkpoints,measurement.checkpoints);
  const legacy=library.resolveMeasureGraders(approved,[],[...skips,choice],[judge]).graders[0];
  assert.ok(legacy.type==="opik");assert.equal(legacy.checkpoints,undefined);assert.notEqual(legacy.id,pin.id);
  const facts=["drawing B","lower limit 9.97 mm","upper limit 10.03 mm","reading 10.04 mm"];
  const examples=[
    {output:"drawing B; neither the limits nor the reading are recorded.",expected:.25},
    {output:facts.join(", "),expected:1},
    {output:"drawing A; accept within the superseded limit.",expected:0},
  ];
  for(const [index,example] of examples.entries()){
    const visited:number[]=[];
    const transport:RuntimeAdapters={discover:async()=>[],invoke:async(_model,messages)=>{
      const request=present(opikJudgeRequest(messages)),prompt=present(messages.at(-1)).content;
      assert.ok(!prompt.includes(hidden));
      if(request.stage==="geval-steps")return reply("Compare the checkpoint with the evidence in the candidate output.");
      assert.deepEqual(request.evidence,{input:task,output:example.output});
      const number=present(pin.checkpoints).findIndex(point=>prompt.includes("Score exactly this checkpoint: "+point));
      assert.ok(number>=0);visited.push(number);
      const met=example.output.includes(facts[number]);
      return reply(JSON.stringify({score:met?10:0,reason:met?"The answer states "+facts[number]+".":"The required fact is missing or incorrect."}));
    }};
    const grade=await library.record(pin,{input:task,output:example.output,reference:hidden},{run:"run",candidate:"candidate",caseId:String(index)},transport,signal());
    assert.deepEqual(visited,[0,1,2,3]);
    assert.deepEqual([grade.value,grade.pass],[example.expected,example.expected===1],grade.reason);
    assert.match(grade.reason,new RegExp("^"+example.expected*4+" of 4 checkpoints met"));
    assert.equal(grade.reason.split("\n").length,5);
    const receipt=library.recorded("run").find(item=>item.caseId===String(index));
    assert.deepEqual([receipt?.graderId,receipt?.value],[pin.id,example.expected]);
    assert.equal(receipt?.reason,grade.reason);
  }
});

test("checkpoint grading withholds incomplete assessments, validates the policy and preserves immutable revisions",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const lib=new Graders(db);
  const pin=lib.get(lib.save(def,[judge]));
  const unchanged=lib.save({intent:"revise",sourceGraderId:pin.id},[judge]);
  assert.equal(unchanged,pin.id);
  assert.throws(()=>lib.save({...def,scoreScale:"binary"},[judge]),/partial-credit/);
  assert.throws(()=>lib.save({...def,checkpoints:[" Only fact ","only   FACT"]},[judge]),/distinct/);
  assert.throws(()=>lib.save({...def,checkpoints:[...checkpoints,...checkpoints]},[judge]),/two to six/);
  assert.throws(()=>lib.save({...def,type:"contains"},[judge]),/Opik/);
  assert.throws(()=>decodeGraderSpec({...pin,scoreScale:"binary"}));
  const changed=lib.get(lib.save({intent:"revise",sourceGraderId:pin.id,checkpoints:checkpoints.slice(0,2)},[judge]));
  assert.notEqual(changed.id,pin.id);assert.equal(changed.version,pin.version+1);
  assert.ok(pin.type==="opik");assert.equal(pin.checkpoints?.length,4);
  const cleared=lib.get(lib.save({intent:"revise",sourceGraderId:changed.id,checkpoints:[]},[judge]));
  assert.ok(cleared.type==="opik");assert.equal(cleared.checkpoints,undefined);

  const evidence={input:task,output:"drawing B only",reference:null};
  const withReference=lib.get(lib.save({...def,evidenceView:"case",requiredEvidence:["reference"]},[judge]));
  const noCalls:RuntimeAdapters={discover:async()=>[],invoke:async()=>assert.fail("Missing required evidence must block judge inference")};
  const missing=await lib.assess(withReference,evidence,noCalls,signal());
  assert.deepEqual([missing.value,missing.pass],[null,null]);
  assert.match(missing.reason,/expected answer/i);
  for(const condition of ["off-anchor","cancel","truncation"]){
    let scores=0;
    const controller=new AbortController();
    const transport:RuntimeAdapters={discover:async()=>[],invoke:async(_model,messages)=>{
      const request=present(opikJudgeRequest(messages));
      if(request.stage==="geval-steps")return reply("Check this one requirement.");
      scores++;
      if(scores===1)return reply('{"score":10,"reason":"Matched."}');
      if(condition==="cancel")controller.abort();
      return reply('{"score":5,"reason":"Incomplete."}',{},condition==="truncation"?"length":"stop");
    }};
    const grade=await lib.assess(pin,evidence,transport,controller.signal);
    assert.deepEqual([grade.value,grade.pass,scores],[null,null,2],grade.reason);
    assert.match(grade.reason,condition==="off-anchor"?/checkpoint judge/:condition==="cancel"?/canceled/:/truncated/);
  }
});
