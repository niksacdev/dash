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
  operation?:UiToolOperation;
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
  const context=turn.receivedToolResults;
  const selected=turn.requestedTools;
  const toolSummary=(title:string,names:string[])=>traceFact(title,names.length?names.join(", "):"None recorded");
  const offered=turn.offeredTools;
  const first=selected?.[0]?.tool;
  const firstIndex=first && offered ? offered.indexOf(first) : -1;
  const observedOptions=offered?toolSummary("Tools offered in request order",offered.map((name,index)=>(index+1)+". "+name)):"";
  const choice=offered && selected?traceFact("First tool requested",first?first+(firstIndex>=0?" · position "+(firstIndex+1)+" of "+offered.length:" · position unconfirmed"):"No tool requested"):"";
  const handoff=observedOptions+choice+(context?toolSummary("Tool results in model input",context.map(result=>result.tool+(result.error?" (error)":""))):"")+
    (selected?toolSummary("Tool calls in model output",selected.map(call=>call.tool)):"");
  const content='<dl class="agent-turn-metrics">'+traceFact("Model",runtime)+traceFact("Duration",duration ?? "Unreported")+
    (tokens || traceFact("Token usage","Unreported"))+traceFact("Started",traceTime(turn.startedAt))+traceFact("Finished",traceTime(turn.finishedAt))+
    traceFact("Finish reason",stop)+handoff+(turn.thinking?.observed?traceFact("Thinking block","Reported by the owner"):"")+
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
  return {kind:"tool",title:op.start?.handoff?"Delegate to ledger specialist":event.tool,summary,source:provider,placement,operation:op,turn:turnNumber(op),failed:op.end?.phase==="failed",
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

// Determine links from this case's original events, before the viewer pairs starts
// and ends. A repeated ID or contradicting model/owner observation cannot identify
// which invocation supplied a particular model input.
function toolModelHandoff(op:UiToolOperation,receipt:UiAgentReceipt) {
  // A provider may discard a duplicate terminal event and mark the remaining stream partial.
  if(receipt.traceCoverage!=="complete")return {};
  const event=op.start ?? op.end!,turn=turnNumber(op),id=event.callId;
  if(!id)return {associated:turn};
  const actions=receipt.actions.filter(a=>a.callId===id);
  const starts=actions.filter(a=>a.phase==="started"),ends=actions.filter(a=>a.phase!=="started");
  if(starts.length>1 || ends.length>1 || actions.some(a=>a.tool!==event.tool) ||
      (starts[0]?.turn!==undefined && ends[0]?.turn!==undefined && starts[0].turn!==ends[0].turn) ||
      (starts[0] && ends[0] && starts[0].seq>=ends[0].seq))return {};
  const turns=receipt.turns ?? [];
  const issuers=turns.filter(t=>t.requestedTools?.some(c=>c.callId===id));
  const issuer=issuers[0];
  if(issuers.length>1 || (issuer && (!issuer.requestedTools?.some(c=>c.callId===id && c.tool===event.tool) ||
      (turn!==undefined && turn!==issuer.turn))))return {};
  if(!issuer || op.start?.callId!==id)return {associated:turn};
  const result=op.end;
  if(!result || result.callId!==id)return {issued:issuer.turn};
  const observed=turns.flatMap(t=>(t.receivedToolResults ?? []).filter(r=>r.callId===id).map(ref=>({turn:t.turn,ref})));
  if(observed.some(item=>item.turn<=issuer.turn || item.ref.tool!==event.tool || item.ref.error!==(result.phase==="failed")))return {issued:issuer.turn};
  // A result can remain in context across subsequent model turns.
  const received=observed.length?Math.min(...observed.map(item=>item.turn)):undefined;
  return {issued:issuer.turn,received};
}

function agentJourney(scope:string,result:UiResult|undefined,deployment:UiModel|undefined,answer:string,grading:string,gradeSummary:string,
    detail:boolean,decisionField?:string|null,runId?:string){
  const receipt=result?.agent,provider=agentProviderName(receipt?.provider ?? deployment?.provider);
  const coverage=journeyCoverage(receipt,provider)+(detail && receipt?.provider==="pi" && !receipt.turns?.length?
    " This trace has no identified model turn for a private reasoning read.":"");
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
    source:result?.output && !result.dispatchState || receipt?.status==="failed" || receipt?.status==="cancelled"?provider:"DASH observation",
    content:answer+rationaleText+responseTimings(result,deployment),failed:receipt?.status==="failed" || receipt?.status==="cancelled"});
  steps.push({kind:"grading",title:"Grader results",summary:gradeSummary,source:"DASH evaluation",content:grading});
  const unplacedStart=steps.length;
  steps.push(...activity.unplaced);
  const inspected=detail?steps.findIndex(step=>step.kind==="tool" && step.failed):-1;
  const active=inspected>=0?inspected:answerIndex;
  const relatedTab=(index:number,label:string)=>'<button type="button" class="journey-related-tab" data-journey-target="step-'+scope+'-'+index+'">'+esc(label)+'</button>';
  const toolLinks=(step:JourneyStep)=>{
    const op=step.operation;if(!op)return "";
    const links=[relatedTab(0,"Public request")];
    const handoff=receipt?toolModelHandoff(op,receipt):{};
    const origin=handoff.issued ?? handoff.associated;
    const addTurn=(number:number|undefined,label:string)=>{
      if(number===undefined)return;
      const index=steps.findIndex(s=>s.kind==="model" && s.turn===number);
      if(index>=0)links.push(relatedTab(index,label+number));
    };
    addTurn(origin,handoff.issued!==undefined?"Issuing model turn ":"Associated model turn ");
    addTurn(handoff.received,"Result in model turn ");
    const summary=steps[answerIndex].summary;
    links.push(relatedTab(answerIndex,result?.output && !result.error && !result.dispatchState?
      (summary==="Saved response"?"Saved answer":"Saved answer · "+summary):"Response status"));
    const missingLink=receipt?.traceCoverage==="complete"?"The saved trace does not identify a model input containing this result.":
      "The tool trace is incomplete. Its saved events cannot establish the model handoff.";
    return '<section class="agent-tool-follow"><h5>Follow the decision</h5><div>'+links.join("")+'</div>'+
      (op.end && handoff.received===undefined?'<small>'+missingLink+'</small>':'')+'</section>';
  };
  const inspectedSteps=steps.map(step=>{
    let reasoning="";
    if(detail && runId && receipt?.provider==="pi" && step.kind==="model" && step.turn!==undefined){
      const matches=receipt.turns?.filter(t=>t.turn===step.turn);
      if(matches?.length===1){
        const thinking=matches[0].thinking;
        reasoning=providerReasoningDisclosure(runId,expertTraceId(result),step.turn,"Pi",!!thinking?.observed || (thinking?.tokens ?? 0)>0);
      }else reasoning='<p class="muted">The saved trace does not uniquely identify this model turn.</p>';
    }
    return {...step,content:step.content+reasoning+toolLinks(step)};
  });
  return journeyViewer(scope,inspectedSteps,{title:"Agent journey",provider,coverage,active,unplacedStart,
    footer:journeyIdentifiers(receipt,deployment,provider)});
}

