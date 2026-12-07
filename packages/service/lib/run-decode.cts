import {pinnedVariationPairs} from "./gdpval-variation-pairs.cjs";
import {agentNoAnswer,agentLengthStop,lastLengthLimitedTurn} from "./agent-length-stop.cjs";
import {candidateScope,scopeForKinds} from "./candidate-scope.cjs";
import {z} from "opik";
import {panelDecisionReceipt} from "./automotive-visual-contract.cjs";
import {pinnedVisualCases} from "./visual-cases.cjs";
import {policySchema} from "./scorecard.cjs";
import {pinnedMeasure} from "./measure-graders.cjs";
import {jsonText,isScenarioPack,structuredAnswerPolicy} from "./run-types.cjs";
import type {RunManifest,RunResult,ScenarioPack} from "./run-types.cjs";
import {modelPredictionTtft,bindPublicRationale,agentRunReceiptSchema,rateLimitSchema,startEvidenceValues,cachedInputTokenCount,isCandidate,type Candidate} from "./runtime-types.cjs";
import {decodeGraderSpec} from "./graders.cjs";
import {decodeApprovedPrompt} from "./outcome-workflow.cjs";

const str = z.string(), num = z.number(), n = num.nullable(), nullable = str.nullable();
const turn = z.object({role:z.enum(["system","user","assistant"]),content:str}).passthrough();
const budget = z.object({inputCap:n,outputCap:n}).passthrough();
const guardrailShape = {reasoningPolicy:str.optional(),status:z.enum(["verified","blocked","unverified","not-applicable"]),requestedInputCap:n,requestedOutputCap:n,
  inputTokens:n,contextTokens:n,maxOutputTokens:n.optional(),outputReserve:n,source:str,message:str,
  inputOptimization:z.object({status:z.enum(["preserved","compacted","already_compact"]),charactersSaved:num}).optional()};
const guardrail=z.object(guardrailShape).passthrough();
export const savedMetadata=z.object({industry:str,family:str,category:str,source:str,tags:z.array(str),changeNote:str,parentId:nullable}).passthrough();
const runSummary=z.object({caseWindow:z.union([z.literal(0),z.literal(1)]).optional().transform(value=>value===1),candidateScope:candidateScope.nullish(),id:str,created:str,status:z.enum(["queued","running","completed","failed","canceled","interrupted"]),title:str,mode:z.enum(["quick","dataset"]),fixture:z.union([z.literal(0),z.literal(1)]),industry:nullable,datasetId:nullable});
export const savedRunSummary=runSummary.extend({firstKind:str.nullish(),secondKind:str.nullish()})
  .transform(({firstKind,secondKind,...summary})=>({...summary,
    candidateScope:summary.candidateScope ?? scopeForKinds([firstKind,secondKind].filter((kind):kind is string=>!!kind))}));
export type RunSummary=z.infer<typeof savedRunSummary>;
export const decodeRunSummary=(row:unknown):RunSummary=>savedRunSummary.parse(row);
const datasetSummary=z.object({writtenGdpval:z.union([z.literal(0),z.literal(1)]).transform(value=>value===1).optional(),derivedGdpval:z.union([z.literal(0),z.literal(1)]).transform(value=>value===1).optional(),publishedGdpval:z.union([z.literal(0),z.literal(1)]).transform(bound=>bound===1).optional(),id:str,pack:str,name:str,count:num,casesWithoutReference:num,casesWithRubric:num,version:str,split:z.enum(["development","holdout"]),origin:z.enum(["bundled","legacy","import"]),metadata:z.unknown().transform(v=>savedMetadata.parse(jsonText(v)))});
export type DatasetSummary=z.infer<typeof datasetSummary>;
export const decodeDatasetSummary=(row:unknown):DatasetSummary=>datasetSummary.parse(row);
const candidate=z.preprocess(v=>{
  if(v && typeof v==="object" && !("kind" in v))return {...v,kind:"provider" in v && v.provider==="fixture"?"fixture":"model"};
  return v;
},z.custom<Candidate>(isCandidate));
const devicePowerSummary=z.object({scope:z.literal("Whole device"),source:nullable,samples:num.int().nonnegative(),average_w:n,peak_w:n,sampled_seconds:num.nonnegative(),estimated_energy_j:n});
import {samplingSchema} from "./candidate-sampling.cjs";

