import type {UiRunDetail, UiStartRun} from "../contracts/index.cjs";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import type {LocalCandidate,RuntimeAdapters} from "../lib/runtime-types.cjs";
import type {WorkspaceService} from "../lib/workspace-service.cjs";
import {opikJudgeRequest} from "./opik-judge-fixture.cjs";
import {auditReply} from "./audit-fixture.cjs";
import {inventory,reply} from "./runtime-fixtures.cjs";

export const privateMarker="held-out-inspection-value-4539";
export const publicTask="Review receiving packet K17 and report its disposition.";
export const modelLanes=["lfm3-1.7b","lane-b"].map((model):LocalCandidate=>({
  id:"lmstudio/"+model,model,provider:"lmstudio",kind:"model",loaded:true,revision:"fixture-weights-v1",
}));

const judge:LocalCandidate={...modelLanes[0],model:"independent-judge",id:"lmstudio/independent-judge"};
export function modelTransport(){
  const calls:{id:string;input:string}[]=[];
  const adapters:RuntimeAdapters={
    discover:async()=>[inventory([...modelLanes,judge])],
    probeChatJudge:async()=>{},
    invoke:async(model,messages,options)=>{
      if(options.planning){
        const properties=z.object({properties:z.record(z.string(),z.unknown())}).parse(options.structured).properties;
        if(properties.audit)return reply(JSON.stringify(auditReply(messages)));
        if(properties.requirements)return reply(JSON.stringify({title:"Receiving decision",metrics:["Disposition agreement"],
          requirements:["The answer states whether receiving should hold the packet."]}));
        return reply(JSON.stringify({prompt:publicTask}));
      }
      if(model.id===judge.id){
        const request=opikJudgeRequest(messages);
        assert.ok(request);
        if(request.stage==="geval-steps")return reply("Check whether the disposition is HOLD.");
        assert.equal(request.evidence.reference,privateMarker);
        return reply(JSON.stringify({score:request.evidence.output==="HOLD"?10:0,reason:"Checked the disposition."}));
      }
      calls.push({id:model.id,input:JSON.stringify(messages)});
      return reply(model.id===modelLanes[0].id?"HOLD":"RELEASE",{}, "stop");
    },
  };
  return {adapters,calls};
}

export async function prepareQuick(service:WorkspaceService):Promise<UiStartRun>{
  await service.invoke("refresh");
  const draft=await service.invoke("designPrompt",{mode:"quick",objective:publicTask,metrics:"",domain:"Manufacturing",requestId:randomUUID()});
  const approved=await service.invoke("approvePrompt",{draftId:draft.draftId,prompt:draft.prompt,metrics:draft.metrics});
  const graderId=await service.invoke("saveGrader",{intent:"create",name:"Receiving disposition",type:"opik",judgeId:judge.id,requiredEvidence:["reference"],industry:"Manufacturing",
    category:"Receiving",criteria:"HOLD",threshold:1});
  const options=await service.invoke("quickGraderOptions",approved.id);
  assert.ok(options.available.some(g=>g.id===graderId));
  return {mode:"quick",approvedPromptId:approved.id,datasetId:null,candidateScope:"models",candidateIds:modelLanes.map(m=>m.id),
    graderIds:[graderId],measureGraders:approved.metrics.map(metric=>({metric,kind:"saved",graderId})),
    expectedAnswer:privateMarker,animation:false};
}

// Only fields that are intended to describe the same scientific result across launches.
export function savedOutcome({manifest,results,assessments}:UiRunDetail){
  return {promptHash:manifest.promptHash,caseSetHash:manifest.caseSetHash,approved:manifest.approvedPromptId,
    candidates:manifest.candidates.map(m=>({id:m.id,revision:m.revision})),
    graders:manifest.graders.map(g=>({id:g.id,version:g.version})),
    outputs:results.map(r=>({id:r.candidateId,case:r.caseId,output:r.output,score:r.score,wire:r.dispatchedMessages})),
    assessments:assessments.map(g=>({id:g.graderId ?? g.name,candidate:g.candidate ?? "",score:g.value})).sort((a,b)=>(a.id+a.candidate).localeCompare(b.id+b.candidate))};
}
