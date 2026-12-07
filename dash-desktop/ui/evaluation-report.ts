"use strict";

const scorePercent = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? (value * 100).toLocaleString(undefined,{maximumFractionDigits:2})+"%" : "Unscored";
const scoreMethod = (method: UiReportMetric["method"]) => ({"deterministic":"Rule-based check","llm-judge":"LLM judge","opik-judge":"Opik G-Eval","opik-metric":"Opik metric","decision-model":"Decision model"}[method] || method);
function candidateDecision(field:string|null|undefined,output:string|undefined|null) {
  if (!field || !output) return "";
  try {
    const response:unknown=JSON.parse(output);
    const value=isRecord(response) && Object.hasOwn(response,field) ? response[field] : undefined;
    if (typeof value==="string" && value.trim()) return '<p><strong>Candidate decision</strong><br>'+esc(value)+'</p>';
  } catch {
    // The full saved response and its format check remain available below.
  }
  return '<p><strong>Candidate decision</strong><br>No decision was returned in <code>'+esc(field)+'</code>.</p>';
}
function missingGradeLabel(reason?:string):string {
  if(reason?.startsWith("Judge model unavailable"))return "Judge model unavailable";
  if(reason?.startsWith("Judge model on disk."))return "Judge model not loaded";
  if(reason?.startsWith("Judge readiness unverified.") || reason?.startsWith("Native decision judge unavailable or unverified."))return "Judge readiness unverified";
  return "Unscored";
}
function reportCandidateLabel(c: UiReportCandidate, candidates: UiReportCandidate[]) {
  const provider=agentIdProvider(c.id);
  const repeated=candidates.some(other=>other.id!==c.id && other.label===c.label && agentIdProvider(other.id)===provider);
  return repeated?c.id:qualifiedAgentName(c.label,provider);
}
function metricComparisons(metric: UiReportMetric, candidates: UiReportCandidate[]) {
  const scores = candidates.map(candidate => metric.values.find(value => value.candidateId === candidate.id));
  const first = scores[0]?.score;
  const equal = scores.length > 1 && typeof first === "number" && Number.isFinite(first) && scores.every(value => value?.score === first);
  return '<div class="er-score-lines">'+candidates.map((candidate, lane)=>{
    const v=scores[lane], label=reportCandidateLabel(candidate,candidates);
    const available=v?.availableCases;
    const display=v?.score==null && available!==0 ? "No comparable score" : scorePercent(v?.score);
    const coverage = v?.score==null ?
      (available==null ? "" : available===0 ? "No case grades recorded for this candidate" : available+" of "+metric.totalCases+" case grades recorded for this candidate") :
      v.passes+" passed · "+v.scoredCases+" matched"+(available!=null && available!==v.scoredCases ? " · "+available+" available for this candidate" : "");
    return '<div class="er-score-line"><span>'+esc(label)+'</span><strong>'+esc(display)+'</strong>'+
      comparisonTrack(label+' · '+metric.label, v?.score, 1, display, lane)+
      (coverage ? '<small>'+esc(coverage)+'</small>' : '')+'</div>';
  }).join("")+'</div>'+(equal?'<small class="er-equal">Equal scores on this measure</small>':'');
}
function variationComparison(report:UiReport) {
  if(!report.variationScores?.length)return "";
  const rows=report.variationScores.map(row=>{
    const candidate=report.candidates.find(c=>c.id===row.candidateId);
    const change=row.delta===null ? "Unavailable" : (row.delta*100).toLocaleString(undefined,{maximumFractionDigits:2,signDisplay:"exceptZero"})+" pp";
    return [esc(row.title)+"<br><small>"+esc(row.occupation)+"</small>",esc((row.conditions ?? [row.condition]).map(kind=>conditionNames[kind]).join(" + ")),
      esc(candidate?reportCandidateLabel(candidate,report.candidates):row.candidateId),scorePercent(row.control),scorePercent(row.variation),esc(change)];
  });
  return '<section class="er-outcomes" aria-labelledby="variation-comparison"><h3 id="variation-comparison">Control and variation scores</h3>'+
    '<p>Both cases use the same published written-content criteria. Change is the variation score minus the control score in percentage points.</p>'+
    table(["Source task","Condition","Candidate","Control","Variation","Change"],rows)+'</section>';
}
function outcomeBenchmarks(report: UiReport) {
  const rows=report.observedOutcomes || [];
  if (!rows.length) return "";
  return '<section class="er-outcomes"><h3>Observed outcomes</h3>'+table(["Measure",...report.candidates.map(c=>reportCandidateLabel(c,report.candidates))],rows.map(row=>
    [esc(row.label),...report.candidates.map((c,lane)=>{
      const value=row.values.find(v=>v.candidateId===c.id);
      if (!value || !Number.isFinite(value.count) || !value.total) return "Unmeasured";
      const display=value.count+" / "+value.total;
      return esc(display)+comparisonTrack(reportCandidateLabel(c,report.candidates)+' · '+row.label,value.count,value.total,display,lane)+(value.caseIds?.length ? "<details><summary>Cases</summary>"+esc(value.caseIds.join(", "))+"</details>" : "");
    })]))+'</section>';
}
function reportAssistance(r: UiReport) {
  const audit = r.assistance;
  if (!audit) return "";
  const stages = [audit.analyzer, audit.reporter].filter(s => s.model);
  if (!stages.length) return '<p class="muted">'+esc(audit.reason || "")+'</p>';
  const stageLabel = (s: UiReportStage) => esc(s.name)+' · '+esc(s.model)+' · '+(s.status==="verified"?"verified":"used fixed scoring");
  const evidence = audit.citations.map(c => {
    const metric = r.metrics.find(m=>m.id===c.metricId);
    const scores = c.values.map(v=>{
      const model = r.candidates.find(c=>c.id===v.candidateId);
      return esc(model ? reportCandidateLabel(model,r.candidates) : v.candidateId)+' '+esc(scorePercent(v.score));
    });
    let finding: string;
    if (c.observation === "first_higher" || c.observation === "second_higher") {
      const leader = r.candidates[c.observation === "first_higher" ? 0 : 1];
      finding = leader ? reportCandidateLabel(leader,r.candidates)+" scored higher on this case." : "";
    } else {
      finding = { equal: "The candidates tied on this case.", missing: "A case score is missing.", single: "One candidate was scored." }[c.observation];
    }
    return '<li><strong>'+esc(metric?.label ?? c.metricId)+'</strong> · '+esc(c.caseId)+'<br>'+esc(finding)+' '+scores.join(' / ')+'</li>';
  });
  return '<details class="er-policy"><summary>Local agent review'+(evidence.length?' · '+evidence.length+' case '+(evidence.length===1?'highlight':'highlights'):'')+'</summary><p>'+
    stages.map(stageLabel).join('<br>')+'</p>'+(evidence.length?'<ul>'+evidence.join("")+'</ul>':'')+'</details>';
}
function reportEvidence(runId:string,index:number,missing=false,history=false) {
  const label=missing ? "See why cases have no comparable score" : "Case scores and rationale";
  if (history) return link(label,"run/"+encodeURIComponent(runId)+"/measure/"+index,"link");
  return '<details class="er-evidence" data-report-run="'+esc(runId)+'" data-metric-index="'+index+'"><summary>'+label+'</summary><div></div></details>';
}
let responseCase:{runId:string;index:number}|undefined;
function isReportChallenge(run:UiRunDetail) {
  return run.status==="completed" && run.report?.candidates.length===2 && ["winner","tie","mixed","unsafe"].includes(run.report.verdict);
}
function reviewFinding(review:UiSavedReview,report:UiReport) {
  const finding=review.finding;
  if(!finding)return "";
  const candidate=report.candidates.find(c=>c.id===finding.candidateId);
  if(finding.status==="higher" && candidate)return reportCandidateLabel(candidate,report.candidates)+" scored higher on this check.";
  return finding.status==="equal" ? "Both answers received the same score on this check." : "The grader could not establish comparable scores for this check.";
}
function requestedItemEvidence(receipt:UiCompletenessReceipt|undefined):string {
  if(!receipt?.items.length)return "";
  const present=receipt.items.filter(item=>item.pass===true).length;
  const absent=receipt.items.filter(item=>item.pass===false).length;
  const unresolved=receipt.items.length-present-absent;
  const counts=[present+" / "+receipt.items.length+" present",absent+" absent",...(unresolved?[unresolved+" unresolved"]:[])];
  const rows=receipt.items.map(item=>{
    const observed=item.decision;
    const status=item.pass===true?"Present":item.pass===false?"Absent":observed?"Uncertain":"Unscored";
    const provenance=observed?' · '+esc(observed.actualModel)+' · P(present) '+esc(observed.probabilityYes)+
      ' · fail ≤ '+esc(observed.failAt)+' · pass ≥ '+esc(observed.passAt):'';
    return '<li><strong>'+esc(item.requirement)+'</strong> · '+status+provenance+
      (item.reason && !observed?'<p>'+esc(gradingExplanation(item.reason))+'</p>':'')+'</li>';
  }).join("");
  return '<details class="er-evidence"><summary>Requested items · '+esc(counts.join(" · "))+'</summary><ul>'+rows+'</ul></details>';
}
const startGroupLabels:Record<UiStartGroup,string> = {
  warm:"Warm · already loaded", cold:"Cold · runtime loaded weights",
  unloaded:"Cold at check · on disk", unknown:"Start unknown",
};
const validTiming = (ms:unknown):ms is number => typeof ms==="number" && Number.isFinite(ms) && ms>=0;
function timingDuration(ms:number):string {
  return ms<1000 ? ms.toLocaleString(undefined,{maximumFractionDigits:1})+" ms" :
    (ms/1000).toLocaleString(undefined,{maximumFractionDigits:2})+" s";
}
function timingRows(rows:ReadonlyArray<readonly [string,unknown]>) {
  return rows.flatMap(([label,ms])=>validTiming(ms)
    ? ['<div><dt>'+esc(label)+'</dt><dd>'+esc(timingDuration(ms))+'</dd></div>'] : []).join("");
}
function timingSection(label:string,rows:string) {
  return rows?'<h5>'+esc(label)+'</h5><dl>'+rows+'</dl>':"";
}
function rateLimitNote(result:UiResult|undefined,provider:string) {
  const limit=result?.rateLimit ?? result?.agent?.rateLimit;
  if(!limit)return "";
  const operation=limit.operation==="agent_status_read"?"reading agent status":limit.operation==="agent_submission"?"submitting the agent case":"submitting the model request";
  const details=[provider+" returned HTTP 429 while "+operation+"."];
  if(limit.operation==="agent_status_read")details.push(limit.count+" rate-limit response"+(limit.count===1?"":"s")+" · "+limit.readRetries+" subsequent status read"+(limit.readRetries===1?"":"s")+".");
  if(validTiming(limit.retryAfterMs))details.push("Endpoint requested a wait of "+timingDuration(limit.retryAfterMs)+".");
  return '<p class="note">'+esc(details.join(" "))+'</p>';
}
function responseTimings(result:UiResult|undefined, model?:UiModel) {
  const t=result?.telemetry, total=t?.latency_ms, first=t?.first_token_ms, agent=isAgentLane(model) || !!result?.agent;
  const provider=agent?agentProviderName(result?.agent?.provider ?? model?.provider):model?.provider==="lmstudio"?"LM Studio":model?.provider==="ollama"?"Ollama":model?.provider || "Model endpoint";
  const ns=(n:unknown)=>validTiming(n)?n/1e6:undefined;
  const visible=validTiming(first) && (!validTiming(total) || first<=total) ? first : undefined;
  const runtime=agent?"":timingRows([["Model TTFT",t?.provider_first_token_ms],["Model load",validTiming(t?.load_ms)?t.load_ms:ns(t?.load_ns)],
    ["Prompt processing",ns(t?.prompt_ns)],["Generation",ns(t?.generation_ns)]]);
  const agentReceipt=result?.agent;
  const observedToolEnds=agentReceipt?.actions.filter(action=>action.phase==="completed" || action.phase==="failed");
  const subjectFacts=agent?traceFact("Reported model turns",agentReceipt?.turns?.length)+
    traceFact("Reported tool completions",agentReceipt?.traceCoverage!=="unavailable"?observedToolEnds?.length:undefined)+
    traceFact("Reported failed tool calls",agentReceipt?.traceCoverage!=="unavailable"?observedToolEnds?.filter(action=>action.phase==="failed").length:undefined)+
    traceFact("Tool trace coverage",agentReceipt?.traceCoverage):
    traceFact("Input tokens",t?.input_tokens ?? undefined)+traceFact("Output tokens",t?.output_tokens ?? undefined)+
    traceFact("Generation rate",validTiming(t?.tokens_per_second)?t.tokens_per_second.toLocaleString(undefined,{maximumFractionDigits:2})+" tokens/s":undefined);
  const harness=timingRows([["Time in DASH queue",result?.dashQueue?.waitMs],["Capacity check",t?.guardrail_ms],
    ["Residency lookup",t?.residency_check_ms],["Template recheck",t?.template_check_ms],["Earlier case checkpoint writes",result?.dashEvaluation?.checkpointMs]]);
  const grading=timingRows([["Evaluate and record grades",result?.dashEvaluation?.gradingMs],["Of grading time, judge-backed checks",result?.dashEvaluation?.judgeGradingMs]]);
  const observed=timingRows([[agent?"Request to confirmed agent answer":"Request to completion",total],
    ["Request to first visible output",visible],["First visible output to completion",validTiming(total) && validTiming(visible)?total-visible:undefined]]);
  const title=agent?"Agent case timing":startGroupLabels[startGroup(t?.start_evidence)];
  return '<details class="response-timing"><summary><span>'+esc(title)+'</span><strong>'+
    (validTiming(total)?esc(timingDuration(total))+' observed by DASH':'Case measurements')+'</strong></summary>'+
    timingSection(agent?"Agent execution · host reported":"Model runtime · provider reported",runtime+subjectFacts)+
    (!agent && !validTiming(t?.provider_first_token_ms) && model?.provider!=="d1-omni"?'<p>Model TTFT unreported.</p>':'')+
    timingSection("Grader execution",grading)+timingSection("Request observed by DASH",observed)+timingSection("DASH evaluation harness",harness)+rateLimitNote(result,provider)+
    (agent && !observed && !harness?'<p>No case durations were recorded.</p>':'')+
    (t?.start_evidence==="inventory-unloaded"?'<p>The runtime showed the model on disk before dispatch.</p>':'')+
    '</details>';
}
function runConcurrencySummary(m:UiManifest) {
  const plan=m.caseExecution;
  if(!plan)return "";
  const names={"lmstudio-instance":"LM Studio prediction slots","manual-setting":"Manual workspace setting","automatic-fallback":"Automatic limit for unreported capacity"};
  const targets=plan.targets.map(target=>{
    const c=m.candidates.find(candidate=>candidate.id===target.candidateId);
    const capacity=target.capacity;
    return [esc(candidateName(c,target.candidateId)),esc(target.limit),capacity?esc(names[capacity.source]+" · "+capacity.limit):"Source unrecorded"];
  });
  return '<details class="report-disclosure"><summary>DASH case concurrency · '+esc(plan.limit)+' maximum in flight</summary>'+
    '<p>'+esc(plan.basis==="agent-requests"?"Automatic agent request limit":plan.mode==="auto"?"Automatic workspace limit":"Manual workspace limit")+' · '+esc(plan.workspaceLimit)+'</p>'+
    table(["Candidate","Effective ceiling","Capacity source"],targets)+'</details>';
}
function inferenceDiagnostics(report:UiReport|null) {
  const diagnostics=report?.inferenceDiagnostics;
  if(!report || !diagnostics?.length)return "";
  const rows:string[][]=[];
  for(const candidate of diagnostics){
    const name=report.candidates.find(c=>c.id===candidate.candidateId)?.label ?? candidate.candidateId;
    const ratio=(label:string,count:number,total:number)=>rows.push([esc(name),label,esc(count)+" / "+esc(total)]);
    ratio("Final answers / assigned cases",candidate.confirmedAnswers,candidate.assignedCases);
    const stop=candidate.stopReasons,budget=candidate.outputBudget,structured=candidate.structuredOutput,agent=candidate.agentTraces;
    if(stop)ratio("Length stops / known stops",stop.length,stop.known);
    if(budget)ratio("Reached output reserve / measured budgets",budget.reached,budget.measured);
    if(structured)ratio("Valid outputs / schema checks",structured.valid,structured.checked);
    if(agent){
      ratio("Complete tool traces / admitted agent cases",agent.completeCases,agent.admittedCases);
      if(agent.toolClosures)ratio("Successful tool calls / observed terminal tool events",agent.toolClosures.successful,agent.toolClosures.observed);
    }
  }
  const pairs=report.pairedVerdicts;
  const second=report.candidates[1],first=report.candidates[0];
  const transitions=pairs?.length && first && second?'<h4>Paired verdict changes</h4><p>'+esc(second.label)+' compared with '+esc(first.label)+'. Only cases scored by the same check on both candidates are paired.</p>'+
    table(["Grading criterion","Paired cases","Gained a pass","Lost a pass","Same verdict"],pairs.map(pair=>[
      esc(report.metrics.find(m=>m.id===pair.metricId)?.label ?? pair.metricId),esc(pair.paired),esc(pair.gained),esc(pair.lost),esc(pair.unchanged),
    ])):"";
  return '<details class="report-disclosure"><summary>Inference reliability and paired results</summary>'+
    table(["Candidate","Measurement","Count / eligible observations"],rows)+transitions+'</details>';
}

