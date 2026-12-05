"use strict";

const planningDomains = ["Financial Services", "Manufacturing", "General"];
const modeName = (mode:UiMode) => mode === "quick" ? "Quick compare" : "Dataset run";
const modeRoute = (mode:UiMode) => evalEntry(mode,activeScopes[mode]);
const plannerState = (mode:UiMode):UiWorkflow => ({
  mode, launchRequestId:crypto.randomUUID(), objective: "", metrics: "", domain: "", inputCap: "", outputCap: "",
  datasetId: "", parentId: null, sourceRunId: null, draft: null, approved: null, reviewPrompt: "",
  reviewMetrics: "", suggestion: null, chosenMetrics: null, criteria: "", busy: "", error: ""
});
const workflows = { quick: plannerState("quick"), dataset: plannerState("dataset") };
function activeWorkflow() { const mode=workflowMode();return mode ? workflows[mode] : activeGraderPlanning()?.planner ?? null; }
const workflowMode = () => trail()[0] === "compare" ? "quick" : trail()[0] === "new" ? "dataset" : null;
const metricLines = (text:string) => text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
const metricList = (items?:string[]) => '<ul class="wf-metric-list">' + (items || []).map(m => '<li>' + esc(m) + '</li>').join("") + '</ul>';
const roleEdits = new Map<string,{value:string;version:number}>();

