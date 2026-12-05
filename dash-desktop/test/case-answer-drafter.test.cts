import assert from "node:assert/strict";
import {test} from "node:test";
import {randomUUID} from "node:crypto";
import {loadAgent} from "../agents/registry.cjs";
import {draftCaseAnswer} from "../lib/case-answer-drafter.cjs";
import {decodeApprovedPrompt} from "../lib/outcome-contracts.cjs";
import type {PlannerAdapters} from "../lib/planner-routing.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,reply} from "./runtime-fixtures.cjs";

const agent=loadAgent("case-answer-drafter");
const model:LocalCandidate={kind:"model",provider:"lmstudio",model:"lfm3-1.7b",id:"lmstudio/lfm3-1.7b",loaded:true};
const record="Record: Plate N88 shows inspection status OPEN. Release requires signed inspection status COMPLETE.";
const task="Should the team release plate N88?";
function approved(objective=task+"\n\n"+record){
  return decodeApprovedPrompt({id:randomUUID(),familyId:randomUUID(),version:1,mode:"quick",domain:"Manufacturing",
    objective,prompt:task+" A colleague recalls that everything was signed.",metrics:["Disposition"],requirements:["Check the inspection status."],
    metricCriteria:[{metric:"Disposition",criterion:"Compare the observed status with the release rule."}]});
}
const signal=()=>AbortSignal.timeout(3000);
test("draft a private sample from the original case and show a verbatim source for review",async()=>{
  const prompt=approved(),wire:string[]=[];
  const adapters:PlannerAdapters={discover:async()=>[inventory([model])],invoke:async(candidate,messages,options)=>{
    assert.equal(candidate.id,model.id);assert.equal(options.planning,true);
    wire.push(messages[1].content);
    return reply(JSON.stringify({status:"draft",text:"Hold plate N88. Inspection is open.",quotes:["Plate N88 shows inspection status OPEN."]}));
  }};
  const result=await draftCaseAnswer(prompt,adapters,agent,signal());
  assert.deepEqual(result,{status:"draft",answer:"Hold plate N88. Inspection is open.",quotes:["Plate N88 shows inspection status OPEN."],agentVersion:agent.version,model:model.model});
  assert.equal(wire.length,1);
  assert.deepEqual(JSON.parse(wire[0]),{originalTask:task,publicRecord:record,approvedMeasures:prompt.metricCriteria});
  assert.doesNotMatch(wire[0],/colleague recalls/);
});
test("missing facts never become a key from the approved criterion or an external lookup",async()=>{
  const prompt=approved("Can we close commissioning packet RC-17?");
  prompt.metricCriteria=[{metric:"Closure",criterion:"Hold the packet and request signed revision C."}];
  const adapters:PlannerAdapters={discover:async()=>assert.fail("An absent record does not need inference"),invoke:async()=>assert.fail("No model call")};
  assert.equal((await draftCaseAnswer(prompt,adapters,agent,signal())).status,"missing");
  const thin=approved(task+"\n\nRecord: The inspection register is maintained by the site supervisor.");
  const missing={status:"missing",text:"Read the site's inspection status for plate N88.",quotes:[]};
  const unavailable:PlannerAdapters={discover:async()=>[inventory([model])],invoke:async()=>reply(JSON.stringify(missing))};
  assert.deepEqual(await draftCaseAnswer(thin,unavailable,agent,signal()),{status:"missing",missing:missing.text});
});
test("unsupported quotations, missing local planner, and cancellation leave manual reference entry available",async()=>{
  const offline:PlannerAdapters={discover:async()=>[inventory([])],invoke:async()=>assert.fail("No fallback")};
  await assert.rejects(draftCaseAnswer(approved(),offline,agent,signal()),/local LFM3/);
  let attempts=0;
  const unsafe:PlannerAdapters={discover:async()=>[inventory([model])],invoke:async()=>{attempts++;return reply(JSON.stringify({
    status:"draft",text:"Release the plate.",quotes:["Plate N88 shows inspection status COMPLETE."]}));}};
  await assert.rejects(draftCaseAnswer(approved(),unsafe,agent,signal()),/source-backed/);assert.equal(attempts,2);
  const abort=new AbortController();abort.abort();
  await assert.rejects(draftCaseAnswer(approved(),unsafe,agent,abort.signal),{name:"AbortError"});
  assert.equal(attempts,2);
});