function harnessRunMeasurements(m:UiManifest) {
  const t=m.harnessTiming;
  if(!t)return "";
  const rows=timingRows([["Total run execution",t.executionMs],["With an external adapter active",t.externalAdapterMs],["Outside measured external adapters",t.outsideExternalAdapterMs],["Run preflight",t.preflightMs],
    ["Report preparation",t.reportMs],["Expert review stage",t.expertReviewMs]]);
  if(!rows)return "";
  const roles=t.externalByRoleMs;
  const byRole=roles?timingRows([["Candidate",roles.candidate],["Grader",roles.judge],["Readiness checks",roles.readiness],
    ["Report generation",roles.report],["Expert review",roles.expertReview]]):"";
  return '<section class="response-timing"><h3>DASH evaluation harness</h3><dl>'+rows+'</dl>'+
    (byRole?'<details><summary>External adapter time by role</summary><dl>'+byRole+'</dl></details>':'')+
    '<p>External time counts each elapsed interval once, even when requests overlap. The remainder covers execution outside those adapters. Background publication has its own status.</p></section>';
}

function caseLaneIdentity(run:UiRunDetail,c:UiReportCandidate,candidates:UiReportCandidate[],caseId:string,result:UiResult|undefined) {
  const lane=run.manifest.candidates.findIndex(model=>model.id===c.id);
  const model=run.manifest.candidates[lane];
  const runtime=isAgentLane(model)?agentProviderName(model?.provider):model?.provider==="lmstudio"?"LM Studio":model?.provider==="ollama"?"Ollama":model?.section ?? model?.provider;
  const report=run.report;
  const score=report?.scorecard?.lanes.find(l=>l.candidateId===c.id)?.cases.find(row=>row.caseId===caseId)?.score;
  const gateFailed=report?.scorecard?.lanes.find(l=>l.candidateId===c.id)?.failed.some(g=>g.caseId===caseId);
  const grades=(report?.metrics ?? []).filter(metric=>!metric.informational)
    .map(metric=>metric.caseScores?.find(row=>row.caseId===caseId)?.values.find(value=>value.candidateId===c.id));
  const missing=grades.filter(g=>g?.pass==null).length;
  let resultLabel="No business score";
  if (result?.dispatchState) resultLabel="Final response unconfirmed";
  else if (result?.error) resultLabel=result.rateLimit || result.agent?.rateLimit ? "Endpoint request issue" :
    !result.dispatchedMessages && !result.agent ? "Case error · inspect trace" : "Response error · inspect trace";
  else if (!result) resultLabel="No saved response";
  else if (typeof score==="number" && Number.isFinite(score)) resultLabel=scorePercent(score)+" weighted score"+(gateFailed?" · mandatory check failed":"");
  else if (grades.length) resultLabel=grades.filter(g=>g?.pass===true).length+" / "+grades.length+" checks passed"+(missing?" · "+missing+" unscored":"");
  const flow=model?.flow;
  const duplicateLabel=flow && run.manifest.candidates.some(other=>other.id!==c.id && other.flow?.name===flow.name && other.flow.label===flow.label);
  const name=flow && !duplicateLabel ? flow.name+" · "+flow.label : isAgentLane(model)?candidateName(model):reportCandidateLabel(c,candidates);
  return {lane,runtime,name,resultLabel};
}
function racerHeader({lane,runtime,name,resultLabel}:ReturnType<typeof caseLaneIdentity>) {
  return '<header class="racer-header" data-livery="'+(lane===1?'teal':'scarlet')+'"><div class="racer-identity">'+
    '<span class="racer-lane">'+(lane<0?'Candidate':'Candidate '+(lane+1))+(runtime?' · '+esc(runtime):'')+'</span>'+
    '<h3>'+esc(name)+'</h3><p>This case · <strong>'+esc(resultLabel)+'</strong></p></div></header>';
}

