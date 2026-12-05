"use strict";
function seriesDelta(value:number) {
  return Math.abs(value)<1e-9?"0 pp":(value>0?"+":"")+value.toLocaleString(undefined,{maximumSignificantDigits:3})+" pp";
}
function seriesDirection(e:UiSeriesEntry,automatic=false) {
  if(e.baseline)return automatic?"Score reference":"Baseline";
  const values=e.marks.flatMap(m=>m.change===undefined?[]:[m.change]);
  if(!values.length)return e.comparison;
  if(e.gates)return "Required checks failed";
  if(values.length<e.marks.length)return "Partial coverage";
  const up=values.some(n=>n>1e-9),down=values.some(n=>n< -1e-9);
  return up && down?"Mixed scores":up?"Scores improved":down?"Scores declined":"Scores unchanged";
}
let displayedSeries:UiRunSeries|undefined;
function seriesScoreSummary(series:UiRunSeries,selected?:string) {
  displayedSeries=series;
  const base=series.baselineEntry;
  const metricKeys=[...new Map([base,...series.entries].flatMap(e=>e.marks.map(m=>[m.key,m.name] as const))).entries()];
  if(!metricKeys.length)return "";
  const [measure,name]=metricKeys.find(([key])=>key===selected) ?? metricKeys[0];
  const rows=(entries:UiSeriesEntry[])=>entries.map(e=>{
    const m=e.marks.find(grade=>grade.key===measure);
    return [link(esc(qualifiedAgentName(e.model,e.provider)),"history/"+encodeURIComponent(e.runId),"link")+'<small>'+esc(displayTime(e.created))+(e.label?' · '+esc(e.label):'')+'</small>',
      esc(seriesDirection(e,series.automatic))+(e.gates?'<small>'+esc(e.gates)+' required or safety check failures</small>':''),
      m?'<strong>'+esc(scorePercent(m.score))+'</strong>'+comparisonTrack(qualifiedAgentName(e.model,e.provider)+' · '+name,m.score,1,scorePercent(m.score),e.baseline?0:1)+
        '<small>'+esc(m.scored+' / '+m.total+' cases')+'</small>':'Unscored',
      m?.change===undefined?'—':esc(seriesDelta(m.change)),
      esc(e.baseline?"Reference":e.factors.join(" · ") || "Same recorded configuration")];
  });
  const grid=(entries:UiSeriesEntry[])=>table(["Candidate","Across measures",name,"Change vs "+qualifiedAgentName(base.model,base.provider)+(series.automatic?" (v1)":""),"What changed"],rows(entries));
  const comparisonHeading=[base,...series.entries].some(e=>isAgentProvider(e.provider))?"Candidates on the same task":"Models on the same task";
  const alternatives=series.entries.filter(e=>e.modelComparison);
  const progression=series.entries.filter(e=>e.runId!==base.runId);
  const scope=series.pages>1?' · Page '+series.page+' of '+series.pages:'';
  return '<section class="panel series-overview"><label class="field">Measure<select data-series-measure>'+metricKeys.map(([key,label])=>opt(key,label,measure)).join("")+'</select></label>'+
    '<h3>Progress across runs'+scope+'</h3>'+
    (progression.length?grid([base,...progression]):'<p>Changes appear after another version has recorded candidate scores.</p>')+
    '<h3>'+comparisonHeading+scope+'</h3>'+
    (alternatives.length?grid([base,...alternatives]):'<p>Add another candidate evaluated with the baseline prompt, case evidence and grading rules to compare their scores here.</p>')+'</section>';
}
function seriesMarks(entry:UiSeriesEntry,reference?:string) {
  if(!entry.marks.length)return '<p>No business grades were recorded.</p>';
  return table(["Original measure","Score","Coverage",reference?"Change vs "+reference+" (v1)":"Change from baseline"],entry.marks.map(m=>{
    const change=m.change===undefined ? "—" : seriesDelta(m.change);
    return [esc(m.name),esc(scorePercent(m.score)),esc(m.scored+" / "+m.total+" cases"),esc(change)];
  }));
}
function seriesEntry(entry:UiSeriesEntry,id:string,reference?:string) {
  const actions=' data-series-id="'+esc(id)+'" data-member-run="'+esc(entry.runId)+'" data-member-candidate="'+esc(entry.candidateId)+'"';
  return '<article class="panel series-entry"><div class="bar"><div><small>'+esc(displayTime(entry.created))+' · '+esc(entry.status)+'</small>'+
    '<h3>'+esc(qualifiedAgentName(entry.model,entry.provider))+'</h3></div>'+tag(entry.baseline?(reference?"Score reference candidate":"Baseline"):entry.mode==="quick"?"Quick compare":"Dataset run")+'</div>'+
    '<p>'+esc([entry.label,entry.provider,entry.revision?"Recorded revision "+entry.revision:"Revision unreported"].filter(Boolean).join(" · "))+'</p>'+
    '<p>'+esc(entry.dataset)+' · '+esc(entry.prompt)+' · <code>'+esc(entry.promptHash.slice(0,10))+'</code></p>'+
    (entry.sampling?'<p><strong>Candidate inference settings</strong> · '+esc(formatSampling(entry.sampling))+'</p>':'')+'<p><strong>'+esc(entry.comparison)+'</strong></p>'+seriesMarks(entry,reference)+
    '<div class="row">'+link("Open original report","history/"+encodeURIComponent(entry.runId),"link")+
    (reference || entry.baseline?"":'<button class="link" type="button" data-series-action="baseline"'+actions+'>Pin as baseline</button>'+
      '<button class="link" type="button" data-series-action="remove"'+actions+'>Remove from series</button>')+'</div></article>';
}
function seriesPaging(series:UiRunSeries) {
  if(series.pages<=1)return "";
  const path="series/"+encodeURIComponent(series.id)+"/";
  return '<nav class="row" aria-label="Series pages">'+
    (series.page>1?link("Previous",path+(series.page-1),"link"):"")+
    ' Page '+series.page+' of '+series.pages+' '+
    (series.page<series.pages?link("Next",path+(series.page+1),"link"):"")+'</nav>';
}
function automaticSeriesPage(series:UiRunSeries) {
  const base=series.baselineEntry,versions=series.versions ?? [];
  const baseline=state.runs.find(run=>run.id===base.runId);
  const versionRows=versions.map(({runId,status,created,lineage})=>{
    const parent=lineage.parentRunId;
    const parentVersion=parent?state.runs.find(run=>run.id===parent)?.lineage?.version:undefined;
    const receipts=series.entries.filter(entry=>entry.runId===runId);
    return '<section class="run-version-receipts" data-version="'+esc(lineage.version)+'"><div class="bar"><h3>'+
      esc(runVersionLabel(lineage,!!baseline?.fixture))+'</h3>'+tag(status,true)+'</div><p>'+esc(displayTime(created))+
      (parent?' · Based on '+link(esc(parentVersion?'v'+parentVersion:'run '+parent.slice(0,8)),"run/"+encodeURIComponent(parent),"link"):"")+
      ' · '+link("Open report","run/"+encodeURIComponent(runId),"link")+'</p>'+
      (receipts.length?receipts.map(e=>seriesEntry(e,series.id,qualifiedAgentName(base.model,base.provider))).join(""):'<p>No candidate scores recorded yet.</p>')+'</section>';
  }).join("");
  return link("← Run history","history/"+encodeURIComponent(base.runId)+"/"+encodeURIComponent(series.id),"link")+
    heading("Run history",series.name,(baseline?.fixture?"Fixture versions":"Run versions")+" · "+(series.versionCount ?? versions.length))+
    seriesCorrelation(series.id)+'<p>Score reference candidate · '+
    link(esc(qualifiedAgentName(base.model,base.provider)),"run/"+encodeURIComponent(base.runId),"link")+' · Baseline v1</p>'+
    seriesScoreSummary(series)+versionRows+seriesPaging(series);
}
async function seriesPage(key?:string,fromRun?:string) {
  const title=heading("Workbench","Curated series","Choose saved runs and a reference candidate for a custom comparison.");
  if(typeof api.listRunSeries!=="function")return title+'<p>Save your work, quit DASH, and reopen the updated app to use Run series.</p>';
  const currentSeries=key && key!=="add" ? await api.openRunSeries(key,fromRun?Number(fromRun):1) : null;
  if(currentSeries?.automatic)return automaticSeriesPage(currentSeries);
  const series=(await api.listRunSeries()).filter(item=>!item.automatic);
  const runs=state.runs.filter(r=>r.status!=="running" && r.status!=="queued");
  const selected=runs.find(r=>r.id===fromRun) ?? runs[0];
  const candidates=selected ? await api.runSeriesCandidates(selected.id) : [];
  const links=series.map(s=>link(esc(s.name)+" · "+s.members+" · "+esc(s.id.slice(0,8)),"series/"+encodeURIComponent(s.id),"link")).join(" ");
  const roster=candidates.map(c=>opt(c.id,c.model+" · "+c.id,null)).join("");
  const target=currentSeries?'<input type="hidden" name="series" value="'+esc(currentSeries.id)+'">':
    '<label class="field">Series<select name="series">'+opt("","Create a new series","")+series.map(s=>opt(s.id,s.name,null)).join("")+'</select></label>';
  const form=selected?'<form class="panel series-form" data-series-form data-request="'+crypto.randomUUID()+'"><h3>'+
    (currentSeries?"Add a saved candidate":"Choose a baseline or add a saved candidate")+'</h3>'+target+
    (!currentSeries?'<label class="field" data-series-name>New series name<input name="seriesName" maxlength="100" required placeholder="Bearing inspection revisions"></label>':'')+
    '<label class="field">Saved run<select name="seriesRun">'+runs.map(r=>opt(r.id,r.title+" · "+displayTime(r.created)+" · "+r.id.slice(0,8),selected.id)).join("")+'</select></label>'+
    '<label class="field">Candidate<select name="seriesCandidate" required>'+roster+'</select></label>'+
    '<label data-series-peer '+(candidates.length>1?"":"hidden")+'><input type="checkbox" name="includePeers" checked> Include the other candidate from this run</label>'+
    '<label class="field">Deployment label (optional)<input name="versionLabel" maxlength="100" placeholder="Inspection agent v2"></label>'+
    '<button type="submit">'+(currentSeries?"Add to series":"Create series with baseline")+'</button><p role="status"></p></form>':
    '<p>Finish a Quick compare or Dataset run, then choose a saved candidate here.</p>';
  return title+(links?'<nav class="row" aria-label="Saved run series">'+links+(currentSeries?link("New series","series/add","link"):"")+'</nav>':'')+
    (currentSeries?'<div class="bar"><h2>'+esc(currentSeries.name)+'</h2></div><p>Correlation ID <code>'+esc(currentSeries.id)+'</code></p>'+
      '<p>Baseline · '+link(esc(currentSeries.baselineEntry.model),"history/"+encodeURIComponent(currentSeries.baselineEntry.runId),"link")+'</p>'+
      (currentSeries.pendingReceipts?'<p role="status">'+esc(currentSeries.pendingReceipts)+(currentSeries.pendingReceipts===1?' finished run still needs':' finished runs still need')+' a series entry. '+btn("Retry saved entries","retry-read","quiet")+'</p>':"")+
      seriesScoreSummary(currentSeries)+bar("Original run receipts")+
      currentSeries.entries.map(entry=>seriesEntry(entry,currentSeries.id)).join("")+
      seriesPaging(currentSeries):"")+form;
}
document.addEventListener("change",async event=>{
  const field=event.target;
  if(!(field instanceof HTMLSelectElement))return;
  if(field.matches("[data-series-measure]") && displayedSeries){
    const host=field.closest(".series-overview");
    if(host){host.outerHTML=seriesScoreSummary(displayedSeries,field.value);document.querySelector<HTMLSelectElement>("[data-series-measure]")?.focus();}
    return;
  }
  const form=field.form;
  if(!form?.matches("[data-series-form]") || form.dataset.saving)return;
  const submit=requireElement("button[type=submit]",HTMLButtonElement,form);
  if(field.name==="series"){
    const name=requireElement("input[name=seriesName]",HTMLInputElement,form);
    name.required=!field.value;
    requireElement("[data-series-name]",HTMLLabelElement,form).hidden=!!field.value;
    submit.textContent=field.value?"Add to series":"Create series with baseline";
  }
  if(field.name!=="seriesRun")return;
  const runId=field.value,candidates=requireElement("select[name=seriesCandidate]",HTMLSelectElement,form);
  candidates.replaceChildren();submit.disabled=true;
  try {
    const options=await api.runSeriesCandidates(runId);
    if(form.isConnected && field.value===runId){
      candidates.innerHTML=options.map(c=>opt(c.id,c.model+" · "+c.id,null)).join("");
      requireElement("[data-series-peer]",HTMLLabelElement,form).hidden=options.length<2;
      submit.disabled=!options.length;
    }
  } catch(error){if(form.isConnected && field.value===runId)message(errorText(error));}
});
document.addEventListener("submit",async event=>{
  const f=event.target;
  if(!(f instanceof HTMLFormElement) || !f.matches("[data-series-form]"))return;
  event.preventDefault();
  if(f.dataset.saving || !f.reportValidity())return;
  const field=(name:string)=>formText(f,name);
  const peers=requireElement("input[name=includePeers]",HTMLInputElement,f);
  const id=field("series"), common={includePeers:peers.checked && !peers.closest("label")?.hidden,runId:field("seriesRun"),candidateId:field("seriesCandidate"),label:field("versionLabel")};
  const action:UiSeriesAction=id?{action:"attach",id,...common}:{action:"create",id:f.dataset.request ?? "",name:field("seriesName"),...common};
  const controls=Array.from(f.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLButtonElement>("input:enabled,select:enabled,button:enabled"));
  f.dataset.saving="true";
  for(const control of controls)control.disabled=true;
  try{
    const saved=await api.saveRunSeries(action);
    if(!f.isConnected)return;
    const destination="#series/"+encodeURIComponent(saved);
    if(location.hash===destination) await render();else location.hash=destination;
  }catch(error){if(f.isConnected){delete f.dataset.saving;for(const control of controls)control.disabled=false;requireElement("[role=status]",HTMLParagraphElement,f).textContent=errorText(error);}}
});
document.addEventListener("click",async event=>{
  const el=event.target instanceof Element ? event.target.closest<HTMLButtonElement>("[data-series-action]"):null;
  if(!el)return;
  const {seriesAction:action,seriesId:id,memberRun:runId,memberCandidate:candidateId}=el.dataset;
  if(!id || !runId || !candidateId || (action!=="baseline" && action!=="remove"))return;
  el.disabled=true;
  try{await api.saveRunSeries({action,id,runId,candidateId});if(el.isConnected)await render();}
  catch(error){if(el.isConnected){el.disabled=false;message(errorText(error));}}
});
