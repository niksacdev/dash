import assert from "node:assert/strict";
import {mock,test} from "node:test";
import {Bench} from "../lib/bench.cjs";
import {advanceBatchSummary,readBatchSummary} from "../lib/large-run-summary.cjs";
import {decodeManifest} from "../lib/run-decode.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {largeRunCaseThreshold,runWindowSize} from "../lib/run-window-limits.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

test("large execution checkpoints exact terminal grades and findings, resumes a partial index and opens one case without full run hydration",async t=>{
  const model:LocalCandidate={id:"batch-test",model:"batch-test",kind:"model",provider:"ollama",loaded:true};
  const bench=new Bench(":memory:",{
    discover:async()=>[inventory([model])],invoke:async()=>reply("hold",{},"stop"),
    reportStage:async()=>assert.fail("A large dataset must not submit a sample to the whole-run report writer")
  },withoutPower);
  t.after(()=>bench.db.close());await bench.refresh();
  const count=largeRunCaseThreshold+3,rows=Array.from({length:count},(_,i)=>({
    case_id:"order-"+i,dataset_version:"v1",split:"development" as const,prompt:"Assess the order.",reference:i%2?"hold":"release"
  }));
  const dataset=bench.importRows("reference","Order review",rows,{industry:"Manufacturing",family:"Order review",category:"Receiving"});
  const full=mock.method(bench,"detail",()=>assert.fail("Large runs must not hydrate every result for report or feedback"));
  const run=bench.start({mode:"dataset",datasetId:dataset,candidateIds:[model.id],datasetScorer:"exact-reference"});
  await present(bench.activeRun(run)?.done);
  const failCount=Math.ceil(count/2),passCount=count-failCount;
  const summary=present(readBatchSummary(bench.db,run)),metric=present(summary.metrics[0]);
  assert.equal(summary.caseCount,count);
  assert.equal(metric.scored,count);assert.equal(metric.passed,passCount);assert.equal(metric.failed,failCount);assert.equal(metric.mean,passCount/count);
  const filter={status:"pending",run};
  const before=bench.expertLog.list(filter,()=>assert.fail("Recovery must be paged"));
  assert.equal(before.total,failCount);
  const row=present(before.entries[0]);
  const ref={run,trace:row.trace,grader:row.grader};
  const receipt=bench.expertReceipt(ref);
  assert.equal(receipt.ref.run,run);

  // Simulate loss after two completed pages, including a user review written before the recovery.
  bench.expertLog.decide({id:row.id,decision:"approved",category:row.category,focus:row.focus});
  bench.db.prepare("DELETE FROM expert_log_runs WHERE run=?").run(run);
  bench.db.prepare("DELETE FROM batch_evaluation_rollups WHERE run=?").run(run);
  bench.db.prepare("DELETE FROM results WHERE run=? AND candidate=? AND case_id IN (?,?)").run(run,model.id,"order-0","order-1");
  for(let i=0;i<2;i++)bench.expertLog.list(filter,()=>assert.fail("A partial index must not trigger a full read"));
  assert.equal(bench.db.prepare("SELECT cursor FROM batch_evaluation_rollups WHERE run=?").get(run)?.cursor,runWindowSize*2);
  assert.equal(readBatchSummary(bench.db,run),undefined,"A partial index never becomes a whole-run metric");
  for(let i=0;i<Math.ceil(count/runWindowSize);i++)bench.expertLog.list(filter,()=>assert.fail("Expected bounded recovery"));
  const resumed=present(readBatchSummary(bench.db,run)).metrics[0];
  assert.equal(resumed.scored,count-2);assert.equal(resumed.unscored,2);
  assert.equal(bench.expertLog.list({status:"approved",run},()=>assert.fail()).total,1);
  const manifest=decodeManifest(bench.db.prepare("SELECT manifest FROM runs WHERE id=?").get(run)?.manifest);
  bench.db.prepare("DELETE FROM results WHERE run=? AND case_id!='order-3'").run(run);
  bench.db.prepare("DELETE FROM batch_evaluation_rollups WHERE run=?").run(run);
  assert.equal(advanceBatchSummary(bench.db,bench.expertLog,manifest,"canceled"),true,"An early stop covers all assigned cases in one bounded read of its durable evidence");
  const canceled=present(readBatchSummary(bench.db,run)).metrics[0];
  assert.equal(canceled.scored,1);assert.equal(canceled.unscored,count-1);assert.equal(canceled.mean,1);
  assert.equal(full.mock.callCount(),0);
  full.mock.restore();
  assert.throws(()=>bench.detail(run),/runWindowCase/);
  assert.throws(()=>bench.exportRun(run),/runWindowCase/);
});

test("one damaged historical manifest leaves other Expert Log entries accessible",()=>{
  const bench=new Bench(":memory:");
  try{
    bench.db.prepare("INSERT INTO runs VALUES(?,?,?,?)").run("damaged-history","2000-01-01","completed","{");
    assert.equal(bench.usesRunWindow("damaged-history"),false);
    const view=bench.expertLog.list({status:"pending"},id=>bench.detail(id));
    assert.equal(view.unreadable,1);
    assert.equal(view.total,0);
  }finally{bench.db.close();}
});
