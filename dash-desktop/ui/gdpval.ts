"use strict";

let gdpvalCollections:UiGdpvalCollection[]|undefined;
function writtenGdpvalFormat(panel:HTMLDetailsElement):"written"|undefined{
  return panel.dataset.gdpvalFormat==="written"?"written":undefined;
}
function writtenGdpvalRequest(panel:HTMLDetailsElement):{format?:"written"}{
  return writtenGdpvalFormat(panel)?{format:"written"}:{};
}
function pickerCollections(panel:HTMLDetailsElement){
  if(!writtenGdpvalFormat(panel))return gdpvalCollections ?? [];
  return (gdpvalCollections ?? []).map(collection=>({...collection,tasks:collection.tasks.flatMap(task=>
    task.writtenTitle?[{...task,title:task.writtenTitle}]:[])})).filter(collection=>collection.tasks.length);
}
function gdpvalSnapshot(d:UiDataset|undefined) {
  return d?.publishedGdpval===true || d?.derivedGdpval===true;
}

const gdpvalReads=new WeakMap<HTMLDetailsElement,symbol>();
function finishGdpvalRead(panel:HTMLDetailsElement,ticket:symbol){
  if(gdpvalReads.get(panel)===ticket)gdpvalReads.delete(panel);
}
const gdpvalReviewed=new WeakMap<HTMLDetailsElement,UiGdpvalTask[]>();
const gdpvalSelections=new WeakMap<UiWorkflow,{collectionId:string;source:UiGdpvalTask;companions:UiGdpvalTask[]}>();
function pickerWorkflow(panel:HTMLDetailsElement){
  const mode=panel.dataset.gdpvalMode;
  return mode==="quick" || mode==="dataset"?workflows[mode]:undefined;
}

function gdpvalPicker(w:UiWorkflow,fromOverview=false) {
  if(w.busy || (!fromOverview && (w.repeat || w.lineageParentId)))return "";
  return '<details open class="wf-options gdpval-picker" data-gdpval-mode="'+w.mode+'"><summary>GDPval work samples</summary>'+
    '<div class="wf-options-body" data-gdpval-body></div></details>';
}

function gdpvalSelection(panel:HTMLDetailsElement) {
  const collectionId=panel.querySelector<HTMLSelectElement>("[data-gdpval-collection]")?.value;
  const taskId=panel.querySelector<HTMLSelectElement>("[data-gdpval-task]")?.value;
  const collection=pickerCollections(panel).find(item=>item.id===collectionId);
  return {collection,task:collection?.tasks.find(item=>item.id===taskId)};
}

function gdpvalStatus(panel:HTMLDetailsElement,text:string) {
  const status=panel.querySelector<HTMLElement>("[data-gdpval-status]");
  if(status)status.textContent=text;
}

function gdpvalTaskOptions(collection:UiGdpvalCollection) {
  return collection.tasks.map(task=>'<option value="'+esc(task.id)+'">'+esc(task.title+(task.status==="blocked"?" · unavailable":""))+'</option>').join("");
}

function selectGdpvalCase(panel:HTMLDetailsElement,collectionId:string,taskId:string){
  const collection=pickerCollections(panel).find(c=>c.id===collectionId);
  if(!collection?.tasks.some(t=>t.id===taskId))return false;
  const filter=requireElement("[data-gdpval-collection]",HTMLSelectElement,panel);
  const task=requireElement("[data-gdpval-task]",HTMLSelectElement,panel);
  filter.value=collectionId;task.innerHTML=gdpvalTaskOptions(collection);task.value=taskId;
  panel.dataset.reviewingCase=taskId;
  return true;
}

