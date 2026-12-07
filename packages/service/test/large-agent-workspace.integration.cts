// Opt-in. Build the service tests, then run node --test dist/test/large-agent-workspace.integration.cjs.
import assert from "node:assert/strict";
import {createReadStream,existsSync,mkdtempSync,rmSync,statfsSync,statSync} from "node:fs";
import {open} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {setImmediate as nextTurn,setTimeout as sleep} from "node:timers/promises";
import {agentProviderAdapters,agentRuntimeOperations} from "../lib/agent-provider-registry.cjs";
import type {AgentRunReceipt} from "../lib/runtime-types.cjs";
import {openWorkspace} from "../lib/workspace-service.cjs";
import {present,reply} from "./runtime-fixtures.cjs";

const complete=process.argv.includes("--complete") || process.env.DASH_SCALE_COMPLETE==="1";

test("stream a large dataset, reopen both active agent comparisons and verify saved decisions offline",
  {timeout:complete?14_400_000:300_000},async()=>{
  const size=Number(process.env.DASH_SCALE_CASES ?? 300_001);
  assert.ok(Number.isSafeInteger(size) && size>=501 && size<=350_000);
  const directory=mkdtempSync(join(tmpdir(),"dash-large-agent-workspace-"));
  const file=join(directory,"inspection.jsonl");
  const profileDirectory=join(directory,"profile");
  const minFree=3*1024**3;
  const familyLimitGiB=size<=5000?2:complete && size>=300_000?12:8;
  const budget=()=>{const fs=statfsSync(directory);return fs.bavail*fs.bsize;};
  const dbBytes=()=>["","-shm","-wal"].map(suffix=>join(profileDirectory,"dash.sqlite"+suffix))
    .reduce((sum,path)=>sum+(existsSync(path)?statSync(path).size:0),0);
  const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
  const releaseFor=new Map<string,string>();
  let submissions=0,answered=0,peak=0,inFlight=0;
  const revisions=["a","b"].map(char=>char.repeat(64));
  const root="http://127.0.0.1:8109/v1";
  const operations=agentRuntimeOperations({...agentProviderAdapters,pi:{...agentProviderAdapters.pi,
    discover:async endpoint=>{
      const profile={model:"synthetic-review",keyRequired:false,toolEvents:true};
      if(endpoint===root)return {...profile,catalog:{schema:1,flowId:"inspection",name:"Inspection",description:"Load test.",versions:
        revisions.map((digest,index)=>({digest,model:profile.model,label:"v"+(index+1)}))}};
      const digest=revisions.find(rev=>agentProviderAdapters.pi.releaseEndpoint(root,rev)===endpoint);
      assert.ok(digest);
      return {...profile,version:{flowId:"inspection",digest}};
    },
    check:async candidate=>{assert.ok(revisions.includes(present(candidate.flow?.digest)));},
    invoke:async(candidate,input,options)=>{
      const digest=present(candidate.flow?.digest);
      assert.ok(/^Disposition for batch \d+\?$/.test(input),"Agent received unexpected case content.");
      assert.ok(revisions.includes(digest));
      submissions++;inFlight++;peak=Math.max(peak,inFlight);

      const running:AgentRunReceipt={provider:"pi",status:"running",remoteRunId:"synthetic-"+options.sessionKey,
        servedRevision:digest,sessionKey:options.sessionKey,actions:[],traceCoverage:"partial"};
      try{
        options.onReceipt(running);
        if(complete)await nextTurn(undefined,{signal:options.signal});
        else await sleep(25,undefined,{signal:options.signal});
        const finished:AgentRunReceipt={...running,status:"completed",traceCoverage:"complete",
          actions:[{seq:1,tool:"lookup_record",phase:"completed"}]};
        const output=digest===revisions[0]?"HOLD":"RELEASE";
        options.onConfirmedAnswer?.(output,finished);answered++;
        return {...reply(output,{},"completed"),agent:finished};
      }finally{inFlight--;}
    },
  }});
  const options={profileDirectory,backgroundProcessing:false,
    host:{chooseDatasetFile:async()=>({name:"inspection.jsonl",stream:()=>createReadStream(file)})},
    adapters:{discover:async()=>[],invoke:async()=>assert.fail("Unexpected model call"),...operations}};
  try{
    assert.ok(budget()>=minFree,"This probe needs at least 3 GiB free.");
    const writer=await open(file,"wx",0o600);
    try{
      for(let first=0;first<size;first+=512){
        const chunk=Array.from({length:Math.min(size-first,512)},(_,offset)=>{
          const index=first+offset;
          return JSON.stringify({case_id:"case-"+index,dataset_version:"1",split:"development",prompt:"Disposition for batch "+index+"?",reference:"HOLD"});
        }).join("\n")+"\n";
        await writer.writeFile(chunk);
      }
    }finally{await writer.close();}
    const service=openWorkspace(options);
    const ids:string[]=[],candidateIds:string[]=[];
    const firstAnswersMs:number[]=[];
    let importedAt=0,importBytes=0,peakSqliteBytes=0,stopReason:string|undefined;
    const startsAtMs:number[]=[];
    let answeredDuringSecondLaunch=0;
    const startedMonotonic=performance.now();
    const monitor=setInterval(()=>{
      const bytes=dbBytes();
      peakSqliteBytes=Math.max(peakSqliteBytes,bytes);
      if(complete && size>5_000 && Math.floor(elapsed()/5000)%6===0)console.error(JSON.stringify({elapsedMs:elapsed(),submissions,answered,peak,sqliteBytes:bytes}));
      if(stopReason)return;
      const free=budget();
      if(free<minFree)stopReason="Temporary volume fell below the 3 GiB reserve.";
      else if(bytes>familyLimitGiB*1024**3)stopReason="SQLite family exceeded the "+familyLimitGiB+" GiB benchmark budget.";
      else if(performance.now()-startedMonotonic>14_300_000)stopReason="Benchmark reached its elapsed-time budget.";
      if(stopReason){
        console.error(JSON.stringify({stopReason,submissions,answered,peakSqliteBytes,freeBytes:free,elapsedMs:elapsed()}));
        // Closing the fixture also stops terminal indexing after dispatch has ended.
        // The finally block awaits this same, idempotent close and surfaces any error.
        void service.close().catch(()=>{});
      }
    },5000);
    try{
      await service.invoke("connectAgent",{provider:"pi",baseUrl:root,key:""});
      for(const agent of (await service.invoke("list")).agentEndpoints ?? []){
        candidateIds.push(agent.id);releaseFor.set(agent.id,present(agent.flow?.digest));
      }
      assert.equal(candidateIds.length,2);
      const preview=present(await service.invoke("import","reference"));
      assert.equal(preview.count,size);
      const datasetId=await service.invoke("commitImport",preview.token,{industry:"Manufacturing",family:"Load test",category:"Inspection",tags:[],changeNote:"",source:"Synthetic",parentId:null});
      importedAt=elapsed();importBytes=dbBytes();
      await service.invoke("setCaseConcurrency",{mode:"manual",limit:4});
      const launch={mode:"dataset" as const,candidateScope:"agents" as const,candidateIds,graderIds:[],datasetId,datasetScorer:"exact-reference" as const,animation:false};
      ids.push(await service.invoke("start",launch));startsAtMs.push(elapsed());
      const providerDeadline=performance.now()+60_000;
      while(!submissions && performance.now()<providerDeadline)await sleep(5);
      assert.ok(submissions,"The first run must reach the agent before the second launch.");
      const answersAtSecondLaunch=answered;
      ids.push(await service.invoke("start",launch));startsAtMs.push(elapsed());
      answeredDuringSecondLaunch=answered-answersAtSecondLaunch;
      if(size>=5000)assert.ok(answeredDuringSecondLaunch>0,"The first run must continue answering while DASH prepares the second run.");
      assert.notEqual(ids[0],ids[1]);
      const history=(await service.invoke("list")).runs;
      assert.ok(ids.every(id=>history.some(run=>run.id===id && (run.status==="running" || run.status==="queued"))));
      const until=performance.now()+60_000;
      for(const id of ids){
        let observed=false;
        do {
          const result=await service.invoke("runWindow",{id,page:0});
          assert.equal(result.caseCount,size);
          assert.ok(result.rows.length<=50);
          if(candidateIds.every(candidateId=>result.rows.some(row=>row.caseId==="case-0" && row.candidateId===candidateId && row.observation==="response" && row.scenarioPass!==null))){
            observed=true;break;
          }
          await sleep(30);
        }while(performance.now()<until);
        assert.ok(observed,"Both agent versions must return an observed tool and answer before cancellation.");
        firstAnswersMs.push(elapsed());
        await service.invoke("runLaneProgress",id,0,[]);
      }
      if(!complete)await Promise.all(ids.map(id=>service.invoke("stop",id)));
      await Promise.all(ids.map(id=>service.waitForRun(id)));
      peakSqliteBytes=Math.max(peakSqliteBytes,dbBytes());
      if(stopReason)throw Error(stopReason);
    }finally{clearInterval(monitor);await service.close();}
    const beforeOffline=submissions;
    const verifiedGrades:{run:number;release:number;scored:number;passed:number;failed:number;unscored:number}[]=[];
    const saved=openWorkspace({...options,adapters:{discover:async()=>[],invoke:async()=>assert.fail("Offline")}});
    try{
      for(const id of ids){
        const page=await saved.invoke("runWindow",{id,page:0});
        assert.equal(page.status,complete?"completed":"canceled");
        if(complete)assert.equal(page.recordCount,size*2);
        else assert.ok(page.recordCount>=2 && page.recordCount<size*2);
        for(const candidateId of candidateIds){
          const grade=present(page.summary?.metrics.find(row=>row.candidateId===candidateId && row.id.startsWith("scenario/")));
          if(complete)assert.equal(grade.scored,size);
          else assert.ok(grade.scored>0 && grade.scored<size);
          const release=revisions.indexOf(present(releaseFor.get(candidateId)));
          assert.equal(grade.passed,release===0?grade.scored:0);
          assert.equal(grade.failed,grade.scored-grade.passed);assert.equal(grade.unscored,size-grade.scored);
          verifiedGrades.push({run:ids.indexOf(id)+1,release:release+1,scored:grade.scored,passed:grade.passed,failed:grade.failed,unscored:grade.unscored});
        }
        assert.equal(page.caseCount,size);
        const last=await saved.invoke("runWindow",{id,page:page.pageCount-1});
        assert.equal(last.pageCount,Math.ceil(size/25));peakSqliteBytes=Math.max(peakSqliteBytes,dbBytes());
        const sampleIds=complete?["case-0","case-"+Math.floor(size/2),"case-"+(size-1)]:["case-0"];
        for(const candidateId of candidateIds)for(const caseId of sampleIds){
          const {detail:receipt}=await saved.invoke("runWindowCase",{id,candidateId,caseId});
          const result=present(receipt.results.find(row=>row.caseId===caseId && row.candidateId===candidateId));
          const digest=present(releaseFor.get(candidateId));
          assert.equal(result.agent?.servedRevision,digest);
          assert.equal(result.agent?.actions[0]?.tool,"lookup_record");
          assert.match(present(result.agent?.remoteRunId),/^synthetic-/);
          assert.equal(result.output,digest===revisions[0]?"HOLD":"RELEASE");
          assert.equal(result.score?.pass,digest===revisions[0]);
        }
      }
      assert.equal(submissions,beforeOffline);if(complete)assert.equal(submissions,4*size);
      assert.ok(peak>=2 && peak<=4);
      console.log(JSON.stringify({complete,streamedCases:size,sqliteBytes:dbBytes(),importBytes,peakSqliteBytes,simulatedPiRevisions:candidateIds.length,parallelRuns:ids.length,startsAtMs,answeredDuringSecondLaunch,
        verifiedGrades,simulatedSubmissions:submissions,confirmedAnswers:answered,peakInFlight:peak,importedAtMs:importedAt,observedBothLanesAtMs:firstAnswersMs,
        elapsedMs:elapsed(),peakProcessRssMiB:Math.ceil(process.resourceUsage().maxRSS/1024)}));
    }finally{await saved.close();}
  }finally{rmSync(directory,{recursive:true,force:true});}
});