const caseLimit=z.number().int().min(1).max(4);
const caseExecution=z.object({basis:z.literal("agent-requests").optional(),mode:z.enum(["auto","manual"]),workspaceLimit:caseLimit,limit:caseLimit,
  targets:z.array(z.object({candidateId:str,limit:caseLimit,capacity:z.object({
    source:z.enum(["lmstudio-instance","manual-setting","automatic-fallback"]),limit:num.int().positive(),
  }).optional().catch(undefined)})).min(1).max(2)});
const measuredMs=z.number().finite().nonnegative().optional().catch(undefined);
const adapterMs=z.number().int().nonnegative().optional().catch(undefined);
const externalRoles=z.object({candidate:adapterMs,judge:adapterMs,readiness:adapterMs,report:adapterMs,expertReview:adapterMs});
const harnessTiming=z.object({executionMs:measuredMs,preflightMs:measuredMs,reportMs:measuredMs,expertReviewMs:measuredMs,
  externalAdapterMs:adapterMs,outsideExternalAdapterMs:adapterMs,externalByRoleMs:externalRoles.optional().catch(undefined)})
  .transform(({externalAdapterMs,outsideExternalAdapterMs,externalByRoleMs,...timing})=>{
    if(externalAdapterMs===undefined || outsideExternalAdapterMs===undefined ||
        externalAdapterMs+outsideExternalAdapterMs!==timing.executionMs)return timing;
    const validRoles=externalByRoleMs && Object.values(externalByRoleMs).every(value=>value===undefined || value<=externalAdapterMs);
    return {...timing,externalAdapterMs,outsideExternalAdapterMs,...(validRoles && {externalByRoleMs})};
  });
const manifest=z.object({harnessTiming:harnessTiming.optional().catch(undefined),caseExecution:caseExecution.optional(),candidateScope:candidateScope.optional(),visualEvidence:z.unknown().transform(value=>pinnedVisualCases.parse(value)).optional(),executionMode:z.enum(["single-lane","parallel-lanes","parallel-cases"]).optional(),sharedDevicePower:devicePowerSummary.optional(),format:num,id:str,created:str,title:str,mode:z.enum(["quick","dataset"]),fixture:z.boolean(),
  gdpvalVariationPairs:z.unknown().transform(raw=>pinnedVariationPairs.parse(raw)).optional(),
  candidates:z.array(candidate),caseIds:z.array(str),pack:z.custom<ScenarioPack>(isScenarioPack).nullable(),
  graders:z.array(z.unknown().transform(decodeGraderSpec)).default([]),approvedPrompt:z.unknown().transform(v=>v==null?v:decodeApprovedPrompt(v)).optional(),
  skippedJudges:z.array(z.object({graderId:str,issue:z.enum(["unavailable","unloaded","unverified","native"])})).optional(),
  deliverableChecklistHashes:z.record(z.string(),z.string().regex(/^[a-f0-9]{64}$/)).optional(),
  scorecard:policySchema.optional(),inspectionOnly:z.literal(true).optional(),measureGraders:z.array(pinnedMeasure).max(8).optional(),taskAnswerDecisionGraderIds:z.array(z.string().min(1)).optional(),
  approvedPromptId:nullable.optional(),datasetScorer:z.enum(["scenario","selected-graders","exact-reference"]).nullable().optional(),
  prompt:nullable,effectiveSystem:nullable.optional(),objective:nullable.optional(),promptSource:str.optional(),tokenBudget:budget.optional(),
  datasetId:nullable,datasetMetadata:savedMetadata.partial({industry:true}).nullable().optional(),datasetVersion:nullable,split:nullable,industry:nullable.optional(),
  structuredAnswerPolicy:z.literal(structuredAnswerPolicy).optional(),
  policyHash:nullable,promptHash:str,caseSetHash:str,invocations:z.array(z.object({candidateId:str,adapter:str,template:nullable.optional(),reasoning:str.optional()}).passthrough()).optional(),
  outputPolicy:z.object({candidateIds:z.array(str).optional(),mode:str,automaticTarget:num,providerFallback:num}).passthrough().nullable().optional(),
  parameters:z.object({maxTokens:num.optional(),temperature:num.optional(),topP:samplingSchema.shape.topP,topK:samplingSchema.shape.topK}).passthrough(),device:z.object({platform:str,arch:str,release:str}).passthrough(),
  hostedDecisionApproved:z.boolean().optional(), parentId:nullable.optional(),repeatSeriesId:str.uuid().optional(),replayHash:nullable.optional(),animation:z.boolean(),error:str.optional(),
  guardrailFailure:z.object({...guardrailShape,candidateId:str,caseId:str}).passthrough().optional(),
}).passthrough();
const power=z.object({source:nullable,scope:str,interval_ms:num.optional(),samples:z.union([num,z.array(z.object({ms:num,watts:n}))]),
  average_w:n,peak_w:n.optional(),sampled_seconds:num.optional().catch(undefined),estimated_energy_j:n.optional().catch(undefined)});
