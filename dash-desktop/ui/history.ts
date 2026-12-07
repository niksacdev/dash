"use strict";
async function runPerformance(id: string, loadedRun?: UiRunDetail): Promise<UiPerformance & {readError?:string}> {
  let readError:string|undefined;
  if (typeof api.performance === "function") {
    try { return await api.performance(id); }
    catch (error) {
      readError=errorText(error);
    }
  } else readError="Reopen DASH to load performance history for this session.";
  const run = loadedRun || await api.detail(id), m = run.manifest;
  const records = run.results.filter(r=>r.dispatchState!=="pending").map(r => ({candidate:r.candidateId, error:r.dispatchState ? null : r.error, pass:r.score?.pass,
    review:r.score?.review, latency:r.telemetry?.latency_ms, startEvidence:r.telemetry?.start_evidence, input:r.telemetry?.input_tokens,
    output:r.telemetry?.output_tokens, watts:r.telemetry?.device_power?.average_w, energy:r.telemetry?.device_power}));
  return {id,readError,packKind:m.pack?.kind, title:m.title,created:m.created,status:run.status,fixture:m.fixture,mode:m.mode,
    datasetId:m.datasetId,version:m.datasetVersion,split:m.split,perCandidate:m.caseIds.length,
    candidates:candidateMetrics(m.candidates,records),history:[]};
}
const runKind = (r: { fixture: boolean | number; mode: string; candidateScope?:UiCandidateScope }) => r.fixture ? "Grader test" : r.candidateScope && r.candidateScope!=="models" && isRunMode(r.mode)?entryName(r.mode,r.candidateScope):r.mode === "quick" ? "Quick compare" : "Live evaluation";
const metricNumber = (n: number) => n.toLocaleString(undefined, {maximumFractionDigits: 1});
const measuredNumber = (value:number) => value.toLocaleString(undefined,{maximumSignificantDigits:4});

function historyModel(c:UiCandidateMetrics, summary:UiPerformance) {
  return summary.candidates.some(other=>other.id!==c.id && other.model===c.model) ? c.id : c.model;
}

function performanceCharts(s:UiPerformance & {readError?:string}) {
  const warning=s.readError ? readFailure("Showing measurements from the saved run.",s.readError,"Refresh performance") : "";
  if(s.fixture)return warning;
  const timings=s.candidates.flatMap(c=>{
    const groups=c.starts ?? (c.p50!==null && c.p95!==null ? [{state:"unknown" as const, median:c.p50,p95:c.p95,count:c.timed}] : []);
    return groups.map(group=>({model:historyModel(c,s),...group}));
  });
  const max=Math.max(1,...timings.map(t=>t.p95));
  const rows=timings.map(t=>[esc(t.model),esc(startGroupLabels[t.state]),esc(t.count),esc(timingDuration(t.median)),esc(timingDuration(t.p95)),
    '<svg class="latency-range" aria-hidden="true"><line class="plot-grid" x1="0" x2="100%" y1="50%" y2="50%"/>'+
    '<line class="plot-range" x1="'+(100*t.median/max)+'%" x2="'+(100*t.p95/max)+'%" y1="50%" y2="50%"/>'+
    '<line class="plot-end" x1="'+(100*t.p95/max)+'%" x2="'+(100*t.p95/max)+'%" y1="20%" y2="80%"/>'+
    '<circle cx="'+(100*t.median/max)+'%" cy="50%" r="3.5"/></svg>']);
  for(const c of s.candidates){
    if(!timings.some(t=>t.model===historyModel(c,s)))rows.push([esc(historyModel(c,s)),"Unmeasured","0","—","—",""]);
  }
  const latency='<section class="panel metric-chart"><h3>Response latency by start</h3>'+
    (timings.length?'<p>DASH measures elapsed time from the adapter request to the response. The interval includes transport and endpoint waits.</p>'+table(["Candidate","Start","Requests","Median","P95","0 to "+timingDuration(max)],rows):
    '<p>No request timings were recorded.</p>')+'</section>';
  const usage=(value:number|null|undefined,count:number|undefined)=>value==null ? "Unreported" : measuredNumber(value)+(count===undefined ? "":' <small>(n = '+count+')</small>');
  return warning+latency+'<details class="panel usage-table"><summary>Resource usage</summary><p>Average per measured response. Token counts depend on the model tokenizer and help explain context use and cost. Energy and power describe the DASH host.</p>'+
    table(["Model","Input tokens","Output tokens","Device energy (J, est.)","Host power (W)"],s.candidates.map(c=>[
      esc(historyModel(c,s)),usage(c.input,c.inputCount),usage(c.output,c.outputCount),usage(c.energy,c.energyCount),usage(c.watts,c.powerCount)]))+'</details>';
}