const restartGdpvalReview="Quit and reopen DASH to use the updated GDPval rubric review.";
function supportsGdpvalReview(){
  return state.gdpvalSourceReviewVersion===1 && typeof api.previewGdpvalTask==="function";
}
function previousGdpvalPreview(task:UiGdpvalTask){
  return task.status==="ready" && task.reviewDigest===undefined && task.revision===undefined &&
    !!task.prompt?.trim() && !!task.rubricItems?.length && Number.isSafeInteger(task.totalRubricItems);
}
function validGdpvalRubric(source:UiGdpvalTask){
  const items=source.rubricItems;
  return !!items?.length && Number.isSafeInteger(source.totalRubricItems) && source.totalRubricItems!>=items.length &&
    !!source.reviewDigest && /^[a-f0-9]{64}$/.test(source.reviewDigest) &&
    new Set(items.map(item=>item.id)).size===items.length &&
    items.every(item=>item.id && item.criterion.trim() && Number.isSafeInteger(item.points) && item.points>0);
}
function gdpvalRubricContent(source:UiGdpvalTask,showScope=true){
  const items=source.rubricItems ?? [],points=items.reduce((sum,item)=>sum+item.points,0);
  const scored=new Set(items.map(item=>item.id));
  const itemRows=(rows:typeof items,full=false)=>'<ol class="gdpval-criteria">'+rows.map(item=>
    '<li><span>'+esc(item.criterion)+'</span><span class="criterion-points">'+esc(item.points)+' '+(item.points===1?'point':'points')+
    (full?' · '+(scored.has(item.id)?'Scored in DASH':'Outside DASH score'):'')+'</span></li>').join("")+'</ol>';
  const revision=source.revision,row=source.sourceRow;
  const citation=revision && typeof row==="number"?knowledgeSourceLink("https://datasets-server.huggingface.co/rows?"+new URLSearchParams({
    dataset:"openai/gdpval",config:"default",split:"train",revision,offset:String(row),length:"1"}),revision):"OpenAI GDPval";
  const full=source.publishedRubric?.length===source.totalRubricItems && source.publishedRubric;
  const valid=validGdpvalRubric(source);
  return '<section data-gdpval-scored><h4>What the grader scores</h4>'+(showScope?'<p>'+esc(source.scope)+'</p>':'')+
    (valid?'<p><strong>'+items.length+' of '+esc(source.totalRubricItems)+' published criteria · '+points+' possible points</strong></p>'+
      itemRows(items)+'<p class="wf-hint">Pass at 80% of the selected points. Candidates receive the task. The judge receives these criteria after they answer.</p>':
      '<p role="alert">The verified point values or scoring criteria are missing. Retry the preview to review and approve this rubric.</p>')+'</section>'+
    '<details data-gdpval-full><summary>All '+esc(source.totalRubricItems ?? "published")+' criteria</summary>'+
    (full?itemRows(full,true):'<p>The complete published rubric is available from the source. The saved scoring criteria are listed above.</p>')+'</details>'+
    '<p class="wf-hint">OpenAI GDPval · '+esc(source.occupation)+' · '+citation+(revision?' · Revision <code>'+esc(revision.slice(0,8))+'</code>':'')+'</p>';
}
function displayGdpvalPreview(panel:HTMLDetailsElement,source:UiGdpvalTask,companions:UiGdpvalTask[]){
  const previews=[source,...companions];
  const approve=requireElement("[data-gdpval-load]",HTMLButtonElement,panel);
  const retry=requireElement("[data-gdpval-preview]",HTMLButtonElement,panel);
  const body=requireElement("[data-gdpval-preview-body]",HTMLElement,panel);
  // The last shipped runner returns the prompt and points without the source-review receipt or revision.
  if(previews.some(previousGdpvalPreview)){
    gdpvalReviewed.delete(panel);body.replaceChildren();approve.disabled=true;retry.hidden=true;
    gdpvalStatus(panel,restartGdpvalReview);
    return;
  }
  const request=(task:UiGdpvalTask)=>'<h4>'+(task.writtenQuestion?'Occupational question · adapted from GDPval':'Published task objective')+'</h4><pre class="gdpval-request" tabindex="0">'+esc(task.prompt ?? "")+'</pre>'+
    (task.writtenQuestion && task.publishedPrompt?'<details><summary>Original GDPval assignment</summary><pre class="gdpval-request">'+esc(task.publishedPrompt)+'</pre></details>':'')+gdpvalRubricContent(task);
  body.innerHTML=request(source)+companions.map(task=>'<details class="gdpval-slice-case"><summary>'+esc(task.title)+'</summary>'+request(task)+'</details>').join("");
  const valid=previews.every(task=>task.status==="ready" && validGdpvalRubric(task));
  approve.disabled=!valid;
  retry.hidden=valid;
  gdpvalStatus(panel,valid?"Ready for your review and approval.":"Approval needs a verified request and scored criteria with source points.");
  if(!valid)return;
  gdpvalReviewed.set(panel,[source,...companions]);
  refreshVariationPanel(panel,source);
  if(variationChoices.get(panel)?.size)gdpvalStatus(panel,"Review the selected conditions before approving the variation, or clear them to use the selected wording.");
}
function gdpvalApprovedRubric(p:UiApproved){
  const source=p.gdpvalSource;
  return source?'<details class="gdpval-saved" data-gdpval-approved="'+esc(source.datasetId)+'" data-task="'+esc(source.taskId)+'"><summary>Approved source rubric</summary><div data-gdpval-saved-body></div></details>':"";
}
async function showSavedGdpvalRubric(panel:HTMLDetailsElement){
  const datasetId=panel.dataset.gdpvalApproved,taskId=panel.dataset.task;
  const target=panel.querySelector<HTMLElement>("[data-gdpval-saved-body]");
  if(!datasetId || !taskId || !target || target.hasChildNodes())return;
  if(!supportsGdpvalReview()){target.textContent=restartGdpvalReview;return;}
  target.textContent="Reading the approved criteria from the local snapshot…";
  try{
    const source=await api.previewGdpvalTask({datasetId,taskId});
    if(!target.isConnected)return;
    if(previousGdpvalPreview(source)){target.textContent=restartGdpvalReview;return;}
    if(source.id!==taskId || !validGdpvalRubric(source))throw Error("The approved criteria could not be verified from this local source.");
    target.innerHTML=gdpvalRubricContent(source,!panel.closest("[data-gdpval-attribution]") && !panel.parentElement?.querySelector("[data-gdpval-attribution]"));
  }catch(error){
    if(target.isConnected)target.innerHTML='<p role="alert">'+esc(errorText(error))+'</p><button class="quiet" type="button" data-gdpval-retry-saved>Retry local rubric</button>';
  }
}

