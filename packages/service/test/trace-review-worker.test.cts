import assert from "node:assert/strict";
import {fork} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test,type TestContext} from "node:test";
import {Bench} from "../lib/bench.cjs";
import {TraceReviewWorker} from "../lib/trace-review-worker.cjs";
import type {TraceReviewFinding,TraceReviewerReceipt,TraceReviewRemoteFacts} from "../lib/trace-reviewers.cjs";
import type {LocalCandidate} from "../lib/runtime-types.cjs";
import {inventory,present,reply,withoutPower} from "./runtime-fixtures.cjs";

const grounding:TraceReviewerReceipt={reviewer:"trace-grounding-reviewer",version:1,hash:"ground",model:"synthetic-reviewer",provider:"ollama",revision:"pinned-v1",status:"reviewed"};
const performance:TraceReviewerReceipt={...grounding,reviewer:"trace-performance-reviewer",hash:"performance"};
const finding:TraceReviewFinding={reviewer:grounding.reviewer,target:"model",category:"Source grounding",observation:"The answer omits the authority for the decision.",
  change:"Ask for the authority in the final answer.",retest:"Repeat the case with a different authority.",
  citations:[{id:"E1",source:"Candidate final answer",quote:"Hold."},{id:"E2",source:"Dispatched user request",quote:"Cite the authority."}]};
