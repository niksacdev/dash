import {createHash} from "node:crypto";
import {isRecord} from "./runtime-types.cjs";
import type {NativeOpik} from "./opik-types.cjs";
import type {TraceReviewRemoteFacts} from "./trace-reviewers.cjs";

export const feedbackNameDigest=(name:string)=>createHash("sha256").update(name).digest("hex");

export interface PublishedCase {
  run:string; candidate:string; caseId:string; localTraceId:string; traceId:string; rootSpan:string;
  projectId?:string; project:string; spans:ReadonlyMap<string,string>;
}
export class TraceIdentityError extends Error {}

type ListedSpan=NonNullable<Awaited<ReturnType<NativeOpik["spans"]["getSpansByProject"]>>["content"]>[number];
type ToolFact=TraceReviewRemoteFacts["tools"][number];
type Interval={start:number;end:number};
type Claim=Interval & {tool:unknown;turn:number;error?:unknown};
type Execution=Interval & {tool:unknown;turn?:unknown;fact?:ToolFact};
const reference=(value:unknown)=>typeof value==="string" && /^[a-f0-9]{24}$/.test(value)?value:undefined;
const validTimes=(e:Interval)=>Number.isFinite(e.start) && Number.isFinite(e.end) && e.start<=e.end;
const interval=(s:ListedSpan):Interval=>({start:s.startTime.getTime(),end:s.endTime?.getTime() ?? NaN});

function append<T>(map:Map<string,T[]>,key:string,value:T) {
  const found=map.get(key);
  if(found)found.push(value);else map.set(key,[value]);
}

// Only the journal's case-scoped references participate. Arguments and raw model/tool
// text never enter the derived facts. An incomplete or contradictory join stays absent.
class CaseHandoffs {
  incomplete=false;
  private readonly requests=new Map<string,Claim[]>();
  private readonly deliveries=new Map<string,Claim[]>();
  private readonly executions=new Map<string,Execution[]>();
  model(span:ListedSpan,turn:number):void {
    if(!isRecord(span.metadata) || span.metadata.turn!==turn){this.incomplete=true;return;}
    const observe=(payload:unknown,field:"requested_tools"|"received_tool_results",claims:Map<string,Claim[]>)=>{
      if(payload==null)return;
      if(!isRecord(payload)){this.incomplete=true;return;}
      if(!(field in payload))return;
      const entries=payload[field];
      if(!Array.isArray(entries) || entries.length>8){this.incomplete=true;return;}
      for(const item of entries){
        if(!isRecord(item)){this.incomplete=true;return;}
        const ref=reference(item.call_ref);
        if(ref)append(claims,ref,{...interval(span),tool:item.tool,turn,error:item.error});
      }
    };
    observe(span.output,"requested_tools",this.requests);
    observe(span.input,"received_tool_results",this.deliveries);
  }
  tool(span:ListedSpan,identity:string,fact?:ToolFact):void {
    if(span.input==null)return;
    if(!isRecord(span.input)){this.incomplete=true;return;}
    const ref=reference(span.input.call_ref);
    if(!ref)return;
    const meta=span.metadata,seq=/^agent-tool\/(0|[1-9]\d*)$/.exec(identity);
    const consistent=isRecord(meta) && seq && meta.event_sequence===Number(seq[1]) && meta.outcome===fact?.outcome;
    append(this.executions,ref,{...interval(span),tool:span.name,turn:isRecord(meta)?meta.turn:undefined,fact:consistent?fact:undefined});
  }
  apply():void {
    if(this.incomplete)return;
    for(const [ref,executions] of this.executions){
      const requests=this.requests.get(ref),execution=executions[0],fact=execution.fact;
      if(!fact || executions.length!==1 || requests?.length!==1 || typeof execution.tool!=="string" || !execution.tool)continue;
      const requested=requests[0];
      if(requested.tool!==execution.tool || (execution.turn!==undefined && requested.turn!==execution.turn) ||
        !validTimes(requested) || !validTimes(execution) || requested.end>execution.start)continue;
      const received=this.deliveries.get(ref) ?? [];
      if(new Set(received.map(r=>r.turn)).size!==received.length || received.some(r=>r.tool!==execution.tool ||
        r.error!==(fact.outcome==="failed") || r.turn<=requested.turn || !validTimes(r) || execution.end>r.start))continue;
      fact.requestTurn=requested.turn;
      if(received.length)fact.receivedTurn=Math.min(...received.map(r=>r.turn));
    }
  }
}

