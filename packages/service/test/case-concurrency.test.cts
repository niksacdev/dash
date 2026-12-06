import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {automaticCaseConcurrency} from "../lib/case-concurrency.cjs";
import {openWorkspace} from "../lib/workspace-service.cjs";

test("automatic case limit accounts for CPU, usable memory and current availability",()=>{
  const GiB=1024**3;
  const estimate=(processors:number,total:number,free:number)=>automaticCaseConcurrency({processors,totalBytes:total*GiB,freeBytes:free*GiB});
  assert.equal(estimate(8,32,24).automaticLimit,2);
  assert.equal(estimate(32,24,23).automaticLimit,3);
  assert.equal(estimate(32,64,9).automaticLimit,2);
  assert.equal(estimate(32,64,0).automaticLimit,1);
  assert.equal(estimate(64,128,96).automaticLimit,4);
  assert.equal(estimate(2,2,0.25).automaticLimit,1);
  assert.match(estimate(8,32,24).rationale,/8 available logical CPUs.*32.0 GiB.*24.0 GiB available/);
  // macOS can reclaim memory that is available to the process but is not currently free.
  const ample={processors:16,totalBytes:64*GiB,freeBytes:GiB,availableBytes:12*GiB};
  assert.equal(automaticCaseConcurrency(ample).automaticLimit,3);
  assert.equal(automaticCaseConcurrency({...ample,availableBytes:undefined}).automaticLimit,1);
  assert.equal(automaticCaseConcurrency({...ample,availableBytes:NaN}).automaticLimit,1);
  assert.equal(automaticCaseConcurrency({...ample,availableBytes:-1}).automaticLimit,1);
  assert.equal(automaticCaseConcurrency({...ample,availableBytes:0,freeBytes:24*GiB}).automaticLimit,1);
  assert.equal(automaticCaseConcurrency({...ample,constrainedBytes:8*GiB}).automaticLimit,1);
  assert.match(automaticCaseConcurrency({...ample,availableBytes:80*GiB}).rationale,/64.0 GiB available/);
  for(const unavailable of [automaticCaseConcurrency(null),estimate(0,8,2),estimate(8,32,NaN)]) {
    assert.equal(unavailable.automaticLimit,1);
    assert.match(unavailable.rationale,/unavailable/);
  }
});

test("workspace preference survives reopen, rejects invalid changes, and resets to this host’s automatic estimate",async t=>{
  const root=mkdtempSync(join(tmpdir(),"dash-case-concurrency-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const open=(id:string)=>openWorkspace({profileDirectory:join(root,id),backgroundProcessing:false});
  let service=open("first");
  try {
    const initial=await service.invoke("caseConcurrencySettings");
    assert.equal(initial.mode,"auto");
    assert.equal(initial.limit,initial.automaticLimit);
    assert.ok(initial.limit>=1 && initial.limit<=4);
    assert.deepEqual(Object.keys(initial).sort(),["automaticLimit","limit","mode","rationale"]);
    assert.equal(initial.rationale.includes(root),false);
    const saved=await service.invoke("setCaseConcurrency",{mode:"manual",limit:3});
    assert.equal(saved.mode,"manual");
    assert.equal(saved.limit,3);
    for(const request of [null,{mode:"manual"},{mode:"other"},{mode:"auto",limit:1},{mode:"manual",limit:1,extra:true},
       ...[0,-1,5,1.5,"2",null].map(limit=>({mode:"manual",limit}))])
      await assert.rejects(service.dispatch("setCaseConcurrency",[request]),/Choose Automatic/);
    await assert.rejects(service.dispatch("setCaseConcurrency",[]),/Invalid arguments/);
    await service.close();
    service=open("first");
    assert.equal((await service.invoke("caseConcurrencySettings")).limit,3);
    assert.equal((await service.invoke("caseConcurrencySettings")).mode,"manual");
    const second=open("second");
    try {assert.equal((await second.invoke("caseConcurrencySettings")).mode,"auto");} finally {await second.close();}
    const reset=await service.invoke("setCaseConcurrency",{mode:"auto"});
    assert.equal(reset.mode,"auto");
    assert.equal(reset.limit,reset.automaticLimit);
    await service.close();
    service=open("first");
    assert.equal((await service.invoke("caseConcurrencySettings")).mode,"auto");
  } finally {await service.close();}
});
