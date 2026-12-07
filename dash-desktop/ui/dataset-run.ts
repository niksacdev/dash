"use strict";

function datasetCaseDetails(row:UiCase,pack?:UiPack|null,snapshot?:UiDataset) {
  const prompt = row.messages ? box("Model-visible conversation", row.messages) : row.prompt ?
    box("Case prompt", row.prompt) : box("Shared scenario instruction", pack?.system || "");
  const answer = row.reference ?? row.gold;
  const source=row.source_locator;
  let attribution="";
  if(gdpvalSnapshot(snapshot) && isRecord(source) && typeof source.occupation==="string" && typeof source.taskId==="string"){
    const label=source.kind==="gdpval-content-v1"?"OpenAI GDPval":source.kind==="dash-gdpval-variation-v1"?
      (source.arm==="control"?"Published control":"Reviewed wording variation · "+(Array.isArray(source.conditions)?source.conditions:[source.condition]).filter((kind):kind is UiVariationKind=>allVariationKinds.some(k=>k===kind)).map(kind=>conditionNames[kind]).join(" + ")):"";
    if(label)attribution='<p class="wf-hint">'+esc(label)+' · '+esc(source.occupation)+' · '+esc(source.taskId)+'</p>';
  }
  return attribution+prompt + (row.input != null ? box("Case input",row.input) : "") +
    (answer == null && !row.rubric && !row.sme_rationale ? '<p class="muted">The selected grader defines success for this case.</p>' : '<details class="wf-options"><summary>Held-out grading evidence</summary><div class="wf-options-body">' +
    (answer != null ? box("Expected response",answer) : "") +
    (row.sme_rationale ? box("SME rationale",row.sme_rationale) : "") +
    (row.rubric ? box("Case success criteria",row.rubric) : "") + '</div></details>');
}

function datasetImportHelp(packId:string) {
  if (packId !== "reference") return '<small>Use this scenario’s input and gold fields. For your own prompts and SME responses, choose Prompt and reference evaluation.</small>';
  return '<details class="wf-options"><summary>JSONL case format</summary><div class="wf-options-body">' +
    '<p>Each line defines one test. Use a prompt or a chat messages array ending in a user message. Supply a reference answer or case rubric for the local judge. For inputs evaluated entirely by a saved grader, leave both fields out. The judge can also use an SME rationale.</p>' +
    '<pre>'+esc(JSON.stringify({case_id:"inspection-01",dataset_version:"1.0",split:"development",prompt:"A lot measures 10.04 mm. The upper limit is 10.03 mm. What should receiving do?",reference:"Hold the lot for review.",sme_rationale:"The measurement exceeds the upper limit by 0.01 mm.",rubric:"Credit a hold decision supported by the measurement. Accept equivalent wording."}))+
    '</pre><small>Use development or holdout for split. All cases in a file share the same version and split.</small></div></details>';
}

function caseJudgeConflicts(w:UiWorkflow) {
  return w.mode==="quick"?quickGradePlan()?.options?.modelCandidateConflicts:datasetGradingChoices?.modelCandidateConflicts;
}
function datasetCaseJudge(w:UiWorkflow) {
  if(w.caseJudgeId)return w.caseJudgeId;
  return defaultChatJudge(localChatJudges().filter(m=>!judgeOverlap(w.mode,caseJudgeConflicts(w),m.id)))?.id ?? "";
}
function caseJudgeOptions(w=workflows.dataset) {
  const pool=localChatJudges().filter(m=>m.loaded),id=datasetCaseJudge(w);
  return opt("",id && !pool.some(m=>m.id===id)?"Unavailable judge · "+id:"Load Gemma or choose an independent local judge",id)+
    pool.map(m=>gradingOption(m.id,m.model,id,judgeOverlap(w.mode,caseJudgeConflicts(w),m.id))).join("");
}
function caseJudgePicker(w:UiWorkflow) {
  const source=w.approved?.gdpvalSource || (w.mode==="dataset" && gdpvalSnapshot(dataset()));
  return '<label class="field"><span>'+ (source?'Independent local judge for the GDPval text rubric':'Opik G-Eval judge for SME references and case rubrics')+
    '</span><select name="caseJudgeId" required>'+caseJudgeOptions(w)+'</select></label><small>'+
    (source?'DASH scores the written response against the applicable source criteria. File creation and formatting are outside this score.':
    'The judge scores the answer against each case and explains its decision. A score of 0.80 passes.')+'</small>';
}