// Read only identities journaled by this profile's successful export. Text, annotations,
// attachments and raw tool I/O from a shared workspace never enter a reviewer prompt.
export async function readPublishedCase(api:NativeOpik, row:PublishedCase, signal:AbortSignal,
  feedbackPins:ReadonlyMap<string,string>=new Map()):Promise<TraceReviewRemoteFacts> {
  const opts={maxRetries:0,timeoutInSeconds:12,abortSignal:signal};
  const projectId=row.projectId ?? (await api.projects.retrieveProject({name:row.project},opts)).id;
  const trace=await api.traces.getTraceById(row.traceId,{stripAttachments:true},opts);
  const metadata=trace.metadata;
  if(!projectId || trace.id!==row.traceId || trace.projectId!==projectId || !isRecord(metadata) ||
     metadata.dash_trace_id!==row.localTraceId || metadata.case_id!==row.caseId || metadata.candidate_id!==row.candidate)
    throw new TraceIdentityError("The published trace does not match this saved case and project.");
  const seen=new Set<string>();
  const handoffs=new CaseHandoffs();
  handoffs.incomplete=metadata.agent_trace_coverage!=="complete";
  const turns:TraceReviewRemoteFacts["turns"]=[],tools:TraceReviewRemoteFacts["tools"]=[];
  const feedback:TraceReviewRemoteFacts["feedback"]=[];
  let modelSpans=0, toolSpans=0;
  for(let page=1; page<=4; page++){
    const listed=await api.spans.getSpansByProject({projectId,traceId:row.traceId,page,size:100,truncate:true,stripAttachments:true},opts);
    const content=listed.content ?? [];
    for(const span of content){
      if(!span.id)continue;
      if(seen.has(span.id)){handoffs.incomplete=true;continue;}
      const identity=row.spans.get(span.id);
      if(!identity)continue;
      if(span.traceId!==row.traceId || (span.projectId && span.projectId!==projectId))
        throw new TraceIdentityError("The published span does not belong to this case.");
      const isRoot=identity==="span";
      const typeMatches=isRoot ? span.type==="general" || span.type==="llm" :
        identity.startsWith("agent-turn/") ? span.type==="llm" : identity.startsWith("agent-tool/") && span.type==="tool";
      if(!typeMatches || (isRoot ? span.parentSpanId!=null || span.id!==row.rootSpan : span.parentSpanId!==row.rootSpan))
        throw new TraceIdentityError("The published span type or parent differs from the recorded case.");
      seen.add(span.id);
      if(span.type==="llm"){
        modelSpans++;
        const turn=/^agent-turn\/([1-9]\d*)$/.exec(identity);
        if(turn && Number.isSafeInteger(Number(turn[1])))handoffs.model(span,Number(turn[1]));
        const ms=span.duration ?? (span.endTime ? span.endTime.getTime()-span.startTime.getTime() : undefined);
        if(turn && Number.isSafeInteger(Number(turn[1])) && ms!==undefined && Number.isFinite(ms) && ms>=0 && ms<=86400000 && turns.length<64) {
          const output=span.usage?.completion_tokens;
          const lengthLimited=isRecord(span.metadata) && span.metadata.turn===Number(turn[1]) && span.metadata.stop_reason==="length";
          turns.push({turn:Number(turn[1]),durationMs:ms,...(lengthLimited && {lengthLimited:true}),...(output!==undefined && Number.isSafeInteger(output) && output>=0 && {outputTokens:output})});
        }
      }else if(span.type==="tool" && identity.startsWith("agent-tool/")){
        toolSpans++;
        const output=span.output;
        let fact:ToolFact|undefined;
        if(tools.length<256 && isRecord(output) && (output.outcome==="completed" || output.outcome==="failed")){
          fact={outcome:output.outcome,...((output.lookup_status==="found" || output.lookup_status==="not_found") && {lookup:output.lookup_status}),
            ...(typeof output.required_revision_listed_as_signed==="boolean" && {requiredSigned:output.required_revision_listed_as_signed})};
          const sequence=/^agent-tool\/(0|[1-9]\d*)$/.exec(identity);
          if(sequence && isRecord(span.metadata) && span.metadata.outcome===output.outcome &&
             Number.isSafeInteger(Number(sequence[1])) && span.metadata.event_sequence===Number(sequence[1]))
            fact.eventSequence=Number(sequence[1]);
          tools.push(fact);
        }
        handoffs.tool(span,identity,fact);
      }
    }
    if(listed.total!==undefined ? page*100>=listed.total : content.length<100)break;
    if(page===4)throw new TraceIdentityError("This trace exceeds the bounded span review.");
  }
  // Opik indexing can lag the successful write. An incomplete span set is retriable.
  if(seen.size!==row.spans.size)throw Error("The published case spans have not finished indexing.");
  const scores=trace.feedbackScores ?? [];
  if(scores.length>512)throw new TraceIdentityError("This trace exceeds the bounded feedback review.");
  // Native annotation order can change on every fetch. Number the same projected
  // scores consistently without sending names, reviewer identities or free text.
  const ordered=scores.filter(score=>Number.isFinite(score.value)).map(score=>({
    digest:feedbackNameDigest(score.name),value:score.value,source:score.source,
  })).sort((a,b)=>a.digest.localeCompare(b.digest) || a.source.localeCompare(b.source) || a.value-b.value);
  for(const score of ordered.slice(0,64)){
    const source=score.source==="ui" || score.source==="sdk" || score.source==="online_scoring"?score.source:"other";
    const graderId=feedbackPins.get(score.digest);
    feedback.push({name:"Feedback "+(feedback.length+1),value:score.value,source,...(graderId && {graderId})});
  }
  handoffs.apply();
  turns.sort((a,b)=>a.turn-b.turn);
  return {traceId:row.traceId,localTraceId:row.localTraceId,modelSpans,toolSpans,turns,tools,feedback,feedbackCount:feedback.length};
}
