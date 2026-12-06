"use strict";

let quickGradingPlans = new Map<string,UiQuickPlan>();
function newQuickGradingPlan(id:string):UiQuickPlan {
  const attachment=readGraderAttachment("prompt:"+id);
  return {inspectionOnly:quickSession.lineups.find(l=>l.promptId===id)?.inspectionOnly===true,expectedAnswer:"",options:null,saved:new Set(attachment?.ids),designed:!!attachment && !attachment.generic,measures:new Map(),error:"",recovery:"retry",sequence:0};
}
function rememberQuickGraders(plan:UiQuickPlan,id=workflows.quick.approved?.id) {
  if (!id) return;
  const mapped=plan.options?.measures.flatMap<{index:number;id:string|null}>(({metric},index)=>{
    const editor=plan.measures.get(metric);
    if (editor?.choice.startsWith("saved:")) return [{index,id:editor.choice.slice(6)}];
    if (editor?.edited && editor.choice==="skip") return [{index,id:null}];
    return [];
  });
  const legacy=plan.measures.get("Combined outcome rubric");
  writeGraderAttachment("prompt:"+id,plan.saved,legacy?legacy.choice==="rubric":!plan.designed,mapped);
}
// Earlier approved prompts can have one combined rubric without immutable metric/criterion pairs.
function quickGradingRows(options:UiQuickOptions):UiQuickMeasure[] {
  if (options.measures.length || !options.generated) return options.measures;
  return [{metric:"Combined outcome rubric",criterion:null,generated:options.generated,reason:null}];
}
type CheckpointSetting="proposed"|"custom"|"off";
function checkpointSetting(editor:UiMeasureEditor,generated?:UiGraderDefinition|null):CheckpointSetting {
  if(editor.checkpointText===undefined && !editor.restoreCheckpoints)return "off";
  return editor.restoreCheckpoints || editor.checkpointText===generated?.checkpoints?.join("\n") ? "proposed" : "custom";
}
function checkpointLines(text:string):string[]{
  return text.split("\n").map(line=>line.trim()).filter(Boolean);
}
function checkpointIssue(points:string[]):string {
  if(state.rubricCheckpointVersion!==1)return "Quit DASH and reopen the updated app to score checkpoints.";
  if(points.length<2 || points.length>6)return "Enter two to six checkpoints, one per line.";
  if(points.some(point=>point.length>350))return "Limit each checkpoint to 350 characters.";
  if(new Set(points.map(point=>point.normalize("NFKC").toLowerCase().replace(/\s+/g," "))).size!==points.length)return "Give each checkpoint a distinct requirement.";
  return "";
}
function checkpointField(attribute:string,value:string,label="Equal-credit checkpoints") {
  return formField(label,'<textarea '+attribute+' rows="4" maxlength="2200">'+esc(value)+'</textarea><small>One independently verifiable requirement per line. Each earns one point and is judged separately.</small>');
}
function checkpointList(points?:string[]):string {
  return points?.length?'<ol aria-label="Equal-credit checkpoints">'+points.map(point=>'<li>'+esc(point)+'</li>').join("")+'</ol>':"";
}
function graderReplyFormat(reply:unknown,approved:UiApproved):"current"|"legacy"|"invalid" {
  if (!isRecord(reply)) return "invalid";
  for (const list of [reply.available,reply.automatic,reply.recommended,reply.judges]) {
    if (!Array.isArray(list) || !list.every(item=>isRecord(item) && typeof item.id==="string")) return "invalid";
  }
  if(reply.catalogueOnly!==undefined && (!Array.isArray(reply.catalogueOnly) || !reply.catalogueOnly.every(g=>isRecord(g) && typeof g.id==="string")))return "invalid";
  if (!(reply.generated===null || isRecord(reply.generated))) return "invalid";
  if (!Object.hasOwn(reply,"measures")) return "legacy";
  const pairs=approved.metricCriteria ?? approved.metricAudit;
  const expected=pairs ? approved.metrics : [];
  if (!Array.isArray(reply.measures) || reply.measures.length!==expected.length) return "invalid";
  const aligned=reply.measures.every((row,index)=>{
    const metric=expected[index],criterion=pairs?.find(pair=>pair.metric===metric)?.criterion ?? null;
    return isRecord(row) && row.metric===metric && row.criterion===criterion &&
      (row.reason===null || typeof row.reason==="string") && (row.generated===null || isRecord(row.generated));
  });
  return aligned?"current":"invalid";
}
function measureReferenceIssue(row:UiQuickMeasure,g:UiGrader) {
  return row.referenceRequired && !needsGraderReference(g) ? "This approved measure requires a grader that uses a reference." : "";
}
function quickDefaults(options:UiQuickOptions,row:UiQuickMeasure,designed:boolean){
  const usable=options.judges.filter(j=>!judgeOverlap("quick",options.modelCandidateConflicts,j.id));
  const judge=defaultChatJudge(usable);
  const saved=options.available.find(g=>g.id===row.defaultGraderId);
  const proposed=!designed && saved && !measureReferenceIssue(row,saved) && !options.setupIssues?.[saved.id] && !savedJudgeIssue("quick",options,saved)?saved:null;
  return {choice:proposed?"saved:"+proposed.id:!designed && row.generated?"rubric":"skip",judgeId:judge?.id ?? ""};
}
function refreshQuickDefaults(plan:UiQuickPlan){
  if(!plan.options)return;
  for(const row of quickGradingRows(plan.options)){
    const editor=plan.measures.get(row.metric);
    if(!editor || editor.restoredChoice)continue;
    const defaults=quickDefaults(plan.options,row,plan.designed);
    if(!editor.edited && !plan.designed)Object.assign(editor,defaults);
    else if(editor.choice==="rubric" && !editor.judgeEdited)editor.judgeId=defaults.judgeId;
  }
}
function quickGraderFailure(plan:UiQuickPlan) {
  if (plan.recovery!=="restart") return readFailure("Couldn’t load graders",plan.error,"Retry");
  const quit=state.device.startsWith("darwin")?"Quit DASH with ⌘Q":"Quit DASH completely";
  return '<section class="wf-error spacer" role="alert" data-qc-restart><strong>Restart DASH to choose graders</strong>'+
    '<p>Your approved prompt is saved. The running app does not support this screen’s grader requests.</p>'+
    '<p>Copy any unsaved rubric edits. '+quit+', reopen it, then return to Quick compare.</p></section>';
}
async function loadQuickGrading(approved:UiApproved|null) {
  if (!approved) return;
  const plans=quickGradingPlans,scope=activeScopes.quick;
  const plan=plans.get(approved.id) || newQuickGradingPlan(approved.id);
  plans.set(approved.id,plan);
  for (const other of plans.values()) if (other!==plan){other.expectedAnswer="";other.inspectionDraft="";}
  const sequence=++plan.sequence;
  const current=()=>plans===quickGradingPlans && scope===activeScopes.quick &&
    plans.get(approved.id)===plan && sequence===plan.sequence;
  try {
    if (typeof api.quickGraderOptions!=="function") {
      plan.recovery="restart";plan.error="Restart DASH to choose graders.";return;
    }
    const options=await api.quickGraderOptions(approved.id,scope);
    if (!current()) return;
    const format=graderReplyFormat(options,approved);
    if (format==="legacy") {
      plan.recovery="restart";
      plan.error="Restart DASH to choose graders.";
      return;
    }
    if (format==="invalid") throw Error("The grader list was incomplete. Retry to load the saved versions for this prompt.");
    const remembered=readGraderAttachment("prompt:"+approved.id)?.mapped;
    for (const [index,row] of quickGradingRows(options).entries()) {
      const defaults=quickDefaults(options,row,plan.designed);
      const existing=plan.measures.get(row.metric);
      if(existing){
        if(existing.restoreGeneratedIntroduction){
          existing.taskIntroduction=row.generated?.taskIntroduction;
          delete existing.restoreGeneratedIntroduction;
        }
        if(existing.restoreCheckpoints){
          existing.checkpointText=row.generated?.checkpoints?.join("\n") ?? "";
          delete existing.restoreCheckpoints;
        }
        if(row.referenceRequired)existing.evidence="reference";
        if(existing.restoreGeneratedCriteria){existing.criteria=row.generated?.criteria ?? "";delete existing.restoreGeneratedCriteria;}
        continue;
      }
      const saved=options.measures.length && !row.reason && remembered?.has(index)
        ? remembered.get(index) : undefined;

      const recovered=saved===undefined && row.generated ? restoredRubric(approved.id,index) : undefined;
      plan.measures.set(row.metric,{
        choice:recovered?"rubric":saved===undefined?defaults.choice:saved===null?"skip":"saved:"+saved,
        binary:recovered ? recovered.binary : row.generated?.scoreScale==="binary",
        checkpointText:recovered ? (recovered.checkpoints==="proposed"?row.generated?.checkpoints?.join("\n"):recovered.checkpoints==="custom"?"":undefined) : row.generated?.checkpoints?.join("\n"),
        judgeId:recovered?.judge ?? defaults.judgeId,judgeEdited:!!recovered && recovered.judgeEdited!==false,threshold:recovered ? String(recovered.cutoff ?? "") : String(row.generated?.threshold ?? 1),
        taskIntroduction:recovered?.customIntroduction ? "" : row.generated?.taskIntroduction,
        criteria:recovered?.customText ? "" : row.generated?.criteria || "",
        evidence:row.referenceRequired?"reference":recovered?.evidence ?? (row.generated?.requiredEvidence?.includes("reference") ? "reference":"task-answer"),edited:!!recovered || saved!==undefined
      });
    }
    // Explicit catalogue attachments use the same evidence, readiness and persistence checks.
    plan.options=options.catalogueOnly?.length?{...options,available:[...options.available,...options.catalogueOnly]}:options;
    refreshQuickDefaults(plan);plan.error="";plan.recovery="retry";
  } catch (error) {
    if(!current()) return;
    const reason=errorText(error);
    const missing=staleDesktopMethod(error) || reason.startsWith("This action is unavailable in the running version of DASH.");
    plan.recovery=missing?"restart":"retry";
    plan.error=missing?"Restart DASH to choose graders.":reason;
  }
}
function quickGradePlan() {return workflows.quick.repeat ? undefined : quickGradingPlans.get(workflows.quick.approved?.id || "");}

