import {test,type TestContext} from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {linkSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {Bench} from "../lib/bench.cjs";
import {isRecord} from "../lib/run-types.cjs";
import {ProviderRejectedError,type RuntimeAdapters,type LocalCandidate} from "../lib/runtime-types.cjs";
import {openWorkspace} from "../lib/workspace-service.cjs";
import {createWorkspaceService} from "../lib/workspace-runtime.cjs";
import {inventory,reply,withoutPower} from "./runtime-fixtures.cjs";

const entry=resolve(__dirname,"../scripts/evaluate.mjs");
const sentinel="PRIVATE_PROVIDER_TEXT_746";
function profile(t:TestContext){
  const root=mkdtempSync(join(tmpdir(),"dash-ci-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
function runCli(...args:string[]){
  const child=spawnSync(process.execPath,[entry,...args],{encoding:"utf8",timeout:30000});
  if(child.error)throw child.error;
  assert.doesNotMatch(child.stdout+child.stderr,new RegExp(sentinel));
  return child;
}

test("an unsafe profile receives actionable CLI guidance without exposing its path",t=>{
  const root=profile(t),other=profile(t);
  const privateFile=join(other,sentinel);
  writeFileSync(privateFile,"synthetic private file");
  linkSync(privateFile,join(root,"dash.sqlite"));
  const response=runCli("--profile",root,"report",randomUUID());
  assert.equal(response.status,2);
  assert.equal(response.stdout,"");
  assert.match(response.stderr,/"phase":"open"/);
  assert.match(response.stderr,/unlinked database files/);
  assert.ok(!response.stderr.includes(root));
  assert.equal(readFileSync(privateFile,"utf8"),"synthetic private file");
});

test("the documented CLI replay passes a correct case, fails a wrong case and reopens the identical saved report",t=>{
  const root=profile(t),file=join(root,"request.json");
  const guide=readFileSync(resolve(__dirname,"../../../../docs/reader/src/ci.md"),"utf8");
  const example=guide.match(/```json\r?\n([^]*?)\r?\n```/);
  assert.ok(example);
  const request:unknown=JSON.parse(example[1]);
  assert.ok(isRecord(request));
  writeFileSync(file,JSON.stringify({...request,launchRequestId:randomUUID()}));
  const run=()=>runCli("--profile",root,"run",file);
  const passing=run();
  assert.equal(passing.status,0,passing.stderr);
  const summary:unknown=JSON.parse(passing.stdout);
  assert.ok(isRecord(summary) && typeof summary.runId==="string");
  assert.equal(summary.fixture,true);
  assert.equal(summary.gate,"passed");
  assert.equal(summary.expectedAnswers,1);
  assert.equal(summary.receivedAnswers,1);
  assert.ok(Array.isArray(summary.inferenceDiagnostics));
  const lane:unknown=summary.inferenceDiagnostics[0];
  assert.ok(isRecord(lane));
  assert.equal(lane.candidatePosition,1);
  assert.equal(lane.confirmedAnswers,1);
  assert.equal(lane.assignedCases,1);
  assert.ok(!Object.hasOwn(lane,"candidateId"));
  assert.match(passing.stderr,new RegExp(summary.runId));
  const reopened=runCli("--profile",root,"report",summary.runId);
  assert.equal(reopened.status,0,reopened.stderr);
  assert.equal(reopened.stdout,passing.stdout);
  assert.equal(run().stdout,passing.stdout,"A retry with the accepted ID returns the same evaluation");
  delete request.caseId;
  writeFileSync(file,JSON.stringify(request));
  const wrong=run();
  assert.equal(wrong.status,1,wrong.stderr+" "+wrong.stdout);
  const failed:unknown=JSON.parse(wrong.stdout);
  assert.ok(isRecord(failed) && isRecord(failed.businessGrades));
  assert.equal(failed.gate,"failed");
  assert.equal(failed.status,"completed");
  assert.equal(failed.businessGrades.missing,0);
  assert.ok(typeof failed.businessGrades.failed==="number" && failed.businessGrades.failed>0);

  writeFileSync(file,'{"secret":"'+sentinel+'","mode":"dataset","mode":"quick"}');
  const badJson=run();
  assert.equal(badJson.status,2);
  assert.match(badJson.stderr,/"phase":"input"/);
  writeFileSync(file,JSON.stringify({...request,datasetId:sentinel}));
  const denied=run();
  assert.equal(denied.status,2);
  assert.equal(denied.stdout,"");
  assert.match(denied.stderr,/"phase":"start"/);
  const absent=runCli("--profile",root,"report",randomUUID());
  assert.equal(absent.status,2);
  assert.equal(absent.stdout,"");
  assert.equal(runCli("--profile",root,"openRepository",sentinel).status,2);
});

const local:LocalCandidate={id:"ollama/ci-model",model:"ci-model",revision:"fixture-v1",provider:"ollama",kind:"model",loaded:true};
function referenceRequest(root:string,caseIds:string[]){
  const seed=new Bench(join(root,"dash.sqlite"));
  try{
    const rows=caseIds.map(case_id=>JSON.stringify({case_id,dataset_version:"1",split:"development",
      prompt:"Read synthetic case "+case_id,reference:"PRIVATE_REFERENCE_HOLD"}));
    const datasetId=seed.import("reference","Synthetic CI decisions",rows.join("\n"));
    const path=join(root,"launch.json");
    writeFileSync(path,JSON.stringify({mode:"dataset",datasetId,datasetScorer:"exact-reference",candidateIds:[local.id],animation:false}));
    return path;
  }finally{seed.db.close();}
}

test("a simulated candidate returns right, wrong and missing answers through the headless client and its durable report",async t=>{
  const root=profile(t),file=referenceRequest(root,["right","wrong","outage"]);
  const {evaluate}=await import("../scripts/evaluate.mjs");
  const submissions:string[]=[];
  const adapters:RuntimeAdapters={discover:async()=>[inventory([local])],invoke:async(candidate,messages)=>{
    assert.equal(candidate.id,local.id);
    assert.doesNotMatch(JSON.stringify(messages),/PRIVATE_REFERENCE_HOLD/);
    const input=messages.at(-1)?.content;
    assert.ok(input);
    submissions.push(input);
    if(input.endsWith("outage"))throw new ProviderRejectedError(sentinel);
    return reply(input.endsWith("right")?"PRIVATE_REFERENCE_HOLD":"WRONG");
  }};
  let admitted:string|undefined;
  const result=await evaluate(["--profile",root,"run",file],new AbortController().signal,id=>{admitted=id;},
    async profileDirectory=>openWorkspace({profileDirectory,adapters,backgroundProcessing:false}));
  assert.equal(result.code,1,JSON.stringify(result));
  assert.ok(result.summary && admitted);
  assert.equal(result.summary.runId,admitted);
  assert.equal(result.summary.receivedAnswers,2);
  assert.equal(result.summary.expectedAnswers,3);
  const lane=result.summary.inferenceDiagnostics?.[0];
  assert.equal(lane?.confirmedAnswers,2);
  assert.equal(lane?.assignedCases,3);
  assert.equal(lane?.candidatePosition,1);
  assert.deepEqual(result.summary.businessGrades,{passed:1,failed:1,missing:1});
  assert.deepEqual(submissions,["Read synthetic case right","Read synthetic case wrong","Read synthetic case outage"]);
  const report=runCli("--profile",root,"report",admitted);
  assert.equal(report.status,1,report.stderr);
  assert.deepEqual(JSON.parse(report.stdout),result.summary);
  assert.doesNotMatch(report.stdout,/PRIVATE_REFERENCE_HOLD|Read synthetic case/);
});

test("interrupts during opening or admitted inference release the profile and preserve the dispatch boundary",async t=>{
  const root=profile(t),file=referenceRequest(root,["wait"]);
  const {evaluate}=await import("../scripts/evaluate.mjs");
  const command=["--profile",root,"run",file];
  const opening=new AbortController();
  let admissions=0,submissions=0;
  const first=await evaluate(command,opening.signal,()=>admissions++,async profileDirectory=>{
    const workspace=openWorkspace({profileDirectory,backgroundProcessing:false});
    opening.abort("SIGINT");
    return workspace;
  });
  assert.equal(first.code,130);
  assert.equal(admissions,0);
  const running=new AbortController();
  const adapters:RuntimeAdapters={discover:async()=>[inventory([local])],invoke:async(_candidate,_messages,options)=>{
    submissions++;
    running.abort("SIGTERM");
    await new Promise<void>(resolve=>{
      if(options.signal.aborted)resolve();
      else options.signal.addEventListener("abort",()=>resolve(),{once:true});
    });
    options.signal.throwIfAborted();
    return reply("unused");
  }};
  const second=await evaluate(command,running.signal,()=>admissions++,
    async profileDirectory=>openWorkspace({profileDirectory,adapters,backgroundProcessing:false}));
  assert.equal(second.code,143,JSON.stringify(second));
  assert.equal(admissions,1);
  assert.equal(submissions,1);
  assert.ok(second.runId);
  const report=runCli("--profile",root,"report",second.runId);
  assert.equal(report.status,1,report.stderr);
  assert.match(report.stdout,/"status":"canceled"/);
});

test("the large dataset CI gate reopens confirmed, missing and failed grades without loading the case report",async t=>{
  const root=profile(t);
  const size=501,seed=new Bench(join(root,"dash.sqlite"));
  const rows=Array.from({length:size},(_,i)=>({case_id:"claim-"+i,dataset_version:"1",split:"development" as const,prompt:"Synthetic claim "+i,reference:"HOLD"}));
  let datasetId:string;
  try{
    datasetId=seed.importRows("reference","Private batch",rows,{industry:"Manufacturing",family:"Private",category:"Receiving"});
  }finally{seed.db.close();}
  const file=join(root,"batch.json");
  writeFileSync(file,JSON.stringify({mode:"dataset",datasetId,datasetScorer:"exact-reference",candidateIds:[local.id],animation:false}));
  const {evaluate}=await import("../scripts/evaluate.mjs");
  for(const outcome of ["pass","missing","mandatory-failure"]){
    const missing=outcome==="missing",wrong=outcome!=="pass";
    if(outcome==="mandatory-failure")writeFileSync(file,JSON.stringify({mode:"dataset",datasetId,datasetScorer:"exact-reference",candidateIds:[local.id],
      scorecard:[{key:"@scenario",weight:100,mandatory:true}],animation:false}));
    let submissions=0;
    const adapters:RuntimeAdapters={discover:async()=>[inventory([local])],invoke:async()=>{
      const index=submissions++;
      if(missing && index===1)throw new ProviderRejectedError(sentinel);
      return reply(wrong && index===0?"WRONG":"HOLD");
    }};
    const result=await evaluate(["--profile",root,"run",file],new AbortController().signal,()=>{},
      async profileDirectory=>{
        const bench=new Bench(join(profileDirectory,"dash.sqlite"),adapters,withoutPower);
        return createWorkspaceService(bench,{profileDirectory,backgroundProcessing:false},()=>bench.db.close());
      });
    assert.equal(submissions,size);
    assert.equal(result.code,wrong?1:0,JSON.stringify(result));
    assert.ok(result.summary);assert.equal(result.summary.expectedAnswers,size);
    assert.equal(result.summary.receivedAnswers,missing?size-1:size);
    assert.deepEqual(result.summary.businessGrades,{passed:size-Number(missing)-Number(wrong),failed:Number(wrong),missing:Number(missing)});
    assert.equal(result.summary.verdict,missing?"incomplete":wrong?"unsafe":"single");
    if(!wrong){
      // Reopen an older terminal rollup whose CI coverage was never captured. No provider is available on reopen.
      const db=new DatabaseSync(join(root,"dash.sqlite"));
      try{db.prepare("DELETE FROM batch_ci_coverage WHERE run=?").run(result.summary.runId);}
      finally{db.close();}
    }
    const report=runCli("--profile",root,"report",result.summary.runId);
    assert.equal(report.status,result.code,report.stderr);assert.deepEqual(JSON.parse(report.stdout),result.summary);
    assert.doesNotMatch(report.stdout,/claim-|Synthetic|HOLD|WRONG|ollama|Private/);
  }
});
