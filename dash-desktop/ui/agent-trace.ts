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
  const content=evidence.status==="found"?'<dl class="agent-turn-metrics">'+traceFact("Packet",evidence.packetId)+
    traceFact("Required signed revision",evidence.requiredSignedRevision)+traceFact("Signed revisions on file",evidence.signedRevisions.join(", ") || "None")+'</dl>':
    '<p>No matching packet.</p>';
  return '<div class="agent-tool-evidence"><h5>Packet register returned</h5>'+content+'</div>';
}

function toolOperationRow({start,end}:UiToolOperation) {
  const event=end ?? start;
  if(!event)return "";
  const outcome=end?.phase==="failed"?"Tool failed":end?"Completed":"Started · outcome unreported";
  const ms=end?.durationMs;
  const duration=validTiming(ms) && ms>0 ? timingDuration(ms)+(end?.durationSource==="event-interval"?" between events":" reported") :
    ms===0 && end?.durationSource==="event-interval"?"Same recorded timestamp":"Duration unreported";
  return '<div class="agent-tool-operation" data-tool-outcome="'+esc(event.phase)+'"><div><strong>'+esc(outcome)+'</strong></div><small>'+esc(duration)+'</small>'+packetLookupEvidence(end)+'</div>';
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
function agentAdmissionLabel(result:UiResult|undefined,provider:string){
  if(result?.agent?.remoteRunId)return "Request accepted by "+provider;
  return result?.dispatchedMessages?.length || result?.dispatchState?"Acceptance unconfirmed":"No dispatch recorded";
}

function agentPublicRequest(result:UiResult|undefined, provider:string){
  const messages=result?.dispatchedMessages;
  const status=agentAdmissionLabel(result,provider);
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
  return '<section class="agent-case-input"><h4>'+esc(label)+'</h4>'+body+'</section>';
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
