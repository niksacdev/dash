import {agentVersionCatalog,agentVersionIdentity,matchesAgentVersion,pinnedAgentEndpoint,type AgentVersionCatalog} from "./agent-versions.cjs";
import {setTimeout as delay} from "node:timers/promises";
import {performance} from "node:perf_hooks";
import {
  agentEvidenceEnvelope, AgentCredentialExposure, ProviderFailure, ProviderPreflightError, ProviderRejectedError, cachedInputTokenCount, isRecord, reportedTokenCount,
  type AgentCandidate, type AgentInferenceResult, type AgentInvokeOptions, type AgentRunReceipt,
} from "./runtime-types.cjs";

const maxStatusBytes=4*1024*1024;
const identifier=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
function containsCredential(text:string,key:string):boolean {
  return key.length>0 && text.includes(key);
}
function safeLabel(value:unknown,key:string):value is string {
  return typeof value==="string" && value.length>0 && value.length<=240 &&
    /^[^\u0000-\u001f\u007f]+$/.test(value) && !containsCredential(value,key);
}
const safeId=(value:unknown,key:string):value is string=>safeLabel(value,key) && identifier.test(value);

export function hermesEndpoint(base:string):string {
  const invalid=()=>new ProviderPreflightError("Enter the Hermes gateway address or its /p/profile/v1 URL. Use HTTPS for a remote gateway or HTTP on localhost.");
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
  if(!value?.trim() || value.length>8192 || !/^[\x21-\x7e]+$/.test(value))throw new ProviderPreflightError("Enter this Hermes profile’s bearer key before connecting.");
  return value;
}

async function request(url:string,key:string,signal:AbortSignal,init:RequestInit={}):Promise<Response>{
  const response=await fetch(url,{...init,signal,redirect:"error",credentials:"omit",cache:"no-store",
    headers:{...(key && {Authorization:"Bearer "+key}),...init.headers}});
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    if([401,403].includes(response.status))throw new ProviderRejectedError("Hermes refused this profile key. Check the registered profile address and its key.");
    if(response.status===429)throw new ProviderRejectedError("Hermes is at its concurrent-run limit. Wait for a lane to finish before starting another evaluation.");
    throw new ProviderFailure("Hermes returned HTTP "+response.status+". Check the run in the connected gateway.");
  }
  return response;
}

async function jsonBody(response:Response,limit:number):Promise<Record<string,unknown>>{
  const reader=response.body?.getReader();
  if(!reader)throw new ProviderFailure("Hermes returned an empty response.");
  const chunks:Uint8Array[]=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit)throw new ProviderFailure("The Hermes response exceeded the supported size.");
      chunks.push(value);
    }
    const value:unknown=JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if(!isRecord(value))throw Error();
    return value;
  }catch(error){
    if(error instanceof ProviderFailure)throw error;
    throw new ProviderFailure("DASH could not read the response from Hermes.");
  }finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

interface HermesDiscovery {
  model:string;
  toolEvidence?:boolean;
  toolEvents:boolean;
  keyRequired:boolean;
  catalog?:AgentVersionCatalog;
  version?:{flowId:string;digest:string};
}

