import {opikAgentTools} from "./opik-agent-tools.cjs";
import type {RunResult} from "./run-types.cjs";
import type {TraceReviewRemoteFacts} from "./trace-reviewers.cjs";

type ToolProjection=TraceReviewRemoteFacts["tools"][number];

/** Derive exactly the public facts which this case can support about exported tool executions. */
export function localReviewToolProjections(result:RunResult,projected=opikAgentTools(result,"local trace review")):Map<number,ToolProjection> {
  const projections=new Map<number,ToolProjection>();
  const agent=result.agent;
  if(!agent || !projected)return projections;
  const issuers=new Map<string,number[]>(),receivers=new Map<string,{turn:number;error:boolean}[]>();
  for(const [turn,links] of projected.turns){
    for(const request of links.requested ?? [])if(request.call_ref){
      const seen=issuers.get(request.call_ref) ?? [];seen.push(turn);issuers.set(request.call_ref,seen);
    }
    for(const received of links.received ?? [])if(received.call_ref){
      const seen=receivers.get(received.call_ref) ?? [];seen.push({turn,error:received.error});receivers.set(received.call_ref,seen);
    }
  }
  for(const event of agent.actions){
    // Only terminal executions with a measured interval can have a native tool span.
    if(event.phase==="started" || event.durationMs===undefined || !event.at || !Number.isFinite(Date.parse(event.at)))continue;
    const facts=projected.actions.get(event.seq);
    const requests=facts?.call_ref?issuers.get(facts.call_ref):undefined;
    const deliveries=facts?.call_ref?receivers.get(facts.call_ref):undefined;
    const request=requests?.length===1?requests[0]:undefined;
    const received=request!==undefined && deliveries?.length && deliveries.every(r=>r.turn>request && r.error===(event.phase==="failed"))?
      Math.min(...deliveries.map(r=>r.turn)):undefined;
    projections.set(event.seq,{eventSequence:event.seq,outcome:event.phase,lookup:facts?.lookup_status,
      requiredSigned:facts?.required_revision_listed_as_signed,requestTurn:request,receivedTurn:received});
  }
  return projections;
}

/** Duration, span totals and judge feedback do not change business claims; tool I/O and delivery can. */
export function groundingMirrorVerified(remote:TraceReviewRemoteFacts,result:RunResult,local:Map<number,ToolProjection>):boolean {
  if(remote.localTraceId!==result.trace.id || remote.toolSpans!==remote.tools.length || remote.toolSpans!==local.size)return false;
  const localSequences=(result.agent?.actions ?? []).map(event=>event.seq);
  if(new Set(localSequences).size!==localSequences.length)return false;
  const seen=new Set<number>();
  for(const fact of remote.tools){
    if(fact.eventSequence===undefined || seen.has(fact.eventSequence))return false;
    seen.add(fact.eventSequence);
    const original=local.get(fact.eventSequence);
    if(!original || original.outcome!==fact.outcome || original.lookup!==fact.lookup || original.requiredSigned!==fact.requiredSigned ||
       (fact.requestTurn!==undefined && original.requestTurn!==fact.requestTurn) ||
       (fact.receivedTurn!==undefined && (fact.requestTurn===undefined || original.receivedTurn!==fact.receivedTurn)))return false;
  }
  return true;
}
