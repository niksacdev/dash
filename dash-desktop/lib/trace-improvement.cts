import {lastLengthLimitedTurn} from "./agent-length-stop.cjs";
import {publicAgentMetadata} from "./agent-public-text.cjs";
import {opikAgentTools,type OpikAgentTools} from "./opik-agent-tools.cjs";
import type {RunResult} from "./run-types.cjs";
import type {TraceReviewFinding,TraceReviewRemoteFacts} from "./trace-reviewers.cjs";

interface CitationFact { id:string;source:string;text:string }
interface TimedFact extends CitationFact {turn:number;durationMs:number;outputTokens?:number}
interface ToolHandoff {requestTurn:number;receivedTurn:number;tool?:string;lookup:boolean}

const cite=(f:CitationFact)=>({id:f.id,source:f.source,quote:f.text});

export function measuredTurnDifference([slow,fast]:readonly [TimedFact,TimedFact]):string {
  const format=(n:number)=>n.toLocaleString("en-US",{maximumFractionDigits:6});
  const describe=(f:TimedFact)=>"Turn "+f.turn+" took "+format(f.durationMs)+" ms"+
    (f.outputTokens===undefined?"":" and produced "+format(f.outputTokens)+" output tokens")+".";
  return describe(slow)+" "+describe(fast)+" The measured difference was "+format(slow.durationMs-fast.durationMs)+" ms.";
}

export function localHandoff(result:RunResult,requestTurn:number,receivedTurn:number,links:OpikAgentTools|undefined):ToolHandoff|undefined {
  const agent=result.agent;
  if(agent?.provider!=="pi" || !agent.remoteRunId || !agent.servedRevision || agent.status!=="completed" || agent.traceCoverage!=="complete")return;
  const issuers=agent.turns?.filter(t=>t.turn===requestTurn),receivers=agent.turns?.filter(t=>t.turn===receivedTurn);
  if(issuers?.length!==1 || receivers?.length!==1 || issuers[0].stopReason!=="toolUse")return;
  // Use the publisher's verified, case-scoped call identity, including its reused-ID and phase checks.
  const requests=links?.turns.get(requestTurn)?.requested,deliveries=links?.turns.get(receivedTurn)?.received;
  if(!links || requests?.length!==1 || deliveries?.length!==1)return;
  const [request]=requests,[received]=deliveries;
  if(!request.call_ref || received.call_ref!==request.call_ref || received.error)return;
  const completions=agent.actions.filter(a=>a.phase==="completed" && links.actions.get(a.seq)?.call_ref===request.call_ref);
  if(completions.length!==1)return;
  // Only user-visible, conventional tool names belong in a recommendation.
  const tool=publicAgentMetadata(request.tool) && /^[a-z][a-z0-9_.-]{0,59}$/i.test(request.tool)?request.tool:undefined;
  return {requestTurn,receivedTurn,tool,lookup:!!completions[0].evidence};
}

function nativeHandoff(remote:TraceReviewRemoteFacts,requestTurn:number,receivedTurn:number):ToolHandoff|undefined {
  const within=remote.tools.filter(t=>t.requestTurn===requestTurn || t.receivedTurn===receivedTurn);
  if(within.length!==1)return;
  const [tool]=within;
  if(tool.outcome!=="completed" || tool.requestTurn!==requestTurn || tool.receivedTurn!==receivedTurn)return;
  return {requestTurn,receivedTurn,lookup:tool.lookup!==undefined};
}

export function substantialTurnGap(slow:TimedFact,fast:TimedFact):boolean {
  return slow.turn!==fast.turn && slow.durationMs>=2*fast.durationMs && slow.durationMs-fast.durationMs>=1000;
}

/** The globally fastest turn may be unrelated to the slow tool call. Keep the measurement boundary and compare actual handoffs. */
export function mostSignificantToolExperiment(result:RunResult,timings:TimedFact[],quality:CitationFact[],nativeBoundary:boolean,
  remote?:TraceReviewRemoteFacts,localLinks?:OpikAgentTools):TraceReviewFinding|undefined {
  const sameBoundary=timings.filter(t=>t.source.startsWith("Opik ")===nativeBoundary);
  const unique=sameBoundary.filter(t=>sameBoundary.filter(other=>t.turn===other.turn).length===1);
  const pairs=unique.flatMap(slow=>unique.filter(fast=>substantialTurnGap(slow,fast)).map(fast=>({slow,fast})));
  pairs.sort((a,b)=>(b.slow.durationMs-b.fast.durationMs)-(a.slow.durationMs-a.fast.durationMs));
  for(const {slow,fast} of pairs){
    const experiment=linkedToolExperiment(result,[slow,fast],quality,remote,localLinks);
    if(experiment)return experiment;
  }
  return undefined;
}

