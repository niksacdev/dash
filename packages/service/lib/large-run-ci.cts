import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import type {BatchCiCoverage} from "../contracts/run-window-types.cjs";
import {isInformationalRule} from "./grader-catalog.cjs";
import {comparison,type analyzeOutputs} from "./run-report.cjs";
import {hasRecordedFinalAnswer,jsonText,type RunData,type RunManifest} from "./run-types.cjs";
import {calculateScorecard,criterionKey,weightedVerdict} from "./scorecard.cjs";

type Analysis=ReturnType<typeof analyzeOutputs>;
type MetricTotal={id:string;candidateId:string;passed:number;failed:number;scored:number;mean:number|null};
const count=z.int().nonnegative();
const lane=z.object({candidateId:z.string(),falseAccepts:count,observed:count,weightedSum:z.number(),weightedCases:count,mandatoryFailure:z.boolean()});
const accumulated=z.object({answers:count,lanes:z.array(lane)});
const coverage=z.object({verdict:z.enum(["winner","tie","mixed","single","ungraded","incomplete","unsafe"]),fixture:z.boolean(),expectedAnswers:count,receivedAnswers:count,
  businessGrades:z.object({passed:count,failed:count,missing:count})});

export function setupBatchCi(db:DatabaseSync){
  db.exec("CREATE TABLE IF NOT EXISTS batch_ci_coverage(run TEXT PRIMARY KEY,cursor INTEGER NOT NULL,counts TEXT NOT NULL,coverage TEXT)");
}
export function readBatchCi(db:DatabaseSync,run:string,cursor:number):BatchCiCoverage|undefined{
  const row=db.prepare("SELECT coverage FROM batch_ci_coverage WHERE run=? AND cursor=? AND coverage IS NOT NULL").get(run,cursor);
  return row?coverage.parse(jsonText(row.coverage)):undefined;
}

function completeCoverage(manifest:RunManifest,status:RunData["status"],analysis:Analysis,state:z.infer<typeof accumulated>,totals:MetricTotal[]):BatchCiCoverage{
  const caseCount=manifest.caseIds.length;
  const expectedAnswers=caseCount*analysis.candidates.length;
  const lookup=new Map(totals.map(t=>[JSON.stringify([t.id,t.candidateId]),t]));
  let passed=0,failed=0,businessMetrics=0;
  const metrics=analysis.metrics.map(metric=>{
    if(!metric.informational)businessMetrics++;
    const values=analysis.candidates.map(candidate=>{
      const t=lookup.get(JSON.stringify([metric.id,candidate.id]));
      if(t && !metric.informational){passed+=t.passed;failed+=t.failed;}
      return {score:t?.scored===caseCount?t.mean:null};
    });
    return {informational:metric.informational,pairedCases:values.every(v=>v.score!==null)?caseCount:0,values};
  });
  const hasSafety=analysis.observedOutcomes.some(o=>o.field==="falseAccept");
  const observedOutcomes=hasSafety?[{field:"falseAccept",values:state.lanes.map(l=>({candidateId:l.candidateId,count:l.falseAccepts,total:l.observed}))}]:[];
  let verdict:BatchCiCoverage["verdict"];
  if(manifest.scorecard){
    const weighted=manifest.scorecard;
    const comparable=analysis.metrics.every((m,index)=>{
      const row=weighted.rows.find(r=>r.key===criterionKey(m));
      return !row || (!row.weight && !row.mandatory) || metrics[index].pairedCases===caseCount;
    });
    const lanes=state.lanes.map(l=>({candidateId:l.candidateId,score:comparable && l.weightedCases===caseCount?l.weightedSum/caseCount:null,failed:l.mandatoryFailure}));
    verdict=weightedVerdict(lanes,status,!hasSafety || state.lanes.every(l=>l.observed===caseCount)).verdict;
  }else if(manifest.inspectionOnly && status==="completed")verdict="ungraded";
  else{
    const guard=manifest.graders.some(g=>g.type==="catalog" && g.library?.automatic && isInformationalRule(g.ruleKey));
    verdict=comparison(status,{caseCount,candidates:analysis.candidates,metrics,observedOutcomes},guard,
      manifest.measureGraders?.filter(m=>m.graderId===null).length ?? 0).verdict;
  }
  return {fixture:manifest.fixture,verdict,expectedAnswers,receivedAnswers:state.answers,businessGrades:{passed,failed,missing:expectedAnswers*businessMetrics-passed-failed}};
}

// Called inside the same transaction as the paged grade index. Missing receipts never become passing outcomes.
export function captureBatchCi(db:DatabaseSync,manifest:RunManifest,page:RunData,analysis:Analysis,cursor:number,next:number,finalTotals?:MetricTotal[]){
  const saved=cursor?db.prepare("SELECT counts FROM batch_ci_coverage WHERE run=? AND cursor=?").get(manifest.id,cursor):undefined;
  if(cursor && !saved)return;
  const state=saved?accumulated.parse(jsonText(saved.counts)):{answers:0,lanes:analysis.candidates.map(c=>({
    candidateId:c.id,falseAccepts:0,observed:0,weightedSum:0,weightedCases:0,mandatoryFailure:false
  }))};
  state.answers+=page.results.filter(hasRecordedFinalAnswer).length;
  const safety=analysis.observedOutcomes.find(o=>o.field==="falseAccept");
  let card:ReturnType<typeof calculateScorecard>|undefined;
  if(manifest.scorecard){
    try{card=calculateScorecard(manifest.scorecard,analysis);}catch{/* A damaged or mismatched policy has no weighted score. */}
  }
  for(const l of state.lanes){
    const observation=safety?.values.find(v=>v.candidateId===l.candidateId);
    if(observation){l.observed+=observation.total;l.falseAccepts+=observation.count;}
    const weighted=card?.lanes.find(v=>v.candidateId===l.candidateId);
    if(weighted){
      l.mandatoryFailure ||= weighted.failed.length>0;l.weightedCases+=weighted.scoredCases;
      for(const item of weighted.cases)l.weightedSum+=item.score ?? 0;
    }
  }
  const summary=finalTotals?completeCoverage(manifest,page.status,analysis,state,finalTotals):null;
  db.prepare("INSERT INTO batch_ci_coverage(run,cursor,counts,coverage) VALUES(?,?,?,?) ON CONFLICT(run) DO UPDATE SET cursor=excluded.cursor,counts=excluded.counts,coverage=excluded.coverage")
    .run(manifest.id,next,JSON.stringify(state),summary?JSON.stringify(summary):null);
}
