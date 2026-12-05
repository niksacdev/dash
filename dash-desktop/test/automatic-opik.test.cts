import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {AutomaticOpik} from "../lib/automatic-opik.cjs";
import {configuration} from "../lib/opik-experiments.cjs";
import {OpikSyncFailure,type SyncControl} from "../lib/opik-types.cjs";

const configured=configuration({DASH_OPIK_API_URL:"http://127.0.0.1:51734/api",OPIK_API_KEY:"sensitive-key"});
const defaults={pollIntervalMs:0};
function open(file=":memory:"){
  const db=new DatabaseSync(file);
  db.exec("CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,created TEXT,status TEXT,manifest TEXT); CREATE TABLE IF NOT EXISTS results(run TEXT,candidate TEXT)");
  return db;
}
function add(db:DatabaseSync,run:string,fixture=false){
  db.prepare("INSERT INTO runs VALUES(?,?,?,?)").run(run,"2026-12-05","queued",JSON.stringify({fixture}));
}
function record(db:DatabaseSync,run:string,status="completed"){
  db.prepare("INSERT INTO results VALUES(?,?)").run(run,"recorded");
  db.prepare("UPDATE runs SET status=? WHERE id=?").run(status,run);
}

test("a live launch transaction pins only future real runs, then waits for locally recorded cases",async t=>{
  const db=open();t.after(()=>db.close());
  add(db,"historical");record(db,"historical");
  const sent:string[]=[];
  const auto=new AutomaticOpik(db,{config:configured,sync:async (run,control)=>{control.check();sent.push(run);}},defaults);
  assert.deepEqual(auto.settings(),{enabled:true,configured:true,apiUrl:"http://127.0.0.1:51734/api",workspace:"default",project:"DASH"});
  add(db,"live");add(db,"fixture",true);record(db,"fixture");
  db.exec("BEGIN");add(db,"rolled-back");db.exec("ROLLBACK");
  auto.start();await auto.wake();
  assert.deepEqual(sent,[]);
  assert.equal(auto.status("live").state,"queued");
  assert.equal(auto.status("rolled-back").state,"not-enrolled");
  assert.equal(auto.status("historical").state,"not-enrolled");
  assert.equal(auto.status("fixture").state,"not-enrolled");
  record(db,"live");
  add(db,"interrupted");record(db,"interrupted","interrupted");
  add(db,"empty");db.exec("UPDATE runs SET status='failed' WHERE id='empty'");
  await Promise.all([auto.wake(),auto.wake()]);
  assert.deepEqual(sent,["interrupted","live"]);assert.equal(auto.status("live").state,"synced");
  assert.match(auto.status("empty").message,/No candidate case/);
  await auto.wake();assert.equal(sent.length,2);await auto.stop();
});

test("offline retry and preference survive restart; a changed destination receives none of its predecessor's runs",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"dash-auto-opik-")),file=join(dir,"profile.sqlite");t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let now=1000,db=open(file),sends=0;
  const base={...defaults,now:()=>now};
  let auto=new AutomaticOpik(db,{config:configured,sync:async()=>{sends++;throw new OpikSyncFailure("Opik temporarily unavailable.",true);}},base);
  auto.start();await auto.wake();add(db,"retry");record(db,"retry");await auto.wake();
  assert.equal(sends,1);
  assert.deepEqual(auto.status("retry"),{state:"retrying",attempts:1,nextAttemptAt:new Date(16000).toISOString(),message:"Opik temporarily unavailable."});
  await auto.wake();assert.equal(sends,1);
  await auto.stop();db.close();now=18000;
  db=open(file);
  const other=configuration({DASH_OPIK_API_URL:"https://example.org/api",OPIK_PROJECT_NAME:"unrelated"});
  auto=new AutomaticOpik(db,{config:other,sync:async()=>assert.fail("redirected an existing run")},base);
  auto.start();await auto.wake();assert.equal(auto.status("retry").state,"destination-changed");
  await auto.stop();db.close();
  db=open(file);auto=new AutomaticOpik(db,{config:configured,sync:async()=>{sends++;}},base);
  auto.start();await auto.wake();
  assert.equal(sends,2);assert.equal(auto.status("retry").state,"synced");
  add(db,"waiting");auto.setEnabled(false);assert.equal(auto.status("waiting").state,"paused");
  await auto.stop();db.close();
  db=open(file);auto=new AutomaticOpik(db,{config:configured,sync:async()=>assert.fail("opted out")},base);
  assert.equal(auto.settings().enabled,false);
  add(db,"disabled");record(db,"disabled");record(db,"waiting");auto.setEnabled(true);
  auto.start();await auto.wake();
  assert.equal(auto.status("disabled").state,"not-enrolled");assert.equal(auto.status("waiting").state,"paused");
  await auto.stop();db.close();
});

