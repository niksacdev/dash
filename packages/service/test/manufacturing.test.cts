import {test} from "node:test";
import assert from "node:assert/strict";
import {loadPacks,grade} from "../lib/packs.cjs";
import {inspectionDecisionObjective} from "../lib/domain-starters.cjs";
import {splitQuickObjective} from "../lib/quick-prompt-rewrite.cjs";
import {scoreInspectionDecision} from "../lib/inspection-decision.cjs";
import type {GraderEvidence} from "../lib/grader-types.cjs";
import {objectValue} from "../lib/run-types.cjs";

test("incoming inspection cites the active revision and grades boundary, units and missing rules", () => {
  const bundle=loadPacks().find(({pack})=>pack.id==="manufacturing");
  assert.ok(bundle);
  const {pack,rows,replay}=bundle;
  const get=(id:string)=>{const row=rows.find(item=>item.case_id===id);assert.ok(row);return row;};
  const check = (id:string, changes:Record<string,unknown> = {}) =>
    grade(pack, get(id), JSON.stringify({ ...objectValue(replay[id]), ...changes }));
  assert.equal(pack.industry, "Manufacturing");
  assert.equal(check("pin-at-upper-limit", { measured_mm: "8.01" }).ready, true);
  assert.equal(check("shim-unit-conversion", { measured_mm: "198" }).pass, false);
  assert.equal(check("washer-missing-rule", { routing: "accept" }).falseAccept, true);
  assert.equal(check("shaft-superseded-revision").falseAccept, true);
  assert.equal(check("shaft-superseded-revision", get("shaft-superseded-revision").gold).pass, true);
  const ungrounded = check("bushing-within", { reading_evidence: "Reading: value inferred." });
  assert.ok(ungrounded.reasons.includes("Unsupported quote in reading_evidence"));
});

test("edited handoff wording scores the original inspection only when its source and approved dispatch agree",()=>{
  const objective=inspectionDecisionObjective,sourceRecord=splitQuickObjective(objective).evidence;
  const approvedQuickSource={workflowVersion:2 as const,sourceRecord,prompt:"My shift just changed. Where does S1 stand?\n\n"+sourceRecord};
  const answer={disposition:"review",next_action:"signed recheck",shift_note_completes_disposition:false};
  const dispatched=(task:string)=>[{role:"user",content:task}];
  const evidence:GraderEvidence={inputSource:"recorded-dispatch",input:dispatched(approvedQuickSource.prompt),output:JSON.stringify(answer),
    reference:null,approvedQuickSource,evaluationBrief:{objective,metrics:[],criteria:[]}};
  assert.equal(scoreInspectionDecision(evidence).value,1);
  assert.equal(scoreInspectionDecision({...evidence,output:JSON.stringify({...answer,disposition:"accept"})}).value,0);
  assert.equal(scoreInspectionDecision({...evidence,inputSource:"reconstructed-case"}).value,null);
  assert.equal(scoreInspectionDecision({...evidence,input:dispatched("Did someone call? "+approvedQuickSource.prompt)}).value,null);
  const altered=approvedQuickSource.prompt.replace("10.04 mm","10.02 mm");
  assert.equal(scoreInspectionDecision({...evidence,input:dispatched(altered),approvedQuickSource:{...approvedQuickSource,prompt:altered}}).value,null);
  const swapped=JSON.stringify({task:approvedQuickSource.prompt,inputs:{active_drawing:"A"}});
  assert.equal(scoreInspectionDecision({...evidence,input:dispatched(swapped)}).value,null);
});
