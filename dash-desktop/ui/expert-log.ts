"use strict";

const expertCategories:ExpertCategory[]=["Decision policy","Source grounding","Deliverable coverage","Output contract","Agent actions","Grader calibration"];
let retryExpertIndex=false;
let expertCategory:ExpertCategory|undefined,expertPageIndex=0,expertLocation="";
function expertTraceId(result:UiResult|undefined):string|undefined {
  return isRecord(result?.trace) && typeof result.trace.id==="string" ? result.trace.id : undefined;
}
function expertTraceLink(result:UiResult|undefined,belowThreshold:boolean,fixture:boolean):string {
  const trace=expertTraceId(result);
  return trace && result?.output?.trim() && !result.error && !result.dispatchState && belowThreshold && !fixture ? link("Review in Expert Log","expert-log/pending/"+encodeURIComponent(trace),"link"):"";
}
function expertLogPath(status:ExpertReviewState,trace?:string) {
  return "expert-log/"+status+(trace?"/"+encodeURIComponent(trace):"");
}
function expertCategoryOptions(selected?:ExpertCategory){
  return expertCategories.map(c=>opt(c,c,selected)).join("");
}
function expertCard(e:ExpertObservation) {
  const status=e.review?.decision ?? "pending";
  const trace=link("Open case trace","run/"+encodeURIComponent(e.run)+"/trace-"+encodeURIComponent(e.trace),"link");
  const provenance='<details class="expert-source"><summary>Observation source</summary><p>'+esc(e.metric)+' · '+esc(e.graderVersion?"v"+e.graderVersion:"version unreported")+
    ' · '+esc(e.grader)+'</p><p>'+esc(e.source)+'</p>'+(e.expertRevision?'<p>'+esc(e.expertRevision)+'</p>':'')+
    '<ul>'+e.evidence.map(item=>'<li>'+esc(item.fact)+' <small>'+esc(item.source)+(e.citations.includes(item.id)?' · cited':'')+'</small></li>').join("")+'</ul>'+
    (e.revision?'<p>Candidate revision · '+esc(e.revision)+'</p>':'')+
    (e.review?'<p>Original proposed focus · '+esc(e.focus)+'</p>':'')+'</details>';
  const editor=status==="pending"?'<form id="expert-review-'+esc(e.id)+'" data-expert-review="'+esc(e.id)+'"><label>Improvement category<select name="category">'+expertCategoryOptions(e.category)+'</select></label>'+
    '<label>Model improvement focus<textarea name="focus" maxlength="1200" required rows="2">'+esc(e.focus)+'</textarea></label>'+
    '<div class="row"><button type="submit" value="approved">Approve for follow-up</button><button class="quiet" type="submit" value="dismissed">Dismiss</button></div><p role="alert" data-expert-error></p></form>':
    '<p><strong>Reviewed improvement focus</strong><br>'+esc(e.review?.focus)+'</p><small>Reviewed '+esc(displayTime(e.review?.at ?? e.created))+'</small>';
  return '<article class="panel expert-card"><div class="expert-card-heading"><div>'+tag(e.industry)+' '+tag(e.review?.category ?? e.category)+
    '<h2>'+esc(e.scenario)+'</h2><small>'+esc(e.model)+' · '+esc(e.caseId)+' · '+esc(displayTime(e.created))+'</small></div>'+trace+'</div>'+
    '<p><strong>Observation</strong><br>'+esc(e.observation)+'</p><p class="muted">This original score identifies a check to investigate. Verify the cause and any later saved-answer review before approving.</p>'+provenance+editor+'</article>';
}
async function expertLogPage(raw:string|undefined,trace:string|undefined):Promise<string> {
  if(!api.expertLog)return '<section class="panel"><h1>Expert Log</h1><p>Save your draft, quit DASH completely, and reopen the updated application to review case observations.</p></section>';
  const status:ExpertReviewState=raw==="approved" || raw==="dismissed"?raw:"pending";
  const location=expertLogPath(status,trace);
  if(location!==expertLocation){expertPageIndex=0;expertCategory=undefined;expertLocation=location;}
  const filter:ExpertLogFilter={status,category:expertCategory,trace,page:expertPageIndex,...(retryExpertIndex && {retryUnavailable:true})};
  retryExpertIndex=false;
  const page=await api.expertLog(filter);
  const tabs=[["pending","Needs review"],["approved","Approved"],["dismissed","Dismissed"]] as const;
  const filters='<div class="expert-tools"><nav aria-label="Review status">'+tabs.map(([value,label])=>
    '<a href="#'+expertLogPath(value,trace)+'" '+(status===value?'aria-current="page"':'')+'>'+label+'</a>').join("")+'</nav>'+
    '<label>Category<select data-expert-category>'+opt("","All categories",expertCategory||"")+expertCategoryOptions(expertCategory)+'</select></label></div>';
  const controls=(trace?link("Show all traces","expert-log/"+status,"link"):"")+
    (status==="approved" && page.total?'<button class="quiet" type="button" data-expert-copy data-category="'+esc(expertCategory||"")+'" data-trace="'+esc(trace||"")+'">Copy approved observations</button>':"");
  const range=page.total?"Showing "+(page.page*20+1)+"–"+Math.min(page.page*20+20,page.total)+" of "+page.total:"";
  const progress=page.indexing?'<button class="quiet" type="button" data-expert-index>Check more saved runs</button>':"";
  const warning=page.unreadable?'<p role="status">'+page.unreadable+' saved run(s) could not be indexed. Inspect their records in Run history.</p><button class="quiet" type="button" data-expert-retry>Retry unavailable runs</button>':"";
  return '<section class="expert-log">'+heading("Workbench","Expert Log","Review below-threshold business scores and approve proposed investigations for your development team.")+
    filters+'<div class="row">'+controls+progress+'</div>'+warning+
    (page.entries.length?page.entries.map(expertCard).join(""):'<div class="panel"><p>'+esc(status==="pending"?"No observations awaiting review for this selection.":"No "+status+" observations for this selection.")+'</p></div>')+
    (range?'<div class="row expert-pager"><span>'+range+'</span><button class="quiet" type="button" data-expert-page="'+(page.page-1)+'" '+(page.page?'':'disabled')+'>Previous</button>'+
    '<button class="quiet" type="button" data-expert-page="'+(page.page+1)+'" '+(page.page*20+20<page.total?'':'disabled')+'>Next</button></div>':'')+'</section>';
}
function selectedExpertCategory(value:string){return expertCategories.find(c=>c===value);}
document.addEventListener("submit",async event=>{
  const form=event.target;
  if(!(form instanceof HTMLFormElement) || !form.hasAttribute("data-expert-review"))return;
  event.preventDefault();
  if(form.dataset.navSaving!==undefined)return;
  const id=form.dataset.expertReview,button=event.submitter;
  if(!id || !(button instanceof HTMLButtonElement) || (button.value!=="approved" && button.value!=="dismissed"))return;
  const category=selectedExpertCategory(requireElement("select[name=category]",HTMLSelectElement,form).value);
  const focus=requireElement("textarea[name=focus]",HTMLTextAreaElement,form).value.trim();
  if(!category || !focus)return;
  const here=currentVisit(),unlock=lockNavigationWrite(form);
  try{
    await api.reviewExpertObservation({id,decision:button.value,category,focus});
    consumeSavedForm(form);
    if(here()){message(button.value==="approved"?"Observation approved for follow-up.":"Observation dismissed.");await render();}
  }catch(error){const out=form.querySelector("[data-expert-error]");if(out)out.textContent=errorText(error);}
  finally{unlock();}
});
document.addEventListener("change",async event=>{
  const select=event.target;
  if(!(select instanceof HTMLSelectElement) || !select.hasAttribute("data-expert-category"))return;
  const prior=expertCategory;
  if(!await allowPageReplacement("Change category")){select.value=prior ?? "";return;}
  expertCategory=selectedExpertCategory(select.value);expertPageIndex=0;await render(true);
});
document.addEventListener("click",async event=>{
  const button=event.target instanceof Element?event.target.closest<HTMLButtonElement>("[data-expert-copy],[data-expert-page],[data-expert-index],[data-expert-retry]"):null;
  if(!button)return;
  if(button.hasAttribute("data-expert-copy")){
    try{await api.copyExpertObservations({category:selectedExpertCategory(button.dataset.category||""),trace:button.dataset.trace||undefined});message("Approved observations copied.");}
    catch(error){message(errorText(error));}
    return;
  }
  if(!await allowPageReplacement("Change Expert Log page"))return;
  retryExpertIndex=button.hasAttribute("data-expert-retry");
  if(button.dataset.expertPage!==undefined)expertPageIndex=Number(button.dataset.expertPage);
  await render(true);
});
