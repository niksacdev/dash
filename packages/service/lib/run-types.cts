import type {AgentContact, AgentWorkEvent, CandidateUsageSample} from "../contracts/index.cjs";
import type {CandidateScope} from "./candidate-scope.cjs";
import type {PinnedVisualCase,VisualCaseLink} from "./visual-cases.cjs";
import type {CandidateSampling} from "./candidate-sampling.cjs";
import type { StructuredOutputCheck } from "./quick-structure.cjs";
import type { Candidate, ChatTurn, AgentRunReceipt, RateLimitEvidence, InferenceTelemetry } from "./runtime-types.cjs";
import type { Guardrail } from "./guardrail.cjs";
import type { StoredPower } from "./run-decode.cjs";
import type { GraderSpec, RecordedAssessment } from "./graders.cjs";
import type { ApprovedPrompt } from "./outcome-workflow.cjs";
import type {MeasureGraderRequest,PinnedMeasure} from "./measure-graders.cjs";
import type { RunReport } from "./run-report.cjs";

export type RunMode = "quick" | "dataset";
export type RunStatus = "queued" | "running" | "completed" | "failed" | "canceled" | "interrupted";
export type DatasetScorer = "selected-graders" | "exact-reference" | "scenario";
export interface CaseRow {
  case_id:string; input?:unknown; gold?:Record<string,unknown>; reference?:unknown;
  source_locator?:unknown; prompt?:string; messages?:ChatTurn[]; rubric?:string; sme_rationale?:string;
  dataset_version?:string; split?:"development"|"holdout";
}
export interface DatasetCase extends CaseRow {dataset_version:string; split:"development"|"holdout"}
interface PackBase { id:string; title:string; description:string; system:string; metrics:string[]; scorer:string; industry?:string; }
export interface ScoredPack extends PackBase {
  kind?:undefined; dataset:string; version:string; datasetVersion:string;
  outputSchema:Record<string,unknown>; checks:{key:string;ref:string;optional?:boolean}[];
  quotes:string[]; decimalFields:string[]; sourceText?:string; decisionField:string; accept:string; review:string;
}
export interface ReferencePack extends PackBase {kind:"reference"; outputSchema:null;}
export type ScenarioPack = ScoredPack|ReferencePack;
export interface PackBundle {pack:ScenarioPack; rows:DatasetCase[]; replay:Record<string,unknown>}
export interface DatasetMetadata { industry:string; family:string; category:string; tags:string[]; source:string; changeNote:string; parentId:string|null; }
export interface DatasetSnapshot { id:string; pack:string; name:string; metadata:DatasetMetadata; rows:DatasetCase[] }
export interface CaseScore {pass:boolean; reasons:string[]; ready?:boolean; falseAccept?:boolean; review?:boolean; evaluator?:string;}
// These observations were added after the first recorded runs. Never infer a historical runtime decision.
type LaterGuardrailFields = "reasoningPolicy"|"maxOutputTokens"|"inputOptimization";
export type StoredGuardrail=Omit<Guardrail,LaterGuardrailFields> & Partial<Pick<Guardrail,LaterGuardrailFields>>;
export type StoredMetadata=Omit<DatasetMetadata,"industry"> & {industry?:string};
export interface TraceStep {at:string; action:string; guardrail?:StoredGuardrail;}
export interface RunResult {
  dashQueue?:{waitMs:number};
  dashEvaluation?:import("../contracts/workbench-types.cjs").CaseEvaluationTiming;
  panelDecision?:import("./automotive-visual-contract.cjs").PanelDecisionReceipt;
  agent?:AgentRunReceipt;
  rateLimit?:RateLimitEvidence;
  finalizedIndex?:number;
  structuredOutputCheck?:StructuredOutputCheck;
  candidateId:string; caseId:string; output:string|null; error:string|null; score:CaseScore|null; gradingError?:string; finishReason?:string|null; reportedFinishReason?:string|null;
  trace:{id:string;runId:string;candidateId:string;caseId:string;started:string;finished?:string;steps:TraceStep[]};
  telemetry:(Partial<InferenceTelemetry> & {device_power?:StoredPower|null})|null;
  dispatchState?:"pending"|"canceled"|"interrupted";
  guardrail?:StoredGuardrail; dispatchedMessages?:ChatTurn[]; inputBudget?:{cap:number|null;tokens:number;source:string};
}
const normalModelStops=new Set(["stop","end_turn","stop_sequence","eos_token","eosFound","stopStringFound"]);
export function isNormalModelStop(reason:unknown):boolean {
  return typeof reason==="string" && normalModelStops.has(reason);
}

export function hasRecordedFinalAnswer(result:RunResult):boolean {
  if (result.dispatchState || !result.output?.trim()) return false;
  if (!result.error) return true;
  // A guardrail can disqualify an answer after the provider completed its response.
  // Historical errors without a final checkpoint may still contain a stream fragment.
  if (result.agent || !result.trace.finished || result.finishReason==="length") return false;
  const stop=result.reportedFinishReason ?? result.finishReason;
  return isNormalModelStop(stop) || stop==="completed" ||
    (stop==null && !!result.dispatchedMessages?.length && Object.hasOwn(result,"reportedFinishReason") && Object.hasOwn(result,"finishReason"));
}

