import {createHash} from "node:crypto";
import type {AgentRunReceipt} from "./runtime-types.cjs";
import type {RunResult} from "./run-types.cjs";

// IDs may repeat in incomplete owner traces. Publish links only for a unique execution.
function observedCallLinks(receipt:AgentRunReceipt,namespace:readonly string[]) {
  const byCall=new Map<string,AgentRunReceipt["actions"]>();
  for(const event of receipt.actions) {
    if(!event.callId)continue;
    const previous=byCall.get(event.callId);
    if(previous)previous.push(event);
    else byCall.set(event.callId,[event]);
  }
  const requests=(receipt.turns ?? []).flatMap(turn=>
    (turn.requestedTools ?? []).map(call=>({...call,turn:turn.turn})));
  const deliveries=(receipt.turns ?? []).flatMap(turn=>
    (turn.receivedToolResults ?? []).map(result=>({...result,turn:turn.turn})));
  return (id:string,tool:string,observation?:{issued:number}|{received:number})=>{
    if(receipt.traceCoverage!=="complete")return {};
    const call=byCall.get(id) ?? [];
    const issuers=requests.filter(request=>request.callId===id);
    const starts=call.filter(event=>event.phase==="started");
    const ends=call.filter(event=>event.phase!=="started");
    if(!call.length || starts.length>1 || ends.length>1 || issuers.length>1 ||
       call.some(event=>event.tool!==tool) || issuers.some(event=>event.tool!==tool) ||
       (starts[0] && ends[0] && starts[0].seq>=ends[0].seq))return {};
    const turns=new Set([...call,...issuers].flatMap(event=>event.turn===undefined?[]:[event.turn]));
    if(turns.size>1 || (observation && "issued" in observation && !turns.has(observation.issued)))return {};
    if(observation) {
      if(starts.length!==1 || issuers.length!==1)return {};
      if("received" in observation && (ends.length!==1 || deliveries.some(result=>result.callId===id &&
         (result.tool!==tool || result.error!==(ends[0].phase==="failed") || result.turn<=issuers[0].turn))))return {};
    }
    return {call_ref:createHash("sha256").update(JSON.stringify([...namespace,id])).digest("hex").slice(0,24)};
  };
}

interface TurnRef { tool:string; call_ref?:string }
interface TurnFacts { received?:Array<TurnRef & {error:boolean}>; requested?:TurnRef[] }
interface ActionFacts { call_ref?:string; lookup_status?:"found"|"not_found"; required_revision_listed_as_signed?:boolean }
export interface OpikAgentTools { turns:Map<number,TurnFacts>; actions:Map<number,ActionFacts> }

/** Reduce the owner receipt before the shared diagnostics projection removes local-only fields. */
export function opikAgentTools(result:RunResult,destination:string):OpikAgentTools|undefined {
  const receipt=result.agent;
  if(!receipt)return undefined;
  const link=observedCallLinks(receipt,[destination,result.trace.runId,result.candidateId,result.caseId,result.trace.id]);
  const turns=new Map<number,TurnFacts>(),actions=new Map<number,ActionFacts>();
  for(const turn of receipt.turns ?? []) {
    if(!turn.receivedToolResults && !turn.requestedTools)continue;
    turns.set(turn.turn,{
      ...(turn.receivedToolResults && {received:turn.receivedToolResults.map(r=>({
        tool:r.tool,...link(r.callId,r.tool,{received:turn.turn}),error:r.error,
      }))}),
      ...(turn.requestedTools && {requested:turn.requestedTools.map(r=>({
        tool:r.tool,...link(r.callId,r.tool,{issued:turn.turn}),
      }))}),
    });
  }
  for(const event of receipt.actions){
    const evidence=receipt.traceCoverage==="complete" && receipt.status==="completed" &&
      event.phase==="completed" && event.tool==="lookup_packet" ? event.evidence : undefined;
    actions.set(event.seq,{...(event.callId && link(event.callId,event.tool)),
      ...(evidence?.kind==="commissioning-packet" && {lookup_status:evidence.status,
        ...(evidence.status==="found" && {required_revision_listed_as_signed:evidence.signedRevisions.includes(evidence.requiredSignedRevision)})})});
  }
  return {turns,actions};
}
