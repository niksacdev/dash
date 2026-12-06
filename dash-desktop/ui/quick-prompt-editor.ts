"use strict";

function sequentialQuick(w:UiWorkflow) {
  return w.mode==="quick" && (w.approved?.workflowVersion===2 || w.draft?.workflowVersion===2 || (!w.approved && !w.draft));
}
function quickReached(w:UiWorkflow):0|1|2|3 {
  return w.approved?3:w.draft?.criteriaStage==="review"?2:w.draft?1:0;
}
function sameQuickContractBasis(w:UiWorkflow,draft:UiDraft) {
  return w.objective.trim()===draft.objective.trim() && w.expertOccupation===draft.expertOccupation && !!w.structuredOutput===!!draft.outputSchema && w.domain===(draft.domainSource==="user"?draft.domain:"");
}
function sameQuickObjectiveSettings(w:UiWorkflow,draft:UiDraft) {
  return sameQuickContractBasis(w,draft) && (w.inputCap?Number(w.inputCap):null)===(draft.inputCap ?? null) && (w.outputCap?Number(w.outputCap):null)===(draft.outputCap ?? null);
}
function editedQuickContract(w:UiWorkflow,draft:UiDraft) {
  if(!draft.outputSchema || !draft.input)return false;
  try{return !sameReviewedJson(JSON.parse(w.reviewSchema ?? JSON.stringify(draft.outputSchema)),draft.outputSchema) ||
    !sameReviewedJson(JSON.parse(w.reviewBindings ?? JSON.stringify(draft.input.inputs)),draft.input.inputs);}
  catch{return true;} // An unfinished JSON edit also belongs to the operator.
}
function quickSource(w:UiWorkflow) {return w.draft?.sourceRecord ?? "";}
function sourceOffset(w:UiWorkflow) {
  const source=quickSource(w);
  if(source && w.reviewPrompt.endsWith(source))return w.reviewPrompt.length-source.length;
  return Math.min(w.reviewPrompt.length,w.sourceOffset ?? w.draft?.prompt.length ?? 0);
}
function sourceChanged(w:UiWorkflow) {
  const source=quickSource(w);
  return !!source && w.reviewPrompt!==w.draft?.objective && !w.reviewPrompt.endsWith("\n\n"+source);
}
// Beforeinput supplies the actual caret/replacement on repeated text. Undo, IME and
// non-keyboard edits still reconcile against the actual full textarea value after input.
const quickEditSelection=new WeakMap<HTMLTextAreaElement,{start:number;end:number}>();
document.addEventListener("beforeinput",event=>{
  const field=event.target;
  if(field instanceof HTMLTextAreaElement && field.id==="wf-prompt")
    quickEditSelection.set(field,{start:field.selectionStart,end:field.selectionEnd});
});
function promptChange(old:string,next:string,selection?:{start:number;end:number}) {
  if(selection){
    const {start,end}=selection,growth=next.length-old.length+end-start;
    if(growth>=0 && next.startsWith(old.slice(0,start)) && next.endsWith(old.slice(end)))return {start,end,inserted:growth};
  }
  let start=0,end=old.length,tail=next.length;
  while(start<end && start<tail && old[start]===next[start])start++;
  while(end>start && tail>start && old[end-1]===next[tail-1]){end--;tail--;}
  return {start,end,inserted:tail-start};
}
function quickMarks(w:UiWorkflow):UiInlineMark[] {
  const base=w.draft?.simulation?.spans ?? [];
  const source=quickSource(w),ceiling=source?sourceOffset(w):w.reviewPrompt.length;
  const generated=w.draft?.prompt ?? "";
  const marks:UiInlineMark[]=w.inlineMarks ?? (w.reviewPrompt===generated?base:[]);
  let prior=0,priorSource=0;
  return marks.flatMap(mark=>{
    const original=base.find(span=>span.kind===mark.kind);
    const sourceStart=mark.sourceStart ?? mark.start;
    const sourceEnd=sourceStart+mark.end-mark.start;
    if(!original || !Number.isInteger(sourceStart) || !Number.isInteger(mark.start) || !Number.isInteger(mark.end) ||
      mark.start<prior || mark.end<=mark.start || mark.end>ceiling || sourceStart<priorSource || sourceStart<original.start ||
      sourceEnd>original.end || generated.slice(sourceStart,sourceEnd)!==w.reviewPrompt.slice(mark.start,mark.end))return [];
    prior=mark.end;priorSource=sourceEnd;
    return [{...mark,sourceStart}];
  });
}
const promptHistory=new WeakMap<UiWorkflow,{text:string;offset:number;marks:UiInlineMark[]}[]>();
function changeQuickText(w:UiWorkflow,next:string,selection?:{start:number;end:number},historyEdit=false) {
  const old=w.reviewPrompt;
  if(next===old)return;
  const {start,end,inserted}=promptChange(old,next,selection);
  const delta=inserted-(end-start),boundary=sourceOffset(w);
  const before=quickMarks(w);
  const history=promptHistory.get(w) ?? [];
  const restored=historyEdit?history.slice().reverse().find(entry=>entry.text===next):undefined;
  history.push({text:old,offset:boundary,marks:before});
  if(history.length>24)history.shift();
  promptHistory.set(w,history);
  if(restored){
    w.reviewPrompt=next;w.sourceOffset=restored.offset;w.inlineMarks=restored.marks;return;
  }
  // Only retained model-authored characters keep provenance. Typed and pasted text is neutral.
  const marks=before.flatMap(mark=>{
    if(end<=mark.start)return [{...mark,start:mark.start+delta,end:mark.end+delta}];
    if(start>=mark.end)return [mark];
    const pieces:UiInlineMark[]=[];
    if(mark.start<start)pieces.push({...mark,end:start});
    if(mark.end>end)pieces.push({...mark,start:start+inserted,end:mark.end+delta,sourceStart:(mark.sourceStart ?? mark.start)+end-mark.start});
    return pieces;
  });
  w.sourceOffset=end<=boundary?boundary+delta:start>=boundary?boundary:start+inserted;
  w.reviewPrompt=next;
  w.inlineMarks=marks;
}
function highlightedPrompt(w:UiWorkflow) {
  let offset=0,html="";
  for(const mark of quickMarks(w)){
    html+=esc(w.reviewPrompt.slice(offset,mark.start))+'<mark class="sim-kind-'+mark.kind+'" data-highlight-kind="'+mark.kind+'">'+esc(w.reviewPrompt.slice(mark.start,mark.end))+'</mark>';
    offset=mark.end;
  }
  return html+esc(w.reviewPrompt.slice(offset))+"\u200b";
}
function quickLegend(w:UiWorkflow) {
  const marks=quickMarks(w),kinds=[...new Set(marks.map(mark=>mark.kind))];
  if(!kinds.length)return "";
  return '<ul id="wf-prompt-legend" aria-label="Generated changes">'+kinds.map(k=>{
    const excerpts=marks.filter(mark=>mark.kind===k).map(mark=>w.reviewPrompt.slice(mark.start,mark.end));
    const simulation=w.draft?.simulation;
    const origin=k==="ambiguity" ? simulation?.questionSource : k==="noise" ? simulation?.backgroundSource : simulation?.beliefSource;
    const attribution=origin==="generated" ? " · model-written" : origin==="selected" ? " · model-selected detail" :
      origin==="composed" ? " · DASH wording from a planner selection" : origin==="source-choice" ? " · model-selected claim" : "";
    return '<li class="sim-kind-'+k+'" data-legend-kind="'+k+'"><i aria-hidden="true"></i>'+esc(difficultyNames[k])+attribution+'<span class="visually-hidden"> · '+esc(excerpts.join(" … "))+'</span></li>';
  }).join("")+'</ul>';
}
function quickSourceWarning(w:UiWorkflow) {
  return '<div id="wf-source-warning" class="wf-error" role="status"'+(sourceChanged(w)?"":" hidden")+'><strong>The case facts changed.</strong> Restore them to score this prompt against the original business objective. To test different facts, edit the objective and generate a new prompt. <button type="button" id="wf-restore-source">Restore original facts</button> <button type="button" data-wf-step="0">Edit objective</button></div>';
}
function quickStructuredFields(w:UiWorkflow) {
  if(!w.draft?.outputSchema)return "";
  return '<details class="wf-options"><summary>Structured inputs and response schema</summary><div class="wf-options-body"><p id="wf-json-edit-status" role="status" hidden></p><label class="field">Named inputs (JSON)<textarea rows="4" id="wf-json-bindings" maxlength="64000">'+esc(w.reviewBindings ?? JSON.stringify(w.draft.input?.inputs ?? {},null,2))+'</textarea></label><label class="field">Required response schema (JSON)<textarea rows="5" id="wf-json-schema" maxlength="16384">'+esc(w.reviewSchema||"")+'</textarea></label></div></details>';
}
const perspectiveLabels:Record<UiSimulationPerspective,string>={
  "previous-job":"Previous job",handoff:"Colleague handoff",familiarity:"Unfamiliar procedure",
  "competing-work":"Competing task","technical-history":"Earlier technical record",
};
function simulationPlanSummary(simulation:UiPrompt["simulation"]) {
  if(!simulation?.scene)return "";
  const scene=simulation.scene,perspective=simulation.perspective && perspectiveLabels[simulation.perspective];
  return '<details class="wf-options" data-simulation-plan><summary>What this variation tests</summary><dl class="wf-options-body">'+
    '<dt>Wording from your task</dt><dd>'+esc(scene.deliverable)+'</dd><dt>Work context</dt><dd>'+esc(scene.workContext)+'</dd>'+
    (perspective?'<dt>Planned distraction</dt><dd>'+esc(perspective)+'</dd>':'')+'</dl></details>';
}
function omittedConditions(draft:UiDraft|null) {
  if(!draft?.omittedDifficulties?.length)return "";
  return '<div id="wf-omitted-difficulties" class="wf-condition-note" role="status"><strong>Conditions left out of this draft</strong><ul>'+
    draft.omittedDifficulties.map(row=>'<li><b>'+esc(difficultyNames[row.kind])+'</b> · '+esc(row.reason)+'</li>').join("")+'</ul></div>';
}
function quickPromptStage(w:UiWorkflow) {
  const legend=quickLegend(w);
  const draft=w.draft;
  const focus=draft?.simulation?.scene?.inferred?draft.prompt.split("?")[0]+"?":"";
  return '<h2>Review your prompt</h2>'+(focus?'<p id="wf-draft-assumption"><strong>Suggested focus</strong> · '+esc(focus)+' DASH phrased this question from the planner’s selection. You can edit it below.</p>':'')+
    (draft?.promptRationale?.kind==="retained"?'<p class="wf-hint">'+esc(draft.promptRationale.reason)+'</p>':'')+omittedConditions(draft)+
    '<label for="wf-prompt">Prompt sent to each candidate</label>'+
    '<div class="quick-prompt-editor"><div id="wf-prompt-highlights" aria-hidden="true">'+highlightedPrompt(w)+'</div><textarea id="wf-prompt" rows="9" maxlength="24000" required spellcheck="false"'+(legend?' aria-describedby="wf-prompt-legend"':'')+'>'+esc(w.reviewPrompt)+'</textarea></div>'+
    legend+quickSourceWarning(w)+simulationPlanSummary(w.draft?.simulation)+quickStructuredFields(w)+'<div class="wf-actions"><button type="button" data-wf-step="0">Back to objective</button>'+
    (draft?.simulation?.difficulties.length ? '<button class="quiet" type="submit" value="another-variation" id="wf-another-variation">Generate another variation</button>' : '')+
    '<button class="yellow" type="submit" id="wf-generate-criteria" value="generate-criteria"'+(sourceChanged(w)||!w.reviewPrompt.trim()?' disabled':'')+'>'+(w.draft?.criteriaStage==="review"?"Continue to success criteria":w.busy==="suggest"?"Generating criteria…":"Generate success criteria")+'</button></div>';
}
function quickBusinessRows(w:UiWorkflow) {return w.reviewPairs ?? w.draft?.successCriteria ?? [];}
function carriedBusinessEdits(w:UiWorkflow,next:UiDraft) {
  const previous=w.draft;
  if(previous?.workflowVersion!==2 || previous.objective!==next.objective || previous.domain!==next.domain || previous.expertOccupation!==next.expertOccupation || previous.sourceRecord!==next.sourceRecord)return undefined;
  const edited=quickBusinessRows(w).filter(row=>row.kind==="business" && row.source==="operator");
  return edited.length?edited.map(row=>({...row})):undefined;
}
function quickCriteriaError(w:UiWorkflow) {
  const rows=quickBusinessRows(w);
  if(!rows.length)return "Add a business measure or retry the industry expert to get a suggested measure and pass condition.";
  const names=new Set<string>();
  for(const [index,row] of rows.entries()){
    const name=row.metric.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
    if(!name)return "Give measure "+(index+1)+" a name, or remove the row.";
    if(!row.criterion.trim())return "Describe what a passing answer must do for measure "+(index+1)+", or remove the row.";
    if(names.has(name))return "Give measure "+(index+1)+" a distinct name, or remove the duplicate.";
    names.add(name);
  }
  return "";
}
function refreshQuickCriteriaApproval(w:UiWorkflow) {
  const approve=dashElement("#wf-approve",HTMLButtonElement);
  const hint=document.getElementById("wf-criteria-issue");
  if(!approve || !hint)return;
  const issue=quickCriteriaError(w);
  approve.disabled=!!issue;
  if(hint.textContent!==issue)hint.textContent=issue;
  hint.hidden=!issue;
}
function businessProvenance(w:UiWorkflow,row:UiSimulationMeasure) {
  const labels={expert:"Domain expert",scenario:"Scenario guide",operator:"Your measure",guidance:"Suggested measure"};
  const receipt=(row.source==="expert" || row.source==="scenario")?w.draft?.metricAudit?.find(a=>a.metric===row.metric && a.criterion===row.criterion):undefined;
  const quote=receipt?.sourceQuote;
  if(quote && w.draft?.objective.includes(quote))return '<details class="business-provenance" data-business-source="'+row.source+'"><summary>'+labels[row.source]+'</summary><blockquote>'+esc(quote)+'</blockquote></details>';
  return '<small class="business-provenance" data-business-source="'+row.source+'">'+labels[row.source]+'</small>';
}
function quickBusinessFields(w:UiWorkflow) {
  const rows=quickBusinessRows(w);
  return '<div id="wf-business-checks">'+rows.map((row,i)=>
    '<div class="quick-business-row" role="group" aria-label="Measure '+(i+1)+'">'+
    '<label class="field"><span>Business measure</span><input required maxlength="2000" data-business-field="metric" data-business-index="'+i+'" value="'+esc(row.metric)+'"></label>'+
    '<label class="field"><span>Pass condition</span><textarea required maxlength="2000" rows="2" data-business-field="criterion" data-business-index="'+i+'">'+esc(row.criterion)+'</textarea></label>'+
    '<div class="criteria-row-tools">'+businessProvenance(w,row)+
    '<button type="button" class="criteria-secondary criteria-remove" data-remove-business="'+i+'" aria-label="Remove measure '+(i+1)+'">Remove</button></div></div>'
  ).join("")+'</div>';
}
function addBusinessMeasure(count:number) {
  return '<div class="criteria-add"><button type="button" class="criteria-secondary" id="wf-add-business"'+(count>=8?' disabled':'')+'><span aria-hidden="true">+</span> Add business measure</button>'+
    '<small id="wf-business-limit"'+(count>=8?'':' hidden')+'>All 8 measures are in use.</small></div>';
}
function outcomeCriteriaEditor(w:UiWorkflow) {
  const rows=quickBusinessRows(w);
  return '<details class="outcome-criteria" data-outcome-criteria'+(rows.length?' open':'')+'><summary>Business success criteria'+(rows.length?'':' · Optional')+'</summary>'+
    '<p>What would make the answer useful in your work? Add a measure now or have the occupation expert suggest criteria after you review the prompt.</p>'+
    quickBusinessFields(w)+addBusinessMeasure(rows.length)+'</details>';
}
function quickCriteriaStage(w:UiWorkflow) {
  const count=quickBusinessRows(w).length;
  const issue=quickCriteriaError(w),notice=w.draft?.criteriaNotice;
  const next=stageAfterOutcome(w)==="graders"?"Approve &amp; choose graders":activeScopes[w.mode]==="agents"?"Approve &amp; choose agents":"Approve &amp; choose models";
  return '<h2>Review success criteria</h2><p>Each grader checks a candidate’s answer against the business measure and pass condition you approve.</p>'+
    '<div class="criteria-recovery"'+(notice || !count?'':' hidden')+'>'+ (notice?'<p role="status">'+esc(notice)+'</p>':'')+
    '<button type="button" class="criteria-secondary" id="wf-retry-criteria">Retry industry expert</button></div>'+
    quickBusinessFields(w)+addBusinessMeasure(count)+
    '<p class="wf-hint" role="status" id="wf-criteria-issue"'+(issue?'':' hidden')+'>'+esc(issue)+'</p>'+
    '<div class="criteria-navigation"><button type="button" class="criteria-secondary" data-wf-step="1"><span aria-hidden="true">←</span> Back to prompt</button>'+
    '<button class="primary-action" id="wf-approve" type="submit" aria-describedby="wf-criteria-issue"'+(issue?' disabled':'')+'>'+(w.busy==="approve"?'Saving…':next+' <span aria-hidden="true">→</span>')+'</button></div>';
}
function quickStagedReview(w:UiWorkflow,criteria:boolean) {
  const activity=planningActivity(w);
  const provenance=w.draft?expertLookupEvidence(w.draft):"";
  const editor='<form id="wf-approval-form" class="wf-panel"><fieldset class="wf-fields"'+(w.busy?' disabled':'')+'>'+(criteria?quickCriteriaStage(w):quickPromptStage(w))+provenance+'</fieldset></form>';
  return w.busy?activity+editor:editor+(activity?'<details class="wf-options"><summary>AI planning activity</summary>'+activity+'</details>':'');
}
function quickStructuredApproval(w:UiWorkflow):Partial<UiApproval> {
  if(!w.draft?.outputSchema)return {};
  const inputs=readJsonObject(w.reviewBindings ?? JSON.stringify(w.draft.input?.inputs ?? {}),"JSON input");
  for(const [name,value] of Object.entries(inputs)){
    if(typeof value!=="string" || !value.trim() || !w.reviewPrompt.includes(value))
      throw Error('The named input "'+name+'" must quote the candidate prompt exactly.');
    if(!w.draft.objective.includes(value) && !quickSource(w).includes(value))
      throw Error('The named input "'+name+'" must quote the original business objective or case record. Replace or remove the binding before continuing.');
  }
  return {prompt:w.reviewPrompt,input:{task:w.reviewPrompt,inputs},outputSchema:readJsonObject(w.reviewSchema,"Required output schema")};
}
function refreshPromptPaint(w:UiWorkflow,field:HTMLTextAreaElement) {
  const layer=document.getElementById("wf-prompt-highlights");
  if(layer){layer.innerHTML=highlightedPrompt(w);layer.scrollTop=field.scrollTop;layer.scrollLeft=field.scrollLeft;}
  const oldLegend=document.getElementById("wf-prompt-legend"),legend=quickLegend(w);
  if(oldLegend)oldLegend.outerHTML=legend;
  else if(legend)field.closest(".quick-prompt-editor")?.insertAdjacentHTML("afterend",legend);
  if(legend)field.setAttribute("aria-describedby","wf-prompt-legend");else field.removeAttribute("aria-describedby");
  const warning=document.getElementById("wf-source-warning");if(warning)warning.hidden=!sourceChanged(w);
  const next=dashElement("#wf-generate-criteria",HTMLButtonElement);if(next)next.disabled=sourceChanged(w)||!w.reviewPrompt.trim();
}
document.addEventListener("scroll",e=>{
  if(e.target instanceof HTMLTextAreaElement && e.target.id==="wf-prompt"){
    const mirror=document.getElementById("wf-prompt-highlights");if(mirror){mirror.scrollTop=e.target.scrollTop;mirror.scrollLeft=e.target.scrollLeft;}
  }
},true);
function onQuickEditorInput(w:UiWorkflow,field:HTMLTextAreaElement|HTMLInputElement,event:Event) {
  if(w.draft?.workflowVersion!==2 && !field.closest("[data-outcome-criteria]"))return false;
  if(field.id==="wf-prompt" && field instanceof HTMLTextAreaElement){
    changeQuickText(w,field.value,quickEditSelection.get(field),event instanceof InputEvent && (event.inputType==="historyUndo" || event.inputType==="historyRedo"));quickEditSelection.delete(field);
    refreshPromptPaint(w,field);
    return true;
  }
  if(field.id==="wf-json-bindings" || field.id==="wf-json-schema"){
    const schema=field.id==="wf-json-schema",limit=schema?structuredEditorLimits["Required output schema"]:64000;
    const status=document.getElementById("wf-json-edit-status");
    if(field.value.length>limit){
      field.value=(schema?w.reviewSchema:w.reviewBindings) ?? "";
      if(status){status.hidden=false;status.textContent=(schema?sourceLengthError("Required output schema"):"Named inputs exceed the editor limit of 64,000 characters.")+" Your previous edit was kept.";}
    }else{
      if(schema)w.reviewSchema=field.value;else w.reviewBindings=field.value;
      if(status)status.hidden=true;
    }
    return true;
  }
  const key=field.dataset.businessField;
  if(key==="metric" || key==="criterion"){
    const rows=quickBusinessRows(w).map(row=>({...row})),row=rows[Number(field.dataset.businessIndex)];
    if(row){
      row[key]=field.value;row.source="operator";syncReviewPairs(w,rows);refreshQuickCriteriaApproval(w);
      const source=field.closest(".quick-business-row")?.querySelector("[data-business-source]");
      if(source && source.getAttribute("data-business-source")!=="operator")source.outerHTML=businessProvenance(w,row);
    }
    return true;
  }
  return false;
}
document.addEventListener("click",async event=>{
  const button=event.target instanceof Element?event.target.closest<HTMLButtonElement>("#wf-restore-source,#wf-add-business,[data-remove-business]"):null;
  const w=activeWorkflow();if(!button || !w || w.busy || (w.draft?.workflowVersion!==2 && !button.closest("[data-outcome-criteria]")))return;
  if(button.id==="wf-restore-source"){
    const field=dashElement("#wf-prompt",HTMLTextAreaElement);if(!field)return;
    const source=quickSource(w);
    const prefix=w.reviewPrompt.slice(0,sourceOffset(w)).trimEnd() || w.draft!.prompt.slice(0,-source.length).trimEnd();
    const restored=prefix+"\n\n"+source;
    changeQuickText(w,restored);field.value=restored;refreshPromptPaint(w,field);field.focus();
    return;
  }
  const rows=quickBusinessRows(w).map(row=>({...row}));
  let focusRow:number;
  if(button.id==="wf-add-business"){
    if(rows.length>=8)return;
    focusRow=rows.length;
    rows.push({kind:"business",source:"operator",metric:"",criterion:""});
  }else{
    const index=Number(button.dataset.removeBusiness);
    if(!Number.isInteger(index)||index<0||index>=rows.length)return;
    rows.splice(index,1);
    focusRow=Math.min(index,rows.length-1);
  }
  syncReviewPairs(w,rows);
  refreshQuickCriteriaApproval(w);
  const list=document.getElementById("wf-business-checks");if(list)list.outerHTML=quickBusinessFields(w);
  const add=dashElement("#wf-add-business",HTMLButtonElement);if(add)add.disabled=rows.length>=8;
  const limit=document.getElementById("wf-business-limit");if(limit)limit.hidden=rows.length<8;
  const recovery=document.querySelector<HTMLElement>(".criteria-recovery");if(recovery)recovery.hidden=!!rows.length && !w.draft?.criteriaNotice;
  const metric=document.querySelector<HTMLInputElement>('[data-business-field="metric"][data-business-index="'+focusRow+'"]');
  (metric ?? add)?.focus();
});
