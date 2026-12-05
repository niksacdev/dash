"use strict";

type JourneyTurn=NonNullable<UiAgentReceipt["turns"]>[number];
type JourneyRetry=NonNullable<UiAgentReceipt["retries"]>[number];
type JourneyKind="request"|"model"|"tool"|"retry"|"coverage"|"answer"|"grading";
interface JourneyStep {
  kind:JourneyKind;
  title:string;
  summary:string;
  content:string;
  source:string;
  placement?:string;
  turn?:number;
  failed?:boolean;
}

function modelJourneyStep(turn:JourneyTurn,tools:UiToolOperation[],provider:string):JourneyStep {
  const usage=turn.usage;
  const stop=turn.stopReason && {stop:"Finished",length:"Token limit",toolUse:"Tool requested",error:"Error",aborted:"Aborted"}[turn.stopReason];
  const note=turn.publicNote?.source==="assistant-commentary" && tools.some(tool=>tool.start?.callId)?turn.publicNote.text:undefined;
  const tokens=traceFact("Total input tokens",usage?.inputTokens)+traceFact("Output tokens",usage?.outputTokens)+
    traceFact("Cache read tokens",usage?.cacheReadTokens)+traceFact("Cache write tokens",usage?.cacheWriteTokens);
  const duration=validTiming(turn.durationMs)?timingDuration(turn.durationMs):undefined;
  const runtime=turn.runtime?[turn.runtime.provider,turn.runtime.model].join(" · "):"Unreported";
  const content='<dl class="agent-turn-metrics">'+traceFact("Model",runtime)+traceFact("Duration",duration ?? "Unreported")+
    (tokens || traceFact("Token usage","Unreported"))+traceFact("Started",traceTime(turn.startedAt))+traceFact("Finished",traceTime(turn.finishedAt))+
    traceFact("Finish reason",stop)+(turn.thinking?.observed?traceFact("Thinking block","Reported by the owner"):"")+
    traceFact("Thinking tokens",turn.thinking?.tokens)+'</dl>'+
    (note?'<div class="agent-turn-note"><h5>Agent note before tool use</h5><p>'+esc(note)+'</p><small>Source · Public assistant message</small></div>':'');
  return {kind:"model",title:"Model turn "+turn.turn,turn:turn.turn,
    summary:[turn.runtime?.model,stop,duration].filter(Boolean).join(" · ") || "Turn reported",content,source:provider,failed:stop==="Error"};
}

function toolJourneyStep(op:UiToolOperation,provider:string,placement?:string):JourneyStep {
  const event=op.start ?? op.end!;
  const outcome=op.end?.phase==="failed"?"Failed":op.end?"Completed":"Started · outcome unreported";
  const evidence=op.end?.evidence;
  const summary=[outcome,!op.start?"start unreported":"",evidence?.status==="found"?evidence.packetId:undefined].filter(Boolean).join(" · ");
  const facts=traceFact("Start event",op.start?.seq)+traceFact("End event",op.end?.seq)+
    traceFact("Started",traceTime(op.start?.at))+traceFact("Ended",traceTime(op.end?.at))+traceFact("Call ID",op.start?.callId ?? op.end?.callId);
  return {kind:"tool",title:event.tool,summary,source:provider,placement,turn:turnNumber(op),failed:op.end?.phase==="failed",
    content:toolOperationRow(op)+'<details class="agent-runtime-details"><summary>Tool events and identifiers</summary><dl>'+facts+'</dl></details>'};
}

// Retry events carry their own clock and no turn ID. Place a retry only inside an
// unambiguous gap between two measured, consecutive turns on the owner's clock.
function retryGap(retry:JourneyRetry,turns:JourneyTurn[]):number|undefined {
  const at=Date.parse(retry.at ?? "");
  if(!Number.isFinite(at))return;
  const earlier=turns.filter(t=>Date.parse(t.finishedAt ?? "")<at);
  const later=turns.filter(t=>Date.parse(t.startedAt ?? "")>at);
  if(!earlier.length || !later.length || earlier.length+later.length!==turns.length)return;
  const before=earlier.at(-1)!,after=later[0];
  if(after.turn===before.turn+1 && earlier.every(t=>t.turn<=before.turn) && later.every(t=>t.turn>=after.turn) &&
      turns.every(t=>!(Date.parse(t.finishedAt ?? "")<Date.parse(t.startedAt ?? ""))))return before.turn;
  return undefined;
}

// Tool events have a per-stream sequence. A retry can be inserted only at a
// boundary where earlier calls ended and later calls had not started.
function retryToolBoundary(at:number,tools:UiToolOperation[]):number|undefined {
  let earlier=0;
  for(const [index,op] of tools.entries()){
    const start=Date.parse(op.start?.at ?? ""),end=Date.parse(op.end?.at ?? "");
    if(end<start)return undefined;
    if(start>at)continue;
    if(end<at && earlier===index){earlier++;continue;}
    return undefined;
  }
  return earlier;
}