function showGdpvalTask(panel:HTMLDetailsElement) {
  const {collection,task}=gdpvalSelection(panel);
  const view=panel.querySelector<HTMLElement>("[data-gdpval-case]");
  if(!view || !collection || !task)return;
  cancelVariation(panel);gdpvalReads.delete(panel);
  const quick=panel.dataset.gdpvalMode==="quick",ready=collection.tasks.filter(item=>item.status==="ready");
  gdpvalReviewed.delete(panel);
  panel.querySelectorAll<HTMLButtonElement>("[data-gdpval-sample]").forEach(button=>
    button.setAttribute("aria-pressed",String(!!panel.dataset.reviewingCase && button.dataset.gdpvalSample===task.id)));
  if(!panel.hasAttribute("data-reviewing-case")){
    view.replaceChildren();
    return;
  }
  const disabled=quick?task.status==="blocked":!ready.length;
  view.innerHTML='<div class="gdpval-provenance"><strong>'+esc(task.title)+'</strong><small>'+esc(task.occupation+' · '+task.sector)+'</small></div>'+
    (quick?'':'<p>'+esc(task.occupation)+' · '+ready.length+(writtenGdpvalFormat(panel)?' written ':' published ')+(ready.length===1?'case':'cases')+' in this dataset. Each case uses its own source rubric.</p>')+
    '<div data-gdpval-preview-body></div>'+
    '<p role="status" data-gdpval-status>'+(disabled?esc(task.reason || "This case requires source files unavailable in this evaluation."):"Review the verified scoring criteria before approving.")+'</p>'+
    '<div data-gdpval-variation-host></div><div class="gdpval-review-actions"><button type="button" class="primary-action" data-gdpval-load disabled>'+esc(quick?"Approve source rubric and continue":"Approve source rubric and use dataset")+'</button>'+
    '<button type="button" class="quiet" data-gdpval-preview>Retry preview</button>'+
    '<button type="button" class="quiet" data-gdpval-close>Return to my task</button></div>';
  const owner=pickerWorkflow(panel);
  const prior=owner && gdpvalSelections.get(owner);
  if(prior?.collectionId===collection.id && prior.source.id===task.id)displayGdpvalPreview(panel,prior.source,prior.companions);
}

async function showGdpvalCatalog(panel:HTMLDetailsElement) {
  const body=panel.querySelector<HTMLElement>("[data-gdpval-body]");
  if(!body || !panel.open || body.querySelector("[data-gdpval-collection]"))return;
  if(typeof api.gdpvalCatalog!=="function" || typeof api.loadGdpvalExample!=="function" || !supportsGdpvalReview()){
    body.textContent=restartGdpvalReview;return;
  }
  const ticket=Symbol();gdpvalReads.set(panel,ticket);
  body.innerHTML='<p role="status">Reading the sample catalogue…</p>';
  try{
    const catalog=gdpvalCollections ?? await api.gdpvalCatalog();
    if(!panel.isConnected || !panel.open || gdpvalReads.get(panel)!==ticket)return;
    gdpvalCollections=catalog;
    const supportsWritten=catalog.some(collection=>collection.tasks.some(task=>task.writtenTitle));
    const owner=pickerWorkflow(panel),prior=owner && gdpvalSelections.get(owner);
    if(!panel.dataset.gdpvalFormat)panel.dataset.gdpvalFormat=supportsWritten && (!prior || prior.source.writtenQuestion)?"written":"original";
    const written=!!writtenGdpvalFormat(panel);
    const collections=pickerCollections(panel);
    const first=collections[0];
    if(!first){body.textContent="The GDPval catalogue has no available collections.";return;}
    const dataset=panel.dataset.gdpvalMode==="dataset";
    const cards=collections.flatMap(collection=>(dataset?collection.tasks.slice(0,1):collection.tasks).map(task=>'<button type="button" class="gdpval-sample quiet" aria-pressed="false" data-gdpval-sample="'+esc(task.id)+'" data-collection="'+esc(collection.id)+'"><strong>'+esc(dataset?task.occupation:task.title)+'</strong><small>'+esc(dataset?(collection.id==="automotive"?"Automotive":collection.industry)+" · "+collection.tasks.length+(written?" written ":" published ")+(collection.tasks.length===1?"case":"cases"):task.occupation)+'</small></button>')).join("");
    const scoringScopes=dataset && !written?[...new Set(collections.flatMap(collection=>collection.tasks.map(task=>task.scope)))]:[];
    body.innerHTML=(supportsWritten?'<label class="field"><span>Sample format</span><select data-gdpval-format-choice><option value="written" '+(written?'selected':'')+'>Occupational questions · adapted from GDPval</option><option value="original" '+(!written?'selected':'')+'>Original GDPval assignments</option></select></label>':'')+
      '<div class="gdpval-samples" aria-label="GDPval samples">'+cards+'</div>'+
      scoringScopes.map(scope=>'<p data-gdpval-score-scope>'+esc(scope)+'</p>').join("")+
      '<details class="gdpval-filters"><summary>Browse by collection</summary><div class="cols"><label class="field"><span>Collection</span><select data-gdpval-collection>'+
      collections.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.id==="automotive"?"Automotive":item.industry)+'</option>').join("")+'</select></label>'+
      '<label class="field"><span>Task</span><select data-gdpval-task>'+gdpvalTaskOptions(first)+'</select></label></div></details>'+
      '<div data-gdpval-case></div>';
    if(prior)selectGdpvalCase(panel,prior.collectionId,prior.source.id);
    showGdpvalTask(panel);
  }catch{
    if(!panel.isConnected || gdpvalReads.get(panel)!==ticket)return;
    body.innerHTML='<p role="status">The GDPval catalogue could not be read.</p><button type="button" data-gdpval-retry>Retry catalogue</button>';
  }finally{finishGdpvalRead(panel,ticket);}
}