export async function discoverHermes(endpoint:string,key:string,signal:AbortSignal):Promise<HermesDiscovery>{
  const base=hermesEndpoint(endpoint);
  credential(key,base);
  const bounded=AbortSignal.any([signal,AbortSignal.timeout(8000)]);
  try{
    const capabilities=await jsonBody(await request(base+"/capabilities",key,bounded),64*1024);
    const features=capabilities.features;
    const keyRequired=isRecord(capabilities.auth) && capabilities.auth.required===true;
    if(keyRequired && !key)throw new ProviderPreflightError("Enter this Hermes profile’s bearer key before connecting.");
    if(capabilities.object!=="hermes.api_server.capabilities" || capabilities.platform!=="hermes-agent" ||
       !isRecord(features) || features.run_submission!==true || features.run_status!==true || features.run_stop!==true)
      throw new ProviderPreflightError("This endpoint must expose the Hermes Runs API with status and stop support.");
    const availability={keyRequired:keyRequired || !!key,toolEvents:features.run_events_sse===true && features.tool_progress_events===true};
    if("dash_agent_versions" in capabilities){
      const catalog=agentVersionCatalog.safeParse(capabilities.dash_agent_versions);
      if(!catalog.success || "dash_agent_version" in capabilities || new URL(base).pathname!=="/v1" ||
          [catalog.data.name,catalog.data.flowId,catalog.data.description,...catalog.data.versions.flatMap(v=>[v.model,v.digest,v.label,v.description ?? ""])]
            .some(field=>containsCredential(field,key)))
        throw new ProviderPreflightError("Hermes returned an invalid agent version catalogue. Ask the owner to check its published revisions.");
      return {model:catalog.data.name,...availability,catalog:catalog.data};
    }
    const marker=agentVersionIdentity.optional().safeParse(capabilities.dash_agent_version);
    if(!marker.success || (marker.data && (containsCredential(marker.data.flowId,key) ||
        base!==pinnedAgentEndpoint(new URL(base).origin+"/v1",marker.data.digest))))
      throw new ProviderPreflightError("Hermes returned a revision identity that does not match this pinned deployment.");
    const inventory=await jsonBody(await request(base+"/models",key,bounded),256*1024);
    // A profile can advertise additional routing aliases; only the primary row names the agent.
    const primary=Array.isArray(inventory.data)?inventory.data.filter((row:unknown)=>isRecord(row) &&
      row.parent==null && (row.root===undefined || row.root===row.id) && (row.owned_by===undefined || row.owned_by==="hermes")):[];
    if(primary.length!==1 || !isRecord(primary[0]) || !safeLabel(primary[0].id,key))
      throw new ProviderPreflightError("Hermes did not identify one primary agent for this profile. Check its /v1/models catalogue.");
    const evidence=capabilities.dash_tool_evidence;
    const toolEvidence=!!marker.data && isRecord(evidence) && evidence.schema===1 &&
      Array.isArray(evidence.kinds) && evidence.kinds.includes("commissioning-packet");
    return {model:primary[0].id,...availability,...(marker.data && {version:marker.data}),...(toolEvidence && {toolEvidence})};
  }catch(error){
    signal.throwIfAborted();
    throw new ProviderPreflightError(error instanceof ProviderFailure?error.message:"The Hermes gateway could not be reached. Check its address and profile key.");
  }
}

