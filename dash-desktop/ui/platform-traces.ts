"use strict";

const platformTraceStatus={running:"In progress",succeeded:"Completed",failed:"Failed",canceled:"Canceled",interrupted:"Interrupted",mixed:"Mixed outcomes"};

function platformRecordedStatus(row:UiPlatformTraceSummary){
  const failures=row.failedSteps ?? 0;
  return "Recorded stages · "+platformTraceStatus[row.status]+(failures?" · "+failures+" failed "+(failures===1?"attempt":"attempts"):"");
}
function platformTraceHeading(row:UiPlatformTraceSummary) {
  return '<strong>'+esc(row.firstStage)+'</strong><span>'+esc(displayTime(new Date(row.startedAt).toISOString()))+
    ' · '+esc(row.stepCount)+' '+(row.stepCount===1?'step':'steps')+'</span><span>'+esc(platformRecordedStatus(row))+'</span>';
}

function platformTraceRow(row:UiPlatformTraceSummary) {
  return '<details class="platform-request" data-platform-status="'+esc(row.status)+'" data-platform-failures="'+esc(row.failedSteps ?? 0)+'" data-platform-request="'+esc(row.requestId)+'"><summary>'+
    platformTraceHeading(row)+'</summary><div data-platform-details></div></details>';
}

async function platformTraceCollection() {
  const heading='<section class="panel platform-collection" aria-labelledby="platform-traces-title"><h2 id="platform-traces-title">Platform agent traces</h2>';
  if(typeof api.listPlatformTraces!=="function")return heading+'<p>Quit and reopen DASH to load the platform trace reader.</p></section>';
  try{
    const rows=await api.listPlatformTraces();
    if(!rows.length)return heading+'<p>No local platform calls have been recorded. Prepare a task or design a grader to inspect the steps here.</p></section>';
    const first=rows.slice(0,5),rest=rows.slice(5);
    return heading+'<p class="muted">Open a request to inspect its model calls and tool results in order.</p>'+
      '<div class="platform-filters"><label>Find a request<input type="search" data-platform-find placeholder="Request name or ID"></label>'+
      '<label>Recorded stage status<select data-platform-status-filter><option value="">All statuses</option>'+
      Object.entries(platformTraceStatus).map(([status,title])=>'<option value="'+esc(status)+'">'+esc(title)+'</option>').join("")+
      '</select></label></div><p class="muted" data-platform-count role="status"></p>'+
      first.map(platformTraceRow).join("")+(rest.length?'<details class="platform-earlier"><summary>'+esc(rest.length)+' earlier '+
        (rest.length===1?'request':'requests')+'</summary>'+rest.map(platformTraceRow).join("")+'</details>':'')+'</section>';
  }catch(error){
    return heading+readFailure("Couldn’t read platform agent traces",error,"Retry trace list")+'</section>';
  }
}

function platformStep(step:UiPlatformTraceStep,requestId:string):JourneyStep {
  const label=traceFact;
  const version=step.actor && (/^\d+$/.test(step.actor.version)?"v"+step.actor.version:step.actor.version);
  const actor=step.actor?label("Agent",step.actor.id+" · "+version)+(step.actor.occupation?label("Occupation",step.actor.occupation):'')+
    (step.actor.hash?'<div><dt>Instruction revision</dt><dd><details class="agent-runtime-details"><summary>Show hash</summary><code>'+esc(step.actor.hash)+'</code></details></dd></div>':''):'';
  const model=step.model?label("Model",[step.model,step.revision,step.provider].filter(Boolean).join(" · ")):'';
  const usage=step.kind==="model"?label("Input / output tokens",(step.inputTokens??"Unreported")+" / "+(step.outputTokens??"Unreported")):'';
  const tool=step.lookup;
  const access:JourneyExchangeAccess={kind:"platform",request:requestId,step:step.id};
  const returned=tool?.sources.length?'<ul>'+tool.sources.map(s=>'<li>'+esc(s.occupation)+' · '+esc(s.sector)+
    '<br>'+knowledgeSourceLink(s.sourceUrl,s.revision)+' · '+esc(s.retrievedFrom==='cache'?'local cache':'retrieved from source')+
    '<br><small>Task '+esc(s.taskId)+'</small></li>').join('')+'</ul>':'';
  const exchange=step.kind==="tool"?journeyToolInspector({outcome:platformTraceStatus[step.status],phase:step.status,
    duration:step.elapsedMs===null?undefined:timingDuration(step.elapsedMs),
    input:'<p>'+esc(step.inputSummary)+'</p>',
    resultTitle:"Returned evidence",result:'<p>'+esc(step.outputSummary)+'</p>'+(tool?'<dl class="agent-turn-metrics">'+
      label("Lookup result",{found:"Sources found","no-match":"No matching source",unavailable:"Lookup unavailable"}[tool.status])+'</dl>':'')+returned,
    access}):journeyExchangeDisclosure(access,false);
  const reasoning=step.kind!=="model"?'':step.reasoning==="available"?
    localReasoningDisclosure({kind:"platform",request:requestId,step:step.id},step.model || step.provider || step.stage,true):'<p class="muted">No provider reasoning was recorded for this call.</p>';
  return {kind:step.kind,title:step.stage,source:step.kind==="tool"?"DASH tool":step.provider || "DASH platform",
    summary:[platformTraceStatus[step.status],step.kind==="model"?step.model:null,step.elapsedMs!=null?timingDuration(step.elapsedMs):null].filter(Boolean).join(" · "),
    failed:step.status==="failed",content:'<dl class="agent-turn-metrics">'+
      label("Started",new Date(step.startedAt).toLocaleString())+actor+model+usage+
      (step.kind==="model"?label("Status",platformTraceStatus[step.status])+label("Input summary",step.inputSummary)+label("Output summary",step.outputSummary):"")+'</dl>'+exchange+reasoning};

}

