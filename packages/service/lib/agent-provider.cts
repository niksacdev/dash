import {reportedRetryAfterMs,submissionLimit} from "./provider-errors.cjs";
import {unsafeReasoningText} from "./reasoning-privacy.cjs";
import {publicAgentMetadata} from "./agent-public-text.cjs";
import {agentProviderNames,type AgentProvider,type AgentDiscovery,type AgentDeploymentLimits} from "./agent-providers.cjs";
import {agentVersionCatalog,agentVersionIdentity,matchesAgentVersion,pinnedAgentEndpoint} from "./agent-versions.cjs";
import {setTimeout as delay} from "node:timers/promises";
import {performance} from "node:perf_hooks";
import {
  agentEvidenceEnvelope, commissioningSectionKind, commissioningSectionSchema, type CommissioningSection, packetToolRequest, specialistHandoffSchema, offeredToolsSchema, requestedToolsSchema, receivedToolResultsSchema, publicAnswerField, agentAnswerExposure, AgentStatusReadFailure, AgentWithheldAnswer, ProviderFailure, ProviderPreflightError, ProviderRejectedError, cachedInputTokenCount, isRecord, reportedTokenCount,
  type AgentCandidate, type AgentInferenceResult, type AgentInvokeOptions, type AgentRunReceipt,
} from "./runtime-types.cjs";

const maxStatusBytes=4*1024*1024;
const runObservationMs=10*60*1000;
const transientStatusCodes=new Set([408,425,429,500,502,503,504]);

const identifier=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
function containsCredential(text:string,key:string):boolean {
  return key.length>0 && text.includes(key);
}
function safeLabel(value:unknown,key:string):value is string {
  return typeof value==="string" && value.length>0 && value.length<=240 &&
    publicAgentMetadata(value) && !containsCredential(value,key);
}
const safeId=(value:unknown,key:string):value is string=>safeLabel(value,key) && identifier.test(value);

export function agentEndpoint(base:string):string {
  const invalid=()=>new ProviderPreflightError("Enter the agent gateway address or its /p/profile/v1 URL. Use HTTPS for a remote gateway or HTTP on localhost.");
  if(!/^https?:\/\//i.test(base) || base.length>1000 || /[\\?#@\s%]/.test(base) || /\/\.{1,2}(?:\/|$)/.test(base))throw invalid();
  let url:URL;
  try{url=new URL(base);}catch{throw invalid();}
  const local=["localhost","127.0.0.1","[::1]"].includes(url.hostname);
  if(url.protocol!=="https:" && !(local && url.protocol==="http:"))throw invalid();
  const path=url.pathname.replace(/\/$/,"");
  if(!/^(?:\/p\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,63})?(?:\/v1)?$/.test(path))throw invalid();
  return url.origin+path+(path.endsWith("/v1")?"":"/v1");
}

function credential(value:string|undefined,endpoint:string,required=false):string {
  if(!value && !required && ["127.0.0.1","localhost","[::1]"].includes(new URL(endpoint).hostname))return "";
  if(!value?.trim() || value.length>8192 || !/^[\x21-\x7e]+$/.test(value))throw new ProviderPreflightError("Enter this agent profile’s bearer key before connecting.");
  return value;
}

async function request(url:string,key:string,signal:AbortSignal,init:RequestInit={},
  onHttpFailure?:(response:Response)=>ProviderFailure|undefined):Promise<Response>{
  const response=await fetch(url,{...init,signal,redirect:"error",credentials:"omit",cache:"no-store",
    headers:{...(key && {Authorization:"Bearer "+key}),...init.headers}});
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    const failure=onHttpFailure?.(response);
    if(failure)throw failure;
    if([401,403].includes(response.status))throw new ProviderRejectedError("The agent gateway refused this profile key. Check the registered profile address and its key.");
    if(response.status===429)throw new ProviderRejectedError("The agent gateway is at its concurrent-run limit. Wait for a lane to finish before starting another evaluation.");
    throw new ProviderFailure("The agent gateway returned HTTP "+response.status+". Check the run in the connected gateway.");
  }
  return response;
}

async function jsonBody(response:Response,limit:number):Promise<Record<string,unknown>>{
  const reader=response.body?.getReader();
  if(!reader)throw new ProviderFailure("The agent gateway returned an empty response.");
  const chunks:Uint8Array[]=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit)throw new ProviderFailure("The agent gateway response exceeded the supported size.");
      chunks.push(value);
    }
    const value:unknown=JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if(!isRecord(value))throw Error();
    return value;
  }catch(error){
    if(error instanceof ProviderFailure)throw error;
    throw new ProviderFailure("DASH could not read the response from the agent gateway.");
  }finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

const runsMaxInputBytes=1024*1024;
function discoveryLimits(raw:unknown):AgentDeploymentLimits|undefined {
  if(raw===undefined)return;
  if(!isRecord(raw) || !Number.isSafeInteger(raw.max_input_bytes) || typeof raw.max_input_bytes!=="number" || raw.max_input_bytes<=0)
    throw new ProviderPreflightError("The agent gateway reported an invalid public input size limit. Ask its owner to correct the deployment.");
  return {maxInputBytes:Math.min(runsMaxInputBytes,raw.max_input_bytes)};
}

