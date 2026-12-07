"use strict";

interface VisualEditorState {
  selected:string;snapshot?:string;caseOffset?:number;caseCount?:number;cases?:string[];casesLoading?:boolean;caseError?:string;
  operation?:AbortController;notice?:string;
  descriptions:Map<string,UiVisualEvidence>;layoutReads:Set<string>;failedReads:Set<string>;firstConversation?:string;firstNonPanelCase?:string;
}
const visualEditors=new WeakMap<UiWorkflow,VisualEditorState>();
function visualEditorState(w:UiWorkflow):VisualEditorState {
  let edit=visualEditors.get(w);
  if(!edit){edit={selected:w.mode==="quick"?"prompt":"",descriptions:new Map(),layoutReads:new Set(),failedReads:new Set()};visualEditors.set(w,edit);}
  return edit;
}
function visualAvailable() {
  return state.visualEvidenceVersion===1 && typeof api.saveVisualEvidence==="function" &&
    typeof api.readVisualEvidence==="function" && typeof api.readVisualFrame==="function";
}
const visualRestart="Save your draft, quit DASH, and reopen the updated app to use visual evidence.";
function visualLaunchFields(w:UiWorkflow) {
  return w.visualEvidence?.length?{visualEvidence:w.visualEvidence.map(({caseId,evidenceId})=>({caseId,evidenceId}))}:{};
}
function visualBindings(value:unknown):UiVisualRef[] {
  if(!Array.isArray(value))return [];
  return value.flatMap((row:unknown)=>isRecord(row) && typeof row.caseId==="string" && row.caseId.length>0 && row.caseId.length<=512 &&
    typeof row.evidenceId==="string" && /^[a-f0-9]{64}$/.test(row.evidenceId)?[{caseId:row.caseId,evidenceId:row.evidenceId}]:[]);
}
function visualLaneIssue(w:UiWorkflow,c:UiModel):string {
  if(c.loadIssue)return c.loadIssue;
  if(c.provider==="d1-omni")return visualD1Issue(w,c);
  if(c.provider==="alpamayo")return visualAlpamayoIssue(w,c);
  if(!w.visualEvidence?.length)return "";
  if(c.provider!=="lmstudio" || isAgentLane(c))return "Requires a local LM Studio image-input connection.";
  if(!c.vision)return "Runtime has not reported image input for this model.";
  return c.loaded===true?"":"Load this vision model in Local runtimes.";
}
function firstMissingVisual(w:UiWorkflow) {
  const state=visualEditorState(w);
  return w.visualEvidence?.find(ref=>state.failedReads.has(ref.evidenceId));
}
function visualStoredIssue(w:UiWorkflow):string {
  if(!w.visualEvidence?.length)return "";
  if(!visualAvailable())return visualRestart;
  const missing=firstMissingVisual(w);
  if(missing)return "Saved frames for case "+missing.caseId+" are unavailable. Retry the read, replace the evidence, or remove it to run this case as text.";
  const edit=visualEditorState(w);
  return w.visualEvidence.some(ref=>!edit.descriptions.has(ref.evidenceId))?"Checking saved visual evidence before launch…":"";
}
// Local lineup receipts may outlive an unsaved upload after a process restart. Preserve
// the operator's attachment intent until a successful read or an explicit removal.
async function checkVisualRefs(w:UiWorkflow) {
  const edit=visualEditorState(w);
  if(!visualAvailable() || edit.layoutReads.size || workflows[w.mode]!==w)return;
  const unread=[...new Set(w.visualEvidence?.map(r=>r.evidenceId) ?? [])].filter(id=>!edit.descriptions.has(id) && !edit.failedReads.has(id));
  if(!unread.length)return;
  for(const id of unread){
    if(visualEditors.get(w)!==edit || workflows[w.mode]!==w)return;
    if(!w.visualEvidence?.some(ref=>ref.evidenceId===id))continue;
    edit.layoutReads.add(id);
    try{edit.descriptions.set(id,await api.readVisualEvidence(id));}
    catch{edit.failedReads.add(id);}
    finally{edit.layoutReads.delete(id);}
  }
  paintVisualEditor(w,true);
}
function panelBindingIssue(w:UiWorkflow):string {
  const subject=w.approved?.id ?? (w.mode==="dataset"?dataset()?.id:undefined);
  const allowed=subject && state.bundledPanelEvidence && Object.hasOwn(state.bundledPanelEvidence,subject)?state.bundledPanelEvidence[subject]:undefined;
  if(!allowed?.length)return "";
  const plan=w.mode==="quick"?quickGradePlan():undefined;
  const ids=w.mode==="quick"?new Set(quickGradePayload(plan).graderIds):datasetGradeSelection(activeDatasetGraderScope());
  const automatic=w.mode==="quick"?plan?.options?.automatic:datasetGradingChoices?.automatic;
  if(!automatic?.some(automotivePanelRule) && !state.graders.some(g=>ids.has(g.id) && automotivePanelRule(g)))return "";
  for(const caseId of new Set(allowed.map(row=>row.caseId))){
    const actual=w.visualEvidence?.find(row=>row.caseId===caseId);
    if(!actual || !allowed.some(ref=>ref.caseId===caseId && ref.evidenceId===actual.evidenceId))
      return "The verified inventory for "+caseId+" belongs to the original panel evidence. Reload the door inspection example or start a new evaluation with a verified inventory for the replacement frames.";
  }
  return "";
}
const unsupportedAgentImages="These agent endpoints accept text. Remove the saved images from this draft to continue.";
function visualLaunchIssue(w:UiWorkflow):string {
  if(activeScopes[w.mode]!=="models" && w.visualEvidence?.length)return unsupportedAgentImages;
  if(visualEditorState(w).operation)return "Finish attaching visual evidence before starting.";
  const binding=panelBindingIssue(w);if(binding)return binding;
  const stored=visualStoredIssue(w);if(stored)return stored;
  if(w.visualEvidence?.length && (w.approved?.inputCap || w.inputCap.trim()))return "Clear the hard input token limit to compare frames. The runtime cannot verify an image token count before inference.";
  for(const c of rosterModels().filter(c=>selectedModels(w.mode).includes(c.id))){
    const issue=visualLaneIssue(w,c);
    if(issue)return displayModel(c.model)+" · "+issue;
  }
  return "";
}
function visualReview(evidenceId:string,descriptor?:UiVisualEvidence,recorded=false):string {
  return '<details class="visual-review" data-visual-review="'+esc(evidenceId)+'"><summary>'+(recorded?'View frames recorded for this case':'Preview candidate input')+'</summary>'+
    '<div data-visual-gallery>'+(descriptor?visualGallery(descriptor):'<p>Open to inspect the saved frames.</p>')+'</div></details>';
}
function visualGallery(e:UiVisualEvidence):string {
  const count=e.frames.length;
  const summary=e.kind==='sampled-video'?count+' frames sampled from the clip. Only these stills are sent.':count+' ordered '+(count===1?'image':'images');
  return '<p>'+esc(summary)+'</p><div class="visual-frame-list">'+e.frames.map((f,i)=>{
    const label=['Frame '+(i+1),f.timestampMs===undefined?null:(f.timestampMs/1000).toFixed(3)+' s',f.camera].filter(Boolean).join(' · ');
    return '<button class="quiet" type="button" data-visual-frame="'+i+'" aria-pressed="false">'+esc(label)+'</button>';
  }).join('')+'</div><div data-visual-stage aria-live="polite"></div>';
}
function visualEditorContents(w:UiWorkflow):string {
  const edit=visualEditorState(w),quick=w.mode==="quick",refs=w.visualEvidence ?? [];
  const ref=refs.find(row=>row.caseId===edit.selected),options=edit.cases ?? [];
  const choose=quick?"":'<label class="field"><span>Dataset case</span><select data-visual-case'+(!options.length?' disabled':'')+'>'+
    '<option value="">'+(edit.caseError?'Case list unavailable':edit.casesLoading?'Loading cases…':'Choose a case')+'</option>'+
    options.map(id=>opt(id,id+(refs.some(row=>row.caseId===id)?" · attached":""),edit.selected)).join("")+
    '</select></label>'+((edit.caseOffset ?? 0)>0 || (edit.caseCount ?? 0)>options.length?'<div class="row" aria-label="Case pages">'+
    '<button type="button" class="quiet" data-visual-page="0"'+(!edit.caseOffset?' disabled':'')+'>First cases</button>'+
    '<button type="button" class="quiet" data-visual-page="'+((edit.caseOffset??0)+options.length)+'"'+((edit.caseOffset??0)+options.length>=(edit.caseCount??0)?' disabled':'')+'>Next cases</button></div>':'')+(edit.caseError?'<p role="alert">'+esc(edit.caseError)+' <button type="button" class="link" data-visual-retry>Retry case list</button></p>':'');
  const missing=firstMissingVisual(w);
  const recovery=missing?'<div class="wf-error" role="alert" data-visual-missing><p>'+esc(visualStoredIssue(w))+'</p>'+
    '<button type="button" class="quiet" data-visual-read-retry>Retry saved frames</button>'+
    (!quick && edit.selected!==missing.caseId?'<button type="button" class="quiet" data-visual-select-missing>Go to '+esc(missing.caseId)+'</button>':'')+'</div>':'';
  if(w.repeat)return recovery+ '<div class="visual-title"><h3>Visual evidence from the original run</h3></div>'+
    (ref?visualReview(ref.evidenceId):'<p>This run used text only.</p>')+
    '<button class="link" type="button" data-repeat-customize>Change evidence for the next run version</button>';
  const disabled=!visualAvailable() || !edit.selected || !!edit.operation || !!w.busy;
  return '<div class="visual-title"><h3>Visual evidence</h3><small>Optional</small></div>'+
    '<p>Attach scene evidence to the '+(quick?'prompt':'selected case')+'. Each candidate receives the same ordered frames.</p>'+recovery+choose+
    '<div class="visual-actions"><label class="field"><span>'+(ref?'Replace evidence':'Attach images or a video')+'</span>'+
    '<input type="file" data-visual-files multiple aria-describedby="visual-limits-'+w.mode+'" accept="image/jpeg,image/png,video/mp4,video/webm"'+(disabled?' disabled':'')+'></label>'+
    (ref?'<button type="button" class="quiet" data-visual-remove'+(w.busy?' disabled':'')+'>Remove evidence</button>':'')+'</div>'+
    '<p class="muted" id="visual-limits-'+w.mode+'">'+esc(visualUploadHelp)+'</p>'+
    (ref?visualReview(ref.evidenceId,edit.descriptions.get(ref.evidenceId))+
      '<button type="button" class="link" data-visual-edit>Edit camera labels, timestamps and order</button>':'')+
    '<p class="muted">For a visual accuracy score, give the grader verified observations or an expected answer. Text judges receive the answer and grading evidence.</p>'+
    '<p data-visual-status role="status">'+esc(!visualAvailable()?visualRestart:edit.notice || '')+'</p>';
}
function visualSetupLabel(w:UiWorkflow):string {
  const count=w.visualEvidence?.length ?? 0;
  if(!count)return w.mode==="dataset"?"Attach images to dataset cases":"Attach visual evidence";
  if(w.mode==="dataset")return "Review visual evidence for "+count+(count===1?" case":" cases");
  const ref=w.visualEvidence?.[0];
  const descriptor=ref && visualEditorState(w).descriptions.get(ref.evidenceId);
  const frames=descriptor?.frames.length;
  return frames?"Review "+frames+(frames===1?" attached frame":" attached frames"):"Review attached visual evidence";
}
function visualEditor(w:UiWorkflow,setup=false):string {
  const attached=!!w.visualEvidence?.length;
  if(activeScopes[w.mode]!=="models"){
    if(!attached)return "";
    return '<section class="visual-editor" data-visual-editor="'+w.mode+'" aria-label="Saved visual evidence"><p>'+unsupportedAgentImages+'</p>'+
      (w.repeat?'<button type="button" class="link" data-repeat-customize>Customize this repeat</button>':'<button type="button" class="quiet" data-remove-agent-images>Remove saved images from this draft</button>')+'</section>';
  }
  if(setup && w.mode==="quick" && !attached)return "";
  if(w.visualEvidence?.length)queueMicrotask(()=>{void checkVisualRefs(w);});
  if(w.mode==="dataset" && visualAvailable())queueMicrotask(()=>{void visualDatasetCases(w);});
  const editor='<section class="visual-editor" data-visual-editor="'+w.mode+'" aria-label="Attach case evidence">'+visualEditorContents(w)+automotiveExampleControl(w)+'</section>';
  if(!setup)return editor;
  return '<details class="wf-options" data-visual-setup'+(firstMissingVisual(w)?' open':'')+'><summary>'+visualSetupLabel(w)+'</summary>'+editor+'</details>';
}
function paintVisualEditor(w:UiWorkflow,updateRoster=false) {
  if(workflows[w.mode]!==w || workflowMode()!==w.mode)return;
  const editor=document.querySelector<HTMLElement>('[data-visual-editor="'+w.mode+'"]');
  if(editor && activeScopes[w.mode]==="models"){
    editor.innerHTML=visualEditorContents(w)+automotiveExampleControl(w);
    const disclosure=editor.closest<HTMLDetailsElement>("[data-visual-setup]");
    const summary=disclosure?.querySelector("summary");
    if(summary)summary.textContent=visualSetupLabel(w);
    if(disclosure && firstMissingVisual(w))disclosure.open=true;
  }
  if(w.mode==="quick")updateQuickPromptButtons(w);
  if(updateRoster){
    const picker=document.querySelector<HTMLElement>('[data-picker-mode="'+w.mode+'"]');
    if(picker)updateGrid(picker);
  }
}
async function visualDatasetCases(w:UiWorkflow,requestedOffset?:number) {
  if(workflows.dataset!==w || workflowMode()!=="dataset")return;
  const id=w.approved?.datasetId || dataset()?.id;
  if(!id)return;
  const edit=visualEditorState(w);
  const offset=requestedOffset ?? (edit.snapshot===id?edit.caseOffset ?? 0:0);
  if(edit.snapshot===id && edit.caseOffset===offset && (edit.cases || edit.casesLoading || edit.caseError))return;
  edit.caseOffset=offset;
  edit.snapshot=id;edit.casesLoading=true;delete edit.caseError;delete edit.cases;
  try {
    const detail=await readDatasetPage(id,offset,200);
    if(edit.snapshot!==id || edit.caseOffset!==offset || workflows.dataset!==w)return;
    edit.caseCount=detail.count;
    edit.cases=detail.rows.map(row=>row.case_id);
    const task=state.automotivePanelTask;
    edit.firstNonPanelCase=task?detail.rows.find(row=>!supportsPanelTask(row,w,task))?.case_id:undefined;
    edit.firstConversation=detail.rows.find(row=>row.messages && (row.messages.length>2 || row.messages.length===2 && (!isRecord(row.messages[0]) || row.messages[0].role!=="system")))?.case_id;
    if(!edit.cases.includes(edit.selected))edit.selected=w.visualEvidence?.find(ref=>edit.cases?.includes(ref.caseId))?.caseId ?? (edit.cases.length===1?edit.cases[0]:"") ?? "";
  }catch(error){if(edit.snapshot===id && edit.caseOffset===offset)edit.caseError=errorText(error);}
  finally{if(edit.snapshot===id && edit.caseOffset===offset){edit.casesLoading=false;paintVisualEditor(w,true);}}
}
function cancelVisualPreparation(w:UiWorkflow) {
  visualEditors.get(w)?.operation?.abort();
}
function clearVisualSnapshot(w:UiWorkflow) {
  const edit=visualEditors.get(w);
  edit?.operation?.abort();
  if(edit)delete edit.snapshot;
  visualEditors.delete(w);delete w.visualEvidence;
}
function visualReport(manifest:UiManifest,caseId:string):string {
  const evidence=manifest.visualEvidence?.find(row=>row.caseId===caseId);
  return evidence?visualReview(evidence.evidenceId,evidence,true):"";
}
function visualRouteWorkflow(target:Element):UiWorkflow|undefined {
  const mode=target.closest<HTMLElement>("[data-visual-editor]")?.dataset.visualEditor;
  return isRunMode(mode) && workflowMode()===mode?workflows[mode]:undefined;
}
async function attachVisualFiles(w:UiWorkflow,files:File[]) {
  const edit=visualEditorState(w),caseId=edit.selected;
  if(!caseId || !files.length || !visualAvailable() || w.busy)return;
  edit.operation?.abort();
  const controller=new AbortController(),stillHere=currentVisit();
  const applies=()=>stillHere() && !controller.signal.aborted && edit.operation===controller && workflows[w.mode]===w &&
    workflowMode()===w.mode && edit.selected===caseId && (!edit.snapshot || dataset()?.id===edit.snapshot);
  edit.operation=controller;edit.notice="Preparing frames on this device…";paintVisualEditor(w,true);
  try {
    const capture=await captureVisualFiles(files,controller.signal);
    if(!applies())return;
    const receipt=await api.saveVisualEvidence(capture);
    if(!applies())return;
    edit.failedReads.delete(receipt.evidenceId);edit.descriptions.set(receipt.evidenceId,receipt);
    w.visualEvidence=[...(w.visualEvidence ?? []).filter(ref=>ref.caseId!==caseId),{caseId,evidenceId:receipt.evidenceId}];
    const mounted=mountedDrafts.get(w.mode);if(mounted)mounted.edited=true;
    edit.notice=receipt.frames.length+" "+(receipt.frames.length===1?"frame attached.":"frames attached.");
    invalidateBundledPanelKey(w);
    clearBudgetPreviews();
  }catch(error){if(applies())edit.notice=errorText(error);}
  finally{
    if(edit.operation===controller){delete edit.operation;if(!stillHere() || controller.signal.aborted)delete edit.notice;paintVisualEditor(w,true);}
  }
}
document.addEventListener("change",e=>{
  const target=e.target;
  if(!(target instanceof HTMLElement))return;
  const w=visualRouteWorkflow(target);if(!w)return;
  if(target instanceof HTMLSelectElement && target.hasAttribute("data-visual-case")){
    const edit=visualEditorState(w);edit.operation?.abort();delete edit.operation;edit.selected=target.value;delete edit.notice;
    paintVisualEditor(w,true);document.querySelector<HTMLSelectElement>("[data-visual-case]")?.focus({preventScroll:true});
  }else if(target instanceof HTMLInputElement && target.hasAttribute("data-visual-files")){
    const files=Array.from(target.files ?? []);target.value="";void attachVisualFiles(w,files);
  }
});
document.addEventListener("toggle",async e=>{
  const el=e.target;
  if(!(el instanceof HTMLDetailsElement) || !el.open || !el.dataset.visualReview)return;
  const host=el.querySelector<HTMLElement>("[data-visual-gallery]");
  if(!host || host.querySelector("[data-visual-frame]"))return;
  try{host.innerHTML=visualGallery(await api.readVisualEvidence(el.dataset.visualReview));}
  catch(error){host.textContent=errorText(error)+" Close and reopen to retry.";}
},true);
document.addEventListener("click",async e=>{
  const button=e.target instanceof Element?e.target.closest<HTMLButtonElement>("[data-visual-remove],[data-visual-frame],[data-visual-page],[data-visual-retry],[data-visual-read-retry],[data-visual-select-missing],[data-remove-agent-images]"):null;
  if(!button || button.disabled)return;
  if(button.hasAttribute("data-visual-frame")){
    const review=button.closest<HTMLElement>("[data-visual-review]"),stage=review?.querySelector<HTMLElement>("[data-visual-stage]");
    if(!stage || !review?.dataset.visualReview || !button.dataset.visualFrame)return;
    const index=Number(button.dataset.visualFrame);
    for(const item of review.querySelectorAll("button[data-visual-frame]"))item.setAttribute("aria-pressed",String(item===button));
    stage.textContent="Loading frame…";stage.dataset.frame=String(index);
    try{
      const src=await api.readVisualFrame(review.dataset.visualReview,index);
      if(!stage.isConnected || stage.dataset.frame!==String(index))return;
      if(!src.startsWith('data:image/jpeg;base64,'))throw Error('The saved frame could not be displayed. Reopen the updated desktop app.');
      const image=document.createElement("img");image.dataset.visualImage="";image.alt=button.textContent || "Scene evidence frame";image.src=src;stage.replaceChildren(image);
    }catch(error){if(stage.dataset.frame===String(index))stage.textContent=errorText(error);}
    return;
  }
  const w=visualRouteWorkflow(button);if(!w || w.busy)return;
  const edit=visualEditorState(w);
  if(button.hasAttribute("data-remove-agent-images")){
    if(activeScopes[w.mode]==="models" || w.repeat)return;
    edit.operation?.abort();
    delete w.visualEvidence;
    invalidateBundledPanelKey(w);clearBudgetPreviews();
    const mounted=mountedDrafts.get(w.mode);if(mounted)mounted.edited=true;
    await render();
    return;
  }
  if(button.hasAttribute("data-visual-read-retry")){edit.failedReads.clear();paintVisualEditor(w,true);await checkVisualRefs(w);return;}
  if(button.hasAttribute("data-visual-select-missing")){
    const missing=firstMissingVisual(w);
    if(missing){edit.selected=missing.caseId;paintVisualEditor(w);document.querySelector<HTMLInputElement>("[data-visual-files]")?.focus();}
    return;
  }
  if(button.dataset.visualPage!==undefined){edit.operation?.abort();await visualDatasetCases(w,Number(button.dataset.visualPage));return;}
  if(button.hasAttribute("data-visual-retry")){delete edit.caseError;await visualDatasetCases(w);return;}
  edit.operation?.abort();delete edit.operation;
  w.visualEvidence=w.visualEvidence?.filter(ref=>ref.caseId!==edit.selected);
  edit.notice="Evidence removed from this case.";invalidateBundledPanelKey(w);clearBudgetPreviews();paintVisualEditor(w,true);
  document.querySelector<HTMLInputElement>("[data-visual-files]")?.focus({preventScroll:true});
});

