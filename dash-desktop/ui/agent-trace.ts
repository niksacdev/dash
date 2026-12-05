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

function packetLookupEvidence(end:UiToolEvent|undefined,requestedId:string|undefined) {
  const evidence=end?.evidence;
  if(end?.tool!=="lookup_packet" || end.phase!=="completed" || evidence?.kind!=="commissioning-packet")return "";
  if(evidence.status==="not_found")return '<section class="agent-tool-evidence"><h5>Packet register returned</h5>'+
    '<p>No matching packet. Check the identifier against the public request.</p></section>';
  const required=evidence.requiredSignedRevision,record=evidence.record;
  const matchesRequest=requestedId===undefined || requestedId===evidence.packetId;
  const signed=evidence.signedRevisions.includes(required);
  const summary=!matchesRequest?"The request names "+requestedId+", but the register returned "+evidence.packetId+". Check the packet identity before using this result.":
    signed?"The returned inventory includes the required signed revision "+required+".":
    "The returned inventory does not list the required signed revision "+required+".";
  const facts=traceFact("Returned packet",evidence.packetId)+traceFact("Required signed revision",required)+
    traceFact("Signed revisions on file",evidence.signedRevisions.join(", ") || "None listed");
  let detail="";
  if(record){
    const entries=record.inventory.map(item=>'<li>Revision '+esc(item.revision)+' · '+(item.signed?'Signed':'Unsigned')+'</li>').join("");
    detail='<details class="agent-return-details"><summary>Returned register details</summary><dl class="agent-turn-metrics">'+
      traceFact("Cell",record.cell)+traceFact("Document",record.document)+traceFact("Inventory marked complete",record.inventoryComplete?"Yes":"No")+
      '</dl><h6>Inventory entries</h6>'+(entries?'<ul>'+entries+'</ul>':'<p>No inventory entries returned.</p>')+'</details>';
  }
  return '<section class="agent-tool-evidence"><h5>Packet register returned</h5><p class="agent-record-comparison" data-signal="'+
    (!matchesRequest?"mismatch":signed?"present":"missing")+'">'+esc(summary)+'</p><dl class="agent-turn-metrics">'+facts+'</dl>'+detail+'</section>';
}

function toolOperationRow({start,end}:UiToolOperation) {
  const event=end ?? start;
  if(!event)return "";
  const outcome=end?.phase==="failed"?"Tool failed":end?"Completed":"Started · outcome unreported";
  const ms=end?.durationMs;
  const duration=validTiming(ms) && ms>0 ? timingDuration(ms)+(end?.durationSource==="event-interval"?" between events":" reported") :
    ms===0 && end?.durationSource==="event-interval"?"Same recorded timestamp":"Duration unreported";
  const requestedId=start?.tool==="lookup_packet"?start.request?.packet_id:undefined;
  const knownLookup=requestedId!==undefined || (end?.tool==="lookup_packet" && end.evidence?.kind==="commissioning-packet");
  const input=requestedId===undefined?'<p class="tool-detail-gap">This saved trace does not include the arguments for this call.</p>':
    '<dl class="agent-turn-metrics">'+traceFact("Packet ID",requestedId)+'</dl><small>Source · Observed tool argument <code>packet_id</code></small>';
  const noResult=end?.phase==="failed"?"The owner reported a tool failure. No successful result was recorded.":
    end?"The owner did not share returned fields for this call.":"A completion event was not recorded for this call.";
  return '<div class="agent-tool-operation" data-tool-outcome="'+esc(event.phase)+'">'+
    '<div class="agent-tool-status"><strong>'+esc(outcome)+'</strong><small>'+esc(duration)+'</small></div>'+
    (knownLookup?'<p class="agent-tool-function">Looks up a commissioning packet’s checklist requirement and signed inventory.</p>':'')+
    '<section class="agent-tool-input"><h5>Requested input</h5>'+input+'</section>'+
    (packetLookupEvidence(end,requestedId) || '<section class="agent-tool-evidence"><h5>Returned evidence</h5><p class="tool-detail-gap">'+noResult+'</p></section>')+'</div>';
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

function agentOutputField(pin:UiGrader|undefined):string|undefined {
  if(pin?.type!=="field")return;
  let rule:unknown;
  try{rule=JSON.parse(pin.criteria);}catch{return;}
  return isRecord(rule) && typeof rule.outputField==="string" && typeof rule.referenceField==="string"?rule.outputField:undefined;
}

function agentCheckedField(pin:UiGrader|undefined) {
  const field=agentOutputField(pin);
  return field?'<small class="agent-check-kind">Checked output field · '+esc(field)+'</small>':"";
}

function agentGradeCoverage(rows:{pin:UiGrader|undefined;metric:UiReportMetric;values?:UiReportCaseScore[]}[],candidateId:string,output:string,regrade:string) {
  const fields=new Set<string>(),actions:string[]=[],other:string[]=[];
  for(const {pin,metric,values} of rows){
    const receipt=values?.find(value=>value.candidateId===candidateId);
    if(metric.informational || typeof receipt?.score!=="number" || !Number.isFinite(receipt.score))continue;
    const field=agentOutputField(pin);
    if(field)fields.add(field);
    else if(pin?.type==="trajectory")actions.push(pin.criteria.split("\n").map(s=>s.trim()).filter(Boolean).join(" → "));
    else other.push(metric.label);
  }
  const list=(names:string[])=>names.slice(0,4).map(name=>'<code>'+esc(name)+'</code>').join(", ")+(names.length>4?' and '+(names.length-4)+' more':'');
  const scope:string[]=[];
  if(fields.size)scope.push('Output fields compared with the case reference · '+list([...fields]));
  if(actions.length)scope.push('Tool names and order checked · '+list(actions));
  if(other.length)scope.push('Additional scored rules · '+list(other)+'. See their original criteria for claim coverage.');
  else if(fields.size || actions.length){
    let parsed:unknown;
    try{parsed=JSON.parse(output);}catch{/* Plain text can still have an action-only score. */}
    if(isRecord(parsed)){
      const remaining=Object.entries(parsed).filter(([key,value])=>typeof value==="string" && !fields.has(key)).map(([key])=>key);
      if(remaining.length)scope.push('Answer text without an original content score · '+list(remaining));
    }else if(!fields.size)scope.push('The final answer has no content score.');
  }
  if(!scope.length)scope.push('No original business grader returned a score for this answer.');
  return '<section class="agent-grade-coverage"><h4>What the graders checked</h4>'+
    scope.map(line=>'<p>'+line+'</p>').join("")+regrade+'</section>';
}

function openAgentRegrade(){
  const panel=document.querySelector<HTMLDetailsElement>('[data-agent-regrade]');
  if(!panel)return;
  panel.open=true;
  (panel.querySelector<HTMLElement>('[name=grader]:enabled') ?? panel.querySelector('summary'))?.focus();
}
document.addEventListener('click',event=>{
  if(event.target instanceof Element && event.target.closest('[data-open-agent-regrade]'))openAgentRegrade();
});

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