export async function discoverAgent(endpoint:string,key:string,signal:AbortSignal,provider:AgentProvider="hermes"):Promise<AgentDiscovery>{
  const base=agentEndpoint(endpoint);
  credential(key,base);
  const bounded=AbortSignal.any([signal,AbortSignal.timeout(8000)]);
  try{
    const capabilities=await jsonBody(await request(base+"/capabilities",key,bounded),64*1024);
    const features=capabilities.features;
    const keyRequired=isRecord(capabilities.auth) && capabilities.auth.required===true;
    if(keyRequired && !key)throw new ProviderPreflightError("Enter this agent profile’s bearer key before connecting.");
    if(capabilities.object!==provider+".api_server.capabilities" || capabilities.platform!==provider+"-agent" ||
       !isRecord(features) || features.run_submission!==true || features.run_status!==true || features.run_stop!==true)
      throw new ProviderPreflightError("This endpoint must expose the "+agentProviderNames[provider]+" Runs API with status and stop support.");
    const limits=discoveryLimits(capabilities.limits);
    const availability={...(limits && {limits}),keyRequired:keyRequired || !!key,toolEvents:features.run_events_sse===true && features.tool_progress_events===true};
    if("dash_agent_versions" in capabilities){
      const catalog=agentVersionCatalog.safeParse(capabilities.dash_agent_versions);
      if(!catalog.success || "dash_agent_version" in capabilities || new URL(base).pathname!=="/v1" ||
          [catalog.data.name,catalog.data.flowId,catalog.data.description,...catalog.data.versions.flatMap(v=>[v.model,v.digest,v.label,v.description ?? ""])]
            .some(field=>containsCredential(field,key)))
        throw new ProviderPreflightError("The agent gateway returned an invalid agent version catalogue. Ask the owner to check its published revisions.");
      return {model:catalog.data.name,...availability,catalog:catalog.data};
    }
    const marker=agentVersionIdentity.optional().safeParse(capabilities.dash_agent_version);
    if(!marker.success || (marker.data && (containsCredential(marker.data.flowId,key) ||
        base!==pinnedAgentEndpoint(new URL(base).origin+"/v1",marker.data.digest))))
      throw new ProviderPreflightError("The agent gateway returned a revision identity that does not match this pinned deployment.");
    const inventory=await jsonBody(await request(base+"/models",key,bounded),256*1024);
    // A profile can advertise additional routing aliases; only the primary row names the agent.
    const primary=Array.isArray(inventory.data)?inventory.data.filter((row:unknown)=>isRecord(row) &&
      row.parent==null && (row.root===undefined || row.root===row.id) && (row.owned_by===provider || (provider==="hermes" && row.owned_by===undefined))):[];
    if(primary.length!==1 || !isRecord(primary[0]) || !safeLabel(primary[0].id,key))
      throw new ProviderPreflightError("The agent gateway did not identify one primary agent for this profile. Check its /v1/models catalogue.");
    const evidence=capabilities.dash_tool_evidence;
    const toolEvidence=!!marker.data && isRecord(evidence) && evidence.schema===1 &&
      Array.isArray(evidence.kinds) && evidence.kinds.includes("commissioning-packet");
    const reasoning=provider==="pi" && !!marker.data && keyRequired && !!key &&
      isRecord(capabilities.dash_reasoning) && capabilities.dash_reasoning.schema===1;
    return {model:primary[0].id,...availability,...(reasoning && {reasoning}),...(marker.data && {version:marker.data}),...(toolEvidence && {toolEvidence})};
  }catch(error){
    signal.throwIfAborted();
    throw new ProviderPreflightError(error instanceof ProviderFailure?error.message:"The agent gateway could not be reached. Check its address and profile key.");
  }
}

type Wire=Record<string,unknown>;
type Action=AgentRunReceipt["actions"][number];
type Turn=NonNullable<AgentRunReceipt["turns"]>[number];
const boundedIndex=(value:unknown):value is number=>typeof value==="number" && Number.isInteger(value) && value>0 && value<=1024;
function eventTime(timestamp:unknown):string|undefined{
  return typeof timestamp==="number" && Number.isFinite(timestamp) && timestamp>=0 && timestamp<=253402300799 ? new Date(timestamp*1000).toISOString():undefined;
}
function modelIdentity(value:unknown,key:string):Turn["runtime"] {
  if(isRecord(value) && safeLabel(value.provider,key) && safeLabel(value.model,key))return {provider:value.provider,model:value.model};
  return undefined;
}
function turnUsage(value:unknown):Turn["usage"] {
  if(!isRecord(value))return;
  const input=reportedTokenCount(value.input_tokens),output=reportedTokenCount(value.output_tokens);
  const reads=cachedInputTokenCount(input,value.cache_read_tokens),writes=cachedInputTokenCount(input,value.cache_write_tokens);
  const validSubsets=input!==null && (reads ?? 0)+(writes ?? 0)<=input;
  if(input===null && output===null)return;
  return {...(input!==null && {inputTokens:input}),...(output!==null && {outputTokens:output}),
    ...(validSubsets && reads!==null && {cacheReadTokens:reads}),...(validSubsets && writes!==null && {cacheWriteTokens:writes})};
}
// An explicit owner pointer selects an existing field of the confirmed public answer.
// No summary is accepted from a thinking block, tool payload or free-form event.
function publicRationale(row:Wire,output:string,key:string):AgentRunReceipt["publicRationale"] {
  const pointer=row.public_rationale;
  if(!isRecord(pointer) || pointer.source!=="final-answer" || (pointer.field!=="rationale" && pointer.field!=="handoff"))return;
  const text=publicAnswerField(output,pointer.field);
  return !text || containsCredential(text,key) ? undefined : {source:"final-answer",field:pointer.field,text};
}
const statuses:Record<string,AgentRunReceipt["status"]>={started:"accepted",queued:"accepted",running:"running",completed:"completed",failed:"failed",
  cancelled:"cancelled",interrupted:"interrupted",unknown:"unknown",waiting_for_approval:"waiting-for-approval",waiting_for_clarification:"waiting-for-input",waiting_for_input:"waiting-for-input",stopping:"running"};

