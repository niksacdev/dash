import {z} from "zod";
import type {Bench} from "./bench.cjs";
import type {RunDetail,RunResult} from "./run-types.cjs";
import type {Candidate} from "./runtime-types.cjs";
import {hash} from "./packs.cjs";
import {opikAgentTools} from "./opik-agent-tools.cjs";
import {localHandoff} from "./trace-improvement.cjs";
import {matchesSavedAgentVersion} from "./agent-versions.cjs";

const id=z.string().min(1).max(400);
const selection=z.strictObject({run:id,candidate:id,measure:id});
const command=z.strictObject({run:id,trace:id,findingId:id,selection:selection.optional()});
type Subject=Pick<Bench,"db"|"series"|"detail"|"expertReceipt">;

function peerFamily(candidate:Candidate,other:Candidate) {
  if(candidate.kind==="agent" && other.kind==="agent")
    return !!candidate.flow && candidate.flow.id===other.flow?.id && candidate.flow.endpoint===other.flow.endpoint && candidate.provider===other.provider;
  return candidate.kind==="model" && other.kind==="model" && candidate.provider===other.provider && candidate.model===other.model;
}
function served(candidate:Candidate,result:RunResult) {
  if(candidate.kind==="agent")return candidate.flow && matchesSavedAgentVersion(candidate.flow,candidate.endpoint,candidate.revision) &&
    result.agent?.status==="completed" && result.agent.servedRevision===candidate.flow.digest ? result.agent.servedRevision : null;
  return candidate.kind==="model"?candidate.revision ?? null:null;
}
function quality(run:RunDetail,result:RunResult){
  return (run.report?.metrics ?? []).filter(m=>!m.informational).map(m=>{
    const score=m.caseScores.find(c=>c.caseId===result.caseId)?.values.find(v=>v.candidateId===result.candidateId);
    return {id:m.id,label:m.label,version:m.version,score:score?.score ?? null,pass:score?.pass ?? null,issue:m.comparisonIssue};
  });
}
// Compare the returned business facts across the two executions. Owner-local call and session
// handles vary per execution and must never be copied into the verification receipt.
function toolControl(result:RunResult,turns:{slow:number;fast:number}|undefined) {
  const agent=result.agent;
  if(!agent || !turns || !localHandoff(result,Math.min(turns.slow,turns.fast),Math.max(turns.slow,turns.fast),opikAgentTools(result,"local retest")))return;
  const records=[];
  for(const event of agent.actions.filter(e=>e.phase!=="started")){
    const start=agent.actions.filter(s=>s.phase==="started" && s.callId && s.callId===event.callId && s.tool===event.tool);
    if(!event.evidence || start.length!==1 || !start[0].request)return;
    records.push([event.tool,start[0].request,event.phase,event.evidence]);
  }
  return records.length?hash(records):undefined;
}
function measures(entry:ExpertObservation,baseline:RunDetail,result:RunResult) {
  const turn=entry.traceReview?.measuredTurns?.slow;
  if(turn!==undefined)return [{key:"turn-ms",name:"Model turn "+turn+" duration (lower is better)"},
    {key:"turn-tokens",name:"Model turn "+turn+" output tokens (lower is better)"}];
  return quality(baseline,result).map(m=>({key:"grade:"+m.id,name:m.label+" (higher is better)"}));
}

