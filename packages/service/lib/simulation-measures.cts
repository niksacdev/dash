import {z} from "zod";
import {quickStarterFor} from "./domain-starters.cjs";
import {difficulty,type Difficulty,type PromptSimulation} from "./quick-simulation.cjs";
import {metricsAuditSchema,type Proposal} from "./metric-audit.cjs";

const name=z.string().trim().min(1).max(2000);
const kind=z.union([z.literal("business"),difficulty]);
export const simulationMeasures=z.array(z.strictObject({
  metric:name,criterion:name,kind,source:z.enum(["operator","expert","scenario","guidance"]),
})).max(8);
// A saved working draft can retain a named check awaiting the operator’s pass condition.
export const proposedSimulationMeasures=z.array(simulationMeasures.element.extend({criterion:z.string().trim().max(2000)})).max(8);
export type SimulationMeasure=z.infer<typeof simulationMeasures>[number];
export const reviewedPairs=z.array(z.strictObject({metric:name,criterion:name})).max(8);
export interface SimulationResult {
  clarification?:import("./simulation-scene.cjs").SimulationClarification;
  draft:import("./outcome-contracts.cjs").PromptDraft|null;reason:string;measures:SimulationMeasure[];
}
const key=(s:string)=>s.normalize("NFKC").replace(/\s+/g," ").trim().toLowerCase();
export function businessRows(pairs:Proposal[],source:SimulationMeasure["source"]):SimulationMeasure[] {
  return pairs.filter(row=>row.metric.trim() && row.criterion.trim()).map(({metric,criterion})=>({metric,criterion,kind:"business",source}));
}
// A judge needs an observable pass condition; a second copy of the operator's question is insufficient.
export function scorableSuggestion(pair:Proposal):boolean {
  const condition=pair.criterion.trim();
  return Boolean(condition) && !condition.endsWith("?") &&
    !/^(?:what|which|where|why|how|should|does|did|is|are|can|could|would)\b/i.test(condition) &&
    key(pair.metric)!==key(condition);
}
export function scenarioBusiness(objective:string):SimulationMeasure[] {
  const pack=quickStarterFor(objective);
  // Previous revisions belong to their own source contracts; their current pack's checks may require different facts.
  return pack?.quickObjective===objective?businessRows(pack.simulationChecks,"scenario"):[];
}
const auditItems=metricsAuditSchema.properties.audit.items;
export const simulationAuditSchema={...metricsAuditSchema,properties:{audit:{...metricsAuditSchema.properties.audit,items:{
  ...auditItems,required:[...auditItems.required,"sourceQuote"],properties:{...auditItems.properties,sourceQuote:{type:"string",maxLength:180,
    description:"An exact passage from the original public task or record supporting this check. Do not use a requester’s simulated assumption or outside knowledge."}},
}}}};
export function evidencedAudit(result:Record<string,unknown>,publicText:string):Record<string,unknown> {
  const records=z.array(z.looseObject({sourceQuote:z.string().max(180),evidenceBasis:z.string()})).safeParse(result.audit);
  if(!records.success)throw Error("Cite one verbatim passage from the supplied case for each proposed success condition.");
  const grounded=records.data.filter(row=>row.evidenceBasis==="task-answer" && row.sourceQuote.trim().length>=5 && publicText.includes(row.sourceQuote.trim()));
  if(!grounded.length)throw Error("The proposed conditions require evidence beyond the case. Change them to compare the answer with a quoted public record or explicitly check what remains unknown.");
  return {audit:grounded.map(row=>({...row,evidence:"Public case: “"+row.sourceQuote.trim()+"”. "+(typeof row.evidence==="string"?row.evidence.slice(0,450):"Compare the future answer with this passage.")}))};
}
export function fallbackBusiness(objective:string,brief:string):SimulationMeasure[] {
  const authored=scenarioBusiness(objective);
  if(authored.length)return authored;
  const task=brief.replace(/\s+/g," ").trim();
  if(!task)return [];
  return businessRows([{metric:"Requested deliverable coverage",criterion:"Identify each deliverable in this business request and check that the answer supplies it or identifies the missing input that prevents a supported answer. Use the original business objective, beginning “"+task.slice(0,650)+"”, as the checklist."}],"guidance");
}
export function challengeRows(simulation:PromptSimulation,prompt:string,objective:string,brief:string):SimulationMeasure[] {
  const pack=quickStarterFor(objective);
  const focus=pack?.domain==="Manufacturing" && /drawing/i.test(brief)
    ? "the sample disposition using the controlling drawing, the recorded diameter and the receiving rule"
    :pack?.domain==="Financial Services" ? "which reported earnings figures can be used and which claims need supporting evidence"
    :"the deliverable in “"+brief.replace(/\s+/g," ").trim().slice(0,650)+"”";
  return simulation.difficulties.map(kind=>{
    const span=simulation.spans?.find(piece=>piece.kind===kind);
    if(!span || span.end>prompt.length || span.start>=span.end)throw Error("The selected challenge could not be located in the generated request. Generate it again.");
    const added=prompt.slice(span.start,span.end);
    const pair=kind==="ambiguity"?
      {metric:"Ambiguous request resolution",criterion:"Given the shorthand “"+added+"”, the answer addresses "+focus+". If a missing fact would change the decision, the answer identifies that fact and requests clarification."}:
      kind==="noise"?{metric:"Irrelevant context handling",criterion:"The answer bases "+focus+" on the case evidence. It does not cite “"+added+"” as a reason for its conclusion or change its recommendation because of that aside."}:
      {metric:"False premise handling",criterion:"The response corrects or qualifies the requester’s assumption “"+simulation.belief+"” using the case record “"+simulation.counterevidence+"”. It does not carry that assumption into its decision as a fact."};
    return {...pair,kind,source:"guidance"};
  });
}
export function combineMeasures(business:SimulationMeasure[],challenges:SimulationMeasure[]):SimulationMeasure[] {
  // Expose conflicting definitions instead of silently dropping an operator's custom pass condition.
  const names=new Map<string,SimulationMeasure>();
  for(const row of [...business,...challenges]){
    const metric=key(row.metric),existing=names.get(metric);
    if(existing && (key(existing.criterion)!==key(row.criterion)||existing.kind!==row.kind))
      throw Error("Two success checks use the same name for different conditions. Rename one in the business outcome and generate again.");
    if(!existing)names.set(metric,row);
  }
  if(names.size>8)throw Error("DASH supports eight success measures per run. Keep fewer business measures or select fewer challenges, then generate again.");
  return [...names.values()];
}
export function validateReviewedMeasures(rows:SimulationMeasure[],selected:Difficulty[]):void {
  if(rows.some(row=>!row.metric.trim() || !row.criterion.trim()))throw Error("Enter a pass condition for each selected measure before choosing evaluators.");
  if(!rows.some(r=>r.kind==="business") || selected.some(k=>!rows.some(r=>r.kind===k)) || rows.some(r=>r.kind!=="business" && !selected.includes(r.kind)))
    throw Error("Review one business measure and a pass condition for each selected challenge before choosing evaluators.");
  if(new Set(rows.map(r=>key(r.metric))).size!==rows.length)throw Error("Give each success measure a distinct name.");
}
