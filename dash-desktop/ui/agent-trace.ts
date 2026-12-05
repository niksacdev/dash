"use strict";

type UiToolEvent=UiAgentReceipt["actions"][number];
interface UiToolOperation {start?:UiToolEvent;end?:UiToolEvent}

function recordedOperations(receipt:UiAgentReceipt):UiToolOperation[] {
  const operations:UiToolOperation[]=[];
  for(const event of receipt.actions){
    if(event.phase==="started"){operations.push({start:event});continue;}
    const open=operations.filter(op=>op.start && !op.end && op.start.tool===event.tool);
    const exact=event.callId ? open.filter(op=>op.start?.callId===event.callId) : [];
    // A partial stream can hide another invocation of the same tool. Without
    // matching IDs, only a complete stream with a single possible start can pair.
    const matches=exact.length ? exact : receipt.traceCoverage==="complete" ?
      open.filter(op=>!event.callId || !op.start?.callId) : [];
    if(matches.length===1)matches[0].end=event;
    else operations.push({end:event});
  }
  return operations;
}

function packetLookupEvidence(event:UiToolEvent|undefined) {
  const evidence=event?.evidence;
  if(event?.tool!=="lookup_packet" || event.phase!=="completed" || evidence?.kind!=="commissioning-packet")return "";
  const content=evidence.status==="not_found" ? "No matching packet." :
    evidence.status==="found" ? "Packet "+evidence.packetId+" · Required signed revision "+evidence.requiredSignedRevision+
      " · Signed revisions on file: "+(evidence.signedRevisions.length?evidence.signedRevisions.join(", "):"none") : "";
  return content?'<p class="agent-tool-evidence"><b>Packet register returned</b> '+esc(content)+'</p>':"";
}

function toolOperationRow({start,end}:UiToolOperation) {
  const event=end ?? start;
  if(!event)return "";
  const outcome=end?.phase==="failed"?"Tool failed":end?"Completed":"Started · outcome unreported";
  const ms=end?.durationMs;
  const duration=validTiming(ms) && ms>0 ? timingDuration(ms)+(end?.durationSource==="event-interval"?" between events":" reported") :
    ms===0 && end?.durationSource==="event-interval"?"Same recorded timestamp":"Duration unreported";
  return '<li class="agent-tool-operation" data-tool-outcome="'+esc(event.phase)+'"><div><strong>'+esc(event.tool)+'</strong>'+
    '<span>'+esc(outcome)+'</span></div><small>'+esc(duration)+'</small>'+packetLookupEvidence(end)+'</li>';
}