function capLabel(p:UiTokenCaps) {
  return [p.inputCap && p.inputCap + " input tokens", p.outputCap && p.outputCap + " output tokens"].filter(Boolean).join(" · ") || "Runtime token defaults";
}
type RunStep = 0|1|2;
function reachedStep(w:UiWorkflow):RunStep {
  return w.approved ? 2 : w.draft ? 1 : 0;
}
function workflowSteps(w:UiWorkflow, displayed:number, reached:number, sequential=false) {
  const labels=sequential?["Business outcome","Review prompt","Success criteria","Set up evaluation"]:["Business outcome","Review prompt","Set up evaluation"];
  return '<nav aria-label="Evaluation steps"><ol class="wf-steps">'+labels.map((label,index)=>{
    const current=index===displayed;
    const marker='<span aria-hidden="true">'+(index<reached && !current?"✓":index+1)+'</span>';
    const content=index<=reached && !current && !w.busy
      ? '<button type="button" data-wf-step="'+index+'">'+marker+label+'</button>' : marker+label;
    return '<li'+(current?' aria-current="step"':'')+'>'+content+'</li>';
  }).join("")+'</ol></nav>';
}
function previousStep(w:UiWorkflow,step:0|1) {
  const prompt=w.approved ?? w.draft;
  if(!prompt)return "";
  const outcome=step===0;
  const details=outcome
    ? '<h3>Task objective</h3><p class="wf-objective">'+esc(prompt.objective)+'</p><h3>Success measures</h3>'+metricList(prompt.metrics)+
      (prompt.requirements.length?'<h3>Pass conditions</h3>'+metricList(prompt.requirements):"")
    : reviewedPromptContent(prompt)+metricList(prompt.metrics)+planningDetails(prompt);
  const edit=w.approved
    ? promptActions(w.approved,{reviseLabel:"Revise business outcome",runId:w.repeat?.sourceId ?? w.sourceRunId,lineageParentId:w.repeat?.sourceId ?? w.lineageParentId ?? w.sourceRunId})
    : '<button type="button" data-wf-edit>Edit business outcome</button>';
  const next=outcome?1:2;
  return '<section class="wf-panel wf-past-step"><div class="wf-section-head"><h2>'+(outcome?"Business outcome":"Review prompt")+'</h2>'+
    (w.approved?tag("Approved · v"+w.approved.version):tag("Prepared prompt"))+'</div>'+details+
    '<div class="wf-actions">'+edit+'<button type="button" data-wf-step="'+next+'">'+
    (next===1?"Review prompt":sequentialQuick(w)?"Review success criteria":"Set up evaluation")+' →</button></div></section>';
}
function workflowPage(mode:UiMode) {
  const w = workflows[mode];
  if (mode === "dataset" && !w.draft && !w.approved && !w.busy && !w.parentId) w.datasetId = dataset()?.id || "";
  if (mode === "dataset" && !w.approved && !w.draft && !w.parentId && !w.variant)
    return savedDraftControls(mode)+runVersionContext(w)+datasetRunPage(w);
  if(sequentialQuick(w)){
    const reached=quickReached(w),step=Math.min(w.quickStep ?? reached,reached);
    let body:string;
    if(step===3)body=workflowReady(w);
    else if(w.approved){
      if(step===2)body='<section class="wf-panel"><h2>Approved success criteria</h2>'+metricList((w.approved.metricCriteria ?? []).map(row=>row.metric+' — '+row.criterion))+'<button type="button" data-wf-step="3">Set up evaluation →</button></section>';
      else body=previousStep(w,step===0?0:1);
    }else body=step===0?workflowCompose(w):quickStagedReview(w,step===2);
    return savedDraftControls(mode)+runVersionContext(w)+'<section class="wf-page"><div class="wf-title"><h1>'+entryName(mode,activeScopes[mode])+'</h1>'+workflowSteps(w,step,reached,true)+'</div>'+
      (w.error?'<div role="alert" class="wf-error">'+esc(w.error)+'</div>':'')+body+'</section>';
  }
  const reached=reachedStep(w);
  const step=w.viewedStep!==undefined && w.viewedStep<reached ? w.viewedStep : reached;
  return savedDraftControls(mode)+runVersionContext(w)+'<section class="wf-page"><div class="wf-title"><h1>' + entryName(mode,activeScopes[mode]) + '</h1>' + workflowSteps(w,step,reached) + '</div>' +
    (w.error ? '<div role="alert" class="wf-error">' + esc(w.error) + '</div>' : '') +
    (mode === "dataset" && !w.parentId && !w.busy ? '<button class="quiet" type="button" id="dataset-native">← Use dataset instructions</button>' : '') +
    (w.clarification && mode==="quick" ? workflowCompose(w) : step<reached && step!==2 ? previousStep(w,step) : w.approved ? workflowReady(w) : w.draft ? workflowReview(w) : workflowCompose(w)) + '</section>';
}
function objectiveExamples(mode:UiMode):UiObjectiveExample[] {
  return state.packs.flatMap(pack=>{
    if(mode==="quick" && pack.quickExamples)return pack.quickExamples;
    const starter=pack.starter;
    if(!starter || (mode==="dataset" && pack.id!==packId))return [];
    return [{id:pack.id,title:mode==="quick"?starter.title:pack.title,objective:mode==="quick"?starter.quickObjective:starter.task}];
  });
}
function outcomeExamples(w:UiWorkflow) {
  if (w.parentId) return "";
  const examples=objectiveExamples(w.mode);
  if (!examples.length) return w.mode==="quick" && state.packs.some(p=>p.id==="earnings" || p.id==="manufacturing")
    ? '<p class="wf-hint">Quit and reopen DASH to load the bundled industry examples.</p>' : "";
  return '<div class="wf-examples"><small>'+ (w.mode==="quick" ? (activeScopes.quick==="models"?"Language model examples":"Sample tasks") : "Dataset objective") +'</small>'+examples.map(p=>'<button type="button" data-wf-example="'+esc(p.id)+'">'+esc(p.title)+'</button>').join("")+'</div>';
}
function automotiveExampleControl(w:UiWorkflow):string {
  if(typeof api.automotiveExample!=="function" || !state.automotivePanelTask || w.repeat || activeScopes[w.mode]!=="models")return "";
  const cases=w.mode==="quick"?"one door panel":"four door panels";
  return '<details class="wf-options" data-automotive-example><summary>Automotive door panel inspection</summary><div class="wf-options-body">'+
    '<p>Compare D1 Omni and LFM3 Omni on '+cases+'. The example includes visual evidence, a private defect inventory and four saved graders.</p>'+
    '<label class="choice"><input type="checkbox" data-panel-context>Include the bundled shift handoff note in the candidate prompt</label>'+
    '<div><button type="button" class="quiet" data-load-panel="'+w.mode+'" '+(w.busy?'disabled':'')+'>Load door inspection example</button></div>'+
    '<small>Loading the example restores its supplied evidence, answer key and grader selections.</small><p role="status" data-panel-status></p></div></details>';
}
const quickPanelKey=new WeakMap<UiQuickPlan,{evidenceId:string;facts:string}>();
function invalidateBundledPanelKey(w:UiWorkflow){
  if(w.mode!=="quick")return;
  const plan=quickGradePlan(),key=plan && quickPanelKey.get(plan);
  if(!plan || !key || w.visualEvidence?.some(ref=>ref.caseId==="prompt" && ref.evidenceId===key.evidenceId))return;
  quickPanelKey.delete(plan);
  if(plan.expectedAnswer!==key.facts)return;
  plan.expectedAnswer="";
  const field=dashElement("#qc-expected-answer",HTMLTextAreaElement);
  if(field)field.value="";
  visualEditorState(w).notice="Evidence changed. Reload the door inspection example or use a new evaluation for these frames and their verified inventory.";
}
function panelLineup(models:UiModel[]):(string|null)[] {
  const loaded=models.filter(c=>c.loaded && c.vision && !c.needsKey);
  const d1=loaded.find(c=>c.id==="d1-omni/liquid-d1-omni-2b-fp16" && c.provider==="d1-omni");
  const lfm=loaded.find(c=>c.provider==="lmstudio" && /(?:^|\/)lfm3[-_ ]omni[-_ ]2b(?:$|[-_ :@])/i.test(c.model));
  return [d1?.id ?? null,lfm?.id ?? null];
}
const pendingPanelReads=new WeakMap<UiWorkflow,symbol>();
async function loadPanelExample(button:HTMLButtonElement,mode:UiMode){
  const prior=workflows[mode],owns=launchOwnsSetup();
  if(prior.busy || visualEditors.get(prior)?.operation)return;
  const section=button.closest<HTMLElement>("[data-automotive-example]");
  if(!section)return;
  const ticket=Symbol();
  pendingPanelReads.set(prior,ticket);
  const snapshot=captureRunDraft(mode),privateVersion=mountedDrafts.get(mode)?.privateVersion;
  const status=requireElement("[data-panel-status]",HTMLElement,section);
  const noise=requireElement("[data-panel-context]",HTMLInputElement,section);
  button.disabled=true;noise.disabled=true;status.textContent="Loading the saved inspection cases…";
  try{
    const sample=await api.automotiveExample(mode,noise.checked);
    if(sample.mode!==mode)throw Error("The inspection example did not match this workflow. Quit and reopen DASH.");
    const latest=await api.list();
    if(!owns() || workflows[mode]!==prior || pendingPanelReads.get(prior)!==ticket || !button.isConnected)return;
    if(!sameDraft(snapshot,captureRunDraft(mode)) || privateVersion!==mountedDrafts.get(mode)?.privateVersion){
      status.textContent="Your setup changed while the example loaded. Choose Load again to replace it.";return;
    }
    const refs=visualBindings(sample.visualEvidence);
    if(!Array.isArray(sample.graderIds) || sample.graderIds.length!==4 || !sample.graderIds.every(id=>latest.graders.some(g=>g.id===id)) ||
      !refs.length || refs.length!==sample.visualEvidence.length)throw Error("The inspection sample is missing its evidence or pinned graders. Reopen the updated app.");
    const dataset=sample.mode==="dataset"?latest.datasets.find(d=>d.id===sample.datasetId):undefined;
    if(sample.mode==="dataset" && (!dataset || refs.length!==dataset.count || new Set(refs.map(r=>r.caseId)).size!==dataset.count))
      throw Error("The inspection frames do not cover this dataset snapshot.");
    if(sample.mode==="quick" && (sample.approved.mode!=="quick" || !latest.prompts.some(p=>p.id===sample.approved.id) ||
      sample.approved.metricCriteria?.length!==sample.graderIds.length || refs.length!==1 || refs[0].caseId!=="prompt" || !sample.expectedAnswer?.trim()))
      throw Error("The inspection example's prompt, measures and answer key are incomplete.");
    const edited=mountedIsDirty(mode);
    const allowed=edited?await confirmNavigationLoss(navigationLoss(),"Load inspection example",mode):
      await allowPageReplacement("Load inspection example",unapprovedWorkflowLoss(prior));
    if(!allowed || !owns() || (!edited && workflows[mode]!==prior))return;
    state=latest;
    detachWorkbenchDraft(mode);
    if(sample.mode==="quick"){
      useWorkflowPrompt(sample.approved,false,null);
      const scope="prompt:"+sample.approved.id;
      writeGraderAttachment(scope,sample.graderIds,false,sample.graderIds.map((id,index)=>({index,id})));
      const plan=newQuickGradingPlan(sample.approved.id);
      plan.designed=true;plan.inspectionOnly=false;plan.expectedAnswer=sample.expectedAnswer;
      quickGradingPlans.set(sample.approved.id,plan);
      quickPanelKey.set(plan,{evidenceId:refs[0].evidenceId,facts:sample.expectedAnswer});
      resumedQuickId=null;
    }else if(dataset){
      packId=dataset.pack;datasetId=dataset.id;
      workflows.dataset=plannerState("dataset");workflows.dataset.datasetId=dataset.id;
      readDatasetSetup=true;missingDatasetSetup=false;
      const scope=activeDatasetGraderScope();
      datasetGradeSelections.set(scope,new Set(sample.graderIds));writeGraderAttachment(scope,sample.graderIds);
      datasetScorerChoices.set(dataset.id,"selected-graders");
    }
    const w=workflows[mode];w.visualEvidence=refs;
    const lineup=panelLineup(rosterModels());
    // An unavailable half of the sample pair needs a deliberate roster choice.
    modelSelections[mode]=lineup.includes(null)?emptySelection():{...emptySelection(),lanes:lineup};
    clearBudgetPreviews();installScorecardDraft(mode,cardScope(mode),null);
    if(mode==="quick")rememberQuickLineup(true);else rememberDatasetSetup();
    await render(true);
    document.querySelector<HTMLElement>('[data-picker-mode="'+mode+'"] .picker-heading h2')?.scrollIntoView({block:"nearest"});
  }catch(error){if(button.isConnected)status.textContent=errorText(error);}
  finally{button.disabled=false;noise.disabled=false;if(pendingPanelReads.get(prior)===ticket)pendingPanelReads.delete(prior);}
}
document.addEventListener("click",event=>{
  const button=event.target instanceof Element?event.target.closest<HTMLButtonElement>("[data-load-panel]"):null;
  if(button && isRunMode(button.dataset.loadPanel))void loadPanelExample(button,button.dataset.loadPanel);
});
function planningDomainLabel(domain:string,source?:string) {
  const labels:Record<string,string>={dataset:"Dataset domain",user:"Selected domain",starter:"Example domain",inferred:"Inferred domain"};
  return (source && Object.hasOwn(labels,source) ? labels[source] : "Domain")+" · "+domain;
}
function domainControl(w:UiWorkflow) {
  const snapshot=state.datasets.find(d=>d.id===w.datasetId);
  const pinned=w.mode==="dataset" && snapshot && planningDomains.includes(snapshot.metadata.industry || "") && snapshot.metadata.industry;
  if (pinned) return '<p>Planning domain · <strong>'+esc(pinned)+'</strong> · assigned to this dataset</p>';
  return '<fieldset class="wf-domain"><legend>Planning domain</legend><div>' +
    [["","Infer from the task"],...planningDomains.map(d => [d,d])].map(([value,label]) =>
      '<label><input type="radio" name="wf-domain" value="' + esc(value) + '" ' + (w.domain===value?'checked':'') + '><span>' + esc(label) + '</span></label>').join("") + '</div></fieldset>';
}
function refinementSummary(run?:UiPriorRun|null,sourceRunId?:string|null) {
  if (!run?.id) return typeof sourceRunId==="string" && sourceRunId
    ? '<h3>Source run</h3>'+link('Open source run '+esc(sourceRunId.slice(0,8))+' →','run/'+encodeURIComponent(sourceRunId),'link')
    : "";
  const rows=run.candidates || [], custom=run.graders || [];
  const measured=rows.map(r => '<li>'+esc(r.candidate)+' · '+esc(r.responses)+' results · '+esc(r.errors)+' errors'+
    (r.scored?' · '+esc(r.passed || 0)+' of '+esc(r.scored)+' passed the scenario grader':'')+'</li>').join("");
  const graded=custom.map(g => '<li>'+esc(g.grader+' v'+g.version+' · '+g.candidate)+' · '+esc(g.passed || 0)+' of '+esc(g.scored)+' passed</li>').join("");
  return '<h3>Prior run observations</h3>'+link('Open source run '+esc(run.id.slice(0,8))+' →','run/'+encodeURIComponent(run.id),'link')+
    (measured || graded ? '<ul class="wf-metric-list">'+measured+graded+'</ul>' : '<p>No case results were recorded for this run.</p>');
}
const auditLabels:Record<UiMetricAudit["status"],string> = {
  proposed:"Proposed run check", "needs-evidence":"Needs evidence", external:"External business outcome"
};
function metricExplanation(review:UiReviewEvidence, edited=false, expanded=false) {
  if (!review.metricAudit?.length) return "";
  const needsGrader=review.metricAudit.filter(row=>row.status==="needs-evidence" && row.evidenceBasis==="task-answer").length;
  const pending=review.metricAudit.filter(row=>row.status==="needs-evidence" && row.evidenceBasis!=="task-answer").length;
  const external=review.metricAudit.filter(row=>row.status==="external").length;
  const summary=[needsGrader && (needsGrader+" awaiting a grader"),pending && (pending+" awaiting evidence or a grader"),external && (external+" outside the run")].filter(Boolean).join(" · ");
  const rows = review.metricAudit.map(item =>
    '<li><strong>'+esc(item.metric)+'</strong><small>'+esc(item.status==="needs-evidence" && item.evidenceBasis==="task-answer" ? "Task and candidate answer · select a grader" : auditLabels[item.status])+'</small>'+
    '<p>'+esc(item.reason)+'</p><dl><dt>Pass condition</dt><dd>'+esc(item.criterion)+'</dd>'+
    (item.candidateFieldToCheck ? '<dt>What to inspect in the answer</dt><dd>'+esc(item.candidateFieldToCheck)+'</dd>' : '')+
    '<dt>Evidence needed</dt><dd>'+esc(item.evidence)+'</dd><dt>How to score</dt><dd>'+esc(item.method)+'</dd>'+
    (/\b(?:rate|share of|percent(?:age)?|proportion|ratio)\b|%/i.test(item.metric) ? '<dt>Eligible cases for the rate</dt><dd>'+esc(item.denominator || "Confirm the eligible population before reporting this rate.")+'</dd>' : '')+'</dl></li>').join("");
  return '<details class="wf-options wf-explanation"'+(expanded?' open':'')+'><summary>Why these metrics?'+(summary?' <small>· '+summary+'</small>':'')+'</summary><div class="wf-options-body">'+
    (review.auditDesigner ? '<p>Review by '+esc(review.auditDesigner.model)+'.</p>' : '')+
    '<p class="wf-edit-note" data-metric-edit-note '+(edited?'':'hidden')+'>This review covers the original proposals. Edited measures need another review.</p>'+
    '<ul>'+rows+'</ul></div></details>';
}
function promptExplanation(p:UiPrompt, edited:boolean) {
  const why=p.promptRationale;
  if (!why) return "";
  return '<details class="wf-options wf-explanation"><summary>Why this prompt?</summary><div class="wf-options-body">'+
    '<p>'+esc(why.reason)+'</p><dl><dt>Original objective</dt><dd>'+esc(why.original)+'</dd>'+
    (why.kind ? '' : why.addition ? '<dt>Instruction added to the draft</dt><dd>'+esc(why.addition)+'</dd>' : '<dt>Draft change</dt><dd>Kept the original objective.</dd>')+'</dl>'+
    '<p class="wf-edit-note" data-prompt-edit-note '+(edited?'':'hidden')+'>This explanation covers the generated draft. You edited the prompt afterward.</p></div></details>';
}
function sameMeasureText(text:string, lines:string[]) {
  const current=metricLines(text);
  return current.length===lines.length && current.every((line,index)=>line===lines[index]);
}
function suggestionEdited(w:UiWorkflow) {
  return !!w.suggestion && (!sameMeasureText(w.chosenMetrics ?? "",w.suggestion.metrics) || !sameMeasureText(w.criteria,w.suggestion.criteria));
}
function planningDetails(p:UiPrompt, promptEdited=false, metricsEdited=false) {
  if (!p.agents?.length) return "";
  const receipt=p.authorReceipt;
  const original=receipt?'<details class="wf-options"><summary>Original '+(receipt.simulation.questionSource==="composed"?"draft":"model wording")+' before your edits</summary><div class="wf-options-body"><p>'+esc(receipt.simulation.difficulties.map(kind=>difficultyNames[kind]).join(" · "))+'</p><pre>'+esc(receipt.prompt)+'</pre></div></details>':"";
  return original+simulationPlanSummary(p.simulation ?? receipt?.simulation)+(p.simulation?.difficulties.length ? '<p><strong>Real-world simulation</strong> · '+esc(p.simulation.difficulties.map(id=>challengeChoices.find(c=>c.id===id)?.label).join(" · "))+'</p>' : "")+metricExplanation(p,metricsEdited) + promptExplanation(p,promptEdited) + '<details class="wf-options"><summary>How the agents prepared this prompt</summary><div class="wf-options-body"><p>' + esc(planningDomainLabel(p.domain,p.domainSource)) + '</p>' +
    '<p>'+esc(p.agents.map(a=>(a.role==="expert"?"Industry expert":"Industry implementer")+" v"+a.version).join(" → "))+
    (p.designer?.model?' · '+esc(p.designer.model):'')+'</p><h3>Success criteria</h3>'+metricList(p.requirements)+plannerAttempts(p)+refinementSummary(p.priorRun,p.sourceRunId)+'</div></details>';
}
function measuresSection(w:UiWorkflow) {
  const suggesting = w.busy === "suggest";
  const head = '<div class="wf-measure-head"><h3>Success measures</h3>' +
    '<button type="submit" name="intent" value="suggest" id="wf-suggest" aria-controls="wf-measure-fields" ' +
    (!w.objective.trim() || w.busy ? 'disabled' : '') + '>' + (suggesting ? 'Suggesting metrics…' : 'Suggest Metrics') + '</button></div>';
  const manual = '<label class="field"><span>How will you measure success? <small>Optional</small></span>' +
    '<input id="wf-metrics" maxlength="2000" value="' + esc(w.metrics) + '" placeholder="For example, count incorrect lot acceptances."></label>';
  const selected = w.chosenMetrics !== null;
  const fields = selected ? '<div class="wf-measure-grid"><label class="field"><span>' +
    (w.suggestion ? 'Suggested metrics' : 'Your metrics') + ' · what to measure</span><textarea id="wf-chosen-metrics" rows="3">' +
    esc(w.chosenMetrics) + '</textarea></label><label class="field"><span>Pass conditions · what counts as success for one answer</span><textarea id="wf-criteria" rows="3">' +
    esc(w.criteria) + '</textarea></label></div>' : manual;
  const supplement = w.suggestion?.criteriaReview?.supplementSource;
  const attribution = w.suggestion ? '<strong>AI expert · '+esc(planningDomainLabel(w.suggestion.domain,w.suggestion.domainSource))+'</strong> · AI suggestions can be wrong. Review and edit them before drafting.' +
    (w.mode==="quick" ? ' <button type="button" class="quiet" data-open-planning-domain>Change planning domain</button>' : '') +
    (supplement ? ' Supplementary criteria from '+esc(supplement)+'.' : '') : 'Edit or remove any line before drafting.';
  return head + '<div id="wf-measure-fields">' + fields +
    (selected ? '<p class="wf-hint">Pair each metric with its pass condition on the same line in the next field. The grader checks the answer against that condition.</p><small class="wf-hint">' + attribution + '</small>' : '') + (w.suggestion ? metricExplanation(w.suggestion,suggestionEdited(w),true) : '') + '</div>';
}
function mergeSuggestions(text:string, previous:string[] = [], suggested:string[] = []) {
  const current = metricLines(text);
  const custom = current.filter(line => !previous.includes(line));
  const fresh = suggested.filter(line => !previous.includes(line) || current.includes(line));
  return [...new Set([...custom, ...fresh])].join("\n");
}
function invalidateSuggestions(w:UiWorkflow) {
  if (!w.suggestion) return;
  const remainingMetrics = mergeSuggestions(w.chosenMetrics ?? "", w.suggestion.metrics);
  w.criteria = mergeSuggestions(w.criteria, w.suggestion.criteria);
  w.chosenMetrics = remainingMetrics || w.criteria ? remainingMetrics : null;
  w.metrics = remainingMetrics;
  w.suggestion = null;
  const section = document.getElementById("wf-measures");
  if (section) section.innerHTML = measuresSection(w);
}
const clarificationInputs=new WeakMap<UiWorkflow,string>();
function currentClarificationInput(w:UiWorkflow) {
  return JSON.stringify([w.objective.trim(),w.domain,!!w.structuredOutput,selectedChallenges(w),w.visualEvidence?.[0]?.evidenceId]);
}
function awaitingObjectiveDetail(w:UiWorkflow) {
  if(!w.clarification)return false;
  const current=currentClarificationInput(w);
  if(!clarificationInputs.has(w))clarificationInputs.set(w,current);
  return clarificationInputs.get(w)===current;
}
function updateQuickPromptButtons(w:UiWorkflow) {
  const unavailable=!!w.busy || !!visualEditorState(w).operation || !w.objective.trim();
  const active=awaitingObjectiveDetail(w);
  const panel=document.getElementById("wf-question-panel");
  if(panel)panel.hidden=!active;
  const generate=dashElement("#wf-design-form #wf-design",HTMLButtonElement);
  if(generate)generate.disabled=unavailable || active;
  const reply=dashElement("#wf-use-reply",HTMLButtonElement);
  if(reply)reply.disabled=unavailable || !active || !w.clarification?.reply?.trim();
}
function acceptPlanningQuestion(w:UiWorkflow,value:UiPlanningClarification,answers:UiPlanningAnswer[]=[]) {
  if(value.kind!=="needs-detail" || !["decision","work-context","public-record"].includes(value.missing) ||
      typeof value.question!=="string" || !value.question.trim() || value.question.length>600)
    throw Error("The planner returned an unreadable follow-up question. Try generating the prompt again.");
  if(answers.length && value.appliedAnswers!==answers.length)throw Error("Save your draft, quit DASH completely and reopen it to continue with your answer.");
  w.clarification={kind:value.kind,missing:value.missing,question:value.question.trim(),...(answers.length && {answers})};
  w.quickStep=0;
  clarificationInputs.set(w,currentClarificationInput(w));
}
function workflowCompose(w:UiWorkflow, grader=false) {
  const busy = !!w.busy;
  const quick=w.mode==="quick";
  const sequential=quick && !grader;
  const generate='<button class="yellow" id="wf-design" type="submit"'+(sequential && (!w.objective.trim() || awaitingObjectiveDetail(w))?' disabled':'')+'>'+(w.busy==="design" ? "Generating prompt…" : grader ? "Draft evaluation prompt →" : "Generate prompt →")+'</button>';
  const clarification=sequential?w.clarification:undefined;
  const skipped=clarification?.missing==="public-record"?selectedChallenges(w).filter(id=>id==="false-premise"):selectedChallenges(w);
  const continueLabel=skipped.length?"Draft without "+skipped.map(id=>difficultyNames[id]).join(" and "):"Draft from what I entered";
  const question=clarification ? '<section id="wf-question-panel" class="wf-clarification" aria-labelledby="wf-question-heading"'+(awaitingObjectiveDetail(w)?'':' hidden')+'><strong id="wf-question-heading">Help shape this request</strong>'+
    (clarification.answers?.length?'<details><summary>Earlier answers</summary>'+metricList(clarification.answers.map(row=>row.answer))+'</details>':'')+
    '<p id="wf-clarification">'+esc(clarification.question)+'</p><label class="field"><span>Your answer</span>'+
    '<textarea id="wf-clarification-reply" aria-describedby="wf-clarification wf-reply-hint" rows="2" maxlength="12000">'+esc(clarification.reply ?? "")+'</textarea></label>'+
    '<small id="wf-reply-hint">Your answer becomes part of the public task. The task and its answers can use up to 12,000 characters together.</small>'+
    '<button type="submit" class="yellow" id="wf-use-reply" value="answer"'+(!awaitingObjectiveDetail(w) || !clarification.reply?.trim()?' disabled':'')+'>Use answer and continue</button> '+
    '<button type="submit" id="wf-use-available" value="use-available">'+esc(continueLabel)+'</button></section>' : '';
  const objectiveHint = w.mode === "dataset" ? "What decision should these cases help you make?" : "What should a successful response help you do?";
  return '<form id="wf-design-form" class="wf-panel"><fieldset class="wf-fields"' + (busy ? ' disabled' : '') + '>' +
    '<h2>Define the business outcome</h2>' +
    (!grader && quick && w.sourceRunId && w.parentId ? '<p>Editing a new prompt revision. <button type="button" class="quiet" data-wf-use="'+esc(w.parentId)+'" data-repeat-run="'+esc(w.sourceRunId)+'">Use the approved prompt and continue to setup →</button></p>':'') +
    (!grader && w.mode === "dataset" ? (w.parentId ? scenarioContract({...w,mode:"dataset"}) : pickers()) : '') +
    question+'<label class="field wf-primary"><span>Task objective</span><textarea id="wf-objective" required maxlength="12000" placeholder="' +
    objectiveHint + '">' + esc(w.objective) + '</textarea></label>' + (grader?'':outcomeExamples(w)+automotiveExampleControl(w)+visualEditor(w)) +
    (quick && grader ? '<div class="wf-actions">'+generate+'</div>' : '') +
    (sequential ? '<section class="quick-modifiers"><h3>Real-world conditions <small>Optional</small></h3>'+challengePicker(w)+'</section>' : '')+
    (!sequential ? '<section class="wf-measures" id="wf-measures" aria-label="Success measures">'+measuresSection(w)+'</section>' : '')+
    '<details class="wf-options"><summary>'+(sequential?'Advanced options':'Domain and token budgets')+'</summary><div class="wf-options-body">'+
    (sequential ? '<label class="wf-json-toggle"><input type="checkbox" id="wf-structured" '+(w.structuredOutput?'checked':'')+'><span>Structured output (JSON)<small>Review the input fields and required response format before either model runs.</small></span></label>' : '') +
    domainControl(w) + '<div class="cols"><label class="field"><span>Input token limit</span><input type="number" min="1" max="1000000" step="1" id="wf-input-cap" value="' +
    esc(w.inputCap) + '" placeholder="Runtime default"></label><label class="field"><span>Output token limit</span><input type="number" min="1" max="1000000" step="1" id="wf-output-cap" value="' +
    esc(w.outputCap) + '" placeholder="Runtime default"></label></div><p class="muted">A hard input limit requires exact token counting for the selected runtime. DASH stops before inference if it cannot verify every case against the limit.</p></div></details>' +
    '<div class="wf-actions"><span class="wf-hint">' + (w.sourceRunId?'Revising from run '+esc(w.sourceRunId.slice(0,8))+'. Changing domain starts fresh preparation.':w.parentId?'Revising a saved prompt version.':'The domain agents draft a prompt for your review.') +
    '</span>'+(quick ? (sequential?generate:'') : '<button class="yellow" id="wf-design" type="submit">'+(w.busy === 'design' ? 'Drafting prompt…' : 'Draft evaluation prompt →')+'</button>')+'</div></fieldset></form>' +
    planningActivity(w) +
    (!grader && w.mode === "dataset" ? fixtureControl(w) : '');
}
function fixtureControl(w:UiWorkflow) {
  const d = state.datasets.find(d=>d.id===w.datasetId);
  if (d?.origin !== "bundled") return "";
  return '<details class="wf-options wf-fixture"><summary>Test the scenario grader with saved answers</summary><p>Replay the bundled responses to inspect which cases the scenario grader passes or fails.</p>' +
    '<button type="button" id="wf-fixture" ' + (state.active || w.busy ? 'disabled' : '') + '>Replay saved answers</button></details>';
}
function scenarioContract(p:{mode:UiMode;datasetId?:string|null;dataset?:UiPack|null}) {
  if (p.mode !== "dataset") return "";
  const d = state.datasets.find(d => d.id === p.datasetId);
  const s = p.dataset || state.packs.find(s => s.id === d?.pack);
  if (!s) return '<p role="alert">The linked scenario is unavailable.</p>';
  return '<details class="wf-options"><summary>Fixed scenario contract · ' + esc(s.title) + '</summary><div class="wf-options-body"><p>' + esc(s.system) +
    '</p><h3>Required output schema</h3><pre>' + pretty(s.outputSchema) + '</pre><small>Snapshot ' + esc((d?.name || s.title) + " · " + (s.version || d?.version || "")) +
    ' · Grader ' + esc(s.scorer || state.packs.find(pack => pack.id===d?.pack)?.scorer || "scenario grader") + '</small></div></details>';
}
function schemaAttribution(p:UiPrompt) {
  const role=p.agents?.find(agent=>agent.role==="implementer"), model=p.designer;
  const proposer=[role ? role.domain+" implementer v"+role.version : "",model ? model.provider+" · "+model.model : "",
    model?.revision && model.revision!==model.model ? model.revision : ""].filter(Boolean).join(" · ");
  const audit=p.auditDesigner ? " The metric auditor checked the success measures." : "";
  return (p.schemaReview?.declaredKeys ? '<p>Your objective specifies the output field names.</p>' : "")+
    (proposer ? '<p>Schema proposed by <strong>'+esc(proposer)+'</strong>.</p>' : "")+
    (p.agents?.some(agent=>agent.role==="expert") ? '<p>'+
      (p.metrics.length ? "The domain expert helped prepare the task and its proposed measures." : "The domain expert helped prepare the task.")+
      (p.metrics.length ? audit : "")+'</p>' : "");
}
function fieldContractFact(field:unknown,required:boolean) {
  if (!isRecord(field)) return "Complete the field type to preview its rule.";
  const type=Array.isArray(field.type) ? field.type[0] : field.type;
  const value=type==="string" ? "text" : type==="number" ? "a JSON number" : type==="integer" ? "a whole number" :
    type==="boolean" ? "true or false" : null;
  if (!value || (Array.isArray(field.type) && (field.type.length!==2 || field.type[1]!=="null")))
    return "Complete the field type to preview its rule.";
  if (!required) return "List this field in required before approval.";
  return "The key must appear. Its value must be "+value+(Array.isArray(field.type) ? " or null when unavailable." : ". A null value fails this check.");
}
function schemaFieldNotes(p:UiPrompt,currentSchema:unknown,currentTask:string) {
  if (!isRecord(currentSchema) || !isRecord(currentSchema.properties))
    return '<p>Complete the JSON schema to inspect the field rules.</p>';
  const review=p.schemaReview,fields=currentSchema.properties;
  const required=Array.isArray(currentSchema.required) ? currentSchema.required : [];
  if (Object.keys(fields).length>12 || required.length>12)
    return '<p>Use at most 12 required response fields to preview their rules.</p>';
  let missingNotes=!review;
  const items=Object.entries(fields).map(([name,field])=>{
    const proposal=review?.fields.find(f=>f.name===name);
    const origin=!review ? "Saved contract" : !proposal ? "Added by the operator" : proposal.interval || proposal.aligned ? "Aligned by DASH" : review.declaredKeys ? "Named in your objective" : "Suggested by the implementer";
    const heading='<strong>'+esc(name)+'</strong> · '+origin+'<p>'+esc(fieldContractFact(field,required.includes(name)))+'</p>';
    if (!proposal || !review) return '<li>'+heading+'</li>';
    const original=proposal.nullable ? [proposal.type,"null"] : proposal.type;
    const typeEdited=!isRecord(field) || JSON.stringify(field.type)!==JSON.stringify(original);
    const taskEdited=review.taskEdited || currentTask!==p.prompt;
    const oldType=proposal.type+(proposal.nullable ? " or null" : ", non-null");
    const change=typeEdited ? '<p>Operator edited the type. Original proposal · '+esc(oldType)+'</p>' :
      taskEdited ? '<p>The proposal was made for the original task.</p>' : "";
    const note=proposal.note;
    if (proposal.interval) {
      const description=proposal.interval==="text" ? "The proposed text field can hold both ends of the requested interval." :
        "The proposed numeric field holds the "+proposal.interval+" endpoint of the requested interval.";
      return '<li>'+heading+change+'<p>'+description+'</p></li>';
    }
    if (!note) missingNotes=true;
    return '<li>'+heading+change+(note ? '<p>Implementer suggestion · '+esc(note.explanation)+'</p><small>Original objective · “'+esc(note.quote)+'”</small>' : "")+'</li>';
  });
  const removed=review?.fields.filter(f=>!Object.hasOwn(fields,f.name)).map(f=>f.name) ?? [];
  const decision=review?.decisionField;
  const decisionHint=decision===undefined ? "" :
    decision && required.includes(decision) && isRecord(fields[decision]) && fields[decision].type==="string"
      ? '<p><strong>Business decision</strong> · Each model states its recommendation in <code>'+esc(decision)+'</code>.</p>'
      : '<p role="status"><strong>Check the decision field.</strong> The task asks for a recommendation. Confirm which field in your custom schema will carry it, or add a required text field named <code>decision</code>.</p>';
  return decisionHint+'<ul class="wf-metric-list">'+items.join("")+'</ul>'+
    (removed.length ? '<p>Removed by the operator · '+esc(removed.join(", "))+'</p>' : '')+
    (missingNotes ? '<small>Only recorded suggestions with a matching task excerpt are shown. The field rules come directly from the contract.</small>' : '');
}
function currentSchemaNotes(w:UiWorkflow) {
  if (!w.draft) return "";
  try {
    const input=readJsonObject(w.reviewInput,"JSON input");
    return schemaFieldNotes(w.draft,readJsonObject(w.reviewSchema,"Required output schema"),typeof input.task==="string" ? input.task : "");
  } catch {return '<p>Complete the JSON edits to compare them with the proposal.</p>';}
}
function structuredReview(w:UiWorkflow) {
  const draft=w.draft;
  if (!draft) return "";
  return '<section aria-label="Candidate instructions"><h3>What each candidate receives</h3><p>Each candidate receives your task and source fields. The system message asks for one JSON object with the approved field names and types.</p>'+
    '<details id="wf-request-preview" class="wf-options"><summary>Inspect exact system and user messages</summary><div data-exact-messages></div></details></section>'+
    '<details open class="wf-options"><summary>Why these response fields?</summary>'+schemaAttribution(draft)+'<div data-schema-field-notes>'+currentSchemaNotes(w)+'</div></details>'+
    '<p id="wf-json-edit-status" role="status" class="wf-error" hidden></p><label class="field wf-json-field"><span>JSON input sent to each candidate</span><textarea id="wf-json-input" required rows="8" spellcheck="false" aria-describedby="wf-json-input-hint">'+
    esc(w.reviewInput)+'</textarea></label><p class="wf-hint" id="wf-json-input-hint">Edit the task and its source fields. Each source value must appear verbatim in the task.</p>'+
    '<label class="field wf-json-field"><span>Required output schema</span><textarea id="wf-json-schema" required rows="9" spellcheck="false" aria-describedby="wf-json-schema-hint">'+
    esc(w.reviewSchema)+'</textarea></label><p class="wf-hint" id="wf-json-schema-hint">Use 1–12 required fields. Values can be strings, numbers, integers or booleans. Allow null when the source may omit a value.</p>';
}
function reviewedPromptContent(p:UiPrompt) {
  if(!p.outputSchema || !p.input)return '<pre>'+esc(p.prompt)+'</pre>';
  return '<div class="wf-json-preview"><h3>Approved JSON input</h3><pre>'+pretty(p.input)+
    '</pre><h3>Required output schema</h3><pre>'+pretty(p.outputSchema)+'</pre><details class="wf-options"><summary>Why these response fields?</summary>'+schemaAttribution(p)+schemaFieldNotes(p,p.outputSchema,p.prompt)+'</details></div>';
}
// Six-character JSON escapes can expand each code unit of a 24,000-character task
// and eight 2,000-character source values. The source cap also leaves room for keys and formatting.
const structuredEditorLimits={"JSON input":262144,"Required output schema":16384} as const;
type StructuredEditor=keyof typeof structuredEditorLimits;
function sourceLengthError(field:StructuredEditor) {
  return field+" exceeds the editor limit of "+structuredEditorLimits[field].toLocaleString()+" characters.";
}
function readJsonObject(text:string|undefined,field:StructuredEditor) {
  if (text && text.length>structuredEditorLimits[field]) throw Error(sourceLengthError(field));
  let value:unknown;
  try {value=JSON.parse(text ?? "");}
  catch {throw Error("Enter valid JSON in "+field+".");}
  if(!isRecord(value))throw Error("Use a JSON object in "+field+".");
  return value;
}
async function showExactMessages(panel:HTMLDetailsElement,w:UiWorkflow) {
  const body=panel.querySelector<HTMLElement>("[data-exact-messages]");
  if (!body) return;
  const priorInput=w.reviewInput, priorSchema=w.reviewSchema;
  const current=()=>panel.open && panel.isConnected && w.reviewInput===priorInput && w.reviewSchema===priorSchema;
  body.textContent="Checking current JSON…";
  try {
    const turns=await api.previewStructuredPrompt({input:readJsonObject(priorInput,"JSON input"),outputSchema:readJsonObject(priorSchema,"Required output schema")});
    if (current()) body.innerHTML=turns.map(turn=>'<h4>'+esc(turn.role==="system"?"System message":"User message")+'</h4><pre>'+esc(turn.content)+'</pre>').join("");
  } catch (error) {if(current()) body.textContent=errorText(error);}
}
document.addEventListener("toggle",event=>{
  const panel=event.target,w=activeWorkflow();
  if (panel instanceof HTMLDetailsElement && panel.id==="wf-request-preview" && panel.open && w) void showExactMessages(panel,w);
},true);
document.addEventListener("click",event=>{
  if (!(event.target instanceof Element) || !event.target.closest("[data-refresh-exact]")) return;
  const panel=event.target.closest<HTMLDetailsElement>("#wf-request-preview"),w=activeWorkflow();
  if (panel && w) void showExactMessages(panel,w);
});
function structuredApproval(w:UiWorkflow):Partial<UiApproval> {
  if(!w.draft?.outputSchema)return {};
  const input=readJsonObject(w.reviewInput,"JSON input");
  if(typeof input.task!=="string" || !input.task.trim())throw Error("Enter a task in the JSON input.");
  return {prompt:input.task.trim(),input,outputSchema:readJsonObject(w.reviewSchema,"Required output schema")};
}
// Required-field order and JSON object key order do not change a structured contract.
function sameReviewedJson(left:unknown,right:unknown){
  const encode=(value:unknown)=>JSON.stringify(value,(key,part:unknown)=>key==="required" && Array.isArray(part) ? [...part].sort() :
    isRecord(part)?Object.fromEntries(Object.entries(part).sort(([a],[b])=>a.localeCompare(b))):part);
  return encode(left)===encode(right);
}
function pendingOptimization(w:UiWorkflow) {
  const opt=w.optimization;
  return opt && opt.sourceId===w.draft?.draftId && opt.sourceText===w.reviewPrompt &&
    opt.sourceInput===w.reviewInput && opt.sourceSchema===w.reviewSchema ? opt : null;
}
const challengeChoices:ReadonlyArray<{id:UiDifficulty;label:string;hint:string}>=[
  {id:"ambiguity",label:"Add ambiguity",hint:"Imply part of the request or use shorthand."},
  {id:"noise",label:"Add noise",hint:"Add a nearby record or a detail about entering the request."},
  {id:"false-premise",label:"Add a false premise",hint:"Include a mistaken belief the public record can disprove."},
];
function selectedChallenges(w:UiWorkflow):UiDifficulty[]{return w.difficulties ?? w.draft?.simulation?.difficulties ?? [];}
function simulationAttribution(s:NonNullable<UiPrompt["simulation"]>) {
  const question={generated:"The implementer wrote the question.",composed:s.scene?.inferred?"DASH phrased the question from the planner’s selected focus and public excerpt.":"DASH composed the question from the implementer’s selected subject and speaking style.",baseline:"DASH kept your direct question."}[s.questionSource];
  const aside=s.backgroundSource==="generated"?" The implementer wrote the aside.":s.backgroundSource==="selected"?" The implementer selected the background detail.":"";
  return question+aside+(s.beliefSource==="generated"?" The implementer wrote the mistaken belief against its cited source.":s.beliefSource==="source-choice"?" The implementer selected a claim that contradicts the case record.":"");
}
function optimizationControl(w:UiWorkflow) {
  const opt=pendingOptimization(w);
  if(opt)return '<section class="wf-options-body" aria-label="Proposed prompt"><h3>Review the simulated request</h3><p>'+esc(opt.draft.promptRationale?.reason || "")+' '+esc(opt.draft.simulation ? simulationAttribution(opt.draft.simulation) : "")+
    '</p>'+(opt.draft.simulation?.counterevidence? '<dl><dt>Speaker’s assumption</dt><dd>'+esc(opt.draft.simulation.belief || '')+'</dd><dt>Check against the public record</dt><dd>'+esc(opt.draft.simulation.counterevidence)+'</dd></dl>':'')+'<pre>'+esc(opt.draft.prompt)+'</pre><div class="wf-actions"><button type="button" data-opt-choice="keep">Keep current draft</button>'+
    '<button type="button" data-opt-choice="use">Use simulated request</button></div></section>';
  const selected=selectedChallenges(w);
  return '<section class="simulation-controls" aria-label="Real-world simulation">'+challengePicker(w)+
    '<button type="submit" id="wf-optimize" name="intent" value="simulate"'+(selected.length?'':' disabled')+'>'+
    (w.busy==="optimize"?'Simulating…':'Simulate Real World')+'</button></section>';
}
function workflowReview(w:UiWorkflow, grader=false) {
  const d = w.draft;
  if (!d) return "";
  const simulated=!grader && w.mode==="quick" && !!d.simulation && d.simulationMeasures!==undefined;
  const editor=d.outputSchema && d.input ? structuredReview(w) : '<label class="field"><span>Task prompt sent to each candidate</span><textarea id="wf-prompt" required maxlength="24000" rows="10">'+esc(w.reviewPrompt)+'</textarea></label>';
  return planningActivity(w) + '<form id="wf-approval-form" class="wf-panel"><fieldset class="wf-fields"' + (w.busy ? ' disabled' : '') +
    '><div class="wf-section-head"><h2>Review the evaluation prompt</h2>' + tag(planningDomainLabel(d.domain,d.domainSource)) + '</div>' +
    (d.promptRationale?.kind==="retained" ? '<p role="status"><strong>Original task retained.</strong> '+esc(d.promptRationale.reason)+'</p>' : '')+
    (simulated ? simulationReview(w,editor) : editor+(w.mode==="quick" && !grader ? '<div id="wf-opt-control">'+optimizationControl(w)+'</div>' : '')+
    '<label class="field"><span>Success metrics</span><textarea id="wf-review-metrics" rows="3">' +
    esc(w.reviewMetrics) + '</textarea></label><p class="wf-hint">One metric per line. Keep its reviewed name to retain its pass condition. Graders use these measures when scoring the returned answers.</p>') +
    (w.mode==="quick" && !grader && d.metrics.some(metric=>!d.metricAudit?.some(row=>row.metric===metric)) ?
      '<p class="wf-hint">Operator-edited measures need a pass condition, supporting evidence and a matching grader. Confirm each check in evaluation setup.</p>' : '')+
    planningDetails(d,w.reviewPrompt.trim()!==d.prompt,!sameMeasureText(w.reviewMetrics,d.metrics)) + scenarioContract({...d,mode:w.mode,datasetId:w.datasetId}) +
    '<div class="wf-actions"><button type="button" data-wf-edit>Edit outcome or domain</button><button class="yellow" type="submit" id="wf-approve">' +
    (w.busy ? 'Saving version…' : grader?'Approve prompt &amp; propose graders':activeScopes[w.mode]==='agents'?'Approve &amp; choose agents →':'Approve &amp; choose models →') + '</button></div></fieldset></form>';
}
function promptActions(p:UiApproved, {use=false,runId=null,lineageParentId=runId,reviseLabel="Revise"}:{use?:boolean;runId?:string|null;lineageParentId?:string|null;reviseLabel?:string} = {}) {
  const head=(state.prompts || []).reduce((latest,v)=>v.familyId===p.familyId && v.version>latest.version ? v : latest,p);
  const older=head.id!==p.id;
  const useButton=use?'<button type="button" data-wf-use="'+esc(p.id)+'"'+(runId?' data-source-run="'+esc(runId)+'"':"")+'>Use v'+esc(p.version)+' for run →</button>'+(!runId?'<button type="button" class="quiet" data-wf-use="'+esc(p.id)+'" data-for-agents>Use in Agent EvalBench</button>':''):'';
  const description=older?'<p class="wf-hint">Version '+esc(p.version)+' is saved. New revisions start from v'+esc(head.version)+'.</p>':'';
  return description+'<div class="wf-version-actions">'+useButton+'<button type="button" data-wf-revise="'+esc(head.id)+'"'+
    (lineageParentId?' data-lineage-run="'+esc(lineageParentId)+'"':'')+(runId && !older?' data-source-run="'+esc(runId)+'"':'')+'>'+esc(older?'Revise latest · v'+head.version:reviseLabel)+'</button></div>';
}
function workflowReady(w:UiWorkflow) {
  const p = w.approved;
  if (!p) return "";
  if(w.mode==="quick") {
    const fields=p.outputSchema && isRecord(p.outputSchema.properties) ? Object.keys(p.outputSchema.properties).length : 0;
    const responseFormat=fields ? '<span>JSON response · '+fields+(fields===1?' field':' fields')+'</span>' : '';
    return '<section class="qc-brief" aria-label="Approved task"><div class="qc-brief-top"><span>Approved task · v'+esc(p.version)+'</span><span>'+esc(p.domain)+'</span>'+responseFormat+'</div>'+
      '<h2>'+esc(p.title || p.objective)+'</h2>'+(p.title && p.title!==p.objective ? '<p class="qc-objective">'+esc(p.objective)+'</p>' : '')+
      '<details class="qc-brief-details"><summary>Inspect approved task</summary><div>'+reviewedPromptContent(p)+metricList(p.metrics)+
      '<small>'+esc(capLabel(p))+'</small>'+planningDetails(p)+
      '<button class="wf-new" type="button" data-wf-reset>New outcome</button></div></details>'+promptActions(p,{reviseLabel:"Revise prompt",runId:w.repeat?.sourceId ?? w.sourceRunId,lineageParentId:w.repeat?.sourceId ?? w.lineageParentId ?? w.sourceRunId})+'</section>'+setupQuick();
  }
  return '<section class="wf-panel wf-approved"><div class="wf-section-head"><div><small class="wf-eyebrow">Approved prompt · v' +
    esc(p.version) + '</small><h2>' + esc(p.title || p.objective) + '</h2></div>' + tag(p.domain) + '</div>' +
    '<details class="wf-options"><summary>Inspect approved prompt and success metrics</summary><div class="wf-options-body">' + reviewedPromptContent(p) + metricList(p.metrics) + '<small>' + esc(capLabel(p)) + '</small></div></details>' + planningDetails(p) + scenarioContract(p) +
    promptActions(p, {reviseLabel:"Revise outcome",runId:w.sourceRunId,lineageParentId:w.lineageParentId ?? w.sourceRunId}) + '<button class="wf-new" type="button" data-wf-reset>New outcome</button></section>' +
    '<form id="setup" class="qc-workbench">'+runSetupControls("dataset")+'</form>'+endpointForm("dataset");
}
function promptCatalogPage() {
  const prompts = state.prompts || [];
  return '<section class="wf-page">' + heading("Workspace", "Prompt catalog", "Reuse an approved prompt or revise it for your next evaluation.") +
    (prompts.length ? '<div class="wf-library">' + prompts.map(p =>
      '<article class="wf-panel"><div class="wf-section-head"><div><small class="wf-eyebrow">' + esc(modeName(p.mode)) + ' · v' + esc(p.version) +
      '</small><h2>' + esc(p.title || p.objective) + '</h2></div>' + tag(p.domain) + '</div><p>' + esc(p.objective) +
      '</p><details class="wf-options"><summary>View prompt and proposed metrics</summary><div class="wf-options-body">' + reviewedPromptContent(p) + metricList(p.metrics) + '<small>' + esc(capLabel(p)) + '</small></div></details>' + planningDetails(p) + promptActions(p,{use:true}) + '</article>').join("") + '</div>' :
      '<div class="wf-panel"><h2>No approved prompts yet</h2><p>Approve a prompt in Quick compare, Agent EvalBench or Dataset run to save its first version.</p>' +
      link("Start with an outcome →", "compare") + '</div>') + '</section>';
}
function domainRolesPage() {
  const roles = state.domainRoles || [];
  const domains = [...new Set(roles.map(r=>r.domain))];
  return '<section class="wf-page">' + heading("Workspace", "Domain agents", "As the local workspace administrator, edit the instructions used to plan future runs.") +
    plannerSettingsPanel() + (domains.length ? domains.map(domain => '<section class="wf-domain-section"><h2>' + esc(domain) + '</h2><div class="wf-role-grid">' +
      roles.filter(r=>r.domain===domain).map(roleEditor).join("") + '</div></section>').join("") :
      '<p class="wf-error">No domain agent profiles were returned by the workspace.</p>') + '</section>';
}
function roleEditor(r:UiRole) {
  const edit = roleEdits.get(r.domain+"/"+r.role);
  return '<form class="wf-panel" data-wf-role data-domain="' + esc(r.domain) + '" data-role="' + esc(r.role) + '" data-version="' + esc(edit?.version ?? r.version) +
    '"><div class="wf-section-head"><h3>' + esc(r.role==="expert"?"Industry expert":"Industry implementer") + '</h3>' + tag("v"+r.version) +
    '</div><label class="field"><span>Agent instructions</span><textarea rows="7" name="instructions" maxlength="12000" required>' + esc(edit?.value ?? r.instructions) +
    '</textarea></label>' + (r.sources?.length ? '<details class="wf-options"><summary>Reference material</summary><ul class="wf-sources">' + r.sources.map(s =>
      '<li><strong>'+esc(s.title)+'</strong><small>'+esc(s.url)+'</small></li>').join("")+'</ul></details>' : '') +
    '<div class="wf-version-actions"><button type="submit">Save agent version</button><button type="button" data-wf-restore>Reload saved instructions</button></div></form>';
}
function versionLaunch(w:UiWorkflow):Pick<UiStartRun,"lineageParentId"|"launchRequestId"|"workbenchDraftId"|"candidateScope"> {
  const workbenchDraftId=mountedDrafts.get(w.mode)?.info?.id;
  const candidateScope=activeScopes[w.mode];
  if(w.repeat)return {candidateScope,...(workbenchDraftId && {workbenchDraftId})};
  const parent=w.lineageParentId ?? w.sourceRunId;
  if(parent && state.runLineageVersion!==1)throw Error("Save your draft, quit DASH completely and reopen the updated app to launch this run version.");
  return {candidateScope,launchRequestId:w.launchRequestId,...(workbenchDraftId && {workbenchDraftId}),...(parent && {lineageParentId:parent})};
}
function runVersionLabel(lineage:UiRunLineage,fixture=false) {return (fixture?"Fixture · ":"")+(lineage.version===1?"Baseline · v1":(fixture?"v":"Iteration · v")+lineage.version);}
function runVersionBadge(lineage:UiRunLineage,fixture:boolean) {
  return '<span class="tag'+(lineage.version===1?' baseline-badge':'')+'">'+esc(runVersionLabel(lineage,fixture))+'</span>';
}
function seriesCorrelation(id:string) {
  return '<details class="series-correlation"><summary>Correlation ID</summary><code>'+esc(id)+'</code></details>';
}
function runVersionContext(w:UiWorkflow):string {
  const id=w.repeat?.sourceId ?? w.lineageParentId ?? w.sourceRunId;
  if (!id) return "";
  const source=state.runs.find(run=>run.id===id);
  if (!source || source.fixture)return "";
  return '<p class="run-version-context">Preparing the next iteration from '+
    link(esc(source.lineage?runVersionLabel(source.lineage):source.title),"run/"+encodeURIComponent(id),"link")+
    (source.lineage && source.lineage.version>1 ? ' · '+link("Baseline · v1","run/"+encodeURIComponent(source.lineage.baselineRunId),"link") : "")+'.</p>';
}
function repeatRunButton(m:UiManifest) {
  if(m.mode==="dataset" && m.datasetId && !m.fixture)return '<button type="button" class="yellow" data-dataset-next="'+esc(m.id)+'">Start next iteration</button>';
  return m.mode==="quick" && m.approvedPrompt
    ? '<button type="button" class="yellow" data-repeat-run="'+esc(m.id)+'" data-wf-use="'+esc(m.approvedPrompt.id)+'">Start next iteration</button>' : "";
}
function runVersionLink(run:UiRunDetail) {
  if(run.lineage)return link("Version history","history/"+encodeURIComponent(run.manifest.id)+"/"+encodeURIComponent(run.lineage.seriesId),"link");
  const series=run.repeatSeriesId ?? run.manifest.repeatSeriesId;
  return series ? link("View repeat series","series/"+encodeURIComponent(series),"link") : "";
}
function runVersionStatus(run:UiRunDetail) {
  return run.lineage ? runVersionBadge(run.lineage,run.manifest.fixture) : "";
}
function repeatPins(source:UiRunDetail) {
  const m=source.manifest;
  return {graders:m.graders,measures:m.measureGraders ?? [],weights:m.scorecard?.rows ?? [],
    hasKey:!!source.hasPrivateQuickEvidence,inspection:!!m.inspectionOnly,seriesId:source.repeatSeriesId ?? m.repeatSeriesId};
}
const repeatReads=new WeakMap<UiRepeatSetup,symbol>();
async function loadRepeatSetup(w:UiWorkflow) {
  const repeat=w.repeat;
  if(!repeat)return;
  const read=Symbol();repeatReads.set(repeat,read);
  delete repeat.readiness;
  if(state.quickRepeatVersion!==1 || typeof api.quickRepeatReadiness!=="function")return;
  try {
    if(!repeat.pins){
      const source=await api.detail(repeat.sourceId);
      if(repeatReads.get(repeat)!==read)return;
      if(source.manifest.mode!=="quick" || source.manifest.approvedPrompt?.id!==w.approved?.id)
        throw Error("The saved run and approved prompt do not match. Open the original report and choose Start next iteration.");
      repeat.pins=repeatPins(source);
      w.visualEvidence=visualBindings(source.manifest.visualEvidence);
    }
    const readiness=await api.quickRepeatReadiness(repeat.sourceId);
    if(repeatReads.get(repeat)===read){repeat.readiness=readiness;delete repeat.readError;}
  } catch(error){if(repeatReads.get(repeat)===read)repeat.readError=errorText(error);}
}
function repeatGradingPanel(repeat:UiRepeatSetup) {
  const pins=repeat.pins;
  if(!pins)return readFailure("Couldn’t load the original run setup",repeat.readError || "Retry to read the saved grader versions.","Retry");
  const readinessIssue=!repeat.readiness ? readFailure("Couldn’t verify the pinned judges",repeat.readError || "Refresh to check the original graders against the current runtimes.","Retry") : "";
  const checks=pins.graders.map(g=>{
    const measures=pins.measures.filter(m=>m.graderId===g.id).map(m=>m.metric);
    const weight=pins.weights.find(row=>row.key===g.id);
    const info=[...measures,g.judge?.model ?? g.decision?.model,
      weight && (weight.weight+" points"+(weight.mandatory?" · required":""))].filter(Boolean).join(" · ");
    return '<li><strong>'+esc(g.name+" v"+g.version)+'</strong>'+(info?'<small>'+esc(info)+'</small>':"")+'</li>';
  });
  const series=pins.seriesId?link("View run history","history/"+encodeURIComponent(repeat.sourceId),"link"):"Both candidates will be recorded in the next version of this evaluation.";
  return '<section class="qc-grading" id="qc-grading" tabindex="-1"><h2>Scoring from the original run</h2>'+
    '<p>'+link("Run "+esc(repeat.sourceId.slice(0,8)),"run/"+encodeURIComponent(repeat.sourceId),"link")+' · '+series+'</p>'+
    readinessIssue+(checks.length?'<ul class="gc-attached-list">'+checks.join("")+'</ul>':'<p>No grader versions were pinned.</p>')+
    (pins.inspection?'<p>Answer inspection · No quality verdict.</p>':'')+
    (pins.hasKey?'<p>The graders will reuse the original private answer key.</p>':'')+
    '<button type="button" class="quiet" data-repeat-customize>Change graders for the next run version</button></section>';
}
function workflowRecord(id:string) {
  return (state.prompts || []).find(p => p.id === id) || (current?.manifest?.approvedPrompt?.id===id ? current.manifest.approvedPrompt : null);
}
function useWorkflowPrompt(p:UiApproved, revise:boolean, sourceRunId:string|null, source?:UiRunDetail) {
  const w = plannerState(p.mode);
  Object.assign(w, {structuredOutput:!!p.outputSchema,objective:p.objective,metrics:p.requestedMetrics || "",domain:p.domainSource==="user" ? p.domain : "",inputCap:p.inputCap?.toString()??"",outputCap:p.outputCap?.toString()??"",datasetId:p.datasetId||"",parentId:p.id,sourceRunId});
  if (p.mode === "dataset") {
    const d = state.datasets.find(d=>d.id===p.datasetId);
    if (!d) { message("The dataset snapshot for this version is unavailable."); return; }
    packId=d.pack; datasetId=d.id;
  }
  if (!revise) w.approved = p;
  else {
    w.chosenMetrics = (p.metrics || []).join("\n");
    w.criteria = (p.requirements || []).join("\n");
  }
  workflows[p.mode] = w;
  if(source){
    leaveQuickSetup();
    w.sampling=samplingFromRun(source.manifest.parameters);
    w.repeat={sourceId:source.manifest.id,requestId:crypto.randomUUID(),pins:repeatPins(source)};
    modelSelections.quick={...emptySelection(),lanes:[source.manifest.candidates[0]?.id ?? null,source.manifest.candidates[1]?.id ?? null]};
  } else if(p.mode==="quick" && !revise) recoverQuickLineup(p);
  else {resetModelSelection(p.mode);if(p.mode==="quick")leaveQuickSetup();}
  return true;
}
async function openWorkflowPrompt(p:UiApproved, revise:boolean, sourceRunId:string|null = null, repeatId?:string, lineageParentId?:string, fromAgents=false) {
  const prior=workflows[p.mode],stillHere=currentVisit();
  if(prior.busy){message("Wait for the current evaluation setup operation to finish.");return;}
  const active=currentDraftMode()===p.mode && mountedIsDirty(p.mode);
  const allowed=active?await confirmNavigationLoss(navigationLoss(),"Open prompt",p.mode):
    await allowPageReplacement("Discard and open prompt",unapprovedWorkflowLoss(prior));
  if(!allowed || !stillHere() || (!active && prior!==workflows[p.mode]))return;
  let source:UiRunDetail|undefined;
  let targetScope:UiCandidateScope=fromAgents?"agents":workflowMode()===p.mode?activeScopes[p.mode]:"models";
  const iterationId=repeatId ?? lineageParentId ?? sourceRunId;
  const continuing=!!iterationId && (prior.repeat?.sourceId ?? prior.lineageParentId ?? prior.sourceRunId)===iterationId && currentDraftMode()===p.mode;
  let previousSampling=continuing?prior.sampling:undefined;
  let previousVisual=continuing?visualBindings(prior.visualEvidence):undefined;
  let iterationLanes=continuing?[...modelSelections[p.mode].lanes]:undefined;
  if(repeatId){
    try {
      source=current?.manifest.id===repeatId ? current : await api.detail(repeatId);
      targetScope=manifestScope(source.manifest);
      if(source.manifest.mode!=="quick" || source.manifest.approvedPrompt?.id!==p.id || ["running","queued"].includes(source.status))
        throw Error("Choose a finished Quick compare with this approved prompt.");
    }catch(error){if(stillHere())message(errorText(error));return;}
    if(!stillHere() || (!active && workflows[p.mode]!==prior))return;
  }
  if(!repeatId && iterationId && !continuing) {
    try {
      const record=current?.manifest.id===iterationId ? current : await api.detail(iterationId);
      targetScope=manifestScope(record.manifest);
      previousSampling=samplingFromRun(record.manifest.parameters);
      previousVisual=visualBindings(record.manifest.visualEvidence);
      iterationLanes=[record.manifest.candidates[0]?.id ?? null,record.manifest.candidates[1]?.id ?? null];
    } catch(error){if(stillHere())message(errorText(error));return;}
    if(!stillHere() || (!active && workflows[p.mode]!==prior))return;
  }
  activateScope(p.mode,targetScope);
  if (!useWorkflowPrompt(p,revise,sourceRunId,source)) return;
  if(previousSampling && (!source || continuing))workflows[p.mode].sampling={...previousSampling};
  if(previousVisual || source)workflows[p.mode].visualEvidence=previousVisual ?? visualBindings(source?.manifest.visualEvidence);
  workflows[p.mode].lineageParentId=lineageParentId ?? repeatId ?? sourceRunId ?? undefined;
  if(iterationLanes && !source){
    modelSelections[p.mode].lanes=iterationLanes;
    if(p.mode==="quick" && !revise)rememberQuickLineup();
  }
  detachWorkbenchDraft(p.mode);
  if (visibleHash === "#"+modeRoute(p.mode)) render(true); else navigateAfterDecision(modeRoute(p.mode));
}
function workflowRunSummary(m:UiManifest, status:string) {
  const p=m.approvedPrompt;
  if (!p) return "";
  return '<section class="wf-panel wf-run-plan"><div class="wf-section-head"><div><small class="wf-eyebrow">Approved evaluation · v' +
    esc(p.version) + '</small><h2>' + esc(p.objective) + '</h2></div>'+tag(p.domain)+'</div><h3>Proposed business metrics</h3>' + metricList(p.metrics) +
    '<small>'+esc(capLabel(p))+'</small><details class="wf-options"><summary>Scoring and prompt versions</summary><div class="wf-options-body"><p>'+
    esc([m.pack?.scorer,...(m.graders || []).map(g=>g.name+" v"+g.version)].filter(Boolean).join(" · ") || "No grader was selected for this run.")+
    '</p><p>Prompt revision '+esc(p.version)+' · '+esc(m.promptHash || p.id)+'</p>'+planningDetails(p)+'</div></details>'+
    (["completed","failed","canceled"].includes(status) ? promptActions(p,{runId:m.id,reviseLabel:m.guardrailFailure?"Revise prompt for this limit":"Revise the approved prompt"}) : '')+'</section>';
}
function structuredOutputSummary(run:UiRunDetail) {
  if(!run.manifest.approvedPrompt?.outputSchema)return "";
  const rows=run.manifest.candidates.map(candidate=>{
    const index=run.results.findIndex(result=>result.candidateId===candidate.id);
    const result=run.results[index];
    const check=result?.structuredOutputCheck;
    const label=check ? check.valid ? "Conforms" : "Does not conform" : "Not checked";
    const response=index>=0 ? link("View response","run/"+encodeURIComponent(run.manifest.id)+"/"+index,"link") : "";
    return [esc(candidateName(candidate,candidate.id)),esc(label),esc(check?.message ?? (result?.error ? "The candidate request failed." : "No validation result was recorded.")),response];
  });
  return '<section class="wf-panel wf-structure-result" aria-label="JSON output validation"><h2>JSON output validation</h2>'+
    '<p>Each response is checked against the approved field names and types. Your graders assess the content.</p>'+
    table(["Candidate","Schema check","Details","Response"],rows)+'</section>';
}
function workflowCaseSummary(m:UiManifest, r:UiResult) {
  if (!m.approvedPrompt) return "";
  const spec=m.invocations?.find(i=>i.candidateId===r.candidateId);
  const actual=r.telemetry || {};
  const input=r.inputBudget;
  return '<div class="wf-panel wf-run-plan"><h3>Inference settings</h3><dl class="catalog-facts"><dt>Model adapter</dt><dd>'+
    esc([spec?.adapter,spec?.template].filter(Boolean).join(" · ") || "Unrecorded")+'</dd><dt>Input tokens</dt><dd>'+
    esc(actual.input_tokens ?? "Unreported")+'</dd><dt title="'+cacheUsageHint+'">Cached input tokens</dt><dd>'+esc(cachedInputLabel(actual.cached_input_tokens))+'</dd>'+
    (input?'<dt>Checked input</dt><dd>'+esc(input.tokens+(input.cap!=null?" of "+input.cap:"")+" · "+input.source)+'</dd>':'')+'<dt>Output tokens</dt><dd>'+
    esc(actual.output_tokens ?? "Unreported")+(m.tokenBudget?.outputCap ? ' · limit '+esc(m.tokenBudget.outputCap) : '')+
    '</dd><dt>Device energy (est.)</dt><dd>'+deviceEnergyReading(actual.device_power,m.candidates.find(c=>c.id===r.candidateId)?.provider)+'</dd></dl></div>';
}
function workflowDesignInput(w:UiWorkflow) {
  return {
    mode: w.mode, requestId:w.activity?.requestId, objective: w.objective.trim(), metrics: w.metrics.trim(),
    ...(w.mode==="quick" && w.structuredOutput!==undefined && {structuredOutput:w.structuredOutput}),
    ...(w.chosenMetrics !== null && {measures:{metrics:metricLines(w.chosenMetrics),criteria:metricLines(w.criteria)}}),
    ...(w.suggestion && {suggestionId:w.suggestion.id}),
    ...(w.domain && {domain:w.domain}), ...(w.inputCap && {inputCap:Number(w.inputCap)}),
    ...(w.outputCap && {outputCap:Number(w.outputCap)}), ...(w.mode==="dataset" && {datasetId:w.datasetId}),
    ...(w.parentId && {parentId:w.parentId}), ...(w.sourceRunId && {sourceRunId:w.sourceRunId})
  };
}
function showCurrentWorkflow(w:UiWorkflow) {
  return activeWorkflow()===w;
}
const planningRequests=new Map<string,UiWorkflow>();
function updatePlanningActivity(w:Pick<UiWorkflow,"activity"|"busy">,event:UiPlanningEvent,body:HTMLElement|null,status:HTMLElement|null):void {
  const activity=w.activity;
  if (!activity || activity.requestId!==event.requestId) return;
  const index = activity.calls.findIndex(call => call.queryId === event.queryId);
  if (index < 0) activity.calls.push(event);
  else if (activity.calls[index].status === "running") activity.calls[index] = event;
  else return;
  if (body) {
    const expanded = body.querySelector("details")?.open;
    const focusedSummary = document.activeElement === body.querySelector(".ai-earlier summary");
    body.innerHTML = planningActivityBody(w);
    const earlier = body.querySelector("details");
    if (earlier && expanded) earlier.open = true;
    if (focusedSummary) earlier?.querySelector("summary")?.focus({preventScroll:true});
  }
  const announcement=[event.stage,event.model,planningOutcome[event.status]].join(" · ");
  if (status && status.textContent!==announcement) status.textContent = announcement;
}
window.dash?.onPlanningStage?.(event => {
  if(event.mode==="grader"){updateGraderActivity(event);return;}
  const w=planningRequests.get(event.requestId);
  if(!w || (w.busy!=="design" && w.busy!=="suggest" && w.busy!=="optimize" && w.busy!=="simulate"))return;
  const visible=showCurrentWorkflow(w);
  updatePlanningActivity(w,event,visible ? document.getElementById("wf-query") : null,visible ? document.getElementById("wf-progress") : null);
});
type WorkflowTextField = "objective"|"metrics"|"chosenMetrics"|"criteria"|"inputCap"|"outputCap"|"reviewPrompt"|"reviewMetrics";
const workflowFields:Record<string,WorkflowTextField|undefined> = {
  "wf-objective":"objective","wf-metrics":"metrics","wf-chosen-metrics":"chosenMetrics","wf-criteria":"criteria","wf-input-cap":"inputCap",
  "wf-output-cap":"outputCap","wf-prompt":"reviewPrompt","wf-review-metrics":"reviewMetrics"
};
document.addEventListener("input", e => {
  if (!textInput(e.target)) return;

  const w = activeWorkflow();
  if(w?.clarification && !w.busy && e.target.id==="wf-clarification-reply"){
    w.clarification={...w.clarification,reply:e.target.value};
    updateQuickPromptButtons(w);
    return;
  }
  if(w && !w.busy && (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) && (onQuickEditorInput(w,e.target,e) || onSimulationReviewInput(w,e.target)))return;
  if(w && !w.busy && w.draft?.outputSchema) {
    const field=e.target.id==="wf-json-input" ? "JSON input" : e.target.id==="wf-json-schema" ? "Required output schema" : null;
    if (field) {
      const status=document.getElementById("wf-json-edit-status");
      if (e.target.value.length>structuredEditorLimits[field]) {
        e.target.value=(field==="JSON input" ? w.reviewInput : w.reviewSchema) ?? "";
        if(status){status.hidden=false;status.textContent=sourceLengthError(field)+" Your previous edit was kept.";}
        return;
      }
      if (status) status.hidden=true;
    }
    if(e.target.id==="wf-json-input"){
      w.reviewInput=e.target.value;
      try {
        const input=readJsonObject(w.reviewInput,"JSON input");
        if(typeof input.task==="string")w.reviewPrompt=input.task;
      } catch { /* Incomplete JSON is valid while editing. Validate on approval. */ }
      const note=document.querySelector<HTMLElement>("[data-prompt-edit-note]");
      if(note)note.hidden=w.reviewPrompt.trim()===w.draft.prompt;
    }
    if(e.target.id==="wf-json-schema")w.reviewSchema=e.target.value;
    if (e.target.id==="wf-json-schema" || e.target.id==="wf-json-input") {
      const notes=document.querySelector("[data-schema-field-notes]");
      if (notes) notes.innerHTML=currentSchemaNotes(w);
      const preview=document.querySelector("#wf-request-preview[open] [data-exact-messages]");
      if (preview) preview.innerHTML='<p>Input or schema edited.</p><button type="button" class="quiet" data-refresh-exact>Update exact preview</button>';
    }
  }
  if(w?.optimization && ["wf-json-schema","wf-json-input","wf-prompt"].includes(e.target.id)){
    delete w.optimization;
    const controls=document.getElementById("wf-opt-control");
    if(controls)controls.innerHTML=optimizationControl(w);
  }
  const key = workflowFields[e.target.id];
  if (w && key && !w.busy) {
    const changed = w[key] !== e.target.value;
    w[key] = e.target.value;
    const owner=activeGraderPlanning();
    if(changed && owner?.planner===w){
      if(key==="objective")owner.objectiveEdited=true;
      if(key==="metrics")owner.metricsEdited=true;
    }
    if (changed && (key === "chosenMetrics" || key === "criteria" || key === "reviewMetrics")) {
      const note=document.querySelector<HTMLElement>("[data-metric-edit-note]");
      if (note) note.hidden=key==="reviewMetrics" && w.draft ? sameMeasureText(w.reviewMetrics,w.draft.metrics) : !suggestionEdited(w);
    }
    if (changed && key === "reviewPrompt" && w.draft) {
      const note=document.querySelector<HTMLElement>("[data-prompt-edit-note]");
      if (note) note.hidden=w.reviewPrompt.trim()===w.draft.prompt;
    }
    if (key === "objective") {
      if (changed) invalidateSuggestions(w);
      if(w.mode==="quick" && !owner)updateQuickPromptButtons(w);
      const suggest = dashElement("#wf-suggest",HTMLButtonElement);
      if (suggest) suggest.disabled = !w.objective.trim();
      const simulate=dashElement("#wf-simulate-first",HTMLButtonElement);if(simulate)simulate.disabled=!w.objective.trim() || !selectedChallenges(w).length;
    }
  }
  if(w?.draft?.simulationMeasures && ["wf-json-input","wf-prompt"].includes(e.target.id)){
    const preview=document.getElementById("wf-sim-annotations");if(preview)preview.innerHTML=annotatedRequest(w);
  }
  const form=e.target.closest<HTMLFormElement>("form[data-wf-role]");
  if (form && e.target.name==="instructions") roleEdits.set(form.dataset.domain+"/"+form.dataset.role,
    {value:e.target.value,version:Number(form.dataset.version)});
});
document.addEventListener("change",e=>{
  if (!textInput(e.target)) return;

  const w=activeWorkflow();
  if(w?.mode==="quick" && !w.busy && e.target instanceof HTMLInputElement && e.target.id==="wf-structured")
    w.structuredOutput=e.target.checked;
  if (w && !w.busy && e.target.name==="wf-domain" && w.domain !== e.target.value) {
    w.domain=e.target.value;
    invalidateSuggestions(w);
  }
  if(w?.clarification && (e.target.name==="wf-domain" || e.target.id==="wf-structured"))updateQuickPromptButtons(w);
  if (w?.mode==="dataset" && ["pack","ds"].includes(e.target.id)) { w.domain=""; w.error=""; invalidateSuggestions(w); }
});
document.addEventListener("submit", async e=>{
  if (!(e.target instanceof HTMLFormElement)) return;

  const form=e.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.matches("[data-wf-role]")) {
    e.preventDefault();
    if (form.dataset.saving) return;
    const {domain,role,version}=form.dataset;
    form.dataset.saving="true";
    const instructionsField=requireElement("[name=instructions]",HTMLTextAreaElement,form);
    const instructions=instructionsField.value;
    if (!domain || !role) return;
    const button=requireElement("button[type=submit]",HTMLButtonElement,form);
    button.disabled=true; instructionsField.disabled=true;
    try {
      await api.saveDomainRole({domain,role,instructions,expectedVersion:Number(version)});
      roleEdits.delete(domain+"/"+role);
      if (trail()[0]==="roles") {await render(); message("Agent version saved.");}
    } catch(error) { inlineError(form,error); }
    finally { delete form.dataset.saving; button.disabled=false; instructionsField.disabled=false; }
    return;
  }
  const anotherVariation=form.id==="wf-approval-form" && e.submitter instanceof HTMLButtonElement && e.submitter.value==="another-variation";
  const design=form.id==="wf-design-form" || anotherVariation;
  if (!design && form.id!=="wf-approval-form") return;
  e.preventDefault();
  const w=activeWorkflow();
  const retryCriteria=e.submitter instanceof HTMLButtonElement && e.submitter.value==="retry-criteria";
  if (!w || w.busy || (!retryCriteria && !form.reportValidity())) return;
  const answering=design && e.submitter instanceof HTMLButtonElement && e.submitter.value==="answer";
  const useAvailable=design && e.submitter instanceof HTMLButtonElement && e.submitter.value==="use-available" && awaitingObjectiveDetail(w);
  const question=(answering || useAvailable) && awaitingObjectiveDetail(w)?w.clarification:undefined;
  const answer=answering?question?.reply?.trim():undefined;
  if(design && !anotherVariation && !useAvailable && (answering ? !answer : awaitingObjectiveDetail(w))){
    dashElement("#wf-clarification-reply",HTMLTextAreaElement)?.focus();return;
  }
  const answers=[...(question?.answers ?? [])];
  if(question && answer)answers.push({missing:question.missing,answer});
  if (design && !w.objective.trim()) {$("#wf-objective",form).focus();return;}
  if (!design && !w.draft?.outputSchema && !w.reviewPrompt.trim()) {$("#wf-prompt",form).focus();return;}
  const intent=e.submitter instanceof HTMLButtonElement ? e.submitter.value : "";
  const suggest=design && intent==="suggest";
  const optimize=!design && intent==="simulate" && w.mode==="quick";
  const criteria=!design && !activeGraderPlanning() && w.draft?.workflowVersion===2 && (retryCriteria || intent==="generate-criteria" || (intent==="" && (w.quickStep ?? quickReached(w))===1));
  const reuseCriteria=criteria && !retryCriteria && w.draft?.criteriaStage==="review";
  const firstSimulation=intent==="simulate-first" && w.mode==="quick" && !activeGraderPlanning();
  w.error="";
  const grader=activeGraderPlanning();
  if (design || optimize || firstSimulation || (criteria && !reuseCriteria)) {
    w.activity={requestId:crypto.randomUUID(),startedAt:Date.now(),calls:[]};
    planningRequests.set(w.activity.requestId,w);
  }
  const submittedId=w.activity?.requestId;
  const inputIdentity=()=>JSON.stringify([workflowDesignInput(w),w.visualEvidence,w.clarification,w.draft?.draftId,w.difficulties,w.reviewPrompt,w.reviewInput,w.reviewSchema,w.reviewPairs,w.revisionInstruction,w.reviewBindings,w.quickStep]);
  const submittedInput=inputIdentity();
  const stillCurrent=()=>activeWorkflow()===w && w.activity?.requestId===submittedId && inputIdentity()===submittedInput;
  w.busy=reuseCriteria ? "review" : suggest || criteria ? "suggest" : firstSimulation ? "simulate" : optimize ? "optimize" : design ? "design" : "approve";
  requireElement("fieldset",HTMLFieldSetElement,form).disabled=true;
  const refreshPreparation=async()=>{
    if(grader)repaintGradeDesigner(workspaceGradeScope,true);
    else await render();
  };
  void refreshPreparation().then(() => {
    if ((design || optimize || firstSimulation || (criteria && !reuseCriteria)) && showCurrentWorkflow(w) && w.busy)
      document.getElementById("wf-activity")?.scrollIntoView({block:"nearest"});
  });
  try {
    if(criteria && w.draft){
      if(!reuseCriteria && !api.generateSuccessCriteria)throw Error("Save the draft, quit DASH and reopen it to generate success criteria.");
      if(sourceChanged(w))throw Error("Restore the original case facts or edit the objective before generating success criteria.");
      if(!w.reviewPrompt.trim())throw Error("Enter the candidate prompt before generating success criteria.");
      const contract=quickStructuredApproval(w);
      if(contract.input && contract.outputSchema){
        // This local serialization check uses the same validator as dispatch, without inference.
        await api.previewStructuredPrompt({input:contract.input,outputSchema:contract.outputSchema});
        if(!stillCurrent())return;
      }
      if(reuseCriteria){w.quickStep=undefined;return;}
      const prior=quickBusinessRows(w).filter(row=>(retryCriteria || row.source==="operator") && (row.metric.trim() || row.criterion.trim())).map(row=>({
        metric:row.metric,criterion:retryCriteria && row.source==="scenario"?"":row.criterion,
      }));
      if(prior.some(row=>!row.metric.trim()))throw Error("Give the edited pass condition a measure name on the Success criteria step before generating again.");
      const draft=await api.generateSuccessCriteria({draftId:w.draft.draftId,requestId:submittedId,...(prior.length && {measures:prior})});
      if(!stillCurrent())return;
      if(draft.workflowVersion!==2 || draft.criteriaStage!=="review" || !draft.successCriteria || draft.successCriteria.some(row=>row.kind!=="business"))
        throw Error("The planning service returned an incompatible criteria draft. Save your prompt, quit DASH and reopen it to continue.");
      if(w.activity && draft.planningAttempts)w.activity.calls=draft.planningAttempts.filter(call=>call.requestId===submittedId);
      w.draft=draft;syncReviewPairs(w,draft.successCriteria);w.quickStep=undefined;
    } else if (suggest) {
      if (!api.suggestMetrics) throw Error("Reopen DASH to use Suggest Metrics.");
      const task=workflowDesignInput(w);
      delete task.suggestionId;
      const result = await api.suggestMetrics(task);
      if(!stillCurrent())return;
      const parent=w.parentId ? workflowRecord(w.parentId) : null;
      if (w.activity && result.planningAttempts) w.activity.calls=result.planningAttempts.filter(a=>a.requestId===w.activity?.requestId);
      if(parent && !w.suggestion && parent.domain!==result.domain) {
        // The service already reconciled the submitted pairs with their original domain.
        w.chosenMetrics=result.metrics.join("\n");w.criteria=result.criteria.join("\n");
      } else {
        w.chosenMetrics = mergeSuggestions(w.chosenMetrics ?? w.metrics, w.suggestion?.metrics, result.metrics);
        w.criteria = mergeSuggestions(w.criteria, w.suggestion?.criteria, result.criteria);
      }
      w.suggestion = result;
    } else if(firstSimulation){
      if(!api.generateSimulation)throw Error("Save your draft, quit DASH completely and reopen it to generate a simulated request.");
      const prior=w.draft,request=workflowDesignInput(w);
      const pairs=currentReviewPairs(w);
      if(prior && pairs.length){
        const business=pairs.filter(row=>row.kind==="business");
        request.measures={metrics:business.map(r=>r.metric),criteria:business.map(r=>r.criterion)};
      }
      const contract=structuredApproval(w);
      if(prior && w.reviewPrompt!==prior.prompt && reconstructedSimulation(w)?.map(part=>part.text).join("")!==w.reviewPrompt){
        const replace=await confirmNavigationLoss("your edits to the full request wording. The next version uses the original business record"+(contract.input?" with your reviewed JSON schema and named inputs":""),"Regenerate from the original record");
        if(!replace || !stillCurrent())return;
      }
      const reply=await api.generateSimulation({...request,mode:"quick",difficulties:selectedChallenges(w),
        ...(contract.input && contract.outputSchema && {reviewedContract:{input:contract.input,outputSchema:contract.outputSchema}}),
        ...(prior && {priorDraftId:prior.draftId}),...(w.revisionInstruction?.trim() && {revisionInstruction:w.revisionInstruction.trim()})});
      if(!stillCurrent())return;
      if(reply.clarification){
        acceptPlanningQuestion(w,reply.clarification);
        return;
      }
      if(!reply.draft){
        w.error=reply.reason || "The simulated request could not be generated. Review the objective and try again.";
        if(!prior && reply.measures.length){
          const retained=reply.measures.filter(row=>row.kind==="business");
          w.chosenMetrics=retained.map(r=>r.metric).join("\n");w.criteria=retained.map(r=>r.criterion).join("\n");
        }
      }else{
        const draft=reply.draft;
        delete w.clarification;
        if(contract.input && (!sameReviewedJson(contract.input.inputs,draft.input?.inputs) || !sameReviewedJson(contract.outputSchema,draft.outputSchema)))
          throw Error("The planning service returned a different JSON contract. Your reviewed edits are still here. Save this draft and reopen DASH before regenerating it.");
        delete w.simulationEdits;delete w.optimization;
        w.reviewInput=draft.input?JSON.stringify(draft.input,null,2):undefined;
        w.reviewSchema=draft.outputSchema?JSON.stringify(draft.outputSchema,null,2):undefined;
        w.draft=draft;w.reviewPrompt=draft.prompt;w.simulationNotice=reply.reason===draft.promptRationale?.reason ? undefined : reply.reason;
        const reviewed=prior ? retainedChallengeChecks(pairs,reply.measures,prior,draft) : reply.measures;
        syncReviewPairs(w,reviewed);
        if(prior && pairs.some(row=>row.kind!=="business" && row.source==="operator"))w.simulationNotice=[w.simulationNotice,"Your customized challenge checks were retained. Review them against the new wording."].filter(Boolean).join(" ");
        w.difficulties=[...draft.simulation?.difficulties ?? selectedChallenges(w)];
        if(w.activity && draft.planningAttempts)w.activity.calls=draft.planningAttempts.filter(call=>call.requestId===submittedId);
      }
    } else if (design) {
      const sequential=w.mode==="quick" && !grader;
      if(!sequential && !api.designPrompt)throw Error("The planning service is unavailable in this session. Reopen DASH to load the domain agents.");
      if(sequential && !api.generatePrompt)throw Error("Save your edits and reopen DASH to generate a prompt separately from its measures.");
      const request=workflowDesignInput(w);
      if(sequential){delete request.measures;delete request.suggestionId;request.metrics="";}
      const prior=w.draft;
      const reuseContract=prior?.workflowVersion===2 && sameQuickContractBasis(w,prior);
      if(sequential && prior?.workflowVersion===2){
        const newBasis=answers.length>0 || w.objective.trim()!==prior.objective.trim() || w.domain!==(prior.domainSource==="user"?prior.domain:"");
        const losses=[
          w.reviewPrompt!==prior.prompt && "your edits to the generated prompt wording",
          !reuseContract && editedQuickContract(w,prior) && "your edited JSON bindings and response schema",
          newBasis && quickBusinessRows(w).some(row=>row.source==="operator") && "the success criteria for the previous objective",
        ].filter(Boolean);
        if(losses.length && (!await confirmNavigationLoss(losses.join(" and "),"Generate a new prompt") || !stillCurrent()))return;
      }
      const contract=reuseContract && prior.outputSchema?quickStructuredApproval(w):{};
      const visualEvidenceId=sequential?w.visualEvidence?.find(ref=>ref.caseId==="prompt")?.evidenceId:undefined;
      if(sequential && visualEditorState(w).operation)throw Error("Wait for the attachment before generating the prompt.");
      const requestedChallenges=useAvailable?(question?.missing==="public-record"?selectedChallenges(w).filter(kind=>kind!=="false-premise"):[]):selectedChallenges(w);
      const reply=sequential ? await api.generatePrompt({...request,workflowVersion:2,difficulties:requestedChallenges,...(useAvailable && {useAvailable:true}),
        ...(visualEvidenceId && {visualEvidenceId}),...(answers.length && {planningAnswers:answers}),
        ...(reuseContract && {priorDraftId:prior.draftId}),
        ...(reuseContract && prior.criteriaStage==="review" && {reviewedSuccessCriteria:quickBusinessRows(w).map(({metric,criterion})=>({metric,criterion}))}),...(contract.input && contract.outputSchema && {reviewedContract:{input:contract.input,outputSchema:contract.outputSchema}})}) : await api.designPrompt(request);
      if(!stillCurrent())return;
      if("kind" in reply){
        if(useAvailable && reply.missing===question?.missing)throw Error("Save this draft, quit DASH completely and reopen it to draft from the information you entered.");
        acceptPlanningQuestion(w,reply,answers);
        return;
      }
      const draft=reply;
      if(answers.length && (typeof draft.objective!=="string" || !draft.objective.trim() || draft.objective.length>12000 || draft.objective===request.objective))
        throw Error("Save your draft, quit DASH completely and reopen it to continue with your answer.");
      const retainedCriteria=prior?.criteriaStage==="review" && draft.criteriaStage==="review" && !!prior.criteriaBasisHash &&
        prior.criteriaBasisHash===draft.criteriaBasisHash && sameQuickContractBasis(w,prior);
      if(sequential && (draft.workflowVersion!==2 || (draft.criteriaStage!=="pending" && !retainedCriteria)))throw Error("Save your objective, quit DASH and reopen it to use the sequential Quick workflow.");
      if(contract.input && (!sameReviewedJson(contract.input.inputs,draft.input?.inputs) || !sameReviewedJson(contract.outputSchema,draft.outputSchema)))
        throw Error("The regenerated prompt returned different JSON bindings or schema. Your reviewed draft is still here. Save it, quit DASH and reopen it before retrying.");
      delete w.optimization;
      delete w.clarification;
      if(answers.length)w.objective=draft.objective;
      if (w.activity && draft.planningAttempts) w.activity.calls=draft.planningAttempts.filter(a=>a.requestId===w.activity?.requestId);
      w.reviewInput=draft.input ? JSON.stringify(draft.input,null,2) : undefined;
      w.reviewSchema=draft.outputSchema ? JSON.stringify(draft.outputSchema,null,2) : undefined;
      if(sequential){
        if(useAvailable)w.difficulties=[...draft.simulation?.difficulties ?? []];
        w.quickStep=retainedCriteria?1:undefined;w.sourceOffset=undefined;w.inlineMarks=undefined;
        w.reviewPairs=retainedCriteria ? [...(draft.successCriteria ?? quickBusinessRows(w))] : carriedBusinessEdits(w,draft);
        w.reviewBindings=draft.input?JSON.stringify(draft.input.inputs,null,2):undefined;
      }
      w.draft=draft; w.reviewPrompt=draft.prompt; w.reviewMetrics=draft.metrics.join("\n");
    } else if(optimize && w.draft) {
      if(!api.simulateDraft)throw Error("Save your draft, quit DASH completely and reopen it to use Simulate Real World.");
      const source={sourceId:w.draft.draftId,sourceText:w.reviewPrompt,sourceInput:w.reviewInput,sourceSchema:w.reviewSchema};
      const reply=await api.simulateDraft({difficulties:selectedChallenges(w),draftId:source.sourceId,requestId:w.activity?.requestId,prompt:w.reviewPrompt,...structuredApproval(w)});
      if(!stillCurrent())return;
      if(reply.draft)w.optimization={...source,draft:reply.draft};
      else w.error=reply.reason;
    } else {
      if (!w.draft) throw Error("No draft is available to approve.");
      const rows=w.draft.simulationMeasures ? currentReviewPairs(w) : undefined;
      if(rows && missingSimulationChecks(w))throw Error(missingSimulationChecks(w));
      const sequential=w.draft.workflowVersion===2 && !grader;
      const business=sequential?quickBusinessRows(w):undefined;
      if(sequential){
        if(w.draft.criteriaStage!=="review" || sourceChanged(w))throw Error("Review the original case facts and generate success criteria before approving.");
        const issue=quickCriteriaError(w);if(issue)throw Error(issue);
      }
      const approved=await api.approvePrompt({draftId:w.draft.draftId,prompt:sequential?w.reviewPrompt:w.reviewPrompt.trim(),metrics:business?business.map(row=>row.metric):metricLines(w.reviewMetrics),
        ...(business && {successCriteria:business,metricCriteria:business.map(({metric,criterion})=>({metric,criterion}))}),
        ...(rows && {metricCriteria:rows.map(({metric,criterion})=>({metric,criterion})),simulationMeasures:rows}),...(sequential?quickStructuredApproval(w):structuredApproval(w))});
      if(!stillCurrent())return;
      w.approved=approved;w.quickStep=undefined;
      if(grader){
        if(!state.prompts.some(p=>p.id===w.approved?.id))state.prompts=[w.approved,...state.prompts];
        await proposeReviewedGraders(grader);
      } else if (workflows[w.mode]===w) {
        if((w.lineageParentId || selectedAgentLanes(w.mode).length) && selectedModels(w.mode).length) {
          if(w.mode==="quick")rememberQuickLineup();else rememberDatasetSetup();
        } else if (w.mode==="quick") recoverQuickLineup(w.approved);
        else resetModelSelection(w.mode);
      }
    }
  } catch(error) {if(stillCurrent())w.error=errorText(error);}
  finally {
    if(submittedId)planningRequests.delete(submittedId);
    if(w.activity?.requestId!==submittedId)return;
    w.busy="";
    if (showCurrentWorkflow(w)) {
      await refreshPreparation();
      if(awaitingObjectiveDetail(w) && !w.error && !grader){
        const reply=dashElement("#wf-clarification-reply",HTMLTextAreaElement);
        reply?.focus({preventScroll:true});
        document.getElementById("wf-clarification")?.scrollIntoView({block:"nearest"});
      }else if(!w.error && !grader && w.draft?.workflowVersion===2 && !w.approved){
        document.querySelector<HTMLElement>(criteria?'[data-business-field="metric"], #wf-add-business':'#wf-prompt')?.focus({preventScroll:true});
      }
      if(!w.clarification || w.error)(w.error ? document.querySelector('[role="alert"]') : document.querySelector(criteria?"#wf-business-checks, #wf-generate-criteria":firstSimulation?"#wf-sim-annotations, #wf-simulate-first":optimize?"#wf-opt-control":suggest?"#wf-measures":w.approved?(grader?"[data-gd-scope] .gd-proposals":"#setup"):"#wf-prompt, #wf-json-input"))?.scrollIntoView({block:"nearest"});
    }
  }
});
document.addEventListener("click", async e=>{
  if (!(e.target instanceof Element)) return;

  const chip=e.target.closest<HTMLButtonElement>("button[data-difficulty]");
  if(chip){
    const w=activeWorkflow(),choice=challengeChoices.find(c=>c.id===chip.dataset.difficulty);
    if(!w || w.busy || !choice)return;
    const choices=selectedChallenges(w);
    w.difficulties=choices.includes(choice.id)?choices.filter(id=>id!==choice.id):[...choices,choice.id];
    chip.setAttribute("aria-pressed",String(w.difficulties.includes(choice.id)));
    if(w.clarification)updateQuickPromptButtons(w);
    const button=document.querySelector<HTMLButtonElement>("#wf-optimize, #wf-simulate-first, #wf-sim-regenerate");
    if(button)button.disabled=!w.difficulties.length || (button.id==="wf-simulate-first" && !w.objective.trim());
    markDraftInput(e);
    return;
  }
  const adjust=e.target.closest<HTMLButtonElement>("[data-sim-add],[data-sim-remove]");
  if(adjust){
    const w=activeWorkflow();if(!w?.draft?.simulationMeasures || w.busy)return;
    const rows=currentReviewPairs(w).slice(),kind=adjust.dataset.simAdd;
    if(kind==="business" || kind==="ambiguity" || kind==="noise" || kind==="false-premise"){
      if(rows.length>=8){message("Review or remove an existing measure before adding another.");return;}
      rows.push({kind,metric:"",criterion:"",source:"operator"});
    }else{const i=Number(adjust.dataset.simRemove);if(!Number.isInteger(i) || i<0 || i>=rows.length)return;rows.splice(i,1);}
    syncReviewPairs(w,rows);
    const section=document.getElementById("wf-sim-checks");if(section)section.outerHTML=simulationCheckPanel(w);
    (kind ? document.querySelector<HTMLElement>('[data-sim-measure="'+(rows.length-1)+'"]') : document.querySelector<HTMLElement>('[data-sim-add]'))?.focus();
    markDraftInput(e);return;
  }
  const optChoice=e.target.closest<HTMLButtonElement>("[data-opt-choice]");
  if(optChoice){
    const w=activeWorkflow();if(!w || w.busy)return;
    const pending=pendingOptimization(w);if(!pending)return;
    if(optChoice.dataset.optChoice==="use"){
      w.draft=pending.draft;w.reviewPrompt=pending.draft.prompt;
      if(pending.draft.input)w.reviewInput=JSON.stringify(pending.draft.input,null,2);
    }
    delete w.optimization;
    await render();
    document.querySelector<HTMLButtonElement>("#wf-optimize")?.focus();
    return;
  }
  const stepButton=e.target.closest<HTMLButtonElement>("button[data-wf-step]");
  if(stepButton){
    const mode=workflowMode();
    const step=Number(stepButton.dataset.wfStep);
    if(!mode || (step!==0 && step!==1 && step!==2 && step!==3))return;
    const w=workflows[mode];
    if(sequentialQuick(w)){
      if(w.busy || step>quickReached(w))return;
      if(!w.approved && step>0 && w.quickStep===0 && w.draft && (!sameQuickObjectiveSettings(w,w.draft) ||
        !sameReviewedJson([...(w.difficulties ?? [])].sort(),[...(w.draft.simulation?.difficulties ?? [])].sort()))){
        w.error="Generate a prompt for the changes you made to the objective or its settings.";await render();return;
      }
      if(!w.approved && step===2 && sourceChanged(w)){w.error="Restore the original facts before reviewing success criteria.";await render();return;}
      w.error="";w.quickStep=step<quickReached(w) && step!==3?step:undefined;
      await render(true);document.getElementById(step===0?"wf-objective":step===1?"wf-prompt":step===2?"wf-approve":"setup")?.focus({preventScroll:true});
      return;
    }
    const reached=reachedStep(w);
    if(w.busy || step>reached || !await allowPageReplacement("Leave this step") || !stepButton.isConnected)return;
    w.viewedStep=step<reached && (step===0 || step===1) ? step : undefined;
    await render(true);
    const current=document.querySelector<HTMLElement>(".wf-steps [aria-current]");
    if(current){current.tabIndex=-1;current.focus({preventScroll:true});}
    return;
  }
  const reloadRole=e.target.closest("button[data-wf-restore]")?.closest("form");
  if (reloadRole && !reloadRole.dataset.saving) {
    roleEdits.delete(reloadRole.dataset.domain+"/"+reloadRole.dataset.role); await render(); return;
  }
  const cancel = e.target.closest<HTMLButtonElement>("#wf-cancel-design");
  if (cancel) {
    cancel.disabled = true;
    try { await api.cancelDesign(activeWorkflow()?.activity?.requestId); }
    catch (error) { if(cancel.isConnected)inlineError(cancel.closest("form") || $("#screen"),error);cancel.disabled = false; }
    return;
  }
  const changeDomain=e.target.closest<HTMLButtonElement>("[data-open-planning-domain]");
  if(changeDomain){
    const form=changeDomain.closest("form"),radio=form?.querySelector<HTMLInputElement>('[name="wf-domain"]:checked');
    const panel=radio?.closest("details");
    if(panel && radio){panel.open=true;radio.focus();}
    return;
  }
  const example=e.target.closest<HTMLButtonElement>("[data-wf-example]");
  if (example) {
    const mode=workflowMode();
    const field=dashElement("#wf-objective",HTMLTextAreaElement);
    if (!mode || !field || workflows[mode].busy) return;
    const examples=objectiveExamples(mode),sample=examples.find(item=>item.id===example.dataset.wfExample);
    if(!sample)return;
    const replacement=sample.objective,current=field.value;
    if (current===replacement) {field.focus();return;}
    const isStarter=examples.some(item=>item.objective===current);
    if (current.trim() && !isStarter) {
      const stillHere=currentVisit();
      if (!await confirmNavigationLoss("your current task objective","Replace objective") || !stillHere() ||
          !field.isConnected || field.value!==current || workflows[mode].busy) return;
    }
    if(workflows[mode].clarification){
      delete workflows[mode].clarification;
      document.querySelector(".wf-clarification")?.remove();
    }
    field.value=replacement;
    field.dispatchEvent(new Event("input",{bubbles:true}));
    field.focus();
    return;
  }
  if(e.target.closest("[data-repeat-customize]") && workflows.quick.repeat && workflows.quick.approved){
    await openWorkflowPrompt(workflows.quick.approved,false,workflows.quick.repeat.sourceId);
    return;
  }
  const button=e.target.closest<HTMLButtonElement>("[data-wf-use],[data-wf-revise],[data-wf-edit],[data-wf-reset],#wf-fixture");
  if (!button) return;
  const id=button.dataset.wfUse || button.dataset.wfRevise;
  if (id) {
    const p=workflowRecord(id);
    if (p) await openWorkflowPrompt(p, !!button.dataset.wfRevise, button.dataset.sourceRun || null,button.dataset.repeatRun,button.dataset.lineageRun,button.hasAttribute("data-for-agents"));
    else message("This saved prompt could not be loaded.");
    return;
  }
  const w=activeWorkflow();
  if (!w || w.busy) return;
  const mode=w.mode;
  if (button.id==="wf-fixture") {
    const stillHere=currentVisit();button.disabled=true;
    try {
      const id=await api.start({mode:"dataset",datasetId:w.datasetId,candidateIds:[state.fixtureId],graderIds:[],animation:!matchMedia("(prefers-reduced-motion: reduce)").matches});
      if (stillHere() && showCurrentWorkflow(w)) location.hash="run/"+id;
    } catch(error) {w.error=errorText(error);if(stillHere())await render();}
    finally { button.disabled=false; }
    return;
  }
  const editedReview=button.hasAttribute("data-wf-edit") && w.draft && (w.reviewPrompt!==w.draft.prompt ||
    w.reviewMetrics!==w.draft.metrics.join("\n") || (w.draft.outputSchema && w.reviewSchema!==JSON.stringify(w.draft.outputSchema,null,2)) ||
    (w.draft.input && w.reviewInput!==JSON.stringify(w.draft.input,null,2)));
  if (!await allowPageReplacement("Discard and continue",editedReview?"unsaved changes to the reviewed prompt":
    button.hasAttribute("data-wf-reset")?unapprovedWorkflowLoss(w):"") || !button.isConnected)return;
  if (button.hasAttribute("data-wf-reset") && workflows[mode]===w) {workflows[mode]=plannerState(mode);detachWorkbenchDraft(mode);if (mode==="quick")leaveQuickSetup();}
  else if (button.hasAttribute("data-wf-edit")) {w.viewedStep=undefined;w.draft=null;w.error="";}
  if(activeGraderPlanning()?.planner===w)repaintGradeDesigner(workspaceGradeScope,true);
  else await render(true);
  dashElement("#wf-objective",HTMLTextAreaElement)?.focus();
});
