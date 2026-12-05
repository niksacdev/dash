"use strict";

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
  modelSelections[mode]={...emptySelection(),kind:"agents",lanes:[ids[0] ?? null,ids[1] ?? null]};
}
function runAgentCatalogPath(mode:UiMode) {return runLibraryPath(mode).replace(/^graders/,"agents");}
function runAgentCatalogMode(hash=visibleHash):UiMode|null {
  const [page,mode,key]=hash.slice(1).split("?")[0].split("/");
  return page==="agents" && isRunMode(mode) && key?mode:null;
}
function agentFamilies(search="") {
  const families=new Map<string,UiModel[]>();
  for(const agent of state.agentEndpoints ?? []){
    const f=agent.flow;
    if(search && ![agent.model,agent.endpoint,agent.revision,f?.name,f?.description,f?.label,f?.versionDescription]
      .some(term=>term?.toLowerCase().includes(search)))continue;
    const key=JSON.stringify(f?[f.endpoint,f.id]:[agent.endpoint,agent.id]);
    const family=families.get(key);
    if(family)family.push(agent);else families.set(key,[agent]);
  }
  return [...families.values()].map(family=>family.sort((a,b)=>Number(!!b.flow?.current)-Number(!!a.flow?.current)));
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
    const details=[v?.current?"Current version":"",v?.digest.slice(0,8),problem || "Ready",!problem && (agent.toolEvents?"Tool trace supported":"Final answer only")].filter(Boolean).join(" · ");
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
  return '<section class="agent-family" aria-label="'+esc(name)+'"><div class="agent-family-heading"><h3>'+esc(name)+'</h3>'+refresh+reconnect+'</div>'+
    (f?.description?'<p>'+esc(f.description)+'</p>':'')+(catalog && endpoint?'<small>'+esc(endpoint)+'</small>':'')+
    '<div class="agent-version-list">'+rows+'</div></section>';
}
function agentCatalogPage() {
  const mode=runAgentCatalogMode(), valid=mode && "#"+runAgentCatalogPath(mode)===visibleHash.split("?")[0];
  if(mode && !valid)return heading("Workspace","Agents","This run setup is no longer available.")+link("Open the agents catalogue","agents","link");
  const families=agentFamilies();
  const target=mode==="dataset"?"Dataset run":"Quick compare";
  return heading("Workspace","Agents","Evaluate an owner-deployed agent on your cases. Select one version for a baseline or two to compare.")+
    (valid?'<p>'+link("← Return to "+target,modeRoute(mode),"link")+'</p><p>Use your selected versions to replace the candidates in this draft. Return to keep the current lanes.</p>':'')+
    '<div data-agent-catalog>'+families.map(family=>agentFamilyView(family,mode,true)).join("")+
    (families.length?'<div class="agent-launch-actions"><span data-agent-count role="status"></span>'+
      (valid?'<button type="button" data-agent-attach="'+mode+'">Use in '+target+'</button>':
        '<button type="button" data-agent-launch="quick">Quick compare</button><button type="button" data-agent-launch="dataset">Dataset run</button>')+
      '</div>':'<p class="card">Connect your agent’s inference endpoint to see its available versions.</p>')+'</div>'+agentConnections(false);
}
function syncAgentCatalog() {
  const catalog=document.querySelector<HTMLElement>("[data-agent-catalog]");if(!catalog)return;
  const count=catalog.querySelectorAll("input[data-agent-version]:checked:not(:disabled)").length;
  const status=catalog.querySelector("[data-agent-count]");
  if(status)status.textContent=count+" of 2 selected"+(!count?" · Choose a version to continue.":"");
  for(const button of catalog.querySelectorAll<HTMLButtonElement>("[data-agent-launch],[data-agent-attach]"))button.disabled=count<1 || count>2;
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
    if(!ids.length || ids.length>2)return;
    if(isRunMode(attach)){
      if(currentDraftMode()!==attach || "#"+runAgentCatalogPath(attach)!==visibleHash)return;
      selectAgentVersions(attach,ids);
      if(attach==="quick")rememberQuickLineup(true);else rememberDatasetSetup();
      location.hash=modeRoute(attach);
    }else if(isRunMode(launch)){
      try{await startFreshRun(launch,"new",ids);}catch(error){inlineError(button.closest<HTMLElement>("[data-agent-catalog]") ?? button,error);}
    }
    return;
  }
  const agent=state.agentEndpoints?.find(a=>a.id===(button.dataset.agentRefresh ?? button.dataset.agentReconnect));
  if(!agent)return;
  if(button.hasAttribute("data-agent-reconnect")){
    const input=document.querySelector<HTMLInputElement>("#agent-endpoint-form [name=baseUrl]");
    if(input){const details=input.closest("details");if(details)details.open=true;input.value=agent.flow?.endpoint ?? agent.endpoint ?? "";input.form?.querySelector<HTMLInputElement>("[name=key]")?.focus();}
    return;
  }
  const visit=currentVisit(),host=button.closest("section") ?? button;
  button.disabled=true;
  try{
    if(!api.refreshAgentVersions || !agent.flow)throw Error("Reopen the updated DASH desktop to refresh this deployment.");
    const current=await api.refreshAgentVersions(agent.flow.endpoint);
    if(!visit())return;
    await render();
    if(!visit())return;
    message(current?"Agent versions refreshed.":"This agent has no versions available. Earlier runs remain in Run history.");
  }catch(error){if(visit())inlineError(host,error);}finally{button.disabled=false;}
});
function agentConnections(showConnections=true) {
  if (!Array.isArray(state.agentEndpoints)) return "";
  const connections=(showConnections?state.agentEndpoints:[]).map(agent=>'<li><strong>'+esc(agent.model)+'</strong> · '+esc(agent.endpoint)+
    (agent.revision?' · Deployment revision '+esc(agent.revision):'')+
    ' · '+(agent.needsKey?'Enter the session key to reconnect':agent.toolEvents?'Tool events supported':'Final answers only')+'</li>').join("");
  return '<details class="card spacer"><summary>Connect an external agent</summary>'+
    (connections?'<ul>'+connections+'</ul>':'')+
    '<form id="agent-endpoint-form" class="spacer"><label class="field"><span>Hermes profile URL</span>'+
    '<input required type="url" name="baseUrl" maxlength="1000" placeholder="http://127.0.0.1:8642/v1" aria-describedby="agent-profile-url"></label>'+
    '<p class="wf-hint" id="agent-profile-url">Enter the root URL for a versioned deployment or an individual Hermes profile. Use HTTPS or a loopback address.</p>'+
    '<div class="cols"><label class="field"><span>Revision label for an unversioned profile (optional)</span><input name="revision" maxlength="120" placeholder="Build or release label"></label>'+
    '<label class="field"><span>Profile key for this session</span><input type="password" name="key" autocomplete="off"></label></div>'+
    '<p class="wf-hint">Discovery reads the profile identity and capabilities. Starting an evaluation sends its public cases to the agent, which can use the tools its owner enabled.</p>'+
    '<button type="submit">Discover and connect</button></form></details>';
}
function isAgentLane(model:UiModel|undefined) {return model?.provider==="hermes";}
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
  if(!receipt)return "";
  const coverage={complete:"All reported tool events received",partial:"Partial tool trace",unavailable:"Tool trace unavailable"}[receipt.traceCoverage];
  const events=receipt.actions.map(action=>'<li><strong>'+esc(action.tool)+'</strong> · '+esc(action.phase)+
    (isNumber(action.durationMs)?' · '+esc(action.durationMs)+' ms':'')+'</li>').join("");
  return '<section class="card spacer"><h3>Agent trace · Hermes</h3>'+
    (deployment?'<p><strong>'+esc(candidateName(deployment))+'</strong> · '+(deployment.revision?'Deployment revision '+esc(deployment.revision)+' (owner supplied)':'Deployment revision unreported')+'</p>':'')+
    '<p>'+esc(coverage)+' · '+esc(receipt.status)+'</p>'+
    (receipt.servedRevision?'<p>Served revision <code>'+esc(receipt.servedRevision)+'</code></p>':'')+
    (receipt.remoteRunId?'<p>Hermes run <code>'+esc(receipt.remoteRunId)+'</code></p>':'')+
    '<p>Case session <code>'+esc(receipt.sessionKey)+'</code></p>'+
    (receipt.runtime?'<p>Served by '+esc([receipt.runtime.provider,receipt.runtime.model].filter(Boolean).join(" · "))+'</p>':'<p>Hermes did not report the serving model for this case. Judge independence from that model is unverified.</p>')+
    (events?'<ol>'+events+'</ol>':receipt.traceCoverage==="complete"?'<p>Hermes reported no tool calls for this case.</p>':'')+'</section>';
}

document.addEventListener("submit",async event=>{
  if(!(event.target instanceof HTMLFormElement) || event.target.id!=="agent-endpoint-form")return;
  event.preventDefault();
  const form=event.target,button=form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if(!button || button.disabled || form.hasAttribute("data-nav-saved"))return;
  const request={baseUrl:formText(form,"baseUrl"),revision:formText(form,"revision"),key:formText(form,"key")};
  const stillHere=currentVisit(),unlock=lockNavigationWrite(form);
  form.querySelector(":scope > [data-action-error]")?.remove();
  try{
    try{
      if(typeof api.connectAgent!=="function")throw Error("Quit and reopen the updated DASH app to connect an external agent.");
      await api.connectAgent(request);
    }finally{unlock();}
    consumeSavedForm(form);
    if(stillHere()){const mode=currentDraftMode();if(mode)modelSelections[mode].kind="agents";await render();message("Agent profile connected. Select it in the run roster.");}
  }catch(error){inlineError(form,error);}
});