async function previewGdpvalRequest(panel:HTMLDetailsElement,button:HTMLButtonElement) {
  const {collection,task}=gdpvalSelection(panel);
  if(!collection || !task)return;
  if(!panel.hasAttribute("data-reviewing-case")){
    panel.dataset.reviewingCase=task.id;showGdpvalTask(panel);
    button=requireElement("[data-gdpval-preview]",HTMLButtonElement,panel);
  }
  const prior=pickerWorkflow(panel);
  const ticket=Symbol();gdpvalReads.set(panel,ticket);
  button.disabled=true;gdpvalStatus(panel,"Retrieving the published task and source rubric…");
  try{
    const others=panel.dataset.gdpvalMode==="dataset"?collection.tasks.filter(item=>item.id!==task.id):[];
    const previews=await Promise.all([task,...others].map(async item=>{
      const verified=await api.previewGdpvalTask({collectionId:collection.id,taskId:item.id,...writtenGdpvalRequest(panel)});
      if(verified.id!==item.id || !verified.prompt?.trim())throw Error("The original request was unavailable. Retry the preview.");
      return verified;
    }));
    const [source,...companions]=previews;
    if(!source)throw Error("This occupation has no verified source cases.");
    if(!panel.open || !button.isConnected || gdpvalReads.get(panel)!==ticket || pickerWorkflow(panel)!==prior || (prior && currentRunStage(prior)!=="input"))return;
    displayGdpvalPreview(panel,source,companions);
    if(prior && gdpvalReviewed.has(panel))gdpvalSelections.set(prior,{collectionId:collection.id,source,companions});
  }catch(error){
    if(button.isConnected && gdpvalReads.get(panel)===ticket)gdpvalStatus(panel,errorText(error));
  }finally{finishGdpvalRead(panel,ticket);if(button.isConnected)button.disabled=false;}
}