function agentActivitySteps(receipt:UiAgentReceipt,provider:string) {
  const steps:JourneyStep[]=[],unplaced:JourneyStep[]=[];
  const turns=[...(receipt.turns ?? [])].sort((a,b)=>a.turn-b.turn);
  const tools=recordedOperations(receipt);
  const grouped=new Map(turns.map(t=>[t.turn,[] as UiToolOperation[]]));
  for(const tool of tools){
    const number=turnNumber(tool);
    const group=number===undefined?undefined:grouped.get(number);
    if(group)group.push(tool);
    else{
      const step=toolJourneyStep(tool,provider,turns.length?"Turn association unavailable":undefined);
      (turns.length?unplaced:steps).push(step);
    }
  }
  const gaps=new Map<number,Map<number,JourneyStep[]>>();
  for(const retry of receipt.retries ?? []){
    const after=retryGap(retry,turns);
    const status=retry.phase==="started"?"Started":retry.success===true?"Succeeded":retry.success===false?"Failed":"Ended · outcome unreported";
    const step:JourneyStep={kind:"retry",title:"Retry "+retry.attempt,summary:status,source:provider,failed:retry.success===false,
      placement:after===undefined?"Position unavailable":"Between turns "+after+" and "+(after+1),
      content:'<dl class="agent-turn-metrics">'+traceFact("Attempt",retry.attempt)+traceFact("Status",status)+traceFact("Time",traceTime(retry.at))+'</dl>'};
    if(after===undefined)unplaced.push(step);
    else{
      const boundary=retryToolBoundary(Date.parse(retry.at!),grouped.get(after) ?? []);
      if(boundary===undefined){
        step.placement+=" · order relative to tools unreported";
        unplaced.push(step);
      }else{
        const boundaries=gaps.get(after) ?? new Map<number,JourneyStep[]>();
        const events=boundaries.get(boundary) ?? [];
        events.push(step);boundaries.set(boundary,events);gaps.set(after,boundaries);
      }
    }
  }
  for(const turn of turns){
    const linked=grouped.get(turn.turn) ?? [];
    steps.push(modelJourneyStep(turn,linked,provider));
    const boundaries=gaps.get(turn.turn);
    for(const [index,op] of linked.entries()){
      steps.push(...(boundaries?.get(index) ?? []),toolJourneyStep(op,provider,"Turn "+turn.turn));
    }
    steps.push(...(boundaries?.get(linked.length) ?? []));
  }
  return {steps,unplaced};
}

function journeyCoverage(receipt:UiAgentReceipt|undefined,provider:string){
  if(!receipt)return "No agent receipt was recorded for this attempt.";
  const toolCoverage={complete:"All reported tool events received",partial:"Partial tool trace",unavailable:"Tool trace unavailable"}[receipt.traceCoverage];
  if(receipt.turns?.length)return toolCoverage;
  return toolCoverage+" · No per-turn model measurements were recorded.";
}

function journeyIdentifiers(receipt:UiAgentReceipt|undefined,deployment:UiModel|undefined,provider:string){
  if(!receipt)return "";
  return '<details class="agent-runtime-details"><summary>Runtime and trace identifiers</summary><dl>'+
    traceFact("Recorded run status",receipt.status)+(deployment?.revision!==receipt.servedRevision?traceFact("Owner deployment revision",deployment?.revision ?? undefined):"")+
    traceFact("Served revision",receipt.servedRevision)+traceFact(provider+" run",receipt.remoteRunId)+traceFact("Case session",receipt.sessionKey)+
    traceFact("Serving model",receipt.runtime?[receipt.runtime.provider,receipt.runtime.model].filter(Boolean).join(" · "):"Unreported by "+provider)+'</dl></details>';
}

function journeyAnswerLabel(result:UiResult|undefined,field:string|null|undefined){
  if(result?.dispatchState)return "Final response unconfirmed";
  if(!result?.output){
    const status=result?.agent?.status;
    if(status==="failed")return "Agent failed";
    if(status==="cancelled")return "Agent cancelled";
    if(status==="interrupted")return "Interrupted";
    return "No final answer saved";
  }
  if(result.error)return "Output saved before the error";
  try{
    const obj:unknown=JSON.parse(result.output);
    for(const name of field?[field]:["disposition","decision"]){
      if(name && isRecord(obj) && Object.hasOwn(obj,name) && typeof obj[name]==="string" && obj[name].trim())
        return obj[name].trim().slice(0,100);
    }
  }catch{/* The answer inspector preserves the original format, including fenced JSON. */}
  return "Saved response";
}

