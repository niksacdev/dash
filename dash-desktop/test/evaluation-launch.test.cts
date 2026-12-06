import assert from "node:assert/strict";
import {test} from "node:test";
import {Bench} from "../lib/bench.cjs";
import {launchEvaluation,type EvaluationLaunchRequest} from "../lib/evaluation-launch.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {operationCounts} from "./monitor-observations.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

test("unattended launches reject malformed and stale requests before starting review or inference",async t=>{
  const bench=new Bench(":memory:",{discover:async()=>[],invoke:()=>assert.fail("Invalid request sent to a candidate")},withoutPower);
  t.after(()=>bench.db.close());
  let enteredReview=0;
  const review={onValidated:()=>{enteredReview++},decideJudgeReadiness:async()=>assert.fail("Unexpected judge review")};
  const request={mode:"dataset",candidateIds:["fixture"],datasetId:"snapshot"} satisfies EvaluationLaunchRequest;
  const before=operationCounts("run.admit");
  for (const [raw,guidance] of [
    [null,/Invalid run configuration\. Review the run setup/],
    [{...request,candidateIds:[0]},/Choose a supported model or agent lineup/],
    [{...request,graderIds:Array(9).fill("grader")},/Choose up to eight saved grader versions/],
    [{...request,inputCap:0},/positive whole number for the input token limit/],
    [{...request,repeatOf:"280c343b-4328-45ff-af17-aeddc07d5612"},/restore the repeat request/],
    [{...request,parentId:"unknown-source"},/run/i],
  ] as const) await assert.rejects(launchEvaluation(bench,raw,review),guidance);
  assert.equal(enteredReview,0);
  assert.deepEqual(operationCounts("run.admit"),before);
  assert.equal(bench.list().runs.length,0);
});

test("an unattended dataset stops before candidate dispatch unless its caller explicitly accepts the affected judge",async t=>{
  const models=["lane-a","local-judge"].map((model):LocalCandidate=>({
    id:"lmstudio/"+model,model,revision:"weights-v1",loaded:true,kind:"model",provider:"lmstudio",
  }));
  const publicMessages:string[]=[];
  let probes=0;
  const bench=new Bench(":memory:",{
    discover:async()=>[inventory(models)],
    probeChatJudge:async()=>{probes++;throw Error("PRIVATE_PROVIDER_DETAIL");},
    invoke:async(candidate,messages)=>{
      assert.equal(candidate.id,models[0].id);
      publicMessages.push(JSON.stringify(messages));
      return reply("HOLD");
    },
  },withoutPower);
  t.after(()=>bench.db.close());
  await bench.refresh();
  const datasetId=bench.import("reference","Synthetic intake",JSON.stringify({
    case_id:"record",dataset_version:"1",split:"development",prompt:"Review the open receiving ticket.",reference:"Private answer key: HOLD",
  }),{industry:"Manufacturing",family:"Receiving",category:"Handoff"});
  const graderId=bench.graders.save({name:"Receiving evidence",category:"Handoff",industry:"Manufacturing",type:"opik",
    criteria:"Decide whether the handoff cites the receiving record.",threshold:1,judgeId:models[1].id},models);
  const request={mode:"dataset",datasetId,candidateScope:"models",candidateIds:[models[0].id],graderIds:[graderId]} satisfies EvaluationLaunchRequest;
  const admitBefore=operationCounts("run.admit");
  await assert.rejects(launchEvaluation(bench,request),(error:Error)=>{
    assert.match(error.message,/No evaluation started.*local-judge.*Receiving evidence.*Judge readiness unverified/);
    assert.doesNotMatch(error.message,/PRIVATE_PROVIDER_DETAIL/);
    return true;
  });
  assert.equal(probes,1);
  assert.equal(publicMessages.length,0);
  assert.equal(bench.list().runs.length,0);
  assert.equal(operationCounts("run.admit").failed,admitBefore.failed+1);

  const id=await launchEvaluation(bench,request,{decideJudgeReadiness:async warnings=>{
    assert.deepEqual(warnings,[{model:models[1].model,graders:["Receiving evidence"],issue:"unverified"}]);
    return true;
  }});
  await present(bench.active).done;
  const saved=bench.detail(id);
  assert.equal(probes,2);
  assert.equal(publicMessages.length,1);
  assert.match(publicMessages[0],/Review the open receiving ticket/);
  assert.doesNotMatch(publicMessages[0],/Private answer key/);
  assert.equal(saved.status,"completed");
  assert.equal(saved.results[0].output,"HOLD");
  assert.deepEqual(saved.manifest.skippedJudges,[{graderId,issue:"unverified"}]);
  assert.equal(operationCounts("run.admit").completed,admitBefore.completed+1);
});