function historyGraderTable(report:UiReport,runId:string) {
  const labels=report.candidates.map(c=>reportCandidateLabel(c,report.candidates));
  const rows=(informational:boolean)=>report.metrics.flatMap((m,index)=>{
    if(Boolean(m.informational)!==informational)return [];
    const cells=report.candidates.map(c=>{
      const value=m.values.find(v=>v.candidateId===c.id);
      return value?.score==null ? "No comparable score" : scorePercent(value.score);
    });
    return [[esc(m.label)+'<small class="plot-provider">'+esc(scoreMethod(m.method))+'</small>',...cells,
      m.pairedCases+" / "+m.totalCases,reportEvidence(runId,index,m.pairedCases<m.totalCases,true)]];
  });
  const columns=["Measure",...labels,"Matched cases","Evidence"],business=rows(false),other=rows(true);
  return '<section class="panel history-report"><h2>Grader results</h2><p>'+esc(report.summary)+'</p>'+
    (business.length?table(columns,business):"")+(other.length?'<details class="routing-summary"><summary>Response diagnostics</summary>'+table(columns,other)+'</details>':"")+'</section>';
}

function historyTrend(s:UiPerformance) {
  if(s.history.length<2)return "";
  const entries=s.history.map(run=>[link(esc(displayTime(run.created)),"run/"+encodeURIComponent(run.id),"link"),
    ...s.candidates.map(c=>{
      const point=run.scores.find(v=>v.candidate===c.id);
      if(!point)return "No saved result";
      return point.passed!=null && point.scored>0 ? metricNumber(100*point.passed/point.scored)+"% ("+point.passed+"/"+point.scored+")" : "Unscored";
    })]);
  return '<details class="panel usage-table"><summary>Dataset pass rates on earlier runs</summary>'+
    '<p>Through the selected date, for the same dataset cases, prompt and scoring policy.</p>'+
    table(["Run",...s.candidates.map(c=>historyModel(c,s))],entries)+'</details>';
}
async function loadHistoryMemberships(runs:UiRunSummary[],seq:number) {
  if(typeof api.historyMemberships!=="function")return {message:"Reopen the updated DASH app to group saved runs by series."};
  const entries:UiHistoryMembership[]=[];
  try {
    for(let i=0;i<runs.length && seq===token;i+=100) {
      entries.push(...await api.historyMemberships(runs.slice(i,i+100).map(run=>run.id)));
    }
    return {entries};
  } catch(error) {
    return {message:readFailure("Couldn’t load series membership",error,"Retry series grouping"),retry:true};
  }
}

function savedRunPaths(id:string,group:string|undefined,agentsOnly:boolean) {
  const run=encodeURIComponent(id),series=group?"/"+encodeURIComponent(group):"";
  return {summary:(agentsOnly?"history/agents/":"history/")+run+series,
    report:"run/"+run+(agentsOnly?"/agent-history":"/history")+series};
}