let datasetScorerChoices=new Map<string,string>();
function datasetScoringMethod(d:UiDataset) {
  if(gdpvalSnapshot(d))return "case-judge";
  const chosen=datasetScorerChoices.get(d.id);
  if (chosen) return chosen;
  if (readGraderAttachment("dataset:"+d.id)?.ids.length) return "selected-graders";
  const withoutGuidance=datasetGradingChoices?.casesWithoutGuidance ?? d.casesWithoutReference;
  if (!withoutGuidance) return "case-judge";
  if (!d.casesWithRubric && datasetGradingChoices?.literalAnswerCount===d.count) return "exact-reference";
  return "selected-graders";
}
function missingCaseExamples(ids:string[]|undefined){return ids?.length?" Missing in "+ids.join(", ")+".":"";}
function datasetGraderEvidenceIssue(grader:UiGrader,options:UiGraderOptions|null,total:number) {
  const setup=options?.setupIssues?.[grader.id] || savedJudgeIssue("dataset",options,grader);
  if(setup)return setup;
  // The main process validates the full inventory, including an explicitly clean panel.
  if(automotivePanelRule(grader))return options?.setupIssues ? "" : "Restart DASH to verify each private panel inventory.";
  if(inspectionDecisionRule(grader)){
    const count=grader.ruleKey==="inspection-active-range" ? options?.inspectionRangeCount : options?.inspectionCaseCount;
    if(count===undefined)return "Restart DASH to verify the inspection facts for this grader.";
    return count<total ? grader.name+" has verified inspection facts for "+count+" of "+total+" cases. "+expectedAnswerHelp(grader)+missingCaseExamples(grader.ruleKey==="inspection-active-range"?options?.missingEvidenceCases?.range:options?.missingEvidenceCases?.inspection) : "";
  }
  if (!needsGraderReference(grader)) return "";
  const field=referenceFieldFor(grader);
  if (field && !options?.fieldCoverage) return "Restart DASH to check whether each expected answer contains the JSON field "+field+".";
  const count=field ? (options?.fieldCoverage && Object.hasOwn(options.fieldCoverage,field) ? options.fieldCoverage[field] : 0) : options?.expectedAnswerCount;
  if (count===undefined && options?.hasReferences!==false)
    return "Restart DASH to verify how many cases have expected answers for this grader.";
  const requirement=field ? "a verified value for "+field : "an expected answer";
  const missing=options?.missingEvidenceCases;
  if ((count ?? 0)<total) return grader.name+" needs "+requirement+" for every case. "+(count ?? 0)+" of "+total+
    " have one."+missingCaseExamples(field?missing?.fields[field]:missing?.reference)+" Add the missing answers in a new dataset version, remove the grader, or disable its automatic use in Graders.";
  return "";
}
function referenceScoringIssue() {
  if(datasetGradingRead.snapshot!==dataset()?.id || !datasetGradingChoices || datasetGradingChoices.scoringVersion!==1)return datasetGradingRead.message || "Restart DASH to verify scoring coverage for this dataset.";
  const d=dataset();
  if(!d)return "";
  const selected=datasetGradeSelection(activeDatasetGraderScope());
  const explicitlySelected=(datasetGradingChoices?.available || []).filter(g=>selected.has(g.id));
  const graders=[...(datasetGradingChoices?.automatic || []),...explicitlySelected];
  for (const grader of graders) {
    const issue=datasetGraderEvidenceIssue(grader,datasetGradingChoices,d.count);
    if (issue) return issue;
  }
  if (pack()?.kind!=="reference" || workflows.dataset.approved)return "";
  const method=datasetScoringMethod(d);
  if(method==="case-judge"){
    const judge=datasetCaseJudge(workflows.dataset);
    if(!judge || !localChatJudges().some(m=>m.loaded && m.id===judge))return "Choose an independent local judge, or use an applicable saved grader.";
    const issue=judgeOverlap("dataset",datasetGradingChoices.modelCandidateConflicts,judge);
    if(issue)return issue;
  }
  const withoutGuidance=datasetGradingChoices?.casesWithoutGuidance ?? d.casesWithoutReference;
  if(method==="exact-reference")return (datasetGradingChoices?.literalAnswerCount ?? d.count-d.casesWithoutReference)<d.count || d.casesWithRubric ?
    "Exact matching needs an expected answer on every case and no case rubrics." : "";
  if(method==="case-judge")return withoutGuidance ? "Some cases have neither an expected answer nor a scoring rule. Choose a saved grader with its own criteria." : "";
  const meaningful=graders.filter(g=>!(g.type==="catalog" && ["response-present","completion","json-valid"].includes(g.ruleKey || "")));
  if(d.casesWithRubric && !explicitlySelected.some(g=>g.type==="judge" || (g.type==="opik" && (g.evidenceView ?? "case")==="case") ||
    (g.type==="decision" && (g.decisionView ?? "case")==="case")))
    return "Choose a rubric-aware judge to score the case-specific instructions.";
  if(withoutGuidance && !meaningful.some(g=>g.type==="field" || automotivePanelRule(g) || (!needsGraderReference(g) && (hasAgentTraceLanes("dataset") || (g.type!=="trajectory" && !g.requiredEvidence?.includes("trajectory"))))))
    return "Choose a grader that can score the input and response without a reference, such as Opik Usefulness.";
  return meaningful.length ? "" : "Choose a saved grader or enable a compatible cross-industry grader in the library.";
}
function datasetGradingProblem():SetupProblem|null {
  const issue=referenceScoringIssue();
  if(!issue)return null;
  const w=workflows.dataset,d=dataset(),judge=datasetCaseJudge(w);
  if(d && !w.approved && datasetScoringMethod(d)==="case-judge" &&
    (!localChatJudges().some(m=>m.loaded && m.id===judge) || judgeOverlap("dataset",caseJudgeConflicts(w),judge)))
    return graderProblem(issue,'[name="caseJudgeId"]',"Choose judge");
  return graderProblem(issue);
}
function datasetScoreReadiness() {
  const d=dataset(),options=datasetGradingChoices;
  if(!d || !options)return "";
  const ids=datasetGradeSelection(activeDatasetGraderScope()),mode=datasetScoringMethod(d);
  const selected=[...options.automatic,...options.available.filter(g=>ids.has(g.id))].filter(g=>!options.diagnosticIds?.includes(g.id));
  const checks:ScoreSetupCheck[]=selected.map(g=>({label:g.name,correction:datasetGraderEvidenceIssue(g,options,d.count)}));
  if(pack()?.kind!=="reference")checks.unshift({label:"Scenario check"});
  else if(mode!=="selected-graders")checks.unshift({label:mode==="exact-reference"?"Exact reference match":"Case reference and rubric",correction:referenceScoringIssue() || (mode==="case-judge" && !models().some(m=>m.loaded)?"Choose a local judge":"")});
  return renderScoreLanes("dataset",checks);
}
function updateDatasetGradingControls() {
  refreshScorecard("dataset");
  const picker=dashElement("[name=caseJudgeId]",HTMLSelectElement);
  if(picker)picker.innerHTML=caseJudgeOptions(workflows.dataset);
  const preview=document.getElementById("dataset-score-readiness");
  if(preview)preview.innerHTML=datasetScoreReadiness();
  const note=document.getElementById("dataset-scoring-issue");
  if(note){const issue=referenceScoringIssue();note.textContent=issue;note.hidden=!issue;}
  updateDatasetLaunchControls();
}
function updateDatasetLaunchControls() {
  const go=dashElement("[data-picker-submit=dataset]",HTMLButtonElement);
  if(!go)return;
  const launchIssue=datasetSetupProblem();
  refreshLaunchStatus(launchIssue,"Ready to evaluate "+datasetCaseCount()+".");
  go.disabled=!!launchIssue;
}
function datasetScorerControl() {
  const d=dataset(),scenario=pack(),w=workflows.dataset;
  if(!d || !scenario || w.approved)return "";
  const method=datasetScoringMethod(d),reference=scenario.kind==="reference";
  if(gdpvalSnapshot(d))return '<input type="hidden" name="datasetScorer" value="case-judge">'+caseJudgePicker(w);
  return (reference ? '<label class="field"><span>Scoring method</span><select name="datasetScorer">'+
      opt("case-judge","Use Opik G-Eval on case references and rubrics",method)+
      opt("selected-graders","Use saved graders",method)+opt("exact-reference","Match the reference exactly",method)+'</select></label>'+
      (method==="case-judge" ? caseJudgePicker(w) : '') :
      '<div class="wf-options"><strong>Scenario grader</strong><p>'+esc(scenario.scorer)+' · '+esc(scenario.metrics.join(" · "))+'</p></div>');
}
function savedSnapshotLabel(d:UiDataset) {
  const source=d.writtenGdpval?"Written questions · ":d.publishedGdpval?"Original assignment · ":d.origin==="bundled"?"DASH synthetic fixture · ":"";
  return (d.metadata.family || d.name)+" · "+d.version+" · "+source+d.split+" · "+d.count+(d.count===1?" case":" cases");
}
function defaultDatasetForPack(pack:string){
  const choices=state.datasets.filter(d=>d.pack===pack);
  return choices.find(d=>d.writtenGdpval) ?? choices.find(d=>!d.publishedGdpval && !d.derivedGdpval);
}
function savedDatasetChoice() {
  const choices=state.datasets.map(d=>opt(d.id,savedSnapshotLabel(d),"")).join("");
  return '<details class="wf-options" data-own-open><summary data-use-saved-dataset>Use a saved dataset</summary><div class="wf-options-body">'+
    '<label class="field"><span>Saved dataset version</span><select data-saved-snapshot><option value="">Choose a snapshot</option>'+choices+'</select></label>'+
    link("Import JSONL or inspect a dataset","datasets","link")+'</div></details>';
}
function datasetRunPage(w:UiWorkflow) {
  const d=dataset(), scenario=pack(), reference=scenario?.kind==="reference";
  if (!d || !scenario) return stageSurface(w,"input",savedDatasetChoice()+automotiveExampleControl(w));
  const error=w.error?'<p class="wf-error" role="alert">'+esc(w.error)+'</p>':'';
  return '<section>'+error+
    '<form id="dataset-run-form" class="qc-workbench">'+stageSurface(w,"input",'<div class="dataset-case-setup"><h2>Evaluate saved cases</h2>'+pickers()+
    '<div class="wf-section-head"><p>'+esc(d.metadata.family)+' · '+esc(d.metadata.industry)+(d.origin==="bundled"?' · DASH synthetic fixture · '+esc(d.split):'')+' · '+esc(d.count)+' cases</p>'+
    link("Inspect prompts and references →","datasets/"+encodeURIComponent(d.id),"link")+'</div>'+
    '<p>'+esc(reference ? "Each candidate receives the prompt or conversation saved with each case." : "Each candidate receives the scenario instructions and the input saved with each case.")+
    (d.casesWithoutReference ? " This snapshot includes input-only cases. These need a grader with its own success criteria.</p>" : " The grader can use the held-out evidence after the candidate answers.</p>")+
    (gdpvalSnapshot(d)?'<p class="wf-hint" data-gdpval-attribution>'+esc(d.metadata.changeNote)+'</p>':"")+
    '<details class="wf-options"><summary>Token limits</summary><div class="cols">'+
    '<label class="field"><span>Max input tokens</span><input name="inputCap" type="number" min="1" max="1000000" value="'+esc(w.inputCap)+'" placeholder="Automatic"></label>'+
    '<label class="field"><span>Max output tokens</span><input name="outputCap" type="number" min="1" max="1000000" value="'+esc(w.outputCap)+'" placeholder="Automatic"></label></div></details>'+
    (!rosterModels().some(m=>!m.needsKey)?'<p class="wf-hint">Connect a candidate in '+link("Local runtimes","providers","link")+' or use Connect a model endpoint below to start this run.</p>':"")+
    '</div>')+runSetupControls("dataset")+'</form>'+stageSurface(w,"candidates",endpointForm("dataset"))+stageSurface(w,"input",
    (reference ? '' : '<div class="wf-actions"><button id="wf-variant" type="button">Test a prompt variant</button><small>Draft an alternate instruction for the same saved cases.</small></div>')+
    fixtureControl(w))+'</section>';
}

