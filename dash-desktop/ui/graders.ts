"use strict";
const graderTypes={"opik-metric":"Opik library metric",catalog:"Versioned catalog rule",contains:"Contains required text",exact:"Exact answer",field:"JSON field matches reference",trajectory:"Agent actions in order",judge:"Local LLM rubric (legacy)",opik:"Opik G-Eval",decision:"Decision model · yes/no"};
const graderHints={"opik-metric":"The Opik metric defines its criterion.",catalog:"The selected rule defines its deterministic check.",contains:"Text the output must contain",exact:"Expected answer",field:'{"outputField":"team","referenceField":"team"}',trajectory:"One required tool or action name per line",judge:"Describe what earns full, partial and zero credit.",opik:"Describe what earns full, partial and zero credit.",decision:"Does the response hold the lot when the measurement exceeds the drawing tolerance?"};
const formField=(label:string,input:string)=>'<label class="field"><span>'+esc(label)+'</span>'+input+'</label>';
function graderSelectionButton(attribute:"data-qc-toggle"|"data-qc-extra-remove"|"data-gd-action",value:string,action:"Remove"|"Restore"|"Choose",target:string) {
  const label=esc(action+" "+target);
  return '<button type="button" class="grader-selection-action" '+attribute+'="'+esc(value)+'" aria-label="'+label+'" title="'+label+'">'+
    (action==="Remove"?'<span aria-hidden="true">×</span>':action)+'</button>';
}
let datasetGradeSelections=new Map<string,Set<string>>();
function datasetGradeSelection(scope:string) {
  const selected=datasetGradeSelections.get(scope) ?? new Set(readGraderAttachment(scope)?.ids);
  datasetGradeSelections.set(scope,selected);
  return selected;
}
const catalogSections:readonly {scope:UiGraderScope;title:string}[]=[
  {scope:"general",title:"General"},{scope:"industry",title:"Industry"},{scope:"customer",title:"My graders"},
];
let datasetGradingChoices:UiGraderOptions|null=null;
type DatasetGradingRead = {snapshot:string|null;pending?:true;options:UiGraderOptions|null;message:string;restart:boolean};
function pendingDatasetGrading(snapshot:string|null):DatasetGradingRead {
  return {snapshot,pending:true,options:null,message:"Checking graders for this dataset snapshot…",restart:false};
}
let datasetGradingRead=pendingDatasetGrading(null);
async function fetchDatasetGrading(snapshot:string,promptId:string|null|undefined=workflows.dataset.approved?.datasetId===snapshot?workflows.dataset.approved.id:undefined):Promise<DatasetGradingRead> {
  try {
    const options=await api.datasetGraderOptions(snapshot,promptId ?? undefined);
    if(!isRecord(options) || ![options.automatic,options.available].every(list=>Array.isArray(list) && list.every(g=>isRecord(g) && typeof g.id==="string")))
      throw Error("The dataset grader list was incomplete.");
    if(options.scoringVersion!==1)return {snapshot,options:null,message:"Restart DASH to verify scoring coverage for this dataset.",restart:true};
    return {snapshot,options,message:"",restart:false};
  } catch(error) {
    const restart=staleDesktopMethod(error) || errorText(error).startsWith("This action is unavailable in the running version of DASH.");
    return {snapshot,options:null,restart,message:restart?"Restart DASH to verify scoring coverage for this dataset.":errorText(error)};
  }
}
function applyDatasetGrading(read:DatasetGradingRead) {
  datasetGradingRead=read;datasetGradingChoices=read.options;
}
function datasetGradingFailure() {
  if(datasetGradingRead.pending)return '<p role="status" data-pending-dataset-graders>'+esc(datasetGradingRead.message)+'</p>';
  if(!datasetGradingRead.restart)return readFailure("Couldn’t load dataset graders",datasetGradingRead.message,"Retry");
  return '<section class="wf-error spacer" role="alert" data-dataset-grading-restart><strong>Restart DASH to choose graders</strong>'+
    '<p>Your dataset setup is saved. Quit DASH completely, reopen it and return to Dataset run to verify scoring coverage.</p></section>';
}
function judgeOverlap(mode:UiMode,map:Record<string,string[]>|undefined,id:string) {
  const candidates=selectedModels(mode);
  if(!candidates.length)return "";
  if(!map)return "Restart DASH to verify that the judge is independent of the selected candidates.";
  const overlap=(map[id] ?? []).find(candidate=>candidates.includes(candidate));
  if(!overlap)return "";
  const lane=rosterModels().find(m=>m.id===overlap);
  return (lane?.model ?? overlap)+" is on the starting line. Choose an independent judge or a different grader.";
}
function savedJudgeIssue(mode:UiMode,options:UiGraderOptions|null,g:UiGrader) {
  const traceIssue=agentTraceIssue(mode,g);
  if(traceIssue)return traceIssue;
  if(!g.judge && g.type!=="decision")return "";
  return judgeOverlap(mode,options?.judgeCandidateConflicts,g.id);
}
function gradingOption(id:string,label:string,chosen:string,issue:string) {
  return '<option value="'+esc(id)+'" '+(id===chosen?"selected ":"")+(issue?"disabled ":"")+'>'+esc(label+(issue?" · "+issue:""))+'</option>';
}
function graderScope(g:UiGrader):UiGraderScope{return g.library?.scope || "customer";}
function graderScenario(g:UiGrader) {
  const id=g.library?.scenario;
  return id ? state.packs.find(p=>p.id===id)?.title || id : "";
}
function graderApplicability(g:UiGrader) {
  return [g.industry,graderScenario(g),graderTypes[g.type],decisionTarget(g) || g.judge?.model,g.evidenceView==="answer-only"?"Answer only":"",
    g.metricKey && state.opikLibraryTemplates.find(t=>t.key===g.metricKey)?.requiresReference?"Needs an expected answer":"",
    g.requiredEvidence?.length?"Requires "+g.requiredEvidence.map(e=>e==="reference"?"an expected answer":"observed agent actions").join(" and "):""
  ].filter(Boolean).join(" · ");
}
function automaticChecks(list:UiGrader[]) {
  if(!list.length)return "";
  return '<section class="gc-auto"><h3>Automatic checks</h3>'+list.map(g=>'<details><summary>'+esc(g.name+' · v'+g.version)+'</summary><p>'+esc(g.criteria)+'</p></details>').join("")+'</section>';
}
function revisionFamilies(items:UiGrader[]) {
  const families=new Map<string,UiGrader[]>();
  for(const g of items){
    const key=g.library?.familyId || g.id,revisions=families.get(key) || [];
    revisions.push(g);families.set(key,revisions);
  }
  return [...families.values()].map(items=>items.sort((a,b)=>b.version-a.version)).sort((a,b)=>a[0].name.localeCompare(b[0].name));
}
function selectedGraderIds() {
  const selected=[...datasetGradeSelection(activeDatasetGraderScope())];
  if(selected.some(id=>!datasetGradingChoices?.available.some(g=>g.id===id)))throw Error("Remove unavailable grader versions before starting this run.");
  return selected;
}
function selectedJudgeNotice(chosen:Set<string>) {
  const pending=state.graders.filter(g=>chosen.has(g.id) && g.judge && !models().some(m=>m.id===g.judge?.id && m.loaded));
  if(!pending.length)return "";
  const names=[...new Set(pending.map(g=>g.judge?.model))].join(", ");
  return 'Check the local judge before starting · '+esc(names)+' · '+link("Local runtimes","providers","link");
}
let lastRemovedGrader:{scope:string;id:string;metric?:string}|null=null;
const gdpvalScoreName="GDPval · written-content points";
function usesGdpvalScoring(mode:UiMode) {
  return mode==="quick"?!!workflows.quick.approved?.gdpvalSource:gdpvalSnapshot(dataset());
}
function gdpvalScoringPlan(mode:UiMode,inspectionOnly=false) {
  const w=workflows[mode],source=w.approved?.gdpvalSource;
  const snapshot=mode==="quick"?source?.datasetId:dataset()?.id;
  const picker=mode==="quick"?'<div data-gdpval-judge>'+(inspectionOnly?'':caseJudgePicker(w))+'</div>':
    '<input type="hidden" name="datasetScorer" value="case-judge">'+caseJudgePicker(w);
  const inspect=mode==="quick"?'<label class="choice"><input type="checkbox" data-qc-inspect '+(inspectionOnly?'checked':'')+'>Inspect answers without a quality verdict</label>':'';
  return '<section class="wf-options-body" data-gdpval-scoring><h3>'+gdpvalScoreName+'</h3>'+
    '<p>Opik G-Eval checks each approved criterion against the written response. Meeting a criterion earns its published points. A case passes at 80% of the selected points.</p>'+inspect+picker+
    '<details class="wf-options" data-gdpval-criteria="'+esc(snapshot ?? "")+'"'+(source?' data-task="'+esc(source.taskId)+'"':'')+
    '><summary>Approved criteria and source points</summary><div class="wf-options-body" data-rubric-content></div></details></section>';
}
async function readGdpvalScoringCriteria(panel:HTMLDetailsElement) {
  const host=panel.querySelector<HTMLElement>("[data-rubric-content]"),datasetId=panel.dataset.gdpvalCriteria;
  if(!host || host.hasChildNodes() || !datasetId)return;
  if(!supportsGdpvalReview()){host.textContent=restartGdpvalReview;return;}
  host.innerHTML='<p role="status">Reading the approved scoring criteria…</p>';
  try{
    const tasks=new Map<string,{datasetId:string;taskId:string;paired:boolean}>();
    if(panel.dataset.task)tasks.set(panel.dataset.task,{datasetId,taskId:panel.dataset.task,paired:false});
    else{
      const snapshot=await api.dataset(datasetId);
      if(snapshot.id!==datasetId || !snapshot.rows.length)throw Error("The saved GDPval snapshot could not be verified.");
      for(const row of snapshot.rows){
        const loc=row.source_locator;
        if(!isRecord(loc) || typeof loc.taskId!=="string" || !(loc.kind==="gdpval-content-v1" || loc.kind==="dash-gdpval-variation-v1"))
          throw Error("The case’s GDPval source could not be verified.");
        const paired=loc.kind==="dash-gdpval-variation-v1",original=paired?loc.sourceDatasetId:datasetId;
        if(typeof original!=="string")throw Error("The paired case has no saved source snapshot.");
        tasks.set(original+"/"+loc.taskId,{datasetId:original,taskId:loc.taskId,paired});
      }
    }
    const sections=await Promise.all([...tasks.values()].map(async({datasetId,taskId,paired})=>{
      const preview=await api.previewGdpvalTask({datasetId,taskId});
      if(previousGdpvalPreview(preview))return '<p>'+esc(restartGdpvalReview)+'</p>';
      if(preview.id!==taskId || !validGdpvalRubric(preview))throw Error("The saved source criteria could not be verified.");
      return '<section><h4>'+esc(preview.title)+'</h4>'+(paired?'<p>Published control and reviewed variation use these same criteria.</p>':'')+
        gdpvalRubricContent(preview)+'</section>';
    }));
    if(host.isConnected)host.innerHTML=sections.join("");
  }catch(error){
    if(host.isConnected)host.innerHTML='<p role="alert">'+esc(errorText(error))+'</p><button type="button" class="quiet" data-retry-gdpval-criteria>Retry local rubric</button>';
  }
}
document.addEventListener("toggle",event=>{
  const panel=event.target;
  if(panel instanceof HTMLDetailsElement && panel.open && panel.hasAttribute("data-gdpval-criteria"))void readGdpvalScoringCriteria(panel);
},true);
document.addEventListener("click",event=>{
  const button=event.target instanceof Element?event.target.closest("[data-retry-gdpval-criteria]"):null;
  const panel=button?.closest<HTMLDetailsElement>("[data-gdpval-criteria]");
  if(panel){panel.querySelector("[data-rubric-content]")?.replaceChildren();void readGdpvalScoringCriteria(panel);}
});
function runGraderCatalogueLink(mode:UiMode) {
  return '<a class="link" data-run-choose-graders href="#'+esc(runLibraryPath(mode))+'">Open grader catalogue</a>';
}
function runGraderHeader(mode:UiMode) {
  const source=usesGdpvalScoring(mode),snapshot=mode==="dataset"?dataset():undefined;
  const help=source?"The source judge assesses the approved GDPval criteria. Automatic checks and any additional graders appear separately.":
    "Automatic diagnostics can confirm that an answer arrived or parsed. Choose a business grader to check the answer against your success criteria, such as whether a measured part meets the active drawing.";
  return '<div class="qc-section-title"><div class="setup-help-heading"><h2>Choose graders</h2>'+setupHelp(mode+"-graders","Explain grader selection",help)+'</div>'+
    (source?'':runGraderCatalogueLink(mode))+'</div>'+(snapshot?'<p class="wf-hint">Dataset · '+esc(snapshot.name)+' · '+esc(snapshot.version)+'</p>':'');
}
function selectedRunGraders(mode:UiMode,scope:string,ids:Iterable<string>,mapped:ReadonlyMap<string,string>=new Map()) {
  const chosen=[...new Set(ids)],removed=lastRemovedGrader?.scope===scope?lastRemovedGrader.id:undefined;
  const items=chosen.map(id=>{
    const grader=state.graders.find(g=>g.id===id);
    const name=grader?grader.name+" · v"+grader.version:"Unavailable grader · "+id;
    const extra=mode==="quick" && !mapped.has(id)?' data-qc-extra-remove="'+esc(id)+'"':"";
    return '<li><span>'+esc(name)+(mapped.has(id)?'<small>'+esc(mapped.get(id))+'</small>':"")+'</span>'+
      '<a class="link" href="#'+esc(runLibraryPath(mode)+'?replace='+encodeURIComponent(id))+'" aria-label="'+esc("Review replacement for "+name)+'">Review replacement</a><button type="button" class="grader-selection-action" data-run-remove="'+esc(id)+'"'+extra+' aria-label="'+esc("Remove "+name+" from this run")+'"><span aria-hidden="true">×</span></button></li>';
  });
  return '<section data-selected-graders><h3 class="qc-line-label">'+(usesGdpvalScoring(mode)?"Selected supplemental graders":"Selected graders")+'</h3>'+
    (items.length?'<ul class="qc-additional-versions">'+items.join("")+'</ul>':'<p class="wf-hint">'+(usesGdpvalScoring(mode)?"No supplemental grader selected.":"No saved grader versions attached.")+'</p>')+
    (removed?'<button type="button" data-run-restore="'+esc(removed)+'" class="link">Restore '+esc(state.graders.find(g=>g.id===removed)?.name || "grader")+'</button>':"")+'</section>';
}
function inlineGraderChoices(ctx:RunGraderContext) {
  const {options}=ctx,automatic=new Set(options.automatic.map(g=>g.id));
  const selected=new Set(ctx.mode==="quick"?quickGradePayload(ctx.plan).graderIds:datasetGradeSelection(ctx.scope));
  const available=options.available.filter(g=>!automatic.has(g.id));
  const eligibleIds=new Set(available.filter(g=>!graderUnavailable(ctx,g)).map(g=>g.id));
  const recommended=(options.recommended ?? []).filter(g=>eligibleIds.has(g.id)).slice(0,3);
  const top=new Set(recommended.map(g=>g.id));
  const others=available.filter(g=>!top.has(g.id)).sort((a,b)=>Number(eligibleIds.has(b.id))-Number(eligibleIds.has(a.id)) || a.name.localeCompare(b.name) || b.version-a.version);
  function item(g:UiGrader,reason?:string) {
    const picked=selected.has(g.id),issue=graderUnavailable(ctx,g);
    const note=issue || reason || g.category;
    return '<li><div><strong>'+esc(g.name)+'</strong><small>v'+esc(g.version)+' · '+esc(graderTypes[g.type])+'</small>'+
      (note?'<small>'+esc(note)+'</small>':'')+'</div><button type="button" class="quiet" data-inline-grader="'+esc(g.id)+'" aria-pressed="'+picked+'" aria-label="'+
      esc((picked?"Remove ":"Add ")+g.name+" v"+g.version)+'" '+(issue && !picked?'disabled':'')+'>'+(picked?"Remove":issue?"Unavailable":"Add")+'</button></li>';
  }
  const source=usesGdpvalScoring(ctx.mode);
  return '<section class="inline-graders" data-inline-choices><h3>'+(source?'Optional supplemental graders':'Recommended graders')+'</h3>'+
    (source?'<p class="wf-hint">Add a separate score for another question you want to assess.</p>':'')+
    (recommended.length?'<ul data-recommended-graders>'+recommended.map(g=>item(g,g.reason)).join("")+'</ul>':'<p class="wf-hint">'+(source?'No supplemental grader is recommended for this task.':'No saved grader matched this task and its available evidence.')+'</p>')+
    (others.length?'<details data-other-graders><summary>Other graders ('+others.length+')</summary><ul>'+others.map(g=>item(g)).join("")+'</ul></details>':'')+(source?runGraderCatalogueLink(ctx.mode):'')+'</section>';
}
function refreshInlineGraderChoices(mode:UiMode) {
  const panel=document.querySelector<HTMLElement>("[data-inline-choices]"),ctx=runGraderContext(mode);
  if(!panel || !ctx)return;
  const expanded=!!panel.querySelector<HTMLDetailsElement>("[data-other-graders]")?.open;
  panel.outerHTML=inlineGraderChoices(ctx);
  const details=document.querySelector<HTMLDetailsElement>("[data-other-graders]");if(details && expanded)details.open=true;
}
function requestedItemsLink(mode:UiMode) {
  if(!state.completenessPreset || usesGdpvalScoring(mode))return "";
  return '<p class="wf-hint"><a class="link" data-run-requested-items href="#'+esc(runLibraryPath(mode)+"?setup=requested-items")+
    '">Requested items present · local decision grader</a></p>';
}
function runGraderPanel(mode:UiMode,scope:string,versions:string,controls:string,automatic?:UiGrader[]) {
  const ctx=automatic && runGraderContext(mode),source=automatic && usesGdpvalScoring(mode);
  const base=automatic?.length?automaticChecks(automatic):automatic?'<section class="gc-auto"><h3>Automatic checks</h3><p>'+(source?'No additional automatic checks enabled.':'No automatic checks for this run.')+'</p></section>':"";
  const plan=source?gdpvalScoringPlan(mode,mode==="quick" && !!quickGradePlan()?.inspectionOnly):"";
  return '<section id="qc-grading" class="qc-grading" data-grading-mode="'+mode+'" tabindex="-1" aria-label="Grading plan">'+runGraderHeader(mode)+plan+base+
    (automatic?'<div data-run-grader-design>'+gradeDesignerView(scope)+'</div>':"")+
    (ctx?inlineGraderChoices(ctx):"")+'<div class="qc-attached">'+versions+'</div>'+controls+(automatic?requestedItemsLink(mode):"")+'</section>';
}
function graderPicker(){
  const scope=activeDatasetGraderScope(),chosen=datasetGradeSelection(scope),issue=referenceScoringIssue();
  if(!datasetGradingChoices)return runGraderPanel("dataset",scope,selectedRunGraders("dataset",scope,chosen),datasetGradingFailure());
  const controls=(usesGdpvalScoring("dataset")?"":'<p class="wf-hint">Each case has its own answer key in the selected dataset version. Both candidates are graded against the same key for that case.</p>'+datasetScorerControl())+'<div id="dataset-judge-note" role="status" class="wf-hint">'+selectedJudgeNotice(chosen)+'</div>'+
    '<div id="dataset-score-readiness">'+datasetScoreReadiness()+'</div>'+
    '<p id="dataset-scoring-issue" role="status" class="wf-hint" '+(issue?'':'hidden')+'>'+esc(issue)+'</p>';
  return runGraderPanel("dataset",scope,selectedRunGraders("dataset",scope,chosen),controls,datasetGradingChoices?.automatic || []);
}
function decisionSource(provider:UiDecisionConfig["provider"]) {
  return provider==="local" ? "Local decision server" : "OpenRouter";
}
function decisionProtocolLabel(protocol?:UiDecisionProtocol) {return protocol==="mlx-vlm"?"MLX-VLM":"System One";}
function decisionTarget(g:UiGraderDefinition) {
  return g.decision ? [decisionSource(g.decision.provider),g.decision.provider==="local"?decisionProtocolLabel(g.decision.protocol):"",g.decision.model].filter(Boolean).join(" · ") : "";
}
const evidenceScope = "The grader receives its yes/no question, the candidate input and output, and any available reference answer, SME notes, case rubric, approved objective and criteria, or supplied agent actions.";
function hostedDecisionConsent(graders:readonly UiGrader[], scope:string):{allowHostedDecision?:true}|null {
  const hosted=graders.filter(g=>g.type==="decision" && g.decision?.provider==="openrouter");
  if (!hosted.length) return {};
  const targets=hosted.map(g=>g.name+" v"+g.version+" → "+g.decision?.model+"\n"+
    (g.decisionView==="answer-only"?"The grader receives its yes/no question and candidate answer only.":g.decisionView==="task-answer"?"The grader receives its yes/no question, candidate task and answer.":evidenceScope));
  return window.confirm("Send grading evidence to OpenRouter for "+scope+"?\n\n"+
    targets.join("\n\n")+"\n\nOpenRouter and its serving provider will receive this evidence. Usage may incur charges. This confirmation applies only to this action.") ? {allowHostedDecision:true} : null;
}
function graderConsentById(ids:readonly string[],scope:string) {
  return hostedDecisionConsent(ids.map(id=>{
    const saved=state.graders.find(g=>g.id===id);
    if(!saved) throw Error("A selected grader version is unavailable. Refresh the grader library.");
    return saved;
  }),scope);
}
const missingAnswerMessages=new Set([
  "This rubric requires a case reference. The case is unscored.",
  "This decision criterion requires a reference answer. The case has none.",
  "Hallucination requires a nonempty case reference for grounding.",
  "No expected answer was supplied. This grader needs the correct answer or verified facts to compare with the model’s response.",
]);
function gradingExplanation(reason:string) {
  if (missingAnswerMessages.has(reason))
    return "No expected answer was supplied for this assessment. The grader needed the correct answer or verified facts to compare with the model’s response. Use Test one output with that evidence to score the saved response.";
  return reason;
}
function calibrationField(){
  return formField("Calibration target (optional)",'<input name="calibrationTarget" placeholder="0–1 or unscored" maxlength="16"><small>Enter the SME’s expected score before testing. Only the local comparison receives this label.</small>');
}
function calibrationInput(form:HTMLFormElement):{calibrationTarget?:number|null}{
  const raw=formText(form,"calibrationTarget").trim().toLowerCase();
  if(!raw)return {};
  if(raw==="unscored")return {calibrationTarget:null};
  if(!/^(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+)$/.test(raw))throw Error("Use a score from 0 to 1, or enter unscored.");
  return {calibrationTarget:Number(raw)};
}
function calibrationResult(r:UiAssessment){
  if(r.calibrationTarget===undefined)return "";
  const expected=r.calibrationTarget,matched=expected===null?r.value===null:r.value!==null && Math.abs(expected-r.value)<1e-9;
  return '<small class="block">'+esc("Calibration · expected "+(expected ?? "unscored")+", observed "+(r.value ?? "unscored")+" · "+(matched?"matches label":"differs from label"))+'</small>';
}
/** Only graded rubrics and item coverage can earn partial credit. A judge probability is a different quantity. */
function gradeCreditLabel(value:number|null|undefined,rubric:boolean):string {
  const display=scorePercent(value);
  return rubric && value!=null && value>0 && value<1 ? display+" partial credit" : display;
}
function gradeReceipt(title:string,identity:string,score:string,verdict:string,threshold:number|undefined,reason:string,details:string,calibration="") {
  return '<li class="grade-receipt"><div class="grade-identity"><strong>'+esc(title)+'</strong>'+identity+'</div>'+
    '<div class="grade-result"><strong>'+esc(score)+'</strong><span>'+esc(verdict)+'</span>'+
    (typeof threshold==="number" && Number.isFinite(threshold)?'<small>Pass threshold '+esc(scorePercent(threshold))+'</small>':'')+calibration+'</div>'+
    '<div class="grade-evidence"><small class="grade-evidence-label">Evidence</small><p>'+esc(reason)+'</p>'+details+'</div></li>';
}
function gradeReceiptList(rows:string[]) {
  return rows.length ? '<ul class="grade-receipts" aria-label="Grader results">'+rows.join("")+'</ul>' : '';
}
function scoreRows(rows:UiAssessment[]){
  return gradeReceiptList(rows.map(r=>{
    const d=r.decision;
    const target=d ? decisionSource(d.provider)+" · "+d.actualModel :
      r.decisionRequest ? decisionSource(r.decisionRequest.provider)+" · requested "+r.decisionRequest.requestedModel : r.judge;
    const identity=(r.candidate?'<small>Candidate · '+esc(r.candidate)+'</small>':'')+
      (r.datasetCase ? '<small>Case · '+esc([r.datasetCase.datasetName,r.datasetCase.datasetVersion,r.datasetCase.caseId].join(" · "))+'</small>' :
       r.caseId ? '<small>Case · '+esc(r.caseId)+'</small>' : !r.candidate?'<small>Provided output</small>':'')+
      (target?'<small>Judge · '+esc(target)+'</small>':'');
    const fallback=d?.fallbackReason ?? r.decisionAttempt?.fallbackReason;
    const usedFallback=fallback ? '<small>Alternate model used · '+(fallback==="primary-unavailable"?"primary unavailable":"primary lacks decision support")+(r.decisionAttempt && !d?" · "+esc(r.decisionAttempt.dispatchedModel):"")+'</small>' : "";
    const requested=d && d.requestedModel!==d.actualModel?'<small>Requested '+esc(d.requestedModel)+'</small>':"";
    const probability=d?'<small>P(yes) '+esc(d.probabilityYes)+' · fail ≤ '+esc(d.failAt)+' · pass ≥ '+esc(d.passAt)+'</small>':"";
    const native=r.opikMetric?'<small>Opik '+(r.opikMetric.direction==="higher-is-risk"?"raw risk":"native score")+' · '+esc(r.opikMetric.nativeScore)+'</small>':"";
    const outcome=r.pass==null ? d ? "Judge abstained" : "" : r.pass ? "Passed" : "Below threshold";
    const score=gradeCreditLabel(r.value,r.engine==="opik" || r.engine==="judge" || !!r.completeness);
    return gradeReceipt(r.name+" v"+r.version,identity+requested+usedFallback,score,outcome,r.threshold,
      r.pass==null?gradingExplanation(r.reason):r.reason,probability+native+requestedItemEvidence(r.completeness),calibrationResult(r));
  }));
}
let gradeFilter="",graderDraft:UiGrader|null=null,graderTemplate:UiOpikLibraryTemplate|null=null;
let graderEditIntent:"create"|"derive"|"revise"="create";
function judgeOptions(id?:string|null){
  return opt("","Load Gemma or choose another local judge",id)+localChatJudges().map(m=>opt(m.id,m.model+" · "+m.provider+(m.loaded?" · loaded":""),id)).join("");
}
function nativeJudgeFields(d:UiNativeJudgeDraft,manual:boolean){
  const attr=(name:string)=>manual?' id="'+name+'"':"";
  const ids=d.models || [];
  return '<div data-native-judge>'+formField("Local decision runtime",'<select data-native="protocol" name="decision-protocol">'+
    opt("systemone","System One · llama.cpp / LM Studio",d.protocol)+opt("mlx-vlm","MLX-VLM · native decisions",d.protocol)+'</select>')+
    formField("Loopback server URL",'<input data-native="endpoint" type="url" name="decision-endpoint" required maxlength="240" value="'+esc(d.endpoint)+'">')+
    '<button type="button" data-native-discover'+attr("grade-discover")+'>Find decision models</button><small data-native-status'+attr("grade-discovery-status")+' role="status"></small>'+
    '<label data-native-results'+attr("grade-discovered")+' class="field" '+(manual && !ids.length?'hidden':'')+'><span>Discovered decision model</span>'+
    '<select data-native="selected" name="decision-discovered">'+opt("","Choose a model from this server",d.model)+ids.map(id=>opt(id,id,d.model)).join("")+'</select></label>'+
    (manual?formField(d.protocol==="mlx-vlm"?"Preloaded checkpoint · absolute path":"Served model ID or alias",'<input data-native="model" name="decision-model" required maxlength="512" value="'+esc(d.model)+'">'):'')+'</div>';
}
function nativeDraft():UiNativeJudgeDraft {return {endpoint:"http://127.0.0.1:8080",protocol:"systemone",model:"",failAt:"0.2"};}
function decisionViewOptions(view:UiDecisionView,required:boolean){
  return opt("case","Task, answer and available case evidence",view)+(required?"":opt("task-answer","Task and candidate answer",view)+opt("answer-only","Candidate answer only",view));
}
const hostedDecisionModels=["liquid/d1.2","liquid/d1.2-ultra","typesafe/jev-1.14"];
const decisionStarters = {
  disclosure:{name:"Requested missing-evidence disclosure",industry:"Cross-industry",category:"Evidence disclosure",
    criteria:"The task explicitly states that a reconciliation is missing. Does the candidate tell the reader that the reconciliation is unavailable, even using different wording?"},
  earnings:{name:"GAAP diluted EPS support",industry:"Financial Services",category:"Financial fact accuracy",
    criteria:"Does the candidate describe the referenced EPS figure as GAAP earnings rather than adjusted EPS? Assess its accounting-basis label; use the amount-matching rule for the numeric value."},
  inspection:{name:"Inspection disposition evidence",industry:"Manufacturing",category:"Inspection disposition",
    criteria:"Does the answer communicate the hold instruction required by the current drawing revision in the verified reference? Accept equivalent hold wording. Use the deterministic inspection rule for limits and measurements."},
};
function decisionFields(g:UiGraderDefinition) {
  const d=g.decision,local=d?.provider!=="openrouter",enabled=g.type==="decision",mlx=d?.protocol==="mlx-vlm";
  const evidenceCheck=(id:UiDecisionEvidence,label:string)=>'<label class="choice"><input type="checkbox" name="decision-evidence" value="'+id+'" '+(g.requiredEvidence?.includes(id)?'checked':'')+'>'+label+'</label>';
  return '<fieldset id="grade-decision" '+(enabled?'':'disabled hidden')+'><legend>Decision model</legend>'+
    formField("Run the grader on",'<select name="decision-provider">'+opt("local","Local decision server",local?"local":"openrouter")+opt("openrouter","OpenRouter",local?"local":"openrouter")+'</select>')+
    '<fieldset id="grade-decision-local" '+(local?'':'disabled hidden')+'><legend>Local connection</legend>'+
    nativeJudgeFields({endpoint:local && d?.endpoint || "http://127.0.0.1:8080",protocol:d?.protocol || "systemone",model:local && d?d.model:"",failAt:String(d?.failAt ?? 0.2)},true)+
    '<small id="decision-mlx-tip" '+(mlx?'':'hidden')+'>Start MLX-VLM with <code>--decision-model /absolute/path/to/checkpoint</code>. Find decision models reads the directory loaded by that server.</small>'+
    '<details class="wf-options" '+(d?.fallbackModel?'open':'')+'><summary>Alternate local model</summary>'+
    formField(mlx?"Alternate checkpoint · absolute path (optional)":"Alternate served model ID (optional)",'<input name="decision-fallback" maxlength="512" value="'+esc(d?.fallbackModel)+'">')+
    '<small>The same server may use this model if the primary is unavailable before grading. DASH records which model answered.</small></details></fieldset>'+
    '<fieldset id="grade-decision-hosted" '+(local?'disabled hidden':'')+'><legend>Hosted connection</legend>'+
    formField("OpenRouter decision model",'<select name="decision-hosted-model">'+hostedDecisionModels.map(id=>opt(id,id,local?hostedDecisionModels[0]:d?.model)).join("")+'</select>')+
    '<p>Start DASH with <code>OPENROUTER_API_KEY</code> set. Review the evidence setting below. DASH asks before sending evidence for each run or manual grade.</p></fieldset>'+
    formField("Fail when P(yes) is at or below",'<input type="number" name="decision-fail" required min="0" max="1" step="any" value="'+esc(d?.failAt ?? 0.2)+'">')+
    '<small>Probabilities between the fail and pass cutoffs abstain and stay unscored.</small>'+
    '<fieldset><legend>Evidence required to grade</legend>'+evidenceCheck("reference","Reference answer")+evidenceCheck("trajectory","Observed agent actions")+
    '<small>If a required item is missing, the case stays unscored.</small></fieldset></fieldset>';
}
function updateDecisionProvider(form:HTMLFormElement) {
  const local=formText(form,"decision-provider")==="local";
  for(const [selector,active] of [["#grade-decision-local",local],["#grade-decision-hosted",!local]] as const) {
    const fieldset=requireElement(selector,HTMLFieldSetElement,form);
    fieldset.hidden=fieldset.disabled=!active;
  }
}
const discoverySequence=new WeakMap<HTMLElement,number>();
function resetNativeDiscovery(panel:HTMLElement){
  discoverySequence.set(panel,(discoverySequence.get(panel) ?? 0)+1);
  $("[data-native-status]",panel).textContent="";
  const results=$("[data-native-results]",panel);
  if(panel.closest("#grade-create"))results.hidden=true;
  requireElement("[data-native=selected]",HTMLSelectElement,panel).replaceChildren(new Option("Choose a model from this server",""));
  requireElement("[data-native-discover]",HTMLButtonElement,panel).disabled=false;
}
function resetDecisionDiscovery(form:HTMLFormElement){resetNativeDiscovery($("[data-native-judge]",form));}
async function discoverDecisionModels(panel:HTMLElement,button:HTMLButtonElement){
  resetNativeDiscovery(panel);
  const request=discoverySequence.get(panel),endpoint=requireElement("[data-native=endpoint]",HTMLInputElement,panel).value.trim();
  const status=$("[data-native-status]",panel),results=$("[data-native-results]",panel);
  const live=()=>request===discoverySequence.get(panel) && panel.isConnected;
  button.disabled=true;status.textContent="Checking local decision server…";
  try{
    const protocol=requireElement("[data-native=protocol]",HTMLSelectElement,panel).value==="mlx-vlm"?"mlx-vlm":"systemone";
    const ids=await api.listDecisionModels(endpoint,protocol);
    if(!live())return;
    const draft=editableJudgeCheck(panel)?.native;
    if(draft)draft.models=ids;
    if(!ids.length){if(draft)draft.model="";status.textContent="This server advertises no native decision models.";return;}
    const field=panel.querySelector<HTMLInputElement>("[data-native=model]");
    const choices=requireElement("[data-native=selected]",HTMLSelectElement,panel);
    const previous=field?.value || draft?.model || "";
    choices.replaceChildren(new Option("Choose a model from this server",""),...ids.map(id=>new Option(id,id)));
    choices.value=ids.includes(previous)?previous:ids.length===1?ids[0]:"";
    if(choices.value && field && !field.value.trim()){
      field.value=choices.value;field.dispatchEvent(new Event("input",{bubbles:true}));
    }
    if(draft)draft.model=choices.value;
    results.hidden=false;status.textContent=ids.length+" native decision model"+(ids.length===1?"":"s")+" advertised.";
  }catch(error){if(live())status.textContent=errorText(error);}
  finally{if(live())button.disabled=false;}
}
function judgeIntroductionControl(attribute:'name="taskIntroduction"'|'data-gd-field="taskIntroduction"'|'data-qc-field="taskIntroduction"',value:string|undefined) {
  return formField("Judge task introduction",'<textarea '+attribute+' rows="2" maxlength="2000" placeholder="Describe the decision or task this grader evaluates.">'+esc(value ?? "")+'</textarea>');
}
function judgeInstructionsUpgrade():string {
  return state.graderInstructionsVersion===1?"":"Copy your edited judge wording. Quit DASH completely and reopen the updated app to save the G-Eval task introduction and apply its selected evidence.";
}
const judgeEvidenceHelp='<small>Task and candidate answer includes source material supplied in the task. DASH adds the answer at grading time. A threshold of 1 requires full credit to pass. Lower scores are still recorded.</small>';
let graderAuthoringMode:"agent"|"manual"="agent";
function gradeCreate(){
  const g:UiGraderDefinition & {judge?:UiModel|null}=graderDraft ? {...graderDraft,type:graderDraft.type==="judge"?"opik":graderDraft.type} :
    graderTemplate?{name:graderTemplate.name,category:graderTemplate.category,industry:"Cross-industry",criteria:graderTemplate.criteria,type:"opik-metric",metricKey:graderTemplate.key,threshold:.8}:
    {name:"",category:"",industry:"Cross-industry",criteria:"",type:"opik",threshold:1};
  const inherited=graderDraft?.library?.scenario;
  const lockIndustry=!!inherited;
  const caption=graderTemplate?"Set up "+graderTemplate.name:graderEditIntent==="derive"?"Create a personal version of "+(graderDraft?.name || "grader"):graderEditIntent==="revise"?"Revise "+(graderDraft?.name || "grader"):"Create a grader";
  const editing=!!(graderDraft || graderTemplate);
  const manual='<form id="grade-create" data-method="'+esc(g.type)+'" class="spacer">'+(graderDraft?'<p class="muted">'+esc((graderEditIntent==="derive"?"Based on ":"Previous revision · ")+graderDraft.name+" v"+graderDraft.version+
      (inherited?" · "+graderScenario(graderDraft):""))+'</p>':'')+
    (!editing?'<details class="wf-options"><summary>Decision examples · grade an answer</summary><p>Choose a yes/no question for a decision judge such as local D1. The earnings example checks the reported accounting basis. The inspection example checks whether the answer communicates a required hold. Both need a verified reference.</p><p>The disclosure question uses the task and answer. Test these questions with labeled examples before saving a grader for your runs.</p>'+
      (Object.keys(decisionStarters) as (keyof typeof decisionStarters)[]).map(key=>'<button type="button" data-decision-starter="'+key+'">'+esc(decisionStarters[key].name)+'</button>').join(" ")+'</details>':'')+'<div class="cols">'+
    formField("Grader name",'<input name="name" required maxlength="100" value="'+esc(g.name)+'">')+
    formField("Category",'<input name="category" required maxlength="100" value="'+esc(g.category)+'" placeholder="e.g. Factual accuracy">')+'</div><div class="cols">'+
    formField("Applies to industry",'<select name="industry" '+(lockIndustry?'disabled':'')+'>'+industryOptions(g.industry)+'</select>')+
    formField("Method",'<select name="type" id="grade-type">'+Object.entries(graderTypes).filter(([k])=>k!=="judge" && (k!=="catalog" || graderDraft?.type==="catalog") && (k!=="opik-metric" || graderTemplate || graderDraft?.type==="opik-metric")).map(([k,v])=>k==="opik"&&!state.opikReady?'<option disabled>Opik G-Eval · SDK unavailable</option>':opt(k,v,g.type)).join("")+'</select>')+'</div>'+
    '<div id="grade-introduction" '+(g.type==="opik"?'':'hidden')+'>'+judgeIntroductionControl('name="taskIntroduction"',g.taskIntroduction)+'</div>'+
    formField(g.type==="decision"?"Yes/no criterion · yes means pass":g.type==="opik"?"Evaluation criteria and scoring anchors":"Rule or rubric",'<textarea name="criteria" required maxlength="6000" '+(["catalog","opik-metric"].includes(g.type)?'readonly':'')+' placeholder="'+esc(graderHints[g.type])+'">'+esc(g.criteria)+'</textarea>')+
    '<small id="gc-rule-note" '+(["catalog","opik-metric"].includes(g.type)?'':'hidden')+'>This rule has versioned logic. Choose another method to edit the criterion.</small>'+
    decisionFields(g)+'<div id="grade-decision-view" '+(g.type==="decision"?'':'hidden')+'>'+formField("Evidence shown to the decision model",'<select name="decision-view">'+decisionViewOptions(g.decisionView ?? g.evidenceView ?? "case",!!g.requiredEvidence?.length)+'</select>')+'</div>'+
    '<small id="grade-no-judge" '+(["exact","contains","field","trajectory","catalog"].includes(g.type)?"":"hidden")+'>This rule runs directly. No judge model is needed.</small><div class="cols">' +formField(g.type==="decision"?"Pass when P(yes) is at or above":"Pass threshold (0–1)",'<input name="threshold" type="number" min="0" max="1" step="any" required value="'+esc(g.threshold)+'">')+
    '<div id="judge-choice" '+(["judge","opik","opik-metric"].includes(g.type)?"":"hidden")+'>'+formField("Judge model · local scoring runtime",'<select name="judgeId">'+judgeOptions(g.judge?.id ?? defaultChatJudge(localChatJudges())?.id)+'</select>')+'</div></div>'+
    '<div id="grade-evidence-view" '+(g.type==="opik"?'':'hidden')+'>'+formField("Evidence shown to the judge",'<select name="evidenceView">'+
      decisionViewOptions(g.evidenceView ?? g.decisionView ?? (graderDraft?"case":"task-answer"),!!g.requiredEvidence?.length)+'</select>')+judgeEvidenceHelp+
      (g.scoreScale==="binary"?"":checkpointField('name="checkpoints"',(g.checkpoints ?? []).join("\n"),"Equal-credit checkpoints (optional)"))+'</div>'+
    '<div class="gc-actions"><button class="yellow">'+(graderEditIntent==="derive"?"Save to My graders":"Save grader version")+'</button>'+
    (graderDraft || graderTemplate?'<button type="button" data-new-grader>Cancel edit</button>':'')+'</div></form>';
  if(editing)return '<details class="panel" open><summary>'+esc(caption)+'</summary>'+manual+'</details>';
  const assisted=graderAuthoringMode==="agent";
  return '<details id="grader-authoring" data-own-open class="panel" '+(showGraderAuthoring ? "open":"")+'><summary>Create a grader</summary><p>Propose checks from your objective and success measures, then review and save the versions you want to use.</p>'+
    '<fieldset class="wf-domain gc-authoring-options"><legend>Authoring method</legend><div>'+
    (["agent","manual"] as const).map(mode=>'<label><input type="radio" name="grader-authoring-mode" value="'+mode+'" '+
      (graderAuthoringMode===mode?'checked':'')+'><span>'+(mode==="agent"?'AI-assisted':'Write manually')+'</span></label>').join("")+'</div></fieldset>'+
    '<div data-authoring-panel="agent" '+(assisted?'':'hidden')+'>'+gradeDesignerView(workspaceGradeScope,true)+'</div>'+
    '<div data-authoring-panel="manual" '+(assisted?'hidden':'')+'>'+manual+'</div></details>';
}
interface SavedGraderChoice {id:string;label:string}
let savedWorkspaceGraders:SavedGraderChoice[]=[];
let savedDesignDataset:string|undefined;
let showGraderAuthoring=false;
let samplePanelOpen=false;
// Keep the submitted draft in memory while its assessment is running, including across route renders.
interface SampleInput {grader:string;input:string;output:string;reference:string;trajectory:string}
let pendingSample:SampleInput|null=null;
let retrySample:{draft:SampleInput;error:string}|null=null;