// A contiguous stream can still omit a tool outcome. Use native call IDs when
// available. A lone anonymous instance can be paired by its tool name; concurrent
// anonymous calls cannot be attributed to the same invocation with certainty.
function unresolvedToolLifecycles(actions:readonly Action[]):boolean {
  const pending:Action[]=[];
  for(const action of actions){
    if(action.phase==="started"){
      if(action.callId && pending.some(start=>start.callId===action.callId))return true;
      pending.push(action);
      continue;
    }
    const exact=action.callId ? pending.filter(start=>start.callId===action.callId) : [];
    if(exact.some(start=>start.tool!==action.tool))return true;
    const matches=exact.length?exact:pending.filter(start=>start.tool===action.tool && (!start.callId || !action.callId));
    if(matches.length>1)return true;
    if(matches[0])pending.splice(pending.indexOf(matches[0]),1);
  }
  return pending.length>0;
}

class ReceiptFailure extends Error {}

// A single stream belongs to one accepted remote run. Only bounded, public lifecycle
// fields are kept. Tool arguments/results, model deltas and private reasoning are skipped.
class AgentObservation {
  receipt:AgentRunReceipt;
  cursor=-1;
  terminal?:Wire;
  statusSnapshot?:Wire;
  private throttledStatusRead=false;
  async readStatus(url:string,key:string,signal:AbortSignal):Promise<Wire>{
    signal.throwIfAborted();
    // Count actual status requests. Merely scheduling a retry can be followed by Stop or a terminal event.
    const previous=this.receipt.rateLimit;
    const retried=this.throttledStatusRead && !!previous;
    this.throttledStatusRead=false;
    if(retried)this.receipt.rateLimit={...previous,readRetries:previous.readRetries+1};
    try{
      const response=await request(url,key,signal,{},r=>new AgentStatusReadFailure(r.status,reportedRetryAfterMs(r.headers)));
      return await jsonBody(response,maxStatusBytes);
    }catch(error){
      if(error instanceof AgentStatusReadFailure && error.status===429){
        this.throttledStatusRead=true;
        this.receipt.rateLimit={operation:"agent_status_read",status:429,count:(previous?.count ?? 0)+1,
          readRetries:this.receipt.rateLimit?.readRetries ?? 0,...(error.retryAfterMs!==undefined && {retryAfterMs:error.retryAfterMs})};
      }
      throw error;
    }finally{
      if(retried || this.throttledStatusRead)this.checkpoint();
    }
  }
  firstAnswer?:{snapshot:Wire;at:number};
  confirmationFailure?:ReceiptFailure|AgentWithheldAnswer;
  private gap=false;
  private observed=false;
  private readonly turnEvents=new Set<string>();
  private readonly ambiguousTurns=new Set<number>();
  private handoffLimitExceeded=false;
  private readonly handoffCalls=new Set<string>();
  private readonly childExecutions=new Set<string>();
  hasReasoningTurn(turn:number):boolean {
    return !this.ambiguousTurns.has(turn) && this.turnEvents.has(turn+":model.completed") &&
      !!this.receipt.turns?.some(t=>t.turn===turn && t.thinking?.observed);
  }
  private readonly openRetries=new Set<number>();
  private readonly sections=new Map<number,CommissioningSection>();
  private readonly pendingNotes=new Map<number,NonNullable<Turn["publicNote"]>>();
  constructor(readonly provider:AgentProvider,readonly runId:string,sessionKey:string,private readonly key:string,private readonly persist:AgentInvokeOptions["onReceipt"],
      private readonly confirm:AgentInvokeOptions["onConfirmedAnswer"]){
    this.receipt={provider,sessionKey,remoteRunId:runId,status:"accepted",traceCoverage:"unavailable",actions:[]};
  }
  matches(row:Wire):boolean {
    return row.run_id===this.runId && (this.provider==="pi" ? row.provider==="pi" && row.session_id===this.receipt.sessionKey :
      (row.provider==null || row.provider==="hermes") && (row.session_id==null || row.session_id===this.receipt.sessionKey));
  }
  observeAnswer(row:Wire):void{
    if(this.firstAnswer || !completedAnswer(row) || typeof row.output!=="string")return;
    const exposure=agentAnswerExposure(this.provider,row.output,this.key);
    if(exposure){
      this.confirmationFailure=exposure;
      this.checkpoint();
      throw this.confirmationFailure;
    }
    this.firstAnswer={snapshot:row,at:performance.now()};
    const runtime=row.runtime;
    if(isRecord(runtime) && safeLabel(runtime.model,this.key) && safeLabel(runtime.provider,this.key))
      this.receipt.runtime={provider:runtime.provider,model:runtime.model};
    if(this.provider==="pi"){
      const rationale=publicRationale(row,row.output,this.key);
      if(rationale)this.receipt.publicRationale=rationale;
    }
    try{this.confirm?.(row.output,{...this.receipt,actions:[...this.receipt.actions]});}
    catch{
      this.confirmationFailure=new ReceiptFailure("DASH could not save the confirmed "+agentProviderNames[this.provider]+" answer. Inspect the recorded run before retrying.");
      throw this.confirmationFailure;
    }
  }
  checkpoint():void{
    try{this.persist({...this.receipt,actions:[...this.receipt.actions]});}
    catch{throw new ReceiptFailure("DASH could not save the "+agentProviderNames[this.provider]+" run receipt. Check the case and gateway before retrying.");}
  }
  private attachPublicNote(number:number):void {
    const note=this.pendingNotes.get(number);
    if(!note || !this.receipt.actions.some(a=>a.turn===number && a.phase==="started" && a.callId))return;
    this.receipt.turns=this.receipt.turns?.map(t=>t.turn===number?{...t,publicNote:note}:t);
    this.pendingNotes.delete(number);
  }
  private recordPiStep(value:Wire):void {
    const at=eventTime(value.timestamp);
    if(value.event==="model.started" || value.event==="model.completed"){
      const number=value.turn;
      if(!boundedIndex(number)){this.gap=true;return;}
      const turns=this.receipt.turns ?? [],existing=turns.find(t=>t.turn===number),eventKey=number+":"+value.event;
      if((!existing && turns.length>=64) || this.turnEvents.has(eventKey) || (value.event==="model.started" && this.turnEvents.has(number+":model.completed"))){
        this.ambiguousTurns.add(number);this.gap=true;return;
      }
      this.turnEvents.add(eventKey);
      const turn:Turn={...existing,turn:number},runtime=modelIdentity(value.runtime,this.key);
      if(runtime && existing?.runtime && (runtime.model!==existing.runtime.model || runtime.provider!==existing.runtime.provider)){
        this.ambiguousTurns.add(number);this.gap=true;return;
      }
      if(runtime)turn.runtime=runtime;
      if(value.event==="model.started"){if(at)turn.startedAt=at;}
      else{
        if(!existing)this.gap=true;
        if(at)turn.finishedAt=at;
        if(typeof value.duration==="number" && Number.isFinite(value.duration) && value.duration>0 && value.duration<=86400)
          turn.durationMs=Math.round(value.duration*1000);
        const usage=turnUsage(value.usage);
        if(usage)turn.usage=usage;
        const note=value.public_note;
        if(isRecord(note) && note.source==="assistant-commentary" && typeof note.text==="string" && note.text.trim() &&
            note.text.length<=600 && publicAgentMetadata(note.text) && !containsCredential(note.text,this.key))
          this.pendingNotes.set(number,{source:"assistant-commentary",text:note.text});
        if(this.receipt.servedRevision){
          const offered=offeredToolsSchema.safeParse(value.offered_tools);
          if(offered.success && !offered.data.some(tool=>containsCredential(tool,this.key)))turn.offeredTools=offered.data;
          const received=receivedToolResultsSchema.safeParse(value.received_tool_results);
          if(received.success && !received.data.some(ref=>containsCredential(ref.callId,this.key) || containsCredential(ref.tool,this.key)))turn.receivedToolResults=received.data;
          const requested=requestedToolsSchema.safeParse(value.requested_tools);
          if(requested.success && !requested.data.some(ref=>containsCredential(ref.callId,this.key) || containsCredential(ref.tool,this.key)))turn.requestedTools=requested.data;
        }
        const stop=value.stop_reason;
        if(stop==="stop" || stop==="length" || stop==="toolUse" || stop==="error" || stop==="aborted")turn.stopReason=stop;
        if(isRecord(value.thinking)){
          const observed=value.thinking.observed===true,tokens=reportedTokenCount(value.thinking.tokens);
          if(observed || tokens!==null)turn.thinking={...(observed && {observed:true}),...(tokens!==null && {tokens})};
        }
      }
      this.receipt.turns=existing?turns.map(t=>t===existing?turn:t):[...turns,turn];
      this.attachPublicNote(number);
    }else if(value.event==="agent.handoff"){
      const callId=value.tool_call_id;
      if(!this.receipt.servedRevision || !safeId(callId,this.key) || value.tool!=="delegate_ledger_review" || !boundedIndex(value.turn))return;
      if(this.handoffLimitExceeded)return;
      const parsed=specialistHandoffSchema.safeParse(value.handoff);
      if(!parsed.success || containsCredential(JSON.stringify(parsed.data),this.key)){this.gap=true;return;}
      const detail=parsed.data,actions=this.receipt.actions,rows=actions.filter(a=>a.callId===callId),parent=rows[0];
      const repeated=this.handoffCalls.has(callId) || this.childExecutions.has(detail.childId);
      if(this.handoffCalls.size>=256 || this.childExecutions.size>=256)this.handoffLimitExceeded=true;
      // Remember both IDs even when their pairing is rejected: either could reappear with another parent.
      if(!this.handoffLimitExceeded){
        this.handoffCalls.add(callId);
        this.childExecutions.add(detail.childId);
      }
      if(this.handoffLimitExceeded || repeated || rows.length!==1 || parent.phase!=="started" || parent.tool!==value.tool || parent.turn!==value.turn){
        this.gap=true;
        this.receipt.actions=actions.map(row=>{
          if(!row.handoff || (!this.handoffLimitExceeded && row.callId!==callId && row.handoff.childId!==detail.childId))return row;
          const {handoff:_ambiguous,...rest}=row;return rest;
        });
      }else this.receipt.actions=actions.map(row=>row===parent?{...row,handoff:detail}:row);
    }else if(value.event==="retry.started" || value.event==="retry.completed"){
      const attempt=value.attempt,retries=this.receipt.retries ?? [],phase=value.event==="retry.started"?"started":"completed";
      if(!boundedIndex(attempt) || retries.length>=64){this.gap=true;return;}
      if(phase==="started"){
        if(this.openRetries.has(attempt)){this.gap=true;return;}
        this.openRetries.add(attempt);
      }else if(!this.openRetries.delete(attempt))this.gap=true;
      this.receipt.retries=[...retries,{attempt,phase,...(at && {at}),...(phase==="completed" && typeof value.success==="boolean" && {success:value.success})}];
    }else return;
    this.checkpoint();
  }
  event(value:unknown):void{
    if(!isRecord(value) || !this.matches(value) || typeof value.event!=="string")throw new ProviderFailure("The agent gateway returned events for an unexpected run.");
    if(value.event==="replay.truncated"){this.gap=true;return;}
    const seq=reportedTokenCount(value.seq);
    if(seq===null)throw new ProviderFailure("The agent gateway returned an event without a sequence number.");
    if(seq<=this.cursor)return;
    if(seq!==this.cursor+1)this.gap=true;
    this.cursor=seq;
    this.observed=true;
    this.receipt.traceCoverage="partial";
    if(this.provider==="pi")this.recordPiStep(value);
    if(value.event==="tool.started" || value.event==="tool.completed" || value.event==="tool.failed"){
      if(!safeId(value.tool,this.key) || this.receipt.actions.length>=256){this.gap=true;return;}
      const duration=value.duration;
      const timestamp=value.timestamp;
      const phase:Action["phase"]=value.event==="tool.started"?"started":
        value.event==="tool.failed" || value.error===true?"failed":"completed";
      // A missing tool outcome is not evidence of a successful completion.
      if(value.event==="tool.completed" && typeof value.error!=="boolean"){this.gap=true;return;}
      const at=eventTime(timestamp);
      const callId=safeId(value.tool_call_id,this.key)?value.tool_call_id:undefined;
      const prior=callId ? this.receipt.actions.filter(a=>a.callId===callId) : [];
      const conflicts=prior.length>0 && (phase==="started" || prior.length!==1 || prior[0].phase!=="started" || prior[0].tool!==value.tool ||
        (prior[0].turn!==undefined && boundedIndex(value.turn) && prior[0].turn!==value.turn));
      if(conflicts){
        this.gap=true;
        this.receipt.actions=this.receipt.actions.map(a=>{
          if(a.callId!==callId || (!a.request && !a.handoff))return a;
          const {request:_ambiguous,handoff:_child,...rest}=a; return rest;
        });
      }
      const request=this.provider==="pi" && this.receipt.servedRevision && phase==="started" && (value.tool==="lookup_packet" || commissioningSectionKind(value.tool)) && callId && !conflicts
        ? packetToolRequest.safeParse(value.request) : undefined;
      if(phase!=="started" && prior.some(a=>a.phase!=="started")){
        this.gap=true;
        return;
      }
      if(this.provider==="pi" && this.receipt.servedRevision && phase==="completed" && !conflicts && prior.length===1 &&
          prior[0].request && prior[0].turn!==undefined && prior[0].turn===value.turn && commissioningSectionKind(value.tool)){
        const section=commissioningSectionSchema.safeParse(value.section);
        if(section.success && section.data.kind===commissioningSectionKind(value.tool) && !containsCredential(JSON.stringify(section.data),this.key))
          this.sections.set(seq,section.data);
      }
      const matched = phase!=="started" ? prior : [];
      const started = matched.length===1 && matched[0].phase==="started" && matched[0].tool===value.tool ? matched[0].at : undefined;
      // The pinned Hermes named-profile path emits a zero placeholder when it
      // omits tool duration. Paired host timestamps measure an event interval.
      const elapsedMs = at && started ? Date.parse(at)-Date.parse(started) : undefined;
      const nativeMs = typeof duration==="number" && duration>0 && duration<86400 ? Math.round(duration*1000) : 0;
      const timing = phase!=="started" && nativeMs>0 ? {durationMs:nativeMs,durationSource:"native" as const} :
        elapsedMs!==undefined && elapsedMs>0 && elapsedMs<86400000 ? {durationMs:elapsedMs,durationSource:"event-interval" as const} : {};
      this.receipt.actions.push({seq,tool:value.tool,phase,...(at && {at}),...timing,
        ...(request?.success && !containsCredential(request.data.packet_id,this.key) && {request:request.data}),
        ...(callId && {callId}),...(this.provider==="pi" && boundedIndex(value.turn) && {turn:value.turn})});
      if(this.provider==="pi" && boundedIndex(value.turn))this.attachPublicNote(value.turn);
      this.checkpoint();
    }
    if(!this.hostEnded && (value.event==="approval.request" || value.event==="clarify.request")){
      this.receipt.status=value.event==="approval.request"?"waiting-for-approval":"waiting-for-input";
      this.checkpoint();
    }
    if(["run.completed","run.failed","run.interrupted","run.cancelled"].includes(value.event)){
      this.terminal={...value,status:value.event.slice(4)};
      const incompleteModel=this.receipt.turns?.some(t=>!this.turnEvents.has(t.turn+":model.completed"));
      this.receipt.traceCoverage=this.gap || incompleteModel || this.openRetries.size || unresolvedToolLifecycles(this.receipt.actions)?"partial":"complete";
      if(this.receipt.traceCoverage==="complete" && this.sections.size){
        for(const action of this.receipt.actions){
          const section=this.sections.get(action.seq);
          if(section)action.section=section;
        }
      }
      this.receipt.status=statuses[value.event.slice(4)];
      this.observeAnswer(this.terminal);
      this.checkpoint();
    }
  }
  polled(row:Wire,status:AgentRunReceipt["status"]):void{
    this.statusSnapshot=row;
    if(!this.terminal)this.receipt.traceCoverage=this.observed?"partial":"unavailable";
    if(!this.terminal)this.receipt.status=status;
    this.observeAnswer(row);
    this.checkpoint();
  }
  get hostEnded():boolean{
    return !!this.terminal || (!!this.statusSnapshot && this.statusSnapshot.status!=="unknown");
  }
}

