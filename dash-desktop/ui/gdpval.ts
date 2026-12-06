"use strict";

let gdpvalCollections:UiGdpvalCollection[]|undefined;
function gdpvalSnapshot(d:UiDataset|undefined) {
  return d?.publishedGdpval===true;
}

const gdpvalReads=new WeakMap<HTMLDetailsElement,symbol>();

function gdpvalPicker(w:UiWorkflow,fromOverview=false) {
  if(w.busy || (!fromOverview && (w.repeat || w.lineageParentId || trail()[1]==="gdpval")))return "";
  return '<details class="wf-options gdpval-picker" data-gdpval-mode="'+w.mode+'"><summary>GDPval work samples</summary>'+
    '<div class="wf-options-body" data-gdpval-body></div></details>';
}

function gdpvalSelection(panel:HTMLDetailsElement) {
  const collectionId=panel.querySelector<HTMLSelectElement>("[data-gdpval-collection]")?.value;
  const taskId=panel.querySelector<HTMLSelectElement>("[data-gdpval-task]")?.value;
  const collection=gdpvalCollections?.find(item=>item.id===collectionId);
  return {collection,task:collection?.tasks.find(item=>item.id===taskId)};
}

function gdpvalStatus(panel:HTMLDetailsElement,text:string) {
  const status=panel.querySelector<HTMLElement>("[data-gdpval-status]");
  if(status)status.textContent=text;
}

function gdpvalTaskOptions(collection:UiGdpvalCollection) {
  return collection.tasks.map(task=>'<option value="'+esc(task.id)+'">'+esc(task.title+(task.status==="blocked"?" · unavailable":""))+'</option>').join("");
}

function showGdpvalTask(panel:HTMLDetailsElement) {
  const {collection,task}=gdpvalSelection(panel);
  const view=panel.querySelector<HTMLElement>("[data-gdpval-case]");
  if(!view || !collection || !task)return;
  gdpvalReads.delete(panel);
  const quick=panel.dataset.gdpvalMode==="quick",ready=collection.tasks.filter(item=>item.status==="ready");
  const blocked=collection.tasks.filter(item=>item.status==="blocked");
  const fidelity=quick?"This baseline uses the published request verbatim. Prompt simulation is available for custom Quick inputs.":"Each case keeps its own published request. This run applies no ambiguity, noise or false-premise changes.";
  const blockedText=blocked.length?" Excluded from this snapshot: "+blocked.map(item=>item.title).join(", ")+".":"";
  const disabled=quick?task.status==="blocked":!ready.length;
  view.innerHTML='<div class="gdpval-provenance"><strong>'+esc(task.occupation)+'</strong><small>GDPval sector · '+esc(task.sector)+'</small></div>'+
    '<p><strong>DASH scoring scope</strong><br>'+esc(task.scope)+'</p>'+
    (task.referenceFiles.length?'<p><strong>Source reference files</strong><br>'+esc(task.referenceFiles.join(", "))+'</p>':'')+
    (task.reason?'<p class="wf-hint">'+esc(task.reason)+'</p>':'')+
    (!quick?'<p>'+esc(ready.length+" ready "+(ready.length===1?"case":"cases")+" in this snapshot."+blockedText)+'</p>':'')+
    '<details class="gdpval-citation"><summary>Source citation</summary><p>OpenAI GDPval · '+esc(task.id)+'</p><p>Revision · '+esc(collection.revision)+'</p><p>'+esc(collection.sourceUrl)+'</p></details>'+
    '<p class="wf-hint">Previewing or loading retrieves the published task on first use and keeps a local copy.</p>'+
    '<div class="row"><button type="button" class="quiet" data-gdpval-preview>Preview original request</button>'+
    '<button type="button" data-gdpval-load'+(disabled?' disabled':'')+'>'+esc(quick?"Use this Quick sample":"Use this dataset")+'</button></div><p class="wf-hint">'+esc(fidelity)+'</p>'+
    '<p role="status" data-gdpval-status></p><div data-gdpval-preview-body></div>';
}

async function showGdpvalCatalog(panel:HTMLDetailsElement) {
  const body=panel.querySelector<HTMLElement>("[data-gdpval-body]");
  if(!body || !panel.open || body.querySelector("[data-gdpval-collection]"))return;
  if(typeof api.gdpvalCatalog!=="function" || typeof api.loadGdpvalExample!=="function" || typeof api.previewGdpvalTask!=="function"){
    body.textContent="Quit and reopen DASH to load the published GDPval samples.";return;
  }
  const ticket=Symbol();gdpvalReads.set(panel,ticket);
  body.innerHTML='<p role="status">Reading the sample catalogue…</p>';
  try{
    const collections=gdpvalCollections ?? await api.gdpvalCatalog();
    if(!panel.isConnected || !panel.open || gdpvalReads.get(panel)!==ticket)return;
    gdpvalCollections=collections;
    const first=collections[0];
    if(!first){body.textContent="The GDPval catalogue has no available collections.";return;}
    body.innerHTML='<div class="cols"><label class="field"><span>Collection</span><select data-gdpval-collection>'+
      collections.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.id==="automotive"?"Automotive":item.industry)+'</option>').join("")+'</select></label>'+
      '<label class="field"><span>Published task</span><select data-gdpval-task>'+gdpvalTaskOptions(first)+'</select></label></div>'+
      '<div data-gdpval-case></div>';
    showGdpvalTask(panel);
  }catch{
    if(!panel.isConnected || gdpvalReads.get(panel)!==ticket)return;
    body.innerHTML='<p role="status">The GDPval catalogue could not be read.</p><button type="button" data-gdpval-retry>Retry catalogue</button>';
  }
}