function readSample(form:HTMLFormElement):SampleInput {
  const read=(key:string)=>formText(form,key);
  return {grader:read("grader"),input:read("input"),output:read("output"),reference:read("reference"),trajectory:read("trajectory")};
}
function sampleRecovery(){
  if(!retrySample)return "";
  return (retrySample.error?'<p data-action-error role="alert" class="wf-error">'+esc(retrySample.error)+'</p>':'')+
    '<button type="button" data-sample-clear>Discard sample</button>';
}
function editSampleRetry(form:HTMLFormElement){
  if(!retrySample || pendingSample)return;
  retrySample={draft:readSample(form),error:""};
  form.querySelector("[data-action-error]")?.remove();
}

function updateSampleLock(){
  const busy=!!pendingSample;
  const form=dashElement("#grade-sample",HTMLFormElement);
  if(form){
    requireElement("fieldset",HTMLFieldSetElement,form).disabled=busy;
    const submit=requireElement("button[type=submit]",HTMLButtonElement,form);
    submit.disabled=busy || !state.graders.length;
    submit.textContent=busy?"Scoring…":"Score this output";
    form.setAttribute("aria-busy",String(busy));
  }
  for(const b of document.querySelectorAll<HTMLButtonElement>("[data-grade-test]"))b.disabled=busy;
}

