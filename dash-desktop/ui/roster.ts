"use strict";
const gridSections=["Local","Frontier Labs","Fine-tuned","Hosted"];
interface UiModelSelection {lanes:(string|null)[];requestedLane:number|null;search:string}
const emptySelection = ():UiModelSelection => ({ lanes: [null, null], requestedLane: null, search: "" });
const modelSelections = { quick: emptySelection(), dataset: emptySelection() };
const selectedModels = (mode:UiMode = "quick") => modelSelections[mode].lanes.filter((id): id is string => id!==null);
function resetModelSelection(mode:UiMode) {
  modelSelections[mode] = emptySelection();
}
const rosterModels=()=>[...models(),...(state.endpoints||[]),...(state.agentEndpoints||[])];
const modelSection=(c:UiModel)=>isAgentLane(c)?"Agents":c.section || "Local";
function rosterMark(c:UiModel){
  const f=isAgentLane(c)?null:modelFamily(c.model);
  return '<span class="model-logo">'+(f?'<img alt="" src="assets/model-logos/'+f+'.svg">':svg("candidate-i"))+'</span>';
}
function modelCapacityNote(c:UiModel) {
  const active=isNumber(c.contextTokens) && c.contextTokens>0 ? c.contextTokens : null;
  const max=isNumber(c.maxContextTokens) && c.maxContextTokens>0 ? c.maxContextTokens : null;
  const output=isNumber(c.maxOutputTokens) && c.maxOutputTokens>0 ? c.maxOutputTokens : null;
  return [active ? active.toLocaleString()+" active context" : "Active context unreported",
    max && max!==active ? max.toLocaleString()+" model maximum" : "", output ? output.toLocaleString()+" max output" : ""].filter(Boolean).join(" · ");
}
function capacityIssue(c:UiModel, approved:UiApproved|null) {
  if (isAgentLane(c) && (approved?.inputCap || approved?.outputCap)) return agentProviderName(c.provider)+" manages this agent’s token limits. Revise the approved limits or choose a model.";
  if (approved?.inputCap && (c.provider!=="lmstudio" || c.loaded!==true))
    return "This strict input limit requires a loaded LM Studio model. Choose one or revise the input limit.";
  if (approved?.outputCap && c.maxOutputTokens && approved.outputCap>c.maxOutputTokens)
    return "Requested output exceeds the model’s "+c.maxOutputTokens.toLocaleString()+"-token output ceiling. Lower the limit or choose another model.";
  const limit=c.contextTokens || c.maxContextTokens;
  return approved?.outputCap && limit && approved.outputCap>=limit
    ? "Output limit leaves no room for the prompt. Lower the approved output limit or choose another model." : "";
}
const budgetPreviews:{promptId:string|null;lanes:Map<string,UiLaneBudget>;timer?:number;refreshing:boolean}={promptId:null, lanes:new Map(), timer:undefined, refreshing:false};
function clearBudgetPreviews() {
  clearTimeout(budgetPreviews.timer);
  budgetPreviews.promptId=null;
  budgetPreviews.lanes.clear();
}
function currentBudgetPreview(id:string) {
  return workflows.quick.approved?.id===budgetPreviews.promptId ? budgetPreviews.lanes.get(id) : null;
}
function laneBudgetState(model:UiModel, approved:UiApproved|null):UiLaneBudget {
  const preview=currentBudgetPreview(model.id);
  const localIssue=capacityIssue(model,approved);
  if (localIssue) return {...preview,status:"blocked",message:preview?.status==="blocked" ? preview.message : localIssue};
  if (preview) return preview;
  return {status:typeof api.previewQuickBudget==="function" ? "pending" : "unverified"};
}
function laneBudgetText(budget:UiLaneBudget,model:UiModel) {
  if (budget.status==="not-applicable")return esc(budget.message);
  if (budget.status==="pending") return "Checking token allocation…";
  const input=isNumber(budget.inputTokens) ? budget.inputTokens.toLocaleString()+" input tokens" : "Input count unavailable";
  const output=isNumber(budget.outputReserve) ? budget.outputReserve.toLocaleString()+" output reserved" : "Output allocation unavailable";
  const context=isNumber(budget.contextTokens) && budget.contextTokens!==model.contextTokens ? budget.contextTokens.toLocaleString()+" active context" : "";
  if (budget.status==="blocked")
    return '<strong>Token check blocked</strong>'+esc(budget.message || "This prompt cannot run within the current limits.")+
      (isNumber(budget.inputTokens)?'<small>'+esc(input)+'</small>':'')+
      '<button type="button" class="link" data-qc-revise>Revise approved prompt →</button>';
  const prefix=budget.status==="verified"?"Verified · ":"";
  return esc(prefix+[input,output,context].filter(Boolean).join(" · "));
}
function laneBudgetMarkup(model:UiModel, approved:UiApproved|null) {
  if(model.provider==="d1-omni" && workflows.quick.visualEvidence?.length)return "<small>Eight native decisions · no generation or sampling budget.</small>";
  if(workflows.quick.visualEvidence?.length)return '<small>Image token count is available when reported by the runtime after inference.</small>';
  const budget=laneBudgetState(model, approved);
  return '<div class="qc-lane-budget" data-qc-budget="'+esc(model.id)+'" data-budget-status="'+esc(budget.status)+'" aria-live="polite">'+quickBudgetContent(budget,model)+'</div>';
}
function quickBudgetContent(budget:UiLaneBudget,model:UiModel) {
  if(budget.status==="blocked")return laneBudgetText(budget,model);
  if(isAgentLane(model))return "Agent-managed inference settings";
  return '<details><summary>Token limits</summary><small>'+esc(modelCapacityNote(model))+'</small>'+laneBudgetText(budget,model)+'</details>';
}
function paintBudgetPreviews() {
  if (trail()[0]!=="compare" || !document.querySelector("#quick-models")) return;
  const roster=rosterModels();
  for (const node of document.querySelectorAll<HTMLElement>("[data-qc-budget]")) {
    const model=roster.find(c=>c.id===node.dataset.qcBudget);
    if (!model) continue;
    const budget=laneBudgetState(model,workflows.quick.approved);
    const text=quickBudgetContent(budget,model);
    if (node.dataset.budgetStatus!==budget.status || (!node.querySelector("details")?.open && node.innerHTML!==text)) {
      const open=node.querySelector("details")?.open;
      node.dataset.budgetStatus=budget.status;
      node.innerHTML=text;
      const details=node.querySelector("details");
      if(details && open)details.open=true;
    }
  }
  updateQuickGradingControls();
}
function scheduleBudgetPreview() {
  clearTimeout(budgetPreviews.timer);
  const approved=workflows.quick.approved;
  if (workflows.quick.visualEvidence?.length || trail()[0]!=="compare" || !approved || !document.querySelector("#quick-models")) {
    clearBudgetPreviews(); return;
  }
  if (typeof api.previewQuickBudget!=="function" || budgetPreviews.refreshing || workflows.quick.busy || state.active) return;
  if (budgetPreviews.promptId!==approved.id) {
    clearBudgetPreviews();
    budgetPreviews.promptId=approved.id;
  }
  const selected=selectedModels().filter(id=>!state.agentEndpoints?.some(agent=>agent.id===id));
  for (const id of budgetPreviews.lanes.keys()) if (!selected.includes(id)) budgetPreviews.lanes.delete(id);
  const missing=selected.filter(id=>!budgetPreviews.lanes.has(id));
  if (!missing.length) return;
  // Batch rapid taps; keep an in-flight result for an unchanged lane.
  budgetPreviews.timer=setTimeout(async()=>{
    if (trail()[0]!=="compare" || !document.querySelector("#quick-models") || workflows.quick.busy || state.active) return;
    const pending:UiLaneBudget={status:"pending"};
    for (const id of missing) budgetPreviews.lanes.set(id,pending);
    let rows:UiLaneBudget[]=[];
    try {
      const result=await api.previewQuickBudget(approved.id,missing);
      if (Array.isArray(result)) rows=result;
    } catch {
      // Dispatch performs its own token check if the preview service is unavailable.
    }
    if (budgetPreviews.promptId!==approved.id || workflows.quick.approved?.id!==approved.id || trail()[0]!=="compare" || !document.querySelector("#quick-models")) return;
    for (const id of missing) {
      if (budgetPreviews.lanes.get(id)!==pending || !selectedModels().includes(id)) continue;
      const row=rows.find(r=>r?.candidateId===id);
      budgetPreviews.lanes.set(id,row && ["verified","unverified","blocked","not-applicable"].includes(row.status)?row:{status:"unverified"});
    }
    paintBudgetPreviews();
  },120);
}
function quickSetupProblem():SetupProblem|null {
  if(pendingGdpvalChoice(workflows.quick))return setupProblem("Approve the selected GDPval task or return to your previous setup.","input","[data-gdpval-load]","Review the task");
  const approved=workflows.quick.approved;
  if (!approved) return setupProblem("Approve a task to start.","input","#wf-objective","Define outcome");
  if (state.active) return setupProblem("Wait for the active run to finish.");
  if (workflows.quick.busy || gradeDesignerDraft("prompt:"+approved.id).busy) return setupProblem("Wait for the current preparation to finish.");
  const visual=visualLaunchIssue(workflows.quick);if(visual)return setupProblem(visual,"input","[data-visual-editor]","Review visual evidence");
  const models=selectedModels();
  const unavailable=selectedCandidateUnavailable("quick");if(unavailable)return setupProblem(unavailable,"candidates",".model-picker","Review candidates");
  if (models.length!==2 && !singleQuickAgent()) return setupProblem(activeScopes.quick==="agents"?"Choose one or two agent versions.":models.length?"Choose a second model.":"Choose two models.","candidates",".model-picker","Choose candidates");
  const blocked=rosterModels().find(c=>models.includes(c.id) && laneBudgetState(c,approved).status==="blocked");
  if (blocked) return setupProblem("Resolve the token limit for "+displayModel(blocked.model)+" or choose another model.","candidates",".model-picker","Review candidates");
  const issue=candidateSamplingIssue("quick");
  if(issue)return setupProblem(issue,"candidates","[data-sampling-panel]","Edit inference settings");
  if(workflows.quick.repeat){
    if(state.quickRepeatVersion!==1)return setupProblem("Save your draft, quit DASH, and reopen the updated app to repeat this run.");
    const {pins,readiness}=workflows.quick.repeat;
    if(!pins || !readiness)return setupProblem("Verify the original run setup before starting.");
    for(const grader of pins.graders){
      const issue=agentTraceIssue("quick",grader) || readiness.setupIssues[grader.id] || judgeOverlap("quick",readiness.judgeCandidateConflicts,grader.id);
      if(issue)return graderProblem(grader.name+" · "+issue,"[data-repeat-customize]","Review pinned graders");
    }
    if(models.some(id=>!rosterModels().some(c=>c.id===id && !c.needsKey)))return setupProblem("Reconnect or replace the unavailable candidate.","candidates",".model-picker","Review candidates");
    return null;
  }
  return quickGradingProblem(quickGradePlan()) || scorecardProblem("quick");
}
function quickLaunchIssue(){return quickSetupProblem()?.message ?? "";}
function canStartQuick() {return !quickLaunchIssue();}
function lineSlots(mode:UiMode){
  const {lanes}=modelSelections[mode];
  const roster=rosterModels(),w=workflows[mode],subject=w.approved?.id ?? (mode==="dataset"?dataset()?.id:undefined);
  const example=subject && state.bundledPanelEvidence && Object.hasOwn(state.bundledPanelEvidence,subject);
  const sampleLanes=example?panelLineup(roster):undefined;
  return [0,1].map(i=>{
    const id=lanes[i],model=roster.find(c=>c.id===id);
    if(id && (!model || model.needsKey || model.flow?.available===false))return '<div class="grid-slot occupied"><div><small>Lane '+(i+1)+'</small><strong>'+esc(qualifiedAgentName(candidateName(model,id),model?.provider))+'</strong><small>Unavailable · reconnect or replace this candidate</small></div><button type="button" class="remove-model" '+(activeScopes[mode]==="legacy-mixed"?"disabled ":"")+'data-remove="'+esc(id)+'" aria-label="'+esc("Remove "+id)+'">×</button></div>';
    const hint=sampleLanes?i===0?(sampleLanes[0]?"Example lane · D1 Omni":"Connect the native D1 Omni panel service, or choose another compatible candidate.") :
      (sampleLanes[1]?"Example lane · LFM3 Omni 2B":"Load LFM3 Omni 2B with image input in LM Studio, or choose another compatible candidate."):"";
    return '<div class="grid-slot '+(model?'occupied':'')+'"><div><small>Lane '+(i+1)+'</small>'+
      (model?'<strong>'+esc(qualifiedAgentName(candidateName(model),model.provider))+'</strong>':'<button class="choose-slot" type="button" data-choose-slot="'+i+'">Choose a candidate <span aria-hidden="true">↗</span></button>')+(model?'<small>'+esc((isAgentLane(model)?model.flow?.endpoint ?? model.endpoint:model.endpoint) || (model.provider==="lmstudio"?"LM Studio":model.provider==="ollama"?"Ollama":model.provider))+'</small>' + (mode==="quick" ? laneBudgetMarkup(model,workflows.quick.approved) : '<small>'+esc(isAgentLane(model)?"Agent-managed inference settings":modelCapacityNote(model))+'</small>'):hint?'<small>'+esc(hint)+'</small>':'')+'</div>'+
      (model && activeScopes[mode]!=="legacy-mixed"?'<button type="button" class="remove-model" data-remove="'+esc(model.id)+'" aria-label="Remove '+esc(model.model)+'">×</button>':'')+'</div>';
  }).join("");
}
function selectedCandidateUnavailable(mode:UiMode) {
  const inventory=rosterModels(),scope=activeScopes[mode],ids=selectedModels(mode);
  if(scope==="legacy-mixed" && !workflows[mode].repeat && !workflows[mode].lineageParentId && !mountedDrafts.get(mode)?.info)
    return "Open the original mixed run or its saved draft to continue this comparison.";
  if(ids.some(id=>scope==="agents"? !isAgentId(id):scope==="models" && isAgentId(id)))
    return "This selection belongs to another workbench. Open its saved draft or start a new evaluation.";
  for(const id of selectedModels(mode)){
    const candidate=inventory.find(m=>m.id===id);
    if(!candidate)return "Reconnect or remove the unavailable candidate.";
    if(isAgentLane(candidate) && agentUnavailable(candidate))return candidateName(candidate)+" · "+agentUnavailable(candidate)+". Reconnect or replace this lane.";
    if(candidate.needsKey)return "Reconnect or remove the unavailable candidate.";
  }
  return "";
}
function rosterGroups(mode:UiMode){
  const selection=modelSelections[mode];
  const search=selection.search.trim().toLowerCase(), all=rosterModels();
  if(activeScopes[mode]==="legacy-mixed")return '<p>'+link("Open Agent EvalBench for a different lineup →","eval-agent","link")+'</p>';
  if(activeScopes[mode]==="agents"){
    const groups=agentFamilies(search);
    return '<div class="agent-roster-toolbar">'+link("Manage agents and versions →",runAgentCatalogPath(mode),"link")+'</div>'+
      (groups.length?groups.map(group=>agentFamilyView(group,mode,false)).join(""):'<p class="roster-empty">'+(search?'No matching agents.':'Connect an external agent to choose a version.')+'</p>');
  }
  const sections=gridSections;
  return sections.map(section=>{
    const group=all.filter(c=>modelSection(c)===section);
    const items=group.filter(c=>(c.model+" "+c.provider+" "+section+" "+(c.endpoint||"")).toLowerCase().includes(search));
    return '<section class="roster-group"><div class="group-name"><strong>'+esc(section)+'</strong><small>'+items.length+'</small></div><div class="roster-list">'+
      (items.length ? items.map(c=>{
        const entered=selection.lanes.includes(c.id),visualIssue=visualLaneIssue(workflows[mode],c);
        const runtime=c.endpoint?new URL(c.endpoint).host:(c.provider==="lmstudio"?"LM Studio":c.provider==="ollama"?"Ollama":c.provider);
        const status=c.needsKey?"Enter session key":c.loaded===true?"Loaded":c.loaded===false?"On disk":"";
        return '<button type="button" class="roster-model" data-model="'+esc(c.id)+'" aria-pressed="'+entered+'" '+
          ((!entered && (selectedModels(mode).length===2 || visualIssue)) || c.needsKey?'disabled':'')+' title="'+esc(c.model)+'">'+rosterMark(c)+'<span><b>'+esc(displayModel(c.model))+'</b>'+
          '<small>'+esc([runtime,status,visualIssue].filter(Boolean).join(" · "))+'</small></span><i aria-hidden="true">'+(entered?'✓':'+')+'</i></button>';
      }).join("") : '<small class="roster-empty">'+(search?"No matches":section==="Local"?"Refresh local runtimes":"No models connected")+'</small>')+'</div></section>';
  }).join("");
}
function canStartDataset() {return !datasetLaunchIssue();}
function modelPicker(mode:UiMode) {
  const selection=modelSelections[mode],available=rosterModels();
  if(mode==="quick" && activeScopes.quick==="models" && !workflows.quick.repeat)selection.lanes=selection.lanes.map(id=>id && (isAgentId(id) || available.some(c=>c.id===id && !c.needsKey))?id:null);
  const scope=activeScopes[mode],agents=scope==="agents",mixed=scope==="legacy-mixed";
  const noun=agents?"agent versions":mixed?"models and agents":"models";
  const hint=agents?"Choose one version for a baseline or two for a comparison.":mixed?"This historical comparison retains its original model and agent lanes.":mode==="quick"?"Choose two models to compare.":"Choose one or two models for the dataset.";
  return '<section class="model-picker" data-picker-mode="'+mode+'" id="'+mode+'-models"><div class="qc-launch-row">'+
    '<div class="picker-heading"><h2>'+esc(runStageName(workflows[mode],"candidates"))+'</h2><span id="pick-count" role="status">'+selectedModels(mode).length+' / 2 selected</span></div></div>'+
    '<p class="wf-hint">'+hint+(mixed?'':' Remove a candidate from its lane to replace it.')+'</p><div class="starting-grid">'+lineSlots(mode)+'</div>'+
    '<section class="compare-roster" aria-labelledby="roster-heading"><div class="picker-heading"><h2 id="roster-heading">'+(agents?"Agent versions":mixed?"Original comparison":"Model roster")+'</h2>'+(agents || mixed?'':btn("Refresh","refresh","quiet"))+'</div>'+
    (mixed?'':'<label class="field"><span>Search '+noun+'</span><input type="search" id="model-search" value="'+esc(selection.search)+'" placeholder="Find '+noun+'"></label>')+
    '<div id="roster-groups">'+rosterGroups(mode)+'</div></section>'+samplingControls(mode)+'</section>';
}
function datasetCaseCount() {
  const count=dataset()?.count ?? 0;
  return count+" "+(count===1?"case":"cases");
}
function scorecardProblem(mode:UiMode) {
  const issue=scorecardIssue(mode);
  return issue?graderProblem(issue,"[data-card-mode]","Review weights"):null;
}
function datasetSetupProblem():SetupProblem|null {
  if(pendingGdpvalChoice(workflows.dataset))return setupProblem("Approve the selected GDPval task or return to your previous setup.","input","[data-gdpval-load]","Review the task");
  if(state.active)return setupProblem("Wait for the active run to finish.");
  if(workflows.dataset.busy || gradeDesignerDraft(activeDatasetGraderScope()).busy)return setupProblem("Wait for the current preparation to finish.");
  const visual=visualLaunchIssue(workflows.dataset);
  if(visual)return setupProblem(visual,"input","[data-visual-editor]","Review visual evidence");
  const candidateIssue=selectedCandidateUnavailable("dataset") ||
    selectedAgentLanes("dataset").map(agent=>capacityIssue(agent,workflows.dataset.approved)).find(Boolean);
  if(candidateIssue)return setupProblem(candidateIssue,"candidates",".model-picker","Review candidates");
  if(!selectedModels("dataset").length)return setupProblem(activeScopes.dataset==="agents"?"Choose one or two agent versions.":"Choose one or two models.","candidates",".model-picker","Choose candidates");
  const sampling=candidateSamplingIssue("dataset");
  if(sampling)return setupProblem(sampling,"candidates","[data-sampling-panel]","Edit inference settings");
  return datasetGradingProblem() || scorecardProblem("dataset");
}
function datasetLaunchIssue(){return datasetSetupProblem()?.message ?? "";}
function runSetupControls(mode:UiMode) {
  const quick=mode==="quick";
  // The picker reconciles ordinary Quick selections with the latest runtime inventory.
  const picker=modelPicker(mode);
  const issue=runProblem(mode);
  const ready=quick?quickReadyLabel():"Ready to evaluate "+datasetCaseCount()+".";
  const w=workflows[mode];
  const review=quick && w.repeat ? repeatGradingPanel(w.repeat) : (quick?quickGradePicker():graderPicker())+launchScorecard(mode);
  return stageSurface(w,"input",visualEditor(w,true)+stageActions(w,undefined,"candidates"))+
    stageSurface(w,"candidates",picker+stageActions(w,"input","graders"),"stage-content")+
    stageSurface(w,"graders",'<div class="qc-grader-column">'+review+'</div>'+stageActions(w,"candidates","execute"),"stage-content")+
    stageSurface(w,"execute",'<h2>Review and execute</h2><div data-execution-summary>'+(currentRunStage(w)==="execute"?executionSummary(w):"")+'</div>'+
    launchTraceDisclosure(quick && !w.approved?.datasetId?"quick":"dataset")+'<div class="qc-launch">'+launchStatus(mode,issue,ready)+'<button type="submit" class="go-button" data-picker-submit="'+mode+'" aria-describedby="qc-launch-state" '+
    (issue?'disabled':'')+'>'+esc(quick?quickLaunchLabel():"Run evaluation")+' <b aria-hidden="true">→</b></button></div>'+stageActions(w,"graders"),"stage-content");
}
function setupQuick() {
  return '<form id="setup" class="compare-console qc-workbench">'+runSetupControls("quick")+'</form>'+stageSurface(workflows.quick,"candidates",endpointForm());
}
function updateGrid(picker:HTMLElement) {
  const mode = picker?.dataset.pickerMode;
  if (!picker || !isRunMode(mode)) return;
  const focus = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.model : undefined;
  $(".starting-grid",picker).innerHTML = lineSlots(mode);
  const settings=picker.querySelector("[data-sampling-panel]");
  if(settings)settings.outerHTML=samplingControls(mode);
  $("#roster-groups",picker).innerHTML = rosterGroups(mode);
  $("#pick-count",picker).textContent = selectedModels(mode).length + " / 2 selected";
  if (mode === "quick") {
    const plan=quickGradePlan();
    if(plan?.options){
      refreshQuickDefaults(plan);
      for(const host of document.querySelectorAll<HTMLElement>("[data-qc-measure]")){
        const index=Number(host.dataset.qcMeasure),row=quickGradingRows(plan.options)[index];
        if(row)host.outerHTML=quickMeasureRow(row,index,plan,plan.options);
      }
    }
    rememberQuickLineup(true);
    updateQuickGradingControls();
    scheduleBudgetPreview();
  } else {
    rememberDatasetSetup();updateDatasetGradingControls();
  }
  refreshInlineGraderChoices(mode);
  if (focus) picker.querySelector<HTMLButtonElement>('[data-model="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true});
}
function endpointForm(mode:UiMode="quick"){
  if(activeScopes[mode]==="agents")return agentConnections(false);
  const settings = state.endpoints.length ? '<label class="field"><span>Saved endpoint</span><select name="savedEndpoint">'+
    opt("","New endpoint","")+state.endpoints.map(c=>opt(c.id,c.model+" · "+c.endpoint,"")).join("")+'</select></label>' : "";
  const policy = state.scenarioCacheSupport;
  const cacheOption = policy ? '<div data-scenario-cache hidden><label><input type="checkbox" name="cacheScenarioInstructions" disabled aria-describedby="cache-policy"> Cache shared scenario instructions</label>'+
    '<p class="muted" id="cache-policy">OpenRouter sends shared dataset instructions to the Claude provider for a five-minute cache. Reads refresh its lifetime. Cache writes may cost extra. Case messages are outside this setting. '+
    '<a data-cache-guide href="'+esc(policy.guideUrl)+'">OpenRouter caching guide ↗</a></p></div>' : "";
  return '<details class="card spacer"><summary>Connect a model endpoint</summary><form id="endpoint-form" class="spacer">'+settings+'<div class="cols">'+
    '<label class="field"><span>Section</span><select name="section">'+gridSections.slice(1).map(s=>opt(s,s,"Hosted")).join("")+'</select></label>'+
    '<label class="field"><span>Model identifier</span><input name="model" required maxlength="240"></label></div>'+
    '<label class="field"><span>OpenAI-compatible API base</span><input name="baseUrl" type="url" required placeholder="https://your-server.example/v1"></label>'+
    '<label class="field"><span>API key for this session (optional)</span><input type="password" name="key" autocomplete="off"></label>'+cacheOption+
    '<button>Save endpoint</button><p class="muted">Starting a run sends its inputs to the model destinations shown on the starting line.</p></form></details>'+(activeScopes[mode]==="legacy-mixed"?agentConnections():"");
}
function updateEndpointCache(form:HTMLFormElement) {
  const policy = state.scenarioCacheSupport, control = dashElement("[name=cacheScenarioInstructions]",HTMLInputElement,form);
  if (!policy || !control) return;
  let base = "";
  try { base = new URL(formText(form,"baseUrl")).href.replace(/\/+$/, ""); } catch { /* URL still being entered. */ }
  const model = formText(form,"model").trim();
  const supported = base===policy.baseUrl && policy.models.includes(model);
  const saved = state.endpoints.find(c=>c.endpoint===base && c.model===model);
  requireElement("[data-scenario-cache]",HTMLElement,form).hidden = !supported;
  control.disabled = !supported;
  control.checked = supported && saved?.cacheScenarioInstructions===true;
}
document.addEventListener("input",e=>{
  if (!textInput(e.target)) return;
  const field = e.target, form = field.form;
  if (form?.id==="endpoint-form" && (field.name==="model" || field.name==="baseUrl")) updateEndpointCache(form);

  if (e.target.id !== "model-search") return;
  const picker = e.target.closest<HTMLElement>("[data-picker-mode]");
  const mode = picker?.dataset.pickerMode;
  if (!picker || !isRunMode(mode)) return;
  modelSelections[mode].search = e.target.value;
  $("#roster-groups",picker).innerHTML = rosterGroups(mode);
});
document.addEventListener("change",e=>{
  const field=e.target;
  if (!(field instanceof HTMLSelectElement) || field.name!=="savedEndpoint" || field.form?.id!=="endpoint-form") return;
  const form=field.form, saved=state.endpoints.find(model=>model.id===field.value);
  requireElement("[name=section]",HTMLSelectElement,form).value = saved?.section ?? "Hosted";
  requireElement("[name=model]",HTMLInputElement,form).value = saved?.model ?? "";
  requireElement("[name=baseUrl]",HTMLInputElement,form).value = saved?.endpoint ?? "";
  requireElement("[name=key]",HTMLInputElement,form).value = "";
  updateEndpointCache(form);
});
document.addEventListener("click",e=>{
  if (!(e.target instanceof Element)) return;
  const guide=e.target.closest<HTMLAnchorElement>("a[data-cache-guide]");
  if (guide) {
    e.preventDefault();
    void api.openCacheGuide().catch(error=>{if (guide.isConnected) inlineError(guide.closest("form") ?? guide,error);});
    return;
  }

  if (e.target.closest("[data-qc-revise]")) {
    const revision=dashElement(".qc-brief [data-wf-revise]",HTMLButtonElement);
    if (revision) {e.preventDefault();revision.click();}
    return;
  }
  const picker=e.target.closest<HTMLElement>("[data-picker-mode]");
  if (!picker) return;
  const mode=picker.dataset.pickerMode;
  if (!isRunMode(mode)) return;
  const selection=modelSelections[mode];
  if(activeScopes[mode]==="legacy-mixed")return;
  const lineup=selection.lanes;
  const slot=e.target.closest<HTMLButtonElement>("[data-choose-slot]");
  if(slot){
    selection.requestedLane=Number(slot.dataset.chooseSlot);
    dashElement("#model-search",HTMLInputElement)?.focus();
    return;
  }
  const b=e.target.closest<HTMLButtonElement>("[data-model],[data-remove]");
  if(!b || b.disabled)return;
  const id=b.dataset.model || b.dataset.remove;
  if (!id) return;
  const prior=lineup.indexOf(id);
  if(prior>=0)lineup[prior]=null;
  else {
    const {requestedLane}=selection;
    const lane=requestedLane!==null && lineup[requestedLane]===null ? requestedLane : lineup.indexOf(null);
    if(lane>=0)lineup[lane]=id;
  }
  selection.requestedLane=null;
  updateGrid(picker);
});
document.addEventListener("submit",async e=>{
  if (!(e.target instanceof HTMLFormElement)) return;

  if(e.target.id!=="endpoint-form")return;
  e.preventDefault();
  const f=e.target;
  const submit=f.querySelector<HTMLButtonElement>('button[type="submit"],button:not([type])'),stillHere=currentVisit();
  if (!submit || submit.disabled || f.hasAttribute("data-nav-saved"))return;
  const cache = dashElement("[name=cacheScenarioInstructions]",HTMLInputElement,f);
  const body={section:formText(f,"section"),model:formText(f,"model"),baseUrl:formText(f,"baseUrl"),key:formText(f,"key"),
    ...(cache && !cache.disabled && {cacheScenarioInstructions:cache.checked})};
  const unlock=lockNavigationWrite(f);f.querySelector(":scope > [data-action-error]")?.remove();
  try {
    try{await api.saveEndpoint(body);}finally{unlock();}
    consumeSavedForm(f);
    if(stillHere()){await render();message("Model endpoint saved.");}
  } catch(error){inlineError(f,error);}
});
