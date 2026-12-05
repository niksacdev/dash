import {z} from "zod";
import {hash} from "./content-hash.cjs";
import type {ApprovedPrompt} from "./outcome-contracts.cjs";
import {simulationSource} from "./quick-simulation.cjs";
import {proposedSimulationMeasures,reviewedPairs,simulationMeasures,validateReviewedMeasures,type SimulationMeasure} from "./simulation-measures.cjs";

const business=(rows:SimulationMeasure[])=>rows.every(row=>row.kind==="business");
export const approvedBusiness=simulationMeasures.refine(business,"Success criteria must assess the original business objective.");
const proposedBusiness=proposedSimulationMeasures.refine(business);
export const criteriaRequest=z.strictObject({
  expertOccupation:z.string().trim().min(1).max(180).optional(),
  draftId:z.string().trim().min(1).max(128),requestId:z.string().trim().min(1).max(64).optional(),
  measures:z.array(reviewedPairs.element.extend({criterion:z.string().trim().max(2000)})).max(8)
    .refine(rows=>new Set(rows.map(row=>row.metric.normalize("NFKC").replace(/\s+/g," ").toLowerCase())).size===rows.length,"Give each business measure a distinct name.").optional(),
});

export interface ObjectiveWorkflow {
  workflowVersion?:2;
  criteriaStage?:"pending"|"review";
  sourceRecord?:string;
  criteriaBasisHash?:string;
  successCriteria?:SimulationMeasure[];
  criteriaNotice?:string;
}
export function criteriaBasis(objective:string,domain:string,sourceRecord:string):string {
  return hash({objective,domain,sourceRecord});
}
export function retainsSource(prompt:string,source:string,originalObjective:string):boolean {
  // An unchanged objective already contains every original fact in its original
  // position. Edited requests use the canonical, independently verified suffix.
  return !source || prompt===originalObjective || prompt.endsWith("\n\n"+source);
}
// Model rewordings of a published scenario check cannot introduce new operands or override a known evidence gap.
// A conservative rejection keeps the versioned pass condition available for review.
const grammar=new Set(("a an the and or of by with against to in on as from for that which who whether how what why when only also both each every " +
  "it its this those these must should will would can could may is are be been being was were has have had do does did " +
  "use uses using check verify compare match agree correctly accurately explicitly supported supporting supply state identify distinguish give cite note " +
  "describe mention require include answer response candidate output same expected value reported stated provided relevant source evidence figure condition").split(" "));
function basisWords(text:string):string[] {
  return (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(word=>word.replace(/(?:ing|ed|es|s)$/,""));
}
const grammaticalRoots=new Set(basisWords([...grammar].join(" ")));
const gap=/\b(?:no|not|never|cannot|missing|lacks?|without|unavailable|absent|unsupported|unquantified|unknown|unverified|unresolved|undisclosed)\b/i;
export function withinPublishedBasis(criterion:string,objective:string,standards:SimulationMeasure[],metric:string):boolean {
  if(!standards.length)return true;
  const named=standards.find(row=>row.metric===metric);
  const vocabulary=new Set(basisWords([objective,...standards.map(row=>row.criterion)].join(" ")));
  if(basisWords(criterion).some(word=>word && !vocabulary.has(word) && !grammaticalRoots.has(word)))return false;
  if(!named)return true;
  if(gap.test(named.criterion) && !gap.test(criterion))return false;
  const required=new Set(basisWords(named.criterion).filter(word=>word && !grammaticalRoots.has(word)));
  const mentioned=new Set(basisWords(criterion).filter(word=>required.has(word)));
  return mentioned.size>=Math.min(2,required.size);
}
export function inheritedBusiness(parent:ApprovedPrompt,objective:string,domain:string,source:string):SimulationMeasure[] {
  if(parent.mode!=="quick" || parent.objective!==objective || parent.domain!==domain || !retainsSource(parent.prompt,source,objective))return [];
  if(parent.workflowVersion===2 && parent.sourceRecord!==source)return [];
  // Legacy simulation rows can identify both author and purpose. Plain untagged historical metrics cannot.
  return (parent.successCriteria ?? parent.simulationMeasures ?? []).filter(row=>row.kind==="business" && row.source==="operator" && row.criterion);
}
export function readObjectiveWorkflow(raw:Record<string,unknown>,state:"draft"|"approved",objective:string,prompt:string,domain:string,structured:boolean):ObjectiveWorkflow {
  if(raw.workflowVersion===undefined)return {};
  const result=z.object({workflowVersion:z.literal(2),criteriaStage:z.enum(["pending","review"]),sourceRecord:z.string().max(24000),
    criteriaBasisHash:z.string().optional(),successCriteria:state==="draft"?proposedBusiness:approvedBusiness,criteriaNotice:z.string().max(2000).optional()}).parse(raw);
  if(raw.mode!=="quick" || result.sourceRecord!==simulationSource(objective,objective,structured).source || !retainsSource(prompt,result.sourceRecord,objective))
    throw Error("The saved prompt does not contain its original public case record.");
  const pairs=result.successCriteria.map(({metric,criterion})=>({metric,criterion}));
  const recorded=z.array(z.object({metric:z.string(),criterion:z.string()})).max(8).parse(raw.metricCriteria);
  if(JSON.stringify(recorded)!==JSON.stringify(pairs) || JSON.stringify(raw.metrics)!==JSON.stringify(pairs.map(row=>row.metric)) ||
      JSON.stringify(raw.requirements)!==JSON.stringify(pairs.map(row=>row.criterion).filter(Boolean)))throw Error("The recorded scorecard does not match the reviewed business criteria.");
  if(result.criteriaStage==="pending"){
    if(state==="approved" || result.successCriteria.length || result.criteriaBasisHash)throw Error("Generate and review business success criteria before approval.");
  }else{
    if(result.criteriaBasisHash!==criteriaBasis(objective,domain,result.sourceRecord))throw Error("The saved success criteria belong to a different objective or case record.");
    if(state==="approved")validateReviewedMeasures(result.successCriteria,[]);
  }
  return result;
}
