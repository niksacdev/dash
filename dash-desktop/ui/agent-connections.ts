"use strict";

const agentProviderInfo={
  pi:{name:"Pi",sample:"http://127.0.0.1:18654/v1"},
  hermes:{name:"Hermes",sample:"http://127.0.0.1:18652/v1"},
} as const;
function isAgentProvider(value:unknown):value is UiAgentProvider {return typeof value==="string" && Object.hasOwn(agentProviderInfo,value);}
function agentProviderName(value:string|undefined) {return isAgentProvider(value)?agentProviderInfo[value].name:"Agent host";}
function agentIdProvider(id:string):UiAgentProvider|undefined {
  const separator=id.indexOf("/"),provider=id.slice(0,separator);
  return separator>0 && separator<id.length-1 && isAgentProvider(provider)?provider:undefined;
}
function isAgentId(id:string) {return agentIdProvider(id)!==undefined;}
function qualifiedAgentName(name:string,provider:string|undefined) {return isAgentProvider(provider)?agentProviderName(provider)+" · "+name:name;}
function agentUnavailable(agent:UiModel) {
  if(agent.flow?.available===false)return "No longer served by this endpoint";
  return agent.needsKey ? "Reconnect with the profile key" : "";
}
function candidateName(model:UiModel|undefined,fallback="") {
  if(!model)return fallback;
  if(model.flow)return [model.flow.name,model.flow.label,model.flow.digest.slice(0,8)].join(" · ");
  return isAgentLane(model)?[model.model,model.revision].filter(Boolean).join(" · "):displayModel(model.model);
}
function selectAgentVersions(mode:UiMode,ids:string[]) {
  modelSelections[mode]={...emptySelection(),lanes:[ids[0] ?? null,ids[1] ?? null]};
}
function runAgentCatalogPath(mode:UiMode) {return runLibraryPath(mode).replace(/^graders/,"agents");}
function runAgentCatalogMode(hash=visibleHash):UiMode|null {
  return hash.startsWith("#agents/")?entryFromHash(hash)?.mode ?? null:null;
}
function agentFamilies(search="") {
  const families=new Map<string,UiModel[]>();
  for(const agent of state.agentEndpoints ?? []){
    const f=agent.flow;
    if(search && ![agentProviderName(agent.provider),agent.model,agent.endpoint,agent.revision,f?.name,f?.description,f?.label,f?.versionDescription]
      .some(term=>term?.toLowerCase().includes(search)))continue;
    const key=JSON.stringify(f?[agent.provider,f.endpoint,f.id]:[agent.provider,agent.endpoint,agent.id]);
    const family=families.get(key);
    if(family)family.push(agent);else families.set(key,[agent]);
  }
  return [...families.values()].map(family=>family.sort((a,b)=>
    Number(!agentUnavailable(b))-Number(!agentUnavailable(a)) ||
    Number(b.flow?.available!==false)-Number(a.flow?.available!==false) ||
    Number(!!b.flow?.current)-Number(!!a.flow?.current)));
}
// Keep lane order and unchecked choices through a same-page refresh. A new visit starts from the run’s saved pins.
let catalogSelection:{current:()=>boolean;ids:string[]}|undefined;
function catalogVersions(mode:UiMode|null) {
  if(!catalogSelection?.current())catalogSelection={current:currentVisit(),ids:mode?selectedAgentLanes(mode).map(agent=>agent.id):[]};
  return catalogSelection.ids;
}
function agentFamilyView(family:UiModel[],mode:UiMode|null,catalog:boolean) {
  const representative=family[0];if(!representative)return "";
  const f=representative.flow,name=f?.name ?? representative.model;
  const endpoint=f?.endpoint ?? representative.endpoint;
  const rows=family.map(agent=>{
    const v=agent.flow,id=esc(agent.id),problem=agentUnavailable(agent) || (mode?visualLaneIssue(workflows[mode],agent):"");
    const selected=catalog?catalogVersions(mode).includes(agent.id):!!mode && selectedModels(mode).includes(agent.id);
    const label=v?.label || agent.revision || agent.model;
    const details=[agentProviderName(agent.provider),v?.current?"Current version":"",v?.digest.slice(0,8),problem || "Ready",!problem && (agent.toolEvents?"Tool trace supported":"Final answer only")].filter(Boolean).join(" · ");
    const content='<span><b>'+esc(label)+'</b><small>'+esc(details)+'</small>'+
      (catalog && v?.versionDescription?'<small>'+esc(v.versionDescription)+'</small>':'')+'</span>';
    if(catalog)return '<label class="agent-version"><input type="checkbox" data-agent-version="'+id+'" '+(selected?'checked ':'')+
      (problem?'disabled ':'')+'>'+content+'</label>';
    return '<button type="button" class="roster-model agent-version" data-model="'+id+'" aria-pressed="'+selected+'" '+
      (!selected && (problem || (mode && selectedModels(mode).length===2))?'disabled ':'')+'>'+content+'<i aria-hidden="true">'+(selected?'✓':'+')+'</i></button>';
  }).join("");
  const refresh=f && catalog ? '<button class="quiet" type="button" data-agent-refresh="'+esc(representative.id)+'">Refresh versions</button>' : "";
  const available=family.filter(a=>a.flow?.available!==false);
  const reconnect=catalog && (available.length?available:family).some(a=>a.needsKey) ? '<button class="quiet" type="button" data-agent-reconnect="'+esc(representative.id)+'">Reconnect</button>' : "";
  return '<section class="agent-family" aria-label="'+esc(qualifiedAgentName(name,representative.provider))+'"><div class="agent-family-heading"><h3>'+esc(qualifiedAgentName(name,representative.provider))+'</h3>'+refresh+reconnect+'</div>'+
    (f?.description?'<p>'+esc(f.description)+'</p>':'')+(catalog && endpoint?'<small>'+esc(endpoint)+'</small>':'')+
    '<div class="agent-version-list">'+rows+'</div></section>';
}
function agentCatalogPage(bench=false) {
  const mode=runAgentCatalogMode(), valid=mode && "#"+runAgentCatalogPath(mode)===visibleHash.split("?")[0];
  if(mode && !valid)return heading("Workspace","Agents","This run setup is no longer available.")+link("Open the agents catalogue","agents","link");
  if(mode && activeScopes[mode]==="models")return heading("Workspace","Agent EvalBench","Choose an agent version in Agent EvalBench.")+
    link("Open Agent EvalBench","eval-agent","link")+' '+link("Return to "+modeName(mode),modeRoute(mode),"link");
  if(mode && activeScopes[mode]==="legacy-mixed")return heading("Agent EvalBench","Original comparison","This historical run keeps its original model and agent.")+link("Return to the evaluation",modeRoute(mode),"link");
  const families=agentFamilies();
  const target=mode?entryName(mode,activeScopes[mode]):"Agent EvalBench";
  const title=bench?heading("Workbench","Agent EvalBench","Evaluate a deployed agent on one case or a dataset. Select one agent for a baseline or compare two agents across providers on the same task."):
    heading("Workspace","Agents","Connect owner-deployed agents. Compare two agents across providers or compare versions of the same agent.");
  return title+
    (valid?'<p>'+link("← Return to "+target,modeRoute(mode),"link")+'</p><p>Use your selected versions to replace the candidates in this draft. Return to keep the current lanes.</p>':'')+
    '<div data-agent-catalog="'+(bench?'bench':'catalog')+'">'+(!families.length?'<p class="card">Connect an agent to discover its versions. You can also prepare a case before choosing an agent.</p>':'')+families.map(family=>agentFamilyView(family,mode,true)).join("")+
    (families.length || bench?'<div class="agent-launch-actions"><span data-agent-count role="status"></span>'+
      (valid?'<button type="button" data-agent-attach="'+mode+'">Use in '+target+'</button>':
        '<button type="button" data-agent-launch="quick">'+(bench?'Single case':'Agent EvalBench · Single case')+'</button><button type="button" data-agent-launch="dataset">'+(bench?'Dataset':'Agent EvalBench · Dataset')+'</button>')+
      '</div>':'')+'</div>'+agentConnections(false)+(bench?'<p>'+link("View agent evaluation history →","history/agents","link")+'</p>':'');
}
function syncAgentCatalog() {
  const catalog=document.querySelector<HTMLElement>("[data-agent-catalog]");if(!catalog)return;
  const count=catalog.querySelectorAll("input[data-agent-version]:checked:not(:disabled)").length;
  const status=catalog.querySelector("[data-agent-count]");
  if(status)status.textContent=count+" of 2 selected"+(!count?(catalog.dataset.agentCatalog==="bench"?" · You can choose an agent after preparing the case.":" · Choose a version to continue."):"");
  for(const button of catalog.querySelectorAll<HTMLButtonElement>("[data-agent-launch],[data-agent-attach]"))button.disabled=(count<1 && catalog.dataset.agentCatalog!=="bench") || count>2;
}
document.addEventListener("change",event=>{
  const input=event.target;
  if(!(input instanceof HTMLInputElement) || !input.hasAttribute("data-agent-version"))return;
  const catalog=input.closest("[data-agent-catalog]");if(!catalog)return;
  if(catalog.querySelectorAll("input[data-agent-version]:checked:not(:disabled)").length>2){
    input.checked=false;message("Remove a selected version before choosing another.");
  }
  const ids=catalogVersions(runAgentCatalogMode()),id=input.dataset.agentVersion;
  if(id){
    const index=ids.indexOf(id);
    if(input.checked && index<0)ids.push(id);
    else if(!input.checked && index>=0)ids.splice(index,1);
  }
  syncAgentCatalog();
});
document.addEventListener("click",async event=>{
  const button=event.target instanceof Element?event.target.closest<HTMLButtonElement>("[data-agent-launch],[data-agent-attach],[data-agent-refresh],[data-agent-reconnect]"):null;
  if(!button || button.disabled)return;
  const attach=button.dataset.agentAttach,launch=button.dataset.agentLaunch;
  if(isRunMode(attach) || isRunMode(launch)){
    const ids=catalogVersions(runAgentCatalogMode()).filter(id=>state.agentEndpoints?.some(agent=>agent.id===id && !agentUnavailable(agent)));
    if((!ids.length && button.closest<HTMLElement>("[data-agent-catalog]")?.dataset.agentCatalog!=="bench") || ids.length>2)return;
    if(isRunMode(attach)){
      if(currentDraftMode()!==attach || "#"+runAgentCatalogPath(attach)!==visibleHash)return;
      selectAgentVersions(attach,ids);
      if(attach==="quick")rememberQuickLineup(true);else rememberDatasetSetup();
      location.hash=modeRoute(attach);
    }else if(isRunMode(launch)){
      try{await startFreshRun(launch,"new",ids,"agents");}catch(error){inlineError(button.closest<HTMLElement>("[data-agent-catalog]") ?? button,error);}
    }
    return;
  }
  const agent=state.agentEndpoints?.find(a=>a.id===(button.dataset.agentRefresh ?? button.dataset.agentReconnect));
  if(!agent)return;
  if(button.hasAttribute("data-agent-reconnect")){
    const input=document.querySelector<HTMLInputElement>("#agent-endpoint-form [name=baseUrl]");
    if(input?.form && isAgentProvider(agent.provider)){
      const details=input.closest("details");if(details)details.open=true;
      setConnectionProvider(input.form,agent.provider,agent.flow?.endpoint ?? agent.endpoint ?? "");
      input.form.querySelector<HTMLInputElement>("[name=key]")?.focus();
    }
    return;
  }
  const visit=currentVisit(),host=button.closest("section") ?? button;
  button.disabled=true;
  try{
    if(!api.refreshAgentVersions || !agent.flow)throw Error("Reopen the updated DASH desktop to refresh this deployment.");
    if(!isAgentProvider(agent.provider))throw Error("This provider is unavailable in this version of DASH.");
    const current=await api.refreshAgentVersions(state.agentProviders?{provider:agent.provider,baseUrl:agent.flow.endpoint}:agent.flow.endpoint);
    if(!visit())return;
    await render();
    if(!visit())return;
    message(current?"Agent versions refreshed.":"This agent has no versions available. Earlier runs remain in Run history.");
  }catch(error){if(visit())inlineError(host,error);}finally{button.disabled=false;}
});
function agentConnections(showConnections=true) {
  if (!Array.isArray(state.agentEndpoints)) return "";
  const connections=(showConnections?state.agentEndpoints:[]).map(agent=>'<li><strong>'+esc(agent.model)+'</strong> · '+esc(agentProviderName(agent.provider))+' · '+esc(agent.endpoint)+
    (agent.revision?' · Deployment revision '+esc(agent.revision):'')+
    ' · '+(agent.needsKey?'Enter the session key to reconnect':agent.toolEvents?'Tool events supported':'Final answers only')+'</li>').join("");
  const supported=state.agentProviders?[...new Set(state.agentProviders.filter(isAgentProvider))]:["hermes" as const];
  const selected=supported.includes("pi")?"pi":supported[0];
  if(!selected)return '<p class="wf-hint">This workbench has no compatible agent provider. Quit and reopen the updated DASH app.</p>';
  const options=(state.agentProviders?supported:["pi","hermes"] as const).map(provider=>'<option value="'+provider+'" '+
    (supported.includes(provider)?selected===provider?"selected":"":"disabled")+'>'+esc(agentProviderName(provider))+'</option>').join("");
  return '<details class="card spacer"><summary>Connect an external agent</summary>'+
    (connections?'<ul>'+connections+'</ul>':'')+
    '<form id="agent-endpoint-form" class="spacer"><div class="cols"><label class="field"><span>Agent provider</span>'+
    '<select name="provider" aria-describedby="agent-profile-url">'+options+'</select></label>'+
    '<label class="field"><span>Agent endpoint URL</span><input required type="url" name="baseUrl" maxlength="1000" value="'+esc(agentProviderInfo[selected].sample)+'" aria-describedby="agent-profile-url"></label></div>'+
    '<p class="wf-hint" id="agent-profile-url">Use the local sample address or enter the HTTPS URL for your agent deployment.</p>'+
    (!state.agentProviders?'<p class="wf-hint">Fully quit and reopen the updated DASH app to connect a Pi agent.</p>':'')+
    '<div class="cols"><label class="field"><span>Revision label for an unversioned profile (optional)</span><input name="revision" maxlength="120" placeholder="Build or release label"></label>'+
    '<label class="field"><span>Profile key for this session</span><input type="password" name="key" autocomplete="off"></label></div>'+
    '<p class="wf-hint">Discovery reads the profile identity and capabilities. Starting an evaluation sends its public cases to the agent, which can use the tools its owner enabled.</p>'+
    '<button type="submit">Discover and connect</button></form></details>';
}
function setConnectionProvider(form:HTMLFormElement,provider:UiAgentProvider,url:string=agentProviderInfo[provider].sample){
  const chooser=form.elements.namedItem("provider"),address=form.elements.namedItem("baseUrl");
  const key=form.elements.namedItem("key"),revision=form.elements.namedItem("revision");
  if(chooser instanceof HTMLSelectElement)chooser.value=provider;
  if(address instanceof HTMLInputElement)address.value=url;
  if(key instanceof HTMLInputElement)key.value="";
  if(revision instanceof HTMLInputElement)revision.value="";
}
document.addEventListener("change",event=>{
  const field=event.target;
  if(field instanceof HTMLSelectElement && field.form?.id==="agent-endpoint-form" && field.name==="provider" && isAgentProvider(field.value))
    setConnectionProvider(field.form,field.value);
  if(field instanceof HTMLInputElement && field.form?.id==="agent-endpoint-form" && field.name==="baseUrl"){
    const key=field.form.elements.namedItem("key");
    if(key instanceof HTMLInputElement && key.value){
      key.value="";
      message("Endpoint changed. Enter the key for this address.");
    }
  }
});
function isAgentLane(model:Pick<UiModel,"provider">|undefined) {return isAgentProvider(model?.provider);}
function selectedAgentLanes(mode:UiMode) {
  return selectedModels(mode).map(id=>state.agentEndpoints?.find(agent=>agent.id===id)).filter((agent):agent is UiModel=>!!agent);
}
function hasAgentTraceLanes(mode:UiMode) {
  const selected=selectedModels(mode);
  return selected.length>0 && selected.every(id=>state.agentEndpoints?.some(agent=>agent.id===id && agent.toolEvents && !agentUnavailable(agent)));
}
function agentTraceIssue(mode:UiMode,grader:UiGrader) {
  const needsTrace=grader.type==="trajectory" || grader.requiredEvidence?.includes("trajectory");
  return needsTrace && !hasAgentTraceLanes(mode)?"This grader needs recorded agent actions. Select an agent that reports tool events in every lane.":"";
}
function singleQuickAgent() {return selectedModels().length===1 && selectedAgentLanes("quick").length===1;}
function quickReadyLabel() {return singleQuickAgent()?"Ready to evaluate the agent’s answer.":"Ready to evaluate both answers.";}