export interface AgentProgress {contact?:AgentContact;work?:AgentWorkEvent;status:AgentRunReceipt["status"];remoteRunId?:string;checkpointAt?:string;rateLimit?:RateLimitEvidence;lastTool?:string;lastPhase?:AgentRunReceipt["actions"][number]["phase"]}
export interface RunCandidatePartial {agentProgress?:AgentProgress;candidateId:string;caseId:string;text:string;startedAt:string;checkedInputTokens?:number;usage?:CandidateUsageSample;grading?:{name:string;version:number;startedAt:string}}
export type RunPartial = Omit<RunCandidatePartial,"startedAt"|"grading"> & {grading?:{name:string;version:number}} | {stage:string;text:string};
export interface RunLaneCursor {candidateId:string;caseId:string;offset:number;usageRevision:number}
export type RunLaneProgress={kind:"refresh"}|{kind:"lanes";updates:{contact?:AgentContact;candidateId:string;caseId:string;text?:string;usage?:CandidateUsageSample}[]};
export interface SharedDevicePower {scope:"Whole device";source:string|null;samples:number;average_w:number|null;peak_w:number|null;sampled_seconds:number;estimated_energy_j:number|null}
export interface RunManifest {
  harnessTiming?:import("../contracts/workbench-types.cjs").HarnessRunTiming;
  gdpvalVariationPairs?:import("./gdpval-variation-pairs.cjs").GdpvalVariationPair[];
  candidateScope?:CandidateScope;
  visualEvidence?:PinnedVisualCase[];
  caseExecution?:import("../contracts/workbench-types.cjs").CaseExecutionPlan;
  executionMode?:"single-lane"|"parallel-lanes"|"parallel-cases";sharedDevicePower?:SharedDevicePower;
  format:number; id:string; created:string; mode:RunMode; fixture:boolean; title:string; hostedDecisionApproved?:boolean;
  candidates:Candidate[]; caseIds:string[]; pack:ScenarioPack|null; graders:GraderSpec[];
  inspectionOnly?:true;
  skippedJudges?:{graderId:string;issue:import("./judge-readiness.cjs").JudgeIssue}[];
  scorecard?:import('./scorecard.cjs').Policy;
  measureGraders?:PinnedMeasure[];
  /** Automatic local decisions see only the candidate-visible task and answer. */
  taskAnswerDecisionGraderIds?:string[];
  deliverableChecklistHashes?:Record<string,string>;
  datasetScorer?:DatasetScorer|null; approvedPromptId?:string|null; approvedPrompt?:ApprovedPrompt|null;
  prompt:string|null; objective?:string|null; effectiveSystem?:string|null; promptSource?:string;
  tokenBudget?:{inputCap:number|null;outputCap:number|null}; datasetId:string|null; datasetMetadata?:StoredMetadata|null;
  datasetVersion:string|null; split:string|null; industry?:string|null;
  structuredAnswerPolicy?:typeof structuredAnswerPolicy;
  policyHash:string|null; promptHash:string; caseSetHash:string;
  invocations?:{candidateId:string;adapter:string;template?:string|null;reasoning?:string}[];
  outputPolicy?:{candidateIds?:string[];mode:string;automaticTarget:number;providerFallback:number}|null;
  parameters:CandidateSampling & {maxTokens?:number}; device:{platform:string;arch:string;release:string};
  parentId?:string|null; repeatSeriesId?:string; replayHash?:string|null; animation:boolean; error?:string;
  guardrailFailure?:StoredGuardrail & {candidateId:string;caseId:string};
}
export type CurrentManifest = RunManifest & {tokenBudget:{inputCap:number|null;outputCap:number|null}};
export interface RunData {status:RunStatus;manifest:RunManifest;results:RunResult[];assessments:RecordedAssessment[];partial:RunPartial|null}
export interface RunDetail extends RunData {caseQueueReady?:boolean;receivedAnswerCount?:number;smeFeedbackTargets?:ReturnType<import("./expert-log.cjs").ExpertLog["feedbackTargets"]>;lineage?:import("./run-lineage.cjs").RunLineage;repeatSeriesId?:string;scorecardReviews?:ReturnType<import("./run-report.cjs").RunReports["reviews"]>["scorecardReviews"];scorecardReviewIssue?:string;conflictingReviewGraderIds?:string[];gdpvalReviewJudges?:{id:string;model:string}[];hasSourcedInspectionDecision?:boolean;hasInspectionReference?:boolean;hasInspectionRangeReference?:boolean;liveLaneProgressVersion?:1;candidatePartials?:RunCandidatePartial[];decisionReviewTargets?:Record<string,import("./saved-score-review.cjs").DecisionReviewTarget>;savedReviews?:import('./saved-score-review.cjs').SavedReview[];reviewedVerdict?:import('./saved-score-review.cjs').ReviewSummary;quickFieldGraderIds?:string[];hasPrivateQuickEvidence?:boolean;hasQuickExpectedAnswer?:boolean;liveUsageVersion?:1;report:RunReport|null;liveRevision:number|null}
export interface StartRun {
  candidateScope?:CandidateScope;
  visualEvidence?:VisualCaseLink[];
  sampling?:CandidateSampling;
  lineageParentId?:string; launchRequestId?:string; workbenchDraftId?:string;
  mode:RunMode; candidateIds:string[]; datasetId?:string; caseId?:string; parentId?:string; repeatOf?:string; repeatRequestId?:string;
  approvedPromptId?:string|null; datasetScorer?:DatasetScorer|null; caseJudgeId?:string; graderIds?:string[]; allowHostedDecision?:boolean;
  scorecard?:import('./scorecard.cjs').Weights;
  inspectionOnly?:true; expectedAnswer?:string; caseAnswerKey?:import("./grader-types.cjs").CaseAnswerKey; inputCap?:number|null; outputCap?:number|null; measureGraders?:MeasureGraderRequest; outcomeRubric?:unknown; animation?:boolean;
}
export function isRecord(value:unknown):value is Record<string,unknown> {return !!value && typeof value==="object" && !Array.isArray(value);}
export function jsonField(value:unknown,path:string):unknown {
  for (const key of path.split(".")) {
    if (!isRecord(value) || !Object.hasOwn(value,key)) return undefined;
    value=value[key];
  }
  return value;
}
export function stringValue(value:unknown,label="text"):string {
  if(typeof value!=="string") throw Error("Invalid "+label+".");
  return value;
}
export function objectValue(value:unknown,label="record"):Record<string,unknown> {
  if(!isRecord(value)) throw Error("Invalid "+label+".");
  return value;
}
// JSON.parse retains only the last value for each key. Inspect valid JSON tokens
// before discarding duplicates so an ambiguous record cannot pass the grader.
export function duplicateKey(text:string) {
  const objects:Set<string>[] = [];
  const tokens = /("(?:\\.|[^"\\])*")\s*(:)?|[{}]/g;
  for (const match of text.matchAll(tokens)) {
    if (match[0] === "{") objects.push(new Set());
    else if (match[0] === "}") objects.pop();
    else if (match[2]) {
      const key = JSON.parse(match[1]);
      const keys = objects.at(-1);
      if(!keys) throw Error("Invalid JSON object");
      if (keys.has(key)) return key;
      keys.add(key);
    }
  }
  return null;
}
export const structuredAnswerPolicy = "unique-json-keys-v1";

