import assert from "node:assert/strict";
import test from "node:test";
import {RunAdapterTiming,observeDirectAdapter} from "../lib/run-adapter-timing.cjs";

function gate(){
  let open=()=>{};
  const promise=new Promise<void>(resolve=>{open=resolve;});
  return {open,promise};
}

test("simultaneous adapters count once across roles and once within each role",async()=>{
  let at=0;
  const timing=new RunAdapterTiming(()=>at);
  const candidate=gate(),secondCandidate=gate(),judge=gate();
  at=10;
  const first=timing.measure("candidate",()=>candidate.promise);
  at=15;
  const second=timing.measure("candidate",()=>secondCandidate.promise);
  at=20;
  const grading=timing.directCallsDuring("judge",()=>observeDirectAdapter(()=>judge.promise));
  at=24;candidate.open();await first;
  at=30;secondCandidate.open();await second;
  at=40;judge.open();await grading;
  at=45;
  await assert.rejects(timing.measure("report",async()=>{at=50;throw Error("fixture");}),/fixture/);
  at=60;
  assert.deepEqual(timing.finish(),{executionMs:60,externalAdapterMs:35,outsideExternalAdapterMs:25,
    externalByRoleMs:{candidate:20,judge:20,report:5}});
});

test("a detached caller cannot charge later work to a finished direct decision scope",async()=>{
  let at=0;
  const timing=new RunAdapterTiming(()=>at);
  const later=gate();
  let detached:Promise<void>|undefined;
  await timing.directCallsDuring("readiness",async()=>{
    await observeDirectAdapter(async()=>{at=2;});
    detached=later.promise.then(()=>observeDirectAdapter(async()=>{at=10;}));
  });
  at=5;later.open();await detached;
  assert.deepEqual(timing.finish(),{executionMs:10,externalAdapterMs:2,outsideExternalAdapterMs:8,externalByRoleMs:{readiness:2}});
});
