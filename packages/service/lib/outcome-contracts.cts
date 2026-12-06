import type {UiPlanningAttempt} from "../contracts/index.cjs";
import {omittedChallenges,readSimulation,type PromptSimulation} from "./quick-simulation.cjs";
import {decodeQuickOutputSchema, decodeQuickTaskInput, schemaReviewRecord, type SchemaReview, type QuickOutputSchema, type QuickTaskInput} from "./quick-structure.cjs";
import {z} from "zod";
import {readObjectiveWorkflow,type ObjectiveWorkflow} from "./objective-criteria.cjs";
import {proposedSimulationMeasures,simulationMeasures,type SimulationMeasure} from "./simulation-measures.cjs";
import {cachedInputTokenCount} from "./runtime-types.cjs";
import {isRecord,isDomain,decodeAgentPin,type AgentPin,type Domain} from "../agents/registry.cjs";
import {decodeRoleSnapshot,type RoleSnapshot} from "./domain-profiles.cjs";
import type {PlanningAttempt,PlannerIdentity} from "./planner-routing.cjs";
import {persistedAudit,rationaleSchema,type MetricAudit,type PromptRationale} from "./metric-audit.cjs";
import {expertLookupReceipt,type ExpertLookupReceipt} from "./expert-lookup.cjs";
import {occupationalExpertRoute,type OccupationalExpertRoute} from "./occupational-experts.cjs";
const planningDomainSource=z.enum(["dataset","user","starter","inferred","default"]);
export type PlanningDomainSource = z.infer<typeof planningDomainSource>;
export type PlanningPurpose = "draft" | "generate" | "suggest";
export type RunMode = "quick"|"dataset";
export interface DesignRequest {
  expertOccupation?:string; mode:RunMode; structuredOutput?:boolean; requestId?:string; objective:string; metrics?:string; domain?:string; inputCap?:number|null; outputCap?:number|null;
  datasetId?:string|null; parentId?:string|null; suggestionId?:string|null; sourceRunId?:string|null;
  measures?:{metrics:string[];criteria:string[]}|null;
}
export interface ScenarioContract {
  id:string; title:string; description?:string; scorer?:string; system:string; outputSchema:unknown; metrics:string[];
}
export interface EvidenceCoverage {cases:number;referenceCases:number;rubricCases:number}
export interface DesignContext {
  publishedTaskContext?:{taskId:string;occupation:string;sector:string;originalRequest:string;scope:string}[];
  hasVerifiedVisualEvidence?:true;
  planningRoute?:import("./planner-routing.cjs").PlanningRoute;
  groundSimulationMetrics?:boolean;
  originalBusinessCriteria?:boolean;
  operatorBusinessCriteria?:{metric:string;criterion:string}[];
  resolvedDomain?:{domain:Domain;source:PlanningDomainSource};
  coverage?:EvidenceCoverage;
  pack?:ScenarioContract; datasetId?:string; version?:string|null; split?:string|null; industry?:string|null;
  priorRun?:{id:string}; onStage?:(event:PlanningAttempt & {mode:RunMode;requestId:string})=>void;
}
export function required(value:unknown,name:string,max=24000):string {
  if (typeof value!=="string" || !value.trim() || value.length>max)
    throw Error(name+" must be text between 1 and "+max+" characters.");
  return value.trim();
}
export function optional(value:unknown,name:string,max:number):string {
  return value==null||value==="" ? "" : required(value,name,max);
}
export function lines(value:unknown,label:string,maxLength=1000,minimum=1):string[] {
  if (!Array.isArray(value) || value.length<minimum || value.length>8)
    throw Error(label+" must contain between "+minimum+" and eight entries.");
  return [...new Set(value.map((x:unknown)=>required(x,label,maxLength)))];
}
export function cap(value:unknown,name:string):number|null {
  if (value==null) return null;
  if (typeof value!=="number" || !Number.isSafeInteger(value) || value<1 || value>1000000)
    throw Error(name+" must be a whole number between 1 and 1,000,000 tokens.");
  return value;
}
const draftConditions=z.array(z.string().trim().max(2000)).max(8);
export function decodeRequest(raw:unknown,purpose:"planning"|"simulate"="planning"):DesignRequest {
  if (!isRecord(raw) || (raw.mode!=="quick" && raw.mode!=="dataset")) throw Error("Choose Quick compare or Dataset run.");
  if (raw.structuredOutput !== undefined && typeof raw.structuredOutput !== "boolean")
    throw Error("Structured outputs must be enabled or disabled.");
  if (raw.structuredOutput && raw.mode !== "quick") throw Error("A dataset uses its pinned scenario output contract.");
  const measures=raw.measures;
  if (measures!=null && !isRecord(measures)) throw Error("Invalid selected measures.");
  return {mode:raw.mode,structuredOutput:raw.structuredOutput,requestId:optional(raw.requestId,"Planning request ID",64),objective:required(raw.objective,"Business outcome",12000),metrics:optional(raw.metrics,"Business metrics",2000),
    domain:optional(raw.domain,"Planning domain",100),...(raw.expertOccupation!==undefined && raw.expertOccupation!=="" && {expertOccupation:required(raw.expertOccupation,"Occupational expert",180)}),inputCap:cap(raw.inputCap,"Input budget"),outputCap:cap(raw.outputCap,"Output budget"),
    datasetId:optional(raw.datasetId,"Dataset snapshot",256)||null,parentId:optional(raw.parentId,"Parent prompt",256)||null,
    sourceRunId:optional(raw.sourceRunId,"Source run",256)||null,suggestionId:optional(raw.suggestionId,"Suggestion ID",256)||null,
    measures:measures==null?null:{metrics:lines(measures.metrics,"Selected metrics",2000,0),criteria:purpose==="simulate"?draftConditions.parse(measures.criteria):lines(measures.criteria,"Success criteria",2000,0)}};
}
interface PromptCore extends ObjectiveWorkflow {
  expertOccupation?:string;
  occupationalExpert?:OccupationalExpertRoute;
  expertLookup?:ExpertLookupReceipt;
  simulation?:PromptSimulation;
  omittedDifficulties?:z.infer<typeof omittedChallenges>;
  authorReceipt?:{prompt:string;simulation:PromptSimulation};
  simulationMeasures?:SimulationMeasure[];
  schemaReview?:SchemaReview;
  outputSchema?:QuickOutputSchema;
  input?:QuickTaskInput;
  metricCriteria?:{metric:string;criterion:string}[];
  domainSource?:PlanningDomainSource;
  mode:RunMode; prompt:string; objective:string; title:string; domain:Domain; metrics:string[]; requirements:string[];
  datasetId:string|null; packId:string|null; contractHash:string|null; inputCap:number|null; outputCap:number|null;
  designer:PlannerIdentity|null;
  auditCoverage?:EvidenceCoverage; metricAudit?:MetricAudit[]; promptRationale?:PromptRationale; auditAgent?:AgentPin; auditDesigner?:PlannerIdentity;
  planningAttempts?:UiPlanningAttempt[];
  agents?:RoleSnapshot[];
  workflowAgents?:AgentPin[];
}
export interface PromptDraft extends PromptCore {draftId:string;parentId:string|null;[key:string]:unknown}
export interface ApprovedPrompt extends PromptCore {id:string;familyId:string;version:number;[key:string]:unknown}
export interface MetricSuggestion {
  expertRole?:RoleSnapshot; occupationalExpert?:OccupationalExpertRoute; expertLookup?:ExpertLookupReceipt;
  auditCoverage?:EvidenceCoverage; metricAudit?:MetricAudit[]; auditAgent?:AgentPin; auditDesigner?:PlannerIdentity;
  id:string; domain:Domain;domainSource?:PlanningDomainSource;expertVersion:number;model:string;designer:PlannerIdentity;planningAttempts:PlanningAttempt[];metrics:string[];criteria:string[];criteriaReview?:{omitted:number;reasons:string[];supplementSource?:string};
}
const savedPlanningCall = z.object({
  stage:z.string(), model:z.string(), status:z.enum(["succeeded","failed","canceled"]),
  revision:z.string().nullable().optional(), provider:z.string().optional(), attempt:z.int().positive().optional(),
  requestId:z.string().optional(), queryId:z.string().optional(), reason:z.string().optional(), fallbackReason:z.string().optional(),
  startedAt:z.int().nonnegative().optional().catch(undefined), elapsedMs:z.int().nonnegative().optional().catch(undefined),
  modelTtftMs:z.number().nonnegative().optional().catch(undefined), firstVisibleOutputMs:z.number().nonnegative().optional().catch(undefined),
  discoveryMs:z.int().nonnegative().optional().catch(undefined), firstTokenMs:z.int().nonnegative().optional().catch(undefined),
  tokensPerSecond:z.number().positive().optional().catch(undefined),
  energy:z.object({scope:z.literal("Whole device"),source:z.string().max(240).nullable(),sampled_seconds:z.number().nonnegative(),
    estimated_energy_j:z.number().nonnegative().nullable()}).optional().catch(undefined),
  usage:z.object({inputTokens:z.int().nonnegative().nullable(),outputTokens:z.int().nonnegative().nullable(),
    cachedInputTokens:z.unknown().optional(),estimatedCostUsd:z.number().nonnegative().nullable()})
    .transform(({cachedInputTokens,...usage})=>{
      const reads=cachedInputTokenCount(usage.inputTokens,cachedInputTokens);
      return reads===null ? usage : {...usage,cachedInputTokens:reads};
    }).optional().catch(undefined),
});
function savedPlanningCalls(raw:unknown):UiPlanningAttempt[]|undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((call:unknown) => {
    const parsed = savedPlanningCall.safeParse(call);
    return parsed.success ? [parsed.data] : [];
  });
}
export function decodeApprovedPrompt(raw:unknown,state:"approved"|"draft"="approved"):ApprovedPrompt {
  if (!isRecord(raw) || typeof raw.id!=="string" || typeof raw.familyId!=="string" || typeof raw.version!=="number" ||
      !Number.isSafeInteger(raw.version)||raw.version<1||(raw.mode!=="quick"&&raw.mode!=="dataset")||!isDomain(raw.domain)||
      typeof raw.prompt!=="string"||typeof raw.objective!=="string") throw Error("Invalid approved prompt revision.");
  let designer:PlannerIdentity|null=null;
  if (raw.designer!=null) {
    const d=raw.designer;
    if (!isRecord(d)||typeof d.model!=="string"||typeof d.provider!=="string"||!(d.revision==null||typeof d.revision==="string")) throw Error("Invalid planning model in approved prompt.");
    designer={...d,provider:d.provider,model:d.model,revision:d.revision??null};
  }
  const key=(value:unknown) => {if(value==null||typeof value==="string")return value??null;throw Error("Invalid snapshot ID in approved prompt.");};
  const agents=raw.agents, workflowAgents=raw.workflowAgents;
  if (agents!=null && !Array.isArray(agents)) throw Error("Invalid saved domain agent revisions.");
  if (workflowAgents!=null && !Array.isArray(workflowAgents)) throw Error("Invalid saved workflow agent revisions.");
  const {expertOccupation,occupationalExpert,expertLookup,omittedDifficulties,workflowVersion,criteriaStage,sourceRecord,criteriaBasisHash,successCriteria,criteriaNotice,authorReceipt,simulation,simulationMeasures:preparedMeasures,domainSource,metricAudit,promptRationale,auditAgent,auditDesigner,auditCoverage,metricCriteria,outputSchema,input,schemaReview,...record}=raw;
  if ((outputSchema===undefined)!==(input===undefined)) throw Error("The saved structured prompt is missing its JSON input or output schema.");
  if (outputSchema!==undefined && raw.mode!=="quick") throw Error("A dataset prompt cannot override its scenario output contract.");
  const coverage=z.object({cases:z.int().nonnegative(),referenceCases:z.int().nonnegative(),rubricCases:z.int().nonnegative()}).refine(c=>c.referenceCases<=c.cases && c.rubricCases<=c.cases);
  const identity=z.object({provider:z.string(),model:z.string(),revision:z.string().nullable()});
  const attribution=planningDomainSource.safeParse(domainSource);
  const sequence=readObjectiveWorkflow(raw,state,raw.objective,raw.prompt,raw.domain,outputSchema!==undefined);
  let authored:PromptCore["authorReceipt"];
  if(authorReceipt!==undefined){
    if(state!=="approved" || sequence.workflowVersion!==2 || !isRecord(authorReceipt) || typeof authorReceipt.prompt!=="string" ||
      authorReceipt.prompt.length>24000 || authorReceipt.prompt===raw.prompt)throw Error("Invalid original model prompt receipt.");
    const original=readSimulation(authorReceipt.simulation,authorReceipt.prompt,raw.objective,outputSchema!==undefined);
    if(!original.composition || original.baseline!==raw.objective || original.implementer.domain!==raw.domain)
      throw Error("The original model prompt does not match its recorded source.");
    authored={prompt:authorReceipt.prompt,simulation:original};
  }
  const omitted=omittedDifficulties===undefined?undefined:omittedChallenges.parse(omittedDifficulties);
  if(omitted?.length && (sequence.workflowVersion!==2 || (isRecord(simulation) && Array.isArray(simulation.difficulties) &&
      omitted.some(row=>(simulation.difficulties as unknown[]).includes(row.kind)))))throw Error("The saved prompt has conflicting simulation conditions.");
  return {...record,...sequence,...(expertOccupation!==undefined && {expertOccupation:required(expertOccupation,"Occupational expert",180)}),
    ...(occupationalExpert!==undefined && {occupationalExpert:occupationalExpertRoute.parse(occupationalExpert)}),
    ...(expertLookup!==undefined && {expertLookup:expertLookupReceipt.parse(expertLookup)}),...(omitted?.length && {omittedDifficulties:omitted}),...(authored && {authorReceipt:authored}),...(preparedMeasures!==undefined && {simulationMeasures:(state==="draft"?proposedSimulationMeasures:simulationMeasures).parse(preparedMeasures)}),...(simulation!==undefined && {simulation:readSimulation(simulation,raw.prompt,raw.objective,outputSchema!==undefined)}),...(attribution.success && {domainSource:attribution.data}),...(schemaReview!==undefined && {schemaReview:schemaReviewRecord.parse(schemaReview)}),...(outputSchema!==undefined && {outputSchema:decodeQuickOutputSchema(outputSchema),input:decodeQuickTaskInput(input,raw.prompt,sequence.workflowVersion===2?[raw.objective,sequence.sourceRecord ?? ""]:undefined)}),...(metricCriteria!==undefined && {metricCriteria:z.array(z.object({metric:z.string().max(2000),criterion:z.string().max(2000)})).max(8).parse(metricCriteria)}),...(auditCoverage!==undefined && {auditCoverage:coverage.parse(auditCoverage)}),...(metricAudit!==undefined && {metricAudit:persistedAudit.parse(metricAudit)}),
    ...(promptRationale!==undefined && {promptRationale:rationaleSchema.parse(promptRationale)}),
    ...(auditAgent!==undefined && {auditAgent:decodeAgentPin(auditAgent)}),...(auditDesigner!==undefined && {auditDesigner:identity.parse(auditDesigner)}),planningAttempts:savedPlanningCalls(raw.planningAttempts),...(Array.isArray(agents) && {agents:agents.map(decodeRoleSnapshot)}),
    ...(Array.isArray(workflowAgents) && {workflowAgents:workflowAgents.map(decodeAgentPin)}),id:raw.id,familyId:raw.familyId,version:raw.version,mode:raw.mode,domain:raw.domain,prompt:raw.prompt,objective:raw.objective,
    title:typeof raw.title==="string"?raw.title:raw.objective,designer,metrics:lines(raw.metrics??[],"Saved metrics",2000,0),
    requirements:sequence.successCriteria?.map(row=>row.criterion).filter(Boolean) ?? lines(raw.requirements??[],"Saved criteria",2000,0),datasetId:key(raw.datasetId),packId:key(raw.packId),contractHash:key(raw.contractHash),
    inputCap:cap(raw.inputCap,"Input budget"),outputCap:cap(raw.outputCap,"Output budget")};
}