export function parseCandidateJson(text:string):{ok:true;value:unknown}|{ok:false;reason:string} {
  try {
    const value:unknown=JSON.parse(text);
    if (duplicateKey(text)!==null) return {ok:false,reason:"The response repeats a JSON field and cannot be interpreted unambiguously."};
    return {ok:true,value};
  } catch {
    return {ok:false,reason:"The response is not valid JSON."};
  }
}

export function jsonText(value:unknown):unknown {return JSON.parse(stringValue(value,"stored JSON"));}
export function errorMessage(error:unknown):string {return error instanceof Error?error.message:String(error);}
export function stringList(value:unknown):value is string[]{return Array.isArray(value)&&value.every(x=>typeof x==="string");}
export function validTurns(value:unknown):value is ChatTurn[] {
  return Array.isArray(value)&&value.every(x=>isRecord(x)&&["system","assistant","user"].includes(String(x.role))&&typeof x.content==="string");
}
export function isCaseRow(value:unknown):value is DatasetCase {
  return isRecord(value)&&typeof value.case_id==="string" && typeof value.dataset_version==="string" &&
    (value.split==="development"||value.split==="holdout") &&
    (value.messages===undefined||validTurns(value.messages)) && (value.prompt===undefined||typeof value.prompt==="string") &&
    (value.gold===undefined||isRecord(value.gold)) && ["rubric","sme_rationale"].every(k=>value[k]==null||typeof value[k]==="string");
}
export function isScenarioPack(value:unknown):value is ScenarioPack {
  if(!isRecord(value)||!["id","title","description","system","scorer"].every(k=>typeof value[k]==="string")||!stringList(value.metrics))return false;
  if(value.kind==="reference")return value.outputSchema===null;
  return value.kind===undefined&&["dataset","version","datasetVersion","decisionField","accept","review"].every(k=>typeof value[k]==="string")&&
    isRecord(value.outputSchema)&&stringList(value.quotes)&&stringList(value.decimalFields)&&Array.isArray(value.checks)&&
    value.checks.every(x=>isRecord(x)&&typeof x.key==="string"&&typeof x.ref==="string"&&(x.optional===undefined||typeof x.optional==="boolean"));
}
export function statusValue(value:unknown):RunStatus {
  switch(value){case "queued":case "running":case "completed":case "failed":case "canceled":case "interrupted":return value;default:throw Error("Invalid saved run status.");}
}