function agentTracePanel(receipt:UiAgentReceipt|undefined, deployment:UiModel|undefined) {
  if(!receipt)return '<section class="agent-trace"><h3>Tool activity</h3><p>No agent receipt was recorded for this attempt.</p></section>';
  return recordedAgentTrace(receipt,deployment);
}

document.addEventListener("submit",async event=>{
  if(!(event.target instanceof HTMLFormElement) || event.target.id!=="agent-endpoint-form")return;
  event.preventDefault();
  const form=event.target,button=form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if(!button || button.disabled || form.hasAttribute("data-nav-saved"))return;
  const provider=formText(form,"provider");
  if(!isAgentProvider(provider) || (state.agentProviders?!state.agentProviders.includes(provider):provider!=="hermes")){
    inlineError(form,Error("Quit and reopen the updated DASH app to connect this agent provider."));return;
  }
  const request={...(state.agentProviders && {provider}),baseUrl:formText(form,"baseUrl"),revision:formText(form,"revision"),key:formText(form,"key")};
  const stillHere=currentVisit(),unlock=lockNavigationWrite(form);
  form.querySelector(":scope > [data-action-error]")?.remove();
  try{
    try{
      if(typeof api.connectAgent!=="function")throw Error("Quit and reopen the updated DASH app to connect an external agent.");
      await api.connectAgent(request);
    }finally{unlock();}
    consumeSavedForm(form);
    if(stillHere()){await render();message("Agent profile connected. Select it in the run roster.");}
  }catch(error){inlineError(form,error);}
});
