"use strict";

const runStageOrder=["input","candidates","graders","execute"] as const;

function readRunStage(value:unknown):RunStage|undefined {
  return runStageOrder.find(stage=>stage===value);
}
function runInputReady(w:UiWorkflow) {
  return !!w.approved || (w.mode==="dataset" && !!dataset() && !w.variant && !w.parentId && !w.draft);
}
function currentRunStage(w:UiWorkflow):RunStage {
  if(!runInputReady(w) || w.viewedStep!==undefined || w.quickStep!==undefined)return "input";
  return w.runStage ?? (w.approved?"candidates":"input");
}
function stageAfterOutcome(w:UiWorkflow):RunStage {
  const ids=selectedModels(w.mode);
  const ready=activeScopes[w.mode]==="agents" && ids.length>=1 && ids.length<=2 &&
    !selectedCandidateUnavailable(w.mode) && !visualLaunchIssue(w) && selectedAgentLanes(w.mode).length===ids.length &&
    selectedAgentLanes(w.mode).every(agent=>!capacityIssue(agent,w.approved));
  return ready?"graders":"candidates";
}
function runStageName(w:UiWorkflow,stage:RunStage) {
  if(stage==="candidates")return activeScopes[w.mode]==="agents"?"Choose agents":activeScopes[w.mode]==="legacy-mixed"?"Choose candidates":"Choose models";
  return {input:"Define outcome",graders:"Choose graders",execute:"Execute"}[stage];
}
function runStageRail(w:UiWorkflow) {
  const current=currentRunStage(w),ready=runInputReady(w);
  return '<nav class="run-stages" aria-label="Evaluation stages"><ol>'+runStageOrder.map((stage,i)=>{
    const locked=stage!=="input" && !ready;
    return '<li><button type="button" data-stage-target="'+stage+'"'+(stage===current?' aria-current="step"':'')+
      (locked?' disabled aria-describedby="run-stage-help"':'')+'><span aria-hidden="true">'+(i+1)+'</span>'+runStageName(w,stage)+'</button></li>';
  }).join("")+'</ol></nav>'+(!ready?'<p id="run-stage-help" class="stage-help">'+(w.mode==="dataset" && !w.variant?"Choose a GDPval work sample or a saved dataset to continue.":"Approve the task and its scoring criteria to choose candidates.")+'</p>':'');
}
function stageSurface(w:UiWorkflow,stage:RunStage,body:string,kind="") {
  if(!body)return "";
  return '<div class="run-stage-surface '+kind+'" data-stage-surface="'+stage+'"'+(stage===currentRunStage(w)?'':' hidden')+'>'+body+'</div>';
}
type SetupProblem={message:string;stage?:RunStage;field?:string;action?:string};
function setupProblem(message:string,stage?:RunStage,field?:string,action?:string):SetupProblem {
  return {message,stage,field,action};
}
function graderProblem(message:string,field="#qc-grading",action="Review graders"):SetupProblem {
  return setupProblem(message,"graders",field,action);
}
function runProblem(mode:UiMode):SetupProblem|null {
  return mode==="quick"?quickSetupProblem():datasetSetupProblem();
}
function problemAction(problem:SetupProblem|null) {
  return problem?.stage?'<button type="button" class="setup-recovery" data-fix-setup>'+esc(problem.action ?? "Review this step")+' →</button>':"";
}
function launchStatus(mode:UiMode,problem:SetupProblem|null,ready:string) {
  const state=problem?(problem.stage?"blocked":"waiting"):"ready";
  return '<div class="setup-outcome" data-problem-state="'+state+'"><div><strong id="qc-launch-state" role="status">'+esc(problem?.message ?? ready)+'</strong>'+
    '<span data-problem-action>'+problemAction(problem)+'</span></div><small id="qc-setup-counts">'+esc(mode==="quick"?quickSetupCounts(quickGradeSummary().coverage):datasetCaseCount())+'</small></div>';
}
function refreshLaunchStatus(problem:SetupProblem|null,ready:string) {
  const status=document.getElementById("qc-launch-state");
  if(!status)return;
  const box=status.closest<HTMLElement>("[data-problem-state]");
  if(box)box.dataset.problemState=problem?(problem.stage?"blocked":"waiting"):"ready";
  status.textContent=problem?.message ?? ready;
  const action=box?.querySelector<HTMLElement>("[data-problem-action]");
  const current=action?.querySelector("button");
  if(action){
    if(!problem?.stage)action.replaceChildren();
    else if(current)current.textContent=(problem.action ?? "Review this step")+" →";
    else action.innerHTML=problemAction(problem);
  }
}
function stageActions(w:UiWorkflow,back?:RunStage,next?:RunStage) {
  return '<div class="run-stage-actions">'+(back?'<button type="button" class="stage-back" data-stage-target="'+back+'">← Back to '+(back==="input"?"outcome":back==="graders"?"graders":runStageName(w,back).replace("Choose ",""))+'</button>':'')+
    (next?'<button type="button" class="stage-next primary-action" data-stage-target="'+next+'">'+(next==="execute"?"Review and execute":runStageName(w,next))+' →</button>':'')+'</div>';
}
function executionGrading(w:UiWorkflow) {
  if(!w.repeat && usesGdpvalScoring(w.mode)){
    const quick=w.mode==="quick",plan=quick?quickGradePlan():undefined;
    const options=quick?plan?.options:datasetGradingChoices;
    if(!options)return '<p data-gdpval-execute>Review the GDPval judge and grading checks before starting.</p>';
    const selected=quick?new Set(quickGradePayload(plan).graderIds):datasetGradeSelection(activeDatasetGraderScope());
    const judgeId=datasetCaseJudge(w),judge=localChatJudges().find(m=>m.loaded && m.id===judgeId);
    const conflict=judge && judgeOverlap(w.mode,caseJudgeConflicts(w),judgeId);
    const status=plan?.inspectionOnly?"Answer inspection · GDPval source scoring is off.":
      !judge?"Choose an independent local judge for the GDPval source criteria.":conflict ||
      gdpvalScoreName+" · Opik G-Eval · "+judge.model+" · pass at 80% of each case’s selected points.";
    const names=(items:UiGrader[])=>items.map(g=>g.name+" v"+g.version).join(", ");
    const extra=options.available.filter(g=>selected.has(g.id) && !options.automatic.some(a=>a.id===g.id));
    return '<div data-gdpval-execute><strong>'+esc(status)+'</strong>'+
      (options.automatic.length?'<p>Automatic checks · '+esc(names(options.automatic))+'</p>':'')+
      (extra.length?'<p>Supplemental graders · '+esc(names(extra))+'</p>':'')+'</div>';
  }
  const rules=w.repeat?.pins?.graders.map(g=>g.name+" v"+g.version) ?? scoreCriteria(w.mode).map(row=>row.label);
  if(rules.length)return '<ul>'+rules.map(rule=>'<li>'+esc(rule)+'</li>').join("")+'</ul>';
  if(w.mode==="quick")return esc(quickGradeSummary().coverage || "Review grader selection");
  if(pack()?.kind!=="reference")return esc(pack()?.scorer || "Scenario scoring");
  const snapshot=dataset();if(!snapshot)return "Choose a dataset";
  switch(datasetScoringMethod(snapshot)){
    case "case-judge":return "Case reference and rubric";
    case "exact-reference":return "Exact reference match";
    default:return "Selected graders";
  }
}
function executionSummary(w:UiWorkflow) {
  const ids=selectedModels(w.mode),roster=rosterModels(),cases=w.mode==="quick"?1:dataset()?.count ?? 0;
  const names=ids.map(id=>{
    const model=roster.find(c=>c.id===id);
    return '<li><strong>'+esc(candidateName(model,id))+'</strong>'+ (model?'<small>'+esc(model.flow?.endpoint || model.endpoint || model.provider)+'</small>':'')+'</li>';
  });
  return '<dl class="execution-facts"><div><dt>Input</dt><dd>'+esc(w.approved?approvedTaskTitle(w.approved):dataset()?.name || "Saved cases")+
    '<small>'+cases+(cases===1?' case':' cases')+'</small></dd></div><div><dt>'+runStageName(w,"candidates").replace("Choose ","Selected ")+'</dt><dd>'+
    (names.length?'<ul>'+names.join("")+'</ul>':'Select a candidate')+'</dd></div><div><dt>Grading</dt><dd>'+
    executionGrading(w)+'</dd></div></dl>';
}
function focusOutcomeNextStage(mode:UiMode) {
  const target=currentRunStage(workflows[mode])==="graders"
    ? document.querySelector<HTMLElement>('.run-stages [aria-current="step"]')
    : document.querySelector<HTMLElement>('[data-picker-mode="'+mode+'"] .picker-heading h2');
  if(target){target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:"nearest"});}
}
async function showRunStage(w:UiWorkflow,stage:RunStage,focus=true) {
  if((stage!=="input" && !runInputReady(w)) || w.busy)return;
  if(stage!=="input" && pendingGdpvalChoice(w))return;
  const app=document.querySelector<HTMLElement>('[data-guided-run="'+w.mode+'"]');
  if(!app)return;
  const preparing=!app.querySelector('[data-stage-surface="execute"]');
  if(stage!=="input"){
    if(pendingPanelReads.delete(w)){
      const status=app.querySelector<HTMLElement>("[data-panel-status]");
      if(status)status.textContent="";
    }
    for(const picker of app.querySelectorAll<HTMLDetailsElement>("[data-gdpval-mode]")){
      cancelVariation(picker);
      if(picker.querySelector("[data-gdpval-case]") && gdpvalReads.delete(picker))gdpvalStatus(picker,"");
    }
  }
  w.runStage=stage;
  if(stage!=="input"){w.quickStep=undefined;w.viewedStep=undefined;}
  if(w.mode==="quick")rememberQuickLineup();else rememberDatasetSetup();
  if(preparing && stage!=="input")await render(true);
  else {
    for(const section of app.querySelectorAll<HTMLElement>("[data-stage-surface]"))section.hidden=section.dataset.stageSurface!==stage;
    for(const button of app.querySelectorAll<HTMLButtonElement>(".run-stages [data-stage-target]")){
      if(button.dataset.stageTarget===stage)button.setAttribute("aria-current","step");else button.removeAttribute("aria-current");
    }
    const summary=app.querySelector<HTMLElement>("[data-execution-summary]");
    if(stage==="execute" && summary)summary.innerHTML=executionSummary(w);
  }
  if(focus){
    const active=document.querySelector<HTMLElement>('.run-stages [aria-current="step"]');
    active?.focus({preventScroll:true});active?.scrollIntoView({block:"nearest"});
  }
}
async function focusSetupProblem(mode:UiMode,problem:SetupProblem) {
  if(!problem.stage)return;
  await showRunStage(workflows[mode],problem.stage,false);
  const stage=document.querySelector<HTMLElement>('[data-stage-surface="'+problem.stage+'"]:not([hidden])');
  const field=problem.field?document.querySelector<HTMLElement>(problem.field):null;
  const target=field?.closest('[data-stage-surface="'+problem.stage+'"]:not([hidden])')?field:stage?.querySelector<HTMLElement>("h2, h3, button");
  if(!target)return;
  for(let details=target.closest("details");details;details=details.parentElement?.closest("details") ?? null)details.open=true;
  if(target.tabIndex<0)target.tabIndex=-1;
  target.focus({preventScroll:true});
  target.scrollIntoView({block:"center"});
}
document.addEventListener("click",event=>{
  if(!(event.target instanceof Element))return;
  const fix=event.target.closest("[data-fix-setup],[data-fix-grader]"),active=workflowMode();
  if(fix && active){
    const issue=fix.hasAttribute("data-fix-grader") && active==="quick"?quickGradingProblem(quickGradePlan()):runProblem(active);
    if(issue)void focusSetupProblem(active,issue).catch(error=>message(errorText(error)));
    return;
  }
  const button=event.target.closest<HTMLButtonElement>("button[data-stage-target]"),mode=button?.closest<HTMLElement>("[data-guided-run]")?.dataset.guidedRun;
  const stage=readRunStage(button?.dataset.stageTarget);
  if(stage && isRunMode(mode) && !button?.disabled)void showRunStage(workflows[mode],stage).catch(error=>message(errorText(error)));
});
document.addEventListener("invalid",event=>{
  const field=event.target;
  if(!(field instanceof HTMLElement))return;
  const panel=field.closest<HTMLElement>("[data-stage-surface][hidden]");
  const stage=readRunStage(panel?.dataset.stageSurface),mode=panel?.closest<HTMLElement>("[data-guided-run]")?.dataset.guidedRun;
  if(stage && isRunMode(mode))void showRunStage(workflows[mode],stage,false);
},true);
