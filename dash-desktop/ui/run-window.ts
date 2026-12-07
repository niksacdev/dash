"use strict";

type WindowOrigin={agents:boolean;group?:string};
function runWindowRoute(id:string){
  const raw=visibleHash.slice(1),split=raw.indexOf("?");
  const parts=(split===-1?raw:raw.slice(0,split)).split("/");
  const search=new URLSearchParams(split===-1?"":raw.slice(split+1));
  const [,,section,index,candidateId,caseId]=parts;
  const origin:WindowOrigin={agents:section==="agent-history" || search.get("scope")==="agents",
    group:section==="agent-history" || section==="history"?index&&decodeURIComponent(index):search.get("group") ?? undefined};
  const page=section==="window" && /^\d{1,9}$/.test(index ?? "")?Number(index):0;
  let selection:UiCaseWindowSelection|undefined;
  if(section==="window" && candidateId && caseId)selection={id,candidateId:decodeURIComponent(candidateId),caseId:decodeURIComponent(caseId)};
  else if(section?.startsWith("trace-"))selection={id,traceId:decodeURIComponent(section.slice(6))};
  else if(/^\d{1,9}$/.test(section ?? ""))selection={id,resultIndex:Number(section)};
  return {page,origin,selection};
}
function windowLink(id:string,page:number,origin:WindowOrigin,row?:{candidateId:string;caseId:string}) {
  const query=new URLSearchParams();
  if(origin.agents)query.set("scope","agents");
  if(origin.group)query.set("group",origin.group);
  return "run/"+encodeURIComponent(id)+"/window/"+page+(row?"/"+encodeURIComponent(row.candidateId)+"/"+encodeURIComponent(row.caseId):"")+(query.size?"?"+query:"");
}
function runWindowCounts(page:UiRunWindow) {
  return runWorkload(page.caseCount,page.candidates.length,page.candidates.every(c=>isAgentProvider(c.provider)))+" · "+
    page.recordCount.toLocaleString()+" candidate checkpoints · "+page.assessmentCount.toLocaleString()+" grader receipts";
}
function windowRows(page:UiRunWindow,origin:WindowOrigin) {
  const live=page.status==="queued" || page.status==="running";
  const states:Record<UiRunWindow["rows"][number]["observation"],string>={
    waiting:live?"Awaiting a checkpoint":"No result recorded",pending:live?"Dispatch checkpoint saved":"Final response unconfirmed",
    interrupted:"Interrupted",canceled:"Canceled","runtime-error":"Candidate failed","grading-error":"Grading failed",
    response:"Response saved","no-output":"No answer recorded",unreadable:"Unreadable checkpoint",
  };
  const active=page.active.map(lane=>{
    const candidate=page.candidates.find(c=>c.id===lane.candidateId);
    const provider=agentProviderName(candidate?.provider);
    const action=lane.grading?"Grading · "+lane.grading.name:isAgentProvider(candidate?.provider)?liveAgentStage(lane.agentProgress,provider):"Candidate executing";
    const remote=lane.agentProgress?.remoteRunId;
    return '<li>'+esc(candidate?.model ?? lane.candidateId)+' · '+esc(lane.caseId)+' · '+esc(action)+
      (remote?' · '+esc(provider)+' run <code>'+esc(remote)+'</code>':'')+(remote && !lane.grading?' · '+esc(agentStatusContact(lane.agentProgress)):'')+'</li>';
  }).join("");
  const rows=page.rows.map(row=>[
    row.observation==="waiting" || row.observation==="unreadable"?esc(row.caseId):link(esc(row.caseId),windowLink(page.id,page.page,origin,row),"link"),
    esc(page.candidates.find(c=>c.id===row.candidateId)?.model ?? row.candidateId),esc(states[row.observation]),
    row.scenarioPass===null?"—":row.scenarioPass?"Passed":"Failed",esc(row.receipts),
  ]);
  return '<div class="run-toolbar">'+tag(page.status,true)+(live?btn("Stop run","stop"):"")+'</div>'+
    '<p role="status">'+esc(runWindowCounts(page))+'</p>'+
    (page.error?'<p class="wf-error" role="alert">'+esc(page.error)+'</p>':"")+
    (page.stage?'<p>'+esc(page.stage)+'</p>':"")+
    (active?'<h3>Active cases</h3><ul>'+active+'</ul>':live?'<p>Waiting for the next execution checkpoint.</p>':"")+
    '<h2>Case results</h2>'+table(["Case","Candidate","Observation","Scenario check","Grader receipts"],rows);
}
function windowNavigation(view:UiRunWindow,origin:WindowOrigin) {
  return '<nav class="row" data-case-pages aria-label="Case pages">'+
    (view.page>0?link("← Previous cases",windowLink(view.id,view.page-1,origin),"link"):"")+
    '<form class="row" data-window-jump data-id="'+esc(view.id)+'"><label>Page <input name="page" type="number" min="1" max="'+view.pageCount+
    '" value="'+(view.page+1)+'" required> of '+view.pageCount.toLocaleString()+'</label><button type="submit" class="secondary-action">Go</button></form>'+
    (view.page+1<view.pageCount?link("Next cases →",windowLink(view.id,view.page+1,origin),"link"):"")+'</nav>';
}
document.addEventListener("submit",event=>{
  const form=event.target;
  if(!(form instanceof HTMLFormElement) || !form.hasAttribute("data-window-jump"))return;
  event.preventDefault();
  const field=form.elements.namedItem("page"),id=form.dataset.id;
  if(id && field instanceof HTMLInputElement && form.reportValidity())
    location.hash=windowLink(id,field.valueAsNumber-1,runWindowRoute(id).origin);
});
function windowGrades(page:UiRunWindow) {
  if(!page.summary)return '<p class="note">Whole-run scores are unavailable. Open a saved case to inspect its answer and original grading evidence.</p>';
  return '<section class="panel"><h2>Grading across all cases</h2><p>Counts cover all '+page.summary.caseCount.toLocaleString()+
    ' assigned cases. The mean uses each candidate’s scored cases. Open a case for its evidence and trace.</p>'+
    table(["Grader","Candidate","Scored","Passed","Failed","Unscored","Mean score"],page.summary.metrics.map(m=>[
      esc(m.label),esc(page.candidates.find(c=>c.id===m.candidateId)?.model ?? m.candidateId),esc(m.scored),esc(m.passed),esc(m.failed),esc(m.unscored),
      m.mean===null?"—":esc(scorePercent(m.mean))]))+'</section>';
}
async function largeDatasetPage(summary:UiRunSummary,seq:number){
  const {id}=summary,{origin,page,selection}=runWindowRoute(id);
  const back=link("← Run history",savedRunPaths(id,origin.group,origin.agents).summary,"link run-history-return");
  if(typeof api.runWindow!=="function" || typeof api.runWindowCase!=="function")
    return back+'<p class="panel">Reopen DASH to read this run in case pages.</p>';
  if(selection){
    const {detail,caseId,candidateId,judgeVerificationPending}=await api.runWindowCase(selection);
    if(seq!==token)return "";
    const candidates=detail.manifest.candidates.map(c=>({id:c.id,label:c.model}));
    const candidate=candidates.find(c=>c.id===candidateId);
    if(!candidate)throw Error("This response has no saved candidate.");
    const result=detail.results.find(r=>r.caseId===caseId && r.candidateId===candidateId),trace=expertTraceId(result);
    const receipts=detail.assessments.filter(a=>a.caseId===caseId && a.candidate===candidateId);
    return link("← Case results",windowLink(id,page,origin),"link")+
      heading("Case detail",caseId,candidate.label)+caseResponseCard(detail,candidate,candidates,caseId,true,undefined,false)+
      (judgeVerificationPending?'<p role="status">Judge scores will appear after DASH verifies the agents’ backing models for the run.</p>':"")+
      (receipts.length?'<details class="panel"><summary>Recorded grader receipts</summary>'+scoreRows(receipts)+'</details>':"")+
      (result?'<details class="panel"><summary>Case trace and measurements</summary>'+box("Trace",result.trace)+box("Collected telemetry",result.telemetry)+'</details>':"")+
      (trace?'<p>'+link("Expert Log for this trace",expertListPath({status:"pending",trace,page:0}),"link")+'</p>':"");
  }
  const view=await api.runWindow({id,page});
  const live=view.status==="queued" || view.status==="running";
  let publication="";
  if(!live && typeof api.opikExperimentStatus==="function"){
    try{const external=await api.opikExperimentStatus(id);
      if(external.configured && external.publicationIssue)publication='<p class="note">'+esc(external.publicationIssue)+'</p>';
    }catch(error){publication=readFailure("Couldn’t read the trace sync status",error,"Retry");}
  }
  return back+heading(runKind(summary),view.title,displayTime(summary.created)+' · '+id.slice(0,8))+
    '<section class="panel" data-window-run="'+esc(id)+'" data-window-page="'+view.page+'"'+(live?' data-window-live':'')+'>'+
    '<div data-window-error></div><div data-window-content>'+windowRows(view,origin)+'</div>'+windowNavigation(view,origin)+'</section>'+
    (live?"":windowGrades(view)+publication);
}
function pollLargeRun(screen:HTMLElement,seq:number) {
  const panel=screen.querySelector<HTMLElement>("[data-window-live]");
  const id=panel?.dataset.windowRun;
  if(!panel || !id)return;
  const content=panel.querySelector<HTMLElement>("[data-window-content]"),error=panel.querySelector<HTMLElement>("[data-window-error]");
  if(!content || !error)return;
  const page=Number(panel.dataset.windowPage),{origin}=runWindowRoute(id);
  const tick=(delay:number)=>{
    poll=window.setTimeout(async()=>{
      try{
        const view=await api.runWindow({id,page});
        if(seq!==token || !panel.isConnected)return;
        if(view.status!=="queued" && view.status!=="running"){await render();return;}
        const markup=windowRows(view,origin);
        if(markup!==previous){
          const active=document.activeElement,href=active instanceof HTMLAnchorElement?active.getAttribute("href"):null;
          const stop=active instanceof HTMLElement && active.matches("[data-act=stop]") && panel.contains(active);
          const restore=!!href && panel.contains(active);
          content.innerHTML=markup;previous=markup;
          if(restore && href)content.querySelector<HTMLElement>('a[href="'+CSS.escape(href)+'"]')?.focus({preventScroll:true});
          if(stop)content.querySelector<HTMLButtonElement>("[data-act=stop]")?.focus({preventScroll:true});
        }
        error.replaceChildren();tick(2500);
      }catch(cause){
        if(seq!==token || !panel.isConnected)return;
        error.innerHTML=readFailure("Live updates paused. Showing the last received page.",cause,"Refresh run");
        tick(Math.min(15000,delay*2));
      }
    },delay);
  };
  let previous=content.innerHTML;
  tick(2500);
}