function quickNeedsReference(g:UiGrader,options:UiGraderOptions){return needsGraderReference(g) && !(inspectionDecisionRule(g) && options.sourcedInspection);}
function quickKeyUsers(plan:UiQuickPlan){
  const options=plan.options,facts=new Set<string>(),inspection:UiGrader[]=[],sourced:UiGrader[]=[];
  if(options){
    const saved=new Set(plan.saved);
    for(const row of options.measures){
      const editor=plan.measures.get(row.metric);
      if(editor?.choice==="rubric" && editor.evidence==="reference")facts.add(row.metric);
      if(editor?.choice.startsWith("saved:"))saved.add(editor.choice.slice(6));
    }
    for(const g of [...options.automatic,...options.available.filter(g=>saved.has(g.id))]){
      if(inspectionDecisionRule(g)){
        const group=options.sourcedInspection?sourced:inspection;
        if(!group.some(old=>old.id===g.id))group.push(g);
      }else if(quickNeedsReference(g,options))facts.add(g.name);
    }
  }
  return {facts:[...facts],inspection,sourced};
}
function quickReferenceChecks(plan:UiQuickPlan){
  const users=quickKeyUsers(plan);
  return [...users.facts,...users.inspection.map(g=>g.name)];
}
function validQuickPanelKey(raw:string,vocabulary:UiQuickOptions["panelVocabulary"]) {
  if(!vocabulary || !guidedKeyAvailable(raw))return false;
  const record=keyRecord(raw),findings=record.findings,hidden=record.unassessable_zones;
  if(Object.keys(record).length!==2 || !Array.isArray(findings) || !Array.isArray(hidden) ||
    !hidden.every(zone=>typeof zone==="string" && vocabulary.zones.includes(zone)) || new Set(hidden).size!==hidden.length)return false;
  const pairs=new Set<string>();
  for(const item of findings){
    if(!isRecord(item) || Object.keys(item).length!==2 || typeof item.zone!=="string" || !vocabulary.zones.includes(item.zone) ||
      hidden.includes(item.zone) || typeof item.defect!=="string" || !vocabulary.defects.includes(item.defect))return false;
    const pair=item.zone+" "+item.defect;
    if(pairs.has(pair))return false;
    pairs.add(pair);
  }
  return true;
}
function hasQuickKey(plan:UiQuickPlan,g:UiGrader){
  if(automotivePanelRule(g))return validQuickPanelKey(plan.expectedAnswer,plan.options?.panelVocabulary);
  return !!(inspectionDecisionRule(g)?plan.inspectionDraft:plan.expectedAnswer)?.trim();
}
interface SampleAnswerReview {
  plan?:UiQuickPlan;
  host?:HTMLElement;
  requestId:string;
  pending:boolean;
  reply?:UiAnswerKeyProposal;
  message?:string;
}
let sampleAnswerReview:SampleAnswerReview|undefined;

function clearSampleAnswerReview() {
  const current=sampleAnswerReview;
  sampleAnswerReview=undefined;
  if(current?.pending)void api.cancelDesign(current.requestId).catch(()=>{});
}

function sampleAnswerControls(current:SampleAnswerReview|undefined) {
  const proposal=current?.reply;
  const review=proposal?.status==="draft"?
    '<div class="sample-answer-review"><label for="qc-sample-answer">Review the AI draft</label>'+
    '<small>'+esc(proposal.model)+' · Answer drafter v'+esc(proposal.agentVersion)+'</small>'+
    '<textarea id="qc-sample-answer" rows="4" maxlength="12000">'+esc(proposal.answer)+'</textarea>'+
    '<details><summary>Check the source excerpts</summary><ul>'+proposal.quotes.map(quote=>'<li>'+esc(quote)+'</li>').join("")+'</ul></details>'+
    '<div class="sample-answer-actions"><button type="button" class="quiet" data-use-sample-answer '+(proposal.answer.trim()?'':'disabled')+'>Use reviewed answer</button>'+
    '<button type="button" class="link" data-dismiss-sample-answer>Discard suggestion</button></div></div>':'';
  return '<div data-sample-answer-status role="status">'+esc(current?.pending?'Drafting from the original case record on this device…':
      proposal?.status==="missing"?proposal.missing:current?.message ?? '')+'</div>'+
    (current?.pending?'<button type="button" class="link" data-dismiss-sample-answer>Cancel draft</button>':review);
}