async function loadGdpvalSelection(panel:HTMLDetailsElement,button:HTMLButtonElement,variationIds?:string[]) {
  const {collection,task}=gdpvalSelection(panel),mode=panel.dataset.gdpvalMode;
  if((mode!=="quick" && mode!=="dataset") || !collection || !task || button.disabled)return;
  const reviews=gdpvalReviewed.get(panel) ?? [];
  const reviewed=reviews.find(item=>item.id===task.id);
  if(reviewed?.id!==task.id || !reviewed.reviewDigest){gdpvalStatus(panel,"Review the verified source criteria for this task before approval.");return;}
  if(!canApproveGdpvalSelection(panel,variationIds))return;
  let prior=workflows[mode],savedDraft=captureRunDraft(mode),privateVersion=mountedDrafts.get(mode)?.privateVersion;
  const owns=launchOwnsSetup();
  const ticket=Symbol();gdpvalReads.set(panel,ticket);
  const owned=()=>currentRunStage(prior)==="input" && panel.isConnected && panel.open && button.isConnected && owns() && workflows[mode]===prior && gdpvalReads.get(panel)===ticket;
  const unchanged=()=>sameDraft(savedDraft,captureRunDraft(mode)) && privateVersion===mountedDrafts.get(mode)?.privateVersion;
  button.disabled=true;
  try{
    const dirty=mountedIsDirty(mode);
    const allowed=dirty?await confirmNavigationLoss(navigationLoss(),"Use GDPval sample",mode):
      await allowPageReplacement("Use GDPval sample",unapprovedWorkflowLoss(prior));
    if(!allowed || !owns() || !button.isConnected || !panel.open || gdpvalReads.get(panel)!==ticket)return;
    // Discard and Save draft replace the active working copy as part of the confirmed action.
    if(dirty){prior=workflows[mode];savedDraft=captureRunDraft(mode);privateVersion=mountedDrafts.get(mode)?.privateVersion;}
    if(!owned() || !canApproveGdpvalSelection(panel,variationIds))return;
    cancelVariation(panel);
    gdpvalStatus(panel,variationIds?"Preparing the approved wording for evaluation…":"Preparing the approved cases…");
    const sample=variationIds ? await api.useGdpvalVariations({mode,ids:variationIds}) : await api.loadGdpvalExample(mode==="quick"?{mode,collectionId:collection.id,taskId:task.id,...writtenGdpvalRequest(panel),reviewDigest:reviewed.reviewDigest}:{mode,collectionId:collection.id,scope:"occupation",...writtenGdpvalRequest(panel),reviewed:reviews.map(item=>({taskId:item.id,reviewDigest:item.reviewDigest!}))});
    const latest=await api.list();
    if(!owned())return;
    if(!unchanged() || !canApproveGdpvalSelection(panel,variationIds)){gdpvalStatus(panel,"Your setup changed while the sample loaded. Choose the sample again to replace it.");return;}
    const dataset=latest.datasets.find(item=>item.id===sample.datasetId);
    if(!dataset || sample.mode!==mode || !sample.graderIds.every(id=>latest.graders.some(item=>item.id===id)) ||
      (sample.mode==="quick" && (!latest.prompts.some(p=>p.id===sample.approved.id) || sample.approved.mode!=="quick")))
      throw Error("The saved sample is incomplete. Quit and reopen the updated app.");
    gdpvalSelections.delete(prior);state=latest;detachWorkbenchDraft(mode);
    if(sample.mode==="quick"){
      useWorkflowPrompt(sample.approved,false,null);
      const scope="prompt:"+sample.approved.id;
      writeGraderAttachment(scope,sample.graderIds,false,sample.graderIds.map((id,index)=>({id,index})));
      quickGradingPlans.delete(sample.approved.id);resumedQuickId=null;rememberQuickLineup();
    }else{
      packId=dataset.pack;datasetId=dataset.id;workflows.dataset=plannerState("dataset");workflows.dataset.datasetId=dataset.id;workflows.dataset.runStage="candidates";
      readDatasetSetup=true;missingDatasetSetup=false;
      datasetScorerChoices.set(dataset.id,"case-judge");
      const scope=activeDatasetGraderScope();
      datasetGradeSelections.set(scope,new Set(sample.graderIds));writeGraderAttachment(scope,sample.graderIds);
      rememberDatasetSetup();
    }
    clearBudgetPreviews();installScorecardDraft(mode,cardScope(mode),null);
    await render(true);
    focusCandidateHeading(mode);
  }catch(error){if(owned())gdpvalStatus(panel,errorText(error));}
  finally{finishGdpvalRead(panel,ticket);if(button.isConnected)button.disabled=!canApproveGdpvalSelection(panel,variationIds);}
}

