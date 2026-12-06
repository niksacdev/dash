import {temporaryDatabaseDirectory} from "./temporary-database-fixture.cjs";
import {test,type TestContext} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {OpikExperiments} from "../lib/opik-experiments.cjs";
import {feedbackNameDigest,TraceIdentityError,type PublishedCase} from "../lib/opik-review-read.cjs";
import {OpikTraceReview} from "../lib/opik-trace-review.cjs";
import {ExpertLog} from "../lib/expert-log.cjs";
import {TraceReviewWorker} from "../lib/trace-review-worker.cjs";
import {traceReviewRemoteSchema} from "../lib/trace-reviewers.cjs";
import type {SyncReceipt} from "../lib/opik-types.cjs";

const privateText="UNTRUSTED_PRIVATE_TOOL_ARGUMENT_OR_SCORE_REASON";
const started="2026-12-05T00:00:00.250Z", ended="2026-12-05T00:00:01.750Z";
const row:PublishedCase={run:"run-1",candidate:"agent/one",caseId:"case-A",localTraceId:"local-A",traceId:"native-A",rootSpan:"span-root",
  projectId:"project-1",project:"DASH",spans:new Map([["span-root","span"],["span-llm","agent-turn/2"],["span-tool","agent-tool/1"]])};
function nativeTrace(){return {id:row.traceId,project_id:row.projectId,start_time:started,end_time:ended,input:{privateText},output:{privateText},
  metadata:{dash_trace_id:row.localTraceId,case_id:row.caseId,candidate_id:row.candidate,secret:privateText},
  feedback_scores:[{name:privateText,value:0.5,reason:privateText,source:"ui",created_by:privateText}]}}

