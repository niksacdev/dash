import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {Bench} from "../lib/bench.cjs";
import {VisualEvidenceStore} from "../lib/visual-evidence.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

test("the reader scene dataset earns partial credit for the wrong lane and distinguishes absent from unobservable",async t=>{
  const root=join(__dirname,"../../../../docs/reader/src/scene-review");
  const candidate:LocalCandidate={id:"lmstudio/scene",model:"scene",provider:"lmstudio",kind:"model",loaded:true,vision:true};
  const answers=new Map<string,string>();
  const seen:string[]=[];
  const bench=new Bench(":memory:",{
    discover:async()=>[inventory([candidate])],
    async invoke(_model,turns,options){
      const [frame]=present(options.visualFrames);
      assert.equal(options.visualFrames?.length,1);
      assert.doesNotMatch(JSON.stringify(turns),/reference|sme_rationale|view-[123]\.png/);
      seen.push(frame.sha256);
      return reply(present(answers.get(frame.sha256)));
    },
  },withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const datasetId=bench.import("reference","Road scene review",readFileSync(join(root,"cases.jsonl"),"utf8"));
  const visualEvidence=[];
  const store=new VisualEvidenceStore(bench.db);
  for(const row of bench.dataset(datasetId).rows){
    const bytes=readFileSync(join(root,row.case_id+".png"));
    // Synthetic encoder and transport isolate grading from local model variance.
    const descriptor=await store.save({kind:"images",frames:[{bytes}]},png=>
      Buffer.concat([Buffer.from([255,216]),createHash("sha256").update(png).digest(),Buffer.from([255,217])]));
    const answer=row.case_id==="view-1" ? {visibility:"clear",cone_lane:"left"} :
      row.case_id==="view-2" ? {visibility:"clear",cone_lane:"none"} : {visibility:"obscured",cone_lane:"none"};
    answers.set(descriptor.frames[0].sha256,JSON.stringify(answer));
    visualEvidence.push({caseId:row.case_id,evidenceId:descriptor.evidenceId});
  }
  const graderIds=["visibility","cone_lane"].map(key=>bench.graders.save({name:key,category:"Scene observation",
    industry:"Cross-industry",type:"field",criteria:JSON.stringify({outputField:key,referenceField:key}),threshold:1},[]));
  const id=await bench.startReviewed({mode:"dataset",candidateIds:[candidate.id],datasetId,graderIds,datasetScorer:"selected-graders",visualEvidence},
    async()=>assert.fail("deterministic checks need no judge"));
  await bench.active?.done;
  const run=bench.detail(id);
  assert.equal(run.status,"completed");
  assert.equal(new Set(seen).size,3);
  for(const [index,name] of ["visibility","cone_lane"].entries()){
    const metric=present(run.report?.metrics.find(m=>m.id===graderIds[index]));
    assert.deepEqual(metric.caseScores.map(c=>[c.caseId,c.values[0].score]),[
      ["view-1",name==="visibility"?1:0],["view-2",1],["view-3",name==="visibility"?1:0],
    ]);
  }
});