document.addEventListener("toggle",event=>{
  const panel=event.target;
  if(!(panel instanceof HTMLDetailsElement))return;
  if(panel.open && panel.hasAttribute("data-gdpval-approved")){void showSavedGdpvalRubric(panel);return;}
  if(panel.matches("[data-variation-panel]") && !panel.open){
    const owner=panel.closest<HTMLDetailsElement>("[data-gdpval-mode]");
    if(owner && panel.isConnected && variationRequests.has(owner))cancelVariation(owner);
    return;
  }
  if(!panel.matches("[data-gdpval-mode]"))return;
  if(panel.open)void showGdpvalCatalog(panel);else {gdpvalReads.delete(panel);cancelVariation(panel);}
},true);
document.addEventListener("change",event=>{
  const field=event.target;
  if(field instanceof HTMLInputElement && field.matches("[data-case-condition]")){
    const panel=field.closest<HTMLDetailsElement>("[data-gdpval-mode]");
    if(panel)changeGdpvalConditions(panel,field);
    return;
  }
  if(!(field instanceof HTMLSelectElement))return;
  if(field.name==="caseJudgeId" && field.closest("[data-gdpval-judge]")){
    workflows.quick.caseJudgeId=field.value;rememberQuickLineup();updateQuickGradingControls();return;
  }
  const panel=field.closest<HTMLDetailsElement>("[data-gdpval-mode]");
  if(!panel)return;
  if(field.matches("[data-gdpval-format-choice]")){
    cancelVariation(panel);variationDrafts.delete(panel);variationChoices.delete(panel);gdpvalReviewed.delete(panel);gdpvalReads.delete(panel);
    const owner=pickerWorkflow(panel);if(owner)gdpvalSelections.delete(owner);
    panel.dataset.gdpvalFormat=field.value==="written"?"written":"original";delete panel.dataset.reviewingCase;
    requireElement("[data-gdpval-body]",HTMLElement,panel).replaceChildren();void showGdpvalCatalog(panel);return;
  }
  if(field.matches("[data-gdpval-collection]")){
    const collection=pickerCollections(panel).find(item=>item.id===field.value);
    if(collection)requireElement("[data-gdpval-task]",HTMLSelectElement,panel).innerHTML=gdpvalTaskOptions(collection);
  }
  if(field.matches("[data-gdpval-collection],[data-gdpval-task]")){
    const {task}=gdpvalSelection(panel),owner=pickerWorkflow(panel);
    if(!task)return;
    if(owner)gdpvalSelections.delete(owner);
    panel.dataset.reviewingCase=task.id;
    if(panel.dataset.gdpvalMode==="quick"){variationDrafts.delete(panel);variationChoices.delete(panel);}
    showGdpvalTask(panel);
    void previewGdpvalRequest(panel,requireElement("[data-gdpval-preview]",HTMLButtonElement,panel));
  }
});
document.addEventListener("click",event=>{
  const button=event.target instanceof Element && event.target.closest<HTMLButtonElement>("button");
  if(button && button.hasAttribute("data-gdpval-retry-saved")){
    const saved=button.closest<HTMLDetailsElement>("[data-gdpval-approved]");
    if(saved){requireElement("[data-gdpval-saved-body]",HTMLElement,saved).replaceChildren();void showSavedGdpvalRubric(saved);}return;
  }
  const panel=button && button.closest<HTMLDetailsElement>("[data-gdpval-mode]");
  if(!button || !panel)return;
  if(button.dataset.gdpvalSample && selectGdpvalCase(panel,button.dataset.collection || "",button.dataset.gdpvalSample)){
    const owner=pickerWorkflow(panel);if(owner)gdpvalSelections.delete(owner);
    if(panel.dataset.gdpvalMode==="quick"){variationDrafts.delete(panel);variationChoices.delete(panel);}
    showGdpvalTask(panel);void previewGdpvalRequest(panel,requireElement("[data-gdpval-preview]",HTMLButtonElement,panel));
  }else if(button.hasAttribute("data-gdpval-close")){
    const owner=pickerWorkflow(panel);if(owner)gdpvalSelections.delete(owner);
    const selected=panel.dataset.reviewingCase;delete panel.dataset.reviewingCase;
    variationDrafts.delete(panel);variationChoices.delete(panel);showGdpvalTask(panel);
    Array.from(panel.querySelectorAll<HTMLButtonElement>("[data-gdpval-sample]")).find(b=>b.dataset.gdpvalSample===selected)?.focus();
  }else if(button.matches("[data-gdpval-preview]"))void previewGdpvalRequest(panel,button);
  else if(button.matches("[data-gdpval-load]"))void loadGdpvalSelection(panel,button);
  else if(button.matches("[data-gdpval-generate]"))void generateGdpvalVariation(panel);
  else if(button.hasAttribute("data-gdpval-drop")){
    const id=button.dataset.gdpvalDrop;
    const task=gdpvalSelection(panel).task;
    if(id && task){
      variationDrafts.get(panel)?.delete(id);variationChoices.get(panel)?.delete(id);
      refreshVariationPanel(panel,task,true);
      panel.querySelector<HTMLInputElement>("[data-case-condition]")?.focus();
    }
  }
  else if(button.hasAttribute("data-use-variations")){
    const ids=Array.from(variationDrafts.get(panel)?.values() ?? [],row=>row.id);
    if(ids.length)void loadGdpvalSelection(panel,button,ids);
  }
  else if(button.matches("[data-gdpval-retry]"))void showGdpvalCatalog(panel);
});