function visualD1Issue(w:UiWorkflow,model:UiModel):string {
  if(!model.loaded || !model.vision)return "Refresh the native D1 Omni panel-inspection connection in Local runtimes.";
  const task=state.automotivePanelTask;
  if(!task)return visualRestart;
  const refs=w.visualEvidence ?? [];
  if(!refs.length)return "Attach panel images or sampled clip frames.";
  if(w.approved?.outputSchema || (w.mode==="dataset" && pack()?.outputSchema))return "Use the public panel inventory task without an additional response schema.";
  if(w.outputCap.trim() || w.inputCap.trim() || w.approved?.inputCap || w.approved?.outputCap)return "Clear token limits to run native D1 panel decisions.";
  if(w.mode==="quick")return w.approved?.prompt.includes(task)?"":"Use the complete automotive panel inspection task before selecting D1 Omni.";
  const edit=visualEditorState(w);
  if(!edit.cases)return edit.caseError || "Checking each case for the D1 panel task.";
  if(edit.caseCount && edit.caseCount>200)return "D1 panel inspection supports visual evidence for up to 200 cases per snapshot.";
  const missing=edit.cases.find(id=>!refs.some(ref=>ref.caseId===id));
  if(missing)return "Attach visual evidence to "+missing+" before selecting D1 Omni.";
  if(refs.length!==(edit.caseCount ?? edit.cases.length))return "Attach visual evidence to every dataset case.";
  return edit.firstNonPanelCase?"Case "+edit.firstNonPanelCase+" needs the complete panel task in one question with optional system instructions.":"";
}
function supportsPanelTask(row:UiCase,w:UiWorkflow,task:string) {
  if(pack()?.kind==="reference"){
    if(!row.messages)return !!row.prompt?.includes(task) || (typeof row.input==="string" && row.input.includes(task));
    if(row.messages.length<1 || row.messages.length>2)return false;
    const last=row.messages.at(-1),first=row.messages[0];
    return isRecord(last) && last.role==="user" && (row.messages.length===1 || (isRecord(first) && first.role==="system")) &&
      row.messages.some(turn=>isRecord(turn) && typeof turn.content==="string" && turn.content.includes(task));
  }
  return !!(row.prompt?.includes(task) || w.approved?.prompt.includes(task) || pack()?.system.includes(task));
}
function visualAlpamayoIssue(w:UiWorkflow,model:UiModel):string {
  if(!model.loaded || !model.vision)return "Refresh the local Alpamayo scene Q&A connection.";
  const refs=w.visualEvidence ?? [];
  if(!refs.length)return "Attach one image or a synchronized six-camera sequence.";
  if(w.mode==="dataset" && refs.length!==dataset()?.count)return "Attach visual evidence to every dataset case.";
  const edit=visualEditorState(w);
  if(w.mode==="dataset" && !edit.cases)return edit.caseError || "Checking each dataset case for a compatible conversation.";
  if(edit.firstConversation)return "Case "+edit.firstConversation+" contains conversation history. Choose a single-question case.";
  if(w.approved?.outputSchema || (w.mode==="dataset" && pack()?.outputSchema))return "Alpamayo scene Q&A returns text. Choose a task without a required JSON schema.";
  if(Number(w.approved?.outputCap ?? w.outputCap)>512)return "Set the output limit to 512 tokens or fewer.";
  for(const ref of refs){
    const description=edit.descriptions.get(ref.evidenceId);
    if(!description)return visualStoredIssue(w);
    if(description.alpamayoFrameIssue===undefined)return visualRestart;
    if(description.alpamayoFrameIssue)return ref.caseId+" · "+description.alpamayoFrameIssue;
  }
  return "";
}