async function readEvents(url:string,key:string,signal:AbortSignal,observation:AgentObservation):Promise<void>{
  const response=await request(url,key,signal,{headers:{Accept:"text/event-stream",...(observation.cursor>=0 && {"Last-Event-ID":String(observation.cursor)})}});
  if(!response.body || !response.headers.get("content-type")?.toLowerCase().includes("text/event-stream")){
    await response.body?.cancel().catch(()=>{});
    throw new ProviderFailure("Agent tool events are unavailable.");
  }
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let buffer="",total=0;
  try{
    while(!observation.terminal){
      const {done,value}=await reader.read();
      if(done)return;
      total+=value.byteLength;
      if(total>32*1024*1024)throw new ProviderFailure("The agent event stream exceeded the supported size.");
      const separator=/\r?\n\r?\n/g;
      separator.lastIndex=Math.max(0,buffer.length-3);
      buffer+=decoder.decode(value,{stream:true});
      let boundary:RegExpExecArray|null;
      while((boundary=separator.exec(buffer))){
        const frame=buffer.slice(0,boundary.index);
        buffer=buffer.slice(boundary.index+boundary[0].length);
        separator.lastIndex=0;
        if(frame.length>maxStatusBytes)throw new ProviderFailure("An agent event exceeded the supported size.");
        const data=frame.split(/\r?\n/).filter(line=>line.startsWith("data:")).map(line=>line.slice(5).trimStart()).join("\n");
        if(data)observation.event(JSON.parse(data));
        if(observation.terminal)return;
      }
      if(buffer.length>maxStatusBytes)throw new ProviderFailure("An agent event exceeded the supported size.");
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

async function waitForTerminal(url:string,key:string,signal:AbortSignal,observation:AgentObservation,toolEvents:boolean):Promise<Wire>{
  const stopReading=new AbortController();
  const listenerSignal=AbortSignal.any([signal,stopReading.signal]);
  const listening=(async()=>{
    if(!toolEvents)return;
    for(let attempt=0;attempt<2 && !listenerSignal.aborted && !observation.terminal;attempt++){
      try{await readEvents(url+"/events",key,listenerSignal,observation);}
      catch(error){if(error instanceof ReceiptFailure || error instanceof AgentWithheldAnswer)throw error;}
    }
  })();
  // The status endpoint can finish independently of a missing or stalled SSE stream.
  // Race only a *terminal* stream result: EOF alone provides no completion evidence.
  const polling=(async()=>{
    let failedReads=0,pollDelayMs=220;
    while(true){
      await delay(pollDelayMs,undefined,{signal:listenerSignal});
      if(observation.terminal)return observation.terminal;
      let row:Wire;
      try{
        const readSignal=AbortSignal.any([listenerSignal,AbortSignal.timeout(8000)]);
        row=await observation.readStatus(url,key,readSignal);
      }catch(error){
        if(error instanceof ReceiptFailure)throw error;
        listenerSignal.throwIfAborted();
        failedReads++;
        const http=error instanceof AgentStatusReadFailure ? error : undefined;
        if(http && (!transientStatusCodes.has(http.status) || failedReads>=3))throw http;
        if(failedReads>=3)throw new ProviderFailure("DASH lost contact with the accepted agent run. Inspect its run ID before retrying.");
        // Preserve the reported value in the receipt. The outer deadline bounds the wait.
        pollDelayMs=Math.min(runObservationMs,Math.max(220*2**(failedReads-1),http?.retryAfterMs ?? 0));
        continue;
      }
      failedReads=0;pollDelayMs=220;
      if(!observation.matches(row))
        throw new ProviderFailure("The agent gateway returned a different run or session. Open the recorded run in its gateway.");
      const status=typeof row.status==="string" && Object.hasOwn(statuses,row.status)?statuses[row.status]:undefined;
      if(!status)throw new ProviderFailure("The agent gateway returned an unsupported run status. Open the recorded run in its gateway.");
      if(["completed","failed","interrupted","cancelled","unknown"].includes(status)){
        observation.polled(row,status);
        if(toolEvents && !observation.terminal && !listenerSignal.aborted)
          await Promise.race([listening,delay(600,undefined,{signal:listenerSignal})]);
        return row;
      }
      if(!observation.hostEnded && observation.receipt.status!==status){observation.receipt.status=status;observation.checkpoint();}
      await delay(580,undefined,{signal:listenerSignal});
    }
  })();
  try{
    return await Promise.race([polling,listening.then(()=>observation.terminal ?? polling)]);
  }catch(error){
    const known=observation.statusSnapshot ?? observation.terminal;
    if(error instanceof ReceiptFailure || error instanceof AgentWithheldAnswer)throw error;
    if(signal.aborted && known)return known;
    throw error;
  }finally{
    stopReading.abort();
    await Promise.allSettled([listening,polling]);
  }
}

function completedAnswer(row:Wire):boolean{
  return row.status==="completed" && row.partial!==true && row.completed!==false &&
    typeof row.output==="string" && !!row.output.trim();
}

// An event and the saved status may expose different pieces of one completion.
// Preserve the primary answer and accept only compatible supplemental evidence.
function mergeCompletion(primary:Wire,supplement:Wire,key:string):Wire{
  if(primary.status!=="completed" || supplement.status!=="completed" || primary.partial===true || primary.completed===false ||
      supplement.partial===true || supplement.completed===false ||
      (completedAnswer(primary) && completedAnswer(supplement) && primary.output!==supplement.output))return primary;
  const usage=isRecord(primary.usage)?primary.usage:{};
  const saved=isRecord(supplement.usage)?supplement.usage:{};
  const runtime=primary.runtime;
  return {...primary,output:completedAnswer(primary)?primary.output:supplement.output,
    public_rationale:primary.public_rationale ?? supplement.public_rationale,
    runtime:isRecord(runtime) && safeLabel(runtime.model,key) && safeLabel(runtime.provider,key)?runtime:supplement.runtime,
    usage:{input_tokens:reportedTokenCount(usage.input_tokens)??saved.input_tokens,
      output_tokens:reportedTokenCount(usage.output_tokens)??saved.output_tokens,
      cache_read_tokens:reportedTokenCount(usage.cache_read_tokens)??saved.cache_read_tokens}};
}

async function completeSnapshot(url:string,key:string,signal:AbortSignal,observation:AgentObservation,observed:Wire):Promise<Wire>{
  const event=observation.terminal,polled=observation.statusSnapshot;
  // A matching poll received before the stream's grace period is already evidence.
  // A later compact event cannot erase its final answer or require a second read.
  if(event && polled){
    const first=observation.firstAnswer?.snapshot;
    return first===polled?mergeCompletion(polled,event,key):mergeCompletion(event,polled,key);
  }
  if(!event || event.status!=="completed" || event.partial===true || event.completed===false || signal.aborted)return observed;
  const exposure=typeof event.output==="string" && agentAnswerExposure(observation.provider,event.output,key);
  if(exposure)throw exposure;
  const runtime=event.runtime,usage=isRecord(event.usage)?event.usage:{};
  if(completedAnswer(event) && isRecord(runtime) && safeLabel(runtime.model,key) && safeLabel(runtime.provider,key) &&
      reportedTokenCount(usage.input_tokens)!==null && reportedTokenCount(usage.output_tokens)!==null)return event;
  try{
    const read=AbortSignal.any([signal,AbortSignal.timeout(2500)]);
    const row=await observation.readStatus(url,key,read);
    if(!observation.matches(row) || row.session_id!==observation.receipt.sessionKey)return event;
    const merged=mergeCompletion(event,row,key);
    observation.observeAnswer(merged);
    return merged;
  }catch(error){
    if(error instanceof ReceiptFailure || error instanceof AgentWithheldAnswer)throw error;
    // Stop/Quit ends observation. A verified terminal event remains a result.
    return event;
  }
}

async function verifiedProfile(candidate:AgentCandidate,apiKey:string|undefined,signal:AbortSignal){
  const base=agentEndpoint(candidate.endpoint);
  const key=credential(apiKey,base,candidate.keyRequired);
  const flow=candidate.flow;
  let maxInputBytes=runsMaxInputBytes;
  if(flow){
    if(!flow.available || !matchesAgentVersion(flow,base,candidate.revision))
      throw new ProviderPreflightError("This agent revision is unavailable. Refresh its versions and select an available deployment.");
    const root=await discoverAgent(flow.endpoint,key,signal,candidate.provider);
    if(root.limits)maxInputBytes=Math.min(maxInputBytes,root.limits.maxInputBytes);
    if(root.catalog?.flowId!==flow.id || !root.catalog.versions.some(v=>v.digest===flow.digest && v.model===candidate.model))
      throw new ProviderPreflightError("The owner no longer advertises the selected agent revision. Refresh its versions before running.");
  }
  const live=await discoverAgent(base,key,signal,candidate.provider);
  if(live.catalog || (flow ? live.version?.digest!==flow.digest || live.version.flowId!==flow.id : !!live.version) || live.model!==candidate.model || (candidate.toolEvents && !live.toolEvents))
    throw new ProviderPreflightError("The agent profile or its tool-event capability changed. Refresh its registration before running.");
  return {base,key,toolEvents:live.toolEvents,toolEvidence:!!live.toolEvidence,reasoning:!!live.reasoning,maxInputBytes:Math.min(maxInputBytes,live.limits?.maxInputBytes ?? runsMaxInputBytes)};
}

async function enrichPublicToolEvidence(url:string,key:string,signal:AbortSignal,observation:AgentObservation):Promise<void> {
  const receipt=observation.receipt;
  if(!receipt.servedRevision || receipt.traceCoverage!=="complete" || !observation.firstAnswer ||
      !receipt.actions.some(a=>a.callId && a.phase==="completed" && a.tool==="lookup_packet"))return;
  try{
    const read=AbortSignal.any([signal,AbortSignal.timeout(1500)]);
    const response=await request(url+"/tool-evidence",key,read,receipt.provider==="pi"?{headers:{"X-Dash-Tool-Record":"1"}}:{});
    if(response.headers.get("x-dash-agent-version")!==receipt.servedRevision){
      await response.body?.cancel();
      return;
    }
    const decoded=agentEvidenceEnvelope.safeParse(await jsonBody(response,32*1024));
    if(!decoded.success)return;
    const row=decoded.data;
    if(row.digest!==receipt.servedRevision || row.runId!==observation.runId || row.sessionId!==receipt.sessionKey)return;
    for(const projection of row.actions){
      if(receipt.provider!=="pi" && projection.evidence.status==="found" && projection.evidence.record)continue;
      if(row.actions.filter(a=>a.callId===projection.callId).length!==1 || containsCredential(JSON.stringify(projection),key))continue;
      const calls=receipt.actions.filter(a=>a.callId===projection.callId);
      if(calls.length!==2 || calls[0].phase!=="started" || calls[1].phase!=="completed" || calls.some(a=>a.tool!==projection.tool))continue;
      receipt.actions=receipt.actions.map(a=>a===calls[1]?{...a,evidence:projection.evidence}:a);
    }
  }catch{/* An unavailable owner projection cannot invalidate or re-run a confirmed answer. */}
}

async function readPiReasoning(url:string,key:string,signal:AbortSignal,observation:AgentObservation,
    capture:NonNullable<AgentInvokeOptions["onProviderReasoning"]>):Promise<void> {
  const {receipt}=observation;
  if(!receipt.servedRevision || !receipt.turns?.some(t=>observation.hasReasoningTurn(t.turn)))return;
  try {
    const read=AbortSignal.any([signal,AbortSignal.timeout(1800)]);
    const response=await request(url+"/reasoning",key,read);
    if(response.headers.get("x-dash-agent-version")!==receipt.servedRevision){
      await response.body?.cancel();
      return;
    }
    // Eight 8 KiB UTF-16 passages, including the worst JSON escaping overhead.
    const row=await jsonBody(response,400*1024);
    if(row.schema!==1 || row.provider!=="pi" || row.revision!==receipt.servedRevision ||
        !observation.matches(row) || !Array.isArray(row.turns) || row.turns.length>8)return;
    const turns:unknown[]=row.turns;
    for(const item of turns){
      if(!isRecord(item) || !boundedIndex(item.turn) || !observation.hasReasoningTurn(item.turn) ||
          typeof item.text!=="string" || !item.text.trim() || item.text.length>8192 ||
          unsafeReasoningText(item.text) || containsCredential(item.text,key) || typeof item.truncated!=="boolean" ||
          turns.filter(other=>isRecord(other) && other.turn===item.turn).length!==1)continue;
      capture(item.turn,item.text,item.truncated);
    }
  }catch{/* A failed optional read cannot change the saved answer or cause a second inference. */}
}

/** Confirm all configured agents can participate before any candidate starts. */
export async function checkAgent(candidate:AgentCandidate,apiKey:string|undefined,signal:AbortSignal):Promise<AgentDeploymentLimits>{
  const {maxInputBytes}=await verifiedProfile(candidate,apiKey,signal);
  return {maxInputBytes};
}

export async function invokeAgent(candidate:AgentCandidate,input:string,options:AgentInvokeOptions):Promise<AgentInferenceResult>{
  if(!identifier.test(options.sessionKey) || !identifier.test(options.idempotencyKey) || !input.trim() || Buffer.byteLength(input)>runsMaxInputBytes)
    throw new ProviderPreflightError("The agent needs a fresh case session and a public task within 1 MiB.");
  const {base,key,toolEvents,toolEvidence,reasoning,maxInputBytes}=await verifiedProfile(candidate,options.apiKey,options.signal);
  if(Buffer.byteLength(input)>maxInputBytes)throw new ProviderPreflightError("The public request exceeds the agent deployment’s input byte limit. Shorten the case before running.");
  const start=performance.now(),signal=AbortSignal.any([options.signal,AbortSignal.timeout(runObservationMs)]);
  signal.throwIfAborted();
  let observation:AgentObservation|undefined;
  try{
    const admission=await request(base+"/runs",key,signal,{method:"POST",
      headers:{"Content-Type":"application/json","Idempotency-Key":options.idempotencyKey},
      body:JSON.stringify({input,session_id:options.sessionKey})},r=>r.status===429
        ?submissionLimit(r,"agent_submission","The agent gateway rate limited the submission (HTTP 429). Check its capacity before starting another evaluation."):undefined);
    const admitted=await jsonBody(admission,32768);
    if(candidate.provider==="pi" && (admitted.provider!=="pi" || admitted.session_id!==options.sessionKey))
      throw new ProviderFailure("The Pi gateway did not confirm the selected provider and case session. Inspect the gateway before retrying.");
    if((admitted.provider!=null && admitted.provider!==candidate.provider) || (admitted.session_id!=null && admitted.session_id!==options.sessionKey))
      throw new ProviderFailure("The agent gateway acknowledged a different case session. Inspect the gateway before another attempt.");
    if(!safeId(admitted.run_id,key))throw new ProviderFailure("The agent gateway returned no usable run ID. Inspect the gateway before retrying.");
    observation=new AgentObservation(candidate.provider,admitted.run_id,options.sessionKey,key,options.onReceipt,options.onConfirmedAnswer);
    if(candidate.flow){
      if(admission.headers.get("x-dash-agent-version")!==candidate.flow.digest){
        observation.receipt.status="unknown";
        observation.checkpoint();
        throw new ReceiptFailure("The agent gateway accepted the case without confirming the selected revision. Inspect its run ID before retrying.");
      }
      observation.receipt.servedRevision=candidate.flow.digest;
    }
    observation.checkpoint();
    const path=base+"/runs/"+encodeURIComponent(admitted.run_id);
    const observed=await waitForTerminal(path,key,signal,observation,toolEvents);
    if(observation.confirmationFailure)throw observation.confirmationFailure;
    const terminal=await completeSnapshot(path,key,signal,observation,observed);
    const status=typeof terminal.status==="string" && Object.hasOwn(statuses,terminal.status)?statuses[terminal.status]:undefined;
    observation.receipt.status=status ?? "unknown";
    const runtime=terminal.runtime;
    if(isRecord(runtime) && safeLabel(runtime.model,key) && safeLabel(runtime.provider,key))
      observation.receipt.runtime={provider:runtime.provider,model:runtime.model};
    observation.checkpoint();
    if(reasoning && options.onProviderReasoning && !signal.aborted)
      await readPiReasoning(path,key,signal,observation,options.onProviderReasoning);
    if(status!=="completed")throw new ProviderFailure("The "+agentProviderNames[candidate.provider]+" run is "+observation.receipt.status+". Inspect the remote run before starting another attempt.");
    const exposure=typeof terminal.output==="string" && agentAnswerExposure(candidate.provider,terminal.output,key);
    if(exposure)throw exposure;
    if(typeof terminal.output!=="string" || !terminal.output.trim() || terminal.partial===true || terminal.completed===false)
      throw new ProviderFailure("The agent gateway ended the run without a confirmed final answer. Inspect its run ID.");
    if(candidate.provider==="pi" && !observation.receipt.publicRationale){
      const rationale=publicRationale(terminal,terminal.output,key);
      if(rationale)observation.receipt.publicRationale=rationale;
    }
    if(toolEvidence && !signal.aborted)await enrichPublicToolEvidence(path,key,signal,observation);
    const usage=isRecord(terminal.usage)?terminal.usage:{};
    return {output:terminal.output,finishReason:"completed",reportedFinishReason:"completed",agent:observation.receipt,
      telemetry:{latency_ms:(observation.firstAnswer?.at ?? performance.now())-start,first_token_ms:null,input_tokens:reportedTokenCount(usage.input_tokens),
        output_tokens:reportedTokenCount(usage.output_tokens),cached_input_tokens:cachedInputTokenCount(usage.input_tokens,usage.cache_read_tokens)}};
  }catch(error){
    if(observation && !observation.hostEnded && (signal.aborted || error instanceof ReceiptFailure)){
      // Stopping is asynchronous. Await its own bounded request and never claim the worker exited.
      try{
        const stopped=await request(base+"/runs/"+encodeURIComponent(observation.runId)+"/stop",key,AbortSignal.timeout(2500),{method:"POST"});
        await stopped.body?.cancel().catch(()=>{});
      }catch{/* The recorded run ID remains available even if stop cannot be delivered. */}
    }
    if(signal.aborted && !observation?.hostEnded)throw new ProviderFailure(observation?
      "DASH stopped waiting for the agent and requested an interruption. Check the recorded run ID to confirm the worker stopped.":
      "DASH stopped waiting before the agent confirmed a run ID. Check the gateway before starting another attempt.");
    if(error instanceof ProviderFailure || error instanceof ReceiptFailure)throw error;
    throw new ProviderFailure("The agent request may have reached the gateway. Inspect its runs before retrying.");
  }
}
