"use strict";

type PlotMeasure = {label:string; scores:Map<string,Map<string,number>>};
interface MatchedPoint {score:number;ms:number}
type MatchedStarts=Map<UiStartGroup,MatchedPoint[][]>;

function plotMeasures(run:UiRunDetail):PlotMeasure[] {
  const measures:PlotMeasure[]=[];
  const rule=wholeCaseRule(run.manifest);
  if(rule) {
    const scores:PlotMeasure["scores"]=new Map();
    for(const row of run.results){
      if(row.error || row.dispatchState || typeof row.score?.pass!=="boolean")continue;
      const entry=scores.get(row.caseId) ?? new Map<string,number>();
      entry.set(row.candidateId,Number(row.score.pass));
      scores.set(row.caseId,entry);
    }
    measures.push({label:rule,scores});
  }
  for(const metric of run.report?.metrics ?? []){
    if(metric.informational || metric.comparisonIssue || (rule && metric.builtIn) || !metric.caseScores)continue;
    const scores:PlotMeasure["scores"]=new Map();
    for(const row of metric.caseScores) {
      const entry=new Map<string,number>();
      for(const value of row.values)if(value.score!==null && Number.isFinite(value.score) && value.score>=0 && value.score<=1)entry.set(value.candidateId,value.score);
      scores.set(row.caseId,entry);
    }
    measures.push({label:metric.label,scores});
  }
  return measures;
}

function matchedTimings(run:UiRunDetail,measure:PlotMeasure):MatchedStarts {
  const byCase=new Map<string,Map<string,UiResult>>();
  for(const record of run.results){
    const records=byCase.get(record.caseId) ?? new Map<string,UiResult>();
    records.set(record.candidateId,record);
    byCase.set(record.caseId,records);
  }
  const groups:MatchedStarts=new Map();
  for(const id of run.manifest.caseIds){
    const samples:{state:UiStartGroup;point:MatchedPoint}[]=[];
    for(const c of run.manifest.candidates) {
      const score=measure.scores.get(id)?.get(c.id), rec=byCase.get(id)?.get(c.id), ms=rec?.telemetry?.latency_ms;
      if(score===undefined || rec?.error || rec?.dispatchState || !isNumber(ms) || ms<0)break;
      samples.push({state:startGroup(rec?.telemetry?.start_evidence),point:{score,ms}});
    }
    if(!samples.length || samples.length!==run.manifest.candidates.length || samples.some(s=>s.state!==samples[0].state))continue;
    const group=groups.get(samples[0].state) ?? samples.map(()=>[]);
    samples.forEach((s,i)=>group[i].push(s.point));
    groups.set(samples[0].state,group);
  }
  return groups;
}

function tradeoffPlot(points:{label:string;median:number;quality:number}[]) {
  const width=420,height=132,left=37,top=12;
  const max=Math.max(1,...points.map(p=>p.median));
  const x=(ms:number)=>left+width*ms/max, y=(pct:number)=>top+height*(1-pct/100);
  const ticks=[0,.25,.5,.75,1].map(f=>{
    const px=x(max*f),py=y(f*100);
    return '<path class="plot-grid" d="M'+px+' '+top+'v'+height+' M'+left+' '+py+'h'+width+'"/>'+
      '<text x="'+px+'" y="162" text-anchor="middle">'+esc(measuredNumber(max*f/1000))+'</text>'+
      '<text x="29" y="'+(py+3)+'" text-anchor="end">'+Math.round(f*100)+'</text>';
  }).join("");
  const marks=points.map((p,i)=>{
    const px=x(p.median),py=y(p.quality),label=esc(p.label+" · "+scorePercent(p.quality/100)+" · "+timingDuration(p.median));
    return i%2===0 ? '<circle class="plot-model-a" cx="'+px+'" cy="'+py+'" r="6"><title>'+label+'</title></circle>' :
      '<path class="plot-model-b" d="M'+px+' '+(py-3.7)+'l3.7 3.7 -3.7 3.7 -3.7 -3.7z"><title>'+label+'</title></path>';
  }).join("");
  return '<figure class="tradeoff-figure"><figcaption>Quality (%) · higher is better</figcaption>'+
    '<svg viewBox="0 0 488 172" role="img" aria-label="Quality against median latency. Exact coordinates are in the model table.">'+ticks+marks+'</svg>'+
    '<figcaption>DASH-observed response latency (s) · lower is faster</figcaption></figure>';
}

