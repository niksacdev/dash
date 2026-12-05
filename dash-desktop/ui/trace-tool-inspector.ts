"use strict";

// Customer agents expose allowlisted facts on the saved case. Platform exchanges have a separate local read.
type JourneyExchangeAccess=
  |{kind:"case";input:string;output:string}
  |{kind:"platform";request:string;step:string};
interface JourneyToolDetails {
  outcome:string;phase:string;duration?:string;purpose?:string;
  input:string;resultTitle:string;result:string;access:JourneyExchangeAccess;
}
function journeyToolInspector(tool:JourneyToolDetails){
  return '<div class="agent-tool-operation" data-tool-outcome="'+esc(tool.phase)+'">'+
    '<div class="agent-tool-status"><strong>'+esc(tool.outcome)+'</strong>'+(tool.duration?'<small>'+esc(tool.duration)+'</small>':'')+'</div>'+
    (tool.purpose?'<p class="agent-tool-function">'+esc(tool.purpose)+'</p>':'')+
    '<section class="agent-tool-input"><h5>Requested input</h5>'+tool.input+'</section>'+
    '<section class="agent-tool-evidence"><h5>'+esc(tool.resultTitle)+'</h5>'+tool.result+'</section>'+
    journeyExchangeDisclosure(tool.access,true)+'</div>';
}
function journeyExchangeDisclosure(access:JourneyExchangeAccess,tool:boolean){
  const address=access.kind==="platform"?' data-exchange-request="'+esc(access.request)+'" data-exchange-step="'+esc(access.step)+'"':'';
  const snapshot=access.kind==="case"?'<template><h5>Tool arguments</h5>'+access.input+'<h5>Tool result</h5>'+access.output+'</template>':'';
  return '<details class="trace-exchange" data-own-open data-trace-exchange="'+access.kind+'"'+address+(tool?' data-tool-exchange':'')+'>'+
    '<summary>'+(tool?'Inspect tool arguments and result':'Inspect model input and output')+
    ' <small>'+(access.kind==="case"?'Saved case':'Local only')+'</small></summary>'+snapshot+'<div data-trace-exchange-body></div></details>';
}
async function readJourneyExchange(details:HTMLDetailsElement){
  const outlet=details.querySelector<HTMLElement>("[data-trace-exchange-body]");
  if(!outlet)return;
  outlet.replaceChildren();
  if(!details.open || details.closest("[hidden],details:not([open])"))return;
  if(details.dataset.traceExchange==="case"){
    const saved=details.querySelector("template");
    if(saved)outlet.append(saved.content.cloneNode(true));
    return;
  }
  const request=details.dataset.exchangeRequest,step=details.dataset.exchangeStep;
  if(!request || !step)return;
  const pending=document.createElement("p");pending.setAttribute("role","status");outlet.append(pending);
  const active=()=>details.isConnected && details.open && !details.closest("[hidden],details:not([open])") && pending.parentElement===outlet;
  if(typeof api.readPlatformExchange!=="function"){pending.textContent="Quit and reopen DASH to inspect this exchange.";return;}
  pending.textContent="Reading the local exchange…";
  try{
    const data=await api.readPlatformExchange(request,step);
    if(!active())return;
    if(!data){pending.textContent="This step has no saved exchange.";return;}
    const tool=details.hasAttribute("data-tool-exchange");
    const fields=[[tool?"Tool arguments":"Input",data.input,data.inputNote],[tool?"Tool result":"Output",data.output,data.outputNote]] as const;
    outlet.replaceChildren();
    for(const [label,value,note] of fields){
      const title=document.createElement("h5");title.textContent=label;outlet.append(title);
      if(note){const help=document.createElement("p");help.textContent=note;outlet.append(help);}
      if(value!==null){const text=document.createElement("pre");text.tabIndex=0;text.setAttribute("aria-label","Recorded "+label.toLowerCase());text.textContent=value;outlet.append(text);}
    }
  }catch{
    if(!active())return;
    pending.textContent="The saved exchange could not be read.";
    const retry=document.createElement("button");retry.type="button";retry.className="quiet";retry.textContent="Retry local read";
    retry.addEventListener("click",()=>{details.querySelector("summary")?.focus();void readJourneyExchange(details);},{once:true});outlet.append(retry);
  }
}
document.addEventListener("toggle",event=>{
  const details=event.target;
  if(details instanceof HTMLDetailsElement && details.hasAttribute("data-trace-exchange"))void readJourneyExchange(details);
},true);