function caseResponseCard(run:UiRunDetail,c:UiReportCandidate,candidates:UiReportCandidate[],caseId:string,detail=false,identity?:ReturnType<typeof caseLaneIdentity>,allowRegrade=true) {
  const report=run.report;
  const rows=(report?.metrics ?? []).filter(metric=>!metric.informational).map(metric=>({
    metric,values:metric.caseScores?.find(row=>row.caseId===caseId)?.values,
    pin:run.manifest.graders.find(g=>g.id===metric.id),
    measures:run.manifest.measureGraders?.filter(row=>row.graderId===metric.id) ?? [],
  }));
  const reviews=run.savedReviews?.filter(r=>r.caseId===caseId) ?? [];
  const responseIndex=run.results.findIndex(r=>r.candidateId===c.id && r.caseId===caseId);
  const result=run.results[responseIndex];
  const deployment=run.manifest.candidates.find(lane=>lane.id===c.id);
  const agent=isAgentLane(deployment);
  const observed=result && observationLabel(result);
  const partial=!!result?.dispatchState;
  const outputLabel=partial?"Partial candidate output":result?.error?"Output saved before the error":"Saved candidate response";
  const checks=rows.map(({metric,values,pin,measures})=>{
    const grade=values?.find(v=>v.candidateId===c.id);
    const judged=metric.method==="llm-judge" || metric.method==="opik-judge" || metric.method==="decision-model",decision=grade?.decision;
    const checkKind=judged?"LLM judge":pin?.type==="trajectory"?"Agent action check":pin && needsGraderReference(pin)?"Reference check":metric.method==="opik-metric"?"Opik metric":"Rule check";
    const observed=decision?.actualModel,requested=decision?.requestedModel ?? pin?.judge?.model ?? metric.judge;
    const alsoCandidate=judged && run.manifest.candidates.some(other=>{
      if(observed) {
        if(decision?.provider==="openrouter")return other.model===observed && (other.provider==="openrouter" || other.provider==="compatible" && other.endpoint?.startsWith("https://openrouter.ai/"));
        return other.model===observed && (["lmstudio","ollama","local"].includes(other.provider) ||
          (!!pin?.decision?.endpoint && other.provider==="compatible" && other.endpoint===pin.decision.endpoint));
      }
      return !!pin?.judge && (other.id===pin.judge.id || (other.provider===pin.judge.provider && other.model===pin.judge.model &&
        (!other.revision || !pin.judge.revision || other.revision===pin.judge.revision)));
    });
    const judgeIdentity=observed ? "Serving judge · "+observed+(requested && requested!==observed?" · Requested "+requested:"")+
      (decision?.fallbackReason?" · Alternate model used":"") : requested?"Pinned judge · "+requested:"";
    const required=pin ? [needsGraderReference(pin)?"held-out reference":"",pin.requiredEvidence?.includes("trajectory") || pin.type==="trajectory"?"observed agent steps":""].filter(Boolean) : [];
    const reference=run.manifest.mode==="quick" && run.hasQuickExpectedAnswer!==undefined ?
      (run.hasQuickExpectedAnswer?" · A held-out answer was saved for this run.":" · No held-out answer was saved for this run.") : "";
    const assessment=run.assessments?.find(a=>a.graderId===metric.id && a.candidate===c.id && a.caseId===caseId && a.source!=="saved-output");
    const judgeLimit=assessment?.rateLimit;
    const judgeLimitDetail=judgeLimit?'<p class="note">Grader endpoint returned HTTP 429 while submitting its judgment.'+
      (validTiming(judgeLimit.retryAfterMs)?' Reported retry delay · '+esc(timingDuration(judgeLimit.retryAfterMs))+'.':'')+'</p>':'';
    const score=grade?.score;
    const credit=score==null ? missingGradeLabel(grade?.reason) : gradeCreditLabel(score,
      metric.method==="opik-judge" || metric.method==="llm-judge" || !!grade?.completeness);
    const verdict=score==null || grade?.pass==null ? "" : grade.pass ? "Passed" : "Below threshold";
    return '<li class="er-result">'+(agent?'<small class="agent-check-kind">'+esc(checkKind)+'</small>':'')+'<div class="er-result-title"><h5>'+esc(metric.label+(pin?" v"+pin.version:""))+'</h5>'+
      '<div class="er-grade-number"><span>'+esc(judged?"Judge score":metric.method==="opik-metric"?"Metric score":"Rule score")+'</span><strong>'+esc(credit)+'</strong></div></div>'+
      '<div class="er-grade-meta">'+(verdict?'<strong data-verdict="'+(grade?.pass?"passed":"below")+'">'+verdict+'</strong>':'')+
      '<span>Pass threshold · '+esc(scorePercent(metric.threshold))+'</span>'+(validTiming(assessment?.elapsedMs)?'<span>Grader elapsed · '+esc(timingDuration(assessment.elapsedMs))+'</span>':'')+'</div>'+judgeLimitDetail+
      (measures.length?'<div class="er-grade-copy"><h6>Expected</h6>'+measures.map(row=>'<p>'+esc(row.criterion || row.metric)+'</p>').join('')+'</div>':'')+
      (grade?.reason?'<div class="er-grade-copy er-grade-evidence"><h6>'+esc(judged?"Recorded judge reason":"Recorded rule result")+'</h6><p>'+esc(gradingExplanation(grade.reason))+'</p></div>':'')+
      (agent?agentCheckedField(pin):"")+requestedItemEvidence(grade?.completeness)+
      (judgeIdentity?'<small class="er-judge-identity">'+esc(judgeIdentity)+(alsoCandidate?' · also a candidate in this run':'')+'</small>':'')+
      (alsoCandidate ? '<p>A candidate also judged this comparison. Choose an independent grader to review the saved responses.</p>' :
        judged && pin && run.conflictingReviewGraderIds?.includes(pin.id) ? '<p>The pinned judge configuration includes a candidate. Choose an independent grader to review the saved responses.</p>' : '')+
      (pin?'<details class="er-original-rule"><summary>Original scoring rule</summary>'+
        '<small>'+esc(required.length?'Requires '+required.join(" and "):pin.evidenceView==="answer-only"?"Uses candidate answer only":"No extra evidence required")+esc(reference)+'</small>'+
        (pin.producer?.expertLookup?expertLookupEvidence({expertLookup:pin.producer.expertLookup}):'')+
        (pin.occupationalJudge?'<h6>Occupational judge</h6><p>'+esc(pin.occupationalJudge.expert.occupation)+' · v'+esc(pin.occupationalJudge.expert.version)+'</p><pre>'+esc(pin.occupationalJudge.instructions)+'</pre>':'')+
        (pin.taskIntroduction?'<h6>Judge task introduction</h6><pre>'+esc(pin.taskIntroduction)+'</pre><h6>Evaluation criteria</h6>':'')+'<pre>'+esc(pin.criteria)+'</pre>'+checkpointList(pin.checkpoints)+'</details>':'')+
      expertReceiptLink(run,result,metric,grade)+'</li>';
  }).join("");
  const later=reviews.map(r=>{
    const receipt=r.grades.find(g=>g.candidate===c.id);
    return '<li class="er-result"><div class="er-result-title"><h5>'+esc(r.graderName+" v"+r.version)+'</h5><strong>'+esc(scorePercent(receipt?.value))+'</strong></div>'+
      (receipt?.pass!=null?' · '+(receipt.pass?"Passed":"Below threshold"):'')+
      '<small>'+esc(r.source+' · '+r.status)+(validTiming(receipt?.elapsedMs)?' · Grader elapsed '+esc(timingDuration(receipt.elapsedMs)):'')+'</small>'+
      (receipt?.reason?'<p>'+esc(gradingExplanation(receipt.reason))+'</p>':'')+requestedItemEvidence(receipt?.completeness)+'</li>';
  }).join("");
  const traced=expertTraceId(result);
  const below=rows.some(({metric,values})=>values?.some(v=>v.candidateId===c.id && v.pass===false && typeof v.score==="number" && v.score<metric.threshold));
  const actions=!detail && ((responseIndex>=0?link(run.manifest.candidates.some(m=>m.id===c.id && isAgentLane(m))?"Open agent journey":"Open response and trace","run/"+encodeURIComponent(run.manifest.id)+"/"+responseIndex,"link"):"")+
    (traced && result?.output?.trim() && !result.error && !result.dispatchState && !run.manifest.fixture && below?
      link("Review in Expert Log",expertListPath({status:"pending",trace:traced,page:0}),"link"):""));
  const links=actions?'<div class="er-response-actions">'+actions+'</div>':'';
  const answer='<section class="er-answer-section"><h4>'+(agent?"Agent response":"Model response")+'</h4>'+
    (partial?'<p><strong>'+esc(observed || "Final response unconfirmed")+'</strong> · Only the observed output is available.</p>':'')+
    (!partial && !result?.error ? candidateDecision(run.manifest.approvedPrompt?.schemaReview?.decisionField,result?.output) : "")+
    (result?.output?agent?savedAgentAnswer(result.output,outputLabel):'<pre class="'+(/^[{\[]/.test(result.output.trim())?'response-code':'response-prose')+'" tabindex="0" aria-label="'+outputLabel+'">'+esc(result.output)+'</pre>':'<p>No final answer was saved.</p>')+
    (result?.error?'<p>'+esc(result.error)+'</p>':'')+
    (!agent && !run.manifest.fixture ? responseTimings(result,deployment) : "")+(!agent?links:"")+
    '</section>';
  const grading=
    (agent?agentFormatCheck(run.manifest.approvedPrompt,result):'')+
    '<section class="er-grades-section"><h4>Original grader results</h4>'+
    (checks?'<ul class="er-result-list">'+checks+'</ul>':report?'<p>No business grader was pinned.</p>':'<p>Scores are unavailable for this saved response.</p>')+'</section>'+
    (later?'<section class="er-grades-section"><h4>Saved-answer review</h4><ul class="er-result-list">'+later+'</ul></section>' :'');
  const header=racerHeader(identity ?? caseLaneIdentity(run,c,candidates,caseId,result));
  if(agent){
    const grades=rows.map(row=>row.values?.find(value=>value.candidateId===c.id));
    const passed=grades.filter(grade=>grade?.pass===true).length,scored=grades.filter(grade=>grade?.pass!=null).length;
    const gradeSummary=scored?passed+" of "+scored+" passed"+(scored<grades.length?" · "+(grades.length-scored)+" unscored":""):grades.length?"Unscored":"No business score";
    const scope=(detail?"case":"lane")+"-"+candidates.findIndex(lane=>lane.id===c.id);
    const coverage=result?.output && !result.error && !result.dispatchState && report?agentGradeCoverage(rows,c.id,result.output,
      !allowRegrade?"":detail?'<button type="button" class="link" data-open-agent-regrade>Re-grade saved output</button>':
        link("Re-grade saved output","run/"+encodeURIComponent(run.manifest.id)+"/"+responseIndex+"/regrade","link")):"";
    if(!detail)return '<article class="er-response-card">'+header+answer+links+
      '<details class="report-disclosure"><summary>Agent trace and grader evidence</summary>'+
      agentJourney(scope,result,deployment,answer,grading,gradeSummary,false,run.manifest.approvedPrompt?.schemaReview?.decisionField,run.manifest.id)+coverage+'</details></article>';
    return '<article class="er-response-card'+(detail?' agent-case-card':'')+'">'+header+
      agentJourney(scope,result,deployment,answer,grading,gradeSummary,detail,run.manifest.approvedPrompt?.schemaReview?.decisionField,run.manifest.id)+coverage+links+'</article>';
  }
  return '<article class="er-response-card">'+header+answer+'<details class="report-disclosure"><summary>Grader scores and evidence</summary>'+grading+'</details></article>';
}
function liveCaseCells(run:UiRunDetail,candidate:UiModel,caseId:string):string[] {
  const partials=activeRunPartials(run);
  const active=partials.find(row=>row.candidateId===candidate.id && row.caseId===caseId);
  const index=run.results.findIndex(row=>row.candidateId===candidate.id && row.caseId===caseId);
  const result=run.results[index],saved=result && result.dispatchState!=="pending";
  const provider=agentProviderName(candidate.provider);
  const host=active?.agentProgress;
  const info:string[]=[];
  let stage:string;
  if(active?.grading){
    stage="Grading · "+active.grading.name+" v"+active.grading.version;
  }else if(saved){
    stage=result.error || result.dispatchState ? "Case needs review" : "Case result saved";
  }else if(active && isAgentLane(candidate)){
    stage=liveAgentStage(host,provider);
    if(host?.remoteRunId)info.push(contactSlot(host,candidate.id,active.caseId));
    if(host?.lastTool && host.lastPhase)info.push(esc("Latest tool event · "+host.lastTool+" "+host.lastPhase));
    if(host?.rateLimit?.operation==="agent_status_read")info.push(esc("Status checks rate limited · "+host.rateLimit.count+" (HTTP 429)"));
  }else if(active){
    stage=run.manifest.fixture?"Reading saved answer":receivedCandidateOutput(active.text,active.usage)?"Receiving model output":"Waiting for model response";
  }else if(run.caseQueueReady){
    stage="Queued in DASH";
    const limit=run.manifest.caseExecution?.limit;
    if(limit)info.push(esc(partials.length+" active in this run · run limit "+limit));
  }else{
    stage=run.partial?.stage?"Preparing evaluation report":"Preparing evaluation";
  }
  const remote=host?.remoteRunId ?? result?.agent?.remoteRunId;
  if(remote)info.push(esc(provider)+" run "+'<code>'+esc(remote)+'</code>');

  const start=active?.grading?.startedAt ?? active?.startedAt;
  if(start)info.push((active?.grading?"Grading elapsed ":"Case elapsed ")+planningClock(Date.parse(start)));
  if(saved){
    if(result.error || result.gradingError)info.push('<span class="live-case-error">'+esc(result.error || result.gradingError)+'</span>');
    info.push(link("Open case result","run/"+encodeURIComponent(run.manifest.id)+"/"+index,"link"));
  }
  return [esc(candidateName(candidate)),esc(stage),info.join("<br>") || "—"];
}
function responseComparison(run:UiRunDetail) {
  const report=run.report,ids=run.manifest.caseIds;
  const candidates=report?.candidates ?? run.manifest.candidates.map(c=>({id:c.id,label:c.model}));
  if(!ids.length || !candidates.length)return "";
  const index=responseCase?.runId===run.manifest.id && responseCase.index<ids.length ? responseCase.index : 0;
  const caseId=ids[index];
  const picker=ids.length>1?'<form data-response-pager><button type="button" aria-label="Previous case" data-case-step="-1" '+(index===0?'disabled':'')+'>←</button>'+
    '<label>Case <input type="number" name="caseNumber" aria-label="Case number" min="1" max="'+ids.length+'" value="'+(index+1)+'" required> of '+ids.length+'</label>'+
    '<button type="submit">Go to case</button><button type="button" aria-label="Next case" data-case-step="1" '+(index===ids.length-1?'disabled':'')+'>→</button></form>':'';
  if(run.manifest.mode==="dataset" && (run.status==="running" || run.status==="queued")){
    return '<section class="panel er-responses" data-response-case="'+esc(caseId)+'" data-case-index="'+index+'" aria-label="Live case status">'+
      '<div class="er-response-heading"><h2>Case status</h2><span>'+esc(caseId)+'</span>'+picker+'</div>'+
      table(["Candidate","Stage","Activity"],run.manifest.candidates.map(candidate=>liveCaseCells(run,candidate,caseId)))+'</section>';
  }

  const reviews=run.savedReviews?.filter(r=>r.caseId===caseId) ?? [];
  const lanes=candidates.map(candidate=>{
    const result=run.results.find(row=>row.candidateId===candidate.id && row.caseId===caseId);
    return {candidate,identity:caseLaneIdentity(run,candidate,candidates,caseId,result),elapsed:result?.telemetry?.latency_ms};
  });
  const cards=lanes.map(({candidate,identity})=>caseResponseCard(run,candidate,candidates,caseId,false,identity)).join("");
  const comparison=lanes.length>1?'<dl class="er-case-comparison" aria-label="Candidates for this case">'+lanes.map(({identity,elapsed})=>{
    const {name,resultLabel}=identity;
    return '<div><dt>'+esc(name)+'</dt><dd>'+esc(resultLabel)+
      (!run.manifest.fixture && validTiming(elapsed)?' · '+esc(timingDuration(elapsed))+' request':'')+'</dd></div>';
  }).join("")+'</dl>':"";
  const conclusion=report ? reviews.filter(r=>r.finding).map(r=>'<p><strong>'+esc(r.graderName+" v"+r.version)+'</strong> · '+esc(reviewFinding(r,report))+'</p>').join("") : "";
  return '<section class="panel er-responses" data-response-case="'+esc(caseId)+'" data-case-index="'+index+'" aria-label="Responses and grader results"><div class="er-response-heading"><h2 data-report-outputs tabindex="-1">Candidate outputs</h2><span class="er-case-id">Case · '+esc(caseId)+'</span>'+picker+'</div>'+
    comparison+visualReport(run.manifest,caseId)+'<div class="er-response-grid">'+cards+'</div>'+conclusion+
    (isReportChallenge(run)?'<button type="button" data-open-challenge>Challenge verdict</button>':'')+'</section>';
}
function navigateResponseCase(form:HTMLFormElement,step?:number) {
  const run=current,panel=form.closest<HTMLElement>("[data-response-case]");
  if(!run || !panel)return;
  const field=requireElement("input[name=caseNumber]",HTMLInputElement,form);
  const index=step===undefined ? field.valueAsNumber-1 : Number(panel.dataset.caseIndex)+step;
  if(!Number.isSafeInteger(index) || index<0 || index>=run.manifest.caseIds.length)return;
  responseCase={runId:run.manifest.id,index};
  panel.outerHTML=responseComparison(run);
  const control=step===undefined ? undefined : document.querySelector<HTMLButtonElement>('[data-response-pager] [data-case-step="'+step+'"]:enabled');
  (control ?? document.querySelector<HTMLInputElement>("[data-response-pager] input"))?.focus();
}
document.addEventListener("submit",event=>{
  const form=event.target;
  if(form instanceof HTMLFormElement && form.matches("[data-response-pager]")){event.preventDefault();navigateResponseCase(form);}
});
document.addEventListener("click",event=>{
  if(!(event.target instanceof Element))return;
  const step=event.target.closest<HTMLButtonElement>("[data-case-step]");
  if(step?.form){navigateResponseCase(step.form,Number(step.dataset.caseStep));return;}
  const trigger=event.target.closest<HTMLElement>("[data-open-challenge]");
  const challenge=document.querySelector<HTMLDetailsElement>("[data-verdict-challenge]");
  if(!trigger || !challenge || !current)return;
  challenge.open=true;
  const selected=challenge.querySelector<HTMLSelectElement>("[name=reviewCase]");
  const caseId=trigger.closest<HTMLElement>("[data-response-case]")?.dataset.responseCase;
  if(selected && caseId) {selected.value=caseId;selected.dispatchEvent(new Event("change",{bubbles:true}));}
  (challenge.querySelector<HTMLElement>("[name=reviewGrader]") ?? challenge.querySelector<HTMLElement>("summary"))?.focus();
});
function quickMeasureScores(run:UiRunDetail,report:UiReport) {
  const mapped=run.manifest.measureGraders;
  if (run.manifest.mode!=="quick" || !mapped?.length) return "";
  const caseId=run.manifest.caseIds[0];
  const rows=mapped.map(row=>{
    const grader=run.manifest.graders.find(g=>g.id===row.graderId && g.version===row.graderVersion);
    const index=grader ? report.metrics.findIndex(m=>m.id===grader.id) : -1;
    const metric=report.metrics[index];
    const scores=metric?.caseScores?.find(c=>c.caseId===caseId)?.values;
    const rule=grader ? '<small>'+esc(grader.name)+' v'+esc(grader.version)+' · pass threshold '+esc(grader.threshold)+'</small>' : '';
    const measure='<strong>'+esc(row.metric)+'</strong>'+(row.criterion?'<p>Pass condition · '+esc(row.criterion)+'</p>':'')+rule+
      (row.reason?'<small>'+esc(row.reason)+'</small>':'')+(metric?reportEvidence(run.manifest.id,index,metric.pairedCases<metric.totalCases):'');
    return [measure,...report.candidates.map((c,lane)=>{
      const value=scores?.find(v=>v.candidateId===c.id);
      if (!value || value.score==null) return '<strong>'+esc(missingGradeLabel(value?.reason))+'</strong>'+(value?.reason?'<small>'+esc(gradingExplanation(value.reason))+'</small>':'');
      const rubric=metric?.method==="opik-judge" || metric?.method==="llm-judge" || !!value.completeness;
      const partial=rubric && value.score>0 && value.score<1 ? "Partial credit · " : "";
      const verdict=partial+(value.decision?.status==="review"?"Review":value.pass==null?"Unscored":value.pass?"Passed":"Below threshold");
      const display=value.score+" / 1";
      return '<strong>'+esc(display)+'</strong><small>'+esc(verdict)+'</small>'+
        comparisonTrack(reportCandidateLabel(c,report.candidates)+' · '+row.metric,value.score,1,display+' · '+verdict,lane);
    })];
  });
  return '<section class="er-measure-comparison"><h3>Scores by approved measure</h3><p>Each score applies to one model answer.</p>'+
    table(["Measure and grader",...report.candidates.map(c=>reportCandidateLabel(c,report.candidates))],rows)+'</section>';
}
type ReportMetricEntry = {metric:UiReportMetric;index:number};
function reportMetricGroups(entries:ReportMetricEntry[], report:UiReport, runId:string, history=false) {
  return reportMetricSection("Business graders",entries.filter(({metric})=>!metric.informational),report,runId,history)+
    reportMetricSection("Response diagnostics",entries.filter(({metric})=>metric.informational),report,runId,history);
}
function reportMetricSection(title:string, entries:ReportMetricEntry[], report:UiReport, runId:string, history:boolean) {
  if (!entries.length) return "";
  return '<section class="er-metric-section"><h3>'+esc(title)+'</h3><div class="er-metrics">'+entries.map(({metric:m,index:i})=>
      '<article class="er-metric"><div class="er-metric-head"><div><small>'+(m.lineage?esc(m.lineage.scope)+' library · ':'')+esc(scoreMethod(m.method))+(m.judge?' · '+esc(m.judge)+(report.candidates.some(c=>c.id===m.judge)?' · also a candidate':''):'')+'</small><h3>'+esc(m.label)+'</h3></div>'+
      '<span>'+esc(m.pairedCases)+' of '+esc(m.totalCases)+' '+(m.totalCases===1?'case':'cases')+(report.candidates.length>1?' comparable across candidates':' scored')+'</span></div>'+
      (m.comparisonIssue?'<p>'+esc(m.comparisonIssue)+'</p>':'')+metricComparisons(m,report.candidates)+
      reportEvidence(runId,i,m.pairedCases<m.totalCases,history)+'</article>').join("")+'</div></section>';
}
function reviewableCase(run:UiRunDetail,caseId:string) {
  return run.manifest.candidates.every(c=>run.results.some(r=>r.caseId===caseId && r.candidateId===c.id && !r.dispatchState && !r.error && r.output?.trim()));
}
function reviewCaseGaps(run:UiRunDetail,caseId:string) {
  const report=run.report;
  if(!report)return [];
  const rows:string[]=[];
  for(const c of report.candidates) {
    const result=run.results.find(r=>r.caseId===caseId && r.candidateId===c.id);
    const who=reportCandidateLabel(c,report.candidates);
    if(!result || result.dispatchState || result.error || !result.output?.trim()) {
      rows.push(who+" has no completed answer for "+caseId+". "+(run.manifest.datasetId?"Inspect the case trace and choose Rerun case if you need a new response.":"Open Quick compare and run a new comparison if you need this response."));
      continue;
    }
    for(const m of report.metrics.filter(m=>!m.informational)) {
      const score=m.caseScores?.find(row=>row.caseId===caseId)?.values.find(v=>v.candidateId===c.id);
      if(score?.score!=null)continue;
      const reason=score?.reason || "No assessment was recorded.";
      rows.push(who+" · "+m.label+" — "+(missingAnswerMessages.has(reason)?"The grader needs the correct answer or verified facts. Enter them once below to grade the saved answers.":
        score?.decision?.status==="review"?"The decision model abstained. Review its probability and cutoffs, or choose a different approved grader for a separate assessment.":
        reason+" "+(/truncat|before completing|token budget/i.test(reason)?"Inspect the judge’s output budget before grading the saved answers.":"Review this grader and its evidence before grading the saved answers.")));
    }
  }
  for(const m of report.metrics.filter(m=>m.comparisonIssue))rows.push(m.label+" — "+m.comparisonIssue+" Choose a grader pinned to one serving revision.");
  for(const row of run.manifest.measureGraders ?? [])if(!row.graderId)rows.push(row.metric+" — no grader was assigned. A supplementary check can score the saved answers. For a formal verdict on this measure, map it to a grader in a new comparison.");
  return rows;
}
function showReviewControl(element:HTMLElement) {
  for(let parent:HTMLElement|null=element;parent;parent=parent.parentElement)if(parent instanceof HTMLDetailsElement)parent.open=true;
  element.focus();
}
document.addEventListener("click", event=>{
  if(!(event.target instanceof Element) || !event.target.closest("[data-open-gdpval-review]"))return;
  const form=document.querySelector<HTMLFormElement>("[data-saved-review]");
  const grader=form?.querySelector<HTMLSelectElement>("[name=reviewGrader]");
  const original=grader && Array.from(grader.options).find(option=>current && publishedReviewGrader(current,option.value));
  if(!form || !grader || !original)return;
  if(grader.value!==original.value){grader.value=original.value;grader.dispatchEvent(new Event("change",{bubbles:true}));}
  const control=form.querySelector<HTMLElement>("[name=gdpvalJudgeId]") ?? form.querySelector<HTMLElement>("[name=reviewGrader]");
  if(control)showReviewControl(control);
});
function publishedReviewGrader(run:UiRunDetail,id:string) {
  return run.gdpvalReviewJudges!==undefined && id.startsWith("gdpval-content-v1/") && run.manifest.graders.some(g=>g.id===id);
}
function savedAnswerGraderChoices(run:UiRunDetail) {
  const pinned=run.manifest.graders;
  return [...new Map([...pinned,...state.graders.filter(g=>!pinned.some(p=>p.id===g.id))].filter(g=>!g.library?.automatic && (publishedReviewGrader(run,g.id) || !run.conflictingReviewGraderIds?.includes(g.id)) &&
    (!g.library?.scenario || g.library.scenario===run.manifest.pack?.id) && !g.requiredEvidence?.includes("trajectory") && g.type!=="trajectory" &&
    (pinned.some(p=>p.id===g.id) || [run.manifest.industry,"General","Cross-industry","Unclassified"].includes(g.industry))
  ).map(g=>[g.id,g])).values()];
}
function reviewFields(run:UiRunDetail,caseId:string,selected?:string) {
  const challenge=isReportChallenge(run);
  const completed=new Set(run.savedReviews?.filter(r=>r.caseId===caseId && r.status==="completed" &&
    (r.finding?.status==="higher" || r.finding?.status==="equal")).map(r=>r.graderId));
  const options=savedAnswerGraderChoices(run).filter(g=>!challenge || publishedReviewGrader(run,g.id) || (!completed.has(g.id) && !run.manifest.graders.some(pin=>pin.id===g.id)));
  const missing=run.report?.metrics.find(m=>!m.informational && (m.comparisonIssue || m.caseScores?.find(row=>row.caseId===caseId)?.values.some(v=>v.score===null)) && options.some(g=>g.id===m.id));
  const sourcedCheck=challenge && selected===undefined ?
    options.find(g=>g.ruleKey==="inspection-sample-decision" && (run.hasSourcedInspectionDecision || run.hasInspectionReference)) ??
    options.find(g=>g.ruleKey==="inspection-active-range" && (run.hasSourcedInspectionDecision || run.hasInspectionRangeReference)) : undefined;
  const grader=options.find(g=>g.id===(selected ?? missing?.id)) ?? (challenge?sourcedCheck:options[0]);
  const quick=run.manifest.mode==="quick";
  const field=referenceFieldFor(grader);
  const range=grader?.ruleKey==="inspection-active-range";
  const inspection=inspectionDecisionRule(grader);
  const matched=inspection ? run.hasSourcedInspectionDecision || (range?run.hasInspectionRangeReference:run.hasInspectionReference) : field && grader ? run.quickFieldGraderIds?.includes(grader.id) : run.hasQuickExpectedAnswer;
  const facts=grader && needsGraderReference(grader) && !(quick && matched);
  const required=quick && !(field && run.hasQuickExpectedAnswer && run.quickFieldGraderIds===undefined);
  const fieldHint=field && quick && run.hasQuickExpectedAnswer && matched===false ? "The saved answer lacks the field "+field+". Enter the verified value for this review, or choose a grader that uses the saved fields." : "";
  const alignment=grader && run.decisionReviewTargets?.[grader.id];
  const aligned=alignment && !alignment.caseIds.includes(caseId);
  const gaps=reviewCaseGaps(run,caseId);
  const notes=gaps.length?'<ul>'+gaps.map(g=>'<li>'+esc(g)+'</li>').join("")+'</ul>':'';
  if(!reviewableCase(run,caseId))return notes+run.results.flatMap((r,i)=>r.caseId===caseId && (r.error || !r.output?.trim())?[link("Inspect "+esc(r.candidateId),"run/"+encodeURIComponent(run.manifest.id)+"/"+i,"link")]:[]).join(" ");
  if(!options.length)return notes+(run.conflictingReviewGraderIds?.length?
    '<p>Use a rule or a judge outside the original candidate lineup to review these saved answers.</p>':"")+link("Choose or create a grader","graders","link");
  const select=formField("Grader version",'<select name="reviewGrader" required>'+(challenge?opt("","Choose a supplementary grader",grader?.id ?? ""):"")+options.map(g=>opt(g.id,g.name+" · v"+g.version+(run.manifest.graders.some(pin=>pin.id===g.id)?" · original grader":" · supplementary grader"),grader?.id ?? "")).join("")+'</select>');
  if(!grader)return notes+select;
  if(publishedReviewGrader(run,grader.id)){
    const judges=run.gdpvalReviewJudges ?? [];
    const target=judges.length===1?judges[0].id:"";
    return notes+select+'<p>Score the saved responses against this case’s original published criteria and points.</p>'+
      (judges.length ? formField("Independent local judge",'<select name="gdpvalJudgeId" required>'+opt("","Choose a judge",target)+judges.map(j=>opt(j.id,j.model,target)).join("")+'</select>')+
        '<button class="yellow" type="submit">Grade saved answers</button>':
        '<p>Connect a local judge with a different model from the candidates to grade these answers.</p>'+link("Open local runtimes","providers","link"));
  }
  return notes+select+
    (inspection && run.hasSourcedInspectionDecision?'<p>The saved task matches the versioned inspection sample. The deterministic grader compares each answer against that sample’s verified facts.</p>':'')+
    (alignment?'<p>'+esc(aligned?"This case already has comparable grades from "+alignment.model+". Select a case still missing this revision.":
      "Use "+alignment.model+" to grade both saved answers for "+caseId+". The other cases in this comparison use this revision.")+'</p>':'')+
    (facts && !aligned?'<h4>Answer key for '+esc(caseId)+'</h4><p>'+esc(grader.name)+' uses the same key for both saved answers. '+(quick?'':'Supply facts only if the dataset case is missing them.')+'</p>'+additionalKeyAction("review",grader,run,caseId)+guidedKey("review",[grader],"",required)+'<small>'+esc(fieldHint || expectedAnswerHelp(grader))+'</small>':'')+
    '<p>The selected grader receives each saved response'+(facts?' and these facts':'')+'. Only the grader runs. A model-based grader can use tokens.</p><button class="yellow" type="submit" '+(aligned?'disabled':'')+'>Grade saved answers</button>';
}
function reportRecovery(run:UiRunDetail) {
  const r=run.report;
  const challenge=isReportChallenge(run);
  if(!r || (!challenge && !["incomplete","ungraded"].includes(r.verdict)))return "";
  const ids=run.manifest.caseIds;
  const missing=r.metrics.filter(m=>!m.informational).flatMap(m=>m.caseScores?.filter(row=>row.values.some(v=>v.score===null)).map(row=>row.caseId) ?? []);
  const first=Object.values(run.decisionReviewTargets ?? {}).find(target=>target.caseIds.length)?.caseIds[0] ?? missing[0] ?? ids[0];
  const reviews=(run.savedReviews ?? []).map(review=>{
    const target=run.decisionReviewTargets?.[review.graderId];
    const revision=review.grades[0]?.decision?.actualModel;
    const alignment=target && revision && review.grades.every(g=>g.decision?.actualModel===revision) && revision!==target.model ?
      '<p>'+esc("This review used "+revision+". The reviewed comparison uses "+target.model+" across its cases.")+'</p>' : "";
    return '<article data-review-id="'+esc(review.id)+'" tabindex="-1"><strong>'+esc(review.graderName+" v"+review.version+" · "+review.caseId)+'</strong>'+(review.gdpvalReview?'<p>'+esc(review.gdpvalReview.grader.judge?.model ?? "Local judge")+' · '+esc(review.gdpvalReview.criteria)+(review.gdpvalReview.criteria===1?' published criterion':' published criteria')+' · '+esc(review.gdpvalReview.points)+(review.gdpvalReview.points===1?' possible point':' possible points')+'</p>':"")+'<p>'+esc(review.status+" · grading evidence: "+review.source)+'</p>'+(review.status==="interrupted"?'<p>This review stopped. Check the saved receipts below before starting another review, which sends each saved answer to the grader again.</p>':'')+
    (review.comparisonIssue?'<p>'+esc(review.comparisonIssue)+' Check that one decision model can serve both answers, then choose Grade saved answers again.</p>':'')+
    (review.finding?'<p>'+esc(reviewFinding(review,r))+'</p>':'')+alignment+(review.grades.length?scoreRows(review.grades):'<p>No grade receipt was saved.</p>')+'</article>';}).join("");
  return (challenge?'<details class="er-recovery" data-verdict-challenge><summary>Challenge verdict</summary><p>Compare both saved answers with a different grader version. Each review records its own conclusion for this case.</p>':'<section class="er-recovery"><h3>Grade saved answers</h3>')+
    (first?'<form data-saved-review data-run="'+esc(run.manifest.id)+'">'+(ids.length>1?formField("Case",'<select name="reviewCase">'+ids.map(id=>opt(id,id,first)).join("")+'</select>'):'<input type="hidden" name="reviewCase" value="'+esc(first)+'">')+
      '<div data-review-fields>'+reviewFields(run,first)+'</div><p role="status" data-review-status></p></form>':'<p>No cases were saved. Start a new evaluation with the intended cases.</p>')+
    (reviews?'<h4>Saved-answer reviews</h4><p>These reviews are local to DASH. The original verdict and its Opik experiment keep the scores recorded during the run.</p>'+reviews:'')+
    (run.reviewedVerdict?'<h4>Reviewed verdict</h4><p>'+esc(run.reviewedVerdict.summary)+'</p>':'')+(challenge?'</details>':'</section>');
}
document.addEventListener("change",e=>{
  const el=e.target;
  if(!(el instanceof HTMLSelectElement) || !["reviewCase","reviewGrader"].includes(el.name))return;
  const f=el.closest<HTMLFormElement>("[data-saved-review]"),run=current;
  if(!f || !run || f.dataset.run!==run.manifest.id)return;
  const caseId=String(new FormData(f).get("reviewCase"));
  const fields=f.querySelector<HTMLElement>("[data-review-fields]");
  if(fields && sampleAnswerReview?.host && fields.contains(sampleAnswerReview.host))clearSampleAnswerReview();
  if(fields)fields.innerHTML=reviewFields(run,caseId,el.name==="reviewGrader"?el.value:undefined);
});
document.addEventListener("submit",async e=>{
  const form=e.target;
  if(!(form instanceof HTMLFormElement) || !form.matches("[data-saved-review]"))return;
  e.preventDefault();
  const run=current,status=form.querySelector<HTMLElement>("[data-review-status]"),button=form.querySelector<HTMLButtonElement>("button[type=submit]");
  if(!run || run.manifest.id!==form.dataset.run || !status || !button || button.disabled)return;
  if(sampleAnswerReview?.host && form.contains(sampleAnswerReview.host) && (sampleAnswerReview.pending || sampleAnswerReview.reply?.status==="draft")){
    status.textContent="Use the reviewed answer or discard the suggestion before grading saved answers.";return;
  }
  const data=new FormData(form),id=String(data.get("reviewGrader")),grader=savedAnswerGraderChoices(run).find(g=>g.id===id);
  if(!grader)return;
  const consent=hostedDecisionConsent([grader],"the saved answers for this case");
  if(!consent)return;
  const expectedAnswer=String(data.get("reviewReference") || "").trim(),caseId=String(data.get("reviewCase"));
  if(typeof api.reviewSavedCase!=="function"){status.textContent="Quit and reopen the updated DASH app to grade both saved answers.";return;}
  button.disabled=true;status.textContent="Grading saved answers…";const stillHere=currentVisit();
  try {
    const judge=String(data.get("gdpvalJudgeId") || "");
    const reviewId=await api.reviewSavedCase({run:run.manifest.id,caseId,grader:id,...(judge && {gdpvalJudgeId:judge}),...(expectedAnswer && {expectedAnswer}),...consent});
    if(stillHere()){
      await render();
      const review=document.querySelector<HTMLElement>('[data-review-id="'+CSS.escape(reviewId)+'"]');
      if(review && current?.manifest.id===run.manifest.id)showReviewControl(review);
    }
  } catch(error){if(stillHere()){status.textContent=errorText(error);button.disabled=false;}}
});
function evaluationVerdict(run: UiRunDetail) {
  const r=run.report;
  if (!r || ["queued","running"].includes(run.status)) return "";
  const winner=r.candidates.find(c=>c.id===r.winnerId);
  const name=winner && reportCandidateLabel(winner,r.candidates);
  const gaps=r.metrics.filter(m=>!m.informational && m.pairedCases<m.totalCases);
  const summary=r.verdict==="incomplete" && run.status==="completed" && gaps.length ?
    gaps.map(m=>m.label+" has comparable scores for "+m.pairedCases+" of "+m.totalCases+" cases.").join(" ") : r.summary;
  const headline=({
    winner:name ? name+" wins" : "Winner recorded", tie:r.scorecard?"Equal weighted totals":"Equal scores from the original graders", mixed:"The models lead on different measures",
    unsafe:"Quality winner withheld", ungraded:"No quality verdict", incomplete:"Incomplete comparison", single:"Single-candidate result"
  })[r.verdict] || "Evaluation report";
  return '<section class="er-verdict" aria-labelledby="er-title" data-verdict="'+esc(r.verdict)+'">'+
    '<div class="er-intro"><h2 id="er-title">'+esc(headline)+'</h2><p>'+esc(summary)+'</p>'+
    (run.gdpvalReviewJudges && gaps.some(metric=>publishedReviewGrader(run,metric.id)) && ["incomplete","ungraded"].includes(r.verdict) ?
      '<button type="button" class="primary-action" data-open-gdpval-review>Grade saved answers</button>':"")+'</div></section>';
}
function evaluationReport(run: UiRunDetail) {
  const r=run.report;
  if (!r || ["queued","running"].includes(run.status)) return "";
  const mapped=new Set(run.manifest.measureGraders?.map(row=>row.graderId));
  const remaining=r.metrics.map((metric,index)=>({metric,index})).filter(({metric})=>!mapped.has(metric.id));
  return '<section class="er-report" aria-label="Grader scores" data-verdict="'+esc(r.verdict)+'">'+
    (r.cacheIssue ? '<p class="note">'+esc(r.cacheIssue)+'</p>' : "")+
    variationComparison(r)+scorecardReport(run,r)+reportRecovery(run)+quickMeasureScores(run,r)+
    reportMetricGroups(remaining,r,run.manifest.id)+
    outcomeBenchmarks(r)+reportAssistance(r)+
    '<details class="er-policy"><summary>How DASH reached the verdict</summary><p>'+esc(r.decisionRule)+'</p>'+
    (r.metrics.length?'<ul>'+r.metrics.map(m=>'<li>'+esc(m.label)+' · '+(m.decisionPolicy?'Fail at or below '+esc(m.decisionPolicy.failAt)+', pass at or above '+esc(m.decisionPolicy.passAt)+', review between': 'Pass threshold '+esc(scorePercent(m.threshold)))+'</li>').join("")+'</ul>':'')+
    '<small>'+esc(r.analyzer?.name || "Output Analyzer")+' and '+esc(r.reporter?.name || "Report agent")+' summarize the recorded scores using a fixed decision rule.</small></details></section>';
}
document.addEventListener("toggle",e=>{
  const details=e.target;
  if (!(details instanceof HTMLDetailsElement) || !details.matches(".er-evidence[data-report-run]") || !details.open || details.dataset.loaded) return;
  const run=current;
  if (!run?.report || run.manifest.id!==details.dataset.reportRun) return;
  const report = run.report;
  const metric=report.metrics[Number(details.dataset.metricIndex)];
  if (!metric) return;
  const indexes=new Map((run.results || []).map((v,i)=>[JSON.stringify([v.caseId,v.candidateId]),i]));
  const labels=new Map(report.candidates.map(c=>[c.id,reportCandidateLabel(c,report.candidates)]));
  const rows=(metric.caseScores || []).flatMap(c=>c.values.map(v=>{
    const index=indexes.get(JSON.stringify([c.caseId,v.candidateId]));
    const native=v.opikMetric;
    const nativeEvidence=native ? '<small>'+esc(native.metricKey)+' · native score '+esc(native.nativeScore)+' · '+esc(native.direction.replaceAll("-"," "))+'</small>' : "";
    const receipt=v.decision;
    const transport=receipt?.provider==="local" ? (receipt.protocol==="mlx-vlm"?"Local MLX-VLM":"Local System One") : "OpenRouter";
    const switchDetail=receipt?.fallbackReason ? " · switched to "+esc(receipt.dispatchedModel)+" ("+esc(receipt.fallbackReason.replaceAll("-"," "))+")" : "";
    const evidence=receipt?.actualModel ? '<small>'+esc(transport)+switchDetail+' · served '+esc(receipt.actualModel)+(receipt.probabilityYes===undefined?'':' · P(yes) '+esc(receipt.probabilityYes))+'</small>' : switchDetail ? '<small>'+esc(transport)+switchDetail+' · no verified response</small>' : '';
    const caseLink=index==null?esc(c.caseId):link(esc(c.caseId),"run/"+encodeURIComponent(run.manifest.id)+"/"+index,"link");
    const rubric=metric.method==="opik-judge" || metric.method==="llm-judge" || !!v.completeness;
    return gradeReceipt(labels.get(v.candidateId) || v.candidateId,'<small>Case · '+caseLink+'</small>',
      gradeCreditLabel(v.score,rubric),receipt?.status==="review"?"Judge abstained":v.pass==null?"":v.pass?"Passed":"Below threshold",
      metric.threshold,v.pass==null?gradingExplanation(v.reason || ""):v.reason || "",nativeEvidence+evidence+requestedItemEvidence(v.completeness)+
      expertReceiptLink(run,index===undefined?undefined:run.results[index],metric,v));
  }));
  const target = details.querySelector("div");
  if (!target) return;
  const lineage=metric.lineage;
  const origin=lineage ? '<p>Family '+esc(lineage.familyId)+' · revision '+esc(metric.id)+(lineage.parentRevisionId?' · derived from '+esc(lineage.parentRevisionId):'')+'</p>' : "";
  target.innerHTML=origin+(rows.length?gradeReceiptList(rows):'<p>No case scores were recorded.</p>');
  details.dataset.loaded="true";
},true);
function guardrailDetails(g: UiGuardrail | null | undefined) {
  if (!g) return "";
  const values=[
    ["Candidate",g.candidateId],["Case",g.caseId],["Checked input",g.inputTokens],["Active context",g.contextTokens],
    ["Input limit",g.requestedInputCap],["Output limit",g.requestedOutputCap],["Model output ceiling",g.maxOutputTokens],["Reserved output",g.outputReserve],["Source",g.source]
  ].filter(([,v])=>v!=null);
  return '<section class="er-guard" data-guardrail="'+esc(g.status)+'"><h3>'+(g.status==="not-applicable"?"Native decision settings":"Token check · "+esc(g.status))+'</h3>'+
    (g.message?'<p>'+esc(g.message)+'</p>':'')+'<dl>'+values.map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+
    esc(typeof v==="number"?v.toLocaleString()+" tokens":v)+'</dd></div>').join("")+'</dl>'+
    (g.inputOptimization?.status==='compacted'?'<small>Dataset input formatting compacted · '+esc(g.inputOptimization.charactersSaved)+' characters saved.</small>':'')+'</section>';
}
