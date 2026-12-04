"use strict";

function agentConnections() {
  if (!Array.isArray(state.agentEndpoints)) return "";
  const connections=state.agentEndpoints.map(agent=>'<li><strong>'+esc(agent.model)+'</strong> · '+esc(agent.endpoint)+
    (agent.revision?' · Deployment revision '+esc(agent.revision):'')+
    ' · '+(agent.needsKey?'Enter the session key to reconnect':agent.toolEvents?'Tool events supported':'Final answers only')+'</li>').join("");
  return '<details class="card spacer"><summary>Connect an external agent</summary>'+
    (connections?'<ul>'+connections+'</ul>':'')+
    '<form id="agent-endpoint-form" class="spacer"><label class="field"><span>Hermes profile URL</span>'+
    '<input required type="url" name="baseUrl" maxlength="1000" placeholder="http://127.0.0.1:8642/v1" aria-describedby="agent-profile-url"></label>'+
    '<p class="wf-hint" id="agent-profile-url">Use the profile’s HTTPS endpoint or a loopback address. Connect each deployed profile you want to test.</p>'+
    '<div class="cols"><label class="field"><span>Deployment revision (optional)</span><input name="revision" maxlength="120" placeholder="Build or release label"></label>'+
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
  return selected.length>0 && selected.every(id=>state.agentEndpoints?.some(agent=>agent.id===id && agent.toolEvents && !agent.needsKey));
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
    (deployment?'<p><strong>'+esc(deployment.model)+'</strong> · '+(deployment.revision?'Deployment revision '+esc(deployment.revision)+' (owner supplied)':'Deployment revision unreported')+'</p>':'')+
    '<p>'+esc(coverage)+' · '+esc(receipt.status)+'</p>'+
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
    if(stillHere()){await render();message("Agent profile connected. Select it in the run roster.");}
  }catch(error){inlineError(form,error);}
});
