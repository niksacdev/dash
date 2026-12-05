import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {Bench} from "../lib/bench.cjs";
import {hasPanelReference,panelRuleIds,panelRuleKeys,scorePanelInventory,type PanelInventory} from "../lib/automotive-panel.cjs";
import {graderRequiredEvidence,requireAssessmentEvidence} from "../lib/grader-types.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

const clean:PanelInventory={findings:[],unassessable_zones:[]};
const verified:PanelInventory={findings:[{zone:"left",defect:"contour_deformation"},{zone:"right",defect:"scratch"}],unassessable_zones:[]};
const obscured:PanelInventory={findings:[],unassessable_zones:["right"]};
const partial={...clean,findings:[verified.findings[1]]};
function scores(actual:unknown,expected:unknown) {
  const text=typeof actual==="string"?actual:JSON.stringify(actual);
  return panelRuleKeys.map(k=>scorePanelInventory(k,text,expected).value);
}
test("painted-panel scores separate complete inventories, coverage, unsupported calls and visibility",()=>{
  const reversed={...verified,findings:[...verified.findings].reverse()};
  assert.deepEqual(scores(reversed,verified),[1,1,1,1]);
  assert.deepEqual(scores(partial,verified),[0,.5,1,1]);
  assert.deepEqual(scores({...clean,findings:[{zone:"left",defect:"scratch"}]},verified),[0,0,0,1]);
  assert.deepEqual(scores({...verified,findings:[...verified.findings,verified.findings[0]]},verified),[0,1,2/3,1]);
  assert.deepEqual(scores(clean,clean),[1,1,1,1]);
  assert.deepEqual(scores(partial,clean),[0,0,0,1]);
  assert.deepEqual(scores(clean,verified),[0,0,1,1]);
  assert.deepEqual(scores(clean,obscured),[0,1,1,.5]);
  assert.deepEqual(scores(obscured,clean),[0,1,1,.5]);
  assert.deepEqual(scores({...clean,unassessable_zones:["right","right"]},obscured),[0,1,1,.5]);
  const reason=scorePanelInventory("automotive-panel-match",JSON.stringify(partial),verified).reason;
  assert.match(reason,/Matched: right scratch/);assert.match(reason,/Missed: left contour_deformation/);
  for(const bad of ["looks OK",'{"findings":[],"unassessable_zones":[],"findings":[]}',{...clean,confidence:.9},{findings:[]},
    {...clean,findings:[{zone:"left",defect:"maybe"}]}]){
    assert.deepEqual(scores(bad,verified),[0,0,0,0]);
    assert.equal(hasPanelReference(bad),false);assert.deepEqual(scores(verified,bad),[null,null,null,null]);
  }
  assert.deepEqual(scores("",verified),[null,null,null,null]);
  assert.deepEqual(scores(verified,null),[null,null,null,null]);
  assert.equal(hasPanelReference({...verified,findings:[...verified.findings,verified.findings[0]]}),false);
  assert.deepEqual(scores(clean,{...clean,unassessable_zones:["right","right"]}),[null,null,null,null]);
});

test("contradictory candidate calls lose credit only where the panel evidence conflicts",()=>{
  const conflict={...partial,unassessable_zones:["right"]};
  // The right half is actually occluded, yet the candidate also located a scratch there.
  assert.deepEqual(scores(conflict,obscured),[0,0,0,.5]);
  const mixed={...verified,unassessable_zones:["right"]};
  const leftOnly={findings:[verified.findings[0]],unassessable_zones:["right"]};
  assert.deepEqual(scores(mixed,leftOnly),[0,1,.5,.5]);
  // Even a coincidentally correct defect cannot earn credit in a zone disclaimed by the candidate.
  assert.deepEqual(scores(mixed,verified),[0,.5,.5,.5]);
  const receipt=scorePanelInventory("automotive-panel-match",JSON.stringify(mixed),verified);
  assert.match(receipt.reason,/Matched: left contour_deformation/);assert.match(receipt.reason,/Unsupported or repeated: right scratch/);
  assert.match(receipt.reason,/also marked unassessable: right/);
  assert.equal(hasPanelReference(mixed),false);
  assert.deepEqual(scores(verified,mixed),[null,null,null,null]);
});