function quickPanelGrader(plan:UiQuickPlan){
  const options=plan.options;
  if(!options)return;
  const selected=new Set(plan.saved);
  for(const editor of plan.measures.values())if(editor.choice.startsWith("saved:"))selected.add(editor.choice.slice(6));
  return [...options.automatic,...options.available.filter(g=>selected.has(g.id))].find(automotivePanelRule);
}
function sampleAnswerReason(plan:UiQuickPlan){
  const {facts,inspection,sourced}=quickKeyUsers(plan);
  if(quickPanelGrader(plan))return "Verify the zones against the source images below. The answer drafter reads text only.";
  if(!facts.length){
    if(inspection.length)return "Verify the inspection measurements and disposition in the fields below.";
    if(sourced.length)return "This example already supplies verified inspection facts.";
    return "The selected graders score the task and response directly. To use an answer key, choose a grader that requires a reference.";
  }
  if(workflows.quick.visualEvidence?.length)return "Verify the answer against the source frames. The answer drafter reads text only.";
  if(typeof api.draftCaseAnswer!=="function")return "Restart the updated DASH app to generate a draft, or enter your verified answer below.";
  return "";
}
function answerKeyAction(reason:string,id:string,pending=false){
  return '<button type="button" class="quiet" data-draft-sample-answer'+(reason?' disabled aria-describedby="'+id+'"':' aria-disabled="'+pending+'"')+'><span aria-hidden="true">✦</span> Generate answer key</button>';
}

function additionalKeyAction(target:"review"|"sample",grader:UiGrader,run?:UiRunDetail,caseId?:string){
  const promptId=run?.manifest.approvedPrompt?.id ?? run?.manifest.approvedPromptId;
  const reason=automotivePanelRule(grader) || run?.manifest.visualEvidence?.some(item=>item.caseId===caseId)?
    "Verify the key against the source frames. The answer drafter reads text only.":
    referenceFieldFor(grader) || inspectionDecisionRule(grader)?"Verify the individual fields against the case record.":
    target==="sample"?"Enter the verified answer from your case record. This standalone output test has no approved source prompt.":
    run?.manifest.mode!=="quick"?"Use the verified reference for this dataset row, or enter case-specific facts for this review.":
    !promptId || caseId!=="prompt"?"This saved case has no approved source prompt for the answer drafter.":
    run.manifest.approvedPrompt?.gdpvalSource?"This task uses the published GDPval rubric.":
    typeof api.draftCaseAnswer!=="function"?"Restart the updated DASH app to generate a draft, or enter your verified answer.":"";
  const id="case-key-reason-"+target;
  return '<div data-key-generator="'+target+'"'+(!reason?' data-approved="'+esc(promptId)+'"':'')+'>'+
    answerKeyAction(reason,id)+(reason?'<small id="'+id+'">'+esc(reason)+'</small>':'<div data-generated-key-review></div>')+'</div>';
}
async function savedKeyAction(host:HTMLElement,button:HTMLButtonElement){
  const id=host.dataset.approved;
  const editor=host.closest("form")?.querySelector<HTMLTextAreaElement>('[name="reviewReference"]');
  const controls=host.querySelector<HTMLElement>("[data-generated-key-review]");
  if(!id || !editor || !controls || button.disabled)return;
  const trigger=requireElement("[data-draft-sample-answer]",HTMLButtonElement,host);
  const renderReview=()=>{
    const active=sampleAnswerReview?.host===host?sampleAnswerReview:undefined;
    controls.innerHTML=sampleAnswerControls(active);
    trigger.setAttribute("aria-disabled",String(!!active?.pending));
  };
  if(button.hasAttribute("data-draft-sample-answer")){
    if(sampleAnswerReview?.host===host && sampleAnswerReview.pending)return;
    clearSampleAnswerReview();
    const review:SampleAnswerReview={host,requestId:crypto.randomUUID(),pending:true};
    sampleAnswerReview=review;renderReview();
    await readSampleAnswer(id,review);
    if(!host.isConnected || sampleAnswerReview!==review)return;
    renderReview();
    if(document.activeElement===trigger)controls.querySelector<HTMLElement>("#qc-sample-answer")?.focus({preventScroll:true});
    return;
  }
  const review=sampleAnswerReview;
  if(review?.host!==host)return;
  if(button.hasAttribute("data-dismiss-sample-answer")){
    clearSampleAnswerReview();renderReview();trigger.focus();return;
  }
  const answer=controls.querySelector<HTMLTextAreaElement>("#qc-sample-answer")?.value.trim();
  if(review.reply?.status!=="draft" || !answer)return;
  clearSampleAnswerReview();renderReview();
  editor.value=answer;editor.dispatchEvent(new Event("input",{bubbles:true}));editor.focus();
}
document.addEventListener("input",e=>{
  const field=e.target;
  if(!(field instanceof HTMLTextAreaElement))return;
  const host=sampleAnswerReview?.host;
  if(!host?.isConnected)return;
  if(field.id==="qc-sample-answer" && host.contains(field)){
    const accept=host.querySelector<HTMLButtonElement>("[data-use-sample-answer]");
    if(accept)accept.disabled=!field.value.trim();
  }else if(field.name==="reviewReference" && host.closest("form")===field.form){
    clearSampleAnswerReview();
    host.querySelector("[data-generated-key-review]")?.replaceChildren();
    host.querySelector("[data-draft-sample-answer]")?.setAttribute("aria-disabled","false");
  }
});
function paintSampleAnswerControls(plan:UiQuickPlan,focus?:string) {
  const controls=document.querySelector<HTMLElement>("[data-sample-answer-controls]");
  if(!controls || quickGradePlan()!==plan)return;
  controls.innerHTML=sampleAnswerControls(sampleAnswerReview?.plan===plan?sampleAnswerReview:undefined);
  document.querySelector("[data-draft-sample-answer]")?.setAttribute("aria-disabled",String(!!sampleAnswerReview?.pending));
  updateQuickGradingControls();
  if(focus)document.querySelector<HTMLElement>(focus)?.focus({preventScroll:true});
}

async function readSampleAnswer(id:string,review:SampleAnswerReview){
  try {review.reply=await api.draftCaseAnswer(id,review.requestId);}
  catch(error){review.message=errorText(error);}
  finally {review.pending=false;}
}
async function requestSampleAnswer(plan:UiQuickPlan) {
  const id=workflows.quick.approved?.id;
  if(!id || sampleAnswerReason(plan) || sampleAnswerReview?.pending)return;
  const stillHere=currentVisit();
  const review:SampleAnswerReview={requestId:crypto.randomUUID(),plan,pending:true};
  sampleAnswerReview=review;
  paintSampleAnswerControls(plan,"[data-draft-sample-answer]");
  await readSampleAnswer(id,review);
  if(sampleAnswerReview!==review || !stillHere() || quickGradePlan()!==plan || workflows.quick.approved?.id!==id || sampleAnswerReason(plan))return;
  const focus=document.activeElement?.matches("[data-draft-sample-answer],[data-dismiss-sample-answer]") ?
    (review.reply?.status==="draft"?"#qc-sample-answer":"[data-draft-sample-answer]"):undefined;
  paintSampleAnswerControls(plan,focus);
}