function agentJourney(scope:string,result:UiResult|undefined,deployment:UiModel|undefined,answer:string,grading:string,gradeSummary:string,
    detail:boolean,decisionField?:string|null){
  const receipt=result?.agent,provider=agentProviderName(receipt?.provider ?? deployment?.provider);
  const coverage=journeyCoverage(receipt,provider);
  const activity=receipt?agentActivitySteps(receipt,provider):{steps:[],unplaced:[]};
  const steps:JourneyStep[]=[{kind:"request",title:"Public request",summary:agentAdmissionLabel(result,provider),source:"DASH",content:agentPublicRequest(result,provider)},...activity.steps];
  if(!activity.steps.length && !activity.unplaced.length){
    const summary=receipt?.traceCoverage==="complete"?provider+" reported no tool calls for this case.":
      receipt?.traceCoverage==="unavailable"?provider+" did not supply tool events for this case.":coverage;
    steps.push({kind:"coverage",title:"Execution evidence",summary,source:provider,content:'<p>'+esc(summary)+'</p>'});
  }
  const rationale=receipt?.publicRationale;
  const rationaleText=rationale?.source==="final-answer" && (rationale.field==="handoff" || rationale.field==="rationale")?
    '<div class="agent-rationale"><h5>'+esc(rationale.field==="handoff"?"Agent’s public handoff":"Agent’s public rationale")+'</h5><p>'+esc(rationale.text)+
    '</p><small>Source · Final answer, <code>'+esc(rationale.field)+'</code> field</small></div>':"";
  const answerIndex=steps.length;
  steps.push({kind:"answer",title:result?.output && !result.dispatchState && !result.error?"Final answer":"Response status",summary:journeyAnswerLabel(result,decisionField),
    source:provider,content:answer+rationaleText,failed:!!result?.error});
  steps.push({kind:"grading",title:"Grader results",summary:gradeSummary,source:"DASH evaluation",content:grading});
  const unplacedStart=steps.length;
  steps.push(...activity.unplaced);
  const inspected=detail?steps.findIndex(step=>step.kind==="tool" && step.failed):-1;
  const active=inspected>=0?inspected:answerIndex;
  const icons:Record<JourneyKind,string>={request:"case",model:"candidate",tool:"tool",retry:"retry",coverage:"device",answer:"response",grading:"runs"};
  const tabs=steps.map((step,index)=>{
    const key=scope+"-"+index;
    const group=index===unplacedStart?'<span class="journey-break">Position unavailable</span>':step.kind==="grading"?'<span class="journey-break">DASH evaluation</span>':"";
    return group+'<button type="button" role="tab" id="step-'+key+'" aria-controls="inspect-'+key+'" aria-selected="'+(index===active)+'" tabindex="'+(index===active?0:-1)+
      '" data-journey-kind="'+step.kind+'"'+(step.failed?' data-failed':'')+'>'+
      '<span class="journey-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="#'+icons[step.kind]+'-i"></use></svg></span>'+
      '<span class="journey-label"><strong>'+esc(step.title)+'</strong><small>'+esc([step.placement,step.summary].filter(Boolean).join(" · "))+'</small></span></button>';
  }).join("");
  const panels=steps.map((step,index)=>{
    const key=scope+"-"+index;
    return '<section role="tabpanel" tabindex="0" aria-labelledby="step-'+key+'" id="inspect-'+key+'" data-step-panel="'+step.kind+'"'+
      (step.turn!==undefined?' data-agent-turn="'+step.turn+'"':'')+(index===active?'':' hidden')+'><div class="journey-inspector-head"><small>'+esc(step.source)+'</small><h4>'+
      esc(step.title)+'</h4></div>'+step.content+'</section>';
  }).join("");
  return '<section class="agent-trace" aria-label="Agent journey"><div class="journey-heading"><h3>Agent journey</h3><span>'+esc(provider)+'</span></div>'+
    '<p class="agent-coverage">'+esc(coverage)+'</p><div class="journey-grid"><div role="tablist" aria-orientation="vertical" aria-label="'+esc(provider)+
    ' case steps">'+tabs+'</div><div class="journey-inspector">'+panels+'</div></div>'+journeyIdentifiers(receipt,deployment,provider)+'</section>';
}

function selectJourneyTab(tab:HTMLButtonElement){
  const list=tab.closest('[role="tablist"]'),viewer=tab.closest(".agent-trace");
  if(!list || !viewer)return;
  for(const item of list.querySelectorAll<HTMLButtonElement>('[role="tab"]')){
    const selected=item===tab;
    item.tabIndex=selected?0:-1;
    item.setAttribute("aria-selected",String(selected));
    const panel=document.getElementById(item.getAttribute("aria-controls") ?? "");
    if(panel && viewer.contains(panel))panel.hidden=!selected;
  }
}
document.addEventListener("click",event=>{
  const tab=event.target instanceof Element && event.target.closest<HTMLButtonElement>('.agent-trace button[role="tab"]');
  if(tab)selectJourneyTab(tab);
});
document.addEventListener("keydown",event=>{
  const tab=event.target;
  if(!(tab instanceof HTMLButtonElement) || !tab.matches('.agent-trace [role="tab"]'))return;
  const tabs=Array.from(tab.parentElement!.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const index=tabs.indexOf(tab);
  const next=event.key==="Home"?0:event.key==="End"?tabs.length-1:event.key==="ArrowDown"?(index+1)%tabs.length:
    event.key==="ArrowUp"?(index+tabs.length-1)%tabs.length:-1;
  if(next<0)return;
  event.preventDefault();selectJourneyTab(tabs[next]);tabs[next].focus();
});
