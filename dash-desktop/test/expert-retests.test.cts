import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Bench} from "../lib/bench.cjs";
import {agentNoAnswer} from "../lib/agent-length-stop.cjs";
import {lengthStopExperiment} from "../lib/trace-improvement.cjs";
import type {RunResult} from "../lib/run-types.cjs";
import {ExpertRetests} from "../lib/expert-retests.cjs";
import {TraceReviewWorker} from "../lib/trace-review-worker.cjs";
import type {AgentCandidate,AgentRunReceipt,LocalCandidate} from "../lib/runtime-types.cjs";
import {present,inventory,reply,withoutPower} from "./runtime-fixtures.cjs";

test("verified agent retest keeps the finding, pinned case, timing and business guardrails linked offline across restart",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"dash-improvement-")),file=join(dir,"bench.sqlite");
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const model:LocalCandidate={kind:"model",id:"lane",provider:"ollama",model:"synthetic",revision:"m1",loaded:true};
  let answer="Hold",calls=0;
  const adapters={discover:async()=>[inventory([model])],invoke:async()=>{calls++;return reply(answer);}};
  const open=()=>new Bench(file,adapters,withoutPower);
  let bench=open();
  try{
    await bench.refresh();
    const datasetId=bench.import("reference","Inspection",JSON.stringify({case_id:"A",dataset_version:"1",split:"development",
      prompt:"Issue receiving disposition.",reference:"Hold"}),{industry:"Manufacturing",family:"Inspection",category:"Quality"});
    async function generate(parent?:string){
      const run=bench.start({mode:"dataset",candidateIds:[model.id],datasetScorer:"exact-reference",datasetId,...(parent && {lineageParentId:parent})});
      await present(bench.active).done;return run;
    }
    const baseline=await generate();
    const better=await generate(baseline);
    answer="Release";const unsafe=await generate(baseline);
    // Install synthetic owner receipts on the three legitimately versioned saved runs.
    // The comparison then opens the actual stored data through Bench and makes zero model calls.
    function instrument(id:string,v:number,ms:number){
      const full=bench.detail(id),result=full.results[0],rev=String(v).repeat(64);
      const base="http://127.0.0.1:8654/v1",endpoint="http://127.0.0.1:8654/p/"+rev+"/v1";
      const agent:AgentCandidate={kind:"agent",id:model.id,provider:"pi",model:"inspection",endpoint,revision:rev,keyRequired:false,toolEvents:true,
        flow:{id:"inspection",name:"Inspection",description:"Verify receipt.",endpoint:base,digest:rev,label:"v"+v,current:true,available:true}};
      const observed:AgentRunReceipt={provider:"pi",sessionKey:"session",remoteRunId:"run",servedRevision:rev,status:"completed",traceCoverage:"complete",
        actions:[{tool:"lookup_packet",seq:1,callId:"one",phase:"started",turn:1,request:{packet_id:"RC-18"}},
          {tool:"lookup_packet",seq:2,callId:"one",phase:"completed",turn:1,evidence:{kind:"commissioning-packet",status:"not_found"}}],
        turns:[{turn:1,durationMs:ms,stopReason:"toolUse",requestedTools:[{tool:"lookup_packet",callId:"one"}]},
          {turn:2,durationMs:100,stopReason:"stop",receivedToolResults:[{tool:"lookup_packet",callId:"one",error:false}]}]};
      bench.db.prepare("UPDATE runs SET manifest=? WHERE id=?").run(JSON.stringify({...full.manifest,candidates:[agent]}),id);
      bench.db.prepare("UPDATE results SET record=? WHERE run=?").run(JSON.stringify({...result,agent:observed}),id);
    }
    instrument(baseline,1,1500);instrument(better,2,650);instrument(unsafe,3,450);
    const worker=new TraceReviewWorker(bench.db,bench.expertLog,{readRun:id=>bench.detail(id),review:async()=>assert.fail("Unexpected reviewer inference")});
    const base=bench.detail(baseline),result=base.results[0];
    assert.equal(bench.expertLog.captureTraceFinding(base,result,{reviewer:"trace-performance-reviewer",target:"agent",category:"Runtime performance",
      observation:"The tool selection turn took 1500 ms.",change:"Defer explanations until the lookup returns.",retest:"Compare on case A.",measuredTurns:{slow:1,fast:2},
      citations:[{id:"T1",source:"Turn 1",quote:"1500 ms"}]},{reviewer:"trace-performance-reviewer",version:1,hash:"v1",model:"SME test",
      provider:"local",revision:"v1",status:"reviewed"},"local",""),true);
    worker.stop();
    const entry=present(bench.expertLog.list({run:baseline,status:"pending"},key=>bench.detail(key)).entries.find(e=>e.traceReview));
    const ref={run:baseline,trace:result.trace.id,findingId:entry.id};
    let tests=new ExpertRetests(bench);
    assert.throws(()=>tests.open(ref),/Approve/);
    bench.expertLog.decide({id:entry.id,decision:"approved",category:entry.category,focus:"Compare the same turn and the saved decision."});
    assert.equal(tests.open(ref).verdict,"awaiting");
    const verify=(id:string)=>tests.open({...ref,selection:{run:id,candidate:model.id,measure:"turn-ms"}});
    const priorCalls=calls,good=verify(better);
    assert.equal(good.verdict,"improved",JSON.stringify(good));assert.equal(good.measurement?.after,650);
    assert.equal(good.quality?.verified,good.quality?.total);
    const bad=verify(unsafe);assert.equal(bad.verdict,"mixed",JSON.stringify(bad));assert.ok(bad.quality?.declines.length);
    bench.db.close();bench=open();tests=new ExpertRetests(bench);
    assert.equal(tests.open(ref).trace,bad.trace);assert.equal(tests.open(ref).verdict,"mixed");
    const follow=bench.detail(better),after=follow.results[0];
    const changed=structuredClone(after),last=present(changed.agent?.turns?.at(-1));
    delete last.receivedToolResults;
    bench.db.prepare("UPDATE results SET record=? WHERE run=?").run(JSON.stringify(changed),better);
    assert.equal(verify(better).verdict,"incomparable");
    bench.db.prepare("UPDATE results SET record=? WHERE run=?").run(JSON.stringify({...after,dispatchedMessages:[{role:"user",content:"New case."}]}),better);
    assert.equal(verify(better).verdict,"incomparable");assert.equal(calls,priorCalls);

    await t.test("a verified length stop can recover a final answer while baseline quality stays unscored",()=>{
      const write=(runId:string,r:RunResult)=>{
        bench.db.prepare("UPDATE results SET record=? WHERE run=?").run(JSON.stringify(r),runId);
        // This synthetic fixture replaces a terminal row directly, so rebuild its immutable report fixture as well.
        bench.db.prepare("DELETE FROM run_reports WHERE run=?").run(runId);
      };
      const status=(runId:string,value:"failed"|"completed")=>bench.db.prepare("UPDATE runs SET status=? WHERE id=?").run(value,runId);
      function withoutTools(saved:RunResult) {
        const r=structuredClone(saved),agent=present(r.agent);
        agent.actions=[];agent.turns=[{turn:1,stopReason:"stop",durationMs:120,usage:{outputTokens:10}}];
        return r;
      }
      function lengthLimited(saved:RunResult) {
        const r=structuredClone(saved),agent=present(r.agent);
        agent.status="failed";present(agent.turns?.at(-1)).stopReason="length";
        // Owner sends terminal evidence without the completed-case business payload.
        for(const event of agent.actions)delete event.evidence;
        return {...r,output:null,error:agentNoAnswer,score:null};
      }
      const original=withoutTools(result);
      write(baseline,lengthLimited(original));status(baseline,"failed");
      const current=bench.detail(baseline),failed=current.results[0],finding=present(lengthStopExperiment(failed));
      const source={reviewer:finding.reviewer,version:1,hash:"v1",model:null,provider:"dash",revision:"recorded-length-stop-v1",status:"reviewed" as const};
      assert.ok(bench.expertLog.captureTraceFinding(current,failed,finding,source,"local",""));
      const entry=present(bench.expertLog.list({run:baseline,status:"pending"},key=>bench.detail(key)).entries.find(e=>e.traceReview?.revision===source.revision));
      bench.expertLog.decide({id:entry.id,decision:"approved",category:entry.category,focus:"Test the generation budget."});
      const ref={run:baseline,trace:failed.trace.id,findingId:entry.id};
      const verify=(runId:string)=>tests.open({...ref,selection:{run:runId,candidate:model.id,measure:"answer-completion"}});
      const success=withoutTools(after),wrong=withoutTools(bench.detail(unsafe).results[0]);
      write(better,success);write(unsafe,wrong);
      assert.deepEqual(tests.open(ref).measures.map(m=>m.key),["answer-completion"]);
      const recovered=verify(better);
      assert.equal(recovered.verdict,"improved",JSON.stringify(recovered));
      assert.deepEqual([recovered.measurement?.before,recovered.measurement?.after],[0,1]);
      assert.match(recovered.detail,/correctness stays unscored/);
      const bad=verify(unsafe);assert.equal(bad.verdict,"mixed",JSON.stringify(bad));assert.match(bad.detail,/below threshold.*Exact reference match/);
      write(better,lengthLimited(success));status(better,"failed");
      assert.ok(tests.open(ref).options.some(o=>o.run===better));
      const again=verify(better);assert.equal(again.verdict,"unchanged");assert.equal(again.measurement?.after,0);
      assert.match(again.detail,/also reached a length limit/);
      const otherFailure=lengthLimited(success);present(otherFailure.agent?.turns?.at(-1)).stopReason="error";
      write(better,otherFailure);assert.equal(verify(better).measurement?.after,0);assert.match(verify(better).detail,/agent reported failure/);
      const uncertain={...otherFailure,error:"The deployment could not be reached."};
      write(better,uncertain);assert.equal(verify(better).measurement,undefined);
      write(unsafe,{...wrong,score:null});const noGrade=verify(unsafe);
      assert.equal(noGrade.verdict,"incomparable");assert.equal(noGrade.measurement?.after,1);assert.match(noGrade.detail,/grade is missing/);
      write(better,{...success,dispatchedMessages:[{role:"user",content:"Different public evidence."}]});status(better,"completed");
      assert.equal(verify(better).measurement,undefined);
      write(baseline,lengthLimited(result));write(better,after);
      const uncontrolled=verify(better);assert.equal(uncontrolled.verdict,"incomparable");assert.equal(uncontrolled.measurement?.after,1);
      assert.match(uncontrolled.detail,/Tool requests, returned business facts/);
      assert.equal(bench.detail(baseline).results[0].score,null);assert.equal(calls,priorCalls);
    });
  }finally{bench.db.close();}
});