interface JourneyViewSettings {title:string;provider:string;coverage:string;active:number;unplacedStart?:number;footer?:string}
function journeyViewer(scope:string,steps:JourneyStep[],settings:JourneyViewSettings){
  const {title,provider,coverage,active,unplacedStart}=settings;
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
      (step.operation?.end?' data-end-event="'+step.operation.end.seq+'"':'')+(step.turn!==undefined?' data-agent-turn="'+step.turn+'"':'')+(index===active?'':' hidden')+'><div class="journey-inspector-head"><small>'+esc(step.source)+'</small><h4>'+
      esc(step.title)+'</h4></div>'+step.content+'</section>';
  }).join("");
  return '<section class="agent-trace" aria-label="'+esc(title)+'"><div class="journey-heading"><h3>'+esc(title)+'</h3><span>'+esc(provider)+'</span></div>'+
    '<p class="agent-coverage">'+esc(coverage)+'</p><div class="journey-grid"><div role="tablist" aria-orientation="vertical" aria-label="'+esc(provider)+
    ' steps">'+tabs+'</div><div class="journey-inspector">'+panels+'</div></div>'+
    '<nav class="journey-controls" aria-label="Trace navigation"><button type="button" class="journey-related-tab" data-journey-move="-1"'+(active===0?' disabled':'')+'>Previous step</button>'+
    '<button type="button" class="journey-related-tab" data-journey-move="1"'+(active===steps.length-1?' disabled':'')+'>Next step</button></nav>'+(settings.footer || "")+'</section>';
}

function selectJourneyTab(tab:HTMLButtonElement){
  const list=tab.closest('[role="tablist"]'),viewer=tab.closest(".agent-trace");
  if(!list || !viewer)return;
  const tabs=Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  for(const move of viewer.querySelectorAll<HTMLButtonElement>("[data-journey-move]")){
    const destination=tabs.indexOf(tab)+Number(move.dataset.journeyMove);
    move.disabled=destination<0 || destination>=tabs.length;
  }
  for(const item of tabs){
    const selected=item===tab;
    item.tabIndex=selected?0:-1;
    item.setAttribute("aria-selected",String(selected));
    const panel=document.getElementById(item.getAttribute("aria-controls") ?? "");
    if(panel && viewer.contains(panel)){
      panel.hidden=!selected;
      if(!selected){
        for(const privateReader of panel.querySelectorAll<HTMLDetailsElement>(".provider-reasoning[open],[data-trace-exchange][open]")){
          privateReader.open=false;
          privateReader.querySelector("[data-reasoning-body],[data-trace-exchange-body]")?.replaceChildren();
        }
      }
    }
  }
}
document.addEventListener("click",event=>{
  const tab=event.target instanceof Element && event.target.closest<HTMLButtonElement>('.agent-trace button[role="tab"]');
  if(tab){selectJourneyTab(tab);return;}
  const move=event.target instanceof Element && event.target.closest<HTMLButtonElement>("[data-journey-move]");
  if(move){
    const tabs=Array.from(move.closest(".agent-trace")?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
    const destination=tabs[tabs.findIndex(item=>item.getAttribute("aria-selected")==="true")+Number(move.dataset.journeyMove)];
    if(destination){selectJourneyTab(destination);destination.focus();}return;
  }
  const link=event.target instanceof Element && event.target.closest<HTMLButtonElement>("[data-journey-target]");
  if(!link)return;
  const destination=document.getElementById(link.dataset.journeyTarget ?? "");
  if(destination instanceof HTMLButtonElement && destination.matches('[role="tab"]') && link.closest(".agent-trace")?.contains(destination)){
    selectJourneyTab(destination);destination.focus();
  }
});
document.addEventListener("keydown",event=>{
  const tab=event.target;
  if(!plainNavigationKey(event) || !(tab instanceof HTMLButtonElement) || !tab.matches('.agent-trace [role="tab"]'))return;
  const tabs=Array.from(tab.parentElement!.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const index=tabs.indexOf(tab);
  const next=event.key==="Home"?0:event.key==="End"?tabs.length-1:event.key==="ArrowDown"?(index+1)%tabs.length:
    event.key==="ArrowUp"?(index+tabs.length-1)%tabs.length:-1;
  if(next<0)return;
  event.preventDefault();selectJourneyTab(tabs[next]);tabs[next].focus();
});
