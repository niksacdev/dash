"use strict";

interface UiWorkflow {
  simulationEdits?:string[];
  reviewPairs?:UiSimulationMeasure[];
  revisionInstruction?:string;
  simulationNotice?:string;
}

const difficultyNames:Record<UiDifficulty,string>={ambiguity:"Ambiguity",noise:"Noise","false-premise":"False premise"};

function challengePicker(w:UiWorkflow) {
  const selected=selectedChallenges(w);
  return '<div class="simulation-choices" role="group" aria-label="Prompt challenges">'+challengeChoices.map(c=>
    '<button type="button" class="sim-kind-'+c.id+'" data-difficulty="'+c.id+'" aria-pressed="'+selected.includes(c.id)+'"><strong>'+c.label+'</strong><small>'+c.hint+'</small></button>').join("")+'</div>';
}
function simulateStart(w:UiWorkflow,ordinary:string) {
  return '<section class="sim-entry" aria-labelledby="sim-entry-title"><h3 id="sim-entry-title">Simulate Real World</h3>'+
    '<p>Test the same business decision with a request a colleague might actually send.</p>'+challengePicker(w)+
    '<div class="wf-actions"><button type="submit" name="intent" value="simulate-first" id="wf-simulate-first" class="yellow"'+
    (!w.objective.trim() || !selectedChallenges(w).length?' disabled':'')+'>'+(w.busy==="simulate"?'Generating request and measures…':'Generate simulated request')+'</button>'+ordinary+'</div></section>';
}
function currentReviewPairs(w:UiWorkflow):UiSimulationMeasure[] {
  return w.reviewPairs ?? w.draft?.simulationMeasures ?? [];
}
function missingSimulationChecks(w:UiWorkflow) {
  const required:Array<UiSimulationMeasure["kind"]>=["business",...w.draft?.simulation?.difficulties ?? []];
  const rows=currentReviewPairs(w);
  if(rows.length>8)return "Keep up to eight success measures before approving.";
  if(rows.some(r=>!r.metric.trim() || !r.criterion.trim()))return "Enter a measure and a pass condition in each row, or remove the unfinished row.";
  if(new Set(rows.map(r=>r.metric.trim().toLowerCase())).size!==rows.length)return "Give each measure a distinct name.";
  const simulation=w.draft?.simulation;
  const parts=reconstructedSimulation(w);
  const mapped=parts?.map(p=>p.text).join("")===w.reviewPrompt ? parts : null;
  const end=simulation?.spans?.at(-1)?.end;
  const sourceTail=end!==undefined ? w.draft?.prompt.slice(end) : "";
  const utterance=sourceTail && w.reviewPrompt.endsWith(sourceTail) ? w.reviewPrompt.slice(0,-sourceTail.length) : w.reviewPrompt;
  for(const span of simulation?.spans ?? []){
    const excerpt=w.draft?.prompt.slice(span.start,span.end);
    const part=mapped?.find(p=>p.kind===span.kind);
    if(part && !part.text.trim())return "Restore the "+difficultyNames[span.kind].toLowerCase()+" wording, or clear that challenge and regenerate.";
    if(excerpt && (part ? part.text!==excerpt : !utterance.includes(excerpt)) && rows.some(r=>r.kind===span.kind && r.criterion.includes("“"+excerpt+"”")))
      return "Update the "+difficultyNames[span.kind].toLowerCase()+" pass condition to match your edited request before approving.";
  }
  const missing=required.filter(kind=>!rows.some(r=>r.kind===kind));
  return missing.length ? "Add a measurable check for "+missing.map(k=>k==="business"?"the business outcome":difficultyNames[k].toLowerCase()).join(", ")+" before approving." : "";
}
function retainedChallengeChecks(previous:UiSimulationMeasure[],fresh:UiSimulationMeasure[],before:UiDraft,after:UiDraft) {
  const combined:UiSimulationMeasure[]=[];
  for(const row of fresh){
    const custom=previous.filter(p=>p.kind===row.kind && p.source==="operator" && p.kind!=="business");
    if(!custom.length){combined.push(row);continue;}
    if(previous.some(p=>p.kind===row.kind && p.source!=="operator"))combined.push(row);
    const oldSpan=before.simulation?.spans?.find(s=>s.kind===row.kind),newSpan=after.simulation?.spans?.find(s=>s.kind===row.kind);
    const replacements=[
      [oldSpan && before.prompt.slice(oldSpan.start,oldSpan.end),newSpan && after.prompt.slice(newSpan.start,newSpan.end)],
      ...(row.kind==="false-premise"?[[before.simulation?.counterevidence,after.simulation?.counterevidence]]:[]),
    ];
    for(const authored of custom){
      let criterion=authored.criterion;
      for(const [oldText,newText] of replacements){
        if(oldText && newText && oldText!==newText)criterion=criterion.replaceAll("“"+oldText+"”",()=>"“"+newText+"”");
      }
      combined.push({...authored,criterion});
    }
  }
  return combined;
}
function syncReviewPairs(w:UiWorkflow,pairs:UiSimulationMeasure[]) {
  w.reviewPairs=pairs;w.reviewMetrics=pairs.map(p=>p.metric).join("\n");
}
const simulationSourceLabels:Record<UiSimulationMeasure["source"],string>={operator:"Your measure",expert:"Domain expert",scenario:"Scenario guide",guidance:"Challenge guide"};
function simulationCheckPanel(w:UiWorkflow) {
  const groups:Array<UiSimulationMeasure["kind"]>=["business",...w.draft?.simulation?.difficulties ?? []];
  const pairs=currentReviewPairs(w);
  return '<section id="wf-sim-checks" class="sim-checks" aria-label="Review success measures"><h3>How this response will be scored</h3>'+
    '<p>Review the business result and how one answer handles each challenge. These checks stay out of the candidate prompt.</p>'+
    groups.map(kind=>'<section class="sim-check-group"><h4>'+(kind==="business"?"Business outcome":difficultyNames[kind]+" · robustness")+'</h4>'+
      pairs.map((row,i)=>row.kind!==kind?"":'<div class="sim-check-row"><label>Measure <small>'+simulationSourceLabels[row.source]+'</small><input data-sim-measure="'+i+'" data-pair-field="metric" maxlength="2000" value="'+esc(row.metric)+'"></label>'+
        '<label>Pass condition for this answer<textarea data-sim-measure="'+i+'" data-pair-field="criterion" maxlength="2000" rows="2">'+esc(row.criterion)+'</textarea></label>'+
        '<button type="button" class="quiet" data-sim-remove="'+i+'" aria-label="Remove '+esc(row.metric || "measure")+'">Remove</button></div>').join("")+
      '<button type="button" class="quiet" data-sim-add="'+kind+'">Add a measure</button></section>').join("")+
    '<p id="wf-sim-missing" role="status">'+esc(missingSimulationChecks(w))+'</p></section>';
}
function reconstructedSimulation(w:UiWorkflow,edits=w.simulationEdits) {
  const base=w.draft?.prompt,simulation=w.draft?.simulation,spans=simulation?.spans,composition=simulation?.composition;
  if(!base || !spans?.length || !composition || spans.at(-1)?.end!==composition.requestLength || (edits && edits.length!==spans.length))return null;
  const pieces:{kind:"source"|"wording"|"original-question"|UiDifficulty;text:string;index?:number}[]=[];
  let cursor=0;
  for(const [i,span] of spans.entries()){
    if(!Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start<cursor || span.end<=span.start || span.end>composition.requestLength || span.end>base.length ||
        !Object.hasOwn(difficultyNames,span.kind))return null;
    if(span.start>cursor){
      const prefix=i===0 && span.kind!=="ambiguity";
      pieces.push({kind:prefix?(simulation.questionSource==="baseline"?"original-question":"wording"):"source",text:base.slice(cursor,span.start)});
    }
    pieces.push({kind:span.kind,text:edits?.[i] ?? base.slice(span.start,span.end),index:i});cursor=span.end;
  }
  if(cursor<base.length)pieces.push({kind:"source",text:base.slice(cursor)});
  return pieces;
}
function annotatedRequest(w:UiWorkflow) {
  const simulation=w.draft?.simulation;
  if(!simulation)return "";
  const pieces=reconstructedSimulation(w);
  if(!pieces || pieces.map(p=>p.text).join("")!==w.reviewPrompt)return '<p class="wf-hint">Verified annotations are unavailable for this version. Review the full request below or generate a new version with labeled additions.</p>';
  const spanLegend=simulation.difficulties.map(id=>'<li class="sim-kind-'+id+'"><b>'+difficultyNames[id]+'</b> '+esc(challengeChoices.find(c=>c.id===id)?.hint ?? "")+'</li>').join("");
  return '<div class="sim-review-layout"><section class="sim-request" aria-label="Editable simulated request">'+
    pieces.map(piece=>piece.kind==="source" ? (piece.text.trim()?'<pre class="sim-neutral" aria-label="Original context">'+esc(piece.text)+'</pre>':"") :
      piece.kind==="wording" || piece.kind==="original-question" ? '<section class="sim-wording" aria-label="'+(piece.kind==="wording"?'Generated request wording':'Original request')+'"><h4>'+(piece.kind==="wording"?'Generated request wording':'Original request')+'</h4><p>'+esc(piece.text.trim())+'</p></section>' :
      '<label class="sim-piece sim-kind-'+piece.kind+'"><span>'+difficultyNames[piece.kind]+'</span><textarea aria-label="Edit '+difficultyNames[piece.kind].toLowerCase()+'" data-sim-part="'+piece.index+'" rows="'+Math.min(4,Math.max(2,Math.ceil(piece.text.length/65)))+'">'+esc(piece.text)+'</textarea></label>').join("")+
    '</section><section class="sim-legend-box" aria-label="Prompt annotation legend"><h4>What changed</h4><ul class="sim-legend">'+spanLegend+
    (pieces.some(p=>p.kind==="wording")?'<li><b>Generated request wording</b> A direct question written by the implementer.</li>':'')+
    (pieces.some(p=>p.kind==="original-question")?'<li><b>Original request</b> The direct question retained from your brief.</li>':'')+
    (pieces.some(p=>p.kind==="source" && p.text.trim())?'<li><b>Original context</b> The case facts and governing directions supplied to the candidate.</li>':'')+'</ul>'+
    (simulation.counterevidence?'<h4>Check the false premise</h4><blockquote>'+esc(simulation.counterevidence)+'</blockquote>':'')+'</section></div>';
}
function simulationReview(w:UiWorkflow,rawEditor:string) {
  const rendered=annotatedRequest(w);
  const pieces=reconstructedSimulation(w);
  const annotated=!!pieces && pieces.map(piece=>piece.text).join("")===w.reviewPrompt;
  const status=w.simulationNotice?'<p role="status" class="wf-hint">'+esc(w.simulationNotice)+'</p>':"";
  return '<h3>Simulated request</h3><p>Edit a highlighted part or refine the draft below.</p>'+status+'<div id="wf-sim-annotations">'+rendered+'</div>'+
    '<details class="wf-options" data-sim-raw'+(!annotated?' open':'')+'><summary>'+ (w.draft?.outputSchema?"Edit full request and JSON schema":"Edit the full request")+'</summary>'+rawEditor+'</details>'+
    '<details class="wf-options sim-refine"><summary>Improve or regenerate this request</summary>'+challengePicker(w)+
    '<label class="field">What should change? <small>Optional</small><input id="wf-revision-instruction" maxlength="400" value="'+esc(w.revisionInstruction || "")+'" placeholder="For example, make this sound more like a shift handoff"></label>'+
    '<button type="submit" id="wf-sim-regenerate" name="intent" value="simulate-first"'+(!selectedChallenges(w).length?' disabled':'')+'>Generate another version</button></details>'+simulationCheckPanel(w);
}
function renderSimulationCheckStatus(w:UiWorkflow){
  const report=document.getElementById("wf-sim-missing");if(report)report.textContent=missingSimulationChecks(w);
}
function onSimulationReviewInput(w:UiWorkflow,field:HTMLInputElement|HTMLTextAreaElement){
  if(field.id==="wf-revision-instruction"){w.revisionInstruction=field.value;return true;}
  if(field.hasAttribute("data-sim-measure")){
    const rows=currentReviewPairs(w).map(row=>({...row})),row=rows[Number(field.dataset.simMeasure)],key=field.dataset.pairField;
    if(!row || (key!=="metric" && key!=="criterion"))return true;
    row[key]=field.value;row.source="operator";syncReviewPairs(w,rows);renderSimulationCheckStatus(w);return true;
  }
  if(!field.hasAttribute("data-sim-part"))return false;
  const parts=reconstructedSimulation(w),n=Number(field.dataset.simPart);
  if(!parts || !w.draft || parts.map(p=>p.text).join("")!==w.reviewPrompt)return true;
  const edits=parts.filter(p=>p.index!==undefined).map(p=>p.text);
  if(!Number.isInteger(n) || n<0 || n>=edits.length)return true;
  const previous=edits[n],kind=w.draft.simulation?.spans?.[n]?.kind;
  edits[n]=field.value;
  const changed=reconstructedSimulation(w,edits)?.map(p=>p.text).join("");
  if(changed===undefined || changed.length>24000){field.setCustomValidity("The full prompt must fit within 24,000 characters.");field.reportValidity();return true;}
  field.setCustomValidity("");
  if(w.draft.outputSchema){
    let source:Record<string,unknown>;
    try{source=readJsonObject(w.reviewInput,"JSON input");}catch{field.setCustomValidity("Complete the JSON input edit before changing an annotated section.");field.reportValidity();return true;}
    w.reviewInput=JSON.stringify({...source,task:changed},null,2);
    const raw=dashElement("#wf-json-input",HTMLTextAreaElement);if(raw)raw.value=w.reviewInput;
  }
  w.simulationEdits=edits;w.reviewPrompt=changed;
  if(kind==="ambiguity" || kind==="noise"){
    const rows=currentReviewPairs(w).map((row,i)=>{
      if(row.kind!==kind || row.source!=="guidance" || !row.criterion.includes("“"+previous+"”"))return row;
      const criterion=row.criterion.replace("“"+previous+"”",()=>"“"+field.value+"”");
      const editor=dashElement('[data-sim-measure="'+i+'"][data-pair-field="criterion"]',HTMLTextAreaElement);
      if(editor)editor.value=criterion;
      return {...row,criterion};
    });
    syncReviewPairs(w,rows);
  }
  renderSimulationCheckStatus(w);
  const raw=dashElement("#wf-prompt",HTMLTextAreaElement);if(raw)raw.value=changed;
  const note=document.querySelector<HTMLElement>("[data-prompt-edit-note]");if(note)note.hidden=changed===w.draft.prompt;
  return true;
}
