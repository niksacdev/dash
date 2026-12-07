import {appMonitor} from "./application-monitor.cjs";
import {agentNoAnswer,agentLengthStop,lastLengthLimitedTurn} from "./agent-length-stop.cjs";
import {randomUUID} from "node:crypto";
import {AsyncResource} from "node:async_hooks";
import {AgentCredentialExposure,AgentPrivateChannelExposure,AgentStatusReadFailure,AgentWithheldAnswer,agentAnswerExposure,agentRunReceiptSchema,bindPublicRationale,ProviderPreflightError,ProviderRejectedError,type AgentCandidate,type AgentRunReceipt,type ChatTurn,type RuntimeAdapters} from "./runtime-types.cjs";
import type {RunResult} from "./run-types.cjs";

// The endpoint owns its system message and conversation. Submit the scenario and
// any recorded turns as one public user task in a fresh host session.
export function agentCaseInput(messages:readonly ChatTurn[]):string {
  if (messages.length===1 && messages[0].role==="user") return messages[0].content;
  return JSON.stringify({case_messages:messages.map(({role,content})=>({role,content}))});
}

export async function executeAgentCase(
  candidate:AgentCandidate, messages:ChatTurn[], result:RunResult, invoke:RuntimeAdapters["invokeAgent"],
  apiKey:string|undefined,signal:AbortSignal,save:()=>void,
  onProviderReasoning?:import("./runtime-types.cjs").ProviderReasoningSink,
):Promise<void> {
  if(!invoke)throw new ProviderPreflightError("Agent dispatch is unavailable in this runner. Reopen DASH and reconnect the deployment.");
  signal.throwIfAborted();
  const input=agentCaseInput(messages);
  const sessionKey=randomUUID();
  const idempotencyKey=result.trace.id;
  result.dispatchedMessages=[{role:"user",content:input}];
  result.dispatchState="pending";
  result.agent={provider:candidate.provider,sessionKey,status:"unknown",traceCoverage:"unavailable",actions:[]};
  save();
  let observing=true,confirmed=false;
  let markAnswerSaved=()=>{};
  const answerSaved=new Promise<void>(resolve=>{markAnswerSaved=resolve;});
  let checkpointFailure:unknown;
  // Host receipts may outlive the inference span. Their writes belong to the executing run.
  const write=AsyncResource.bind(()=>{
    try{save();}
    catch(error){checkpointFailure=error;throw error;}
  });
  const matchedReceipt=(raw:unknown,answer:string|null=result.output)=>{
    const receipt=agentRunReceiptSchema.parse(raw);
    if(receipt.provider!==candidate.provider || receipt.sessionKey!==sessionKey || (result.agent?.remoteRunId && receipt.remoteRunId!==result.agent.remoteRunId))
      throw Error("The agent receipt does not identify this case attempt.");
    // An uncertain admission may have only a run ID. Once attested, every later
    // checkpoint must retain that identity, including optional trace enrichment.
    if((receipt.servedRevision!==undefined && receipt.servedRevision!==candidate.flow?.digest) ||
        (candidate.flow && (result.agent?.servedRevision || receipt.status==="completed") && receipt.servedRevision!==candidate.flow.digest))
      throw Error("The agent receipt did not confirm the selected revision.");
    if(apiKey){
      const containsKey=(runtime:AgentRunReceipt["runtime"])=>runtime && (runtime.model.includes(apiKey) || runtime.provider.includes(apiKey));
      if(containsKey(receipt.runtime))delete receipt.runtime;
      // Removing a private request also removes its result's attribution, even when a returned packet ID differed.
      const hiddenRequests=new Set(receipt.actions.filter(action=>action.request?.packet_id.includes(apiKey)).map(action=>action.callId));
      for(const action of receipt.actions){
        if(action.section && (hiddenRequests.has(action.callId) || JSON.stringify(action.section).includes(apiKey)))delete action.section;
        if(action.handoff && JSON.stringify(action.handoff).includes(apiKey))delete action.handoff;
        if(action.request?.packet_id.includes(apiKey))delete action.request;
        if(action.evidence && JSON.stringify(action.evidence).includes(apiKey))delete action.evidence;
      }
      for(const turn of receipt.turns ?? []){
        if(containsKey(turn.runtime))delete turn.runtime;
        if(turn.offeredTools?.some(tool=>tool.includes(apiKey)))delete turn.offeredTools;
        if(turn.receivedToolResults?.some(ref=>ref.callId.includes(apiKey) || ref.tool.includes(apiKey)))delete turn.receivedToolResults;
        if(turn.requestedTools?.some(ref=>ref.callId.includes(apiKey) || ref.tool.includes(apiKey)))delete turn.requestedTools;
        if(turn.publicNote?.text.includes(apiKey))delete turn.publicNote;
      }
    }
    bindPublicRationale(receipt,answer);
    return receipt;
  };
  const onReceipt=(raw:unknown)=>{
    if(!observing)return;
    const receipt=matchedReceipt(raw);
    if(confirmed && receipt.status!=="completed")return;
    result.agent=receipt;
    write();
  };
  const onConfirmedAnswer=(answer:string,raw:unknown)=>{
    if(!observing || confirmed)return;
    const receipt=matchedReceipt(raw,answer);
    if(receipt.status!=="completed" || !receipt.remoteRunId || typeof answer!=="string" || !answer.trim())
      throw Error("The agent has no confirmed completed answer.");
    const exposure=agentAnswerExposure(candidate.provider,answer,apiKey);
    if(exposure)throw exposure;
    result.agent=receipt;
    result.output=answer;
    result.finishReason="completed";
    delete result.dispatchState;
    result.trace.finished=new Date().toISOString();
    write();
    confirmed=true;
    markAnswerSaved();
  };
  const receive=async()=>{
    const response=await invoke(candidate,input,{apiKey,signal,sessionKey,idempotencyKey,onReceipt,onConfirmedAnswer,
      ...(onProviderReasoning && {onProviderReasoning:(turn,text,truncated)=>{if(observing && !signal.aborted)onProviderReasoning(turn,text,truncated);}})});
    if(response.agent.status!=="completed")throw Error("The agent has no confirmed completed answer.");
    if(!confirmed && response.output.trim())onConfirmedAnswer(response.output,response.agent);
    else onReceipt(response.agent);
    return response;
  };
  try {
    const {pending}=await appMonitor.async("agent.infer",async()=>{
      const pending=receive();
      // A provider may continue reading usage or traces after it checkpoints a matched answer.
      await Promise.race([answerSaved,pending]);
      return {pending};
    },()=>confirmed?"success":"failed",signal);
    const response=await pending;
    result.telemetry=response.telemetry;
    result.finishReason=response.finishReason;
    result.reportedFinishReason=response.reportedFinishReason ?? response.finishReason;
    delete result.dispatchState;
    result.trace.finished??=new Date().toISOString();
    if(!confirmed)result.error="The agent completed with an empty response.";
    write();
  }catch(error){
    if(checkpointFailure)throw checkpointFailure;
    // Optional status reads cannot revoke a persistently confirmed public answer.
    if(confirmed)return;
    if(error instanceof ProviderRejectedError && error.rateLimit)result.rateLimit=error.rateLimit;
    if(error instanceof AgentWithheldAnswer){
      // The host confirmed completion, but its final answer must never be
      // persisted or sent for grading. Use a static, operator-safe explanation.
      delete result.dispatchState;
      result.output=null;result.error=error instanceof AgentPrivateChannelExposure?new AgentPrivateChannelExposure().message:new AgentCredentialExposure(candidate.provider).message;
    }else if(error instanceof ProviderPreflightError && !result.agent?.remoteRunId){
      delete result.agent;
      delete result.dispatchedMessages;
      delete result.dispatchState;
      result.error=error.message;
    }else if(error instanceof ProviderRejectedError || result.agent?.status==="failed" || result.agent?.status==="cancelled"){
      delete result.dispatchState;
      result.error=error instanceof ProviderRejectedError?error.message:lastLengthLimitedTurn(result)?agentLengthStop:agentNoAnswer;
    }else{
      result.dispatchState=signal.aborted?"canceled":"interrupted";
      result.error=error instanceof AgentStatusReadFailure ? error.message :
        "DASH could not confirm the agent’s final answer. Inspect the host run before starting another attempt.";
    }
    throw error;
  }finally{observing=false;}
}