async function previewGdpvalRequest(panel:HTMLDetailsElement,button:HTMLButtonElement) {
  const {collection,task}=gdpvalSelection(panel);
  if(!collection || !task)return;
  const ticket=Symbol();gdpvalReads.set(panel,ticket);
  button.disabled=true;gdpvalStatus(panel,"Retrieving the published task…");
  try{
    const source=await api.previewGdpvalTask({collectionId:collection.id,taskId:task.id});
    if(!panel.open || !button.isConnected || gdpvalReads.get(panel)!==ticket)return;
    if(source.id!==task.id || typeof source.prompt!=="string" || !source.prompt.trim())
      throw Error("The original request was unavailable. Try previewing it again.");
    const view=requireElement("[data-gdpval-preview-body]",HTMLElement,panel);
    view.innerHTML='<h4>Original GDPval request</h4><pre class="gdpval-request" tabindex="0">'+esc(source.prompt)+'</pre>'+
      (source.rubricItems?.length && source.totalRubricItems?'<details><summary>Text criteria · '+source.rubricItems.length+' of '+source.totalRubricItems+
        ' published items</summary><ul>'+source.rubricItems.map(item=>'<li>'+esc(item.criterion)+' <small>('+esc(item.points)+' points)</small></li>').join("")+
        '</ul></details>':"");
    gdpvalStatus(panel,"Original request loaded.");
  }catch(error){
    if(button.isConnected && gdpvalReads.get(panel)===ticket)gdpvalStatus(panel,errorText(error));
  }finally{if(button.isConnected)button.disabled=false;}
}

async function loadGdpvalSelection(panel:HTMLDetailsElement,button:HTMLButtonElement) {
  const {collection,task}=gdpvalSelection(panel),mode=panel.dataset.gdpvalMode;
  if((mode!=="quick" && mode!=="dataset") || !collection || !task || button.disabled)return;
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
    if(!owned())return;
    gdpvalStatus(panel,"Preparing the published cases…");
    const sample=await api.loadGdpvalExample(mode==="quick"?{mode,collectionId:collection.id,taskId:task.id}:{mode,collectionId:collection.id});
    const latest=await api.list();
    if(!owned())return;
    if(!unchanged()){gdpvalStatus(panel,"Your setup changed while the sample loaded. Choose the sample again to replace it.");return;}
    const dataset=latest.datasets.find(item=>item.id===sample.datasetId);
    if(!dataset || sample.mode!==mode || !sample.graderIds.every(id=>latest.graders.some(item=>item.id===id)) ||
      (sample.mode==="quick" && (!latest.prompts.some(p=>p.id===sample.approved.id) || sample.approved.mode!=="quick")))
      throw Error("The saved sample is incomplete. Quit and reopen the updated app.");
    state=latest;detachWorkbenchDraft(mode);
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
  finally{if(button.isConnected)button.disabled=false;}
}

document.addEventListener("toggle",event=>{
  const panel=event.target;
  if(!(panel instanceof HTMLDetailsElement) || !panel.matches("[data-gdpval-mode]"))return;
  if(panel.open)void showGdpvalCatalog(panel);else gdpvalReads.delete(panel);
},true);
document.addEventListener("change",event=>{
  const field=event.target;
  if(!(field instanceof HTMLSelectElement))return;
  if(field.name==="caseJudgeId" && field.closest("[data-gdpval-judge]")){
    workflows.quick.caseJudgeId=field.value;rememberQuickLineup();updateQuickGradingControls();return;
  }
  const panel=field.closest<HTMLDetailsElement>("[data-gdpval-mode]");
  if(!panel)return;
  if(field.matches("[data-gdpval-collection]")){
    const collection=gdpvalCollections?.find(item=>item.id===field.value);
    if(collection)requireElement("[data-gdpval-task]",HTMLSelectElement,panel).innerHTML=gdpvalTaskOptions(collection);
  }
  if(field.matches("[data-gdpval-collection],[data-gdpval-task]"))showGdpvalTask(panel);
});
document.addEventListener("click",event=>{
  const button=event.target instanceof Element && event.target.closest<HTMLButtonElement>("button");
  const panel=button && button.closest<HTMLDetailsElement>("[data-gdpval-mode]");
  if(!button || !panel)return;
  if(button.matches("[data-gdpval-preview]"))void previewGdpvalRequest(panel,button);
  else if(button.matches("[data-gdpval-load]"))void loadGdpvalSelection(panel,button);
  else if(button.matches("[data-gdpval-retry]"))void showGdpvalCatalog(panel);
});
