import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {pathToFileURL} from "node:url";
import {Bench} from "../lib/bench.cjs";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import {setImmediate as tick} from "node:timers/promises";
import {temporaryDatabaseDirectory} from "./temporary-database-fixture.cjs";

function gate() {
  let open!: () => void;
  const promise = new Promise<void>(resolve => {open = resolve;});
  return {open, promise};
}
const cases = ["private-case-one","private-case-two","private-case-three"];
const noFailure = (error: unknown) => { throw error; };

test("a blocked target leaves the other slot available, with fair target selection and ordered cases", {timeout:10000}, async () => {
  const {runCaseQueue} = await import("../lib/effect-case-queue.mjs");
  const release = gate(), remainder = gate();
  const targets = ["slow","fast","third"].map(candidateId => ({candidateId,limit:1}));
  const started: string[] = [];
  let active = 0, peak = 0;
  const live = new Set<string>();
  const promise = runCaseQueue({databaseFile:":memory:",runId:"bounded",caseIds:cases,targets,limit:2,signal:new AbortController().signal},async (target,id) => {
    started.push(target+":"+id);
    assert.ok(!live.has(target));
    live.add(target);
    peak = Math.max(peak, ++active);
    if (target === "slow" && id === cases[0]) await release.promise;
    await tick();
    active--;
    live.delete(target);
    if (started.filter(s=>!s.startsWith("slow:")).length === 6) remainder.open();
  },noFailure);
  try {
    await Promise.race([remainder.promise, promise]);
    const other = started.filter(s=>!s.startsWith("slow:"));
    assert.deepEqual(other,cases.flatMap(id=>["fast:"+id,"third:"+id]));
    assert.deepEqual(started.filter(s=>s.startsWith("slow:")),["slow:"+cases[0]]);
  } finally {release.open(); await promise;}
  assert.deepEqual(started.filter(s=>s.startsWith("slow:")),cases.map(id=>"slow:"+id));
  assert.equal(peak,2);
});

test("an admitted target can handle two ordered cases before the first finishes", {timeout:10000}, async () => {
  const {runCaseQueue} = await import("../lib/effect-case-queue.mjs");
  const release=gate(), pair=gate();
  const started:string[]=[];
  const done=runCaseQueue({databaseFile:":memory:",runId:"combined",caseIds:cases,targets:[{candidateId:"one",limit:2}],limit:4,signal:new AbortController().signal},async (_,id)=>{
    started.push(id);
    if(started.length===2)pair.open();
    if(started.length<=2)await release.promise;
  },noFailure);
  try {await Promise.race([pair.promise,done]);assert.deepEqual(started,cases.slice(0,2));}
  finally {release.open();await done;}
  assert.deepEqual(started,cases);
});

for (const mode of ["abort","failure"] as const) {
  test("case queue drains a non-cancelable adapter on "+mode+" without dispatching more cases", {timeout:10000}, async () => {
    const {runCaseQueue} = await import("../lib/effect-case-queue.mjs");
    const controller=new AbortController(), begun=gate(), trigger=gate(), release=gate(), failed=gate();
    const error=new Error("PRIVATE_PROVIDER_FAILURE");
    const failCalls:unknown[]=[];
    const started:string[]=[];
    const task=runCaseQueue({databaseFile:":memory:",runId:mode,caseIds:cases,targets:[{candidateId:"one",limit:2}],limit:2,signal:controller.signal},async(_,id)=>{
      started.push(id);
      if(started.length===2)begun.open();
      if(mode==="failure" && id===cases[0]) {await trigger.promise;throw error;}
      await release.promise;
    },reason=>{failCalls.push(reason);failed.open();controller.abort();});
    let settled=false;
    const disposition=task.then(()=>({ok:true as const}),reason=>({ok:false as const,reason})).finally(()=>{settled=true;});
    try {
      await Promise.race([begun.promise,disposition]);
      if (mode==="abort") controller.abort();
      else {trigger.open();await Promise.race([failed.promise,disposition]);}
      await tick();
      assert.equal(settled,false);
      assert.deepEqual(started,cases.slice(0,2));
    } finally {trigger.open();release.open();}
    const result=await disposition;
    assert.deepEqual(started,cases.slice(0,2));
    assert.deepEqual(failCalls,mode==="failure"?[error]:[]);
    if(mode==="failure") assert.deepEqual(result,{ok:false,reason:error});
    else assert.deepEqual(result,{ok:true});
  });
}

