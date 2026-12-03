"use strict";

function wholeCaseRule(m:UiManifest) {
  if(m.mode!=="dataset" || !m.pack || m.datasetScorer==="selected-graders")return null;
  if(m.datasetScorer==="exact-reference")return "Exact reference match";
  return m.pack.kind==="reference" ? null : "Full-case pass rate";
}

function failureReasons(result:UiResult):string[] {
  const reasons=new Set(result.score?.reasons ?? []);
  if(reasons.has("Response is invalid JSON")) {
    // Field checks cannot run until the scorer can read the top-level object.
    reasons.delete("Expected a JSON object");
    reasons.delete("Response is invalid JSON");
    reasons.add(result.output?.trimStart().startsWith("```") ?
      "JSON format · response starts with a Markdown fence" : "JSON format · response could not be parsed");
  }
  return reasons.size ? [...reasons] : ["Failure reason unavailable"];
}

function scenarioResults(run:UiRunDetail) {
  const m=run.manifest,rule=wholeCaseRule(m);
  if(!rule)return "";
  const scoredCases=new Set(m.caseIds);
  const failureGroups=new Map<string,Map<string,{count:number;index:number}>>();
  const outcomes=m.candidates.map(candidate=>{
    const records=run.results.filter(r=>r.candidateId===candidate.id && scoredCases.has(r.caseId) && !r.error && !r.dispatchState && typeof r.score?.pass==="boolean");
    const passed=records.filter(r=>r.score?.pass).length;
    const countFlag=(field:"ready"|"falseAccept"|"review")=>{
      const observed=records.filter(r=>typeof r.score?.[field]==="boolean");
      if(!observed.length)return "Unmeasured";
      const count=observed.filter(r=>r.score?.[field]).length;
      const ratio=count+" / "+observed.length;
      return field==="review"?metricNumber(100*count/observed.length)+"% ("+ratio+")":ratio;
    };
    return {candidate,scored:records.length,passed,failed:records.length-passed,
      ready:countFlag("ready"),unsafe:countFlag("falseAccept"),review:countFlag("review")};
  });
  run.results.forEach((result,index)=>{
    if(result.error || result.dispatchState || result.score?.pass!==false || !scoredCases.has(result.caseId))return;
    for(const reason of failureReasons(result)){
      const counts=failureGroups.get(reason) ?? new Map<string,{count:number;index:number}>();
      const saved=counts.get(result.candidateId);
      counts.set(result.candidateId,{count:(saved?.count ?? 0)+1,index:saved?.index ?? index});
      failureGroups.set(reason,counts);
    }
  });
  const label=(c:UiModel)=>m.candidates.some(other=>c.id!==other.id && c.model===other.model)?c.id:c.model;
  const total=scoredCases.size;
  const summary=outcomes.map(row=>{
    const pct=row.scored ? metricNumber(100*row.passed/row.scored)+"%" : "Unscored";
    const end=total ? 100*row.passed/total : 0;
    const failed=total ? 100*row.failed/total : 0;
    return '<div class="outcome-row"><div class="chart-heading"><b>'+esc(label(row.candidate))+'</b><strong>'+pct+'</strong></div>'+
      '<svg class="outcome-stack" aria-hidden="true"><rect class="outcome-missing" width="100%" height="100%"/>'+
      '<rect class="outcome-pass" width="'+end+'%" height="100%"/><rect class="outcome-fail" x="'+end+'%" width="'+failed+'%" height="100%"/></svg>'+
      '<small>'+row.passed+' passed · '+row.failed+' failed · '+(total-row.scored)+' unscored</small></div>';
  }).join("");
  const reasons=[...failureGroups].sort((a,b)=>{
    const sum=(entries:Map<string,{count:number}>)=>Array.from(entries.values()).reduce((n,item)=>n+item.count,0);
    return sum(b[1])-sum(a[1]) || a[0].localeCompare(b[0]);
  });
  const columns=["Recorded reason",...outcomes.map(row=>label(row.candidate))];
  const reasonRows=reasons.map(([reason,counts])=>[esc(reason),...outcomes.map(row=>{
    const item=counts.get(row.candidate.id);
    return item ? link(item.count+" "+(item.count===1?"case":"cases"),"run/"+encodeURIComponent(m.id)+"/"+item.index,"link") : "—";
  })]);
  const failures=reasons.length ? '<h4>Why cases failed</h4><p>A case can fail several checks. Select a count to inspect a saved example.</p>'+
    table(columns,reasonRows.slice(0,3))+(reasonRows.length>3?'<details class="routing-summary"><summary>More failure reasons ('+(reasonRows.length-3)+')</summary>'+table(columns,reasonRows.slice(3))+'</details>':"") : "";
  const pack=m.pack;
  const accept=pack?.accept ?? "accept",alternate=pack?.review ?? "review";
  const routing=rule==="Full-case pass rate" ? '<details class="routing-summary"><summary>Scenario routing</summary>'+
    '<p>The scenario flags a case for '+esc(alternate)+' when a required check fails or the answer does not propose '+esc(accept)+'. A correct '+esc(alternate)+' decision can pass. Each fraction uses cases with a recorded flag. Subsequent human action is unmeasured.</p>'+
    table(["Model",pack?.metrics?.[0] ?? "Correct automatic decisions",pack?.metrics?.[1] ?? "Incorrect automatic decisions",pack?.metrics?.[2] ?? "Flag rate"],outcomes.map(r=>[esc(label(r.candidate)),r.ready,r.unsafe,r.review]))+'</details>' : "";
  return '<section class="panel scenario-outcomes"><h2>'+esc(rule)+'</h2><p>'+
    (rule==="Full-case pass rate"?"A case passes when every required scenario check passes.":"A case passes when its output matches the saved reference under the pinned exact-match rule.")+
    ' Percentages use scored cases. The bars cover all '+total+' planned cases per model.</p>'+summary+failures+routing+'</section>';
}