function quickCaseKeyShape(plan:UiQuickPlan){
  const {facts,inspection,sourced}=quickKeyUsers(plan);
  return JSON.stringify([facts,inspection.map(g=>g.id),sourced.map(g=>g.id),quickPanelGrader(plan)?.id,sampleAnswerReason(plan),panelEditBasis()]);
}
function quickCaseKeyPanel(plan:UiQuickPlan){
  const {facts,inspection,sourced}=quickKeyUsers(plan),signature=quickCaseKeyShape(plan);
  const automotive=quickPanelGrader(plan),reason=sampleAnswerReason(plan);
  const users=(names:string[])=>'<small>Used by '+esc(names.join(" · "))+'</small>';
  return '<section class="qc-expected" data-qc-expected data-key-shape="'+esc(signature)+'"><div class="sample-answer-heading"><h3>Answer key for this case</h3>'+
    answerKeyAction(reason,"qc-answer-key-reason",sampleAnswerReview?.plan===plan && sampleAnswerReview.pending)+'</div>'+
    (reason?'<p id="qc-answer-key-reason" class="wf-hint">'+esc(reason)+'</p>':'')+
    (facts.length || inspection.length?'<p>Only graders receive this private key.</p>':'')+
    (sourced.length?'<p>Inspection facts already supplied by the verified Manufacturing sample.</p>'+users(sourced.map(g=>g.name)):'')+
    '<div '+(facts.length?'':'hidden')+'>'+ (automotive?users(facts)+inventoryEditor("quick",plan.expectedAnswer,true,plan):
      '<label for="qc-expected-answer">What should a correct answer say?</label>'+users(facts)+
      '<textarea id="qc-expected-answer" rows="3" maxlength="12000" placeholder="Write the verified answer in your own words." '+(facts.length?'required':'disabled')+'>'+esc(plan.expectedAnswer)+'</textarea>')+
    (!reason?'<div data-sample-answer-controls>'+sampleAnswerControls(sampleAnswerReview?.plan===plan?sampleAnswerReview:undefined)+'</div>':'')+'</div>'+
    (inspection.length?'<h4>Verified inspection facts</h4>'+users(inspection.map(g=>g.name))+guidedKey("quick",inspection,plan.inspectionDraft ?? "",true):'')+'</section>';
}
interface ScoreSetupCheck {label:string;correction?:string}
function renderScoreLanes(mode:UiMode,checks:ScoreSetupCheck[]) {
  const lanes=modelSelections[mode].lanes;
  const visible=mode==="quick" && !singleQuickAgent() ? lanes : (lanes.some(Boolean)?lanes.filter(Boolean):[null]);
  const names=visible.map((id,i)=>rosterModels().find(model=>model.id===id)?.model || "Lane "+(i+1)+" · choose a model");
  const rows=checks.map(row=>[esc(row.label),...visible.map(id=>esc(row.correction || (id?"Can score":"Choose a model")))]);
  return '<section class="qc-score-preview"><h3>Verdict coverage</h3>'+
    (rows.length?table(["Quality check",...names],rows):'<p>Choose a quality grader to compare answers. Response diagnostics alone cannot pick a winner.</p>')+'</section>';
}
function quickScoreChecks(plan:UiQuickPlan):ScoreSetupCheck[] {
  const options=plan.options;
  if (!options) return [];
  const assigned=new Set<string>(), checks:ScoreSetupCheck[]=[];
  for (const row of quickGradingRows(options)) {
    const choice=plan.measures.get(row.metric);
    const saved=options.available.find(g=>choice?.choice==="saved:"+g.id);
    if(saved)assigned.add(saved.id);
    const correction=row.reason || (!choice || choice.choice==="skip" ? "Choose a grader" :
      saved ? (measureReferenceIssue(row,saved) || savedJudgeIssue("quick",options,saved) || options.setupIssues?.[saved.id] || (options.diagnosticIds?.includes(saved.id)?"Choose a quality grader":"") || (quickNeedsReference(saved,options) && !hasQuickKey(plan,saved)?automotivePanelRule(saved)?"Enter a valid private panel inventory":"Add expected answer":"")) :
      choice.choice!=="rubric" ? "Choose an available grader" :
      judgeOverlap("quick",options.modelCandidateConflicts,choice.judgeId) || (!options.judges.some(j=>j.id===choice.judgeId) ? "Choose an independent judge" :
      choice.taskIntroduction!==undefined && !choice.taskIntroduction.trim() ? "Enter the judge task introduction" :
      choice.checkpointText!==undefined && checkpointIssue(checkpointLines(choice.checkpointText)) ? checkpointIssue(checkpointLines(choice.checkpointText)) :
      !choice.criteria.trim() ? "Enter the rubric" :
      !(Number(choice.threshold)>0 && Number(choice.threshold)<=1) ? "Enter a pass threshold" :
      choice.evidence==="reference" && !plan.expectedAnswer.trim() ? "Add expected answer" : ""));
    if (!options.measures.length && choice?.choice==="skip") continue;
    checks.push({label:row.metric,...(correction && {correction})});
  }
  for (const g of [...options.automatic,...options.available.filter(g=>plan.saved.has(g.id))]) {
    if(assigned.has(g.id) || options.diagnosticIds?.includes(g.id))continue;
    assigned.add(g.id);
    const correction=savedJudgeIssue("quick",options,g) || options.setupIssues?.[g.id] || (quickNeedsReference(g,options) && !hasQuickKey(plan,g)?automotivePanelRule(g)?"Enter a valid private panel inventory":"Add expected answer":"");
    checks.push({label:g.name,...(correction && {correction})});
  }
  return checks;
}
function quickCoverageIssue(plan:UiQuickPlan) {
  const checks=quickScoreChecks(plan),missing=checks.find(check=>check.correction);
  if(missing)return missing.label+" · "+missing.correction+".";
  if(!checks.length)return "Choose a quality grader for the comparison.";
  return "";
}
function quickScoreReadiness(plan:UiQuickPlan) {
  const gap=quickCoverageIssue(plan);
  return renderScoreLanes("quick",quickScoreChecks(plan))+(gap?'<label class="choice"><input type="checkbox" data-qc-inspect '+(plan.inspectionOnly?'checked':'')+'>Inspect answers without a quality verdict</label>':'');
}
function quickLaunchLabel() {
  if(workflows.quick.repeat)return "Run comparison again";
  const plan=quickGradePlan();
  return plan?.inspectionOnly && (workflows.quick.approved?.gdpvalSource || quickCoverageIssue(plan))?"Run answer inspection":"Run evaluation";
}
function quickGradePayload(plan?:UiQuickPlan):Pick<UiStartRun,"caseJudgeId"|"inspectionOnly"|"graderIds"|"measureGraders"|"outcomeRubric"|"expectedAnswer"|"caseAnswerKey"> {
  if (!plan?.options) return {graderIds:[]};
  const ids=new Set(plan.saved);
  if(workflows.quick.approved?.gdpvalSource)return {graderIds:[...ids],...(plan.inspectionOnly?{inspectionOnly:true}:{caseJudgeId:datasetCaseJudge(workflows.quick)})};
  const users=quickKeyUsers(plan),facts=users.facts.length && plan.expectedAnswer.trim(),inspection=users.inspection.length && plan.inspectionDraft?.trim();
  const evidence={...(facts || inspection?{caseAnswerKey:{...(facts && {facts}),...(inspection && {inspection})}}:{}),...(plan.inspectionOnly && quickCoverageIssue(plan) && {inspectionOnly:true as const})};
  if (!plan.options.measures.length) {
    const legacy=plan.measures.get("Combined outcome rubric");
    return {graderIds:[...ids],...evidence,...(legacy?.choice==="rubric" && {outcomeRubric:{type:"opik",
      judgeId:legacy.judgeId,...(legacy.taskIntroduction!==undefined && {taskIntroduction:legacy.taskIntroduction.trim()}),criteria:legacy.criteria.trim(),threshold:Number(legacy.threshold)}})};
  }
  const measureGraders=plan.options.measures.map(({metric}):UiMeasureAssignment=>{
    const editor=plan.measures.get(metric);
    if (editor?.choice==="rubric") return {metric,kind:"rubric",judgeId:editor.judgeId,
      ...(editor.taskIntroduction!==undefined && {taskIntroduction:editor.taskIntroduction.trim()}),
      criteria:editor.criteria.trim(),threshold:Number(editor.threshold),...(editor.binary && {scoreScale:"binary" as const}),...(editor.checkpointText!==undefined && {checkpoints:checkpointLines(editor.checkpointText)}),evidence:editor.evidence};
    if (editor?.choice.startsWith("saved:")) {
      const graderId=editor.choice.slice(6);
      ids.add(graderId); // Also include mapped hosted graders in the existing destination consent.
      return {metric,kind:"saved",graderId};
    }
    return {metric,kind:"skip"};
  });
  return {graderIds:[...ids],measureGraders,...evidence};
}
function quickGraderCount(payload:ReturnType<typeof quickGradePayload>) {
  return payload.graderIds.length+(payload.measureGraders?.filter(r=>r.kind==="rubric").length ?? 0)+Number(!!payload.outcomeRubric);
}
function quickGradingProblem(plan?:UiQuickPlan):SetupProblem|null {
  if (!plan?.options || plan.error) return graderProblem(plan?.error || "Loading grader options.");
  if(sampleAnswerReview?.plan===plan && sampleAnswerReview.reply?.status==="draft" && !sampleAnswerReason(plan))
    return graderProblem("Review the suggested answer and choose Use reviewed answer or Discard suggestion.","#qc-sample-answer","Review proposed answer");
  if(plan.options.scoringVersion!==1)return graderProblem("Quit and reopen DASH to verify scoring readiness before running.");
  const {graderIds,measureGraders=[],outcomeRubric}=quickGradePayload(plan);
  if(outcomeRubric || measureGraders.some(row=>row.kind==="rubric")){
    const upgrade=judgeInstructionsUpgrade();if(upgrade)return graderProblem(upgrade);
  }
  const unavailable=[...plan.options.automatic.map(g=>g.id),...graderIds].map(id=>plan.options?.setupIssues?.[id]).find(Boolean);
  if(unavailable)return graderProblem(unavailable);
  for(const g of [...plan.options.automatic,...plan.options.available.filter(grader=>graderIds.includes(grader.id))]){
    const issue=savedJudgeIssue("quick",plan.options,g);
    if(issue)return graderProblem(g.name+" · "+issue);
  }
  if (graderIds.some(id=>!plan.options?.available.some(g=>g.id===id))) return graderProblem("A selected grader version is unavailable. Refresh grading options or change the selection.");
  if (quickReferenceChecks(plan).length) {
    if (plan.options.expectedAnswerVersion!==1) return graderProblem("Quit and reopen DASH to supply an expected answer before running this grader.");
    if(plan.options.caseAnswerKeyVersion!==1)return graderProblem("Restart the updated DASH app to use the case answer key.");
    const users=quickKeyUsers(plan);
    const panel=[...plan.options.automatic,...plan.options.available.filter(g=>graderIds.includes(g.id))].find(automotivePanelRule);
    if(panel && !hasQuickKey(plan,panel))return graderProblem("Verify the visible defects and obscured zones for "+panel.name+".","[data-panel-inventory]","Review panel inventory");
    if(users.facts.length && !plan.expectedAnswer.trim())return graderProblem("Enter the verified answer in your own words under Answer key for this case.","#qc-expected-answer","Edit answer key");
    if(users.inspection.length && !plan.inspectionDraft?.trim())return graderProblem("Complete the verified inspection facts for this case.","#qc-inspection-key","Edit inspection facts");
  }
  const mapped=new Set<string>();
  const assignments = outcomeRubric ? [{...outcomeRubric,metric:"Combined outcome rubric",kind:"rubric" as const}] : measureGraders;
  for (const row of assignments) {
    if (row.kind==="saved") {
      if (mapped.has(row.graderId)) return graderProblem("Assign a different grader to each measure to get independent scores.");
      mapped.add(row.graderId);
    } else if (row.kind==="rubric") {
      const index=quickGradingRows(plan.options).findIndex(item=>item.metric===row.metric);
      const field=(name:string)=>'[data-qc-measure="'+index+'"] [data-qc-field="'+name+'"]';
      const conflict=judgeOverlap("quick",plan.options.modelCandidateConflicts,row.judgeId);
      if(conflict)return graderProblem(row.metric+" · "+conflict,field("judgeId"),"Choose judge");
      if (!plan.options.judges.some(j=>j.id===row.judgeId)) return graderProblem("Choose a connected judge for "+row.metric+".",field("judgeId"),"Choose judge");
      if (row.taskIntroduction==="") return graderProblem("Enter the judge task introduction for "+row.metric+".",field("taskIntroduction"),"Edit judge instructions");
      if ("checkpoints" in row && row.checkpoints){
        const issue=checkpointIssue(row.checkpoints);
        if(issue)return graderProblem(row.metric+" · "+issue,field("checkpointText"),"Edit checkpoints");
      }
      if (!row.criteria) return graderProblem("Enter the scoring rubric for "+row.metric+".",field("criteria"),"Edit rubric");
      if (!(row.threshold>0 && row.threshold<=1)) return graderProblem("Set a pass threshold above 0 and at most 1 for "+row.metric+".",field("threshold"),"Edit threshold");
    }
  }
  if(quickGraderCount({graderIds,measureGraders,outcomeRubric})>8)return graderProblem("Choose up to eight distinct graders.");
  if(plan.inspectionOnly)return null;
  if(workflows.quick.approved?.gdpvalSource){
    const judge=datasetCaseJudge(workflows.quick);
    const issue=judge && localChatJudges().some(m=>m.loaded && m.id===judge)?judgeOverlap("quick",plan.options.modelCandidateConflicts,judge):
      "Choose an independent local judge for the GDPval text rubric or inspect the answers without a quality verdict.";
    return issue?graderProblem(issue,'[name="caseJudgeId"]',"Choose judge"):null;
  }
  const coverage=quickCoverageIssue(plan);
  return coverage?graderProblem(coverage):null;
}
function quickGradeIssue(plan?:UiQuickPlan) {return quickGradingProblem(plan)?.message ?? "";}
function quickGradeSummary() {
  const plan=quickGradePlan(),issue=quickGradeIssue(plan);
  if (!plan?.options || issue) return {workload:issue,coverage:""};
  const {measureGraders=[],graderIds,outcomeRubric}=quickGradePayload(plan);
  const options=plan.options;
  if(workflows.quick.approved?.gdpvalSource)return {workload:plan.inspectionOnly?"Answers will be available for inspection.":"The local judge scores the written response against the selected source criteria.",coverage:plan.inspectionOnly?"Answer inspection":"GDPval text rubric"};
  const selected=options.available.filter(g=>graderIds.includes(g.id));
  const available=(g:UiGrader)=>(!quickNeedsReference(g,options) || hasQuickKey(plan,g)) && (!g.requiredEvidence?.includes("trajectory") || hasAgentTraceLanes("quick"));
  const runsModel=(g:UiGrader)=>["judge","opik","decision","opik-metric"].includes(g.type);
  const runnable=(r:UiMeasureAssignment)=>r.kind==="rubric" ? (r.evidence==="task-answer" || !!plan.expectedAnswer.trim()) :
    r.kind==="saved" && selected.some(g=>g.id===r.graderId && available(g));
  const judgeRubrics=measureGraders.filter(r=>r.kind==="rubric" && runnable(r));
  const uniqueChecks=new Map([...selected,...plan.options.automatic].map(g=>[g.id,g]));
  const checks=[...uniqueChecks.values()].filter(available);
  const modelGrades=judgeRubrics.length+Number(!!outcomeRubric)+checks.filter(runsModel).length;
  const checkpointItems=[...judgeRubrics.flatMap(r=>r.kind==="rubric"?r.checkpoints ?? []:[]),...checks.flatMap(g=>g.checkpoints ?? [])].length;
  const rules=checks.filter(g=>!runsModel(g)).length;
  const count=measureGraders.filter(runnable).length;
  const answers=singleQuickAgent()?1:2;
  const workload=(measureGraders.length?count+" of "+measureGraders.length+" measures ready · ":"")+
    answers+(answers===1?" answer × ":" answers × ")+modelGrades+" model "+(modelGrades===1?"grader":"graders")+" = "+(modelGrades*answers)+" grader assessments"+
    (checkpointItems?" · "+(checkpointItems*answers)+" individual checkpoint evaluations":"")+(rules?" · "+(rules*answers)+" deterministic checks":"");
  const coverage=measureGraders.length ? (count===measureGraders.length ? count : count+" / "+measureGraders.length)+" "+(measureGraders.length===1?"measure":"measures")+" covered" : "";
  return {workload,coverage};
}
function quickSetupCounts(coverage:string) {
  if(workflows.quick.repeat?.pins)coverage=workflows.quick.repeat.pins.graders.length+" pinned grader versions";
  const count=selectedModels().length;
  return [count+" "+(selectedAgentLanes("quick").length?(count===1?"agent":"candidates"):(count===1?"model":"models"))+" selected",coverage].filter(Boolean).join(" · ");
}
function quickMeasureRow(row:UiQuickMeasure,index:number,plan:UiQuickPlan,options:UiQuickOptions) {
  const editor=plan.measures.get(row.metric);
  if (!editor) return "";
  const legacy=!options.measures.length;
  const criterion=row.criterion ? '<span class="qc-condition">Pass condition · '+esc(row.criterion)+'</span>' : "";
  const selected=options.available.find(g=>editor.choice==="saved:"+g.id);
  const blocked=(!row.criterion && !legacy) || !!row.reason;
  const policyLabel=blocked || editor.choice==="skip" ? "Unscored" : selected ? selected.name+" · v"+selected.version :
    editor.choice==="rubric" ? "Opik G-Eval · "+(editor.evidence==="reference" ? "Uses expected answer" : "Run rubric") : "Grader unavailable";
  const head='<div class="qc-measure" data-qc-measure="'+index+'"><details class="qc-assignment"><summary><span><strong>'+esc(row.metric)+
    '</strong><small>'+esc(policyLabel)+'</small>'+criterion+'</span></summary><div class="qc-assignment-body">';
  const action=blocked ? "" : editor.choice!=="skip" ? graderSelectionButton("data-qc-toggle",String(index),"Remove","grader for "+row.metric+" from this comparison") :
    graderSelectionButton("data-qc-toggle",String(index),editor.removedChoice?"Restore":"Choose","grader for "+row.metric);
  const end='</div></details>'+action+'</div>';
  if (blocked) return head+'<small>'+esc(row.reason || "This measure has no approved pass condition.")+'</small>'+end;
  const current=editor.choice;
  const unavailable=current.startsWith("saved:") && !selected;
  const choices=options.available.filter(g=>current==="saved:"+g.id || ((!g.presetId || row.canMapRequestedItems) &&
    (plan.saved.has(g.id) || !options.catalogueOnly?.some(other=>other.id===g.id))));
  const select=formField("Grader",'<select data-qc-field="choice">'+
    (row.generated?opt("rubric",legacy?"Opik G-Eval combined rubric":"Opik G-Eval for this measure",current):"")+
    opt("skip","Leave unscored",current)+
    (!legacy && choices.length?'<optgroup label="Saved grader versions">'+choices.map(g=>gradingOption("saved:"+g.id,g.name+" · v"+g.version,current,measureReferenceIssue(row,g) || savedJudgeIssue("quick",options,g) || options.setupIssues?.[g.id] || "")).join("")+'</optgroup>':"")+
    (unavailable?opt(current,"Unavailable grader version",current):"")+'</select>');
  let policy="";
  if (current==="rubric" && row.generated) {
    const judge=options.judges.find(j=>j.id===editor.judgeId);
    const pointsCount=editor.checkpointText===undefined?0:checkpointLines(editor.checkpointText).length;
    policy='<small data-qc-policy-status>'+esc(judge?judge.model:"Choose a judge")+' · pass threshold '+esc(editor.threshold)+(pointsCount?' · '+pointsCount+' equal-credit checkpoints':'')+'</small>'+
      '<details class="qc-rubric-options"><summary>Edit rubric and judge</summary>'+
      (row.generated.taskIntroduction!==undefined?judgeIntroductionControl('data-qc-field="taskIntroduction"',editor.taskIntroduction):'')+
      formField("Evaluation criteria and scoring anchors",'<textarea data-qc-field="criteria" maxlength="6000">'+esc(editor.criteria)+'</textarea>')+
      '<div class="qc-judge-fields">'+formField("Judge model",'<select data-qc-field="judgeId">'+opt("","Load Gemma or choose another local judge",editor.judgeId)+options.judges.map(j=>gradingOption(j.id,j.model+" · "+j.provider,editor.judgeId,judgeOverlap("quick",options.modelCandidateConflicts,j.id))).join("")+'</select>')+
      (legacy?"":formField("Scoring scale",'<select data-qc-field="scale">'+opt("anchored","Rubric anchors · partial credit",editor.binary?"binary":editor.checkpointText===undefined?"anchored":"checkpoints")+opt("checkpoints","Equal-credit checkpoints",editor.checkpointText===undefined?"":"checkpoints")+opt("binary","Pass or fail only",editor.binary?"binary":"")+'</select>'))+
      formField("Pass threshold (0–1)",'<input data-qc-field="threshold" type="number" min="0" max="1" step="any" value="'+esc(editor.threshold)+'">')+
      (legacy?"":formField("Evidence",'<select data-qc-field="evidence" '+(row.referenceRequired?'disabled':'')+'>'+
        (row.referenceRequired?'':opt("task-answer","Task and candidate answer",editor.evidence))+opt("reference","Expected answer or verified facts",editor.evidence)+'</select>'))+'</div>'+
      (editor.checkpointText===undefined?"":checkpointField('data-qc-field="checkpointText"',editor.checkpointText))+
      (row.referenceRequired?'<small>The approved success criterion requires a separate reference.</small>':'')+judgeEvidenceHelp+'</details>';
  } else if (selected) {
    policy='<small>'+esc(selected.name)+' v'+esc(selected.version)+' · pass threshold '+esc(selected.threshold)+'</small>'+
      '<details class="qc-rubric-options"><summary>View grader rule</summary>'+(selected.taskIntroduction?'<p>Judge task introduction · '+esc(selected.taskIntroduction)+'</p>':'')+'<p class="qc-rubric-preview">'+esc(selected.criteria)+'</p>'+checkpointList(selected.checkpoints)+'</details>';
    if (quickNeedsReference(selected,options)) policy+='<small>Uses the expected answer supplied for this comparison.</small>';
  }
  if (current==="rubric" && row.generated?.taskIntroduction && !editor.taskIntroduction?.trim()) policy+=
    '<p>Re-enter your custom judge task or restore the proposed introduction.</p>'+
    '<button type="button" data-restore-quick-introduction="'+index+'">Use proposed introduction</button>';
  if (current==="rubric" && !editor.criteria && row.generated) policy+=
    '<p>Custom rubric text stays in the editing session. Re-enter the rubric or restore the proposed wording before running.</p>'+
    '<button type="button" data-restore-quick-rubric="'+index+'">Use proposed rubric</button>';
  return head+select+policy+end;
}
function quickSelectedVersions(plan:UiQuickPlan) {
  const mapped=new Map<string,string>();
  for (const [metric,editor] of plan.measures) if(editor.choice.startsWith("saved:")) mapped.set(editor.choice.slice(6),metric);
  return selectedRunGraders("quick","prompt:"+workflows.quick.approved?.id,[...plan.saved,...mapped.keys()],mapped);
}
function graderNotice(problem:SetupProblem|null) {
  return '<button type="button" class="setup-recovery" data-fix-grader'+(problem?.field && problem.field!=="#qc-grading"?'':' hidden')+'>'+esc(problem?.action ?? "Review grader")+' →</button>';
}
function refreshGraderNotice(problem:SetupProblem|null) {
  const status=document.getElementById("qc-grade-status");
  if(status)status.classList.toggle("grader-blocked",!!problem);
  const button=document.querySelector<HTMLButtonElement>("[data-fix-grader]");
  if(button){
    button.hidden=!problem?.field || problem.field==="#qc-grading";
    button.textContent=(problem?.action ?? "Review grader")+" →";
  }
}
function quickGradePicker() {
  const plan=quickGradePlan(),options=plan?.options;
  const scope="prompt:"+workflows.quick.approved?.id;
  if(!plan || !options || plan.error)return runGraderPanel("quick",scope,plan?quickSelectedVersions(plan):selectedRunGraders("quick",scope,[]),
    plan?.error?quickGraderFailure(plan):'<p role="status">Loading grading options…</p>');
  if(workflows.quick.approved?.gdpvalSource){
    const controls='<h3 class="qc-line-label">GDPval text assessment</h3><label class="choice"><input type="checkbox" data-qc-inspect '+
      (plan.inspectionOnly?'checked':'')+'>Inspect answers without a quality verdict</label>'+
      '<div data-gdpval-judge>'+ (plan.inspectionOnly?'':caseJudgePicker(workflows.quick))+'</div><p id="qc-grade-status" class="'+(quickGradingProblem(plan)?'grader-blocked':'')+'">'+esc(quickGradeSummary().workload)+'</p>'+graderNotice(quickGradingProblem(plan));
    return runGraderPanel("quick",scope,quickSelectedVersions(plan),controls,options.automatic);
  }
  const expected=quickCaseKeyPanel(plan);
  const missing=[...plan.saved].some(id=>!options.available.some(g=>g.id===id));
  const controls='<h3 class="qc-line-label">Approved measures</h3>'+
    quickGradingRows(options).map((m,i)=>quickMeasureRow(m,i,plan,options)).join("")+
    (!options.measures.length?'<p>This prompt version has no individually paired measures and pass conditions. Any combined rubric produces one score per answer.</p>':"")+
    expected+'<div id="qc-score-readiness">'+quickScoreReadiness(plan)+'</div>'+
    (missing?'<button type="button" data-qc-unavailable>Remove unavailable additional graders</button>':"")+'<p id="qc-grade-status" class="'+(quickGradingProblem(plan)?'grader-blocked':'')+'">'+esc(quickGradeSummary().workload)+'</p>'+graderNotice(quickGradingProblem(plan));
  return runGraderPanel("quick",scope,quickSelectedVersions(plan),controls,options.automatic);
}
function updateQuickGradingControls() {
  refreshDraftHints();refreshScorecard("quick");
  const text=document.getElementById("qc-grade-status"),go=dashElement(".qc-launch .go-button",HTMLButtonElement);
  const summary=quickGradeSummary();
  if (text) text.textContent=summary.workload;
  const counts=document.getElementById("qc-setup-counts");
  if(counts)counts.textContent=quickSetupCounts(summary.coverage);
  const launchIssue=quickSetupProblem();
  refreshLaunchStatus(launchIssue,quickReadyLabel());
  refreshGraderNotice(quickGradingProblem(quickGradePlan()));
  if (go) {go.disabled=!!launchIssue;go.innerHTML=quickLaunchLabel()+' <b aria-hidden="true">❯</b>';}
  const plan=quickGradePlan(),attached=document.querySelector(".qc-attached");
  const sourceJudge=document.querySelector("[data-gdpval-judge]");
  if(sourceJudge && plan){
    const picker=sourceJudge.querySelector("select");
    if(plan.inspectionOnly)sourceJudge.replaceChildren();
    else if(picker)picker.innerHTML=caseJudgeOptions(workflows.quick);
    else sourceJudge.innerHTML=caseJudgePicker(workflows.quick);
  }
  if (attached && plan?.options) {
    const preview=document.getElementById("qc-score-readiness");
    if(preview){const focused=preview.contains(document.activeElement);preview.innerHTML=quickScoreReadiness(plan);if(focused)preview.querySelector<HTMLInputElement>("input")?.focus({preventScroll:true});}
    attached.innerHTML=quickSelectedVersions(plan);
    const section=document.querySelector<HTMLElement>("[data-qc-expected]");
    if(section){
      const shape=quickCaseKeyShape(plan);
      if(section.dataset.keyShape!==shape){
        if(sampleAnswerReview?.plan===plan)clearSampleAnswerReview();
        section.outerHTML=quickCaseKeyPanel(plan);
      }
    }
  }
}
function changeQuickGrader(plan:UiQuickPlan,editor:UiMeasureEditor,choice:string) {
  if (editor.choice.startsWith("saved:")) plan.saved.delete(editor.choice.slice(6));
  if (choice.startsWith("saved:")) plan.saved.delete(choice.slice(6));
  editor.choice=choice;
  editor.edited=true;
  delete editor.removedChoice;
}
document.addEventListener("click",async e=>{
  if (!(e.target instanceof Element)) return;
  const action=e.target.closest<HTMLButtonElement>("[data-draft-sample-answer],[data-use-sample-answer],[data-dismiss-sample-answer]");
  if(action){
    const host=action.closest<HTMLElement>("[data-key-generator]");
    if(host){await savedKeyAction(host,action);return;}
    const plan=quickGradePlan();
    if(!plan || sampleAnswerReason(plan))return;
    if(action.hasAttribute("data-draft-sample-answer")){
      await requestSampleAnswer(plan);return;
    }
    const pending=sampleAnswerReview;
    if(pending?.plan!==plan)return;
    if(action.hasAttribute("data-dismiss-sample-answer")){
      clearSampleAnswerReview();
      paintSampleAnswerControls(plan,"[data-draft-sample-answer]");return;
    }
    if(pending.reply?.status!=="draft" || !pending.reply.answer.trim())return;
    const field=requireElement("#qc-expected-answer",HTMLTextAreaElement);
    clearSampleAnswerReview();
    field.value=pending.reply.answer.trim();
    field.dispatchEvent(new Event("input",{bubbles:true}));
    paintSampleAnswerControls(plan,"#qc-expected-answer");return;
  }
  const restore=e.target.closest<HTMLElement>("[data-restore-quick-rubric],[data-restore-quick-introduction]");
  if (restore) {
    const plan=quickGradePlan(),row=plan?.options && quickGradingRows(plan.options)[Number(restore.dataset.restoreQuickRubric ?? restore.dataset.restoreQuickIntroduction)];
    const editor=row && plan?.measures.get(row.metric);
    if (row?.generated && editor) {
      if(restore.dataset.restoreQuickIntroduction!==undefined){editor.taskIntroduction=row.generated.taskIntroduction;delete editor.restoreGeneratedIntroduction;}
      else {editor.criteria=row.generated.criteria;delete editor.restoreGeneratedCriteria;}
      rememberQuickLineup();await render();
    }
    return;
  }
  const toggle=e.target.closest<HTMLButtonElement>("[data-qc-toggle]");
  if (toggle) {
    const plan=quickGradePlan(),index=Number(toggle.dataset.qcToggle);
    const row=plan?.options && quickGradingRows(plan.options)[index],editor=row && plan?.measures.get(row.metric);
    const host=toggle.closest<HTMLElement>("[data-qc-measure]");
    if (!plan?.options || !row || !editor || !host) return;
    if (editor.choice==="skip" && !editor.removedChoice) {
      requireElement(".qc-assignment",HTMLDetailsElement,host).open=true;
      requireElement("[data-qc-field=choice]",HTMLSelectElement,host).focus();return;
    }
    const previous=editor.choice;
    changeQuickGrader(plan,editor,editor.removedChoice ?? "skip");
    if (previous!=="skip") editor.removedChoice=previous;
    rememberQuickGraders(plan);rememberQuickLineup();
    host.outerHTML=quickMeasureRow(row,index,plan,plan.options);updateQuickGradingControls();refreshInlineGraderChoices("quick");
    document.querySelector<HTMLButtonElement>('[data-qc-toggle="'+index+'"]')?.focus({preventScroll:true});return;
  }
  if (e.target.closest("[data-qc-unavailable]")) {
    const plan=quickGradePlan();
    if (!plan?.options) return;
    for (const id of plan.saved) if (!plan.options.available.some(g=>g.id===id)) plan.saved.delete(id);
    rememberQuickGraders(plan);
    $("#qc-grading").outerHTML=quickGradePicker();updateQuickGradingControls();
  }
});
function handleQuickGradingField(e:Event) {
  const target=e.target,plan=quickGradePlan();
  if (!textInput(target) || !plan?.options || !target.closest("#qc-grading")) return;
  if (target instanceof HTMLInputElement && target.hasAttribute("data-qc-inspect")) {
    if(e.type==="change"){plan.inspectionOnly=target.checked;rememberQuickLineup();updateQuickGradingControls();}return;
  }
  if(target.id==="qc-inspection-key"){plan.inspectionDraft=target.value;updateQuickGradingControls();return;}
  if(target.id==="qc-sample-answer" && sampleAnswerReview?.plan===plan && sampleAnswerReview.reply?.status==="draft"){
    sampleAnswerReview.reply.answer=target.value;
    const accept=document.querySelector<HTMLButtonElement>("[data-use-sample-answer]");
    if(accept)accept.disabled=!target.value.trim();
    return;
  }
  if (target.id==="qc-expected-answer") {
    if(target.value!==plan.expectedAnswer && sampleAnswerReview?.plan===plan){
      clearSampleAnswerReview();
      plan.expectedAnswer=target.value;
      paintSampleAnswerControls(plan);return;
    }
    plan.expectedAnswer=target.value;
    updateQuickGradingControls();return;
  }
  {
    const field=target.dataset.qcField,fieldset=target.closest<HTMLElement>("[data-qc-measure]");
    const index=Number(fieldset?.dataset.qcMeasure),row=quickGradingRows(plan.options)[index];
    const editor=row && plan.measures.get(row.metric);
    if (!field || !fieldset || !editor) return;
    editor.edited=true;
    if(field==="judgeId")editor.judgeEdited=true;
    if (field==="judgeId" || field==="criteria" || field==="threshold" || field==="taskIntroduction" || field==="checkpointText") {
      editor[field]=target.value;
      if(field==="taskIntroduction")delete editor.restoreGeneratedIntroduction;
      if(field==="criteria")delete editor.restoreGeneratedCriteria;
    }
    else if (field==="evidence" && !row.referenceRequired && (target.value==="reference" || target.value==="task-answer")) editor.evidence=target.value;
    else if(field==="scale"){
      editor.binary=target.value==="binary";
      editor.checkpointText=target.value==="checkpoints"?editor.checkpointText ?? row.generated?.checkpoints?.join("\n") ?? "":undefined;
    }
    else if (field==="choice") changeQuickGrader(plan,editor,target.value);
    if (e.type==="change") {
      if (field==="choice"){rememberQuickGraders(plan);refreshInlineGraderChoices("quick");}
      rememberQuickLineup();
    }
    if (e.type==="change" && field!=="criteria" && field!=="threshold" && field!=="taskIntroduction" && field!=="checkpointText") {
      const open=fieldset.querySelector("details")?.open;
      const optionsOpen=fieldset.querySelector<HTMLDetailsElement>(".qc-rubric-options")?.open;
      const html=quickMeasureRow(row,index,plan,plan.options);
      fieldset.outerHTML=html;
      const next=document.querySelector<HTMLElement>('[data-qc-measure="'+index+'"]');
      const details=next?.querySelector("details");
      if (details && open) details.open=true;
      const optionsDetail=next?.querySelector<HTMLDetailsElement>(".qc-rubric-options");
      if(optionsDetail && optionsOpen)optionsDetail.open=true;
      next?.querySelector<HTMLElement>('[data-qc-field="'+field+'"]')?.focus({preventScroll:true});
    }
    if (field==="threshold") {
      const status=fieldset.querySelector("[data-qc-policy-status]");
      if (status?.tagName==="SMALL") status.textContent=(plan.options.judges.find(j=>j.id===editor.judgeId)?.model || "Choose a judge")+" · pass threshold "+editor.threshold;
    }
  }
  updateQuickGradingControls();
}
document.addEventListener("input",handleQuickGradingField);
document.addEventListener("change",handleQuickGradingField);