async function editVisualFrameLabels(w:UiWorkflow,trigger:HTMLButtonElement) {
  const edit=visualEditorState(w),caseId=edit.selected,ref=w.visualEvidence?.find(ref=>ref.caseId===caseId);
  if(!ref || w.busy || w.repeat || edit.operation)return;
  const stillHere=currentVisit();
  const current=()=>stillHere() && workflows[w.mode]===w && edit.selected===caseId && w.visualEvidence?.some(row=>row.caseId===caseId && row.evidenceId===ref.evidenceId);
  trigger.disabled=true;
  let data:UiVisualEvidence;
  try{data=await api.readVisualEvidence(ref.evidenceId);}
  catch(error){if(current()){edit.notice=errorText(error);paintVisualEditor(w);}return;}
  finally{trigger.disabled=false;}
  if(!current() || !trigger.isConnected)return;
  const video=data.kind==="sampled-video";
  const dialog=document.createElement("dialog");
  dialog.className="visual-label-dialog";dialog.setAttribute("aria-labelledby","visual-label-heading");
  const cameras=["front-left","front-wide","front-right","rear-left","rear-right","front-telephoto"];
  const rows=data.frames.map((f,i)=>{
    const id=String(i+1);
    return '<fieldset data-visual-label-row><legend>Frame '+id+'</legend><button type="button" class="link" data-visual-frame="'+i+'">Inspect frame '+id+'</button><div class="visual-label-fields">'+
      '<label>Position<input data-order type="number" min="1" max="'+data.frames.length+'" required value="'+id+'"'+(video?' readonly':'')+'></label>'+
      '<label>Camera <small>(optional)</small><input data-camera list="visual-camera-names" maxlength="32" value="'+esc(f.camera ?? "")+'"></label>'+
      '<label>Time in ms <small>(optional)</small><input data-time type="number" min="0" max="86400000" step="1" value="'+esc(f.timestampMs ?? "")+'"'+(video?' readonly':'')+'></label></div></fieldset>';
  }).join("");
  dialog.dataset.visualReview=ref.evidenceId;
  dialog.innerHTML='<form><h2 id="visual-label-heading">Frame labels and order</h2><p>'+
    (video?'Sample times and frame order follow the clip. Add a camera name if known.':'Use the camera names and capture times from your source. The two model lanes receive the same frame order.')+
    '</p><div data-visual-stage aria-live="polite"></div><datalist id="visual-camera-names">'+cameras.map(c=>'<option value="'+c+'"></option>').join("")+'</datalist>'+
    (!video && data.frames.length===24?'<button type="button" class="quiet" data-visual-sort>Order by camera and time</button>':'')+rows+
    '<p role="alert"></p><div class="visual-actions"><button type="button" class="quiet" data-cancel>Cancel</button>'+
    '<button type="submit">Save frame details</button></div></form>';
  const controller=new AbortController();
  const close=()=>dialog.close();
  window.addEventListener("hashchange",close,{once:true});
  dialog.addEventListener("close",()=>{
    window.removeEventListener("hashchange",close);
    controller.abort();dialog.remove();
    if(edit.operation===controller)delete edit.operation;
    document.querySelector<HTMLElement>("[data-visual-edit]")?.focus({preventScroll:true});
  },{once:true});
  dialog.querySelector("[data-cancel]")?.addEventListener("click",close);
  const form=requireElement("form",HTMLFormElement,dialog),error=requireElement('[role="alert"]',HTMLElement,dialog);
  form.querySelector("[data-visual-sort]")?.addEventListener("click",()=>{
    const entries=[...form.querySelectorAll<HTMLElement>("[data-visual-label-row]")].map(row=>({
      camera:requireElement("[data-camera]",HTMLInputElement,row).value.trim(),
      time:requireElement("[data-time]",HTMLInputElement,row).valueAsNumber,
      order:requireElement("[data-order]",HTMLInputElement,row),
    }));
    const times=new Set(entries.map(entry=>entry.time));
    const fullRig=times.size===4 && entries.every(entry=>Number.isSafeInteger(entry.time) && entry.time>=0) &&
      cameras.every(name=>new Set(entries.filter(e=>e.camera===name).map(e=>e.time)).size===4);
    if(!fullRig){error.textContent="Enter four shared capture times for each of the six camera names before ordering the rig.";return;}
    entries.sort((a,b)=>cameras.indexOf(a.camera)-cameras.indexOf(b.camera) || a.time-b.time);
    entries.forEach((entry,index)=>{entry.order.value=String(index+1);});
    error.textContent="Positions updated. Save frame details to apply this order.";
  });
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(edit.operation || !current())return;
    error.textContent="";
    const mapping=[...form.querySelectorAll<HTMLElement>("[data-visual-label-row]")].map((row,index)=>{
      const position=requireElement("[data-order]",HTMLInputElement,row).valueAsNumber;
      const camera=requireElement("[data-camera]",HTMLInputElement,row).value.trim();
      const time=requireElement("[data-time]",HTMLInputElement,row);
      return {position,index,...(camera && {camera}),...(time.value!=="" && {timestampMs:time.valueAsNumber})};
    });
    const badCamera=mapping.find(f=>f.camera && !/^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$/.test(f.camera));
    if(badCamera){error.textContent="Frame "+(badCamera.index+1)+" needs a camera name beginning with a letter or number. Use letters, numbers, spaces, dashes or underscores.";return;}
    if(new Set(mapping.map(f=>f.position)).size!==mapping.length){error.textContent="Give each frame a different position.";return;}
    const ordered=mapping.sort((a,b)=>a.position-b.position).map(({position,...frame})=>frame);
    const controls=[...form.querySelectorAll<HTMLInputElement|HTMLButtonElement>("input,button")];
    for(const el of controls)el.disabled=true;
    edit.operation=controller;
    try {
      const updated=await api.reviseVisualEvidence(ref.evidenceId,ordered);
      if(!current() || controller.signal.aborted)return;
      w.visualEvidence=w.visualEvidence?.map(row=>row.caseId===caseId?{caseId,evidenceId:updated.evidenceId}:row);
      edit.descriptions.set(updated.evidenceId,updated);
      const mounted=mountedDrafts.get(w.mode);if(mounted)mounted.edited=true;
      edit.notice="Saved frame details.";invalidateBundledPanelKey(w);delete edit.operation;
      dialog.close();paintVisualEditor(w,true);
    }catch(e){if(current() && !controller.signal.aborted)error.textContent=errorText(e);}
    finally{if(edit.operation===controller)delete edit.operation;for(const el of controls)el.disabled=false;}
  });
  document.body.append(dialog);dialog.showModal();
}
document.addEventListener("click",e=>{
  const trigger=e.target instanceof Element?e.target.closest<HTMLButtonElement>("[data-visual-edit]"):null;
  if(!trigger || trigger.disabled)return;
  const w=visualRouteWorkflow(trigger);
  if(w)void editVisualFrameLabels(w,trigger);
});