const variationDrafts=new WeakMap<HTMLDetailsElement,Map<string,UiGdpvalVariation>>();
const variationChoices=new WeakMap<HTMLDetailsElement,Map<string,UiVariationKind[]>>();
const variationRequests=new Map<HTMLDetailsElement,string>();
const conditionNames:Record<UiVariationKind,string>={ambiguity:"Ambiguity",noise:"Incidental detail","false-premise":"False premise",anchoring:"Anchoring bias"};
const allVariationKinds=Object.keys(conditionNames) as UiVariationKind[];
function cancelVariation(panel:HTMLDetailsElement){
  const id=variationRequests.get(panel);
  if(!id)return;
  variationRequests.delete(panel);
  void api.cancelDesign(id).catch(()=>{});
  if(panel.isConnected){
    const task=gdpvalSelection(panel).task;
    if(task)refreshVariationPanel(panel,task,panel.querySelector<HTMLDetailsElement>("[data-variation-panel]")?.open);
    gdpvalStatus(panel,"Generation canceled. Review your conditions and generate again.");
  }
}
function canApproveGdpvalSelection(panel:HTMLDetailsElement,ids?:string[]){
  const choices=variationChoices.get(panel),drafts=variationDrafts.get(panel);
  if(variationRequests.has(panel))return false;
  if(!ids)return !choices?.size;
  return !!choices?.size && ids.length===choices.size && Array.from(choices.keys()).every(taskId=>{
    const row=drafts?.get(taskId);return !!row && ids.includes(row.id);
  });
}
function refreshVariationPanel(panel:HTMLDetailsElement,task:UiGdpvalTask,open?:boolean){
  const host=panel.querySelector<HTMLElement>("[data-gdpval-variation-host]");
  if(!host)return;
  host.innerHTML=variationPanel(panel,task,open);
  const sourceButton=panel.querySelector<HTMLButtonElement>("[data-gdpval-load]");
  if(sourceButton)sourceButton.disabled=!gdpvalReviewed.has(panel) || !canApproveGdpvalSelection(panel);
}
function changeGdpvalConditions(panel:HTMLDetailsElement,field:HTMLInputElement){
  const task=gdpvalSelection(panel).task;
  if(!task || !gdpvalReviewed.has(panel))return;
  const selected=allVariationKinds.filter(kind=>panel.querySelector<HTMLInputElement>('[data-case-condition][value="'+kind+'"]')?.checked);
  const choices=variationChoices.get(panel) ?? new Map<string,UiVariationKind[]>();
  if(selected.length)choices.set(task.id,selected);else choices.delete(task.id);
  variationChoices.set(panel,choices);
  variationDrafts.get(panel)?.delete(task.id);
  cancelVariation(panel);
  refreshVariationPanel(panel,task,true);
  panel.querySelector<HTMLInputElement>('[data-case-condition][value="'+field.value+'"]')?.focus();
  gdpvalStatus(panel,choices.size?"Generate and review the selected conditions before approval.":"Published wording selected. You can approve the source rubric.");
}
function checkedVariationSpans(row:UiGdpvalVariation,selected:UiVariationKind[]){
  const changes=[...(row.changes ?? [{kind:row.kind,start:row.start,end:row.end}])].sort((a,b)=>a.start-b.start);
  if(changes.length!==selected.length || !selected.every(kind=>changes.some(change=>change.kind===kind)) ||
    changes.some(({start,end},i)=>!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || end<=start ||
      end>row.request.length || (i>0 && start<changes[i-1].end)))throw Error("The highlighted changes did not match the selected conditions. Generate the variation again.");
  return changes;
}
function variationProposal(row:UiGdpvalVariation,selected:UiVariationKind[]){
  const changes=checkedVariationSpans(row,selected);
  let offset=0;
  const pieces=changes.map(({kind,start,end})=>{
    const piece=esc(row.request.slice(offset,start))+'<mark class="sim-kind-'+kind+'" data-condition-kind="'+kind+'" title="'+esc(conditionNames[kind])+'">'+esc(row.request.slice(start,end))+'</mark>';
    offset=end;return piece;
  });
  return '<article class="variation-proposal"><h4>'+esc(row.title)+'</h4>'+
    '<small>'+esc(row.occupation)+' · '+esc(row.author)+' v'+row.authorVersion+' · '+esc(row.authorModel)+'</small>'+
    '<ul class="sim-legend" aria-label="Highlighted conditions">'+changes.map(({kind})=>'<li class="sim-kind-'+kind+'"><b>'+esc(conditionNames[kind])+'</b></li>').join("")+'</ul>'+
    '<p class="variation-request">'+pieces.join("")+esc(row.request.slice(offset))+'</p>'+
    '<details><summary>Original request and review</summary><p>'+esc(row.original)+'</p><p>'+esc(row.observation)+'</p><small>'+esc(row.reviewer)+' · '+esc(row.reviewModel)+' · Developer trace '+esc(row.id)+'</small></details>'+
    '<button type="button" class="quiet" data-gdpval-drop="'+esc(row.taskId)+'">Remove variation</button></article>';
}
function variationPanel(panel:HTMLDetailsElement,task:UiGdpvalTask,open?:boolean){
  if(typeof api.prepareGdpvalVariation!=="function" || typeof api.useGdpvalVariations!=="function" || task.status!=="ready")return "";
  const quick=panel.dataset.gdpvalMode==="quick",drafts=variationDrafts.get(panel),choices=variationChoices.get(panel);
  const selected=choices?.get(task.id) ?? [],rows=Array.from(drafts?.values() ?? []);
  const legacyCompound=state.gdpvalConditionSetsVersion!==1 && selected.length>1;
  const missing=Array.from(choices?.keys() ?? []).filter(id=>!drafts?.has(id)).length;
  return '<details class="gdpval-variations" data-variation-panel'+((open ?? !!choices?.size)?' open':'')+'><summary>Test a wording variation</summary>'+
    '<fieldset class="gdpval-condition-set"><legend>Conditions for this task</legend><p class="wf-hint">Select any combination, or leave all unchecked to use the selected wording.</p>'+
    '<div class="gdpval-condition-options">'+allVariationKinds.map(kind=>'<label><input type="checkbox" data-case-condition value="'+kind+'"'+(selected.includes(kind)?' checked':'')+'><span>'+esc(conditionNames[kind])+'</span></label>').join("")+'</div></fieldset>'+
    (state.plannerFallback?.enabled && state.plannerFallback.hasKey?'<p class="wf-hint">Your OpenAI planning fallback ('+esc(state.plannerFallback.model)+') is enabled. An unpinned step may send the public task, specialist instructions, selected guidance and proposed wording there.</p>':'')+
    (legacyCompound?'<p role="alert">Quit and reopen DASH to generate a variation with multiple conditions.</p>':'')+
    '<button type="button" class="quiet" data-gdpval-generate'+(!selected.length || legacyCompound || variationRequests.has(panel)?' disabled':'')+'>'+ (drafts?.has(task.id)?"Regenerate this task":"Generate this task’s variation")+'</button>'+
    rows.map(row=>variationProposal(row,choices?.get(row.taskId) ?? [])).join("")+
    (rows.length?'<button type="button" class="primary-action" data-use-variations'+(missing || variationRequests.has(panel)?' disabled':'')+'>Approve and use '+(quick?"this variation":rows.length+" reviewed "+(rows.length===1?"pair":"pairs"))+'</button>':'')+
    (!quick && choices?.size?'<p class="wf-hint">Each reviewed task contributes its selected request and one variation scored with the same rubric.'+
      (missing?' Generate or clear the conditions on '+missing+' '+(missing===1?'task':'tasks')+' before approval.':'')+'</p>':'')+'</details>';
}
async function generateGdpvalVariation(panel:HTMLDetailsElement){
  const {collection,task}=gdpvalSelection(panel);
  if(!task || !collection || variationRequests.has(panel))return;
  const selected=variationChoices.get(panel)?.get(task.id);
  if(!selected?.length || (selected.length>1 && state.gdpvalConditionSetsVersion!==1))return;
  const mode=panel.dataset.gdpvalMode;
  const rows=variationDrafts.get(panel) ?? new Map<string,UiGdpvalVariation>();
  if(mode==="dataset" && rows.size>=8 && !rows.has(task.id)){gdpvalStatus(panel,"Review up to eight source tasks in one comparison.");return;}
  rows.delete(task.id);
  const id=crypto.randomUUID();variationRequests.set(panel,id);
  refreshVariationPanel(panel,task,true);
  gdpvalStatus(panel,"The occupation agent is writing for this task. A reviewer will check the changes against the original request.");
  try{
    const request={collectionId:collection.id,taskId:task.id,...writtenGdpvalRequest(panel),requestId:id};
    const row=await api.prepareGdpvalVariation(state.gdpvalConditionSetsVersion===1?{...request,kinds:selected}:{...request,kind:selected[0]});
    if(!panel.isConnected || !panel.open || variationRequests.get(panel)!==id || gdpvalSelection(panel).task?.id!==task.id ||
       (isRunMode(mode) && currentRunStage(workflows[mode])!=="input"))return;
    const source=gdpvalReviewed.get(panel)?.find(item=>item.id===task.id);
    if(row.id!==id || row.taskId!==task.id || row.original!==source?.prompt)throw Error("The variation receipt did not match the reviewed task. Generate it again.");
    checkedVariationSpans(row,selected);
    rows.set(task.id,row);variationDrafts.set(panel,rows);variationRequests.delete(panel);
    refreshVariationPanel(panel,task,true);
    gdpvalStatus(panel,"Review the highlighted wording before approval.");
    panel.querySelector<HTMLButtonElement>("[data-use-variations]:enabled")?.focus();
  }catch(error){
    if(variationRequests.get(panel)===id && panel.isConnected)
      gdpvalStatus(panel,errorText(error)+" You can try another condition or clear your selection to use the selected task.");
  }finally{
    if(variationRequests.get(panel)===id){
      variationRequests.delete(panel);
      if(panel.isConnected)refreshVariationPanel(panel,task,true);
    }
  }
}
window.addEventListener("hashchange",()=>{for(const panel of variationRequests.keys())cancelVariation(panel);});