const duration = num.nonnegative().finite().optional().catch(undefined);
const tokenTiming = num.nonnegative().finite().nullable().optional().catch(null);
const telemetry=z.object({
  start_evidence:z.enum(startEvidenceValues).optional().catch(undefined), guardrail_ms:duration, residency_check_ms:duration, template_check_ms:duration,
  latency_ms:num.optional(),first_token_ms:tokenTiming,input_tokens:n.optional(),output_tokens:n.optional(),provider_first_token_ms:tokenTiming,
  provider_ttft_scope:z.literal("single-prediction").optional().catch(undefined),
  reasoning_tokens:n.optional(),tokens_per_second:n.optional(),load_ms:n.optional(),model_instance_id:nullable.optional(),load_ns:n.optional(),
  prompt_ns:n.optional(),generation_ns:n.optional(),runtime_stop_reason:str.optional(),reasoning_control:str.optional(),reasoning_content_present:z.boolean().optional(),
  input_count_difference_within_budget:z.literal(true).optional().catch(undefined),
  device_power:power.nullable().optional(),cached_input_tokens:z.unknown().optional(),
}).passthrough().transform(({cached_input_tokens,...rest})=>{
  if (cached_input_tokens===undefined) return rest;
  return {...rest,cached_input_tokens:cachedInputTokenCount(rest.input_tokens,cached_input_tokens)};
});
export type StoredPower=z.infer<typeof power>;
const result=z.object({
  dashQueue:z.object({waitMs:num.int().nonnegative()}).optional().catch(undefined),
  dashEvaluation:z.object({checkpointMs:num.nonnegative().optional(),checkpointWrites:num.int().positive().optional(),
    gradingMs:num.nonnegative().optional(),judgeGradingMs:num.nonnegative().optional()}).optional().catch(undefined),rateLimit:rateLimitSchema.refine(r=>r.operation!=="agent_status_read").optional().catch(undefined),panelDecision:panelDecisionReceipt.optional(),agent:agentRunReceiptSchema.optional(),finalizedIndex:num.int().nonnegative().optional(),candidateId:str,caseId:str,output:nullable,error:nullable,gradingError:str.optional(),
  structuredOutputCheck:z.object({valid:z.boolean(),message:str}).optional(),
  trace:z.object({id:str,runId:str,candidateId:str,caseId:str,started:str,finished:str.optional(),
    steps:z.array(z.object({at:str,action:str,guardrail:guardrail.optional()}).passthrough())}).passthrough(),
  score:z.object({pass:z.boolean(),reasons:z.array(str),ready:z.boolean().optional(),falseAccept:z.boolean().optional(),review:z.boolean().optional(),evaluator:str.optional()}).passthrough().nullable(),
  dispatchState:z.enum(["pending","canceled","interrupted"]).optional(),
  finishReason:nullable.optional(),reportedFinishReason:nullable.optional(),telemetry:telemetry.nullable(),guardrail:guardrail.optional(),dispatchedMessages:z.array(turn).optional(),
  inputBudget:z.object({tokens:num,source:str,cap:n}).passthrough().optional(),
}).passthrough();
export function decodeManifest(raw:unknown):RunManifest {
  const saved=manifest.parse(jsonText(raw));
  return {...saved,candidateScope:saved.candidateScope ?? scopeForKinds(saved.candidates.map(c=>c.kind))};
}
export function decodeResult(raw:unknown,candidates:readonly Candidate[]=[]):RunResult {
  const row=result.parse(jsonText(raw));
  if(row.agent)bindPublicRationale(row.agent,row.output);
  if(row.telemetry?.provider_first_token_ms!=null){
    const candidate=candidates.find(c=>c.id===row.candidateId);
    row.telemetry.provider_first_token_ms=row.agent?null:modelPredictionTtft(candidate,row.telemetry);
  }
  if(row.error===agentNoAnswer && lastLengthLimitedTurn(row))row.error=agentLengthStop;
  return row;
}