test("no explicit destination never enrolls runs; permanent and unexpected failures stay local and sanitized",async t=>{
  const db=open();t.after(()=>db.close());
  const none=new AutomaticOpik(db,{config:configuration({OPIK_API_KEY:"cloud-key"}),sync:async()=>assert.fail("cloud fallback")},defaults);
  none.start();add(db,"offline");record(db,"offline");await none.wake();await none.stop();
  const calls:string[]=[];
  const svc=new AutomaticOpik(db,{config:configured,sync:async(run)=>{
    calls.push(run);
    if(run==="credentials")throw new OpikSyncFailure("Opik returned HTTP 401. Check your credentials.");
    throw Error("untrusted-key-and-private-path");
  }},defaults);
  svc.start();await svc.wake();
  for(const run of ["credentials","unexpected"]){add(db,run);record(db,run);}
  await svc.wake();await svc.wake();
  assert.deepEqual(calls,["credentials","unexpected"]);
  assert.equal(svc.status("credentials").state,"action-required");
  assert.match(svc.status("credentials").message,/HTTP 401/);
  assert.doesNotMatch(svc.status("unexpected").message,/private-path/);
  assert.equal(svc.status("offline").state,"not-enrolled");
  await svc.stop();
});

test("opting out aborts an in-flight request and never advances the remaining queue, including after immediate opt-in",async t=>{
  const db=open();t.after(()=>db.close());
  const calls:string[]=[];
  let announced!:()=>void;
  const entered=new Promise<void>(resolve=>{announced=resolve;});
  const svc=new AutomaticOpik(db,{config:configured,sync:async(run,control)=>{
    calls.push(run);control.check();announced();
    await new Promise<void>((_,reject)=>control.signal.addEventListener("abort",()=>reject(Error("stopped")),{once:true}));
  }},defaults);
  for(const run of ["first","second"]){add(db,run);record(db,run);}
  svc.start();await entered;
  assert.equal(svc.status("first").state,"syncing");
  svc.setEnabled(false);svc.setEnabled(true);await svc.wake();
  assert.deepEqual(calls,["first"]);assert.equal(svc.status("first").state,"paused");assert.equal(svc.status("second").state,"paused");
  await svc.stop();
});

test("timeout and shutdown release a claim, an expired attempt resumes once and a second publisher cannot start concurrently",async t=>{
  const db=open();t.after(()=>db.close());
  let active=0,max=0,entered!:()=>void;
  const claimed=new Promise<void>(resolve=>{entered=resolve;});
  const sync=async(_run:string,control:SyncControl)=>{
    active++;max=Math.max(max,active);entered();
    try {await new Promise<void>((_,reject)=>control.signal.addEventListener("abort",()=>reject(Error("deadline")),{once:true}));}
    finally {active--;}
  };
  const first=new AutomaticOpik(db,{config:configured,sync},{...defaults,attemptTimeoutMs:60});
  const second=new AutomaticOpik(db,{config:configured,sync},defaults);
  add(db,"expiring");record(db,"expiring");
  first.start();await claimed;second.start();await second.wake();assert.equal(max,1);
  // AbortSignal.timeout deliberately does not keep an otherwise idle Node test process alive.
  const keepAlive=setTimeout(()=>{},1000);
  try {await first.wake();} finally {clearTimeout(keepAlive);}
  assert.equal(first.status("expiring").state,"retrying");
  assert.match(first.status("expiring").message,/timed out/);
  await first.stop();await second.stop();
  db.prepare("UPDATE opik_auto_jobs SET state='syncing',owner='old',pid=?,lease_until=0 WHERE run='expiring'").run(process.pid);
  const recovered=new AutomaticOpik(db,{config:configured,sync:async()=>{}},defaults);
  recovered.start();await recovered.wake();assert.equal(recovered.status("expiring").state,"synced");
  await recovered.stop();
});

test("another open process can disable an active delivery and a shutdown resumes only an eligible unfinished run",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"dash-auto-optout-")),file=join(dir,"shared.sqlite");
  const launcher=open(file),preferences=open(file);
  t.after(()=>{preferences.close();launcher.close();rmSync(dir,{recursive:true,force:true});});
  let entered!:()=>void;
  let activeCall=new Promise<void>(resolve=>{entered=resolve;});
  const sent:string[]=[];
  const worker=new AutomaticOpik(launcher,{config:configured,sync:async(run,control)=>{
    sent.push(run);entered();
    await new Promise<void>((_,reject)=>control.signal.addEventListener("abort",()=>reject(Error("aborted")),{once:true}));
  }},defaults);
  const editor=new AutomaticOpik(preferences,{config:configured,sync:async()=>assert.fail("unexpected alternate worker")},defaults);
  add(launcher,"externally-disabled");record(launcher,"externally-disabled");worker.start();await activeCall;
  editor.setEnabled(false);editor.setEnabled(true);
  // This is the same local check executed by the worker's normal five-second timer.
  await worker.wake();
  assert.equal(worker.status("externally-disabled").state,"paused");
  activeCall=new Promise<void>(resolve=>{entered=resolve;});
  add(launcher,"shutting-down");record(launcher,"shutting-down");const inFlight=worker.wake();await activeCall;
  await worker.stop();await inFlight;
  assert.equal(worker.status("shutting-down").state,"queued");
  const resumed=new AutomaticOpik(preferences,{config:configured,sync:async(run)=>{sent.push(run);}},defaults);
  resumed.start();await resumed.wake();await resumed.stop();
  assert.deepEqual(sent,["externally-disabled","shutting-down","shutting-down"]);
});