async function readPlatformTrace(details:HTMLDetailsElement) {
  const id=details.dataset.platformRequest;
  const outlet=details.querySelector<HTMLElement>(':scope > [data-platform-details]');
  if(!outlet || !id)return;
  outlet.replaceChildren();
  if(!details.open)return;
  const pending=document.createElement('p');
  pending.setAttribute("role","status");
  pending.textContent="Reading saved steps…";
  outlet.append(pending);
  const active=()=>details.isConnected && details.open && pending.parentElement===outlet;
  if(typeof api.getPlatformTrace!=="function"){pending.textContent="Quit and reopen DASH to inspect saved steps.";return;}
  try{
    const trace=await api.getPlatformTrace(id);
    if(!active())return;
    if(!trace){pending.textContent="This request is no longer in the local trace history.";return;}
    details.dataset.platformStatus=trace.status;
    details.dataset.platformFailures=String(trace.failedSteps ?? 0);
    const summary=details.querySelector("summary");
    if(summary)summary.innerHTML=platformTraceHeading(trace);
    const container=details.closest<HTMLElement>(".platform-collection");
    if(container)filterPlatformTraceList(container);
    if(!active())return;
    outlet.innerHTML='<p class="muted">Request <code>'+esc(trace.requestId)+'</code></p>'+
      (trace.steps.length?journeyViewer("platform-"+encodeURIComponent(id),trace.steps.map(step=>platformStep(step,id)),{title:"Platform agent journey",
          provider:"DASH",coverage:platformRecordedStatus(trace)+" · "+trace.stepCount+" recorded steps",active:0}):'<p>No steps were saved for this request.</p>');
  }catch{
    if(!active())return;
    pending.textContent="The saved steps could not be read.";
    const retry=document.createElement("button");
    retry.type="button";retry.className="quiet";retry.textContent="Retry steps";
    retry.addEventListener("click",()=>{details.querySelector("summary")?.focus();void readPlatformTrace(details);},{once:true});
    outlet.append(retry);
  }
}

function filterPlatformTraceList(container:HTMLElement){
  const query=container.querySelector<HTMLInputElement>("[data-platform-find]")?.value.trim().toLocaleLowerCase() || "";
  const status=container.querySelector<HTMLSelectElement>("[data-platform-status-filter]")?.value || "";
  const earlier=container.querySelector<HTMLDetailsElement>(".platform-earlier");
  let matches=0;
  for(const row of container.querySelectorAll<HTMLDetailsElement>("[data-platform-request]")){
    const searchable=((row.dataset.platformRequest || "")+" "+row.querySelector("summary strong")?.textContent).toLocaleLowerCase();
    const matchesStatus=!status || status===row.dataset.platformStatus || (status==="failed" && Number(row.dataset.platformFailures)>0);
    row.hidden=!!(query && !searchable.includes(query)) || !matchesStatus;
    if(row.hidden)row.open=false;
    else matches++;
  }
  if(earlier){
    earlier.hidden=!earlier.querySelector("[data-platform-request]:not([hidden])");
    if(query || status)earlier.open=!earlier.hidden;
  }
  const count=container.querySelector<HTMLElement>("[data-platform-count]");
  if(count)count.textContent=query||status?(matches===1?"1 matching request":matches+" matching requests"):"";
}
document.addEventListener("input",event=>{
  if(event.target instanceof HTMLElement && event.target.matches("[data-platform-find],[data-platform-status-filter]")){
    const container=event.target.closest<HTMLElement>(".platform-collection");
    if(container)filterPlatformTraceList(container);
  }
});

document.addEventListener("toggle",event=>{
  if(event.target instanceof HTMLDetailsElement && event.target.matches("[data-platform-request]"))void readPlatformTrace(event.target);
},true);
