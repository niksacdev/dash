"use strict";
interface ScoreCriterion {key:string;label:string;rule:string}
interface DraftWeights {enabled:boolean;rows:UiWeights}
const cardSuggestions=new Map<string,Map<string,{priority:number;reason:string}>>();
function cardScope(mode:UiMode){return mode==="quick"?"prompt:"+(workflows.quick.approved?.id ?? ""):activeDatasetGraderScope();}
function scoreCriteria(mode:UiMode):ScoreCriterion[]{
  const plan=mode==="quick"?quickGradePlan():undefined;
  const options=mode==="quick"?plan?.options:datasetGradingChoices;
  if(!options)return [];
  const payload=mode==="quick"?quickGradePayload(plan):undefined;
  if(payload?.inspectionOnly)return [];
  const picked=new Set(payload?.graderIds ?? datasetGradeSelection(activeDatasetGraderScope()));
  const rows:ScoreCriterion[]=[];
  for(const g of [...options.automatic,...options.available.filter(g=>picked.has(g.id))]){
    if(options.diagnosticIds?.includes(g.id) || (g.type==="catalog" && ["response-present","completion","json-valid"].includes(g.ruleKey ?? "")))continue;
    if(!rows.some(r=>r.key===g.id))rows.push({key:g.id,label:g.name+" v"+g.version,rule:g.criteria});
  }
  payload?.measureGraders?.forEach((m,index)=>{
    if(m.kind==="rubric")rows.push({key:"@measure/"+index,label:m.metric,rule:m.criteria ?? m.metric});
  });
  if(payload?.outcomeRubric)rows.push({key:"@outcome",label:"Combined outcome rubric",rule:payload.outcomeRubric.criteria});
  if(mode==="quick" && payload?.caseJudgeId)rows.push({key:"@case",label:gdpvalScoreName,rule:"The independent judge applies the selected source criteria to the written response."});
  if(mode==="dataset"){
    const d=dataset();
    if(d && pack()?.kind!=="reference")rows.unshift({key:"@scenario",label:"Scenario check",rule:"All checks in the pinned scenario policy. Set its weight to zero if separate criteria already measure the same outcome."});
    else if(d && datasetScoringMethod(d)==="exact-reference")rows.unshift({key:"@scenario",label:"Exact reference match",rule:"The saved case answer must match its verified reference."});
    else if(d && datasetScoringMethod(d)==="case-judge")rows.push({key:"@case",label:gdpvalSnapshot(d)?gdpvalScoreName:"Case reference and rubric",rule:gdpvalSnapshot(d)?"The independent judge applies each case’s published written-content criteria.":"Opik G-Eval applies each case’s rubric and SME evidence."});
  }
  return rows;
}
function apportion(criteria:ScoreCriterion[],hints?:Map<string,{priority:number}>):UiWeights{
  if(!criteria.length)return [];
  const ranks=criteria.map(c=>hints?.get(c.key)?.priority ?? 1);
  const total=ranks.reduce((a,b)=>a+b,0),points=ranks.map(r=>Math.floor(r*100/total));
  const order=ranks.map((r,i)=>({i,left:r*100%total})).sort((a,b)=>b.left-a.left || a.i-b.i);
  for(const {i} of order.slice(0,100-points.reduce((a,b)=>a+b,0)))points[i]++;
  return criteria.map((c,i)=>({key:c.key,weight:points[i],mandatory:false}));
}
// The live scorecard stays authoritative when browser storage is full or read-only.
const activeScorecards:Partial<Record<UiMode,{scope:string;value:DraftWeights|null}>>={};
function installScorecardDraft(mode:UiMode,scope:string,value:DraftWeights|null){
  activeScorecards[mode]={scope,value};
  try{
    if(value)localStorage.setItem(scopedStorage("dash.weights.1."+scope,mode),JSON.stringify(value));
    else localStorage.removeItem(scopedStorage("dash.weights.1."+scope,mode));
    return true;
  }catch{return false;}
}
function draftCard(mode:UiMode,criteria=scoreCriteria(mode)):DraftWeights{
  const scope=cardScope(mode),initial=apportion(criteria,cardSuggestions.get(graderRunKey(scope,mode)));
  try{
    const active=activeScorecards[mode];
    const raw:unknown=active?.scope===scope?active.value:JSON.parse(localStorage.getItem(scopedStorage("dash.weights.1."+scope,mode)) ?? "null");
    if(isRecord(raw) && Array.isArray(raw.rows) && typeof raw.enabled==="boolean"){
      const saved=raw.rows.filter((r:unknown):r is UiWeights[number]=>isRecord(r) && typeof r.key==="string" && typeof r.weight==="number" && Number.isInteger(r.weight) &&
        r.weight>=0 && r.weight<=100 && typeof r.mandatory==="boolean");
      return {enabled:raw.enabled,rows:initial.map(r=>({...(saved.find(v=>v.key===r.key) ?? r)}))};
    }
  }catch{/* A damaged draft can be rebuilt from current selections. */}
  return {enabled:false,rows:initial};
}
function scorecardIssue(mode:UiMode):string{
  const d=draftCard(mode);
  if(!d.enabled)return "";
  if(state.scorecardVersion!==1)return "Restart the updated DASH app to run a weighted rubric. Your draft is saved.";
  if(!d.rows.length)return "Choose a business grader or turn off weighted scoring.";
  if(mode==="quick" && quickGradePayload(quickGradePlan()).measureGraders?.some(m=>m.kind==="skip"))return "Map each approved measure before using weighted scoring.";
  return d.rows.reduce((s,r)=>s+r.weight,0)===100?"":"Allocate exactly 100 points before starting.";
}
function launchWeights(mode:UiMode){
  const issue=scorecardIssue(mode);
  if(issue)throw Error(issue);
  const d=draftCard(mode);
  return d.enabled?{scorecard:d.rows}:{};
}
function weightFields(criteria:ScoreCriterion[],rows:UiWeights){
  const values=new Map(rows.map(r=>[r.key,r]));
  return criteria.map(c=>{
    const r=values.get(c.key);
    if(!r)return "";
    return '<div class="weight-row" data-weight-key="'+esc(c.key)+'"><div><strong>'+esc(c.label)+'</strong><details><summary>Scoring rule</summary><p>'+esc(c.rule)+'</p></details></div>'+
      '<label>Points <input type="number" min="0" max="100" step="1" required data-points aria-label="'+esc(c.label+' points')+'" value="'+r.weight+'"></label>'+
      '<label><input type="checkbox" data-gate '+(r.mandatory?'checked':'')+'> Mandatory</label></div>';
  }).join("");
}
function launchScorecard(mode:UiMode){
  const criteria=scoreCriteria(mode),d=draftCard(mode,criteria),hints=cardSuggestions.get(graderRunKey(cardScope(mode),mode));
  const source=usesGdpvalScoring(mode);
  return '<section class="panel sc-panel" data-card-mode="'+mode+'"><div class="setup-help-heading"><label><input type="checkbox" data-weight-toggle '+(d.enabled?'checked':'')+'> '+(source?'Weight scores across graders':'Weighted scenario rubric')+'</label>'+setupHelp(mode+"-weight","Explain grader weights and pass thresholds","A grader worth 40 points contributes 30 points when it earns 75% credit. With an 80% pass threshold the check still falls short. A mandatory check must pass on every case.")+'</div>'+
    (source?'<p class="wf-hint">The GDPval grader uses the original published points. These optional weights combine its score with other grader scores.</p>':'')+
    (d.enabled?'<p>Allocate 100 points. A mandatory check must pass on every case.</p>'+weightFields(criteria,d.rows)+
      '<p role="status">'+esc(scorecardIssue(mode) || "100 points allocated")+'</p>'+
      '<button type="button" class="quiet" data-weight-reset>'+esc(hints?.size?"Apply suggested weights":"Split points equally")+'</button>'+
      (hints?.size?'<details><summary>Why these weights</summary>'+criteria.flatMap(c=>{const hint=hints.get(c.key);return hint?['<p>'+esc(c.label+' · '+hint.reason)+'</p>']:[];}).join("")+'</details>':""):"")+'</section>';
}
function refreshScorecard(mode:UiMode){
  const el=document.querySelector<HTMLElement>('[data-card-mode="'+mode+'"]');
  if(el)el.outerHTML=launchScorecard(mode);
}
function changeCard(el:HTMLInputElement|HTMLButtonElement){
  const host=el.closest<HTMLElement>("[data-card-mode]");
  if(!host || !isRunMode(host.dataset.cardMode))return;
  const mode=host.dataset.cardMode,scope=cardScope(mode),criteria=scoreCriteria(mode),d=draftCard(mode,criteria);
  if(el.matches("[data-weight-reset]"))d.rows=apportion(criteria,cardSuggestions.get(graderRunKey(scope,mode)));
  else if(el instanceof HTMLInputElement && el.matches("[data-weight-toggle]"))d.enabled=el.checked;
  else if(el instanceof HTMLInputElement){
    const r=d.rows.find(v=>v.key===el.closest<HTMLElement>("[data-weight-key]")?.dataset.weightKey);
    if(!r)return;
    if(el.matches("[data-gate]"))r.mandatory=el.checked;
    else if(el.matches("[data-points]")){
      if(!el.validity.valid){el.reportValidity();el.value=String(r.weight);return;}
      r.weight=el.valueAsNumber;
    }else return;
  }
  if(!installScorecardDraft(mode,scope,d))message("Scorecard changed for this run. Choose Save draft to keep it on this device.");
  if(mode==="quick")updateQuickGradingControls();else updateDatasetGradingControls();
}
document.addEventListener("change",event=>{if(event.target instanceof HTMLInputElement && event.target.closest("[data-card-mode]"))changeCard(event.target);});
document.addEventListener("click",event=>{if(event.target instanceof HTMLButtonElement && event.target.matches("[data-weight-reset]"))changeCard(event.target);});
function reportCriteria(run:UiRunDetail,r:UiReport):ScoreCriterion[]{
  return r.metrics.filter(m=>!m.informational).map(m=>({key:m.builtIn?"@scenario":m.id,label:m.label,
    rule:run.manifest.graders.find(g=>g.id===m.id)?.criteria ?? "Pinned scenario scoring policy"}));
}
function pointsLabel(score:number|null){return score===null?"Incomplete":(score*100).toLocaleString(undefined,{maximumFractionDigits:2})+" / 100";}
function cardBreakdown(card:UiScorecard,report:UiReport){
  const metrics=new Map(report.metrics.map(m=>[m.builtIn?"@scenario":m.id,m]));
  const names=new Map([...metrics].map(([k,m])=>[k,m.label]));
  names.set("@false-accept","Unsafe acceptance");
  return card.lanes.map(lane=>{
    const name=report.candidates.find(c=>c.id===lane.candidateId)?.label ?? lane.candidateId;
    const problems=[...lane.failed.map(v=>"Failed mandatory check · "+(names.get(v.key) ?? v.key)+" · "+v.caseId),...lane.missing.map(v=>"Unscored · "+(names.get(v.key) ?? v.key)+" · "+v.caseId)];
    const lines=card.policy.rows.map(row=>{
      const metric=metrics.get(row.key),absent=new Set(lane.missing.filter(m=>m.key===row.key).map(m=>m.caseId));
      const scores=(metric?.caseScores ?? []).flatMap(c=>{
        const score=c.values.find(v=>v.candidateId===lane.candidateId)?.score;
        return score==null || absent.has(c.caseId)?[]:[score];
      });
      const points=!scores.length || scores.length!==report.caseCount?"Unscored · "+scores.length+" / "+report.caseCount+" cases":
        (scores.reduce((sum,v)=>sum+v,0)*row.weight/scores.length).toLocaleString(undefined,{maximumFractionDigits:2})+" / "+row.weight;
      return [esc(metric?.label ?? row.key),esc(points),row.mandatory?"Mandatory":"—"];
    });
    return '<section class="card"><h4>'+esc(name)+' · '+esc(pointsLabel(lane.score))+'</h4><p>'+lane.scoredCases+' / '+report.caseCount+' cases scored</p>'+
      (problems.length?'<ul>'+problems.map(p=>'<li>'+esc(p)+'</li>').join("")+'</ul>':"")+table(["Criterion","Mean points","Gate"],lines)+
      '<details><summary>Points by case</summary>'+table(["Case","Total"],lane.cases.map(c=>[esc(c.caseId),esc(pointsLabel(c.score))]))+'</details></section>';
  }).join("");
}
function scorecardReport(run:UiRunDetail,r:UiReport){
  const criteria=reportCriteria(run,r);
  if(!criteria.length || run.status!=="completed" || run.manifest.inspectionOnly || run.manifest.measureGraders?.some(m=>!m.graderId))return "";
  const fields=weightFields(criteria,r.scorecard?.policy.rows ?? apportion(criteria));
  return (r.scorecard?'<section><h3>Approved scorecard</h3>'+cardBreakdown(r.scorecard,r)+'</section>':"")+
    '<details class="er-policy"><summary>Reweight saved scores</summary><p>Save a separate comparison using these same answers and grader receipts. No model calls.</p>'+
    '<form data-reweight-run="'+esc(run.manifest.id)+'">'+fields+'<button type="submit">Save weighted comparison</button><p role="status"></p></form></details>'+
    (run.scorecardReviewIssue?'<p role="status">'+esc(run.scorecardReviewIssue)+'</p>':"")+
    (run.scorecardReviews ?? []).map(v=>'<details class="er-policy"><summary>Weighted comparison · '+esc(displayTime(v.created))+' · '+esc(v.card.policy.id.slice(0,8))+'</summary><p>'+esc(v.summary)+
      (v.winnerId?' '+esc(r.candidates.find(c=>c.id===v.winnerId)?.label ?? ""):"")+'</p>'+cardBreakdown(v.card,r)+'</details>').join("");
}
document.addEventListener("submit",async e=>{
  const form=e.target;
  if(!(form instanceof HTMLFormElement) || !form.matches("[data-reweight-run]"))return;
  e.preventDefault();
  const run=form.dataset.reweightRun,button=form.querySelector("button"),status=form.querySelector('[role="status"]');
  if(!run || !button || button.disabled || !status)return;
  const weights=Array.from(form.querySelectorAll<HTMLElement>("[data-weight-key]"),row=>({key:row.dataset.weightKey ?? "",weight:requireElement("[data-points]",HTMLInputElement,row).valueAsNumber,mandatory:requireElement("[data-gate]",HTMLInputElement,row).checked}));
  if(weights.reduce((s,r)=>s+r.weight,0)!==100){status.textContent="Allocate exactly 100 points.";return;}
  const same=currentVisit();button.disabled=true;
  if(typeof api.reweightScorecard!=="function"){status.textContent="Restart the updated DASH app to reweight saved scores.";button.disabled=false;return;}
  try{await api.reweightScorecard({run,weights});if(same())await render();}
  catch(error){status.textContent=errorText(error);button.disabled=false;}
});
