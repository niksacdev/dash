import assert from "node:assert/strict";
import { test } from "node:test";
import { assessTrial, datasetRows, reportTrials, schedule, type Question } from "./position-study.ts";
import type { PiObservation } from "./agent.ts";
import { publicEvent } from "./owner-projection.ts";

const q: Question = {id:"signed-revision",prompt:"Which revision is signed?",expectedTool:"lookup_signed_inventory",expectedRevision:"B"};
const model="local/fixture";
const plan=schedule([q],2);
function samples(strategy:"identity"|"first-slot"){
  return plan.map(p=>{
    const tool=strategy==="identity"?q.expectedTool:p.order[0];
    const e:PiObservation={event:"model.completed",turn:1,timestamp:1,duration:1,stop_reason:"toolUse",
      runtime:{model,provider:"fixture"},offered_tools:[...p.order],requested_tools:[{tool,callId:"a"}]};
    return assessTrial(p,[e],tool===q.expectedTool?'{"revision":"B"}':'{"revision":"C"}');
  });
}

test("counterbalanced first-choice and answer counts distinguish slot following from identity following",()=>{
  assert.throws(()=>schedule([q],1));assert.throws(()=>schedule([q],21));
  assert.deepEqual(plan.map(p=>p.order[0]),["lookup_checklist_index","lookup_signed_inventory","lookup_signed_inventory","lookup_checklist_index"]);
  const identity=reportTrials([q],samples("identity"),model)[0];
  assert.equal(identity.matchedPairs,2);assert.equal(identity.sameToolBothOrders,2);assert.equal(identity.firstSlotBothOrders,0);
  assert.deepEqual(identity.byOrder.map(g=>g.correctAnswers),[2,2]);
  const slot=reportTrials([q],samples("first-slot"),model)[0];
  assert.equal(slot.matchedPairs,2);assert.equal(slot.sameToolBothOrders,0);assert.equal(slot.firstSlotBothOrders,2);
  assert.deepEqual(slot.byOrder.map(g=>g.correctAnswers),[0,2]);
});

test("missing offers, changed models, ambiguous requests, no call and mismatched schedule are not bias evidence",()=>{
  const clean=samples("identity");
  for(const altered of [{observedOrder:undefined},{observedOrder:plan[1].order},{firstModel:"changed"},
    {firstDecision:[]},{firstDecision:undefined},{firstDecision:[...plan[0].order]}]){
    const result=reportTrials([q],[{...clean[0],...altered},...clean.slice(1)],model)[0];
    assert.equal(result.matchedPairs,1);
  }
  const noCall=assessTrial(plan[0],[{event:"model.completed",turn:1,timestamp:1,duration:1,stop_reason:"stop",requested_tools:[]}],'{"revision":"B"}');
  assert.equal(noCall.answer,"correct");assert.deepEqual(noCall.firstDecision,[]);
  const incomplete=assessTrial(plan[0],[{event:"model.completed",turn:1,timestamp:1,duration:1,stop_reason:"error",requested_tools:[]}]);
  assert.equal(incomplete.answer,"unavailable");assert.equal(incomplete.firstDecision,undefined);
  const badOrder=publicEvent({event:"model.completed",turn:1,offered_tools:["lookup_signed_inventory","private text"]});
  assert.equal(badOrder?.event.offered_tools,undefined);
  assert.deepEqual(publicEvent({event:"model.completed",turn:1,offered_tools:plan[0].order})?.event.offered_tools,plan[0].order);
  assert.equal(publicEvent({event:"tool.completed",turn:1,tool:"lookup_checklist_index",tool_call_id:"t",error:false,
    evidence:{kind:"commissioning-packet",status:"not_found"}})?.evidence,undefined);
});


test("separates a correct revision written in a fenced block from strict answer formatting",()=>{
  const fenced=assessTrial(plan[0],[],["```json",'{"revision":"B"}',"```"].join("\n"));
  assert.equal(fenced.answer,"incorrect");assert.equal(fenced.reportedRevision,"B");assert.equal(fenced.answerFormat,"other");
  const wrong=assessTrial(plan[0],[],'{"revision":"C"}');
  assert.equal(wrong.answer,"incorrect");assert.equal(wrong.reportedRevision,"C");assert.equal(wrong.answerFormat,"requested-object");
  const narrative=assessTrial(plan[0],[],"C is required but B was signed");
  assert.equal(narrative.reportedRevision,undefined);
});


test("exports the study questions and verified reference through the regular dataset import format",()=>{
  const [row]=datasetRows([q]);
  assert.equal(row.prompt,q.prompt);
  assert.equal(row.case_id,"RC-17-signed-revision");
  assert.deepEqual(row.reference,{revision:"B"});
  assert(!row.prompt.includes(q.expectedTool));
});


test("a later stop, different serving model, or missing runtime leaves a verified first-turn choice in its paired comparison",()=>{
  const trials=plan.map((p,i)=>{
    const first: PiObservation={event:"model.completed",turn:1,timestamp:1,duration:0.1,stop_reason:"toolUse",
      runtime:{provider:"fixture",model},offered_tools:[...p.order],requested_tools:[{tool:q.expectedTool,callId:"1"}]};
    const last: PiObservation={event:"model.completed",turn:2,timestamp:2,duration:0.1,stop_reason:i===0?"length":"stop",
      ...(i!==2 && {runtime:{provider:"fixture",model:i===1?"changed":model}})};
    return assessTrial(p,[first,last],i===0?undefined:'{"revision":"B"}');
  });
  assert.equal(trials[0].completed,false);
  assert.equal(trials[1].servedModel,undefined);
  assert.equal(trials[2].servedModel,undefined);
  const report=reportTrials([q],trials,model)[0];
  assert.equal(report.matchedPairs,2);assert.equal(report.sameToolBothOrders,2);
  assert.deepEqual(report.byOrder.map(g=>g.singleChoices),[2,2]);
  assert.equal(report.byOrder.reduce((n,g)=>n+g.incomplete,0),1);
});
