#!/usr/bin/env node
import type {RunWindow} from "../contracts/run-window-types.cjs";
import {largeRunCaseThreshold} from "../lib/run-window-limits.cjs";
import type {UiRunDetail} from "../contracts/index.cjs";
import {workspaceOpenRecovery} from "../lib/workspace-profile-errors.cjs";
import {constants,realpathSync} from "node:fs";
import {open} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {z} from "zod";
import {duplicateKey,isRecord} from "../lib/run-types.cjs";
import type {WorkspaceService} from "../lib/workspace-service.cjs";

const usage = "Usage: dash-evaluate --profile DIRECTORY run REQUEST.json | dash-evaluate --profile DIRECTORY report RUN_UUID";
const requestLimit = 256 * 1024;
const phaseErrors = {
  usage:usage,
  input:"Use a readable regular file containing one UTF-8 launch request object, up to 256 KiB, with unique JSON keys.",
  open:"Check the DASH build and the profile directory’s read/write permissions.",
  discovery:"Candidate discovery failed. Check the configured runtime before submitting a run.",
  start:"Check the pinned setup, candidate roster, evidence requirements and judge readiness in DASH. Check Run history before retrying.",
  wait:"DASH could not confirm completion. Inspect this run in the same profile before retrying.",
  report:"The saved terminal report could not be read. Check the profile and run ID.",
  close:"DASH could not confirm a clean shutdown. Check the saved run in the same profile before retrying.",
};
type Phase = keyof typeof phaseErrors;

async function readLaunch(filePath:string):Promise<Record<string,unknown>> {
  const file = await open(filePath,constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat=await file.stat();
    const size=stat.size;
    if(!stat.isFile() || !size || size>requestLimit)throw Error();
    // Bind the size check to this handle and reject a file that changes length during the read.
    const bytes=Buffer.alloc(size+1);
    let count=0;
    while(count<bytes.length){
      const {bytesRead}=await file.read(bytes,count,bytes.length-count,null);
      if(!bytesRead)break;
      count+=bytesRead;
    }
    if(count!==size)throw Error();
    const content=new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,count));
    const request:unknown=JSON.parse(content);
    if(!isRecord(request) || duplicateKey(content)!==null)throw Error();
    return request;
  } finally {
    await file.close();
  }
}

function batchSummary(runId:string,page:RunWindow):ReturnType<typeof summarize>{
  const ci=page.summary?.ci;
  if(runId!==page.id || !ci || page.summary?.caseCount!==page.caseCount || ci.expectedAnswers!==page.caseCount*page.candidates.length ||
    !["completed","failed","canceled","interrupted"].includes(page.status))throw Error();
  return {runId,status:page.status,...ci,gate:passesGate(page.status,ci)?"passed":"failed"};
}

function passesGate(status:string,ci:{verdict:string;expectedAnswers:number;receivedAnswers:number|null;businessGrades:{passed:number;failed:number;missing:number}}){
  return status==="completed" && ci.expectedAnswers>0 && ci.expectedAnswers===ci.receivedAnswers && ci.businessGrades.passed>0 &&
    !ci.businessGrades.missing && !ci.businessGrades.failed && ["single","winner","tie","mixed"].includes(ci.verdict);
}

function summarize(runId:string, detail:UiRunDetail){
  const {manifest,report,receivedAnswerCount,status}=detail;
  if(manifest.id!==runId || !report || !["completed","failed","canceled","interrupted"].includes(status))throw Error();
  const expectedAnswers=manifest.caseIds.length*manifest.candidates.length;
  const business=report.metrics.filter(metric=>!metric.informational);
  let passed=0,failed=0;
  // Aggregate individual receipts. A paired mean can hide a failed threshold or an ungraded lane.
  for(const metric of business){
    const remaining=new Map(manifest.caseIds.map(id=>[id,new Set(manifest.candidates.map(candidate=>candidate.id))]));
    for(const row of metric.caseScores ?? []){
      for(const value of row.values){
        if(!remaining.get(row.caseId)?.delete(value.candidateId))throw Error();
        if(value.score===null || value.pass==null)continue;
        if(value.pass)passed++;
        else failed++;
      }
    }
  }
  const missing=expectedAnswers*business.length-passed-failed;
  const gate=passesGate(status,{expectedAnswers,receivedAnswers:receivedAnswerCount ?? null,verdict:report.verdict,businessGrades:{passed,failed,missing}});
  // Position-based keys keep candidate IDs and customer-owned rubric names out of CI output.
  const inferenceDiagnostics=report.inferenceDiagnostics?.flatMap(({candidateId,...counts})=>{
    const index=report.candidates.findIndex(candidate=>candidate.id===candidateId);
    return index<0?[]:[{candidatePosition:index+1,...counts}];
  });
  const pairedVerdicts=report.pairedVerdicts?.flatMap(({metricId,...counts})=>{
    const index=report.metrics.findIndex(metric=>metric.id===metricId);
    return index<0?[]:[{criterionPosition:index+1,...counts}];
  });
  return {runId,status,verdict:report.verdict,fixture:manifest.fixture,expectedAnswers,receivedAnswers:receivedAnswerCount ?? null,
    ...(inferenceDiagnostics?.length && {inferenceDiagnostics}),...(pairedVerdicts?.length && {pairedVerdicts}),
    businessGrades:{passed,failed,missing},gate:gate?"passed":"failed"};
}