async function profile(t:TestContext) {
  const dir=mkdtempSync(join(tmpdir(),"dash-trace-review-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"bench.sqlite"),models:LocalCandidate[]=["M1","M2"].map(id=>({kind:"model",provider:"ollama",model:id,id,revision:id+"-1",loaded:true}));
  const adapters={discover:async()=>[inventory(models)],invoke:async()=>reply("Hold.")};
  const open=()=>new Bench(file,adapters,withoutPower);
  const bench=open();
  await bench.refresh();
  const dataset=bench.import("reference","Receiving",["A","B"].map(case_id=>JSON.stringify({case_id,dataset_version:"v1",split:"development",
    prompt:"Cite the authority.",reference:"Hold."})).join("\n"),{industry:"Manufacturing",family:"Quality",category:"Receiving"});
  async function run(){
    const id=bench.start({mode:"dataset",datasetId:dataset,candidateIds:["M1","M2"],datasetScorer:"exact-reference"});
    await present(bench.active).done;return id;
  }
  return {file,open,bench,run};
}
function remote(trace:string):TraceReviewRemoteFacts {
  return {traceId:"native-1",localTraceId:trace,turns:[],tools:[],feedback:[],modelSpans:2,toolSpans:1,feedbackCount:0};
}
test("each admitted lane is reviewed once, skips history, and a simulated native readback can add evidence without replacing SME decisions",async t=>{
  const p=await profile(t),{bench}=p;
  const history=await p.run(),run=await p.run();
  let active=0,max=0,busy=true;const calls:string[]=[];
  const worker=new TraceReviewWorker(bench.db,bench.expertLog,{busy:()=>busy,review:async(_run,r,_signal,opik)=>{
    active++;max=Math.max(max,active);await new Promise<void>(done=>setImmediate(done));
    calls.push(r.candidateId+"/"+r.caseId+"/"+(opik?"opik":"local"));active--;
    return {status:"reviewed",reviewers:[grounding,performance],findings:r.caseId==="A" && r.candidateId==="M1"?[finding]:[]};
  }});
  const detail=bench.detail(run),trace=present(detail.results.find(r=>r.caseId==="A" && r.candidateId==="M1")).trace.id;
  try{
    worker.admit(run);worker.kick();await worker.whenIdle();
    assert.equal(worker.summary(run).local.pending,4);assert.equal(calls.length,0);
    busy=false;worker.kick();await worker.whenIdle();worker.admit(run);worker.kick();await worker.whenIdle();
    assert.equal(max,1);assert.deepEqual([...calls].sort(),["M1/A/local","M1/B/local","M2/A/local","M2/B/local"]);
    assert.equal(worker.admitted(history),false);
    assert.equal(worker.summary(run).local.noFindings,3);
    const original=present(bench.expertLog.list({status:"pending",trace},id=>bench.detail(id)).entries[0]);
    assert.equal(original.score,null);assert.equal(original.threshold,null);assert.equal(original.grader,null);
    assert.equal(original.traceReview?.reviewer,grounding.reviewer);assert.match(original.improvement!.identity,/M1-1/);
    const ref={run,trace,findingId:original.id};
    const notes=()=>bench.expertReceipt(ref);
    assert.equal(notes().evidence[0].value,"Hold.");
    assert.throws(()=>bench.expertReceipt({...ref,trace:"another trace"}),/unavailable/);
    const note={ref,target:"model",reviewer:"Test SME",reason:"Verify who can release the part."};
    bench.saveExpertFeedback(note);assert.equal(bench.saveExpertFeedback(note).feedback.length,1);
    assert.throws(()=>bench.saveExpertFeedback({...note,expectedScore:0}),/Save feedback/);
    bench.expertLog.decide({id:original.id,decision:"approved",category:"Source grounding",focus:"Repeat with a different authority."});
    assert.throws(()=>worker.enqueueOpik(history,trace,remote(trace)),/not been enabled/);
    assert.throws(()=>worker.enqueueOpik(run,trace,remote("foreign")),/different saved/);
    assert.equal(worker.enqueueOpik(run,trace,remote(trace)),true);
    assert.equal(worker.enqueueOpik(run,trace,remote(trace)),false);
    await worker.whenIdle();assert.equal(calls.length,5);
    assert.equal(worker.summary(run).opik.findings,1);assert.equal(worker.summary(run).local.findings,1);
    const approved=bench.expertLog.list({status:"approved",trace},id=>bench.detail(id));assert.equal(approved.total,1);
    assert.equal(approved.entries[0].id,original.id);assert.equal(approved.entries[0].feedbackCount,1);
    assert.equal(bench.expertLog.list({status:"pending",trace},id=>bench.detail(id)).total,0);
    assert.ok(notes().evidence.some(e=>e.label.startsWith("Opik-assisted review")));
  }finally{worker.stop();await worker.whenIdle();bench.db.close();}
});
test("background trace indexing yields after one page and resumes after an early Opik receipt and restart",async t=>{
  const p=await profile(t),run=await p.run(),{bench}=p;
  const db=bench.db,tail=present(bench.detail(run).results.find(r=>r.candidateId==="M2"));
  const add=db.prepare(`INSERT INTO results SELECT run,candidate,?,json_set(record,'$.caseId',?,'$.trace.caseId',?,'$.trace.id',?)
    FROM results WHERE run=? AND candidate='M1' AND case_id='A'`);
  for(let i=0;i<300;i++){const id="batch-"+i;add.run(id,id,id,"trace-"+i,run);}
  db.prepare("INSERT INTO results VALUES(?,'M1','damaged','unreadable')").run(run);
  const deps={busy:()=>true,review:async()=>assert.fail("No reviewer inference while busy")};
  const first=new TraceReviewWorker(db,bench.expertLog,deps);
  first.admit(run);first.kick();await Promise.resolve();
  assert.equal(db.prepare("SELECT indexed FROM expert_trace_runs WHERE run=?").get(run)?.indexed,0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM expert_trace_jobs WHERE run=?").get(run)?.n,128);
  assert.equal(first.enqueueOpik(run,tail.trace.id,remote(tail.trace.id)),true);
  first.stop();await first.whenIdle();db.close();
  const reopened=p.open(),second=new TraceReviewWorker(reopened.db,reopened.expertLog,deps);
  try{
    second.kick();await second.whenIdle();
    assert.equal(reopened.db.prepare("SELECT indexed FROM expert_trace_runs WHERE run=?").get(run)?.indexed,1);
    assert.equal(second.summary(run).local.pending,304);
    assert.equal(second.summary(run).opik.pending,1);
    assert.equal(second.enqueueOpik(run,tail.trace.id,remote(tail.trace.id)),false);
  }finally{second.stop();await second.whenIdle();reopened.db.close();}
});
test("case review reopens pending work, retries only missing roles, and stops writing after shutdown",async t=>{
  const p=await profile(t),run=await p.run();
  const first=new TraceReviewWorker(p.bench.db,p.bench.expertLog,{busy:()=>true,review:async()=>{throw Error("Unexpected dispatch");}});
  first.admit(run);first.kick();await first.whenIdle();first.stop();p.bench.db.close();
  const bench=p.open(),trace=bench.detail(run).results[0].trace.id;
  let modelAvailable=false;
  const seen:string[][]=[];
  const worker=new TraceReviewWorker(bench.db,bench.expertLog,{review:async(_run,r,_signal,_remote,skip=[])=>{
    if(r.trace.id!==trace)return {status:"reviewed",findings:[],reviewers:[grounding,performance]};
    seen.push([...skip]);
    if(!modelAvailable)return {status:"partial",findings:[finding],reviewers:[grounding,{...performance,status:"unavailable",issue:"model_unavailable",reason:"Load a local reviewer."}]};
    return {status:"reviewed",findings:[],reviewers:[performance]};
  }});
  try{
    worker.kick();await worker.whenIdle();
    assert.equal(worker.summary(run).local.reviewed,3);assert.equal(worker.summary(run).local.partial,1);
    assert.equal(worker.summary(run).local.modelUnavailable,1);
    const list=bench.expertLog.list({status:"pending",trace},id=>bench.detail(id));assert.equal(list.total,1);
    modelAvailable=true;bench.expertLog.list({status:"pending",trace,retryTraceReviews:true},id=>bench.detail(id));await worker.whenIdle();
    assert.deepEqual(seen,[[],[grounding.reviewer]]);
    assert.equal(worker.summary(run).local.findings,1);assert.equal(worker.summary(run).local.reviewed,4);
    worker.stop();await worker.whenIdle();
    let begin!:()=>void;const started=new Promise<void>(resolve=>{begin=resolve;});
    const closing=new TraceReviewWorker(bench.db,bench.expertLog,{review:async(_r,_s,signal)=>{
      begin();await new Promise<void>(resolve=>signal.addEventListener("abort",()=>resolve(),{once:true}));
      return {status:"reviewed",findings:[finding],reviewers:[grounding]};
    }});
    closing.enqueueOpik(run,trace,remote(trace));await started;closing.stop();await closing.whenIdle();
    assert.equal(closing.summary(run).opik.pending,1);assert.equal(closing.summary(run).opik.findings,0);
  }finally{worker.stop();await worker.whenIdle();bench.db.close();}
});
test("an interrupted finding write resumes from the durable reviewer result without running that reviewer again",async t=>{
  const p=await profile(t),run=await p.run(),trace=p.bench.detail(run).results[0].trace.id;
  const calls=new Map<string,number>();
  const review=async(_run:unknown,r:{trace:{id:string}})=>{
    calls.set(r.trace.id,(calls.get(r.trace.id) ?? 0)+1);
    return {status:"reviewed" as const,findings:r.trace.id===trace?[finding]:[],reviewers:[grounding]};
  };
  const worker=new TraceReviewWorker(p.bench.db,p.bench.expertLog,{review});
  p.bench.db.exec("CREATE TRIGGER fail_trace_save BEFORE INSERT ON expert_trace_evidence BEGIN SELECT RAISE(ABORT,'simulated disk failure'); END;");
  worker.admit(run);worker.kick();await worker.whenIdle();worker.stop();
  assert.equal(calls.get(trace),1);
  assert.equal(p.bench.expertLog.list({status:"pending",run},id=>p.bench.detail(id)).total,0);
  p.bench.db.close();
  const reopened=p.open();
  const resumed=new TraceReviewWorker(reopened.db,reopened.expertLog,{review});
  try{
    reopened.db.exec("DROP TRIGGER fail_trace_save");
    resumed.kick();await resumed.whenIdle();assert.equal(calls.get(trace),1);
    assert.equal(resumed.summary(run).local.reviewed,4);
    assert.equal(reopened.expertLog.list({status:"pending",run},id=>reopened.detail(id)).total,1);
    assert.equal(reopened.expertLog.list({status:"pending",run:"different run"},id=>reopened.detail(id)).total,0);
    // A malformed persisted receipt is isolated and cannot starve the next candidate.
    const sibling=present(reopened.detail(run).results.find(row=>row.trace.id!==trace));
    reopened.db.prepare("UPDATE expert_trace_jobs SET due=0,receipts=? WHERE run=? AND trace=?").run("invalid JSON",run,trace);
    reopened.db.prepare("UPDATE expert_trace_jobs SET due=0,receipts='[]' WHERE run=? AND trace=?").run(run,sibling.trace.id);
    resumed.kick();await resumed.whenIdle();
    assert.equal(calls.get(trace),1);assert.equal(calls.get(sibling.trace.id),2);assert.equal(resumed.summary(run).local.unavailable,1);
  }finally{resumed.stop();reopened.db.close();}
});

test("a saved role and its approved finding survive shutdown during the second role without repeating the confirmed call",async t=>{
  const p=await profile(t),run=await p.run(),trace=p.bench.detail(run).results[0].trace.id;
  let entered!:()=>void,groundingCalls=0,performanceCalls=0;
  const runningSecond=new Promise<void>(resolve=>{entered=resolve;});
  const first=new TraceReviewWorker(p.bench.db,p.bench.expertLog,{
    review:async(_run,r,signal,_remote,skip=[],progress)=>{
      if(r.trace.id!==trace)return {status:"reviewed",findings:[],reviewers:[grounding,performance]};
      assert.deepEqual(skip,[]);assert.ok(progress);
      groundingCalls++;progress.save(grounding,finding);
      performanceCalls++;entered();
      await new Promise<void>((_,reject)=>signal.addEventListener("abort",()=>reject(Error("interrupted")),{once:true}));
      return assert.fail("The original second review was interrupted.");
    }});
  first.admit(run);first.kick();await runningSecond;
  const entry=present(p.bench.expertLog.list({status:"pending",trace},id=>p.bench.detail(id)).entries[0]);
  assert.equal(entry.traceReview?.reviewer,grounding.reviewer);
  p.bench.expertLog.decide({id:entry.id,decision:"approved",category:"Source grounding",focus:"Rerun with a new authority."});
  // Observe the receipt through an independent SQLite connection before graceful shutdown can write.
  const observer=p.open();
  const phase=observer.db.prepare("SELECT role_progress,response FROM expert_trace_jobs WHERE run=? AND trace=?").get(run,trace);
  assert.equal(phase?.response,null);assert.deepEqual(JSON.parse(String(phase?.role_progress)),{status:"reviewed",reviewers:[grounding],findings:[finding]});
  observer.db.close();
  first.stop();await first.whenIdle();p.bench.db.close();
  const reopened=p.open();
  const resumed=new TraceReviewWorker(reopened.db,reopened.expertLog,{
    review:async(_run,r,_signal,_remote,skip=[],progress)=>{
      if(r.trace.id!==trace)return {status:"reviewed",findings:[],reviewers:[grounding,performance]};
      assert.deepEqual(skip,[grounding.reviewer]);assert.equal(progress?.priorGrounding,"finding");
      if(!skip.includes(grounding.reviewer))groundingCalls++;
      performanceCalls++;progress?.save(performance);
      return {status:"reviewed",findings:[],reviewers:[performance]};
    }});
  try{
    resumed.kick();await resumed.whenIdle();
    assert.equal(groundingCalls,1);assert.equal(performanceCalls,2);
    assert.equal(resumed.summary(run,trace).local.findings,1);assert.equal(resumed.summary(run,trace).local.reviewed,1);
    assert.equal(reopened.expertLog.list({status:"approved",trace},id=>reopened.detail(id)).entries[0].id,entry.id);
    assert.equal(reopened.db.prepare("SELECT role_progress FROM expert_trace_jobs WHERE run=? AND trace=?").get(run,trace)?.role_progress,null);
  }finally{resumed.stop();await resumed.whenIdle();reopened.db.close();}
});

test("two timing boundaries support one approved experiment on the same two agent turns",async t=>{
  const p=await profile(t),run=await p.run(),bench=p.bench;
  const worker=new TraceReviewWorker(bench.db,bench.expertLog,{busy:()=>true,review:async()=>assert.fail()});
  try{
    const detail=bench.detail(run),r=detail.results[0];
    const local:TraceReviewFinding={...finding,reviewer:performance.reviewer,category:"Runtime performance",
      measuredTurns:{slow:1,fast:2},observation:"25,358 ms compared with 4,379 ms.",citations:[{id:"E1",source:"Model turn 1",quote:"25,358 ms"}]};
    bench.expertLog.captureTraceFinding(detail,r,local,performance,"local","");
    const first=bench.expertLog.list({status:"pending",trace:r.trace.id},id=>bench.detail(id)).entries.find(e=>e.traceReview);
    assert.ok(first);
    bench.expertLog.decide({id:first.id,decision:"approved",category:first.category,focus:"Keep the required business decision."});
    bench.expertLog.captureTraceFinding(detail,r,{...local,observation:"25,526 ms compared with 4,380 ms.",retest:"Another phrasing.",
      citations:[{id:"E9",source:"Opik model span · turn 1",quote:"25,526 ms"}]},performance,"opik","native-digest");
    const approved=bench.expertLog.list({status:"approved",trace:r.trace.id},id=>bench.detail(id));
    assert.equal(approved.total,1);assert.equal(approved.entries[0].id,first.id);
    assert.deepEqual(approved.entries[0].traceReview?.measuredTurns,{slow:1,fast:2});
    assert.ok(!bench.expertLog.list({status:"pending",trace:r.trace.id},id=>bench.detail(id)).entries.some(e=>e.traceReview));
    assert.equal(bench.db.prepare("SELECT count(*) AS n FROM expert_trace_evidence WHERE observation=?").get(first.id)?.n,2);
  }finally{worker.stop();await worker.whenIdle();bench.db.close();}
});

test("a killed reviewer process resumes a confirmed clean grounding verdict and a changed case cannot reuse it",async t=>{
  const p=await profile(t),run=await p.run(),trace=p.bench.detail(run).results[0].trace.id;
  p.bench.db.close();
  const child=fork(join(__dirname,"trace-role-interrupt.cjs"),[p.file,run,trace],{stdio:["ignore","ignore","pipe","ipc"]});
  const exited=once(child,"exit");
  t.after(async()=>{if(child.exitCode===null && child.signalCode===null){child.kill("SIGKILL");await exited;}});
  assert.equal((await once(child,"message",{signal:AbortSignal.timeout(15000)}))[0],"second-role-started");
  assert.equal(child.kill("SIGKILL"),true);
  const [code,signal]=await exited;
  assert.ok(signal==="SIGKILL" || (process.platform==="win32" && typeof code==="number" && code!==0),
    "The reviewer must terminate before the workspace is reopened.");
  const bench=p.open();let resumed=0,remoteCount=0;
  const worker=new TraceReviewWorker(bench.db,bench.expertLog,{review:async(_run,r,_signal,native,skip=[],progress)=>{
    if(r.trace.id!==trace)return {status:"reviewed",reviewers:[grounding,performance],findings:[]};
    if(native){
      remoteCount++;
      if(remoteCount===1){
        assert.equal(progress?.localGrounding?.traceId,trace);assert.equal(progress?.localGrounding?.receipt.hash,"child-test");
        assert.equal(progress?.localGrounding?.finding,undefined);
      }else assert.equal(progress?.localGrounding,undefined);
      return {status:"reviewed",reviewers:[grounding,performance],findings:[]};
    }
    resumed++;assert.deepEqual(skip,[grounding.reviewer]);assert.equal(progress?.priorGrounding,"no-finding");
    return {status:"reviewed",reviewers:[performance],findings:[]};
  }});
  try{
    worker.kick();await worker.whenIdle();assert.equal(resumed,1);
    assert.equal(worker.summary(run,trace).local.noFindings,1);
    worker.enqueueOpik(run,trace,remote(trace));await worker.whenIdle();
    bench.db.prepare("UPDATE results SET record=json_set(record,'$.output','Changed public answer') WHERE run=? AND json_extract(record,'$.trace.id')=?").run(run,trace);
    worker.enqueueOpik(run,trace,{...remote(trace),modelSpans:4});await worker.whenIdle();
    assert.equal(remoteCount,2);
  }finally{worker.stop();await worker.whenIdle();bench.db.close();}
});
test("insufficient evidence remains distinct from clean reviews for both mixed and unavailable roles",async t=>{
  const p=await profile(t),run=await p.run(),[mixed,empty]=p.bench.detail(run).results.map(r=>r.trace.id);
  const calls=new Map<string,number>();
  const worker=new TraceReviewWorker(p.bench.db,p.bench.expertLog,{review:async(_run,r,_s,_remote,_skip,progress)=>{
    const trace=r.trace.id;calls.set(trace,(calls.get(trace) ?? 0)+1);
    const insufficient={...grounding,status:"unavailable" as const,issue:"insufficient_evidence" as const};
    const other=trace===empty?{...insufficient,reviewer:performance.reviewer}:performance;
    const first=trace===mixed || trace===empty ? insufficient : grounding;
    progress?.save(first);progress?.save(other);
    return {status:trace===empty?"unavailable":trace===mixed?"partial":"reviewed",reviewers:[first,other],findings:[]};
  }});
  try{
    worker.admit(run);worker.kick();await worker.whenIdle();worker.retry(run);await worker.whenIdle();
    const mixedCoverage=worker.summary(run,mixed).local,none=worker.summary(run,empty).local;
    assert.equal(mixedCoverage.partial,1);assert.equal(none.unavailable,1);
    for(const coverage of [mixedCoverage,none]){assert.equal(coverage.insufficientEvidence,1);assert.equal(coverage.noFindings,0);}
    assert.equal(calls.get(mixed),1);assert.equal(calls.get(empty),1);
    assert.equal(worker.summary(run).local.noFindings,2);
  }finally{worker.stop();await worker.whenIdle();p.bench.db.close();}
});

test("a storage interruption after one role prevents the next call and replays the journal before resuming",async t=>{
  const p=await profile(t),run=await p.run(),trace=p.bench.detail(run).results[0].trace.id;
  let firstCalls=0,nextCalls=0;
  const openWorker=(bench:Bench)=>new TraceReviewWorker(bench.db,bench.expertLog,{
    review:async(_run,result,_signal,_remote,skip=[],progress)=>{
      if(result.trace.id!==trace)return {status:"reviewed",reviewers:[grounding,performance],findings:[]};
      assert.ok(progress);
      if(!skip.includes(grounding.reviewer)){
        firstCalls++;progress.save(grounding,finding);
      }
      nextCalls++;progress.save(performance);
      return {status:"reviewed",reviewers:[performance],findings:[]};
    }});
  const initial=openWorker(p.bench);
  p.bench.db.exec("CREATE TRIGGER block_role_materialization BEFORE INSERT ON expert_trace_evidence BEGIN SELECT RAISE(ABORT,'simulated disk failure'); END");
  initial.admit(run);initial.kick();await initial.whenIdle();
  assert.deepEqual([firstCalls,nextCalls],[1,0]);
  const saved=p.bench.db.prepare("SELECT role_progress FROM expert_trace_jobs WHERE trace=?").get(trace);
  assert.deepEqual(JSON.parse(String(saved?.role_progress)).findings,[finding]);
  initial.stop();p.bench.db.close();
  const bench=p.open(),resumed=openWorker(bench);
  try{
    bench.db.exec("DROP TRIGGER block_role_materialization");
    resumed.kick();await resumed.whenIdle();
    assert.deepEqual([firstCalls,nextCalls],[1,1]);assert.equal(resumed.summary(run,trace).local.reviewed,1);
    assert.equal(bench.expertLog.list({status:"pending",trace},id=>bench.detail(id)).entries.length,1);
  } finally {resumed.stop();bench.db.close();}
});