function traceFact(label:string,value:string|number|undefined) {
  return value===undefined || value===""?"":'<div><dt>'+esc(label)+'</dt><dd>'+esc(String(value))+'</dd></div>';
}
function turnNumber(op:UiToolOperation) {
  // Conflicting owner labels are left unassigned, even when the tool call IDs match.
  if(op.start?.turn!==undefined && op.end?.turn!==undefined && op.start.turn!==op.end.turn)return undefined;
  return op.start?.turn ?? op.end?.turn;
}
function traceTime(stamp:string|undefined) {
  if(!stamp)return undefined;
  const time=Date.parse(stamp);
  return Number.isFinite(time)?new Date(time).toISOString():undefined;
}
function agentTimeline(receipt:UiAgentReceipt,operations:UiToolOperation[]){
  const turns=receipt.turns ?? [];
  if(!turns.length)return {timeline:"",unassigned:operations};
  const byTurn=new Map<number,UiToolOperation[]>(turns.map(turn=>[turn.turn,[]]));
  const unassigned:UiToolOperation[]=[];
  for(const op of operations){
    const turn=turnNumber(op),target=turn===undefined?undefined:byTurn.get(turn);
    (target ?? unassigned).push(op);
  }
  const rows=turns.map(turn=>{
    const runtime=turn.runtime?[turn.runtime.provider,turn.runtime.model].filter(Boolean).join(" · "):"Unreported";
    const usage=turn.usage,operations=byTurn.get(turn.turn) ?? [];
    const note=turn.publicNote?.source==="assistant-commentary" && operations.some(op=>op.start?.callId)?turn.publicNote.text:undefined;
    const tokens=traceFact("Total input tokens",usage?.inputTokens)+traceFact("Output tokens",usage?.outputTokens)+
      traceFact("Cache read tokens",usage?.cacheReadTokens)+traceFact("Cache write tokens",usage?.cacheWriteTokens);
    const times=traceFact("Started",traceTime(turn.startedAt))+traceFact("Finished",traceTime(turn.finishedAt));
    const stop=turn.stopReason && {stop:"Finished",length:"Token limit",toolUse:"Tool requested",error:"Error",aborted:"Aborted"}[turn.stopReason];
    return '<li data-agent-turn="'+esc(String(turn.turn))+'"><h5>Turn '+esc(String(turn.turn))+'</h5><dl class="agent-turn-metrics">'+
      traceFact("Model",runtime)+traceFact("Duration",validTiming(turn.durationMs)?timingDuration(turn.durationMs):"Unreported")+
      (tokens || traceFact("Token usage","Unreported"))+times+traceFact("Finish reason",stop)+
      (turn.thinking?.observed===true?traceFact("Thinking block","Reported by the owner"):"")+traceFact("Thinking tokens",turn.thinking?.tokens)+'</dl>'+
      (note?'<div class="agent-turn-note"><h6>Agent note before tool use</h6><p>'+esc(note)+'</p><small>Source · Public assistant message</small></div>':'')+
      (operations.length?'<ol aria-label="Observed tool calls for turn '+esc(String(turn.turn))+'">'+operations.map(toolOperationRow).join("")+'</ol>':'')+'</li>';
  }).join("");
  return {timeline:'<div class="agent-turns"><h4>Model turns</h4><ol>'+rows+'</ol></div>',unassigned};
}
function recordedAgentTrace(receipt:UiAgentReceipt, deployment:UiModel|undefined) {
  const provider=agentProviderName(receipt.provider);
  const coverage={complete:"All reported tool events received",partial:"Partial tool trace",unavailable:"Tool trace unavailable"}[receipt.traceCoverage];
  const operations=recordedOperations(receipt),{timeline,unassigned}=agentTimeline(receipt,operations);
  const empty=receipt.traceCoverage==="complete"?provider+" reported no tool calls for this case.":
    receipt.traceCoverage==="partial"?"No tool events were retained in the partial trace.":provider+" did not supply tool events for this case.";
  const others=unassigned.length?(timeline?'<h4>Tool calls without a recorded turn</h4>':'')+'<ol>'+unassigned.map(toolOperationRow).join("")+'</ol>':"";
  const retries=receipt.retries?.map(retry=>{
    const state=retry.phase==="started"?"Started":retry.success===true?"Succeeded":retry.success===false?"Failed":"Completed · outcome unreported";
    return '<li>Retry '+esc(String(retry.attempt))+' · '+esc(state)+(retry.at?' · '+esc(traceTime(retry.at) ?? ''):'')+'</li>';
  }).join("");
  const rationale=receipt.publicRationale;
  const details='<details class="agent-runtime-details"><summary>Runtime and trace identifiers</summary><dl>'+
    traceFact("Recorded run status",receipt.status)+(deployment?.revision!==receipt.servedRevision?traceFact("Owner deployment revision",deployment?.revision ?? undefined):"")+traceFact("Served revision",receipt.servedRevision)+
    traceFact(provider+" run",receipt.remoteRunId)+traceFact("Case session",receipt.sessionKey)+
    traceFact("Serving model",receipt.runtime?[receipt.runtime.provider,receipt.runtime.model].filter(Boolean).join(" · "):"Unreported by "+provider)+'</dl></details>';
  return '<section class="agent-trace" aria-label="Tool activity"><h3>Agent trace · '+esc(provider)+'</h3><p class="agent-coverage">'+esc(coverage)+'</p>'+
    timeline+others+(!operations.length?'<p>'+esc(empty)+'</p>':'')+
    (!timeline?'<p class="agent-coverage">No per-turn model measurements were recorded.</p>':'')+
    (retries?'<div class="agent-retries"><h4>Reported retries</h4><ul>'+retries+'</ul></div>':'')+
    (rationale?.source==="final-answer" && (rationale.field==="rationale" || rationale.field==="handoff")?'<div class="agent-rationale"><h4>'+(rationale.field==="rationale"?"Agent’s public rationale":"Agent’s public handoff")+'</h4><p>'+esc(rationale.text)+'</p><small>Source · Final answer, <code>'+esc(rationale.field)+'</code> field</small></div>':'')+details+'</section>';
}