function qualityLatencyPanel(run:UiRunDetail,selection=0,requestedStart?:string) {
  if(run.manifest.fixture || run.manifest.candidates.length<2)return "";
  const measures=plotMeasures(run);
  if(!measures.length)return "";
  const index=Number.isInteger(selection) && measures[selection] ? selection : 0;
  const measure=measures[index], groups=matchedTimings(run,measure);
  const states=[...groups.keys()];
  const start=states.find(s=>s===requestedStart) ?? states.find(s=>s==="warm") ?? states[0];
  const lanes=groups.get(start);
  const controls=(measures.length>1?'<label>Quality measure <select data-plot-measure>'+measures.map((m,i)=>opt(String(i),m.label,String(index))).join("")+'</select></label>':
    '<strong>'+esc(measure.label)+'</strong>')+(states.length>1?'<label>Start state <select data-plot-start>'+states.map(s=>opt(s,startGroupLabels[s],start)).join("")+'</select></label>':
    start?' <span>'+esc(startGroupLabels[start])+'</span>':"");
  let body='<p>No common cases have both a score and a request time for every candidate in the same start group.</p>';
  if(lanes?.length) {
    const points=lanes.map((lane,i)=>{
      const model=run.manifest.candidates[i],timings=lane.map(p=>p.ms).sort((a,b)=>a-b);
      const label=run.manifest.candidates.some(c=>model.id!==c.id && c.model===model.model)?model.id:model.model;
      return {label,provider:model.provider,median:timings[Math.ceil(timings.length/2)-1],quality:100*lane.reduce((s,p)=>s+p.score,0)/lane.length};
    });
    body='<p>'+lanes[0].length+' of '+run.manifest.caseIds.length+' cases shared scores, timings and start group across all candidates. DASH times the request at its adapter.  '+
      (start==="unknown"?"The runtime did not verify whether these requests were warm or cold.":"")+'</p><div class="tradeoff-body">'+tradeoffPlot(points)+
      table(["Candidate and runtime","Mean grade","Median request time"],points.map((p,i)=>['<span class="plot-key">'+(i%2===0?"○":"◆")+'</span> '+esc(p.label)+'<small class="plot-provider">'+esc(p.provider)+'</small>',scorePercent(p.quality/100),esc(timingDuration(p.median))]))+'</div>';
  }
  return '<section class="panel tradeoff" data-tradeoff="'+esc(run.manifest.id)+'"><h2>Quality vs. latency</h2><div class="plot-controls">'+controls+'</div>'+body+'</section>';
}

document.addEventListener("change",event=>{
  const select=event.target;
  if(!(select instanceof HTMLSelectElement) || !select.matches("[data-plot-measure],[data-plot-start]"))return;
  const panel=select.closest<HTMLElement>("[data-tradeoff]");
  if(!panel || !current || panel.dataset.tradeoff!==current.manifest.id)return;
  const index=Number(panel.querySelector<HTMLSelectElement>("[data-plot-measure]")?.value ?? 0);
  const start=panel.querySelector<HTMLSelectElement>("[data-plot-start]")?.value;
  const control=select.matches("[data-plot-measure]")?"[data-plot-measure]":"[data-plot-start]";
  panel.outerHTML=qualityLatencyPanel(current,index,start);
  document.querySelector<HTMLSelectElement>(control)?.focus();
});