test("a failing SQLite claim stops new dispatch and drains active calls while a healthy long-running queue completes", {timeout:30000}, async t=>{
  const {runCaseQueue}=await import("../lib/effect-case-queue.mjs");
  const {directory,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-queue-claim-");
  const stdout=t.mock.method(console,"log",()=>{}), stderr=t.mock.method(console,"error",()=>{});
  const databaseFile=join(directory,"jobs.sqlite"),inspect=new DatabaseSync(databaseFile);
  closeAfterTest(()=>inspect.close());
  const options={databaseFile,runId:"blocked-claim",caseIds:["first","next"],limit:2,signal:new AbortController().signal,
    targets:[{candidateId:"healthy",limit:1},{candidateId:"blocked",limit:1}]};
  const entered=gate(), release=gate(),failed=gate();
  const controlFailures:unknown[]=[], errors:unknown[]=[], started:string[]=[];
  const control=runCaseQueue({...options,databaseFile:":memory:",runId:"control",caseIds:["only"],targets:options.targets.slice(0,1)},
    async()=>{entered.open();await release.promise;},reason=>{controlFailures.push(reason);});
  await Promise.race([entered.promise,control]);
  let settled=false;
  const task=runCaseQueue({...options,onReady:()=>{
    inspect.exec(`CREATE TRIGGER block_claim BEFORE UPDATE OF acquired_by ON dash_case_queue
      WHEN OLD.queue_name='1:blocked-claim' AND NEW.acquired_by IS NOT NULL
      BEGIN SELECT RAISE(ABORT,'Synthetic unavailable claim'); END`);
  }},async(target,id)=>{started.push(target+":"+id);await release.promise;},error=>{errors.push(error);failed.open();});
  const result=task.then(()=>undefined,error=>error).finally(()=>{settled=true;});
  try {
    await Promise.race([failed.promise,result]);
    assert.deepEqual(started,["healthy:first"]);
    assert.equal(settled,false,"The failed queue must still drain its admitted handler");
    assert.equal(errors.length,1);
    assert.match(String(errors[0]),/claim a scheduled case/);
    assert.deepEqual(controlFailures,[],"A claimed case has no acquisition deadline");
  } finally {release.open();}
  assert.equal(await result,errors[0]);
  await control;
  assert.deepEqual(started,["healthy:first"]);
  assert.equal(inspect.prepare("SELECT COUNT(*) AS n FROM dash_case_queue").get()?.n,0);
  assert.deepEqual(controlFailures,[]);
  assert.equal(stdout.mock.callCount()+stderr.mock.callCount(),0,"Storage details must stay out of CI output");
});

test("file-backed queues hold only ordinals, retire finished work, and purge only matching terminal run queues", {timeout:10000}, async t => {
  const {runCaseQueue} = await import("../lib/effect-case-queue.mjs");
  const {directory,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-case-queue-");
  const databaseFile=join(directory,"jobs.sqlite");
  const inspect=new DatabaseSync(databaseFile);
  closeAfterTest(()=>inspect.close());
  inspect.exec("CREATE TABLE runs(id TEXT PRIMARY KEY,status TEXT); INSERT INTO runs VALUES('current','running'),('live','running'),('orphan','interrupted'),('complete','completed')");
  const release=gate(),entered=gate(),calls:string[]=[];
  const options={databaseFile,runId:"current",caseIds:cases,targets:[{candidateId:"private-provider-id",limit:1}],limit:1,signal:new AbortController().signal};
  const first=runCaseQueue(options,async (_,id)=>{calls.push(id);entered.open();await release.promise;},noFailure);
  try {
    await Promise.race([entered.promise,first]);
    const metadata=inspect.prepare("SELECT queue_name,id,element,last_failure FROM dash_case_queue ORDER BY sequence").all();
    assert.deepEqual(metadata.map(r=>r.element),["0","1","2"]);
    assert.doesNotMatch(JSON.stringify(metadata),/private-case|private-provider/);
    const fake=inspect.prepare("INSERT INTO dash_case_queue(id,queue_name,element,state,attempts,created_at,updated_at,visible_at) VALUES(?,?,'0','pending',0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
    for(const id of ["live","orphan","complete","missing"])fake.run("id-"+id,"0:"+id);
  } finally {release.open(); await first;}
  assert.deepEqual(calls,cases);
  assert.equal(inspect.prepare("SELECT count(*) AS n FROM dash_case_queue WHERE queue_name='0:current'").get()?.n,0);
  const nextCalls:string[]=[];
  await runCaseQueue({...options,runId:"next",caseIds:["one"]},async (_,id)=>{nextCalls.push(id);},noFailure);
  assert.deepEqual(nextCalls,["one"]);
  assert.deepEqual(inspect.prepare("SELECT queue_name FROM dash_case_queue ORDER BY queue_name").all().map(r=>r.queue_name),["0:live","0:missing"]);
});


test("after process loss Bench marks the run interrupted and a new queue never dispatches its pending cases", {timeout:15000}, async t => {
  const {runCaseQueue}=await import("../lib/effect-case-queue.mjs");
  const {directory,closeAfterTest}=temporaryDatabaseDirectory(t,"dash-queue-interrupted-");
  const file=join(directory,"bench.sqlite");
  const initial=new Bench(file);
  initial.db.exec("INSERT INTO runs VALUES('stale','2026-01-01','running','{}'); CREATE TABLE observed(id TEXT)");
  initial.db.close();
  const program=`
    import {DatabaseSync} from "node:sqlite";
    const {runCaseQueue}=await import(process.argv[1]);
    const file=process.argv[2], receipts=new DatabaseSync(file);
    await runCaseQueue({databaseFile:file,runId:"stale",caseIds:["first","second"],targets:[{candidateId:"one",limit:1}],limit:1,signal:new AbortController().signal},async(_,id)=>{
      receipts.prepare("INSERT INTO observed VALUES(?)").run(id);
      process.send("claimed");
      await new Promise(()=>{});
    },error=>{throw error;});
  `;
  const child=spawn(process.execPath,["--input-type=module","--eval",program,pathToFileURL(require.resolve("../lib/effect-case-queue.mjs")).href,file],{stdio:["ignore","ignore","inherit","ipc"]});
  const exited=once(child,"exit");
  try {
    const [message]=await Promise.race([once(child,"message",{signal:AbortSignal.timeout(8000)}),exited]);
    assert.equal(message,"claimed");
  } finally {
    if(child.exitCode===null && child.signalCode===null)child.kill("SIGKILL");
    await exited;
  }
  const reopened=new Bench(file);
  closeAfterTest(()=>reopened.db.close());
  assert.equal(reopened.db.prepare("SELECT status FROM runs WHERE id='stale'").get()?.status,"interrupted");
  assert.equal(reopened.db.prepare("SELECT count(*) AS n FROM dash_case_queue").get()?.n,2);
  await runCaseQueue({databaseFile:file,runId:"new",caseIds:["new-case"],targets:[{candidateId:"one",limit:1}],limit:1,signal:new AbortController().signal},async(_,id)=>{
    reopened.db.prepare("INSERT INTO observed VALUES(?)").run(id);
  },noFailure);
  assert.deepEqual(reopened.db.prepare("SELECT id FROM observed ORDER BY rowid").all().map(r=>r.id),["first","new-case"]);
  assert.equal(reopened.db.prepare("SELECT count(*) AS n FROM dash_case_queue").get()?.n,0);
});