function plannerAttempts(p:UiPrompt) {
  if (!p.planningAttempts?.length) return "";
  const review=p.guidanceReview;
  const omitted=review?.omitted ? '<p>'+esc('Draft review removed '+review.omitted+' generated instruction'+(review.omitted===1?'':'s')+' ('+review.reasons.join(', ')+').')+'</p>' : '';
  const sources=[...new Set([review?.supplementSource,p.criteriaReview?.supplementSource].filter(Boolean))];
  const grounding=sources.length?'<p>'+esc('Additional guidance from '+sources.join(' and '))+'.</p>':'';
  return omitted+grounding+'<h3>Planning queries</h3>'+p.planningAttempts.map(planningQueryRow).join("");
}

function plannerSettingsPanel() {
  const s=state.plannerFallback;
  const models=state.servers.filter(server=>server.online).flatMap(server=>server.models).filter(model=>model.loaded===true && ["lmstudio","ollama"].includes(model.provider));
  const missing=s.scopeReviewer && !models.some(model=>model.id===s.scopeReviewer);
  return '<details class="wf-panel"><summary>Prompt creation and model settings</summary>'+
    '<form id="planner-fallback" class="wf-options-body"><p>DASH starts with local LFM3. Enabling this option allows paid requests to api.openai.com when local prompt preparation, metric suggestions or grader design cannot finish.</p>'+
    '<details><summary>What a planning request sends</summary><p>The selected OpenAI model receives agent instructions and the task brief, including text pasted into the objective, success measures and criteria. Depending on the stage, the brief includes the scenario contract, field names, token budgets, the expert’s proposed measures, or an earlier approved prompt and aggregate run results.</p></details>'+
    '<label class="field"><span>Local Noise reviewer</span><select name="scopeReviewer"><option value="">Use the planning model</option>'+
    (missing?'<option selected value="'+esc(s.scopeReviewer)+'">'+esc(s.scopeReviewer)+' · unavailable</option>':'')+
    models.map(model=>'<option value="'+esc(model.id)+'" '+(s.scopeReviewer===model.id?'selected':'')+'>'+esc(model.model)+' · '+esc(model.provider)+'</option>').join("")+
    '</select><small>A selected local model reviews generated distractions. The planning model still writes the prompt.</small></label>'+
    '<label class="choice"><input name="enabled" type="checkbox" '+(s.enabled?'checked':'')+'>Enable direct OpenAI fallback</label>'+
    '<label class="field"><span>OpenAI model ID</span><input name="model" required value="'+esc(s.model || "gpt-4.1-mini")+'"></label>'+
    '<label class="field"><span>API key for this session</span><input name="key" type="password" autocomplete="off" placeholder="'+(s.hasKey?'Key available':'Enter an OpenAI API key')+'"></label>'+
    '<small>The model preference persists. Keys entered here stay in memory.</small><div><button>Save planner settings</button></div></form></details>';
}

