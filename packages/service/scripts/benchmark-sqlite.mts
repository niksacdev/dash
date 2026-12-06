// npm run build --workspace @dash/service && node packages/service/dist/scripts/benchmark-sqlite.mjs
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {arch,cpus,platform,tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {setTimeout as delay} from "node:timers/promises";
import {Bench} from "../lib/bench.cjs";
import {launchEvaluation} from "../lib/evaluation-launch.cjs";
import {startPower} from "../lib/power.cjs";
import type {LocalCandidate,RuntimeAdapters} from "../lib/runtime-types.cjs";

const caseCount=4, waitMs=25, repetitions=20;
const candidates=["lane-a","lane-b"].map((model):LocalCandidate=>({model,id:"ollama/"+model,provider:"ollama",kind:"model",loaded:true}));
const candidateIds=candidates.map(item=>item.id);
const reference={disposition:"HOLD",handoff:"Use the signed inspection record. ".repeat(24)};
const answer=JSON.stringify(reference);
const cases=Array.from({length:caseCount},(_,i)=>JSON.stringify({case_id:"inspection-"+i,dataset_version:"1",split:"development",
  prompt:"Hold synthetic item "+i+" for signed inspection.",reference})).join("\n");

const round=(value:number)=>Math.round(value*10)/10;
function quantiles(values:number[]) {
  const sorted=[...values].sort((a,b)=>a-b);
  return {median:round((sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2),p95:round(sorted[Math.ceil(.95*sorted.length)-1])};
}
function addSnapshots(bench:Bench) {
  for(let i=0;i<40;i++) {
    const rows=Array.from({length:200},(_,j)=>JSON.stringify({case_id:"lot-"+i+"-"+j,dataset_version:"1",split:"development",
      prompt:"Inspect lot "+i+"-"+j+". "+"Public synthetic background. ".repeat(96),reference:"HOLD"}));
    bench.import("reference","Batch "+i,rows.join("\n"));
  }
}

async function scan(directory:string,storage:"memory"|"wal",snapshots:boolean,priorRuns:number) {
  let timing=false,active=0,maxActive=0,calls=0,windowStart=0,candidateWait=0;
  const adapters:RuntimeAdapters={
    discover:async()=>[{provider:"ollama",models:candidates,online:true,instances:null,title:"Simulated",address:"loopback fixture",checkedAt:"2026-01-01T00:00:00Z"}],
    invoke:async(_candidate,_input,options)=>{
      calls++;
      options.onText?.(answer.slice(0,12));
      if(timing) {
        if(active++===0)windowStart=performance.now();
        maxActive=Math.max(maxActive,active);
        await delay(waitMs,undefined,{signal:options.signal});
        if(--active===0)candidateWait+=performance.now()-windowStart;
      }
      return {output:answer,finishReason:"stop",telemetry:{latency_ms:timing?waitMs:0,first_token_ms:null,input_tokens:null,output_tokens:null}};
    },
  };
  const path=storage==="memory"?":memory:":join(directory,"profile-"+Number(snapshots)+"-"+priorRuns+".sqlite");
  const bench=new Bench(path,adapters,(_reader,interval,mode)=>startPower(async()=>({watts:null}),interval,mode));
  try {
    const journal=bench.db.prepare("PRAGMA journal_mode").get()?.journal_mode;
    assert.equal(journal,storage);
    await bench.refresh();
    const datasetId=bench.import("reference","Timed synthetic inspection",cases);
    const verdict=bench.db.prepare(`SELECT status, (SELECT count(*) FROM results
      WHERE run=runs.id AND json_extract(record,'$.score.pass')=1) AS passed FROM runs WHERE id=?`);
    const run=async()=>{
      calls=0;maxActive=0;candidateWait=0;
      const start=performance.now();
      const id=await launchEvaluation(bench,{mode:"dataset",datasetId,datasetScorer:"exact-reference",candidateIds});
      assert.ok(bench.active);
      await bench.active.done;
      const wall=performance.now()-start;
      assert.equal(calls,caseCount*candidateIds.length);
      const saved=verdict.get(id);
      assert.equal(saved?.status,"completed");
      assert.equal(saved.passed,calls);
      if(timing)assert.equal(maxActive,candidateIds.length);
      return {id,wall,other:wall-candidateWait};
    };
    if(snapshots)addSnapshots(bench);
    for(let i=0;i<priorRuns;i++)await run();
    await run(); // Warm the runner, code paths and SQLite page cache before measurement.
    timing=true;
    const quiet:number[]=[],outsideWait:number[]=[],withRead:number[]=[],listing:number[]=[];
    let lastId="";
    for(let i=0;i<repetitions;i++) {
      // Alternate order so neither condition gets all of the later or warmer measurements.
      for(const navigate of i%2?[true,false]:[false,true]) {
        const read=navigate?delay(8).then(()=>{
          const before=performance.now();
          bench.list();
          listing.push(performance.now()-before);
        }):undefined;
        const [evaluation,lookup]=await Promise.allSettled([run(),read]);
        if(evaluation.status==="rejected")throw evaluation.reason;
        if(lookup.status==="rejected")throw lookup.reason;
        const measured=evaluation.value;
        lastId=measured.id;
        if(navigate)withRead.push(measured.wall);
        else{quiet.push(measured.wall);outsideWait.push(measured.other);}
      }
    }
    assert.equal(listing.length,repetitions);
    const result=bench.detail(lastId);
    assert.equal(result.status,"completed");
    assert.equal(result.results.filter(row=>row.score?.pass).length,caseCount*candidateIds.length);
    let contention;
    if(storage==="wal" && priorRuns>0) {
      const other=new DatabaseSync(path);
      try {
        other.exec("BEGIN");
        const previous=other.prepare("SELECT count(*) AS n FROM runs").get()?.n;
        await run();
        assert.equal(other.prepare("SELECT count(*) AS n FROM runs").get()?.n,previous);
        const pinned=bench.db.prepare("PRAGMA wal_checkpoint(PASSIVE)").get();
        other.exec("ROLLBACK");
        const drained=bench.db.prepare("PRAGMA wal_checkpoint(PASSIVE)").get();
        assert.ok(pinned && drained);
        assert.equal(drained.log,drained.checkpointed);
        other.exec("BEGIN IMMEDIATE");
        const start=performance.now();
        await assert.rejects(run(),(err:unknown)=>err instanceof Error && "errcode" in err && err.errcode===5);
        assert.equal(calls,0);
        contention={heldWriterAdmissionMs:round(performance.now()-start),candidateCallsWhileBlocked:calls,
          walPagesPendingWithReader:Number(pinned.log)-Number(pinned.checkpointed),walPagesPendingAfterReader:Number(drained.log)-Number(drained.checkpointed)};
        other.exec("ROLLBACK");
        await run();
      } finally {other.close();}
    }
    const pages=bench.db.prepare("SELECT (SELECT page_count FROM pragma_page_count)*(SELECT page_size FROM pragma_page_size) AS bytes").get();
    console.log(JSON.stringify({storage,journal,extraSnapshotCases:snapshots?8000:0,priorRuns,measuredRuns:repetitions*2,
      logicalDatabaseMiB:round(Number(pages?.bytes)/2**20),quietMs:quantiles(quiet),outsideAdapterWaitMs:quantiles(outsideWait),
      withOneWorkspaceListMs:quantiles(withRead),workspaceListMs:quantiles(listing),contention}));
  } finally {bench.db.close();}
}

const folder=mkdtempSync(join(tmpdir(),"dash-sqlite-benchmark-"));
try {
  console.log(JSON.stringify({node:process.versions.node,sqlite:process.versions.sqlite,platform:platform(),arch:arch(),
    cpu:cpus()[0]?.model,caseCount,parallelCandidates:candidates.length,simulatedMsPerAnswer:waitMs,repetitionsPerCondition:repetitions}));
  const shapes=[{snapshots:false,priorRuns:0},{snapshots:true,priorRuns:0},{snapshots:true,priorRuns:250}];
  for(const [index,{snapshots,priorRuns}] of shapes.entries()) {
    const order:("memory"|"wal")[]=index%2?["wal","memory"]:["memory","wal"];
    for(const storage of order)await scan(folder,storage,snapshots,priorRuns);
  }
} finally {rmSync(folder,{recursive:true,force:true});}