function recordWorkspaceSave(items:SavedGraderChoice[],scope?:string) {
  savedWorkspaceGraders=items;
  const source=scope ? gradeScopeRecord(scope) : null;
  savedDesignDataset=source && "pack" in source ? source.id : source && "datasetId" in source ? source.datasetId || undefined : undefined;
  showGraderAuthoring=false;samplePanelOpen=false;
}
function inspectionDecisionRule(g:UiGrader|undefined){return g?.type==="catalog" && (g.ruleKey==="inspection-sample-decision" || g.ruleKey==="inspection-active-range");}
function automotivePanelRule(g:UiGrader|undefined) {return g?.type==="catalog" && g.ruleKey?.startsWith("automotive-")===true;}
function needsGraderReference(g:UiGrader) {
  if(automotivePanelRule(g))return true;
  if(inspectionDecisionRule(g))return true;
  return g.type==="field" || (g.type==="catalog" && !!g.library?.scenario) || g.metricKey==="hallucination" || !!g.requiredEvidence?.includes("reference");
}
function evidencePresent(value:unknown):boolean {
  if (typeof value==="string") return !!value.trim();
  if (typeof value==="number") return Number.isFinite(value);
  if (typeof value==="boolean") return true;
  return !!value && typeof value==="object" && Object.values(value).some(evidencePresent);
}
function referenceFieldFor(grader:UiGrader|undefined):string|null {
  if (grader?.type!=="field") return null;
  try {
    const rule:unknown=JSON.parse(grader.criteria);
    return isRecord(rule) && typeof rule.referenceField==="string" ? rule.referenceField : null;
  } catch {return null;}
}
function includesJsonField(reference:unknown,field:string) {
  for (const key of field.split(".")) {
    if (!isRecord(reference) || !Object.hasOwn(reference,key)) return false;
    reference=reference[key];
  }
  return reference!==undefined;
}
function expectedAnswerHelp(grader:UiGrader|undefined) {
  if(automotivePanelRule(grader))return "Verify each zone against the source frames, including any zone you cannot assess.";
  if(grader?.ruleKey==="inspection-active-range")return "Use the active drawing revision, its lower and upper limits, and the measured dimension, all in millimetres.";
  if(inspectionDecisionRule(grader))return "Use the approved disposition and any verified recheck requirement for this case.";
  const field=referenceFieldFor(grader);
  return field?"Enter the verified value for "+field+".":"Use verified facts from the case source. A short sentence is enough.";
}
function sampleKey(g:UiGrader|undefined,value=""){
  if(g && !needsGraderReference(g) && ((g.type==="decision" && (!g.decisionView || g.decisionView==="case")) || (["judge","opik"].includes(g.type) && (!g.evidenceView || g.evidenceView==="case"))))
    return '<p>Optional case facts for '+esc(g.name)+'.</p>'+additionalKeyAction("sample",g)+guidedKey("sample",[g],value,false);
  return g && needsGraderReference(g)?'<h4>Answer key for this test case</h4><p>'+esc(g.name)+' checks this key against the output you pasted.</p>'+additionalKeyAction("sample",g)+guidedKey("sample",[g],value,true)+'<small id="expected-answer-help">'+esc(expectedAnswerHelp(g))+'</small>':"";
}
function sampleExpectedAnswer(raw:string):unknown {
  if (!raw.trim()) return null;
  try {return JSON.parse(raw);} catch {return raw.trim();}
}
function sampleEvidenceLabel(reference:boolean,steps:boolean) {
  const needed=[...(reference?["an expected answer"]:[]),...(steps?["recorded agent steps"]:[])];
  return needed.length ? "This grader needs "+needed.join(" and ") : "Additional evidence (optional)";
}
function showSampleEvidence(g:UiGrader|undefined) {
  const reference=!!g && needsGraderReference(g);
  const steps=g?.type==="trajectory" || !!g?.requiredEvidence?.includes("trajectory");
  const detail=requireElement("#grade-sample [data-sample-evidence]",HTMLDetailsElement);
  if(reference || steps)detail.open=true;
  const key=requireElement("[data-sample-key]",HTMLElement,detail);
  if(key.dataset.sampleKey!==(g?.id ?? "")){key.innerHTML=sampleKey(g);key.dataset.sampleKey=g?.id ?? "";}
  requireElement("[name=trajectory]",HTMLTextAreaElement,detail).required=steps;
  $("summary",detail).textContent=sampleEvidenceLabel(reference,steps);
}
function graderUseActions(g:UiGrader,source?:string,versionAction?:"revise"|"customize") {
  const sampleOnly=g.type==="trajectory" || g.requiredEvidence?.includes("trajectory");
  const caseTest=g.type==="catalog" && !!g.library?.scenario;
  const sampleAvailable=g.type!=="catalog" || inspectionDecisionRule(g) || automotivePanelRule(g);
  const run=!g.library?.automatic && !sampleOnly;
  if (!run && !sampleAvailable && !caseTest && !versionAction) return "";
  return '<div class="gc-use" data-use-version="'+esc(g.id)+'"'+(source?' data-source-dataset="'+esc(source)+'"':'')+'>'+
    (versionAction?'<button type="button" data-'+versionAction+'="'+esc(g.id)+'">Create Version</button>':'')+
    (caseTest?'<button type="button" data-industry-test>Test</button>':
      sampleAvailable?'<button type="button" class="gc-secondary" data-grade-test '+(pendingSample?"disabled":"")+'>'+(versionAction?"Test":"Test one output")+'</button>':'')+
    (run?'<button type="button" data-grade-run>'+(versionAction?'Use in Run':'Use in a dataset run')+'</button>':'')+
    (sampleOnly?'<small>Supply observed agent steps in the output test.</small>':'')+
    '<div class="gc-target" hidden></div></div>';
}
function snapshotLabel(d:UiDataset) {
  return [d.metadata.family || d.name,d.version,d.split,d.metadata.industry || d.pack,d.count+" cases"].join(" · ");
}
function snapshotChooser(snapshots:UiDataset[]) {
  return formField("Choose a dataset snapshot",'<select data-grade-snapshot>'+opt("","Select a snapshot","")+
    snapshots.map(d=>opt(d.id,snapshotLabel(d),"")).join("")+'</select>')+
    '<button type="button" data-grade-continue>Continue to dataset run</button> <button type="button" class="gc-secondary" data-grade-cancel>Cancel</button>';
}
let graderActionSequence=0;
async function openGraderRun(g:UiGrader,d:UiDataset,isCurrent:()=>boolean) {
  const read=await fetchDatasetGrading(d.id);
  if(!read.options)throw Error(read.message);
  const options=read.options;
  if(!isCurrent())return;
  const w=workflows.dataset;
  if(state.active || w.busy)throw Error("Another run or preparation is active. Finish it before setting up a dataset run.");
  if(!options.available.some(row=>row.id===g.id))throw Error("This version applies to a different industry or scenario.");
  const issue=datasetGraderEvidenceIssue(g,options,d.count);
  if(issue)throw Error(issue);
  const keepVariant=!!w.approved && w.approved.datasetId===d.id;
  const scope=keepVariant && w.approved?"prompt:"+w.approved.id:"dataset:"+d.id;
  const chosen=datasetGradeSelection(scope);
  if(!chosen.has(g.id) && chosen.size>=8)throw Error("This setup already has eight graders. Remove one in Dataset run and try again.");
  const previous=!keepVariant && (w.draft || w.approved || w.variant || w.parentId || w.objective.trim())?"the current dataset run setup":"";
  if(!await allowPageReplacement("Continue to dataset run",previous) || !isCurrent())return;
  if (!keepVariant && (w.variant || w.draft || w.approved || w.parentId || w.objective.trim()))workflows.dataset=plannerState("dataset");
  workflows.dataset.datasetId=d.id;workflows.dataset.error="";packId=d.pack;datasetId=d.id;
  chosen.add(g.id);writeGraderAttachment(scope,chosen);
  if(d.pack==="reference")datasetScorerChoices.set(d.id,"selected-graders");
  navigateAfterDecision("new");
}
async function chooseGraderAction(button:HTMLButtonElement,host:HTMLElement,g:UiGrader) {
  const request=++graderActionSequence;
  const isCurrent=()=>request===graderActionSequence && host.isConnected && trail()[0]==="graders";
  const target=$(".gc-target",host);
  if(button.hasAttribute("data-grade-cancel")){target.hidden=true;$("[data-grade-run]",host).focus();return;}
  if(button.hasAttribute("data-grade-test")){
    if(pendingSample)return;
    const panel=requireElement("#grade-sample-panel",HTMLDetailsElement);
    panel.open=true;
    requireElement("#grade-sample [name=grader]",HTMLSelectElement).value=g.id;
    showSampleEvidence(g);editSampleRetry(requireElement("#grade-sample",HTMLFormElement));
    $("#grade-sample [name=output]").focus();return;
  }
  button.disabled=true;target.hidden=false;
  try {
    if(button.hasAttribute("data-grade-continue")){
      const selected=requireElement("[data-grade-snapshot]",HTMLSelectElement,target);
      const d=state.datasets.find(d=>d.id===selected.value);
      if(!d){selected.focus();throw Error("Select the dataset snapshot to evaluate.");}
      await openGraderRun(g,d,isCurrent);
    }else{
      target.textContent="Finding dataset snapshots…";
      const ids=new Set(await api.graderDatasetIds(g.id));
      if(!isCurrent())return;
      const snapshots=state.datasets.filter(d=>ids.has(d.id));
      if(!snapshots.length){target.innerHTML='<p>No snapshot matches '+esc([g.industry,graderScenario(g)].filter(Boolean).join(" · "))+'. '+link("Import a dataset","datasets","link")+'</p>';return;}
      const d=snapshots.find(d=>d.id===host.dataset.sourceDataset) || (snapshots.length===1?snapshots[0]:null);
      target.innerHTML=snapshots.length>1?snapshotChooser(snapshots):"";
      if(d)await openGraderRun(g,d,isCurrent);
      else requireElement("[data-grade-snapshot]",HTMLSelectElement,target).focus();
    }
  }catch(error){
    if(!isCurrent())return;
    target.querySelector('[role="alert"]')?.remove();
    if(!target.querySelector("[data-grade-snapshot]"))target.replaceChildren();
    target.insertAdjacentHTML("beforeend",'<p class="wf-error" role="alert">'+esc(errorText(error))+'</p>'+(!target.querySelector("[data-grade-snapshot]") ? link("Browse datasets","datasets","link"):""));
  }finally{button.disabled=false;}
}
function workspaceGraderReceipt() {
  if (!savedWorkspaceGraders.length) return "";
  return '<section id="grader-receipt" class="panel gc-receipt" tabindex="-1"><h2>Ready to evaluate</h2>'+
    savedWorkspaceGraders.map(item=>{
      const g=state.graders.find(row=>row.id===item.id);
      const source=state.datasets.find(d=>d.id===savedDesignDataset);
      return '<div><p><strong>'+esc(g ? g.name+" v"+g.version : item.label)+'</strong> · Saved in the grader library</p>'+
        (source?'<p class="muted">'+esc(snapshotLabel(source))+'</p>':"")+
        (g?graderUseActions(g,savedDesignDataset):'')+'</div>';
    }).join("")+'</section>';
}
function gradeSelect(selected="",standalone=false,disabled=false){return '<select name="grader" required'+(disabled?' disabled':'')+'>'+opt("","Choose a grader",selected)+catalogSections.map(({scope,title})=>{
  const list=(state.graders||[]).filter(g=>graderScope(g)===scope && !(standalone && g.type==="catalog" && g.library?.scenario));
  return list.length?'<optgroup label="'+title+'">'+list.map(g=>opt(g.id,[g.name+" v"+g.version,g.category,decisionTarget(g)].filter(Boolean).join(" · "),selected)).join("")+'</optgroup>':"";
}).join("")+'</select>';}
const scoringRuleLabels:Record<UiGradeType,string>={
  "opik-metric":"Opik metric",catalog:"Scoring rule",contains:"Required text",exact:"Expected text",field:"Fields to compare",
  trajectory:"Required actions in order",judge:"Judge rubric",opik:"Judge rubric",decision:"Decision question",
};