type Wire=Record<string,unknown>;
type Action=AgentRunReceipt["actions"][number];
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
  firstAnswer?:{snapshot:Wire;at:number};
  confirmationFailure?:ReceiptFailure|AgentCredentialExposure;
  private gap=false;
  private observed=false;
  constructor(readonly runId:string,sessionKey:string,private readonly key:string,private readonly persist:AgentInvokeOptions["onReceipt"],
      private readonly confirm:AgentInvokeOptions["onConfirmedAnswer"]){
    this.receipt={provider:"hermes",sessionKey,remoteRunId:runId,status:"accepted",traceCoverage:"unavailable",actions:[]};
  }
  observeAnswer(row:Wire):void{
    if(this.firstAnswer || !completedAnswer(row) || typeof row.output!=="string")return;
    if(containsCredential(row.output,this.key)){
      this.confirmationFailure=new AgentCredentialExposure();
      this.checkpoint();
      throw this.confirmationFailure;
    }
    this.firstAnswer={snapshot:row,at:performance.now()};
    const runtime=row.runtime;
    if(isRecord(runtime) && safeLabel(runtime.model,this.key) && safeLabel(runtime.provider,this.key))
      this.receipt.runtime={provider:runtime.provider,model:runtime.model};
    try{this.confirm?.(row.output,{...this.receipt,actions:[...this.receipt.actions]});}
    catch{
      this.confirmationFailure=new ReceiptFailure("DASH could not save the confirmed Hermes answer. Inspect the recorded run before retrying.");
      throw this.confirmationFailure;
    }
  }
  checkpoint():void{
    try{this.persist({...this.receipt,actions:[...this.receipt.actions]});}
    catch{throw new ReceiptFailure("DASH could not save the Hermes run receipt. Check the case and gateway before retrying.");}
  }
  event(value:unknown):void{
    if(!isRecord(value) || value.run_id!==this.runId || (value.session_id!=null && value.session_id!==this.receipt.sessionKey) || typeof value.event!=="string")throw new ProviderFailure("Hermes returned events for an unexpected run.");
    if(value.event==="replay.truncated"){this.gap=true;return;}
    const seq=reportedTokenCount(value.seq);
    if(seq===null)throw new ProviderFailure("Hermes returned an event without a sequence number.");
    if(seq<=this.cursor)return;
    if(seq!==this.cursor+1)this.gap=true;
    this.cursor=seq;
    this.observed=true;
    this.receipt.traceCoverage="partial";
    if(value.event==="tool.started" || value.event==="tool.completed" || value.event==="tool.failed"){
      if(!safeId(value.tool,this.key) || this.receipt.actions.length>=256){this.gap=true;return;}
      const duration=value.duration;
      const timestamp=value.timestamp;
      const phase:Action["phase"]=value.event==="tool.started"?"started":
        value.event==="tool.failed" || value.error===true?"failed":"completed";
      // A missing tool outcome is not evidence of a successful completion.
      if(value.event==="tool.completed" && typeof value.error!=="boolean"){this.gap=true;return;}
      const at=typeof timestamp==="number" && Number.isFinite(timestamp) && timestamp>=0 && timestamp<=253402300799 ? new Date(timestamp*1000).toISOString():undefined;
      const callId=safeId(value.tool_call_id,this.key)?value.tool_call_id:undefined;
      if(callId && phase!=="started" && this.receipt.actions.some(a=>a.callId===callId && a.phase!=="started")){
        this.gap=true;
        return;
      }
      const matched = callId && phase!=="started" ? this.receipt.actions.filter(a=>a.callId===callId) : [];
      const started = matched.length===1 && matched[0].phase==="started" && matched[0].tool===value.tool ? matched[0].at : undefined;
      // The pinned Hermes named-profile path emits a zero placeholder when it
      // omits tool duration. Paired host timestamps measure an event interval.
      const elapsedMs = at && started ? Date.parse(at)-Date.parse(started) : undefined;
      const nativeMs = typeof duration==="number" && duration>0 && duration<86400 ? Math.round(duration*1000) : 0;
      const timing = phase!=="started" && nativeMs>0 ? {durationMs:nativeMs,durationSource:"native" as const} :
        elapsedMs!==undefined && elapsedMs>0 && elapsedMs<86400000 ? {durationMs:elapsedMs,durationSource:"event-interval" as const} : {};
      this.receipt.actions.push({seq,tool:value.tool,phase,...(at && {at}),...timing,
        ...(callId && {callId})});
      this.checkpoint();
    }
    if(!this.hostEnded && (value.event==="approval.request" || value.event==="clarify.request")){
      this.receipt.status=value.event==="approval.request"?"waiting-for-approval":"waiting-for-input";
      this.checkpoint();
    }
    if(["run.completed","run.failed","run.interrupted","run.cancelled"].includes(value.event)){
      this.terminal={...value,status:value.event.slice(4)};
      this.receipt.traceCoverage=this.gap || unresolvedToolLifecycles(this.receipt.actions)?"partial":"complete";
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
    throw new ProviderFailure("Hermes tool events are unavailable.");
  }
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let buffer="",total=0;
  try{
    while(!observation.terminal){
      const {done,value}=await reader.read();
      if(done)return;
      total+=value.byteLength;
      if(total>32*1024*1024)throw new ProviderFailure("The Hermes event stream exceeded the supported size.");
      const separator=/\r?\n\r?\n/g;
      separator.lastIndex=Math.max(0,buffer.length-3);
      buffer+=decoder.decode(value,{stream:true});
      let boundary:RegExpExecArray|null;
      while((boundary=separator.exec(buffer))){
        const frame=buffer.slice(0,boundary.index);
        buffer=buffer.slice(boundary.index+boundary[0].length);
        separator.lastIndex=0;
        if(frame.length>maxStatusBytes)throw new ProviderFailure("A Hermes event exceeded the supported size.");
        const data=frame.split(/\r?\n/).filter(line=>line.startsWith("data:")).map(line=>line.slice(5).trimStart()).join("\n");
        if(data)observation.event(JSON.parse(data));
        if(observation.terminal)return;
      }
      if(buffer.length>maxStatusBytes)throw new ProviderFailure("A Hermes event exceeded the supported size.");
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
      catch(error){if(error instanceof ReceiptFailure || error instanceof AgentCredentialExposure)throw error;}
    }
  })();
  // The status endpoint can finish independently of a missing or stalled SSE stream.
  // Race only a *terminal* stream result: EOF alone provides no completion evidence.
  const polling=(async()=>{
    let failedReads=0;
    while(true){
      await delay(220,undefined,{signal:listenerSignal});
      if(observation.terminal)return observation.terminal;
      let row:Wire;
      try{row=await jsonBody(await request(url,key,AbortSignal.any([listenerSignal,AbortSignal.timeout(8000)])),maxStatusBytes);}
      catch(error){
        listenerSignal.throwIfAborted();
        if(++failedReads>=3 || error instanceof ProviderRejectedError)throw new ProviderFailure("DASH lost contact with the accepted Hermes run. Inspect its run ID before retrying.");
        continue;
      }
      failedReads=0;
      if(row.run_id!==observation.runId || (row.session_id!=null && row.session_id!==observation.receipt.sessionKey))
        throw new ProviderFailure("Hermes returned a different run or session. Open the recorded run in its gateway.");
      const status=typeof row.status==="string" && Object.hasOwn(statuses,row.status)?statuses[row.status]:undefined;
      if(!status)throw new ProviderFailure("Hermes returned an unsupported run status. Open the recorded run in its gateway.");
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
    if(error instanceof ReceiptFailure || error instanceof AgentCredentialExposure)throw error;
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
  if(typeof event.output==="string" && containsCredential(event.output,key))throw new AgentCredentialExposure();
  const runtime=event.runtime,usage=isRecord(event.usage)?event.usage:{};
  if(completedAnswer(event) && isRecord(runtime) && safeLabel(runtime.model,key) && safeLabel(runtime.provider,key) &&
      reportedTokenCount(usage.input_tokens)!==null && reportedTokenCount(usage.output_tokens)!==null)return event;
  try{
    const read=AbortSignal.any([signal,AbortSignal.timeout(2500)]);
    const row=await jsonBody(await request(url,key,read),maxStatusBytes);
    if(row.run_id!==observation.runId || row.session_id!==observation.receipt.sessionKey)return event;
    const merged=mergeCompletion(event,row,key);
    observation.observeAnswer(merged);
    return merged;
  }catch(error){
    if(error instanceof ReceiptFailure || error instanceof AgentCredentialExposure)throw error;
    // Stop/Quit ends observation. A verified terminal event remains a result.
    return event;
  }
}

async function verifiedProfile(candidate:AgentCandidate,apiKey:string|undefined,signal:AbortSignal){
  const base=hermesEndpoint(candidate.endpoint);
  const key=credential(apiKey,base,candidate.keyRequired);
  const flow=candidate.flow;
  if(flow){
    if(!flow.available || !matchesAgentVersion(flow,base,candidate.revision))
      throw new ProviderPreflightError("This agent revision is unavailable. Refresh its versions and select an available deployment.");
    const root=await discoverHermes(flow.endpoint,key,signal);
    if(root.catalog?.flowId!==flow.id || !root.catalog.versions.some(v=>v.digest===flow.digest && v.model===candidate.model))
      throw new ProviderPreflightError("The owner no longer advertises the selected agent revision. Refresh its versions before running.");
  }
  const live=await discoverHermes(base,key,signal);
  if(live.catalog || (flow ? live.version?.digest!==flow.digest || live.version.flowId!==flow.id : !!live.version) || live.model!==candidate.model || (candidate.toolEvents && !live.toolEvents))
    throw new ProviderPreflightError("The Hermes profile or its tool-event capability changed. Refresh its registration before running.");
  return {base,key,toolEvents:live.toolEvents,toolEvidence:!!live.toolEvidence};
}

async function enrichPublicToolEvidence(url:string,key:string,signal:AbortSignal,observation:AgentObservation):Promise<void> {
  const receipt=observation.receipt;
  if(!receipt.servedRevision || receipt.traceCoverage!=="complete" || !observation.firstAnswer ||
      !receipt.actions.some(a=>a.callId && a.phase==="completed" && a.tool==="lookup_packet"))return;
  try{
    const read=AbortSignal.any([signal,AbortSignal.timeout(1500)]);
    const response=await request(url+"/tool-evidence",key,read);
    if(response.headers.get("x-dash-agent-version")!==receipt.servedRevision){
      await response.body?.cancel();
      return;
    }
    const decoded=agentEvidenceEnvelope.safeParse(await jsonBody(response,32*1024));
    if(!decoded.success)return;
    const row=decoded.data;
    if(row.digest!==receipt.servedRevision || row.runId!==observation.runId || row.sessionId!==receipt.sessionKey)return;
    for(const projection of row.actions){
      if(row.actions.filter(a=>a.callId===projection.callId).length!==1 || containsCredential(JSON.stringify(projection),key))continue;
      const calls=receipt.actions.filter(a=>a.callId===projection.callId);
      if(calls.length!==2 || calls[0].phase!=="started" || calls[1].phase!=="completed" || calls.some(a=>a.tool!==projection.tool))continue;
      receipt.actions=receipt.actions.map(a=>a===calls[1]?{...a,evidence:projection.evidence}:a);
    }
  }catch{/* An unavailable owner projection cannot invalidate or re-run a confirmed answer. */}
}

/** Confirm all configured agents can participate before any candidate starts. */
export async function checkHermesAgent(candidate:AgentCandidate,apiKey:string|undefined,signal:AbortSignal):Promise<void>{
  await verifiedProfile(candidate,apiKey,signal);
}

export async function invokeHermes(candidate:AgentCandidate,input:string,options:AgentInvokeOptions):Promise<AgentInferenceResult>{
  if(!identifier.test(options.sessionKey) || !identifier.test(options.idempotencyKey) || !input.trim() || Buffer.byteLength(input)>1024*1024)
    throw new ProviderPreflightError("Hermes needs a fresh case session and a public task within 1 MiB.");
  const {base,key,toolEvents,toolEvidence}=await verifiedProfile(candidate,options.apiKey,options.signal);
  const start=performance.now(),signal=AbortSignal.any([options.signal,AbortSignal.timeout(10*60*1000)]);
  signal.throwIfAborted();
  let observation:AgentObservation|undefined;
  try{
    const admission=await request(base+"/runs",key,signal,{method:"POST",
      headers:{"Content-Type":"application/json","Idempotency-Key":options.idempotencyKey},
      body:JSON.stringify({input,session_id:options.sessionKey})});
    const admitted=await jsonBody(admission,32768);
    if(admitted.session_id!=null && admitted.session_id!==options.sessionKey)
      throw new ProviderFailure("Hermes acknowledged a different case session. Inspect the gateway before another attempt.");
    if(!safeId(admitted.run_id,key))throw new ProviderFailure("Hermes returned no usable run ID. Inspect the gateway before retrying.");
    observation=new AgentObservation(admitted.run_id,options.sessionKey,key,options.onReceipt,options.onConfirmedAnswer);
    if(candidate.flow){
      if(admission.headers.get("x-dash-agent-version")!==candidate.flow.digest){
        observation.receipt.status="unknown";
        observation.checkpoint();
        throw new ReceiptFailure("Hermes accepted the case without confirming the selected revision. Inspect its run ID before retrying.");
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
    if(status!=="completed")throw new ProviderFailure("The Hermes run is "+observation.receipt.status+". Inspect the remote run before starting another attempt.");
    if(typeof terminal.output==="string" && containsCredential(terminal.output,key))
      throw new AgentCredentialExposure();
    if(typeof terminal.output!=="string" || !terminal.output.trim() || terminal.partial===true || terminal.completed===false)
      throw new ProviderFailure("Hermes ended the run without a confirmed final answer. Inspect its run ID.");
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
      "DASH stopped waiting for Hermes and requested an interruption. Check the recorded run ID to confirm the worker stopped.":
      "DASH stopped waiting before Hermes confirmed a run ID. Check the gateway before starting another attempt.");
    if(error instanceof ProviderFailure || error instanceof ReceiptFailure)throw error;
    throw new ProviderFailure("The Hermes request may have reached the gateway. Inspect its runs before retrying.");
  }
}
