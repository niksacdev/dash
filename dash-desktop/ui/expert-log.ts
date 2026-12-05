"use strict";

const expertCategories:ExpertCategory[]=["Decision policy","Source grounding","Deliverable coverage","Output contract","Agent actions","Grader calibration","Runtime performance"];
const expertStatuses={pending:"Needs review",approved:"Approved",dismissed:"Dismissed"} as const;
const expertTargets:Record<ExpertTarget,string>={model:"Model",agent:"Agent",prompt:"Prompt",judge:"AI judge",grader:"Grader"};
const expertPageSize=20;
type ExpertScope={status:ExpertReviewState;run?:string;trace?:string;page:number;category?:ExpertCategory};

function expertTraceId(result:UiResult|undefined):string|undefined {
  return isRecord(result?.trace) && typeof result.trace.id==="string" ? result.trace.id : undefined;
}
function expertScope(status?:string,trace?:string,page?:string,category?:string):ExpertScope {
  return {status:status==="approved" || status==="dismissed"?status:"pending",trace:trace?decodeURIComponent(trace):undefined,
    page:/^\d{1,7}$/.test(page ?? "")?Math.min(Number(page),1000000):0,
    category:expertCategories.find(c=>c===decodeURIComponent(category ?? ""))};
}
function expertScopePath(scope:ExpertScope):string {
  return [scope.status,encodeURIComponent(scope.trace ?? ""),scope.page || "",encodeURIComponent(scope.category ?? "")].join("/").replace(/\/+$/,"");
}
function expertListPath(scope:ExpertScope):string {return "expert-log/"+(scope.run?"run/"+encodeURIComponent(scope.run)+"/":"")+expertScopePath(scope);}
function expertRunPath(runId:string):string {return expertListPath({status:"pending",run:runId,page:0});}
function expertDetailPath(ref:ExpertSourceRef):string {
  if("findingId" in ref)return "expert-log/finding/"+[ref.run,ref.trace,ref.findingId].map(encodeURIComponent).join("/");
  return "expert-log/receipt/"+[ref.run,ref.trace,ref.grader].map(encodeURIComponent).join("/");
}
function expertObservationPath(entry:ExpertObservation,scope:ExpertScope):string {
  const ref=entry.traceReview || !entry.grader?{run:entry.run,trace:entry.trace,findingId:entry.id}:{run:entry.run,trace:entry.trace,grader:entry.grader};
  return expertDetailPath(ref)+"/"+[scope.status,scope.trace ?? "",String(scope.page),scope.category ?? "",entry.id,...(scope.run?[scope.run]:[])].map(encodeURIComponent).join("/");
}
function expertReceiptLink(run:UiRunDetail,result:UiResult|undefined,metric:UiReportMetric,grade:UiReportCaseScore|undefined):string {
  const trace=expertTraceId(result);
  if(!trace || !result?.output?.trim() || result.error || result.dispatchState || run.manifest.fixture ||
    ["queued","running"].includes(run.status) || metric.informational || !isNumber(grade?.score))return "";
  if(!api.expertReceipt)return grade?.pass===false?link("Review in Expert Log",expertListPath({status:"pending",trace,page:0}),"link"):"";
  const reviewed=run.smeFeedbackTargets?.filter(item=>item.trace===trace && item.grader===metric.id);
  const label=reviewed?.length?"SME feedback · "+reviewed.map(note=>expertTargets[note.target]).join(", "):"Review this score";
  return link(esc(label),expertDetailPath({run:run.manifest.id,trace,grader:metric.id}),"link expert-receipt-link");

}
function expertCategoryOptions(selected?:ExpertCategory) {
  return expertCategories.map(c=>opt(c,c,selected)).join("");
}
function expertNavigation(scope:ExpertScope,detail=false):string {
  return '<div class="expert-tools"><nav aria-label="Review status">'+(Object.entries(expertStatuses)).map(([status,label])=>
    '<a href="#'+expertListPath({...scope,status:status==="approved" || status==="dismissed"?status:"pending",page:0})+'" '+
    (scope.status===status?'aria-current="page"':'')+'>'+label+'</a>').join("")+'</nav>'+
    (!detail?'<label>Category<select data-expert-category>'+opt("","All categories",scope.category||"")+expertCategoryOptions(scope.category)+'</select></label>':'')+'</div>';
}
function shortExpertIdentity(identity:string) {
  return identity.replace(/\b[0-9a-f]{64}\b/gi,revision=>revision.slice(0,8));
}
function expertFindingTitle(entry:ExpertObservation|undefined, fallback:string) {
  const turns=entry?.traceReview?.measuredTurns;
  return turns?'Turn '+turns.slow+' was slower than turn '+turns.fast:fallback;
}
function expertGroupList(entries:ExpertObservation[],scope:ExpertScope):string {
  const domains=new Map<string,ExpertObservation[]>();
  for(const entry of entries){
    const key=entry.industry.trim().toLowerCase(),group=domains.get(key);
    if(group)group.push(entry);else domains.set(key,[entry]);
  }
  return Array.from(domains.values(),items=>'<section class="expert-domain"><h2>'+esc(items[0].industry.trim() || "Unrecorded")+'</h2><ul>'+
    items.map(e=>{
      const action=e.improvement;
      const observation=action?.observation ?? e.evidence.find(item=>item.id==="grade")?.fact ?? e.observation;
      return '<li><a class="expert-row" href="#'+expertObservationPath(e,scope)+'"><span class="expert-row-head"><strong>'+esc(expertFindingTitle(e,e.metric))+'</strong>'+
        '<span>'+esc(e.scenario)+' · '+esc(e.caseId)+'</span></span><span class="expert-row-copy">'+esc(observation)+'</span>'+
        '<span class="expert-row-meta">'+esc(shortExpertIdentity(action?expertTargets[action.target]+" · "+action.identity:e.model))+' · '+esc(e.review?.category ?? e.category)+
        (e.feedbackCount?' · '+esc(e.feedbackCount)+' SME '+(e.feedbackCount===1?'note':'notes'):'')+'</span>'+
        '<span class="expert-row-test"><b>'+(e.review?'Reviewed follow-up':'Next test')+'</b> '+esc(e.review?.focus ?? action?.retest ?? e.focus)+'</span></a></li>';
    }).join("")+'</ul></section>').join("");
}
function expertListPager(page:ExpertLogPage,scope:ExpertScope):string {
  if(!page.total)return "";
  const start=page.page*expertPageSize;
  return '<nav class="expert-pager" aria-label="List pages"><span>Showing '+(start+1)+'–'+(start+page.entries.length)+' of '+page.total+'</span><div>'+
    (start?link("Previous page",expertListPath({...scope,page:page.page-1}),"button quiet"):"")+
    (start+page.entries.length<page.total?link("Next page",expertListPath({...scope,page:page.page+1}),"button quiet"):"")+'</div></nav>';
}
function expertTraceCoverage(coverage:ExpertTraceReviewCoverage|undefined):string {
  if(!coverage)return "";
  const rows=([["local","Saved case traces"],["opik","Retrieved Opik evidence"]] as const).map(([key,label])=>{
    const c=coverage[key],total=c.pending+c.reviewed+c.partial+c.unavailable;
    if(!total)return "";
    const states=[c.pending && c.pending+" pending",c.reviewed && c.reviewed+" fully reviewed",c.noFindings && c.noFindings+" with no findings",
      c.partial && c.partial+" partially reviewed",c.unavailable && c.unavailable+" unavailable",c.modelUnavailable && c.modelUnavailable+" need a local reviewer model",c.insufficientEvidence && c.insufficientEvidence+" lack recorded evidence"].filter(Boolean).join(" · ");
    return '<li><strong>'+label+'</strong><span>'+esc(states)+'</span></li>';
  }).join("");
  if(!rows)return "";
  const retry=coverage.local.partial+coverage.local.unavailable+coverage.opik.partial+coverage.opik.unavailable-coverage.local.insufficientEvidence-coverage.opik.insufficientEvidence;
  return '<section class="expert-coverage" aria-label="Automatic trace review"><h2>Automatic trace review</h2><ul>'+rows+
    '</ul><div class="row"><button class="quiet" data-expert-refresh>Refresh coverage</button>'+
    (retry?'<button class="quiet" data-expert-retry-traces>Retry incomplete reviews</button>':'')+'</div></section>';
}
function expertList(page:ExpertLogPage,scope:ExpertScope):string {
  const runLinks=scope.run?link("Back to this run","run/"+encodeURIComponent(scope.run),"link")+link("Show all runs",expertListPath({...scope,run:undefined,page:0}),"link"):"";
  const copy=scope.status==="approved" && page.total?'<button class="quiet" type="button" data-expert-copy>Copy approved observations</button>':"";
  const more=page.indexing?'<button class="quiet" type="button" data-expert-index>Check more saved runs</button>':"";
  const warning=page.unreadable?'<p role="status">'+esc(page.unreadable)+' saved run(s) could not be indexed. Inspect their records in Run history.</p><button class="quiet" type="button" data-expert-retry>Retry unavailable runs</button>':"";
  const unfilter=scope.trace?link("Show all traces",expertListPath({...scope,trace:undefined,page:0}),"link"):"";
  return '<section class="expert-log">'+heading("Workbench","Expert Log","Review case findings by business domain and record what to test next.")+
    expertNavigation(scope)+(unfilter || runLinks || copy || more?'<div class="row">'+runLinks+unfilter+copy+more+'</div>':'')+warning+
    (page.entries.length?expertGroupList(page.entries,scope):'<div class="panel"><p>'+esc(scope.status==="pending"?"No observations awaiting review for this selection.":"No "+scope.status+" observations for this selection.")+'</p></div>')+
    expertListPager(page,scope)+expertTraceCoverage(page.traceReviews)+'</section>';
}
function expertReviewerLabel(role:string):string {
  return role==="trace-grounding-reviewer"?"Grounding reviewer":role==="trace-performance-reviewer"?"Performance and grading reviewer":role;
}
function expertProvenance(e:ExpertObservation):string {
  const provenance=e.traceReview;
  const reviewer=provenance?'<p><b>Reviewer</b> '+esc([expertReviewerLabel(provenance.reviewer)+" v"+provenance.version,provenance.provider,provenance.model,provenance.revision].filter(Boolean).join(" · "))+'</p>':"";
  const pin=e.grader?'<p>'+esc(e.metric)+' · '+esc(e.graderVersion?"v"+e.graderVersion:"version unreported")+' · '+esc(e.grader)+'</p>':"";
  return '<details class="expert-source"><summary>Observation source</summary>'+reviewer+pin+(e.improvement?'<p><b>Target</b> '+esc(e.improvement.identity)+'</p>':'')+'<p>'+esc(e.source)+'</p>'+(e.expertRevision?'<p>'+esc(e.expertRevision)+'</p>':'')+
    '<ul>'+e.evidence.map(item=>'<li>'+esc(item.fact)+' <small>'+esc(item.source)+(e.citations.includes(item.id)?' · cited':'')+'</small></li>').join("")+'</ul>'+
    (e.revision?'<p>Candidate revision · '+esc(e.revision)+'</p>':'')+'<p><b>Original proposed follow-up</b> '+esc(e.focus)+'</p></details>';
}
function expertDecision(e:ExpertObservation):string {
  if(e.review)return '<section class="expert-section"><h3>'+expertStatuses[e.review.decision]+' follow-up</h3><p>'+esc(e.review.focus)+'</p><small>'+
    esc(e.review.category)+' · '+esc(displayTime(e.review.at))+'</small></section>';
  return '<form class="expert-section" id="expert-review-'+esc(e.id)+'" data-expert-review="'+esc(e.id)+'"><h3>Review the proposed follow-up</h3>'+
    '<label>Improvement category<select name="category">'+expertCategoryOptions(e.category)+'</select></label>'+
    '<label>Follow-up to share<textarea name="focus" maxlength="1200" required rows="2">'+esc(e.focus)+'</textarea></label>'+
    '<div class="row"><button class="primary-action" type="submit" value="approved">Approve for follow-up</button><button class="quiet" type="submit" value="dismissed">Dismiss</button></div><p role="alert" data-expert-error></p></form>';
}
function expertGuidance(target:ExpertImprovement):string {
  return '<dl class="expert-guidance"><div><dt>Observation</dt><dd>'+esc(target.observation)+'</dd></div>'+
    '<div><dt>Proposed change</dt><dd>'+esc(target.change)+'</dd></div><div><dt>Next test</dt><dd>'+esc(target.retest)+'</dd></div></dl>';
}
function expertNotes(receipt:ExpertCardView):string {
  if(!receipt.feedback.length)return "";
  return '<section class="expert-section"><h3>SME feedback</h3><ul class="expert-notes">'+receipt.feedback.map(note=>
    '<li><strong>'+esc(expertTargets[note.target])+' · '+esc(note.identity)+'</strong><small>'+esc(note.reviewer)+' · '+esc(displayTime(note.at))+'</small>'+
    '<p>'+esc(note.reason)+'</p>'+(note.expectedScore!==undefined?'<div class="expert-score-pair"><div><small>Original score</small><strong>'+
    esc(receipt.score)+'</strong></div><div><small>SME expected score</small><strong>'+esc(note.expectedScore)+'</strong></div></div>':'')+
    (note.nextTest?'<p><b>Next test</b> '+esc(note.nextTest)+'</p>':'')+'</li>').join("")+'</ul></section>';
}
function expertRequiresScore(value:string):boolean {return value==="judge" || value==="grader";}
function expertFeedbackForm(receipt:ExpertCardView,ref:ExpertSourceRef,preferred?:ExpertImprovement):string {
  const first=preferred ?? receipt.targets[0];
  if(!first)return "";
  const id="expert-feedback-"+[ref.run,ref.trace,"findingId" in ref?ref.findingId:ref.grader].map(encodeURIComponent).join("/");
  return '<form class="expert-section" id="'+esc(id)+'" data-expert-feedback><h3>Add SME feedback</h3>'+
    '<label>Improvement target<select name="target">'+receipt.targets.map(t=>opt(t.target,expertTargets[t.target]+" · "+t.identity,first.target)).join("")+'</select></label>'+
    receipt.targets.map(t=>'<section data-expert-target="'+esc(t.target)+'" '+(first.target===t.target?'':'hidden')+'>'+expertGuidance(first.target===t.target?first:t)+'</section>').join("")+
    '<label>SME name<input name="reviewer" maxlength="120" required></label><label>Why should this change?<textarea name="reason" rows="2" maxlength="1200" required></textarea></label>'+
    (receipt.score===null?'':'<div class="expert-score-pair"><div><small>Original score</small><strong>'+esc(receipt.score)+'</strong></div>'+
    '<label><span data-expert-score-label>Expected score '+(expertRequiresScore(first.target)?'(required, 0–1)':'(optional, 0–1)')+'</span>'+
    '<input name="expectedScore" type="number" min="0" max="1" step="any" '+(expertRequiresScore(first.target)?'required':'')+'></label></div>')+
    '<label>Next test (optional)<textarea name="nextTest" rows="2" maxlength="1200"></textarea></label><div><button type="submit">Save SME feedback</button></div>'+
    '<p role="status" data-expert-save-status></p><p role="alert" data-expert-error></p></form>';
}
function expertEvidence(receipt:ExpertCardView):string {
  const rows=receipt.evidence.map(item=>{
    const value=/\bdata:[^\s,]*,/i.test(item.value)?"Embedded data omitted.":item.value;
    return '<div><dt>'+esc(item.label)+'</dt><dd>'+esc(value)+'</dd></div>';
  });
  return '<details open class="expert-source" data-own-open><summary>'+("findingId" in receipt.ref?"Cited trace evidence":"Local case evidence")+'</summary>'+
    (rows.length?'<dl class="expert-evidence">'+rows.join("")+'</dl>':'<p>No additional source evidence was recorded.</p>')+'</details>';
}
function expertStepLink(entry:ExpertObservation,scope:ExpertScope,direction:number):string {
  return '<a class="button quiet" data-expert-step="'+direction+'" href="#'+expertObservationPath(entry,scope)+'">'+(direction<0?'Previous':'Next')+'</a>';
}
function expertAdjacent(page:ExpertLogPage,entry:ExpertObservation,scope:ExpertScope):string {
  const index=page.entries.findIndex(item=>item.id===entry.id);
  if(index<0)return "";
  const position=page.page*expertPageSize+index+1;
  function control(direction:-1|1) {
    const label=direction===1?"Next":"Previous",neighbor=page.entries[index+direction];
    if(neighbor)return expertStepLink(neighbor,scope,direction);
    const disabled=position+direction<1 || position+direction>page.total;
    return '<button type="button" class="quiet" data-expert-edge="'+direction+'" data-expert-step="'+direction+'" '+(disabled?'disabled':'')+'>'+label+'</button>';
  }
  return '<nav class="expert-pager" aria-label="Observation navigation" data-expert-position="'+position+'"><span>Observation '+position+' of '+page.total+'</span><div>'+control(-1)+control(1)+'</div></nav>';
}
function expertRetestPanel(ref:ExpertFindingRef,v:ExpertRetestView) {
  const report=(run:string)=>"run/"+encodeURIComponent(run);
  const source=link("Open baseline report",report(ref.run),"link");
  if(v.scoreRef)return '<section class="expert-retest"><h3>Verify improvement</h3><p>'+esc(v.detail)+'</p>'+
    link("Review saved score",expertDetailPath(v.scoreRef),"link")+' · '+source+'</section>';
  const names:Record<ExpertRetestVerdict,string>={awaiting:"Awaiting retest",improved:"Target improved",regressed:"Regression",mixed:"Mixed result",
    unchanged:"Target unchanged",incomparable:"Incomparable cases",repeat:"Repeat measurement"};
  const measurement=v.measurement,quality=v.quality;
  const options=v.options.map(o=>'<option value="'+esc(JSON.stringify([o.run,o.candidate]))+'" '+(o.run===v.selection?.run && o.candidate===v.selection?.candidate?'selected':'')+'>'+esc(o.label)+'</option>').join("");
  const targets=v.measures.map(m=>'<option value="'+esc(m.key)+'" '+(m.key===v.selection?.measure?'selected':'')+'>'+esc(m.name)+'</option>').join("");
  const follow=v.selection && v.trace?link("Open follow-up trace",report(v.selection.run)+"/trace-"+encodeURIComponent(v.trace),"link"):"";
  return '<section class="expert-retest"><h3>Verify improvement</h3><p><strong>'+esc(names[v.verdict])+'</strong> · '+esc(v.detail)+'</p>'+
    (measurement?'<p>'+esc(measurement.name)+' · Baseline <b>'+esc(measurement.before)+' '+esc(measurement.unit)+'</b> → Follow-up <b>'+esc(measurement.after)+' '+esc(measurement.unit)+'</b></p>':'')+
    (quality?'<p>'+quality.verified+' of '+quality.total+' business checks scored on both answers.'+
      (quality.declines.length?' Declined · '+esc(quality.declines.join(", "))+".":"")+(quality.failed.length?' Below threshold · '+esc(quality.failed.join(", "))+".":"")+'</p>':'')+
    '<p class="row">'+source+follow+'</p>'+
    (v.options.length && v.measures.length?'<form data-expert-retest><label>Saved run and candidate<select name="follow" required><option value="">Choose a saved version</option>'+options+
      '</select></label><label>Measure to verify<select name="measure" required>'+targets+'</select></label>'+
      '<button type="submit">Verify with saved results</button><p role="alert" data-expert-error></p></form>':'')+'</section>';
}
function expertCard(ref:ExpertSourceRef,receipt:ExpertCardView|undefined,entry:ExpertObservation|undefined,issue:string):string {
  const metric=receipt?.metric ?? entry?.metric ?? "Score review";
  const score=receipt?.score ?? entry?.score,threshold=receipt?.threshold ?? entry?.threshold;
  const saved=entry?.improvement;
  const selected=receipt?.targets.find(target=>target.target===saved?.target);
  // The fresh receipt supplies the local observation; the expert's test belongs to that exact versioned target.
  const top=selected && saved && entry?.expertRevision && selected.identity===saved.identity
    ? {...selected,retest:saved.retest} : selected ?? receipt?.targets[0] ?? saved;
  const trace=link("Open case trace","run/"+encodeURIComponent(ref.run)+"/trace-"+encodeURIComponent(ref.trace),"link");
  const summary=top?'<div class="expert-summary"><strong>'+esc(expertTargets[top.target])+' · '+esc(shortExpertIdentity(top.identity))+'</strong>'+expertGuidance(top)+'</div>':
    entry?'<p>'+esc(entry.observation)+'</p><p><b>Proposed test</b> '+esc(entry.focus)+'</p>':"";
  return '<article class="panel expert-card"><header><div>'+[entry?.industry,entry?.review?.category ?? entry?.category].filter(Boolean).map(x=>tag(x)).join(" ")+'</div>'+
    '<h2 tabindex="-1" data-expert-title>'+esc(expertFindingTitle(entry,metric))+'</h2><p>'+esc(shortExpertIdentity([entry?.scenario,receipt?.caseId ?? entry?.caseId,top?undefined:entry?.model].filter(Boolean).join(" · ")))+'</p>'+
    (typeof score==="number" && "grader" in ref?'<p><b>Original score '+esc(score)+'</b> · Pass threshold '+esc(threshold)+' · '+esc(ref.grader)+
      (receipt?.graderVersion ?? entry?.graderVersion?' · v'+esc(receipt?.graderVersion ?? entry?.graderVersion):'')+'</p>':'')+'</header>'+
    summary+'<div class="expert-trace">' +trace+'</div>'+issue+(receipt?expertEvidence(receipt):'')+(entry?expertProvenance(entry):'')+
    '<div data-expert-decision>'+(entry?expertDecision(entry):'')+'</div><div data-expert-notes>'+(receipt?expertNotes(receipt):'')+'</div>'+
    (receipt && typeof api.saveExpertFeedback==="function"?expertFeedbackForm(receipt,ref,top):'')+
    '</article>';
}
function expertRoute() {
  const [,section,...args]=trail();
  if(section==="receipt" || section==="finding"){
    const [run,trace,grader,status,traceFilter,page,category,observationId,runFilter]=args;
    if(!run || !trace || !grader)throw Error("This score review link is incomplete. Open the score from its report.");
    const base={run:decodeURIComponent(run),trace:decodeURIComponent(trace)};
    const ref:ExpertSourceRef=section==="finding"?{...base,findingId:decodeURIComponent(grader)}:{...base,grader:decodeURIComponent(grader)};
    return {ref,
      scope:status?{...expertScope(status,traceFilter,page,category),...(runFilter && {run:decodeURIComponent(runFilter)})}:undefined,observationId};
  }
  if(section==="run" && args[0])return {ref:undefined,scope:{...expertScope(args[1],args[2],args[3],args[4]),run:decodeURIComponent(args[0])}};
  return {ref:undefined,scope:expertScope(section,args[0],args[1],args[2])};
}
let retryExpertIndex=false,retryTraceReviews=false;
async function expertLogPage():Promise<string> {
  const {ref,scope,observationId}=expertRoute();
  const restart='<p role="status">Save your draft, quit DASH completely, and reopen the updated application to use local receipt feedback.</p>';
  if(!api.expertLog)return '<section class="panel"><h1>Expert Log</h1>'+restart+'</section>';
  const retry=retryExpertIndex;
  const retryTraces=retryTraceReviews;retryExpertIndex=false;retryTraceReviews=false;
  const page=scope?await api.expertLog({...scope,...(retry && {retryUnavailable:true}),...(retryTraces && {retryTraceReviews:true})}):undefined;
  if(page && scope)scope.page=page.page;
  if(!ref && scope && page)return expertList(page,scope);
  if(!ref)return "";
  const selected=page?.entries.find(e=>e.id===observationId && e.run===ref.run && e.trace===ref.trace && ("findingId" in ref?e.id===ref.findingId:e.grader===ref.grader));
  if(scope && !selected)return '<section class="expert-log">'+heading("Workbench","Expert Log")+expertNavigation(scope,true)+
    '<p role="status">This observation is no longer on this page. Return to the review list to see its current entries.</p>'+
    link("Back to "+expertStatuses[scope.status].toLowerCase(),expertListPath(scope),"link")+'</section>';
  let receipt:ExpertCardView|undefined,issue="";
  if(api.expertReceipt){
    try{receipt=await api.expertReceipt(ref);}
    catch(error){issue=staleDesktopMethod(error)?restart:readFailure("Couldn’t read this case’s evidence.",error,"Retry receipt");}
  }else issue=restart;
  if(receipt && !api.saveExpertFeedback)issue=restart;
  const entry=selected ?? receipt?.observation;
  let retest="";
  if(ref && "findingId" in ref && entry?.review?.decision==="approved"){
    if(typeof api.expertRetest==="function"){
      try{retest=expertRetestPanel(ref,await api.expertRetest(ref));}
      catch(error){retest=readFailure("Couldn’t read this finding’s verification.",error,"Retry verification");}
    }else retest=restart;
  }
  const listScope=scope ?? {status:entry?.review?.decision ?? "pending",page:0};
  const back=scope?link("Back to "+expertStatuses[scope.status].toLowerCase(),expertListPath(scope),"link"):
    link("Back to run report","run/"+encodeURIComponent(ref.run),"link");
  return '<section class="expert-log">'+heading("Workbench","Expert Log")+expertNavigation(listScope,true)+
    '<div class="expert-detail-nav">'+back+(scope && page && entry?expertAdjacent(page,entry,scope):"")+'</div>'+expertCard(ref,receipt,entry,issue)+retest+'</section>';
}
function expertError(form:HTMLFormElement,error:unknown) {
  const element=form.querySelector("[data-expert-error]");
  if(element)element.textContent=errorText(error);
}
function expertInput(form:HTMLFormElement,ref:ExpertSourceRef):ExpertSmeInput {
  const target=requireElement("select[name=target]",HTMLSelectElement,form).value;
  if(target!=="model" && target!=="agent" && target!=="prompt" && target!=="judge" && target!=="grader")throw Error("Choose an available improvement target.");
  const reviewer=requireElement("input[name=reviewer]",HTMLInputElement,form).value.trim();
  const reason=requireElement("textarea[name=reason]",HTMLTextAreaElement,form).value.trim();
  const nextTest=requireElement("textarea[name=nextTest]",HTMLTextAreaElement,form).value.trim();
  const score=form.querySelector<HTMLInputElement>("input[name=expectedScore]");
  if(!reason || !reviewer)throw Error("Enter the SME name and a reason for the change.");
  return {ref,target,reviewer,reason,...(score && score.value!=="" && {expectedScore:score.valueAsNumber}),...(nextTest && {nextTest})};
}
async function expertSaveNote(form:HTMLFormElement) {
  const {ref}=expertRoute();
  if(!ref || form.dataset.navSaving!==undefined)return;
  const button=requireElement('button[type=submit]',HTMLButtonElement,form);
  const status=requireElement("[data-expert-save-status]",HTMLElement,form);
  try{
    const input=expertInput(form,ref);
    const fields=Array.from(form.querySelectorAll<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>("input,textarea,select"));
    const submitted=fields.map(field=>field.value);
    form.dataset.navSaving="";button.disabled=true;form.setAttribute("aria-busy","true");
    status.textContent="Saving feedback…";requireElement("[data-expert-error]",HTMLElement,form).textContent="";
    const receipt=await api.saveExpertFeedback(input);
    if(!form.isConnected)return;
    const currentValues=fields.map(field=>field.value);
    const edited=currentValues.some((value,index)=>value!==submitted[index]);
    if(!edited)form.reset();
    for(const [i,field] of fields.entries()){
      if(edited)navSavedValues.set(field,submitted[i]);
      else navSavedValues.delete(field);
      field.toggleAttribute("data-nav-edited",edited && navFieldChanged(field));
      if(!field.hasAttribute("data-nav-edited"))field.removeAttribute("data-nav-recent");
    }
    expertTargetChange(form);
    const card=form.closest(".expert-card");
    const notes=card?.querySelector("[data-expert-notes]");
    if(notes)notes.innerHTML=expertNotes(receipt);
    const decision=card?.querySelector("[data-expert-decision]");
    if(decision && !decision.firstElementChild && receipt.observation)decision.innerHTML=expertDecision(receipt.observation);
    status.textContent=edited?"Feedback saved. Your newer edits are still here.":"Feedback saved to this receipt.";
  }catch(error){status.textContent="";expertError(form,error);}
  finally{delete form.dataset.navSaving;button.disabled=false;form.removeAttribute("aria-busy");}
}
async function expertReviewedNavigation(nav:HTMLElement,scope:ExpertScope,position:number) {
  // In the updated queue the former next observation now occupies the reviewed one's slot.
  const offsets=[position-2,position-1];
  const indices=[...new Set(offsets.filter(offset=>offset>=0).map(offset=>Math.floor(offset/expertPageSize)))];
  try{
    const pages=await Promise.all(indices.map(page=>api.expertLog({...scope,page})));
    if(!nav.isConnected)return;
    const links=offsets.map((offset,index)=>{
      const page=pages.find(p=>p.page===Math.floor(offset/expertPageSize));
      const entry=page?.entries[offset%expertPageSize];
      return page && entry?expertStepLink(entry,{...scope,page:page.page},index===0?-1:1):"";
    }).join("");
    if(links)nav.innerHTML='<span>Continue review</span><div>'+links+'</div>';else nav.remove();
  }catch{
    if(nav.isConnected)nav.textContent="Return to the list to load the next observation.";
  }
}
async function expertSaveDecision(form:HTMLFormElement,button:HTMLButtonElement) {
  const id=form.dataset.expertReview;
  if(!id || form.dataset.navSaving!==undefined || (button.value!=="approved" && button.value!=="dismissed"))return;
  const value=requireElement("select[name=category]",HTMLSelectElement,form).value;
  const category=expertCategories.find(item=>item===value);
  const focus=requireElement("textarea[name=focus]",HTMLTextAreaElement,form).value.trim();
  if(!category || !focus){expertError(form,"Enter a follow-up to share.");return;}
  const ownedFocus=form.contains(document.activeElement);
  const unlock=lockNavigationWrite(form);
  try{
    await api.reviewExpertObservation({id,decision:button.value,category,focus});
    consumeSavedForm(form);
    if(form.isConnected){
      const label=button.value==="approved"?"Approved":"Dismissed";
      const ref=expertRoute().ref;
      const verify=button.value==="approved" && ref && "findingId" in ref?link("Verify improvement",expertDetailPath(ref),"link"):"";
      const restoreFocus=ownedFocus && (document.activeElement===document.body || form.contains(document.activeElement));
      const owner=form.parentElement;
      form.outerHTML='<section class="expert-section" role="status"><h3 tabindex="-1">' +label+' follow-up</h3><p>'+esc(focus)+'</p>'+verify+'</section>';
      if(restoreFocus)(owner?.querySelector<HTMLElement>('a') ?? owner?.querySelector<HTMLElement>('h3'))?.focus();
      const nav=document.querySelector<HTMLElement>("[data-expert-position]"),scope=expertRoute().scope;
      message(label+" observation.");
      if(nav && scope){
        const position=Number(nav.dataset.expertPosition);
        nav.textContent="Updating review navigation…";
        await expertReviewedNavigation(nav,scope,position);
      }
    }
  }catch(error){expertError(form,error);}
  finally{unlock();}
}
document.addEventListener("submit",event=>{
  const form=event.target;
  if(!(form instanceof HTMLFormElement))return;
  if(form.hasAttribute("data-expert-feedback")){event.preventDefault();void expertSaveNote(form);}
  if(form.hasAttribute("data-expert-review") && event.submitter instanceof HTMLButtonElement){
    event.preventDefault();void expertSaveDecision(form,event.submitter);
  }
});
function expertTargetChange(form:HTMLFormElement) {
  const value=requireElement("select[name=target]",HTMLSelectElement,form).value;
  for(const section of form.querySelectorAll<HTMLElement>("[data-expert-target]"))section.hidden=section.dataset.expertTarget!==value;
  const score=form.querySelector<HTMLInputElement>("input[name=expectedScore]");
  if(!score)return;
  const required=expertRequiresScore(value);
  score.required=required;
  requireElement("[data-expert-score-label]",HTMLElement,form).textContent="Expected score "+(required?"(required, 0–1)":"(optional, 0–1)");
}
document.addEventListener("change",event=>{
  const field=event.target;
  if(!(field instanceof HTMLSelectElement))return;
  if(field.name==="target" && field.form?.hasAttribute("data-expert-feedback"))expertTargetChange(field.form);
  if(field.hasAttribute("data-expert-category")){
    const {scope}=expertRoute();
    if(scope)location.hash=expertListPath({...scope,page:0,category:expertCategories.find(c=>c===field.value)});
  }
});
document.addEventListener("click",async event=>{
  const button=event.target instanceof Element?event.target.closest<HTMLButtonElement>("[data-expert-copy],[data-expert-edge],[data-expert-index],[data-expert-retry],[data-expert-refresh],[data-expert-retry-traces]"):null;
  if(!button)return;
  const {scope}=expertRoute();
  if(!scope)return;
  try{
    if(button.hasAttribute("data-expert-copy")){
      await api.copyExpertObservations({category:scope.category,trace:scope.trace,run:scope.run});message("Approved observations copied.");return;
    }
    if(button.dataset.expertEdge){
      const step=Number(button.dataset.expertEdge),here=currentVisit();
      const page=await api.expertLog({...scope,page:scope.page+step});
      if(!here() || !button.isConnected)return;
      const next=step>0?page.entries[0]:page.entries.at(-1);
      if(next && page.page===scope.page+step)location.hash=expertObservationPath(next,{...scope,page:page.page});
      else message("The review list changed. Return to the list to choose an observation.");
      return;
    }
    retryExpertIndex=button.hasAttribute("data-expert-retry");
    retryTraceReviews=button.hasAttribute("data-expert-retry-traces");
    await render();
  }catch(error){message(errorText(error));}
});
document.addEventListener("keydown",event=>{
  if(event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
    (event.key!=="ArrowRight" && event.key!=="ArrowLeft") || !(event.target instanceof Element) ||
    event.target.closest('input,textarea,select,[contenteditable],dialog,summary'))return;
  const control=document.querySelector<HTMLElement>('[data-expert-step="'+(event.key==="ArrowRight"?1:-1)+'"]:not(:disabled)');
  if(control){event.preventDefault();control.click();}
});

document.addEventListener("submit",async event=>{
  const form=event.target;
  if(!(form instanceof HTMLFormElement) || !form.hasAttribute("data-expert-retest"))return;
  event.preventDefault();
  const ref=expertRoute().ref,button=form.querySelector("button");
  if(!ref || !("findingId" in ref) || !button || button.disabled)return;
  const data=new FormData(form);
  try{
    button.disabled=true;
    const pair:unknown=JSON.parse(String(data.get("follow")));
    if(!Array.isArray(pair) || pair.length!==2 || !pair.every(v=>typeof v==="string"))throw Error("Choose a saved version.");
    const [run,candidate]=pair;
    const view=await api.expertRetest({...ref,selection:{run,candidate,measure:String(data.get("measure"))}});
    const panel=form.closest(".expert-retest");
    if(panel?.isConnected)panel.outerHTML=expertRetestPanel(ref,view);
  }catch(error){expertError(form,error);}finally{button.disabled=false;}
});