async function openNextDatasetVersion(id:string) {
  const prior=workflows.dataset,stillHere=currentVisit();
  if(prior.busy){message("Wait for the current dataset operation to finish.");return;}
  if(state.runLineageVersion!==1){message("Quit DASH completely and reopen the updated app to prepare a dataset version.");return;}
  const source=current?.manifest.id===id?current:await api.detail(id);
  const m=source.manifest,d=state.datasets.find(item=>item.id===m.datasetId);
  if(!stillHere() || workflows.dataset!==prior)return;
  if(m.mode!=="dataset" || m.fixture || !d || ["queued","running"].includes(source.status)){
    message("Open a finished live Dataset run with its original snapshot to prepare the next version.");return;
  }
  const read=await fetchDatasetGrading(d.id,m.approvedPrompt?.id ?? null);
  if(!stillHere() || workflows.dataset!==prior)return;
  if(!read.options){message(read.restart?read.message:read.message+" Choose Start next iteration to retry.");return;}
  const active=mountedIsDirty("dataset");
  const allowed=active?await confirmNavigationLoss("the current dataset setup","Open dataset version","dataset"):
    await allowPageReplacement("Open dataset version",unapprovedWorkflowLoss(prior));
  if(!allowed || !stillHere() || workflows.dataset!==prior)return;
  activateScope("dataset",manifestScope(m));
  if(m.approvedPrompt){
    if(!useWorkflowPrompt(m.approvedPrompt,false,id))return;
  } else workflows.dataset=plannerState("dataset");
  const w=workflows.dataset;
  packId=d.pack;datasetId=d.id;w.datasetId=d.id;w.lineageParentId=id;w.sampling=samplingFromRun(m.parameters);
  w.visualEvidence=visualBindings(m.visualEvidence);
  readDatasetSetup=true;missingDatasetSetup=false;
  w.inputCap=m.tokenBudget?.inputCap?.toString() ?? "";w.outputCap=m.tokenBudget?.outputCap?.toString() ?? "";
  modelSelections.dataset={...emptySelection(),lanes:[m.candidates[0]?.id ?? null,m.candidates[1]?.id ?? null]};
  applyDatasetGrading(read);
  const caseJudge=m.graders.find(g=>g.id.startsWith("case-judge/") || g.id.startsWith("gdpval-content-v1/"));
  if(caseJudge){datasetScorerChoices.set(d.id,"case-judge");w.caseJudgeId=caseJudge.judge?.id ?? "";}
  else if(m.datasetScorer)datasetScorerChoices.set(d.id,m.datasetScorer);
  else datasetScorerChoices.delete(d.id);
  const automatic=new Set(read.options.automatic.map(g=>g.id));
  const ids=m.graders.filter(g=>g!==caseJudge && !automatic.has(g.id)).map(g=>g.id);
  const scope=activeDatasetGraderScope();
  datasetGradeSelections.set(scope,new Set(ids));writeGraderAttachment(scope,ids);
  installScorecardDraft("dataset",scope,m.scorecard?{enabled:true,rows:m.scorecard.rows.map(row=>({...row,key:row.key===caseJudge?.id?"@case":row.key}))}:null);
  detachWorkbenchDraft("dataset");rememberDatasetSetup();navigateAfterDecision(modeRoute("dataset"));
}
document.addEventListener("click",async e=>{
  if (!(e.target instanceof Element)) return;

  const next=e.target.closest<HTMLButtonElement>("[data-dataset-next]");
  if(next?.dataset.datasetNext){
    next.disabled=true;
    try{await openNextDatasetVersion(next.dataset.datasetNext);}
    catch(error){if(next.isConnected)message(errorText(error));}
    finally{next.disabled=false;}
    return;
  }
  if(e.target.closest("[data-new-dataset-setup]")){await startFreshRun("dataset","new",[],activeScopes.dataset);return;}
  if(e.target.closest("#dataset-native")){await startFreshRun("dataset","dataset-instructions",[],activeScopes.dataset);return;}
  if (e.target.closest("#wf-variant")) { workflows.dataset.variant=true; workflows.dataset.error=""; await render(); }
});
document.addEventListener("input",e=>{
  if (!textInput(e.target)) return;

  if (e.target.form?.id==="dataset-run-form" && (e.target.name==="inputCap" || e.target.name==="outputCap"))
    {workflows.dataset[e.target.name]=e.target.value;rememberDatasetSetup();updateDatasetLaunchControls();}
});
document.addEventListener("change",async e=>{
  if (!textInput(e.target)) return;

  if(e.target.matches("[data-saved-snapshot]")){
    const id=e.target.value,chosen=state.datasets.find(d=>d.id===id);
    if(!chosen)return;
    const stillHere=currentVisit();
    packId=chosen.pack;datasetId=chosen.id;workflows.dataset.datasetId=chosen.id;
    applyDatasetGrading(pendingDatasetGrading(chosen.id));
    rememberDatasetSetup();
    paintWorkspace($("#screen"),datasetGradingFailure(),false);
    await render(true);
    if(stillHere() && datasetId===chosen.id)document.getElementById("ds")?.focus();
    return;
  }
  if (e.target.form?.id!=="dataset-run-form") return;
  const snapshot=dataset();if(!snapshot)return;
  if (e.target.name==="datasetScorer") { datasetScorerChoices.set(snapshot.id,e.target.value); render(); }
  if (e.target.name==="caseJudgeId") {workflows.dataset.caseJudgeId=e.target.value;rememberDatasetSetup();updateDatasetGradingControls();}
});
document.addEventListener("submit",async e=>{
  if (!(e.target instanceof HTMLFormElement)) return;

  const f=e.target;
  if (!["planner-fallback","dataset-run-form"].includes(f.id)) return;
  e.preventDefault();
  const btn=dashElement("button[type=submit]",HTMLButtonElement,f) || f.querySelector("button");
  if (!btn || btn.disabled || f.hasAttribute("data-nav-saved") || (f.id==="dataset-run-form" && (currentRunStage(workflows.dataset)!=="execute" || !canStartDataset()))) return;
  const stillHere=currentVisit(), workflow=workflows.dataset;
  btn.disabled=true;
  f.querySelector(":scope > [data-action-error]")?.remove();
  try {
    if (f.id==="planner-fallback") {
      const values={model:formText(f,"model"),key:formText(f,"key"),scopeReviewer:formText(f,"scopeReviewer"),enabled:requireElement("[name=enabled]",HTMLInputElement,f).checked};
      const unlock=lockNavigationWrite(f);
      try{await api.savePlannerFallback(values);}finally{unlock();}
      consumeSavedForm(f);if(stillHere()){await render();message("Planner preferences saved.");} return;
    }
    const d=dataset();
    if(!d)throw Error("Choose the dataset version before starting this run.");
    workflow.busy="start";
    const ids=selectedModels("dataset");
    const config:UiStartRun={mode:"dataset",datasetId:d.id,candidateIds:ids,graderIds:selectedGraderIds(),animation:!matchMedia("(prefers-reduced-motion: reduce)").matches};
    const scorer=formText(f,"datasetScorer");
    if (scorer) config.datasetScorer=scorer;
    if (config.datasetScorer==="case-judge") { config.datasetScorer="selected-graders"; config.caseJudgeId=formText(f,"caseJudgeId"); }
    for (const key of ["inputCap","outputCap"] as const) {
      const value=formText(f,key);
      if (value) config[key]=Number(value);
    }
    const consent=graderConsentById(config.graderIds,"this dataset run of "+d.count+" cases across "+ids.length+" candidates");
    if(!consent)return;
    const ownsSetup=launchOwnsSetup();
    if(!await verifyLaunchSharing(f) || !ownsSetup())return;
    const run=await api.start({...config,...visualLaunchFields(workflow),...consent,...samplingLaunch("dataset"),...launchWeights("dataset"),...versionLaunch(workflow)});
    workflow.error="";await finishRunLaunch(workflow,run,ownsSetup);
  } catch (err) {
    const msg=errorText(err);
    if (f.id==="dataset-run-form") {workflow.busy="";workflow.error=msg;if(stillHere() && workflows.dataset===workflow)await render();}
    else inlineError(f,err);
  } finally {
    if (f.id==="dataset-run-form") workflow.busy="";
    btn.disabled=f.hasAttribute("data-nav-saved");
  }
});