/** Pair one approved finding with an already recorded observation. This path never dispatches a candidate or a judge. */
export class ExpertRetests {
  constructor(private readonly bench:Subject){
    bench.db.exec(`CREATE TABLE IF NOT EXISTS expert_finding_retests(
      finding TEXT PRIMARY KEY, baseline TEXT NOT NULL, baseline_trace TEXT NOT NULL,
      next_run TEXT NOT NULL, next_candidate TEXT NOT NULL, measure TEXT NOT NULL)`);
  }
  open(raw:unknown):ExpertRetestView {
    const {selection:requested,...ref}=command.parse(raw);
    const receipt=this.bench.expertReceipt(ref);
    const entry=receipt.observation;
    if(!entry?.traceReview || entry.review?.decision!=="approved" || entry.id!==ref.findingId)
      throw Error("Approve this trace finding in Expert Log before linking a verification.");
    const baseline=this.bench.detail(ref.run),result=baseline.results.find(r=>r.trace.id===ref.trace && r.caseId===entry.caseId && r.candidateId===entry.candidateId);
    const candidate=baseline.manifest.candidates.find(c=>c.id===entry.candidateId);
    if(!result || !candidate)throw Error("The original case trace is unavailable.");
    const view:ExpertRetestView={verdict:"awaiting",detail:"Choose a saved version of this case to measure the change.",options:[],measures:[]};
    if(entry.improvement?.target==="judge" || entry.improvement?.target==="grader"){
      if(entry.grader)view.scoreRef={run:ref.run,trace:ref.trace,grader:entry.grader};
      view.detail="Review the original scored answer against the pinned rule. To test a revised rule, regrade both saved answers under that revision.";
      return view;
    }
    view.measures=measures(entry,baseline,result);
    const lineage=this.bench.series.lineages.forRun(ref.run);
    if(!lineage){view.detail="This saved run has no verified version history.";return view;}
    const nextVersions=this.bench.db.prepare(`SELECT v.run,v.version,r.manifest FROM run_series_versions v
      JOIN runs r ON r.id=v.run WHERE v.series=? AND v.version>=? AND r.status='completed' ORDER BY v.version DESC LIMIT 60`)
      .all(lineage.seriesId,lineage.version);
    const family=z.object({candidates:z.array(z.object({id,model:id,kind:id,provider:id,flow:z.object({id,endpoint:id,label:id}).optional()}))});
    for(const version of nextVersions){
      if(typeof version.manifest!=="string" || typeof version.run!=="string")continue;
      let roster:z.infer<typeof family>;
      try{roster=family.parse(JSON.parse(version.manifest));}catch{continue;}
      for(const c of roster.candidates){
        if(version.run===ref.run && candidate.id===c.id)continue;
        const matches=candidate.kind==="agent"?candidate.flow && c.flow?.id===candidate.flow.id && c.flow.endpoint===candidate.flow.endpoint:
          candidate.kind==="model" && c.model===candidate.model;
        if(c.kind===candidate.kind && c.provider===candidate.provider && matches)
          view.options.push({run:version.run,candidate:c.id,label:"Run v"+version.version+" · "+(c.flow?.label ?? c.model)+" · "+version.run.slice(0,8)});
      }
    }
    const db=this.bench.db;
    const saved=db.prepare("SELECT next_run AS run,next_candidate AS candidate,measure FROM expert_finding_retests WHERE finding=? AND baseline=? AND baseline_trace=?")
      .get(entry.id,ref.run,ref.trace);
    const selected=requested ?? (saved?selection.parse(saved):undefined);
    if(!selected){if(!view.options.length)view.detail="Awaiting a saved follow-up. Open the baseline report and choose Start next iteration to test another version.";return view;}
    const later=this.bench.series.lineages.forRun(selected.run);
    if(!later || later.seriesId!==lineage.seriesId || later.version<lineage.version || (selected.run===ref.run && selected.candidate===candidate.id))
      throw Error("Choose a different candidate release in this run or a later version in its history.");
    if(!view.measures.some(m=>m.key===selected.measure))throw Error("Choose a recorded target measure for this finding.");
    const follow=this.bench.detail(selected.run);
    const next=follow.manifest.candidates.find(c=>c.id===selected.candidate);
    if(!next || !peerFamily(candidate,next))throw Error("Choose the same agent flow or model family to verify this finding.");
    view.selection=selected;
    const after=follow.results.find(r=>r.caseId===entry.caseId && r.candidateId===next.id);
    if(after)view.trace=after.trace.id;
    const beforeRev=served(candidate,result),afterRev=after && served(next,after);
    const reject=(reason:string)=>{view.verdict="incomparable";view.detail=reason;};
    if(!after || baseline.status!=="completed" || follow.status!=="completed" || !result.output || !after.output || after.error || result.error)
      reject("Both versions need a completed answer for this case.");
    else if(!beforeRev || !afterRev)reject("The candidate revision or served deployment could not be verified for both cases.");
    else{
      const baseBasis=this.bench.series.comparisonBasis(baseline,candidate.id),basis=this.bench.series.comparisonBasis(follow,next.id);
      if(!baseBasis.comparable || !basis.comparable || !basis.inputs || basis.inputs!==baseBasis.inputs ||
        basis.cases!==baseBasis.cases || basis.policy!==baseBasis.policy)
        reject("The dispatched inputs, dataset or case references, and pinned scoring rules must match for both versions.");
      else this.compare(view,entry,baseline,result,follow,after,beforeRev===afterRev);
    }
    if(requested)db.prepare(`INSERT INTO expert_finding_retests VALUES(?,?,?,?,?,?) ON CONFLICT(finding) DO UPDATE SET
      next_run=excluded.next_run,next_candidate=excluded.next_candidate,measure=excluded.measure`)
      .run(entry.id,ref.run,ref.trace,selected.run,selected.candidate,selected.measure);
    return view;
  }
  private compare(view:ExpertRetestView,entry:ExpertObservation,baseline:RunDetail,before:RunResult,follow:RunDetail,after:RunResult,sameRevision:boolean) {
    const a=quality(baseline,before),b=quality(follow,after);
    const matched=a.flatMap(m=>{
      const other=b.find(n=>n.id===m.id && n.version===m.version && !n.issue);
      return m.score!==null && m.pass!==null && !m.issue && other && other.score!==null && other.pass!==null?
        [{id:m.id,label:m.label,before:m.score,after:other.score,passed:other.pass}]:[];
    });
    const guard={total:Math.max(a.length,b.length),verified:matched.length,
      declines:matched.filter(m=>m.after<m.before).map(m=>m.label),failed:matched.filter(m=>!m.passed).map(m=>m.label)};
    view.quality=guard;
    const key=view.selection?.measure,turn=entry.traceReview?.measuredTurns?.slow;
    const name=view.measures.find(m=>m.key===key)?.name ?? "Target";
    const lower=key==="turn-ms" || key==="turn-tokens";
    if(lower){
      const aTurn=before.agent?.turns?.find(t=>t.turn===turn),bTurn=after.agent?.turns?.find(t=>t.turn===turn);
      const get=(t:typeof aTurn)=>key==="turn-ms"?t?.durationMs:t?.usage?.outputTokens;
      const x=get(aTurn),y=get(bTurn);
      if(x!==undefined && y!==undefined && aTurn?.stopReason && bTurn?.stopReason===aTurn.stopReason &&
          JSON.stringify(aTurn.requestedTools?.map(t=>t.tool) ?? null)===JSON.stringify(bTurn.requestedTools?.map(t=>t.tool) ?? null))
        view.measurement={name,unit:key==="turn-ms"?"ms":"tokens",before:x,after:y};
    }else{
      const m=matched.find(v=>"grade:"+v.id===key);
      if(m)view.measurement={name,unit:"/ 1",before:m.before,after:m.after};
    }
    const measure=view.measurement;
    if(!measure || !guard.total || guard.total!==guard.verified){
      view.verdict="incomparable";view.detail="A matching target measurement or scored business check is missing. Inspect both case traces.";return;
    }
    if(lower && before.agent){
      const turns=entry.traceReview?.measuredTurns;
      const control=toolControl(before,turns);
      if(!control || control!==toolControl(after,turns)){view.verdict="incomparable";view.detail="The tool request, operation outcome and returned business facts were different or incompletely recorded.";return;}
    }
    if(sameRevision){view.verdict="repeat";view.detail="Both cases used the same candidate revision. The values show repeat-run variation.";return;}
    const delta=(measure.after-measure.before)*(lower?-1:1);
    view.verdict=delta>0?(guard.declines.length || guard.failed.length?"mixed":"improved"):delta<0 || guard.declines.length?"regressed":"unchanged";
    view.detail=view.verdict==="mixed"?"The target improved, but at least one business check declined or failed.":
      "Observed on one matched case across candidate revisions. Inspect both traces before attributing the change.";
  }
}
