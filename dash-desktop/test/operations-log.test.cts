import assert from "node:assert/strict";
import fs=require("node:fs");
import {chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test,type TestContext} from "node:test";
import {Worker} from "node:worker_threads";
import {startOperationsLog} from "../lib/operations-log.cjs";

const oneMiB=1024*1024;
const event={operation:"model.infer",outcome:"success",durationMs:41.25,sequence:2,parent:1};
function folder(t:TestContext){
  const dir=mkdtempSync(join(tmpdir(),"dash-operations-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test("a completed operation persists only structured metadata and valid trace correlation across a local reopen",async t=>{
  const root=folder(t),directory=join(root,"logs");
  const sink=startOperationsLog(directory);
  assert.equal(await sink.ready,true);
  assert.ok(sink.available);
  const traceId="ab".repeat(16),spanId="cd".repeat(8);
  assert.ok(sink.write({...event,spanId,traceId,input:"synthetic-private-value",actor:{name:"synthetic-private-value"}}));
  assert.ok(sink.write({...event,traceId:"synthetic-private-value",spanId}));
  assert.equal(sink.write({...event,operation:"synthetic-private-value"}),false);
  assert.equal(sink.write({...event,durationMs:Infinity}),false);
  await sink.close();
  await sink.close();
  assert.equal(sink.dropped,2);
  assert.equal(sink.available,false);
  assert.equal(sink.write(event),false);
  const file=join(directory,"operations.log");
  const saved=readFileSync(file,"utf8");
  assert.ok(!saved.includes("synthetic-private-value"));
  const [first,second]=saved.trimEnd().split(/\r?\n/u).map(line=>JSON.parse(line));
  assert.deepEqual(Object.keys(first).sort(),["durationMs","operation","outcome","parent","sequence","session","spanId","timestamp","traceId"].sort());
  assert.ok(Number.isFinite(Date.parse(first.timestamp)));
  assert.match(first.session,/^[0-9a-f-]{36}$/u);
  assert.deepEqual(first,{...event,traceId,spanId,timestamp:first.timestamp,session:first.session});
  assert.equal(second.spanId,undefined);
  assert.equal(second.traceId,undefined);
  if(process.platform!=="win32")assert.equal(statSync(file).mode&0o777,0o600);
  const reopened=startOperationsLog(directory);
  assert.ok(reopened.write({...event,outcome:"canceled"}));
  await reopened.close();
  const lines=readFileSync(file,"utf8").trimEnd().split(/\r?\n/u);
  assert.equal(lines.length,3);
  assert.notEqual(JSON.parse(lines[2]).session,first.session);
});
test("electron-log rotates a one MiB journal into a single replaceable archive",async t=>{
  const directory=folder(t),path=join(directory,"operations.log"),archive=join(directory,"operations.old.log");
  for(const marker of ["a","b"]){
    writeFileSync(path,marker.repeat(oneMiB+1));
    const sink=startOperationsLog(directory);
    assert.ok(sink.write(event));
    await sink.close();
    assert.equal(sink.dropped,0);
    assert.deepEqual(readdirSync(directory).sort(),["operations.log","operations.old.log"]);
    assert.equal(readFileSync(archive,"utf8"),marker.repeat(oneMiB+1));
    assert.equal(JSON.parse(readFileSync(path,"utf8")).operation,event.operation);
  }
});
test("the sink bounds outstanding records and close drains admitted work",async t=>{
  const directory=folder(t),sink=startOperationsLog(directory);
  const admitted=Array.from({length:350},(_,i)=>sink.write({...event,sequence:i+1})).filter(Boolean).length;
  assert.equal(admitted,256);
  assert.equal(sink.available,false,"The worker has not confirmed opening yet");
  await sink.close();
  assert.equal(sink.dropped,350-admitted);
  assert.equal(readFileSync(join(directory,"operations.log"),"utf8").trimEnd().split(/\r?\n/u).length,admitted);
});
test("unsafe log destinations disable logging without changing other files or the operation result",async t=>{
  const root=folder(t),elsewhere=join(root,"elsewhere"),directory=join(root,"logs");
  mkdirSync(elsewhere);mkdirSync(directory);
  const redirected=join(root,"redirected");symlinkSync(elsewhere,redirected,"junction");
  const wrongDirectory=startOperationsLog(redirected);
  assert.equal(await wrongDirectory.ready,false);
  assert.equal(wrongDirectory.available,false);
  assert.equal(wrongDirectory.write(event),false);
  await wrongDirectory.close();
  assert.deepEqual(readdirSync(elsewhere),[]);
  const other=join(elsewhere,"other.log");
  writeFileSync(other,"existing file");
  linkSync(other,join(directory,"operations.log"));
  const linked=startOperationsLog(directory);
  assert.equal(await linked.ready,false);
  assert.equal(linked.available,false);
  await linked.close();
  rmSync(join(directory,"operations.log"));
  const interrupted=startOperationsLog(directory);
  assert.ok(await interrupted.ready);
  mkdirSync(join(directory,"operations.old.log"));
  assert.ok(interrupted.write(event));
  await interrupted.close();
  assert.equal(interrupted.dropped,1);
  assert.equal(readFileSync(other,"utf8"),"existing file");
  assert.equal(readFileSync(join(directory,"operations.log"),"utf8"),"");
});

test("journal startup, permissions and open run outside the calling thread",async t=>{
  const root=folder(t),directory=join(root,"logs");
  const checks=([ "mkdirSync","lstatSync","realpathSync","chmodSync","openSync" ] as const)
    .map(name=>t.mock.method(fs,name));
  const sink=startOperationsLog(directory);
  assert.equal(sink.available,false);
  assert.equal(sink.write(event),true,"Accept a bounded startup record before the worker acknowledges readiness");
  assert.equal(await sink.ready,true);
  assert.equal(sink.available,true);
  await sink.close();
  for(const check of checks){
    assert.ok(check.mock.calls.every(call=>!String(call.arguments[0]).startsWith(directory)),
      "The calling thread must not access the journal directory");
  }
  assert.equal(JSON.parse(readFileSync(join(directory,"operations.log"),"utf8")).sequence,event.sequence);
});

test("a group- or other-writable POSIX directory cannot create or chmod journal entries",
  {skip:process.platform==="win32"},async t=>{
    const root=folder(t);
    for(const mode of [0o720,0o702]){
      const directory=join(root,mode.toString(8));
      mkdirSync(directory,{mode:0o700});
      const archive=join(directory,"operations.old.log"),active=join(directory,"operations.log");
      writeFileSync(archive,"existing archive");chmodSync(archive,0o644);
      chmodSync(directory,mode);
      const sink=startOperationsLog(directory);
      assert.ok(sink.write(event));
      assert.equal(await sink.ready,false);
      assert.equal(sink.available,false);
      assert.equal(sink.write(event),false);
      await sink.close();
      assert.equal(sink.dropped,2);
      assert.equal(existsSync(active),false);
      assert.equal(statSync(archive).mode&0o777,0o644);
      assert.equal(readFileSync(archive,"utf8"),"existing archive");
    }
  });

test("journal checks enclosing directories before creating, opening or rotating even inside a private leaf",
  {skip:process.platform==="win32"},async t=>{
    const root=folder(t),parent=join(root,"profile"),directory=join(parent,"logs");
    mkdirSync(directory,{recursive:true,mode:0o700});
    const archive=join(directory,"operations.old.log");
    writeFileSync(archive,"original");chmodSync(archive,0o644);
    chmodSync(parent,0o770);
    for(const path of [directory,join(parent,"pending","logs")]){
      const sink=startOperationsLog(path);
      assert.equal(await sink.ready,false);
      await sink.close();
    }
    assert.equal(existsSync(join(parent,"pending")),false);
    assert.deepEqual(readdirSync(directory),["operations.old.log"]);
    assert.equal(statSync(archive).mode&0o777,0o644);
    chmodSync(parent,0o700);
    const writing=startOperationsLog(directory);
    assert.equal(await writing.ready,true);
    chmodSync(parent,0o770);
    assert.ok(writing.write(event));
    await writing.close();
    assert.equal(writing.dropped,1);
    assert.equal(readFileSync(join(directory,"operations.log"),"utf8"),"");
  });

test("changing directory permissions after initialization rejects the next append",
  {skip:process.platform==="win32"},async t=>{
    const directory=folder(t),sink=startOperationsLog(directory);
    assert.ok(await sink.ready);
    chmodSync(directory,0o770);
    assert.ok(sink.write(event));
    await sink.close();
    assert.equal(sink.dropped,1);
    assert.equal(readFileSync(join(directory,"operations.log"),"utf8"),"");
  });

test("shutdown accounts for admitted records when the worker cannot drain",async t=>{
  const directory=folder(t);
  // Exercise the real worker and deadline while withholding its delivery and stop messages.
  t.mock.method(Worker.prototype,"postMessage",()=>{});
  const sink=startOperationsLog(directory);
  assert.equal(sink.write(event),true);
  const stopped=sink.close();
  assert.equal(sink.close(),stopped);
  await stopped;
  assert.equal(sink.dropped,1);
  assert.equal(sink.available,false);
  assert.equal(sink.write(event),false);
});
