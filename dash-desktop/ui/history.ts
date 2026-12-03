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
const runKind = (r: { fixture: boolean | number; mode: string }) => r.fixture ? "Grader test" : r.mode === "quick" ? "Quick compare" : "Live evaluation";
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
    (timings.length?'<p>Median and 95th percentile from request to completion. Lower is faster.</p>'+table(["Model","Start","Requests","Median","P95","0 to "+timingDuration(max)],rows):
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
let historyIndustry="All industries";
const runIndustry=(r: UiRunSummary)=>r.industry || state.datasets.find(d=>d.id===r.datasetId)?.metadata?.industry || "Unclassified";
async function historyPage(key:string|undefined, seq:number) {
  const linked=state.runs.find(r=>r.id===key);
  if(linked && historyIndustry!=="All industries" && runIndustry(linked)!==historyIndustry) historyIndustry="All industries";
  const selector='<label class="field"><span>Industry</span><select id="history-industry">'+industryOptions(historyIndustry,true)+'</select></label>';
  const runs=state.runs.filter(r=>historyIndustry==="All industries" || runIndustry(r)===historyIndustry);
  if(!runs.length)return heading("Workbench","Run history")+selector+'<div class="panel">'+historyList(runs)+'</div>';
  const selectedRun=runs.find(r=>r.id===key) || runs.find(r=>!r.fixture && r.mode==="dataset") || runs[0];
  let saved:UiRunDetail;
  try {saved=await api.detail(selectedRun.id);}
  catch(error){return heading("Workbench","Run history")+selector+readFailure("Couldn’t open the selected run",error,"Retry run details")+bar("Saved runs")+'<div class="panel">'+historyList(runs)+'</div>';}
  const [s,memberships]=await Promise.all([runPerformance(selectedRun.id,saved),
    typeof api.listRunSeries==="function"?api.listRunSeries(selectedRun.id).catch(()=>null):Promise.resolve(null)]);
  if (seq!==token) return "";
  current=saved;
  const report = saved.report;
  s.packKind=saved.manifest.pack?.kind;
  const ds=state.datasets.find(d=>d.id===s.datasetId);
  const live=saved.status==="running" || saved.status==="queued";
  const records=saved.results.length;
  const unconfirmed=saved.results.filter(row=>row.dispatchState).length;
  const errors=saved.results.filter(row=>row.error && !row.dispatchState).length;
  return heading("Workbench","Run history")+selector+
    '<section class="panel"><label class="field"><span>Run to inspect</span><select id="history-run">'+runs.map(r=>
      opt(r.id,r.title+" · "+runKind(r)+" · "+displayTime(r.created)+" · "+r.id.slice(0,6),s.id)).join("")+'</select></label>'+
    '<div class="bar"><div class="row">'+tag(runKind(s))+(s.mode==="quick" && !selectedRun.industry ? "" : tag(runIndustry(selectedRun)))+tag(saved.status, true)+(ds?tag((ds.metadata?.family || ds.name)+" · "+s.version+" · "+s.split):"")+'</div>'+
    link("Open run details →","run/"+encodeURIComponent(s.id),"link")+
    (["running","queued"].includes(saved.status)?"":link("Add to run series","series/add/"+encodeURIComponent(s.id),"link"))+'</div>'+
    '<p>Run ID <code>'+esc(s.id)+'</code></p>'+
    (memberships?.length?'<p>Run series · '+memberships.map(group=>link(esc(group.name)+' · '+esc(group.id.slice(0,8)),'series/'+encodeURIComponent(group.id),'link')).join(' · ')+'</p>':'')+
    '<p>'+records+' of '+(s.perCandidate*s.candidates.length)+' cases recorded'+
      (unconfirmed?' · '+unconfirmed+' without a confirmed final response':'')+
      ' · '+errors+' runtime '+(errors===1?"error":"errors")+'</p>'+
    (s.fixture?'<small>Saved answers exercise the grader. Timing and token usage apply to live model runs.</small>':'')+'</section>'+
    (live?"":scenarioResults(saved)+qualityLatencyPanel(saved))+
    (report && !s.fixture ? historyGraderTable(report,s.id) : "")+
    (s.fixture?"":bar("Performance"))+sharedPowerMeasurement(saved.manifest,live)+performanceCharts(s)+
    (live?"":responseComparison(saved))+
    (isReportChallenge(saved)?reportRecovery(saved):"")+(await opikExperimentPanel(saved))+(saved.manifest.datasetScorer==="selected-graders"?"":historyTrend(s))+bar("Saved runs")+'<div class="panel">'+historyList(runs)+'</div>';
}

document.addEventListener("change", e=>{if(e.target instanceof HTMLSelectElement && e.target.id==="history-industry"){historyIndustry=e.target.value; if(trail()[1])location.hash="history";else render();}});
