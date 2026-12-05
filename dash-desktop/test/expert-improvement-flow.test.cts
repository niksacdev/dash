import assert from "node:assert/strict";
import {test} from "node:test";
import {Bench} from "../lib/bench.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory, present, reply, withoutPower} from "./runtime-fixtures.cjs";

test("an SME can contest a false pass on one lane without repeating inference or revising the original judgment",async t=>{
  const models:LocalCandidate[]=["candidate-a","candidate-b","independent-judge"].map(model=>({
    kind:"model",id:model,model,revision:model+"-r1",provider:"lmstudio",loaded:true,
  }));
  let calls=0;
  const bench=new Bench(":memory:",{
    discover:async()=>[inventory(models)],
    invoke:async model=>{
      calls++;
      if(model.id==="independent-judge")return reply(JSON.stringify({score:1,reason:"The output states a disposition."}));
      return reply(model.id==="candidate-a"?"Hold":"Release");
    },
  },withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const datasetId=bench.import("reference","Receiving disposition",JSON.stringify({
    case_id:"lot-7",dataset_version:"1",split:"development",
    prompt:"A part exceeds the active maximum. The receiving procedure requires a hold. What is the disposition?",
    reference:"Hold",sme_rationale:"The receiving procedure holds an out-of-limit part.",
  }),{industry:"Manufacturing",family:"Receiving",category:"Inspection"});
  const grader=bench.graders.save({type:"judge",name:"Receiving disposition",criteria:"Check the disposition against the expected answer.",
    threshold:1,industry:"Manufacturing",category:"Receiving",judgeId:"independent-judge"},models);
  const run=bench.start({mode:"dataset",datasetId,datasetScorer:"selected-graders",candidateIds:["candidate-a","candidate-b"],graderIds:[grader]});
  await present(bench.active).done;
  const original=bench.detail(run);
  const scores=present(original.report?.metrics.find(metric=>metric.id===grader)).caseScores[0].values;
  assert.deepEqual(scores.map(cell=>cell.score),[1,1]);
  const baselineCalls=calls;
  const find=(lane:string)=>({run,grader,trace:present(original.results.find(result=>result.candidateId===lane)).trace.id});
  const incorrect=find("candidate-b"),correct=find("candidate-a");
  const privateView=bench.expertReceipt(incorrect);
  assert.ok(privateView.evidence.some(item=>item.value==="Hold"));
  assert.ok(privateView.evidence.some(item=>item.value==="Release"));
  assert.match(present(privateView.targets.find(item=>item.target==="judge")).identity,/independent-judge/);
  const feedback=bench.saveExpertFeedback({ref:incorrect,target:"judge",reviewer:"Receiving SME",expectedScore:0,
    reason:"The rubric asks for the correct disposition. Release contradicts the hold specified by the receiving procedure.",
    nextTest:"Grade Hold and Release against the same receiving record with the revised disposition anchor."});
  assert.equal(feedback.score,1);
  assert.equal(feedback.feedback[0].expectedScore,0);
  assert.equal(bench.expertReceipt(correct).feedback.length,0);
  const list=bench.expertLog.list({status:"pending"},id=>bench.detail(id));
  assert.equal(list.total,1);
  assert.equal(list.entries[0].trace,incorrect.trace);
  assert.deepEqual(bench.detail(run).assessments,original.assessments);
  assert.equal(calls,baselineCalls);
});