/** Select a reversible instruction experiment only when the two measured turns share a verified tool result. */
export function linkedToolExperiment(result:RunResult,pair:readonly [TimedFact,TimedFact],quality:readonly CitationFact[],
  remote?:TraceReviewRemoteFacts,localLinks?:OpikAgentTools):TraceReviewFinding|undefined {
  if(!result.output?.trim() || result.agent?.status!=="completed")return;
  const [slow,fast]=pair;
  if(!substantialTurnGap(slow,fast))return;
  const requestTurn=Math.min(slow.turn,fast.turn),receivedTurn=Math.max(slow.turn,fast.turn);
  const native=slow.source.startsWith("Opik ");
  const link=native ? remote?.localTraceId===result.trace.id && nativeHandoff(remote,requestTurn,receivedTurn) :
    localHandoff(result,requestTurn,receivedTurn,localLinks ?? opikAgentTools(result,"local trace review"));
  if(!link)return;
  const selecting=slow.turn===requestTurn;
  if(!selecting){
    // A turn can ingest a result and immediately start another lookup. Only an observed final stop supports an answer-length experiment.
    const turns=result.agent.turns ?? [],final=turns.filter(t=>t.turn===receivedTurn);
    if(final.length!==1 || final[0].stopReason!=="stop" || final[0].requestedTools?.length || turns.some(t=>t.turn>receivedTurn))return;
  }
  const tool=link.tool?"the "+link.tool+" tool":"the tool";
  const knownInputs=result.agent.actions.some(a=>a.turn===requestTurn && a.phase==="started" && a.request);
  const knownOutput=result.agent.actions.some(a=>a.turn===requestTurn && a.phase==="completed" && a.evidence);
  const toolControl=knownInputs && knownOutput?"Verify identical tool arguments and result. ":"Record and compare the tool arguments and result for both variants. ";
  const handoff="Turn "+requestTurn+" requested "+tool+". Turn "+receivedTurn+" received its completed result.";
  // Pi records completion_tokens and its separately reported reasoning-token detail.
  // A provider can omit that detail; a missing count cannot establish visible answer length.
  const corresponding=result.agent.provider==="pi"?result.agent.turns?.filter(t=>t.turn===slow.turn):undefined;
  const measured=corresponding?.length===1?corresponding[0]:undefined;
  const count=measured?.thinking?.tokens;
  const reasoning=count!==undefined && slow.outputTokens!==undefined && count<=slow.outputTokens && measured?.usage?.outputTokens===slow.outputTokens?
    "Pi reported "+count.toLocaleString("en-US")+" reasoning tokens within turn "+slow.turn+"’s output-token count.":undefined;
  const stage=selecting?"tool-selection":"post-tool answer";
  const qualityTest=quality.length?"Check the disposition against the approved reference and require no regression on pinned business scores.":
    "No scored business check establishes answer quality. Have an SME verify the expected disposition before adopting the change.";
  const baseline="Compare baseline and one instruction change on the same case, tool data, model and inference settings. Measure turn "+slow.turn+
    " latency"+(slow.outputTokens!==undefined?" and output tokens":"; enable output-token reporting")+". "+toolControl;
  return {reviewer:"trace-performance-reviewer",category:"Runtime performance",target:"agent",measuredTurns:{slow:slow.turn,fast:fast.turn},
    observation:measuredTurnDifference(pair)+" The slower turn was the "+stage+" turn."+(reasoning?" "+reasoning:""),
    change:selecting?"Test a pre-tool instruction to resolve the required "+(link.lookup?"lookup key":"arguments")+
      " for "+tool+" and defer the explanation until its result arrives. Keep required validation and approval steps.":
      "Test a post-tool instruction to answer the business question once, citing the returned evidence and preserving required details.",
    retest:baseline+qualityTest,
    citations:[...pair.map(cite),{id:"tool-handoff",source:native?"Opik model context · tool handoff":"Pi model context · tool handoff",quote:handoff},...(reasoning?[{id:"turn-usage",source:"Pi turn "+slow.turn+" · reported token usage",quote:reasoning}]:[]),...quality.slice(0,reasoning?1:2).map(cite)]};
}

/** Explain a reported terminal length stop without treating the missing answer as an incorrect business decision. */
export function lengthStopExperiment(result:RunResult,remote?:TraceReviewRemoteFacts):TraceReviewFinding|undefined {
  const last=lastLengthLimitedTurn(result);
  if(!last)return;
  const spans=remote?.turns.filter(t=>t.turn===last.turn);
  if(remote && (remote.localTraceId!==result.trace.id || spans?.length!==1 || !spans[0].lengthLimited))return;
  const measured=spans?.[0],tokens=last.usage?.outputTokens,reasoning=last.thinking?.tokens;
  const source=remote?"Opik model span":"Agent model turn";
  const receipt="Turn "+last.turn+" reported stop reason length.";
  const usage=tokens===undefined?"":" The deployment reported "+tokens.toLocaleString("en-US")+" output tokens"+
    (reasoning!==undefined && reasoning<=tokens?", including "+reasoning.toLocaleString("en-US")+" reasoning tokens":"")+".";
  const duration=measured?.durationMs ?? last.durationMs;
  return {reviewer:"trace-performance-reviewer",category:"Runtime performance",target:"agent",
    observation:"The agent returned no final answer. "+receipt+usage,
    change:"Test one change to the deployment’s generation budget. Check the model’s context limit and input size first so the trial has room for a final answer.",
    retest:"Repeat the same case with the same model, instructions and tool data. Compare final-answer completion, the reported stop reason, latency and output tokens. Grade any completed answer against the original business checks.",
    citations:[{id:"terminal-stop",source:source+" "+last.turn,quote:receipt+(duration===undefined?"":" Duration: "+duration+" ms.")},
      ...(usage?[{id:"terminal-usage",source:"Agent turn "+last.turn+" · reported usage",quote:usage.trim()}]:[])]};
}