export async function evaluate(args:readonly string[], signal:AbortSignal, onAdmission:(id:string)=>void,
  openProfile:(profileDirectory:string)=>Promise<WorkspaceService> = async profileDirectory=>{
    const {openWorkspace}=await import("../lib/workspace-service.cjs");
    return openWorkspace({profileDirectory,backgroundProcessing:false});
  }){
  let phase:Phase="usage";
  let workspace:WorkspaceService|undefined, runId:string|undefined;
  let closing:Promise<void>|undefined;
  const interrupt=()=>{
    if(workspace){
      closing ??= workspace.close();
      // The finally block observes failures after already admitted operations have settled.
      void closing.catch(()=>{});
    }
  };
  signal.addEventListener("abort",interrupt,{once:true});
  try{
    try {
      if(args.length===1 && args[0]==="--help")return {code:0,message:usage};
      const [option,profile,command,argument]=args;
      if(args.length!==4 || option!=="--profile" || !profile.trim() || !argument.trim() ||
        (command!=="report" && command!=="run"))throw Error();
      if(command==="report")runId=z.uuid().parse(argument);
      signal.throwIfAborted();
      phase="input";
      const request=command==="run" ? await readLaunch(argument) : undefined;
      signal.throwIfAborted();
      phase="open";
      workspace=await openProfile(resolve(profile));
      signal.throwIfAborted();
      if(request){
        const {replayCandidate}=await import("../lib/bench.cjs");
        signal.throwIfAborted();
        const candidates=request.candidateIds;
        const fixture=Array.isArray(candidates) && candidates.length===1 && candidates[0]===replayCandidate.id;
        if(!fixture){
          phase="discovery";
          await workspace.invoke("refresh");
          signal.throwIfAborted();
        }
        phase="start";
        runId=z.uuid().parse(await workspace.dispatch("start",[request]));
        onAdmission(runId);
      }
      if(!runId)throw Error();
      signal.throwIfAborted();
      if(request){
        phase="wait";
        await workspace.waitForRun(runId);
        signal.throwIfAborted();
      }
      phase="report";
      let page=await workspace.invoke("runWindow",{id:runId,page:0});
      if(page.caseCount>largeRunCaseThreshold && !page.summary?.ci && page.status!=="queued" && page.status!=="running"){
        await workspace.waitForRun(runId);
        signal.throwIfAborted();
        page=await workspace.invoke("runWindow",{id:runId,page:0});
      }
      const summary=page.caseCount>largeRunCaseThreshold ? batchSummary(runId,page) : summarize(runId,await workspace.invoke("detail",runId));
      return {code:summary.gate==="passed"?0:1,summary};
    } finally {
      if(workspace){
        const previous=phase;
        phase="close";
        await (closing ??= workspace.close());
        phase=previous;
      }
      signal.throwIfAborted();
    }
  } catch(error){
    if(signal.aborted)return {code:signal.reason==="SIGTERM"?143:130,message:"Evaluation client interrupted. Check Run history before retrying.",runId};
    const recovery=phase==="open" ? workspaceOpenRecovery(error) : undefined;
    return {code:2,message:recovery ?? phaseErrors[phase],phase,runId};
  } finally {
    signal.removeEventListener("abort",interrupt);
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href){
  const controller=new AbortController();
  const onInt=()=>controller.abort("SIGINT");
  const onTerm=()=>controller.abort("SIGTERM");
  process.on("SIGINT",onInt);
  process.on("SIGTERM",onTerm);
  try{
    const result=await evaluate(process.argv.slice(2),controller.signal,
      runId=>process.stderr.write(JSON.stringify({event:"admitted",runId})+"\n"));
    if("summary" in result && result.summary)process.stdout.write(JSON.stringify(result.summary)+"\n");
    else if(result.code===0)process.stdout.write(usage+"\n");
    else process.stderr.write(JSON.stringify({error:result.message,phase:result.phase,runId:result.runId})+"\n");
    process.exitCode=result.code;
  } finally {
    process.off("SIGINT",onInt);
    process.off("SIGTERM",onTerm);
  }
}