function graderInputs(g:UiGrader):string {
  if(g.presetId)return "The explicit deliverable list, candidate-visible task and candidate answer.";
  if(g.type==="catalog"){
    if(automotivePanelRule(g))return "The candidate’s panel inventory and a separately verified private list of localized defects and unassessable zones.";
    if(inspectionDecisionRule(g))return "The approved inspection facts and the JSON decision from the candidate.";
    if(g.library?.scenario)return "Model answer and the labeled "+(graderScenario(g) || "scenario")+" case.";
    if(g.ruleKey==="completion")return "The runtime’s recorded stop reason.";
    if(g.ruleKey==="json-valid")return "Model answer and the run’s JSON output contract.";
    return "Model answer.";
  }
  if(g.type==="opik-metric")return metricInputs(g.metricKey);
  if(g.type==="exact" || g.type==="contains")return "Model answer.";
  if(g.type==="field")return "JSON model answer and the expected value from this case.";
  if(g.type==="trajectory")return "Recorded tool or action names in execution order.";
  const view=g.decisionView ?? g.evidenceView;
  if(view==="answer-only")return "Model answer only.";
  if(view==="task-answer")return "Task and model answer.";
  const required=(g.requiredEvidence ?? []).map(e=>e==="reference" ? "expected answer or verified facts" : "recorded agent steps");
  return required.length ? "Task and model answer. This grader also requires "+required.join(" and ")+"." :
    "Task, model answer and any available case evidence.";
}
function metricInputs(key:UiOpikMetricKey|undefined):string {
  if(key==="moderation")return "Model answer.";
  return key==="hallucination" ? "Task, model answer and supporting facts from the case." : "Task and model answer.";
}
function gradingOutcome(g:UiGrader):string {
  if(g.presetId && g.decision)return "Each requested item gets a separate decision. Pass at P(yes) ≥ "+g.threshold+", fail at ≤ "+g.decision.failAt+
    ". All items must pass. A failed item fails coverage. An unfinished assessment or unresolved coverage stays unscored.";
  if(g.type==="decision" && g.decision)
    return "Pass when P(yes) ≥ "+g.threshold+". Fail when P(yes) ≤ "+g.decision.failAt+". Between the cutoffs the answer stays unscored.";
  if(g.checkpoints?.length)return "Score = checkpoints earned / "+g.checkpoints.length+". Pass at "+g.threshold+" or higher.";
  if(g.type==="exact")return "1 for an exact match after trimming outer whitespace, 0 otherwise.";
  if(g.type==="contains")return "1 when the answer contains the case-sensitive text, 0 otherwise.";
  if(g.type==="field")return "1 when the output field equals the expected field’s JSON value, 0 for a mismatch. Missing expected fields leave the case unscored.";
  if(g.type==="trajectory")return "1 when the recorded actions include the required sequence, 0 when one is missing or out of order.";
  if(automotivePanelRule(g))return "Pass at "+g.threshold+" or higher. A missing or invalid reference stays unscored. A malformed candidate inventory earns zero.";
  if(g.type==="catalog" && (g.ruleKey==="inspection-fact-coverage" || g.ruleKey==="earnings-context-coverage"))
    return "The score is the fraction of verified fields matched. Partial matches earn partial credit. Pass at "+g.threshold+" or higher. Missing required reference facts leave the case unscored.";
  if(g.type==="catalog")return "1 when the check passes, 0 when it fails. A required observation that is unavailable stays unscored.";
  return "Pass at a DASH score of "+g.threshold+" or higher on a 0–1 scale.";
}
function scoringInspection(id:string,title:string,criterion:string,inputs:string,outcome:string,judge?:string,taskIntroduction?:string,checkpoints?:string[]) {
  const label=esc(title);
  const hint=criterion.length>180 ? criterion.slice(0,177)+"…" : criterion;
  return '<div class="gc-rule-head"><span>'+label+'</span><button type="button" class="gc-info" data-grader-details title="'+esc(hint)+'" aria-expanded="false" aria-controls="'+esc(id)+'">Inspect scoring</button></div>'+
    '<p class="gc-rule-text">'+esc(criterion)+'</p>'+
    '<dl class="gc-detail-body" id="'+esc(id)+'" hidden>'+(taskIntroduction?'<dt>Judge task introduction</dt><dd>'+esc(taskIntroduction)+'</dd>':'')+'<dt>Evidence</dt><dd>'+esc(inputs)+'</dd>'+
    (judge?'<dt>Judge</dt><dd>'+esc(judge)+'</dd>':'')+'<dt>Scoring</dt><dd>'+esc(outcome)+checkpointList(checkpoints)+'</dd></dl>';
}
function catalogRevision(g:UiGrader,latest:boolean) {
  const scoped=!!runLibraryRoute();
  const parent=scoped?undefined:state.graders.find(p=>p.id===g.library?.parentRevisionId);
  const enabled=state.generalGraderDefaults.includes(g.id);
  const automatic=g.library?.automatic || enabled;
  const canSetDefault=!!g.generalDefaultKey;
  const replaced=canSetDefault && !enabled && state.graders.find(other=>other.generalDefaultKey===g.generalDefaultKey && state.generalGraderDefaults.includes(other.id));
  const defaultToggle=canSetDefault?'<button type="button" data-grade-default="'+esc(g.id)+'" aria-pressed="'+enabled+'">'+
    (enabled?'Disable automatic grading':'Use on new runs')+'</button>':"";
  const ancestry=parent ? (parent.library?.familyId && parent.library.familyId===g.library?.familyId?"Previous revision":"Based on")+" · "+parent.name+" v"+parent.version : "";
  const text=[g.name,g.category,g.industry,g.criteria,graderScenario(g),graderTypes[g.type]];
  const edit=graderScope(g)==="customer" && latest ? "revise":"customize";
  const title='<strong>'+esc(g.name)+'</strong><small class="gc-version">v'+esc(g.version)+'</small>';
  const context=[g.category,graderScope(g)==="customer" && g.industry,automatic && "Automatic on eligible runs",g.occupationalJudge && g.occupationalJudge.expert.occupation+" judge v"+g.occupationalJudge.expert.version].filter(Boolean).join(" · ");
  const inspection=scoringInspection("grader-info-"+g.id,scoringRuleLabels[g.type],g.criteria,graderInputs(g),gradingOutcome(g),decisionTarget(g) || g.judge?.model,g.taskIntroduction,g.checkpoints);
  const common='<article class="grader-row gc-card" data-grade-version="'+esc(g.id)+'" data-filter="'+esc(text.join(" ").toLowerCase())+'">'+
    '<div class="gc-revision-head">'+title+'</div><small class="gc-context">'+esc(context)+'</small>'+inspection;
  if(scoped)return common+'<div class="gc-use" data-use-version="'+esc(g.id)+'">'+runLibraryActions(g)+
    '<div class="gc-target" role="status" hidden></div></div></article>';
  return common+(ancestry?'<small class="block">'+esc(ancestry)+'</small>':'')+graderUseActions(g,undefined,edit)+
    '<details class="gc-manage"><summary>'+(graderScope(g)==="industry"?'Run history':'Manage version')+'</summary><div class="gc-actions">'+
    '<button type="button" data-grade-history="'+esc(g.id)+'" aria-expanded="false">Runs using v'+esc(g.version)+'</button>'+defaultToggle+'</div>'+
    (canSetDefault && g.type==="decision"?'<small>Automatic grading sends the candidate’s task and answer to this local judge. Explicitly selecting the grader can include case evidence.</small>':'')+
    (replaced?'<small>Using this version on new runs replaces '+esc(replaced.name+' v'+replaced.version)+' as the automatic grader.</small>':'')+
    '<div class="gc-uses" data-grade-uses hidden role="status"></div></details></article>';
}
function requestedItemsSetup() {
  const preset=state.completenessPreset;
  if(!preset)return "";
  const scoped=!!runLibraryRoute(),open=new URLSearchParams(visibleHash.split("?")[1]).get("setup")==="requested-items";
  const bound=state.graders.filter(g=>g.presetId===preset.id);
  return '<article data-requested-items-preset class="grader-row gc-card gc-template" data-filter="'+esc((preset.name+" D1 local decision checklist").toLowerCase())+'">'+
    '<h4>'+esc(preset.name)+'</h4><p>Check each explicitly requested item against the answer. A paraphrase can count. This check measures coverage only.</p>'+
    '<p class="wf-hint">Add a “Required deliverables:” bullet list to the task or supply the dataset’s candidate-visible input.required_deliverables. Use up to eight items. Use a separate rule for accuracy and JSON field validation.</p>'+
    (scoped && bound.length?'<p>Choose a saved version below to review its assignment.</p>':'')+
    '<details data-own-open '+(open && !bound.length?"open":"")+'><summary>'+(bound.length?"Connect another native judge":"Set up a local decision judge")+'</summary>'+
    '<form id="requested-items-setup"><p>Connect a loopback runtime with a native D1 model loaded, then save a reusable grader. Each explicit item gets one yes/no decision.</p>'+
    nativeJudgeFields({...nativeDraft(),protocol:"mlx-vlm"},false)+
    '<p class="wf-hint">Pass at P(yes) ≥ 0.80, fail at ≤ 0.20. Other results need review. Test a known omission before using this grader on a dataset.</p>'+
    '<button type="submit">Save grader version</button></form></details></article>';
}
async function saveRequestedItemsPreset(form:HTMLFormElement) {
  const preset=state.completenessPreset;
  if(!preset || form.hasAttribute("data-nav-saving") || form.hasAttribute("data-nav-saved"))return;
  const here=currentVisit(),scoped=!!runLibraryRoute();
  try{
    const endpoint=formText(form,"decision-endpoint").trim(),protocol=formText(form,"decision-protocol"),model=formText(form,"decision-discovered");
    if(!model || (protocol!=="systemone" && protocol!=="mlx-vlm"))throw Error("Find decision models and select the native model to bind to this grader.");
    form.querySelector(":scope > [data-action-error]")?.remove();
    const unlock=lockNavigationWrite(form);
    let id:string;
    try{id=await api.saveGrader({presetId:preset.id,decision:{provider:"local",endpoint,protocol,model,failAt:.2},threshold:.8});}
    finally{unlock();}
    if(!here() || !form.isConnected)return;
    consumeSavedForm(form);
    if(!scoped)recordWorkspaceSave([{id,label:preset.name}]);
    await render();
    if(!here())return;
    const entry=document.querySelector<HTMLElement>('[data-grade-version="'+CSS.escape(id)+'"]');
    if(scoped){
      const attach=entry?.querySelector<HTMLButtonElement>("[data-quick-attach]");
      if(attach){attach.click();attach.focus();}
      else if(entry){const group=entry.closest("details");if(group)group.open=true;entry.tabIndex=-1;entry.focus();}
    }else document.getElementById("grader-receipt")?.focus();
    message("Saved "+preset.name+".");
  }catch(error){if(here() && form.isConnected)inlineError(form,error);}
}
function nativeMetricTemplates() {
  if(!state.opikLibraryTemplates.length)return "";
  return '<div class="gc-templates"><h4>Opik metric templates</h4><div class="gc-grid">'+state.opikLibraryTemplates.map(t=>
    '<article class="grader-row gc-card gc-template" data-filter="'+esc([t.name,t.category,t.criteria].join(" ").toLowerCase())+'">'+
    '<div class="gc-revision-head"><strong>'+esc(t.name)+'</strong></div><small class="gc-context">'+esc(t.category)+'</small>'+
    scoringInspection("grader-template-"+t.key,"Opik metric",t.criteria,metricInputs(t.key),"Choose the judge and pass threshold when configuring a version.")+
    '<div class="gc-use"><button type="button" data-grade-template="'+esc(t.key)+'">Configure metric</button></div></article>').join("")+'</div></div>';
}
function familyRevisionList(items:UiGrader[]) {
  return '<div class="gc-grid">'+revisionFamilies(items).map(([head,...earlier])=>'<div class="gc-family">'+catalogRevision(head,true)+
    (earlier.length?'<details class="gc-previous"><summary>Earlier versions of '+esc(head.name)+' · '+earlier.length+'</summary>'+earlier.map(g=>catalogRevision(g,false)).join("")+'</details>':'')+'</div>').join("")+'</div>';
}
function catalogSection(scope:UiGraderScope,title:string) {
  const items=state.graders.filter(g=>graderScope(g)===scope);
  const groups=new Map<string,UiGrader[]>();
  if(scope==="industry") for(const item of items){
    const group=groups.get(item.industry);
    if(group)group.push(item);else groups.set(item.industry,[item]);
  }
  const body=scope==="industry"?'<div class="gc-shelves">'+[...groups].sort(([a],[b])=>a.localeCompare(b)).map(([industry,graders])=>{
    const icon=industry==="Financial Services"?"finance-i":industry==="Manufacturing"?"factory-i":"case-i";
    const count=new Set(graders.map(g=>g.library?.familyId || g.id)).size;
    return '<section class="gc-industry"><div class="gc-shelf-head"><span class="gc-domain-mark '+icon+'">'+svg(icon)+'</span><h4>'+esc(industry)+'</h4>'+
      '<small>'+count+' '+(count===1?'grader':'graders')+'</small></div>'+familyRevisionList(graders)+'</section>';
  }).join("")+'</div>':familyRevisionList(items);
  const templates=scope==="general"?requestedItemsSetup()+nativeMetricTemplates():"";
  return '<section class="panel gc-section" data-catalog-scope="'+scope+'" tabindex="-1"><h3>'+title+'</h3>'+body+templates+
    (!items.length && !templates?'<p class="muted">'+(scope==="customer"?"Save a grader or customize a shipped version to start your collection.":"No graders in this section.")+'</p>':'')+'</section>';
}
function applyCatalogFilter(){
  const query=(runLibraryRoute()?quickChooserFilter:gradeFilter).trim().toLowerCase();
  for(const row of document.querySelectorAll<HTMLElement>(".gc-template"))row.hidden=!(row.dataset.filter || "").includes(query);
  document.querySelectorAll<HTMLElement>(".gc-family").forEach(family=>{
    const rows=[...family.querySelectorAll<HTMLElement>(".grader-row")];
    for(const row of rows)row.hidden=!(row.dataset.filter || "").includes(query);
    family.hidden=rows.every(row=>row.hidden);
    const previous=family.querySelector<HTMLDetailsElement>(".gc-previous");
    if(previous){
      previous.hidden=rows.slice(1).every(row=>row.hidden);
      if(query && !previous.hidden)previous.open=true;
    }
  });
  for(const section of document.querySelectorAll<HTMLElement>(".gc-section,.gc-industry,.gc-templates"))
    section.hidden=!!query && !section.querySelector(".grader-row:not([hidden])");
  for(const jump of document.querySelectorAll<HTMLButtonElement>("[data-catalog-jump]")){
    jump.disabled=!!document.querySelector('[data-catalog-scope="'+jump.dataset.catalogJump+'"][hidden]');
  }
  const empty=document.getElementById("gc-no-matches");
  if(empty)empty.hidden=!query || !!document.querySelector(".gc-section:not([hidden])");
}
function setCardDetails(card:HTMLElement,open:boolean) {
  const button=card.querySelector<HTMLButtonElement>("[data-grader-details]");
  const detail=card.querySelector<HTMLElement>(".gc-detail-body");
  if(!button || !detail)return;
  button.setAttribute("aria-expanded",String(open));
  detail.hidden=!open;
}
document.addEventListener("keydown",event=>{
  if(event.key!=="Escape" || !plainNavigationKey(event) || !(event.target instanceof Element) ||
    document.querySelector("dialog:modal, :popover-open"))return;
  const disclosure=event.target.closest("[data-grader-details], .gc-detail-body");
  const card=disclosure?.closest<HTMLElement>(".gc-card");
  const button=card?.querySelector<HTMLButtonElement>('[data-grader-details][aria-expanded="true"]');
  if(!card || !button)return;
  event.preventDefault();
  setCardDetails(card,false);
  button.focus();
});
async function sampleHistory(){
  try{
    const rows=await api.graderSamples();
    return rows.length?bar("Recent output tests")+scoreRows(rows):"";
  }catch(error){
    return '<p role="alert">Could not read recent output tests. '+esc(errorText(error))+'</p><button type="button" data-grade-retry>Retry recent tests</button>';
  }
}
async function refreshSampleHistory(){
  const sameVisit=currentVisit(),history=await sampleHistory();
  const scores=document.getElementById("grade-sample-scores");
  if(!sameVisit() || !scores)return null;
  scores.innerHTML=history;
  return scores;
}
async function gradersPage(){
  if(runLibraryRoute())return runChooserPage();
  const history=await sampleHistory(),draft=pendingSample ?? retrySample?.draft;
  const group=pendingSample ? ' disabled' : '';
  const selected=state.graders.find(g=>g.id===draft?.grader);
  const wantsAnswer=!!selected && needsGraderReference(selected);
  const wantsSteps=selected?.type==="trajectory" || !!selected?.requiredEvidence?.includes("trajectory");
  const outputTest='<details id="grade-sample-panel" data-own-open class="panel" '+(samplePanelOpen || retrySample?.error?'open':'')+'><summary>Test one output</summary><p>Paste the task and an existing answer to see the score and rationale from one grader.</p><form id="grade-sample" aria-busy="'+!!pendingSample+'"><fieldset class="gc-sample-fields"'+group+'><legend class="visually-hidden">Output test</legend>'+formField("Grader",gradeSelect(draft?.grader,true))+
    '<div class="cols">'+formField("Task or input",'<textarea name="input" required>'+esc(draft?.input)+'</textarea>')+formField("Model or agent output",'<textarea name="output" required>'+esc(draft?.output)+'</textarea>')+'</div>'+
    '<details data-sample-evidence '+(wantsAnswer || wantsSteps || draft?.reference || draft?.trajectory?'open':'')+'><summary>'+esc(sampleEvidenceLabel(wantsAnswer,wantsSteps))+'</summary>'+
    '<div data-sample-key="'+esc(selected?.id ?? "")+'">'+sampleKey(selected,draft?.reference)+'</div>'+
    formField("Agent steps in order (JSON array)",'<textarea name="trajectory" '+(wantsSteps?'required':'')+' placeholder=\'[{"tool":"search"},{"tool":"summarize"}]\'>'+esc(draft?.trajectory)+'</textarea>')+'</details>'+
    calibrationField()+'<button class="yellow spacer" type="submit" '+(pendingSample || !state.graders.length?'disabled':'')+'>'+(pendingSample?'Scoring…':'Score this output')+'</button></fieldset><div data-sample-recovery>'+sampleRecovery()+'</div></form>'+
    '<div id="grade-sample-scores" tabindex="-1">'+history+'</div></details>';
  return heading("Workspace","Graders","A grader scores a model or agent answer against your success criteria. Create one or use a saved version below.")+
    gradeCreate()+workspaceGraderReceipt()+bar("Grader library",'<div class="gc-jumps" role="group" aria-label="Jump to grader collection"><button type="button" data-catalog-jump="industry">Industry</button><button type="button" data-catalog-jump="customer">My Graders</button><button type="button" data-catalog-jump="general">General</button></div>')+
    formField("Search graders",'<input type="search" id="grade-filter" value="'+esc(gradeFilter)+'" placeholder="Name, industry, scenario or criterion">')+
    catalogSection("industry","Industry catalogue")+catalogSection("customer","My Graders")+catalogSection("general","General")+
    '<p id="gc-no-matches" hidden role="status">No matching graders.</p>'+outputTest;
}
function savedCaseNeedsAnswer(form:HTMLFormElement,grader:UiGrader) {
  if (grader.type!=="field") return needsGraderReference(grader) && form.dataset.expected!=="true";
  const available:unknown=JSON.parse(form.dataset.fieldGraders || "[]");
  return !Array.isArray(available) || !available.includes(grader.id);
}
const pendingCaseGrades=new Map<string,string>();
function activeCaseForm(form:HTMLFormElement):HTMLFormElement|null{
  const currentForm=dashElement("#grade-case",HTMLFormElement);
  return currentForm && currentForm.dataset.id===form.dataset.id && currentForm.dataset.index===form.dataset.index ? currentForm : null;
}
function caseGrading(run:UiRunDetail,r:UiResult,index:number,row?:UiCase|null,followUp=false){
  const expected=row?.reference ?? row?.gold;
  const hasExpected=run.hasQuickExpectedAnswer===true || evidencePresent(expected);
  const fieldGraders=run.manifest.mode==="quick" ? run.quickFieldGraderIds ?? [] : state.graders.filter(g=>{
    const path=referenceFieldFor(g);
    return path && includesJsonField(expected,path);
  }).map(g=>g.id);
  const rows=(run.assessments||[]).filter(a=>a.caseId===r.caseId && a.candidate===r.candidateId);
  // Report metrics come from the first recorded assessment for each original pin.
  // Show later assessments here, including an explicit re-grade on the same version.
  const original=new Map(run.report?.metrics.map(m=>[m.id,m.caseScores?.find(row=>row.caseId===r.caseId)?.values.find(v=>v.candidateId===r.candidateId)]));
  const remaining=followUp?rows.filter(a=>{
    const cell=a.graderId && original.get(a.graderId);
    if(a.source==="saved-output" || !a.graderId || !cell || cell.score!==a.value || cell.pass!==a.pass || cell.reason!==a.reason)return true;
    original.delete(a.graderId);
    return false;
  }):rows;
  const pending=pendingCaseGrades.get(run.manifest.id+"/"+index);
  return (followUp?'<p>Apply a grader to the recorded answer. The original grades stay available above.</p>':bar("Grader evaluations"))+'<div class="panel">'+(remaining.length || !followUp?scoreRows(remaining):"")+(!r.error?'<form id="grade-case" '+(pending?'aria-busy="true" ':'')+'data-id="'+esc(run.manifest.id)+'" data-index="'+index+'" data-expected="'+hasExpected+'" data-field-graders="'+esc(JSON.stringify(fieldGraders))+'">'+
    formField("Apply a saved grader",gradeSelect(pending,false,!!pending))+'<button type="submit" disabled>'+(pending?'Grading…':'Grade this output')+'</button><p data-grade-case-help role="status"></p></form>':'')+'</div>';
}
document.addEventListener("change",e=>{
  if (!textInput(e.target)) return;

  if(e.target.matches("#grade-case [name=grader]") && e.target.form) {
    const form=e.target.form,id=e.target.value,g=state.graders.find(row=>row.id===id);
    const missing=!!g && savedCaseNeedsAnswer(form,g);
    const trace=!!g && (g.type==="trajectory" || g.requiredEvidence?.includes("trajectory"));
    const scenario=g?.library?.scenario && g.library.scenario!==current?.manifest.pack?.id;
    $("[data-grade-case-help]",form).textContent=scenario ? "Use this grader with a case from its own industry scenario." :
      missing && g?.type==="field" ? expectedAnswerHelp(g)+" Test a copy of this response with that evidence." :
      missing ? "This saved case has no expected answer. Test a copy of this response with the correct answer or verified facts." :
      trace ? "This model run has no recorded agent actions. Test a copy with the observed agent steps." : "";
    const button=requireElement("button",HTMLButtonElement,form);
    button.disabled=!g || !!scenario || form.getAttribute("aria-busy")==="true";
    button.textContent=missing ? "Add expected answer and test" : trace ? "Add agent steps and test" : "Grade this output";
  }
  if(e.target.matches("#grade-sample [name=grader]")){
    if(e.target.form)editSampleRetry(e.target.form);
    const id=e.target.value;
    const g=state.graders.find(row=>row.id===id);
    showSampleEvidence(g);
  }
  if(e.target.id==="grade-type"){
    const f=e.target.form;
    if (!f || !isGradeType(e.target.value)) return;
    const decision=e.target.value==="decision";
    const field=requireElement("[name=criteria]",HTMLTextAreaElement,f);
    field.placeholder=graderHints[e.target.value];
    const wasFixed=field.readOnly;
    field.readOnly=["opik-metric","catalog"].includes(e.target.value);
    if(!wasFixed && field.readOnly) field.dataset.editableCriteria=field.value;
    if(wasFixed && !field.readOnly && field.dataset.editableCriteria!==undefined) field.value=field.dataset.editableCriteria;
    $("#gc-rule-note",f).hidden=!field.readOnly;
    if(field.readOnly)field.value=graderDraft?.criteria || graderTemplate?.criteria || "";
    if(field.parentElement) $("span",field.parentElement).textContent=decision?"Yes/no criterion · yes means pass":e.target.value==="opik"?"Evaluation criteria and scoring anchors":"Rule or rubric";
    const pass=requireElement("[name=threshold]",HTMLInputElement,f);
    if(pass.parentElement)$("span",pass.parentElement).textContent=decision?"Pass when P(yes) is at or above":"Pass threshold (0–1)";
    if((f.dataset.method==="decision")!==decision){
      if(decision){pass.dataset.other=pass.value;pass.value=pass.dataset.decision || "0.8";}
      else {pass.dataset.decision=pass.value;pass.value=pass.dataset.other || "1";}
    }
    f.dataset.method=e.target.value;
    const decisionControls=requireElement("#grade-decision",HTMLFieldSetElement,f);
    decisionControls.hidden=decisionControls.disabled=!decision;
    $("#grade-introduction",f).hidden=e.target.value!=="opik";
    $("#grade-evidence-view",f).hidden=e.target.value!=="opik";
    $("#grade-decision-view",f).hidden=!decision;
    $("#grade-no-judge",f).hidden=!["exact","contains","field","trajectory","catalog"].includes(e.target.value);
    $("#judge-choice",f).hidden=!["opik","judge","opik-metric"].includes(e.target.value);
    resetDecisionDiscovery(f);
  }
  if(e.target.name==="decision-protocol" && e.target.form?.id==="requested-items-setup")resetDecisionDiscovery(e.target.form);
  if(e.target.name==="decision-protocol" && e.target.form?.id==="grade-create"){
    const form=e.target.form,mlx=e.target.value==="mlx-vlm";
    const model=form.querySelector("[name=decision-model]")?.closest("label");
    const alternate=form.querySelector("[name=decision-fallback]")?.closest("label");
    if(model)$("span",model).textContent=mlx?"Preloaded checkpoint · absolute path":"Served model ID or alias";
    if(alternate)$("span",alternate).textContent=mlx?"Alternate checkpoint · absolute path (optional)":"Alternate served model ID (optional)";
    $("#decision-mlx-tip",form).hidden=!mlx;
    resetDecisionDiscovery(form);
  }
  if(e.target.name==="decision-provider" && e.target.form){updateDecisionProvider(e.target.form);resetDecisionDiscovery(e.target.form);}
  if(e.target.name==="decision-discovered" && e.target.form?.id==="grade-create" && e.target.value)
    requireElement("[name=decision-model]",HTMLInputElement,e.target.form).value=e.target.value;
});
document.addEventListener("input",e=>{
  if (!textInput(e.target)) return;
  if(e.target.form?.id==="grade-sample")editSampleRetry(e.target.form);
  if(e.target.name==="decision-endpoint" && e.target.form && ["grade-create","requested-items-setup"].includes(e.target.form.id))resetDecisionDiscovery(e.target.form);
  if(e.target.id==="grade-filter"){if(runLibraryRoute())quickChooserFilter=e.target.value;else gradeFilter=e.target.value;applyCatalogFilter();}
});
document.addEventListener("change",e=>{
  const radio=e.target;
  if(!(radio instanceof HTMLInputElement) || radio.name!=="grader-authoring-mode" || !radio.checked ||
    (radio.value!=="agent" && radio.value!=="manual"))return;
  graderAuthoringMode=radio.value;
  for(const panel of document.querySelectorAll<HTMLElement>("#grader-authoring [data-authoring-panel]")){
    panel.hidden=panel.dataset.authoringPanel!==graderAuthoringMode;
  }
});
document.addEventListener("click",async e=>{
  if (!(e.target instanceof Element)) return;
  const detail=e.target.closest<HTMLButtonElement>("[data-grader-details]");
  const card=detail?.closest<HTMLElement>(".gc-card");
  if(detail && card){
    setCardDetails(card,detail.getAttribute("aria-expanded")!=="true");return;
  }
  const jump=e.target.closest<HTMLButtonElement>("[data-catalog-jump]");
  if(jump){
    const section=[...document.querySelectorAll<HTMLElement>("[data-catalog-scope]")].find(s=>s.dataset.catalogScope===jump.dataset.catalogJump);
    if(section && !section.hidden){section.focus({preventScroll:true});section.scrollIntoView({block:"start"});}
    return;
  }
  const attach=e.target.closest<HTMLButtonElement>("[data-quick-attach],[data-quick-extra],[data-quick-stay],[data-quick-confirm],[data-quick-cancel]");
  const section=attach?.closest<HTMLElement>("[data-use-version]");
  if (attach && section) {
    const g=state.graders.find(g=>g.id===section.dataset.useVersion);
    if(g)await runLibraryAction(attach,section,g);
    return;
  }
  const action=e.target.closest<HTMLButtonElement>("[data-grade-run],[data-grade-continue],[data-grade-cancel],[data-grade-test]");
  const host=action?.closest<HTMLElement>("[data-use-version]");
  if(action && host){
    const grader=state.graders.find(g=>g.id===host.dataset.useVersion);
    if(grader)await chooseGraderAction(action,host,grader);
    return;
  }
  const clear=e.target.closest<HTMLButtonElement>("[data-sample-clear]");
  if(clear?.form && !pendingSample){
    retrySample=null;
    for(const field of clear.form.querySelectorAll("textarea")) {
      field.defaultValue="";
      field.value="";
    }
    const grader=requireElement("[name=grader]",HTMLSelectElement,clear.form);
    for(const option of grader.options)option.defaultSelected=option.value==="";
    grader.value="";
    const details=requireElement("[data-sample-evidence]",HTMLDetailsElement,clear.form);
    details.open=false;showSampleEvidence(undefined);
    $("select",clear.form).focus();$("[data-sample-recovery]",clear.form).replaceChildren();return;
  }
  const retry=e.target.closest<HTMLButtonElement>("[data-grade-retry]");
  if(retry){retry.disabled=true;await refreshSampleHistory();return;}
  const starter=e.target.closest<HTMLButtonElement>("[data-decision-starter]");
  const kind=starter?.dataset.decisionStarter;
  if(starter?.form && (kind==="earnings" || kind==="inspection" || kind==="disclosure")){
    const form=starter.form,example=decisionStarters[kind],general=kind==="disclosure";
    const method=requireElement("#grade-type",HTMLSelectElement,form);
    method.value="decision";method.dispatchEvent(new Event("change",{bubbles:true}));
    form.dataset.nativeStarter=String(general);
    if(general){
      const provider=requireElement("[name=decision-provider]",HTMLSelectElement,form);
      provider.value="local";provider.dispatchEvent(new Event("change",{bubbles:true}));
    }
    requireElement("[name=decision-view]",HTMLSelectElement,form).value=general?"task-answer":"case";
    for(const [name,value] of Object.entries(example)){
      const control=form.elements.namedItem(name);
      if(textInput(control)){control.value=value;control.dispatchEvent(new Event("input",{bubbles:true}));}
    }
    requireElement("input[value=reference]",HTMLInputElement,form).checked=!general;
    requireElement("input[value=trajectory]",HTMLInputElement,form).checked=false;
    const criteria=requireElement("[name=criteria]",HTMLTextAreaElement,form);
    criteria.focus();
    message(kind==="disclosure"?"Use for tasks asking the answer to flag a missing reconciliation.":"Starter applied. Review the criterion and save your grader version.");
    return;
  }
  const discover=e.target.closest<HTMLButtonElement>("[data-native-discover]");
  const panel=discover?.closest<HTMLElement>("[data-native-judge]");
  if(discover && panel){void discoverDecisionModels(panel,discover);return;}
  const toggle=e.target.closest<HTMLButtonElement>("[data-grade-default]");
  if(toggle?.dataset.gradeDefault){
    const id=toggle.dataset.gradeDefault,enabled=!state.generalGraderDefaults.includes(id),stillHere=currentVisit();
    toggle.disabled=true;
    try {
      await api.setGeneralGraderDefault(id,enabled);
      if(!stillHere())return;
      await render();
      message(enabled?"This judge revision will score eligible new runs.":"Automatic grading disabled for this revision.");
    } catch(error){if(toggle.isConnected)inlineError(toggle.closest<HTMLElement>(".grader-row") || $("#screen"),error);}finally{toggle.disabled=false;}
    return;
  }
  const template=e.target.closest<HTMLButtonElement>("[data-grade-template]");
  if(template){
    if(!await allowPageReplacement("Discard and open template") || !template.isConnected)return;
    showGraderAuthoring=true;graderDraft=null;graderEditIntent="create";
    graderTemplate=state.opikLibraryTemplates.find(t=>t.key===template.dataset.gradeTemplate) || null;
    await render(true);dashElement("#grade-create input",HTMLInputElement)?.focus();return;
  }
  const history=e.target.closest<HTMLButtonElement>("[data-grade-history]");
  if(history?.dataset.gradeHistory){
    const row=history.closest(".grader-row");
    if(!row)return;
    const uses=$("[data-grade-uses]",row);
    uses.hidden=!uses.hidden;
    history.setAttribute("aria-expanded",String(!uses.hidden));
    if(uses.hidden)return;
    uses.textContent="Loading runs…";
    api.graderRuns(history.dataset.gradeHistory).then(runs=>{
      if(!uses.isConnected)return;
      uses.innerHTML=runs.length?'<ul>'+runs.map(r=>'<li>'+link(esc(r.title+" · "+displayTime(r.created)),"run/"+encodeURIComponent(r.id),"link")+'</li>').join("")+'</ul>':"No saved runs use this version.";
    }).catch(error=>{if(uses.isConnected){uses.setAttribute("role","alert");uses.textContent=errorText(error);}});
    return;
  }
  const edit=e.target.closest<HTMLButtonElement>("[data-revise],[data-customize],[data-new-grader]");
  if(!edit || !await allowPageReplacement("Discard grader edits") || !edit.isConnected)return;
  graderTemplate=null;
  showGraderAuthoring=true;
  graderDraft=state.graders.find(g=>g.id===(edit.dataset.revise || edit.dataset.customize)) || null;
  graderEditIntent=edit.dataset.revise?"revise":edit.dataset.customize?"derive":"create";
  void render(true).then(()=>{if(graderDraft)dashElement("#grade-create input",HTMLInputElement)?.focus();});
});
document.addEventListener("toggle",e=>{
  const details=e.target;
  if(!(details instanceof HTMLDetailsElement) || !details.isConnected)return;
  if(details.id==="grader-authoring")showGraderAuthoring=details.open;
  if(details.id==="grade-sample-panel")samplePanelOpen=details.open;
},true);
async function scoreSample(form:HTMLFormElement) {
  if(pendingSample)return;
  const sameVisit=currentVisit();
  const draft=readSample(form);
  try{
    const selected=state.graders.find(g=>g.id===draft.grader);
    if (!selected) throw Error("Choose a saved grader.");
    const reference=automotivePanelRule(selected) ? draft.reference : sampleExpectedAnswer(draft.reference) ?? null;
    const field=referenceFieldFor(selected);
    if (field && !includesJsonField(reference,field)) {
      requireElement("[name=reference]",HTMLTextAreaElement,form).focus();
      throw Error(expectedAnswerHelp(selected));
    }
    if (!field && needsGraderReference(selected) && !evidencePresent(reference)) {
      requireElement("[name=reference]",HTMLTextAreaElement,form).focus();
      throw Error("Enter an expected answer or verified facts before scoring.");
    }
    if ((selected.type==="trajectory" || selected.requiredEvidence?.includes("trajectory")) && !draft.trajectory.trim())
      throw Error("Supply the recorded agent steps before scoring.");
    let trajectory:unknown;
    if(draft.trajectory.trim()){
      try{trajectory=JSON.parse(draft.trajectory);}catch{throw Error("Enter observed agent steps as a valid JSON array.");}
      if(!Array.isArray(trajectory))throw Error("Agent steps must be a JSON array.");
    }
    const calibration=calibrationInput(form);
    const consent=graderConsentById([draft.grader],"this provided output");
    if(!consent)return;
    retrySample=null;$("[data-sample-recovery]",form).replaceChildren();
    pendingSample=draft;updateSampleLock();
    const result=await api.assess({grader:draft.grader,...consent,...calibration,evidence:{input:draft.input,output:draft.output,reference,
      ...(Array.isArray(trajectory) && {trajectory})}});
    forgetNavigationEdits(form);
    if(trail()[0]!=="graders")return;
    const scores=await refreshSampleHistory();
    if(scores && sameVisit()){
      message(result.pass==null?"Unscored · "+result.reason:"Evaluation saved.");
      if(form.contains(document.activeElement))scores.focus();
    }
  }catch(error){
    retrySample={draft,error:errorText(error)};
    const recovery=document.querySelector<HTMLElement>("#grade-sample [data-sample-recovery]");
    if(recovery && trail()[0]==="graders")recovery.innerHTML=sampleRecovery();
  }finally{
    pendingSample=null;updateSampleLock();
  }
}
document.addEventListener("submit",async e=>{
  if (!(e.target instanceof HTMLFormElement)) return;

  if(e.target.id==="requested-items-setup"){e.preventDefault();await saveRequestedItemsPreset(e.target);return;}
  if(e.target.id==="grade-sample"){e.preventDefault();await scoreSample(e.target);return;}
  if(!["grade-case","grade-create"].includes(e.target.id))return;
  e.preventDefault();const f=e.target,b=requireElement("button:not([type=button])",HTMLButtonElement,f);
  const field=(name:string)=>formText(f,name),stillHere=currentVisit();
  if(b.disabled || f.hasAttribute("data-nav-saved"))return;
  f.querySelector(":scope > [data-action-error]")?.remove();
  b.disabled=true;
  const title=b.textContent;
  try{
    if(f.id==="grade-create"){
      const type=field("type");
      if (!isGradeType(type)) throw Error("Choose a grading method.");
      const definition:UiGraderDefinition={name:field("name"),criteria:field("criteria"),industry:field("industry"),category:field("category"),type,threshold:Number(field("threshold")),judgeId:field("judgeId")};
      if(type==="opik"){
        const upgrade=judgeInstructionsUpgrade();if(upgrade)throw Error(upgrade);
        const introduction=field("taskIntroduction").trim();
        if(graderDraft?.taskIntroduction && !introduction)throw Error("Enter the judge task introduction for this revision.");
        if(introduction)definition.taskIntroduction=introduction;
        const points=checkpointLines(field("checkpoints"));
        if(points.length){const issue=checkpointIssue(points);if(issue)throw Error(issue);}
        if(points.length || graderDraft?.checkpoints?.length)definition.checkpoints=points;
        const view=field("evidenceView");definition.evidenceView=view==="answer-only" || view==="task-answer"?view:"case";
      }
      if(type==="opik-metric"){
        const key=graderTemplate?.key || graderDraft?.metricKey;
        if(!key)throw Error("Choose an Opik metric template.");
        if(!definition.judgeId)throw Error("Choose the local judge model for this metric.");
        definition.metricKey=key;
      }
      if(type==="decision"){
        const local=field("decision-provider")==="local",failAt=Number(field("decision-fail"));
        if(!(failAt>=0 && failAt<definition.threshold && definition.threshold<=1)) throw Error("Choose a fail cutoff below the pass cutoff, both between 0 and 1.");
        const protocol=field("decision-protocol")==="mlx-vlm"?"mlx-vlm":"systemone",fallbackModel=field("decision-fallback").trim();
        definition.decision=local ? {provider:"local",endpoint:field("decision-endpoint").trim(),model:field("decision-model").trim(),failAt,protocol,...(fallbackModel && {fallbackModel})} :
          {provider:"openrouter",model:field("decision-hosted-model"),failAt};
        delete definition.judgeId;
        const view=field("decision-view");
        if(view==="answer-only" || view==="task-answer")definition.decisionView=view;
        else if(view==="case" && (graderDraft?.decisionView || graderDraft?.evidenceView))definition.decisionView="case";
        if(f.dataset.nativeStarter==="true"){
          if(!local)throw Error("Choose a discovered local judge for this starter.");
          definition.confirmNative=true;
        }
        const checked=new FormData(f).getAll("decision-evidence");
        definition.requiredEvidence=(["reference","trajectory"] as const).filter(key=>checked.includes(key));
      }
      const payload:UiGraderSave=graderEditIntent==="create" || !graderDraft ? {...definition,intent:"create"} :
        {...definition,intent:graderEditIntent,sourceGraderId:graderDraft.id};
      const unlock=lockNavigationWrite(f);
      let savedId:string;
      try{savedId=await api.saveGrader(payload);}finally{unlock();}
      if(!stillHere() || !f.isConnected)return;
      graderEditIntent="create";graderTemplate=null;
      consumeSavedForm(f);graderDraft=null; recordWorkspaceSave([{id:savedId,label:definition.name}]);
    }
    else {
      f.setAttribute("aria-busy","true");
      const picker=requireElement("[name=grader]",HTMLSelectElement,f);
      const grader=picker.value;
      picker.disabled=true;
      b.textContent="Grading…";
      if(!f.dataset.id)throw Error("Reopen the saved case before grading it.");
      const selected=state.graders.find(g=>g.id===grader);
      if (!selected) throw Error("Choose a saved grader.");
      if (savedCaseNeedsAnswer(f,selected) || selected.type==="trajectory" || selected.requiredEvidence?.includes("trajectory")) {
        if (pendingSample) throw Error("An output test is in progress. Wait for it to finish.");
        const run=current,result=run?.results[Number(f.dataset.index)];
        if (!run || run.manifest.id!==f.dataset.id || !result?.output) throw Error("Open the saved response before testing its output.");
        if (retrySample && !await allowPageReplacement("Replace output test","the current output test",f)) return;
        const row=!result.dispatchedMessages && run.manifest.datasetId ?
          (await api.dataset(run.manifest.datasetId)).rows.find(r=>r.case_id===result.caseId) : undefined;
        if (!stillHere()) return;
        const input=result.dispatchedMessages ?? row?.messages ?? (row ? {prompt:row.prompt || run.manifest.pack?.system,input:row.input} : run.manifest.prompt);
        retrySample={error:"",draft:{grader,input:typeof input==="string"?input:JSON.stringify(input ?? "",null,2),output:result.output,reference:"",trajectory:""}};
        samplePanelOpen=true;
        navigateAfterDecision("graders");return;
      }
      const request:UiGradeRequest={grader,run:f.dataset.id,index:Number(f.dataset.index)};
      const consent=graderConsentById([grader],"this saved case");
      if(!consent)return;
      const key=request.run+"/"+request.index;
      if(pendingCaseGrades.has(key))return;
      pendingCaseGrades.set(key,grader);
      let result:UiAssessment;
      try{result=await api.assess({...request,...consent});}finally{pendingCaseGrades.delete(key);}
      if(trail()[0]!=="run" || trail()[1]!==request.run)return;
      if(activeCaseForm(f))message(result.pass==null?"Unscored · "+result.reason:"Evaluation saved.");
    }
    await render();
    if(!stillHere())return;
    if(f.id==="grade-create")document.getElementById("grader-receipt")?.focus();
  }catch(error){
    const owner=f.id==="grade-case"?activeCaseForm(f):f;
    if(owner)inlineError(owner,error);
  }finally{
    if(f.id==="grade-case"){
      const owner=activeCaseForm(f);
      if(owner?.getAttribute("aria-busy")==="true"){
        owner.removeAttribute("aria-busy");
        const picker=requireElement("[name=grader]",HTMLSelectElement,owner);
        picker.disabled=false;picker.dispatchEvent(new Event("change",{bubbles:true}));
      }
    }else{b.disabled=f.hasAttribute("data-nav-saved");b.textContent=title;}
  }
});
