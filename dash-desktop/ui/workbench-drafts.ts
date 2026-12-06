"use strict";
interface MountedDraft {key:string;info:WorkbenchDraftInfo|null;initial:WorkbenchDraftBody;prepared:UiDraft|null;edited:boolean;privateEdited:boolean;privateVersion:number;saving:boolean;acceptedRun?:string}
const mountedDrafts=new Map<UiMode,MountedDraft>();
const recoveredDraftModes=new Set<UiMode>();
const draftSessionKey=(mode:UiMode)=>scopedStorage("dash.workbenchDraft."+mode,mode);
function currentDraftMode(hash=visibleHash):UiMode|null{
  return entryFromHash(hash)?.mode ?? null;
}
function captureRunDraft(mode:UiMode):WorkbenchDraftBody{
  const w=workflows[mode],q=mode==="quick"?quickGradePlan():undefined,d=mode==="dataset"?dataset():null;
  const criteria=scoreCriteria(mode);
  const scorer=d?(pack()?.kind==="reference"?datasetScoringMethod(d):"scenario"):null;
  return {mode,candidateScope:activeScopes[mode],...visualLaunchFields(w),...(w.sampling && {sampling:{...w.sampling}}),launchRequestId:w.launchRequestId,...(w.lineageParentId && {lineageParentId:w.lineageParentId}),...(w.repeat && {repeat:{sourceId:w.repeat.sourceId,requestId:w.repeat.requestId}}),datasetId:d?.id ?? "",approvedId:w.approved?.id ?? null,preparedId:w.approved?null:w.draft?.draftId ?? null,parentId:w.parentId,sourceRunId:w.sourceRunId,
    objective:w.objective,metrics:w.metrics,domain:w.domain,...(w.expertOccupation && {expertOccupation:w.expertOccupation}),chosenMetrics:w.chosenMetrics,criteria:w.criteria,inputCap:w.inputCap,outputCap:w.outputCap,
    ...(w.clarification && {clarification:w.clarification}),
    ...(runInputReady(w) && {runStage:currentRunStage(w)}),...(w.quickStep!==undefined && {quickStep:w.quickStep}),...(w.inlineMarks && {inlineMarks:w.inlineMarks.map(mark=>({...mark}))}),
    ...(w.sourceOffset!==undefined && {sourceOffset:w.sourceOffset}),...(w.reviewBindings!==undefined && {reviewBindings:w.reviewBindings}),
    ...(w.viewedStep!==undefined && {viewedStep:w.viewedStep}),...(w.simulationEdits && {simulationEdits:[...w.simulationEdits]}),
    ...(w.reviewPairs && {reviewPairs:w.reviewPairs.map(row=>({...row}))}),...(w.revisionInstruction && {revisionInstruction:w.revisionInstruction}),
    ...(w.difficulties && {difficulties:[...w.difficulties]}),structuredOutput:!!w.structuredOutput,variant:!!w.variant,reviewPrompt:w.reviewPrompt,reviewMetrics:w.reviewMetrics,reviewInput:w.reviewInput ?? "",reviewSchema:w.reviewSchema ?? "",
    lanes:[...modelSelections[mode].lanes],graderIds:mode==="dataset"?[...datasetGradeSelection(activeDatasetGraderScope())]:[...(q?.saved ?? [])],
    measures:[...(q?.measures ?? [])].map(([metric,entry])=>{
      const {choice,removedChoice,judgeId,threshold,evidence,edited,binary,judgeEdited}=entry;
      const generated=q?.options && quickGradingRows(q.options).find(r=>r.metric===metric)?.generated;
      return {metric,...(checkpointSetting(entry,generated)!=="off" && {checkpoints:checkpointSetting(entry,generated)}),customRubric:choice==="rubric" && (entry.restoreGeneratedCriteria===false || (!!generated && generated.criteria!==entry.criteria)),
        ...(choice==="rubric" && (entry.restoreGeneratedIntroduction===false || (generated && generated.taskIntroduction!==entry.taskIntroduction)) && {customIntroduction:true}),
        editor:{choice,removedChoice,judgeId,threshold,evidence,edited,binary,judgeEdited}};
    }),designed:!!q?.designed,inspectionOnly:!!q?.inspectionOnly,
    scorer,caseJudgeId:scorer==="case-judge" || w.approved?.gdpvalSource?datasetCaseJudge(w):"",weights:criteria.length?draftCard(mode,criteria):null};
}
// JSON from SQLite and renderer objects can have different key order.
function sameDraft(left:WorkbenchDraftBody,right:WorkbenchDraftBody){
  // Reopening a reached step changes where work resumes, but doesn't edit the setup.
  const ordered=(key:string,value:unknown)=>(key==="viewedStep" || key==="quickStep" || key==="runStage")?undefined:isRecord(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])) : value;
  return JSON.stringify(left,ordered)===JSON.stringify(right,ordered);
}
function establishDraft(mode:UiMode){
  if(!mountedDrafts.has(mode))mountedDrafts.set(mode,{key:crypto.randomUUID(),initial:captureRunDraft(mode),prepared:workflows[mode].draft,info:null,edited:false,privateEdited:false,privateVersion:0,saving:false});
}
function mountedIsDirty(mode:UiMode){
  const m=mountedDrafts.get(mode);
  return !!m?.edited && (m.privateEdited || !sameDraft(m.initial,captureRunDraft(mode)));
}
function markDraftInput(e:Event){
  if(!(e.target instanceof Element) || !e.target.closest("#screen"))return;
  const mode=currentDraftMode();
  const mounted=mode && mountedDrafts.get(mode);
  if(mounted){
    mounted.edited=true;
    if(mode==="quick" && (e.type==="input" || e.type==="change") && e.target.matches("#qc-grading textarea:not(#qc-sample-answer), #qc-grading [data-key-part]")){mounted.privateEdited=true;mounted.privateVersion++;}
  }
}
for(const event of ["input","change","click"])document.addEventListener(event,markDraftInput,true);
function detachWorkbenchDraft(mode:UiMode){
  mountedDrafts.delete(mode);recoveredDraftModes.add(mode);
  try{sessionStorage.removeItem(draftSessionKey(mode));}catch{/* The persistent copy lives in SQLite. */}
}
function installDraft(body:WorkbenchDraftBody,prepared:UiDraft|null){
  if(body.clarification?.answers?.length)throw Error("Quit DASH completely, then reopen this saved draft to load its previously submitted answers.");
  const mode=body.mode;
  activateScope(mode,inferredScope(body.lanes,body.candidateScope));
  const w=plannerState(mode);
  const snapshot=body.datasetId?state.datasets.find(d=>d.id===body.datasetId):null;
  if(body.datasetId && !snapshot)throw Error("The saved dataset snapshot is unavailable.");
  const approved=body.approvedId?state.prompts.find(p=>p.id===body.approvedId && p.mode===mode):null;
  if(body.repeat && (mode!=="quick" || !approved))throw Error("The saved repeat needs its original approved Quick prompt.");
  if(body.launchRequestId)w.launchRequestId=body.launchRequestId;
  if(body.lineageParentId)w.lineageParentId=body.lineageParentId;
  if(body.repeat)w.repeat={...body.repeat};
  if(body.sampling)w.sampling={...body.sampling};
  if(body.visualEvidence)w.visualEvidence=visualBindings(body.visualEvidence);
  if(body.approvedId && !approved)throw Error("The saved prompt version is unavailable.");
  if(mode==="dataset"){
    datasetId=snapshot?.id ?? "";if(snapshot)packId=snapshot.pack;
    readDatasetSetup=true;missingDatasetSetup=false;
  }
  Object.assign(w,{objective:body.objective,metrics:body.metrics,domain:body.domain,expertOccupation:body.expertOccupation,chosenMetrics:body.chosenMetrics,criteria:body.criteria,inputCap:body.inputCap,outputCap:body.outputCap,
    datasetId:body.datasetId,parentId:body.parentId,sourceRunId:body.sourceRunId,difficulties:body.difficulties,structuredOutput:body.structuredOutput,variant:body.variant,
    clarification:body.clarification,quickStep:body.quickStep,runStage:body.runStage,inlineMarks:body.inlineMarks,sourceOffset:body.sourceOffset,reviewBindings:body.reviewBindings,
    viewedStep:body.viewedStep,simulationEdits:body.simulationEdits,reviewPairs:body.reviewPairs,revisionInstruction:body.revisionInstruction,
    reviewPrompt:body.reviewPrompt,reviewMetrics:body.reviewMetrics,reviewInput:body.reviewInput,reviewSchema:body.reviewSchema,caseJudgeId:body.caseJudgeId,draft:prepared,approved:approved || null});
  workflows[mode]=w;
  const previous=mode==="quick"?[...quickGradingPlans.values()]:[];
  previous.forEach(p=>{p.expectedAnswer="";p.inspectionDraft="";});
  modelSelections[mode]={...emptySelection(),lanes:[...body.lanes]};
  const scope=cardScope(mode);
  if(w.repeat){leaveQuickSetup();}
  else if(mode==="quick"){
    if(approved){
      const plan=newQuickGradingPlan(approved.id);
      plan.saved=new Set(body.graderIds);plan.designed=body.designed;plan.inspectionOnly=body.inspectionOnly;
      plan.measures=new Map(body.measures.map(m=>[m.metric,{...m.editor,...(m.checkpoints==="proposed" && {restoreCheckpoints:true}),...(m.checkpoints==="custom" && {checkpointText:""}),criteria:"",...(m.customIntroduction && {taskIntroduction:""}),restoredChoice:true,restoreGeneratedIntroduction:!m.customIntroduction,restoreGeneratedCriteria:!m.customRubric}]));
      quickGradingPlans.set(approved.id,plan);
      writeGraderAttachment(scope,body.graderIds,!body.designed,body.measures.flatMap((m,index)=>m.editor.choice.startsWith("saved:")?[{index,id:m.editor.choice.slice(6)}]:[]));
      pendingQuickLineup=null;resumedQuickId=approved.id;rememberQuickLineup(true);
    }else leaveQuickSetup();
  }else{
    if(body.scorer)datasetScorerChoices.set(body.datasetId,body.scorer);else datasetScorerChoices.delete(body.datasetId);
    datasetGradeSelections.set(scope,new Set(body.graderIds));writeGraderAttachment(scope,body.graderIds);rememberDatasetSetup();
  }
  installScorecardDraft(mode,scope,body.weights);
}
async function restoreNamedDraft(id:string,applies=()=>true,record?:WorkbenchDraftRecord){
  const saved=record ?? await api.openWorkbenchDraft(id);
  if(!applies())return;
  installDraft(saved.body,saved.prepared);
  const mode=saved.body.mode;
  if(!saved.body.launchRequestId)workflows[mode].launchRequestId=saved.info.id;
  mountedDrafts.set(mode,{key:saved.info.id,info:saved.info,initial:{...saved.body,launchRequestId:workflows[mode].launchRequestId},prepared:saved.prepared,privateEdited:false,edited:false,privateVersion:0,saving:false});
  recoveredDraftModes.add(mode);
  try{sessionStorage.setItem(draftSessionKey(mode),id);}catch{/* Drafts remains available after restart. */}
  return mode;
}
async function recoverNamedDraft(mode:UiMode,applies:()=>boolean){
  if(recoveredDraftModes.has(mode))return;
  let id:string|null=null;
  try{id=sessionStorage.getItem(draftSessionKey(mode));}catch{/* Use the Drafts destination instead. */}
  if(id){
    const record=await api.openWorkbenchDraft(id);
    if(!applies())return;
    const scope=inferredScope(record.body.lanes,record.body.candidateScope);
    if(scope===activeScopes[mode])await restoreNamedDraft(id,applies,record);
    else {
      // Older sessions used a single pointer for Quick compare and Agent EvalBench.
      const old=draftSessionKey(mode),next="dash.workbenchDraft."+mode+(scope==="models"?"":"."+scope);
      try{if(!sessionStorage.getItem(next))sessionStorage.setItem(next,id);sessionStorage.removeItem(old);}catch{/* The named draft remains in Drafts. */}
    }
  }
  if(applies())recoveredDraftModes.add(mode);
}
// The runner advances a named draft's revision and next request ID in the run transaction.
async function reconcileLaunchedDraft(w:UiWorkflow,m:MountedDraft) {
  const run=m.acceptedRun,previous=m.info;
  if(!run || !previous)return;
  const saved=await api.openWorkbenchDraft(m.key);
  if(workflows[w.mode]!==w || mountedDrafts.get(w.mode)!==m || m.acceptedRun!==run)return;
  if(saved.info.revision===previous.revision+1 && saved.body.lineageParentId===run && saved.body.launchRequestId){
    const advanced={...m.initial,lineageParentId:run,launchRequestId:saved.body.launchRequestId,
      ...(m.initial.repeat && saved.body.repeat && {repeat:{sourceId:run,requestId:saved.body.repeat.requestId}})};
    if(sameDraft(saved.body,advanced)){
      m.info=saved.info;m.initial=saved.body;
      w.launchRequestId=saved.body.launchRequestId;
      if(w.repeat && saved.body.repeat)w.repeat={...w.repeat,...saved.body.repeat};
    }
  }
  delete m.acceptedRun;
}
async function saveNamedDraft(mode:UiMode){
  establishDraft(mode);
  const m=mountedDrafts.get(mode);
  if(!m)throw Error("Open an evaluation setup before saving.");
  if(visualEditors.get(workflows[mode])?.operation)throw Error("Wait for the visual evidence to finish attaching before saving the draft.");
  if(workflows[mode].busy)throw Error("Wait for the current operation to finish before saving.");
  if(m.saving)throw Error("The draft is being saved. Wait for the save to finish.");
  m.saving=true;
  try{
    if(m.acceptedRun){
      const workflow=workflows[mode];
      await reconcileLaunchedDraft(workflow,m);
      if(mountedDrafts.get(mode)!==m || workflows[mode]!==workflow)return null;
    }
    const body=captureRunDraft(mode),prepared=body.preparedId?workflows[mode].draft:null,privateVersion=m.privateVersion;
    const info=await api.saveWorkbenchDraft({id:m.key,revision:m.info?.revision ?? 0,body});
    if(mountedDrafts.get(mode)!==m)return null;
    m.info=info;m.initial=body;m.prepared=prepared;
    m.privateEdited=m.privateVersion!==privateVersion;
    m.edited=m.privateEdited || !sameDraft(body,captureRunDraft(mode));
    try{sessionStorage.setItem(draftSessionKey(mode),info.id);}catch{/* The saved setup can be reopened from Drafts. */}
    return info;
  }finally{m.saving=false;}
}
function hasDepartureChanges(mode:UiMode) {
  return mountedIsDirty(mode) || !!visualEditors.get(workflows[mode])?.operation || cancelableDraftPlanning(workflows[mode]);
}
function departureMode(next:string):UiMode|null{
  const mode=currentDraftMode();
  if(!mode || !hasDepartureChanges(mode))return null;
  const own="#"+modeRoute(mode),picker="#"+runLibraryPath(mode);
  const path=next.split("?")[0];
  if(path===own || (picker!=="#graders" && (path===picker || path==="#"+runAgentCatalogPath(mode))))return null;
  return mode;
}
function savedDraftControls(mode:UiMode){
  const m=mountedDrafts.get(mode);
  return '<div class="draft-actions">'+'<small data-saved-time>'+esc(m?.info?"Saved draft · "+displayTime(m.info.updated):"")+'</small>'+
    '<button class="quiet" type="button" data-save-run-draft="'+mode+'">Save draft</button></div>'+
    (m?.info && mode==="quick"?'<p data-draft-rubric class="wf-hint" '+(draftMissingRubric()?"":"hidden")+'>Re-enter the custom grader wording or choose a saved grader version before running.</p>'+
      '<p data-draft-key class="wf-hint" '+(draftMissingKey()?"":"hidden")+'>Re-enter the private case answer key before running this draft.</p>':"");
}
function draftMissingRubric(){return [...(quickGradePlan()?.measures.values() ?? [])].some(e=>e.choice==="rubric" && (!e.criteria.trim() || e.taskIntroduction===""));}
function draftMissingKey(){
  const p=quickGradePlan();
  if(!p?.options)return false;
  const users=quickKeyUsers(p);
  return !!((users.facts.length && !p.expectedAnswer.trim()) || (users.inspection.length && !p.inspectionDraft?.trim()));
}
function refreshDraftHints(){
  const rubric=document.querySelector<HTMLElement>("[data-draft-rubric]"),key=document.querySelector<HTMLElement>("[data-draft-key]");
  if(rubric)rubric.hidden=!draftMissingRubric();
  if(key)key.hidden=!draftMissingKey();
}
async function workbenchDraftPage(){
  const drafts=await api.listWorkbenchDrafts();
  return heading("Workbench","Drafts","Resume an evaluation setup saved on this device.")+(drafts.length?
    '<div class="panel">'+table(["Evaluation","Run type","Stage","Dataset snapshot","Saved",""],drafts.map(d=>[esc(d.title),esc(entryName(d.mode,d.candidateScope ?? "models")),esc(d.stage),esc(d.snapshot || "—"),esc(displayTime(d.updated)),
      '<button type="button" class="quiet" data-open-run-draft="'+esc(d.id)+'" aria-label="Resume '+esc(d.title)+'">Resume</button>']))+'</div>':
    '<p>No saved drafts. Choose <strong>Save draft</strong> in Quick compare, Agent EvalBench or Dataset run.</p>');
}
document.addEventListener("click",async e=>{
  const button=e.target instanceof Element?e.target.closest<HTMLButtonElement>("[data-open-run-draft],[data-save-run-draft]"):null;
  if(!button || button.disabled)return;
  const same=currentVisit();button.disabled=true;
  try{
    if(button.dataset.openRunDraft){
      const mode=await restoreNamedDraft(button.dataset.openRunDraft,same);
      if(mode && same())navigateAfterDecision(modeRoute(mode));
    }else if(isRunMode(button.dataset.saveRunDraft)){
      const info=await saveNamedDraft(button.dataset.saveRunDraft);
      if(info && same()){
        const label=button.parentElement?.querySelector("[data-saved-time]");
        if(label)label.textContent="Saved draft · "+displayTime(info.updated);
        message(mountedIsDirty(button.dataset.saveRunDraft)?"Earlier edits saved. Save again to include your latest changes.":"Evaluation setup saved in Drafts.");
      }
    }
  }catch(error){if(same())inlineError(button.parentElement ?? button,error);}
  finally{if(button.isConnected)button.disabled=false;}
});