function historyRunBrowser(runs:UiRunSummary[],membership:Awaited<ReturnType<typeof loadHistoryMemberships>>,selected:string,fromGroup?:string,agentsOnly=false) {
  const byId=new Map(runs.map(run=>[run.id,run]));
  const groups=new Map<string,{name:string;ids:Set<string>;automatic:boolean}>();
  const linked=new Set<string>();
  const lineages=new Map<string,UiRunLineage>();
  function addMember(runId:string,seriesId:string,name:string,lineage?:UiRunLineage) {
    if(!byId.has(runId))return;
    if(lineage)lineages.set(runId,lineage);
    const group=groups.get(seriesId) ?? {name,ids:new Set<string>(),automatic:!!lineage};
    group.ids.add(runId);linked.add(runId);groups.set(seriesId,group);
  }
  for(const row of membership.entries ?? [])addMember(row.runId,row.seriesId,row.name,row.lineage);
  // The run summaries retain their automatic version even when a separate collection read fails.
  for(const run of runs)if(run.lineage){
    const l=run.lineage;
    addMember(run.id,l.seriesId,byId.get(l.baselineRunId)?.title ?? run.title,l);
  }
  const ranked=new Map(runs.map((r,index)=>[r.id,index]));
  const recency=new Map<string,number>();
  for(const [id,g] of groups){let rank=Infinity;for(const run of g.ids)rank=Math.min(rank,ranked.get(run) ?? Infinity);recency.set(id,rank);}
  const ordered=[...groups].sort(([a],[b])=>(recency.get(a) ?? 0)-(recency.get(b) ?? 0));
  const activeGroup=fromGroup && groups.get(fromGroup)?.ids.has(selected) ? fromGroup :
    lineages.get(selected)?.seriesId ?? ordered.find(([,g])=>g.ids.has(selected))?.[0];
  function section(title:string,items:UiRunSummary[],groupId?:string,automatic=false) {
    if(!items.length)return "";
    const singleton=automatic && items.length===1;
    const header=singleton?"":'<div class="run-group-heading"><h3>'+esc(title)+' <small>· '+items.length+(automatic?' versions':items.length===1?' run':' runs')+'</small></h3>'+
      (groupId?link(automatic?"Compare versions":"View series","series/"+encodeURIComponent(groupId),"link"):"")+'</div>'+
      (groupId?seriesCorrelation(groupId):"");
    const rows=items.map(run=>{
      const chosen=run.id===selected && groupId===activeGroup;
      const {summary,report}=savedRunPaths(run.id,groupId,agentsOnly);
      const lineage=lineages.get(run.id);
      return '<li class="history-run-row"><a class="listrow history-choice" href="#'+esc(report)+'" aria-label="'+esc((run.status==="running" || run.status==="queued"?"Open live run, ":"Open run report, ")+run.title)+'"><div><strong>'+esc(run.title)+'</strong><small>'+
        esc(runKind(run))+' · '+esc(displayTime(run.created))+' · '+esc(run.id.slice(0,8))+'</small></div><span class="history-row-tags">'+
        (lineage?runVersionBadge(lineage,!!run.fixture):"")+tag(run.status,true)+'</span></a><a class="link history-summary" href="#'+esc(summary)+'" aria-label="'+esc("View summary, "+run.title)+'"'+
        (chosen?' aria-current="page"':"")+'>Summary</a></li>';
    }).join("");
    return '<section data-run-group="'+esc(groupId ?? "")+'">'+header+'<ul>'+rows+'</ul></section>';
  }
  const groupMarkup=([id,g]:typeof ordered[number])=>{
    const items=[...g.ids].sort((a,b)=>g.automatic?(lineages.get(b)?.version ?? 0)-(lineages.get(a)?.version ?? 0):(ranked.get(a) ?? 0)-(ranked.get(b) ?? 0)).flatMap(id=>byId.get(id) ?? []);
    return section(g.name,items,id,g.automatic);
  };
  const automatic=ordered.filter(([,g])=>g.automatic).map(groupMarkup).join("");
  const curated=ordered.filter(([,g])=>!g.automatic);
  const manual=curated.length?'<details class="history-collections"'+(curated.some(([id])=>id===activeGroup)?' open':'')+
    '><summary>Curated run series ('+curated.length+')</summary>'+curated.map(groupMarkup).join("")+'</details>':"";
  const independent=runs.filter(run=>!linked.has(run.id));
  const notice=membership.retry ? membership.message : membership.message?'<p role="status">'+esc(membership.message)+'</p>':"";
  return '<nav id="history-run" class="panel run-browser" aria-label="Saved runs"><h2>Saved runs</h2>'+notice+
    '<div class="run-browser-list">'+automatic+section(membership.message?"Series unavailable":"Earlier evaluations",independent.filter(r=>!r.fixture))+section("Grader tests",independent.filter(r=>r.fixture))+manual+'</div></nav>';
}