function span(id:string,type:string,extra:Record<string,unknown>={}):Record<string,unknown>{
  return {id,type,project_id:row.projectId,trace_id:row.traceId,start_time:started,end_time:ended,
    name:privateText,input:{privateText},metadata:{privateText},...extra};
}
function nativeSpans(){
  return [span("not-owned","llm",{trace_id:"foreign-id"}),span("span-root","general"),
    span("span-llm","llm",{parent_span_id:"span-root",usage:{completion_tokens:16,prompt_tokens:400}}),
    span("span-tool","tool",{parent_span_id:"span-root",
      output:{outcome:"completed",lookup_status:"found",required_revision_listed_as_signed:false,record:privateText}})];
}
async function remote(t:TestContext) {
  const fixture={trace:nativeTrace(),spans:nativeSpans(),response:200,requests:[] as URL[]};
  const server=createServer((req,res)=>{
    const url=new URL(req.url ?? "/","http://127.0.0.1");fixture.requests.push(url);
    res.setHeader("Content-Type","application/json");
    if(fixture.response!==200){res.writeHead(fixture.response);res.end(JSON.stringify({message:privateText}));return;}
    if(url.pathname.startsWith("/api/v1/private/projects/")){res.end(JSON.stringify({id:row.projectId,name:row.project}));return;}
    if(url.pathname==="/api/v1/private/traces/"+row.traceId){res.end(JSON.stringify(fixture.trace));return;}
    if(url.pathname==="/api/v1/private/spans"){
      const page=Number(url.searchParams.get("page") || 1);
      res.end(JSON.stringify({page,size:100,total:fixture.spans.length,content:fixture.spans.slice((page-1)*100,page*100)}));return;
    }
    res.writeHead(404);res.end(JSON.stringify({message:"unexpected test route"}));
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  t.after(()=>{server.closeAllConnections();server.close();});
  const address=server.address();assert.ok(address && typeof address!=="string");
  return {fixture,apiUrl:"http://127.0.0.1:"+address.port+"/api"};
}

function opik(db:DatabaseSync,apiUrl:string,project="DASH"){
  return new OpikExperiments({db,opikRun:()=>assert.fail("Readback must never re-publish the run."),dataset:()=>assert.fail("Unexpected dataset export.")},
    {env:{DASH_OPIK_API_URL:apiUrl,OPIK_PROJECT_NAME:project}});
}
test("the official Opik SDK projects only bounded journaled evidence and checks the native case, project and span parent",async t=>{
  const {fixture,apiUrl}=await remote(t);
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const service=opik(db,apiUrl);
  const read=(source=row)=>service.readReviewCase(source,AbortSignal.timeout(2000));
  const facts=await read();
  assert.deepEqual(facts,{traceId:row.traceId,localTraceId:row.localTraceId,modelSpans:1,toolSpans:1,
    turns:[{turn:2,durationMs:1500,outputTokens:16}],tools:[{outcome:"completed",lookup:"found",requiredSigned:false}],
    feedback:[{name:"Feedback 1",value:0.5,source:"ui"}],feedbackCount:1});
  assert.doesNotMatch(JSON.stringify(facts),new RegExp(privateText));
  assert.ok(fixture.requests.every(q=>q.searchParams.get("strip_attachments")==="true"));
  assert.ok(fixture.requests.some(q=>q.searchParams.get("trace_id")===row.traceId && q.searchParams.get("project_id")===row.projectId));
  fixture.spans[2].metadata={turn:2,stop_reason:"length",privateText};
  assert.equal((await read()).turns[0].lengthLimited,true);
  fixture.spans[2].metadata={turn:1,stop_reason:"length"};
  assert.equal((await read()).turns[0].lengthLimited,undefined);
  fixture.spans=nativeSpans();
  assert.deepEqual(await read({...row,projectId:undefined}),facts);
  assert.ok(fixture.requests.some(q=>q.pathname.includes("/projects/")));
  for(const change of [{id:"other"},{project_id:"elsewhere"},{metadata:{...nativeTrace().metadata,candidate_id:"agent/two"}}]){
    fixture.trace={...nativeTrace(),...change};
    await assert.rejects(read(),TraceIdentityError);
  }
  fixture.trace=nativeTrace();
  for(const change of [{trace_id:"foreign"},{project_id:"foreign"},{parent_span_id:"other-parent"},{type:"tool"}]){
    fixture.spans=nativeSpans();Object.assign(fixture.spans[2],change);
    await assert.rejects(read(),TraceIdentityError);
  }
  fixture.spans=nativeSpans().slice(0,-1);
  await assert.rejects(read(),error=>!(error instanceof TraceIdentityError) && error instanceof Error && /indexing/.test(error.message));

  // Long or numerous native measurements must still satisfy the downstream reviewer contract.
  const ids=new Map(row.spans);fixture.spans=nativeSpans();fixture.spans[2].duration=86_400_001;
  for(let turn=3;turn<75;turn++){
    const id="extra-"+turn;ids.set(id,"agent-turn/"+turn);fixture.spans.push(span(id,"llm",{parent_span_id:row.rootSpan,duration:25}));
  }
  const bounded=traceReviewRemoteSchema.parse(await read({...row,spans:ids}));
  assert.equal(bounded.turns.length,64);assert.ok(bounded.turns.every(t=>t.turn>2));assert.equal(bounded.modelSpans,73);
});
test("a remote feedback label maps only to a unique grader name published for this trace and destination",async t=>{
  const {apiUrl}=await remote(t);
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const service=opik(db,apiUrl);
  assert.ok(service.config.configured);
  const dest=service.config.key;
  const save=db.prepare("INSERT INTO opik_feedback_pins VALUES(?,?,?,?)");
  const digest=feedbackNameDigest(privateText);
  save.run("foreign",row.traceId,digest,"wrong-destination");
  save.run(dest,"another-case",digest,"wrong-trace");
  const read=async()=>(await service.readReviewCase(row,AbortSignal.timeout(2000))).feedback[0];
  assert.equal((await read()).graderId,undefined);
  save.run(dest,row.traceId,digest,"pinned-v2");
  assert.deepEqual(await read(),{name:"Feedback 1",value:0.5,source:"ui",graderId:"pinned-v2"});
  save.run(dest,row.traceId,digest,"different-v3");
  assert.equal((await read()).graderId,undefined);
});
async function until(fn:()=>boolean){
  const limit=Date.now()+3000;
  while(!fn()){if(Date.now()>limit)assert.fail("Timed out awaiting the durable readback state.");await wait(5);}
}
function localDatabase(path:string) {
  const db=new DatabaseSync(path);
  db.exec("CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE IF NOT EXISTS results(run TEXT,candidate TEXT,case_id TEXT,record TEXT)");
  return db;
}
function published(db:DatabaseSync,key:string){
  const exp="experiment-one",prefix="experiment/"+exp+"/case/"+row.caseId;
  const receipt:SyncReceipt={runId:row.run,projectId:row.projectId,datasetId:"ds",datasetName:"dataset",versionId:"v",version:"1",caseCount:1,
    experiments:[{id:exp,name:"test",candidate:"agent",traces:1,scores:0}],syncedAt:ended};
  const insert=db.prepare("INSERT INTO opik_export_ids VALUES(?,?,?)");
  insert.run(key,"experiment/"+row.run+"/"+row.candidate,exp);insert.run(key,prefix+"/trace",row.traceId);
  for(const [id,keySuffix] of row.spans)insert.run(key,prefix+"/"+keySuffix,id);
  db.prepare("INSERT INTO opik_export_jobs(destination,run,state) VALUES(?,?,'syncing')").run(key,row.run);
  db.prepare("UPDATE opik_export_jobs SET state='synced',receipt=? WHERE destination=? AND run=?").run(JSON.stringify(receipt),key,row.run);
}
test("readback recovers its published run across restart, refuses a different destination and deduplicates native evidence after a lost acknowledgement",async t=>{
  const {fixture,apiUrl}=await remote(t);const dir=mkdtempSync(join(tmpdir(),"dash-native-read-"));
  const file=join(dir,"bench.sqlite");t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let loseAcknowledgement=false;
  function profile(project="DASH"){
    const db=localDatabase(file),service=opik(db,apiUrl,project);
    const worker=new TraceReviewWorker(db,new ExpertLog(db),{busy:()=>true,readRun:()=>assert.fail("Unexpected inference."),
      review:async()=>assert.fail("Unexpected inference.")});
    const native=new OpikTraceReview(db,service,(run,trace,facts)=>{
      worker.enqueueOpik(run,trace,facts);
      if(loseAcknowledgement){loseAcknowledgement=false;throw Error("simulated restart after durable enqueue");}
    },()=>true);
    const count=()=>Number(db.prepare("SELECT count(*) AS n FROM expert_trace_jobs WHERE source='opik'").get()?.n);
    const stage=()=>db.prepare("SELECT state FROM expert_opik_cases").get()?.state;
    return {db,service,worker,native,count,stage,close:async()=>{await native.stop();worker.stop();await worker.whenIdle();db.close();}};
  }
  let p=profile();
  try {
    const cfg=p.service.config;assert.ok(cfg.configured);
    p.db.prepare("INSERT INTO runs VALUES(?,'completed')").run(row.run);
    const record={output:"Ready.",trace:{id:row.localTraceId,caseId:row.caseId,candidateId:row.candidate,runId:row.run}};
    p.db.prepare("INSERT INTO results VALUES(?,?,?,?)").run(row.run,row.candidate,row.caseId,JSON.stringify(record));
    published(p.db,cfg.key);
    assert.equal(p.db.prepare("SELECT run FROM expert_opik_runs").get(),undefined);
    p.worker.admit(row.run);
    assert.equal(p.db.prepare("SELECT run FROM expert_opik_runs").get()?.run,row.run);
    fixture.response=503;p.native.wake();await until(()=>p.stage()==="retry");
    assert.deepEqual(p.native.status(row.run),{ready:0,pending:1,unavailable:0});assert.equal(p.count(),0);
    const attempts=fixture.requests.length;
    await p.close();p=profile("other-project");p.native.wake();await wait(40);
    assert.deepEqual(p.native.status(row.run),{ready:0,pending:0,unavailable:0});assert.equal(fixture.requests.length,attempts);
    await p.close();p=profile();
    fixture.response=403;p.native.retry(row.run);await until(()=>p.stage()==="unavailable");
    assert.equal(p.native.status(row.run).unavailable,1);
    fixture.response=200;loseAcknowledgement=true;p.native.retry(row.run);await until(()=>p.stage()==="retry" && p.count()===1);
    const stored=p.db.prepare("SELECT remote FROM expert_trace_jobs WHERE source='opik'").get()?.remote;
    assert.equal(typeof stored,"string");assert.doesNotMatch(String(stored),new RegExp(privateText));
    await p.close();p=profile();p.native.retry(row.run);await until(()=>p.stage()==="done");
    assert.equal(p.count(),1);assert.deepEqual(p.native.status(row.run),{ready:1,pending:0,unavailable:0});
    fixture.trace.feedback_scores.push({name:"second-score",value:1,reason:privateText,source:"ui",created_by:privateText});
    p.native.retry(row.run,true);await until(()=>p.stage()==="done");assert.equal(p.count(),2,"new human feedback reaches the review queue");
    fixture.trace.feedback_scores.reverse();
    p.native.retry(row.run,true);await until(()=>p.stage()==="done");assert.equal(p.count(),2,"a reordered snapshot reuses its review");
    const completed=fixture.requests.length;
    await p.close();p=profile();p.native.wake();await wait(40);assert.equal(fixture.requests.length,completed);
  } finally {await p.close();}
});

test("a malformed recorded case stays unavailable while healthy siblings and later runs reach readback",async t=>{
  const {apiUrl}=await remote(t);
  const db=localDatabase(":memory:"),service=opik(db,apiUrl);assert.ok(service.config.configured);
  const local=new TraceReviewWorker(db,new ExpertLog(db),{busy:()=>true,readRun:()=>assert.fail(),review:async()=>assert.fail()});
  const native=new OpikTraceReview(db,service,()=>{},()=>true);
  t.after(async()=>{await native.stop();local.stop();await local.whenIdle();db.close();});
  const broken="a-corrupt-run";
  db.prepare("INSERT INTO expert_opik_runs(destination,run) VALUES(?,?)").run(service.config.key,broken);
  const save=db.prepare("INSERT INTO results VALUES(?,?,?,?)");
  save.run(broken,row.candidate,"damaged","{");
  save.run(broken,row.candidate,"sibling",JSON.stringify({trace:{id:"another-local-trace"},output:"ok"}));
  save.run(row.run,row.candidate,row.caseId,JSON.stringify({trace:{id:row.localTraceId},output:null,
    agent:{status:"failed",remoteRunId:"owned-run",servedRevision:"a".repeat(64),turns:[{turn:2,stopReason:"length"}]}}));
  published(db,service.config.key);local.admit(row.run);
  native.wake();await until(()=>db.prepare("SELECT indexed FROM expert_opik_runs WHERE run=?").get(broken)?.indexed===1);
  assert.ok(db.prepare("SELECT 1 FROM expert_opik_cases WHERE run=? AND case_id='sibling'").get(broken));
  assert.equal(db.prepare("SELECT state FROM expert_opik_cases WHERE case_id='damaged'").get()?.state,"unavailable");
  native.wake();await until(()=>native.status(row.run).ready===1);
});
test("an admitted run is indexed on its confirmed export, and startup recovers a confirmation written by another connection",async t=>{
  const {directory:dir,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-native-admission-");
  const file=join(dir,"bench.sqlite");
  const db=localDatabase(file);closeAfterTest(()=>db.close());
  const other=localDatabase(file);closeAfterTest(()=>other.close());
  db.exec("CREATE TABLE expert_trace_runs(run TEXT PRIMARY KEY)");
  const api=opik(db,"http://127.0.0.1:51734/api");const config=api.config;assert.ok(config.configured);
  const worker=()=>new OpikTraceReview(db,api,()=>assert.fail("indexing alone must not dispatch inference"),()=>false);
  const initial=worker();
  db.prepare("INSERT INTO expert_trace_runs VALUES(?)").run(row.run);
  assert.equal(db.prepare("SELECT count(*) AS n FROM expert_opik_runs").get()?.n,0);
  published(db,config.key);
  assert.equal(db.prepare("SELECT indexed FROM expert_opik_runs WHERE run=?").get(row.run)?.indexed,0);
  other.prepare("INSERT INTO expert_trace_runs VALUES(?)").run("other-connection");
  other.prepare("INSERT INTO opik_export_jobs(destination,run,state,receipt) VALUES(?,?,'synced',?)").run(config.key,"other-connection","{}");
  other.prepare("INSERT INTO opik_export_jobs(destination,run,state,receipt) VALUES(?,?,'synced',?)").run(config.key,"history","{}");
  await initial.stop();const reopened=worker();
  assert.deepEqual(db.prepare("SELECT run FROM expert_opik_runs ORDER BY run").all().map(r=>r.run),["other-connection",row.run]);
  await reopened.stop();
});

test("the native reader links verified request, execution and first returned model context only within one case",async t=>{
  const {fixture,apiUrl}=await remote(t);
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const service=opik(db,apiUrl),ref="1a".repeat(12),tool="lookup_packet";
  const published:PublishedCase={...row,spans:new Map([["span-root","span"],["issuer","agent-turn/1"],["execution","agent-tool/5"],
    ["receiver","agent-turn/2"],["repeated","agent-turn/3"]])};
  const call={tool,call_ref:ref,unsafe:privateText},result={...call,error:false};
  const time=(n:number)=>new Date(Date.parse(started)+n).toISOString();
  function reset(){
    Object.assign(fixture.trace.metadata,{agent_trace_coverage:"complete"});
    const model=(id:string,turn:number,start:number,end:number,data:Record<string,unknown>)=>span(id,"llm",
      {parent_span_id:"span-root",metadata:{turn},start_time:time(start),end_time:time(end),...data});
    const issuer=model("issuer",1,0,10,{output:{requested_tools:[call]}});
    const execution=span("execution","tool",{name:tool,parent_span_id:"span-root",input:{call_ref:ref,raw:privateText},
      output:{outcome:"completed",lookup_status:"found",record:privateText},metadata:{event_sequence:5,outcome:"completed",turn:1},
      start_time:time(10),end_time:time(15)});
    const receiver=model("receiver",2,15,20,{input:{received_tool_results:[result]}});
    const repeated=model("repeated",3,20,25,{input:{received_tool_results:[result]}});
    // SDK pagination order is independent of the request and delivery order.
    fixture.spans=[repeated,span("span-root","general"),execution,receiver,issuer];
    return {issuer,execution,receiver,repeated};
  }
  const read=(journal=published)=>service.readReviewCase(journal,AbortSignal.timeout(3000));
  const base={outcome:"completed",lookup:"found",eventSequence:5};
  reset();const verified=await read();
  assert.deepEqual(verified.tools,[{...base,requestTurn:1,receivedTurn:2}]);
  assert.ok(!JSON.stringify(verified).includes(ref) && !JSON.stringify(verified).includes(privateText));
  let data=reset();data.receiver.input={};data.repeated.input={};
  assert.deepEqual((await read()).tools,[{...base,requestTurn:1}]);
  data=reset();data.execution.output={outcome:"failed"};data.execution.metadata={event_sequence:5,outcome:"failed",turn:1};
  data.receiver.input={received_tool_results:[{...result,error:true}]};data.repeated.input={};
  assert.deepEqual((await read()).tools,[{outcome:"failed",eventSequence:5,requestTurn:1,receivedTurn:2}]);
  for(const change of [
    (d:ReturnType<typeof reset>)=>{d.receiver.input={received_tool_results:[{...result,error:true}]};},
    (d:ReturnType<typeof reset>)=>{d.repeated.input={received_tool_results:[{...result,tool:"other_tool"}]};},
    (d:ReturnType<typeof reset>)=>{d.issuer.output={requested_tools:[call,call]};},
    (d:ReturnType<typeof reset>)=>{d.receiver.input={received_tool_results:[result,result]};},
    (d:ReturnType<typeof reset>)=>{d.issuer.output={requested_tools:[{tool}]};},
    (d:ReturnType<typeof reset>)=>{d.receiver.start_time=time(14);},
    (d:ReturnType<typeof reset>)=>{d.execution.start_time=time(9);},
    (d:ReturnType<typeof reset>)=>{d.receiver.metadata={turn:1};},
    ()=>{Object.assign(fixture.trace.metadata,{agent_trace_coverage:"partial"});},
  ]){
    change(reset());assert.deepEqual((await read()).tools,[base]);
  }
  data=reset();data.execution.metadata={event_sequence:6,outcome:"completed",turn:1};
  assert.deepEqual((await read()).tools,[{outcome:"completed",lookup:"found"}]);
  data=reset();
  fixture.spans.push({...data.execution,id:"other-execution",metadata:{event_sequence:6,outcome:"completed",turn:1}});
  const both=new Map(published.spans);both.set("other-execution","agent-tool/6");
  assert.deepEqual((await read({...published,spans:both})).tools,[base,{...base,eventSequence:6}]);
  // A foreign span with the same opaque reference never supplies a delivery to this case.
  data=reset();data.receiver.input={};data.repeated.input={};
  fixture.spans.push({...data.receiver,id:"unpublished",trace_id:"different-trace",input:{received_tool_results:[result]}});
  assert.deepEqual((await read()).tools,[{...base,requestTurn:1}]);
});
