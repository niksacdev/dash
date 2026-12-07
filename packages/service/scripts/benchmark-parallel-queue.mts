// From the repository root: npm run build --workspace @dash/service
// node packages/service/dist/scripts/benchmark-parallel-queue.mjs [cases per run] [deadline seconds]
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {existsSync, mkdtempSync, rmSync, statfsSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {setImmediate as nextTurn} from "node:timers/promises";
import {CaseQueueWorkspace,runCaseQueue} from "../lib/effect-case-queue.mjs";

const cases=Number(process.argv[2] ?? 300_001);
const seconds=Number(process.argv[3] ?? 7200);
assert.ok(Number.isSafeInteger(cases) && cases>=1 && cases<=350_000,"Choose 1–350,000 cases per run.");
assert.ok(Number.isSafeInteger(seconds) && seconds>=1 && seconds<=14_400,"Choose a deadline of 1–14,400 seconds.");
const directory=mkdtempSync(join(tmpdir(),"dash-parallel-queue-"));
const file=join(directory,"benchmark.sqlite");
const stop=new AbortController();
let firstFailure:unknown;
function stopOnFailure(error:unknown) {
  firstFailure ??= error;
  stop.abort();
}
const targets=["pi-review-v1","pi-review-v2"].map(candidateId=>({candidateId,limit:1}));
const runs=[randomUUID(),randomUUID()];
const workspace=new CaseQueueWorkspace();
const caseIds=Array.from({length:cases},(_,i)=>"case-"+i);
const metrics=runs.map(()=>({readyMs:null as number|null,firstAnswerMs:null as number|null,completed:0,inFlight:0}));
const started=performance.now();
const elapsed=()=>Math.round(performance.now()-started);
let peakInFlight=0,peakConcurrentRuns=0,peakFootprint=0;
const footprint=()=>[file,file+"-wal",file+"-shm"].map(f=>existsSync(f)?statSync(f).size:0).reduce((a,b)=>a+b,0);
function protectDisk(){
  const fs=statfsSync(directory);
  peakFootprint=Math.max(footprint(),peakFootprint);
  if(fs.bavail*fs.bsize<2*1024**3 || peakFootprint>2*1024**3)
    throw Error("Benchmark reached its disk budget.");
}
const status=()=>({elapsedMs:elapsed(),answers:metrics.map(m=>m.completed),peakConcurrentRuns,peakInFlight,
  peakProcessRssMiB:Math.ceil(process.resourceUsage().maxRSS/1024),sqliteMiB:Math.ceil(footprint()/1024**2)});
const monitor=setInterval(()=>{
  try{protectDisk();console.error(JSON.stringify(status()));}catch(error){stopOnFailure(error);}
},15_000);
const deadline=setTimeout(()=>stopOnFailure(Error("Benchmark deadline exceeded.")),seconds*1000);
const onSignal=()=>stopOnFailure(Error("Interrupted."));
process.once("SIGINT",onSignal);
process.once("SIGTERM",onSignal);
let db:DatabaseSync|undefined;
try {
  protectDisk();
  db=new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE receipts(run_index INTEGER, agent INTEGER, case_index INTEGER, answer INTEGER NOT NULL, passed INTEGER NOT NULL,
      PRIMARY KEY(run_index,agent,case_index)) WITHOUT ROWID`);
  const insert=db.prepare("INSERT INTO receipts VALUES(?,?,?,?,?)");
  const settled=await Promise.allSettled(runs.map((runId,runIndex)=>runCaseQueue({
    databaseFile:file,runId,caseIds,targets,workspace,workspaceLimit:4,limit:2,signal:stop.signal,
    onReady:()=>{metrics[runIndex].readyMs=elapsed();},
  },async(candidate,caseId)=>{
    const lane=targets.findIndex(target=>target.candidateId===candidate);
    const ordinal=Number(caseId.slice(5));
    assert.ok(lane>=0 && Number.isInteger(ordinal) && caseIds[ordinal]===caseId);
    const run=metrics[runIndex];
    run.inFlight++;
    peakInFlight=Math.max(peakInFlight,metrics.reduce((total,m)=>total+m.inFlight,0));
    peakConcurrentRuns=Math.max(peakConcurrentRuns,metrics.filter(m=>m.inFlight>0).length);
    try{
      // A simulated endpoint yields while an actual queue claim remains in flight.
      await nextTurn();
      const expected=ordinal%2;
      const answer=lane===0 ? expected : 1-expected;
      insert.run(runIndex,lane,ordinal,answer,Number(answer===expected));
      run.completed++;
      run.firstAnswerMs ??= elapsed();
    }finally{run.inFlight--;}
  },stopOnFailure)));
  const rejected=settled.find(result=>result.status==="rejected");
  if(rejected?.status==="rejected")throw rejected.reason;
  if(firstFailure)throw firstFailure;
  protectDisk();
  const executionMs=elapsed();
  db.close();
  db=new DatabaseSync(file,{readOnly:true});
  const verified=db.prepare(`SELECT run_index,agent,COUNT(*) AS count,MIN(case_index) AS first,MAX(case_index) AS last,
    SUM(passed) AS passed,SUM(answer <> CASE WHEN agent=0 THEN case_index%2 ELSE 1-case_index%2 END) AS incorrect_receipts
    FROM receipts GROUP BY run_index,agent ORDER BY run_index,agent`).all();
  assert.equal(verified.length,runs.length*targets.length);
  for(const row of verified){
    assert.equal(row.first,0);assert.equal(row.last,cases-1);assert.equal(row.count,cases);
    assert.equal(row.passed,row.agent===0?cases:0);assert.equal(row.incorrect_receipts,0);
  }
  assert.equal(peakConcurrentRuns,2,"Both comparisons must overlap.");
  assert.ok(peakInFlight>=2 && peakInFlight<=4,"Concurrency exceeded the four simulated deployment requests.");
  console.log(JSON.stringify({node:process.version,sqlite:process.versions.sqlite,casesPerRun:cases,comparisons:runs.length,
    agentsPerComparison:targets.length,verifiedReceipts:cases*4,executionMs,verificationMs:elapsed()-executionMs,
    ...status(),peakSqliteMiB:Math.ceil(peakFootprint/1024**2),runs:metrics,verified}));
} catch(error) {
  console.error(JSON.stringify({partialMeasurement:status(),runs:metrics}));
  throw error;
} finally {
  clearTimeout(deadline);clearInterval(monitor);
  process.off("SIGINT",onSignal);process.off("SIGTERM",onSignal);
  if(db?.isOpen)db.close();
  rmSync(directory,{recursive:true,force:true});
}
