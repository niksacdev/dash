import {randomUUID} from "node:crypto";
import {AgentCredentialExposure,agentRunReceiptSchema,ProviderPreflightError,ProviderRejectedError,type AgentCandidate,type ChatTurn,type RuntimeAdapters} from "./runtime-types.cjs";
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
):Promise<void> {
  if(!invoke)throw new ProviderPreflightError("Agent dispatch is unavailable in this runner. Reopen DASH and reconnect the deployment.");
  signal.throwIfAborted();
  const input=agentCaseInput(messages);
  const sessionKey=randomUUID();
  const idempotencyKey=result.trace.id;
  result.dispatchedMessages=[{role:"user",content:input}];
  result.dispatchState="pending";
  result.agent={provider:"hermes",sessionKey,status:"unknown",traceCoverage:"unavailable",actions:[]};
  save();
  let observing=true,confirmed=false;
  let checkpointFailure:unknown;
  const write=()=>{
    try{save();}
    catch(error){checkpointFailure=error;throw error;}
  };
  const matchedReceipt=(raw:unknown)=>{
    const receipt=agentRunReceiptSchema.parse(raw);
    if(receipt.sessionKey!==sessionKey || (result.agent?.remoteRunId && receipt.remoteRunId!==result.agent.remoteRunId))
      throw Error("The agent receipt does not identify this case attempt.");
    // An uncertain admission may have only a run ID. Once attested, every later
    // checkpoint must retain that identity, including optional trace enrichment.
    if((receipt.servedRevision!==undefined && receipt.servedRevision!==candidate.flow?.digest) ||
        (candidate.flow && (result.agent?.servedRevision || receipt.status==="completed") && receipt.servedRevision!==candidate.flow.digest))
      throw Error("The agent receipt did not confirm the selected revision.");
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
    const receipt=matchedReceipt(raw);
    if(receipt.status!=="completed" || !receipt.remoteRunId || typeof answer!=="string" || !answer.trim())
      throw Error("The agent has no confirmed completed answer.");
    if(apiKey && answer.includes(apiKey))throw new AgentCredentialExposure();
    result.agent=receipt;
    result.output=answer;
    result.finishReason="completed";
    delete result.dispatchState;
    result.trace.finished=new Date().toISOString();
    write();
    confirmed=true;
  };
  try {
    const response=await invoke(candidate,input,{apiKey,signal,sessionKey,idempotencyKey,onReceipt,onConfirmedAnswer});
    if(response.agent.status!=="completed")throw Error("The agent has no confirmed completed answer.");
    if(!confirmed && response.output.trim())onConfirmedAnswer(response.output,response.agent);
    else onReceipt(response.agent);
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
    if(error instanceof AgentCredentialExposure){
      // The host confirmed completion, but its final answer must never be
      // persisted or sent for grading. Use a static, operator-safe explanation.
      delete result.dispatchState;
      result.output=null;result.error=new AgentCredentialExposure().message;
    }else if(error instanceof ProviderPreflightError && !result.agent?.remoteRunId){
      delete result.agent;
      delete result.dispatchedMessages;
      delete result.dispatchState;
      result.error=error.message;
    }else if(error instanceof ProviderRejectedError || result.agent?.status==="failed" || result.agent?.status==="cancelled"){
      delete result.dispatchState;
      result.error=error instanceof ProviderRejectedError?error.message:"The agent ended without a completed answer. Inspect the host run and its observed tool actions.";
    }else{
      result.dispatchState=signal.aborted?"canceled":"interrupted";
      result.error="DASH could not confirm the agent’s final answer. Inspect the host run before starting another attempt.";
    }
    throw error;
  }finally{observing=false;}
}
