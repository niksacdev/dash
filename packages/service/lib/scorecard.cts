import {isGdpvalJudge} from "./gdpval-grading.cjs";
import { z } from "opik";
import { hash } from "./packs.cjs";
import { isInformationalRule } from "./grader-catalog.cjs";
import type { RunManifest } from "./run-types.cjs";
import type { RunReport } from "./run-report.cjs";

const row = z.strictObject({key:z.string().min(1).max(300),weight:z.number().int().min(0).max(100),mandatory:z.boolean()});
export const weightsSchema = z.array(row).min(1).max(32).refine(rows =>
  rows.reduce((sum,r)=>sum+r.weight,0)===100 && new Set(rows.map(r=>r.key)).size===rows.length,
  "Use each business criterion once and allocate exactly 100 points.");
export type Weights = z.infer<typeof weightsSchema>;
export const policySchema = z.strictObject({version:z.literal(1),id:z.string().regex(/^[a-f0-9]{64}$/),rows:weightsSchema});
export type Policy = z.infer<typeof policySchema>;
const gateFailure=z.object({caseId:z.string(),key:z.string()});
export const scorecardResult=z.object({policy:policySchema,lanes:z.array(z.object({
  candidateId:z.string(),score:z.number().nullable(),scoredCases:z.number(),failed:z.array(gateFailure),
  missing:z.array(gateFailure),cases:z.array(z.object({caseId:z.string(),score:z.number().nullable()}))
}))});
type Metrics=Pick<RunReport,"metrics"|"candidates"|"caseCount"|"observedOutcomes">;
export function makePolicy(raw:Weights,keys:readonly string[]):Policy {
  const checked=weightsSchema.safeParse(raw);
  if(!checked.success)throw Error("Allocate exactly 100 whole percentage points across distinct business criteria.");
  const rows=checked.data.sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
  const allowed=new Set(keys);
  if(rows.length!==allowed.size || rows.some(r=>!allowed.has(r.key)))
    throw Error("The selected graders changed. Review every business criterion and its weight before continuing.");
  return {version:1,id:hash([1,rows]),rows};
}
export function pinScorecard(raw:Weights,m:RunManifest):Policy {
  if(m.inspectionOnly || m.measureGraders?.some(v=>!v.graderId))throw Error("Map every approved measure to a grader before weighting the run.");
  const graders=m.graders.filter(g=>!(g.type==="catalog" && isInformationalRule(g.ruleKey)));
  const keys=graders.map(g=>g.id);
  if(m.pack && m.datasetScorer!=="selected-graders")keys.push("@scenario");
  const rows=raw.map(r=>{
    let key=r.key;
    if(/^@measure\/[0-7]$/.test(key)) key=m.measureGraders?.[Number(key.slice(9))]?.graderId ?? "";
    if(key==="@case") key=graders.find(g=>g.id.startsWith("case-judge/") || isGdpvalJudge(g))?.id ?? "";
    if(key==="@outcome") key=graders.find(g=>g.origin?.kind==="approved-outcome" && g.origin.promptId===m.approvedPromptId && !m.measureGraders)?.id ?? "";
    return {...r,key};
  });
  return makePolicy(rows,keys);
}
export function criterionKey(metric:{id:string;builtIn:boolean}):string {return metric.builtIn?"@scenario":metric.id;}
export function calculateScorecard(policy:Policy,analysis:Metrics){
  const metrics=new Map(analysis.metrics.filter(m=>!m.informational).map(m=>[criterionKey(m),m]));
  const checked=makePolicy(policy.rows,[...metrics.keys()]);
  if(checked.id!==policy.id)throw Error("The saved scorecard does not match its pinned revision.");
  const lookups=new Map([...metrics].map(([key,m])=>[key,new Map(m.caseScores.map(r=>[r.caseId,r.values]))]));
  const caseIds=analysis.metrics[0]?.caseScores.map(c=>c.caseId) ?? [];
  const safety=analysis.observedOutcomes.find(o=>o.field==="falseAccept");
  const lanes=analysis.candidates.map((candidate,index)=>{
    const failed:{caseId:string;key:string}[]=[],missing:{caseId:string;key:string}[]=[];
    const cases=caseIds.map(caseId=>{
      let points=0,complete=true;
      for(const r of policy.rows){
        if(!r.weight && !r.mandatory)continue;
        const metric=metrics.get(r.key),grade=lookups.get(r.key)?.get(caseId)?.[index];
        if(!metric || metric.comparisonIssue || grade?.candidateId!==candidate.id || grade.score==null || (r.mandatory && grade.pass==null)){
          missing.push({caseId,key:r.key});complete=false;continue;
        }
        points+=r.weight*grade.score;
        if(r.mandatory && grade.pass===false)failed.push({caseId,key:r.key});
      }
      return {caseId,score:complete?points/100:null};
    });
    const observed=safety?.values.find(v=>v.candidateId===candidate.id);
    for(const caseId of observed?.caseIds ?? [])failed.push({caseId,key:"@false-accept"});
    const scoredCases=cases.filter(c=>c.score!==null).length;
    const complete=cases.length===analysis.caseCount && scoredCases>0 && scoredCases===cases.length;
    return {candidateId:candidate.id,score:complete?cases.reduce((sum,c)=>sum+(c.score ?? 0),0)/cases.length:null,scoredCases,failed,missing,cases};
  });
  return {policy,lanes};
}
export function scorecardVerdict(card:z.infer<typeof scorecardResult>,a:Metrics,status:string){
  const safety=a.observedOutcomes.find(o=>o.field==="falseAccept");
  return weightedVerdict(card.lanes.map(l=>({candidateId:l.candidateId,score:l.score,failed:l.failed.length>0})),status,
    !safety?.values.some(v=>v.total!==a.caseCount));
}
export function weightedVerdict(lanes:{candidateId:string;score:number|null;failed:boolean}[],status:string,observedEveryCase:boolean){
  if(status!=="completed" || !lanes.length || lanes.some(l=>l.score===null) || !observedEveryCase)
    return {verdict:"incomplete" as const,summary:"A required score or domain outcome is missing. Inspect the case evidence before comparing totals."};
  const eligible=lanes.filter(l=>!l.failed).sort((x,y)=>(y.score ?? 0)-(x.score ?? 0));
  if(!eligible.length)return {verdict:"unsafe" as const,summary:"Every candidate failed a mandatory check. Inspect the affected cases."};
  if(lanes.length===1)return {verdict:"single" as const,summary:"The candidate met the mandatory checks. Its weighted results are shown below."};
  if(eligible.length>1 && Math.abs((eligible[0].score ?? 0)-(eligible[1].score ?? 0))<1e-12)return {verdict:"tie" as const,summary:"The eligible candidates earned equal weighted totals."};
  return {verdict:"winner" as const,winnerId:eligible[0].candidateId,summary:eligible.length===1?"Only one candidate passed every mandatory check.":"The leading candidate earned more weighted points and passed every mandatory check."};
}
