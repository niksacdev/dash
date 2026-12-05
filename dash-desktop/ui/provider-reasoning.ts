"use strict";

type LocalReasoningSource=
  | {kind:"case";run:string;trace:string;turn:number}
  | {kind:"platform";request:string;step:string};

function localReasoningDisclosure(target:LocalReasoningSource,sourceLabel:string,reported:boolean) {
  const attributes=target.kind==="platform" ? 'data-platform-reasoning="'+esc(target.request)+'" data-platform-step="'+esc(target.step)+'"' :
    'data-reasoning-run="'+esc(target.run)+'" data-reasoning-trace="'+esc(target.trace)+'" data-reasoning-turn="'+esc(target.turn)+'"';
  return '<details class="provider-reasoning" '+attributes+(reported?' data-reasoning-reported':'')+'>'+
    '<summary>Provider reasoning <small>Local only</small></summary><p class="reasoning-source">Source · '+esc(sourceLabel)+'</p>'+
    '<div data-reasoning-body></div></details>';
}

function providerReasoningDisclosure(run:string,trace:string|undefined,turn:number,source:"Pi"|"LM Studio",reported:boolean) {
  if(!trace)return '<p class="muted">This saved result has no trace identifier for a private reasoning read.</p>';
  return localReasoningDisclosure({kind:"case",run,trace,turn},source==="Pi"?"Pi model turn "+turn:"LM Studio prediction",reported);
}

// Keep private text in the expanded reader only. Each request owns a new view;
// a collapsed, replaced, or navigated-away reader cannot display a late response.
async function readReasoningDisclosure(details:HTMLDetailsElement){
  const outlet=details.querySelector<HTMLElement>("[data-reasoning-body]");
  if(!outlet)return;
  outlet.replaceChildren();
  if(!details.open || details.closest("[hidden]"))return;
  const message=document.createElement("p");
  message.setAttribute("role","status");
  outlet.append(message);
  const request=details.dataset.platformReasoning,step=details.dataset.platformStep;
  if(request ? typeof api.readPlatformReasoning!=="function" : typeof api.readProviderReasoning!=="function"){
    message.textContent="Restart DASH to open private reasoning with the updated runner.";
    return;
  }
  const run=details.dataset.reasoningRun,trace=details.dataset.reasoningTrace,turn=Number(details.dataset.reasoningTurn);

  const active=()=>details.isConnected && details.open && !details.closest("[hidden]") && message.parentElement===outlet;
  message.textContent="Reading this turn from local storage…";
  try{
    const result=request && step ? await api.readPlatformReasoning(request,step)
      : run && trace && Number.isSafeInteger(turn) && turn>=1 ? await api.readProviderReasoning(run,trace,turn) : null;
    if(!active())return;
    if(!result){
      message.textContent=details.hasAttribute("data-reasoning-reported")?
        "The provider reported reasoning activity. This workspace has no saved reasoning text for this turn.":
        "This workspace has no saved reasoning text for this turn.";
      return;
    }
    const passage=document.createElement("pre");
    passage.tabIndex=0;
    passage.setAttribute("aria-label","Provider-emitted reasoning text");
    passage.textContent=result.text;
    message.textContent=result.truncated?"Saved excerpt · The captured text was truncated.":"Provider-emitted text";
    outlet.append(passage);
  }catch{
    if(!active())return;
    message.textContent="DASH could not read the saved reasoning for this turn.";
    const retry=document.createElement("button");
    retry.type="button";
    retry.textContent="Retry local read";
    retry.addEventListener("click",()=>{
      details.querySelector("summary")?.focus();
      void readReasoningDisclosure(details);
    },{once:true});
    outlet.append(retry);
  }
}

document.addEventListener("toggle",event=>{
  const details=event.target;
  if(details instanceof HTMLDetailsElement && details.matches(".provider-reasoning"))void readReasoningDisclosure(details);
},true);