function revealHistorySelection(screen:HTMLElement,focus:"summary"|"run"|undefined) {
  const list=screen.querySelector<HTMLElement>(".run-browser-list"),selected=list?.querySelector<HTMLElement>('[aria-current="page"]');
  if(!list || !selected)return;
  if(focus==="run")selected.closest("li")?.querySelector<HTMLAnchorElement>(".history-choice")?.focus({preventScroll:true});
  if(focus==="summary")selected.focus({preventScroll:true});
  const row=selected.closest("li") ?? selected;
  const top=row.getBoundingClientRect().top-list.getBoundingClientRect().top;
  if(top<0 || top+row.offsetHeight>list.clientHeight)list.scrollTop+=top;
}

let historyIndustry="All industries";
const runIndustry=(r: UiRunSummary)=>r.industry || state.datasets.find(d=>d.id===r.datasetId)?.metadata?.industry || "Unclassified";
async function historyPage(key:string|undefined, seq:number, fromGroup?:string,agentsOnly=false) {
  const linked=state.runs.find(r=>r.id===key);
  if(linked && historyIndustry!=="All industries" && runIndustry(linked)!==historyIndustry) historyIndustry="All industries";
  const selector='<label class="field"><span>Industry</span><select id="history-industry">'+industryOptions(historyIndustry,true)+'</select></label>';
  const runs=state.runs.filter(r=>(!agentsOnly || r.candidateScope==="agents" || r.candidateScope==="legacy-mixed") && (historyIndustry==="All industries" || runIndustry(r)===historyIndustry));
  const unavailable=state.unavailableRunIds ?? [];
  const unavailableNotice=unavailable.length && !agentsOnly
    ? '<details class="panel"><summary>'+esc(unavailable.length)+' saved run'+(unavailable.length===1?' has':'s have')+' unreadable history metadata</summary>'+
      '<p>The original records are still in this workspace. Use these IDs when restoring from a backup.</p><ul>'+
      unavailable.map(id=>'<li><code>'+esc(id)+'</code></li>').join('')+'</ul></details>' : '';
  const title=heading("Workbench",agentsOnly?"Agent EvalBench · Run history":"Run history")+selector+unavailableNotice+
    (agentsOnly?'<p>'+link("← Agent EvalBench","eval-agent","link")+'</p>':'');
  if(key && unavailable.includes(key))return title+'<p class="panel">This run’s saved metadata could not be read. '+link("View other runs",agentsOnly?"history/agents":"history","link")+'</p>';
  if(!runs.length)return title+'<p class="panel">No saved runs match this industry.</p>';
  const selectedRun=runs.find(r=>r.id===key) ?? runs[0];
  const [membership,detail]=await Promise.allSettled([loadHistoryMemberships(runs,seq),selectedRun.caseWindow?
    api.runWindow({id:selectedRun.id,page:0}):api.detail(selectedRun.id)]);
  if(seq!==token)return "";
  const groups=membership.status==="fulfilled"?membership.value:{message:"Series membership is unavailable."};
  const browser=historyRunBrowser(runs,groups,selectedRun.id,fromGroup,agentsOnly);
  const layout=title+'<div class="history-master">'+browser;
  if(detail.status==="rejected")return layout+readFailure("Couldn’t open the selected run",detail.reason,"Retry run details")+'</div>';
  if("pageCount" in detail.value){
    const page=detail.value,live=page.status==="running" || page.status==="queued";
    return layout+'<section class="panel inspected-run"><small>Selected run</small><h2>'+esc(page.title)+'</h2>'+
      '<p>'+esc(runWindowCounts(page))+'</p>'+link(live?"Open live run →":"Open run report →",savedRunPaths(page.id,fromGroup,agentsOnly).report,"link")+
      '</section></div>'+(live?"":windowGrades(page));
  }
  const saved=detail.value, s=await runPerformance(selectedRun.id,saved);
  if(seq!==token)return "";
  current=saved;
  const report = saved.report;
  s.packKind=saved.manifest.pack?.kind;
  const ds=state.datasets.find(d=>d.id===s.datasetId);
  const live=saved.status==="running" || saved.status==="queued";
  const records=saved.results.length;
  const unconfirmed=saved.results.filter(row=>row.dispatchState).length;
  const errors=saved.results.filter(row=>row.error && !row.dispatchState).length;
  return layout+'<section class="panel inspected-run"><small>Selected run</small><h2>'+esc(s.title)+'</h2><p>'+esc(displayTime(s.created))+'</p>'+
    runToolbar(tag(runKind(selectedRun))+(s.mode==="quick" && !selectedRun.industry ? "" : tag(runIndustry(selectedRun)))+
      tag(saved.status, true)+(ds?tag((ds.metadata?.family || ds.name)+" · "+s.version+" · "+s.split):"")+runVersionStatus(saved),
      link(live?"Open live run →":"Open run report →",savedRunPaths(s.id,fromGroup,agentsOnly).report,"link")+(!live?repeatRunButton(saved.manifest):"")+
      (!saved.lineage ? runVersionLink(saved) : "")+
      (live?"":link("Add to a curated series","series/add/"+encodeURIComponent(s.id),"link"))) +
    '<p>Run ID <code>'+esc(s.id)+'</code></p>'+
    '<p>'+records+' of '+(s.perCandidate*s.candidates.length)+' candidate results recorded · '+s.perCandidate+(s.perCandidate===1?' case × ':' cases × ')+s.candidates.length+(s.candidates.length===1?' candidate':' candidates')+
      (unconfirmed?' · '+unconfirmed+' without a confirmed final response':'')+
      ' · '+errors+' runtime '+(errors===1?"error":"errors")+'</p>'+
    (s.fixture?'<small>Saved answers exercise the grader. Timing and token usage apply to live model runs.</small>':'')+'</section></div>'+
    (live?"":scenarioResults(saved)+qualityLatencyPanel(saved))+
    (report && !s.fixture ? historyGraderTable(report,s.id) : "")+
    (s.fixture?"":bar("Performance"))+sharedPowerMeasurement(saved.manifest,live)+performanceCharts(s)+
    (live?"":responseComparison(saved))+
    (isReportChallenge(saved)?reportRecovery(saved):"")+runTraceStatus(saved)+(await opikExperimentPanel(saved))+(saved.manifest.datasetScorer==="selected-graders"?"":historyTrend(s));
}

// Keep the originating group and focused run when the operator uses browser Back.
document.addEventListener("click", event=>{
  if(event.defaultPrevented || event.button!==0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element))return;
  const row=event.target.closest<HTMLAnchorElement>(".history-choice");
  const summary=row?.parentElement?.querySelector<HTMLAnchorElement>(".history-summary");
  if(summary && location.hash!==summary.hash)history.replaceState(history.state,"",summary.hash);
});
document.addEventListener("change", e=>{if(e.target instanceof HTMLSelectElement && e.target.id==="history-industry"){historyIndustry=e.target.value; if(trail()[1]==="agents")location.hash="history/agents";else if(trail()[1])location.hash="history";else render();}});