function agentPublicRequest(result:UiResult|undefined, detail:boolean){
  const messages=result?.dispatchedMessages;
  const provider=agentProviderName(result?.agent?.provider);
  const status=result?.agent?.remoteRunId?"Request accepted by "+provider:messages?.length || result?.dispatchState?"Acceptance unconfirmed":"No dispatch recorded";
  const content=(messages ?? []).map(message=>{
    let wire:unknown;
    try{wire=JSON.parse(message.content);}catch{/* Public tasks are usually plain text. */}
    if(isRecord(wire) && Object.keys(wire).length===1 && Array.isArray(wire.case_messages) && wire.case_messages.length &&
        wire.case_messages.every((turn:unknown)=>isRecord(turn) && Object.keys(turn).length===2 && typeof turn.role==="string" && typeof turn.content==="string")){
      return wire.case_messages.map(turn=>'<div class="agent-input-turn"><small>'+esc(turn.role)+'</small><pre>'+esc(turn.content)+'</pre></div>').join("")+
        '<details><summary>Exact submitted text</summary><pre tabindex="0">'+esc(message.content)+'</pre></details>';
    }
    return '<pre tabindex="0">'+esc(message.content)+'</pre>';
  }).join("");
  const body='<p class="agent-admission">'+esc(status)+'</p>'+content;
  const label=result?.agent?.remoteRunId?"Public input sent to "+provider:"Public request";
  return detail?'<section class="agent-case-input"><h3>'+label+'</h3>'+body+'</section>':
    '<details class="agent-case-input"><summary>'+label+'</summary>'+body+'</details>';
}

function agentCheckedField(pin:UiGrader|undefined) {
  if(pin?.type!=="field")return "";
  let rule:unknown;
  try{rule=JSON.parse(pin.criteria);}catch{return "";}
  return isRecord(rule) && typeof rule.outputField==="string" ?
    '<small class="agent-check-kind">Checked output field · '+esc(rule.outputField)+'</small>':"";
}

function agentFormatCheck(approved:UiApproved|undefined|null,result:UiResult|undefined) {
  const check=result?.structuredOutputCheck,schema=approved?.outputSchema;
  const keys=isRecord(schema?.properties)?Object.keys(schema.properties):[];
  return '<section class="er-grades-section agent-format-check"><h4>Output format</h4><p>'+
    (check?'<strong>'+esc(check.valid?"Conforms to the approved schema":"Schema mismatch")+'</strong> · '+esc(check.message):
      schema?"Not assessed for this answer.":"Not assessed · No output schema was configured.")+'</p>'+
    (keys.length?'<small>Schema fields · '+keys.map(esc).join(", ")+'</small>':'')+'</section>';
}

function savedAgentAnswer(output:string,label:string) {
  let value:unknown;
  try{value=JSON.parse(output);}catch{/* Keep the exact text for ordinary handoffs. */}
  if(isRecord(value)){
    const fields=Object.entries(value);
    if(fields.length && fields.length<=24 && fields.every(([,v])=>typeof v==="string" || Array.isArray(v) && v.length<=32 && v.every(i=>typeof i==="string"))){
      const rows=fields.map(([key,v])=>'<div><dt>'+esc(key.replaceAll("_"," "))+'</dt><dd>'+
        (Array.isArray(v)?v.length?'<ul>'+v.map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul>':'[]':esc(v))+'</dd></div>').join("");
      return '<dl class="agent-answer-fields">'+rows+'</dl><details class="agent-raw-answer"><summary>Exact agent output</summary><pre tabindex="0" aria-label="'+label+'">'+esc(output)+'</pre></details>';
    }
  }
  return '<pre tabindex="0" aria-label="'+label+'">'+esc(output)+'</pre>';
}