test("both launch paths pin the panel rules, validate all references before dispatch and preserve fractional scores",async t=>{
  const models:LocalCandidate[]=["complete","partial"].map(id=>({id,model:id,kind:"model",provider:"ollama",loaded:true}));
  const outbound:string[]=[];
  const bench=new Bench(":memory:",{discover:async()=>[inventory(models)],invoke:async(model,turns)=>{
    outbound.push(JSON.stringify(turns));return reply(JSON.stringify(model.id==="complete"?verified:partial));
  }},withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  const graders=panelRuleIds.map(id=>bench.graders.get(id));
  for(const g of graders){
    assert.equal(g.library?.scope,"industry");assert.equal(bench.graders.appliesToDataset(g,"Manufacturing","manufacturing"),false);assert.deepEqual(graderRequiredEvidence(g),["reference"]);
    assert.doesNotThrow(()=>requireAssessmentEvidence(g,{input:"",reference:clean,output:JSON.stringify(clean)}));
    assert.throws(()=>requireAssessmentEvidence(g,{input:"",reference:"assumed clean",output:JSON.stringify(clean)}),/verified panel inventory/);
  }
  const candidateIds=models.map(m=>m.id),question="Inspect the two panel halves and return the inventory.";
  const label={case_id:"labeled",dataset_version:"1",split:"development",prompt:question,reference:verified};
  const metadata={industry:"Automotive",family:"Quality",category:"Painted exterior"};
  const bad=bench.import("reference","Unverified",[label,{...label,case_id:"bad",reference:{findings:[]}}].map(row=>JSON.stringify(row)).join("\n"),metadata);
  const datasetRun=(datasetId:string)=>bench.start({mode:"dataset",datasetId,candidateIds,graderIds:panelRuleIds,datasetScorer:"selected-graders"});
  const blocked=bench.datasetGraderOptions(bad);
  for(const id of panelRuleIds)assert.match(blocked.setupIssues[id],/inventory for bad/);
  assert.throws(()=>datasetRun(bad),/Case bad needs a compatible verified panel inventory/);assert.equal(outbound.length,0);
  const dataset=bench.import("reference","Verified",[label,{...label,case_id:"clean",reference:clean}].map(row=>JSON.stringify({...row,dataset_version:"2"})).join("\n"),metadata);
  const options=bench.datasetGraderOptions(dataset);
  for(const id of panelRuleIds){assert.ok(options.available.some(g=>g.id===id));assert.equal(options.setupIssues[id],undefined);}
  const first=datasetRun(dataset);await present(bench.active).done;
  const checked=(id:string,caseId:string)=>{
    const d=bench.detail(id);assert.equal(d.status,"completed",d.manifest.error);
    assert.deepEqual(d.manifest.graders.filter(g=>panelRuleIds.includes(g.id)).map(g=>g.version),[1,1,1,1]);
    const coverage=present(d.report?.metrics.find(m=>m.id===panelRuleIds[1]));
    assert.deepEqual(coverage.caseScores.find(c=>c.caseId===caseId)?.values.map(v=>[v.score,v.pass]),[[1,true],[.5,false]]);
    const receipt=present(d.assessments.find(a=>a.caseId===caseId && a.candidate==="partial" && a.graderId===panelRuleIds[1]));
    assert.equal(receipt.value,.5);assert.match(receipt.reason,/1 of 2/);assert.match(receipt.evaluator ?? "",/dash-catalog\/automotive-defect-recall@1/);
  };
  checked(first,"labeled");
  const draftId=randomUUID();
  const draft=bench.workflow.restorePrepared({draftId,parentId:null,mode:"quick",domain:"Manufacturing",title:"Paint quality",
    objective:question,prompt:question,designer:null,metrics:[],requirements:[]},draftId,"quick","");
  const approved=bench.workflow.approve({draftId:draft.draftId,prompt:question});
  const quick=bench.quickGraderOptions(approved.id);
  assert.deepEqual(quick.available.filter(g=>panelRuleIds.includes(g.id)).map(g=>g.id).sort(),[...panelRuleIds].sort());
  const ordinary={...approved,objective:"Check incoming inspection disposition.",prompt:"Read the supplied drawing."};
  const ordinaryOptions=bench.graders.quickOptions(ordinary,[]);
  assert.ok(!ordinaryOptions.available.some(g=>panelRuleIds.includes(g.id)));
  assert.ok(!ordinaryOptions.recommended.some(g=>panelRuleIds.includes(g.id)));
  assert.deepEqual(ordinaryOptions.catalogueOnly.map(g=>g.id).sort(),[...panelRuleIds].sort());
  assert.deepEqual(bench.graders.resolveQuick(ordinary,graders,null,[]).map(g=>g.id),[...panelRuleIds]);
  const quickRun=(facts:string)=>bench.start({mode:"quick",candidateIds,approvedPromptId:approved.id,graderIds:panelRuleIds,caseAnswerKey:{facts}});
  const before=outbound.length;assert.throws(()=>quickRun("looks clean"),/verified panel inventory/);assert.equal(outbound.length,before);
  const second=quickRun(JSON.stringify(verified));await present(bench.active).done;checked(second,"prompt");
  assert.doesNotMatch(outbound.join(" "),/contour_deformation|scratch/);
});
