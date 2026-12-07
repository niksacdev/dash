import type {WorkbenchDraftBody, WorkbenchDraftInfo, WorkbenchDraftRecord} from "./draft-types.cjs";
import type {UiRole} from "./expert-knowledge-types.cjs";
import type {ExpertCardView, ExpertCategory, ExpertLogDecision, ExpertLogFilter, ExpertLogPage, ExpertRetestRef, ExpertRetestView, ExpertSmeInput, ExpertSourceRef, ExpertTarget} from "./expert-log-types.cjs";
import type {UiApproved, UiState} from "./gdpval-types.cjs";
import type {UiGraderDesign, UiOccupationalLens, UiPlanApproval} from "./grader-plan-types.cjs";
import type {UiAutomaticOpik, UiCommitImport, UiDatasetMetadata, UiGuardrail, UiGuideResult, UiImportDraft, UiOpikReceipt, UiOpikStatus, UiPerformance, UiReport, UiScorecard, UiTraceProcessing, UiWeights} from "./report-types.cjs";
import type {UiHistoryMembership, UiRunLineage, UiRunSeries, UiSeriesAction, UiSeriesSummary} from "./run-series-types.cjs";
import type {UiVisualEvidence, UiVisualRef} from "./visual-evidence-types.cjs";

export type UiAgentProvider = "pi" | "hermes";
export type UiCandidateScope = "models"|"agents"|"legacy-mixed";
export type UiMode = "quick" | "dataset";
export type UiGradeType = "contains" | "exact" | "field" | "trajectory" | "judge" | "opik" | "decision" | "catalog" | "opik-metric";
export type UiSamplingKey="temperature"|"topP"|"topK";
export type UiSampling=Partial<Record<UiSamplingKey,number>>;
export type UiSamplingForm=Partial<Record<UiSamplingKey,string>>;
export interface UiModelIdentity { model:string; provider:string; revision?:string|null }
export interface UiAgentFlowRevision {
  id:string; name:string; description:string; endpoint:string; digest:string;
  label:string; current:boolean; available:boolean; versionDescription?:string;
}
export interface UiModel extends UiModelIdentity {
  parallelCapacity?:number;
  flow?:UiAgentFlowRevision;
  loadIssue?:string;
  vision?:boolean;
  kind?:"model"|"agent"|"fixture"; toolEvents?:boolean;
  samplingControls?:UiSamplingKey[];
  nativeKey?:string; id: string; revision?: string | null; quantization?: string | null; loaded?: boolean | null;
  contextTokens?: number | null; maxContextTokens?: number | null; maxOutputTokens?: number | null;
  section?: string; endpoint?: string; needsKey?: boolean; cacheScenarioInstructions?:boolean;
}
export interface UiServer { defaultChatJudgeIds?:string[];provider:string; online:boolean; checkedAt:string; address:string; title:string; models:UiModel[];
  instances?: {id:string; model:string; context:number|null; quantization:string|null; parallelCapacity?:number}[]|null }
export interface UiCase { case_id:string; messages?:unknown[]; prompt?:string; reference?:unknown; gold?:unknown; input?:unknown; rubric?:unknown; sme_rationale?:string; source_locator?:unknown }
export interface UiDatasetDetail { id:string; name:string; pack:string; metadata:UiDatasetMetadata; rows: UiCase[] }
export interface UiObjectiveExample {id:string;title:string;objective:string}
export interface UiPack { quickExamples?:UiObjectiveExample[]; accept?:string; review?:string; starter?:{title:string;task:string;quickObjective:string}; id:string; title:string; system:string; outputSchema:unknown; scorer?:string; description:string; metrics:string[]; kind?:string; version?:string }
export interface UiTokenCaps { inputCap?:number|null; outputCap?:number|null }
export interface UiMetricAudit {
  metric:string; criterion:string; sourceQuote?:string; evidenceBasis?:"task-answer"|"reference"|"undetermined"; status:"proposed"|"needs-evidence"|"external";
  evidence:string; method:string; reason:string;denominator?:string;candidateFieldToCheck?:string;
}
export interface UiReviewEvidence {
  metricAudit?:UiMetricAudit[];
  auditDesigner?:UiModelIdentity|null;
}
export interface UiPlanningReview { omitted:number; reasons:string[]; supplementSource?:string }
export interface UiPriorRun {id:string; candidates:{candidate:string;responses:number;errors:number;passed:number;scored:number}[]; graders:{grader:string;version:number;candidate:string;passed:number;scored:number}[]}
export type UiDifficulty="ambiguity"|"noise"|"false-premise";
export interface UiInlineMark {kind:UiDifficulty;start:number;end:number;sourceStart?:number}
export type UiSimulationPerspective="previous-job"|"handoff"|"familiarity"|"competing-work"|"technical-history";
export interface UiPlanningClarification {kind:"needs-detail";missing:"decision"|"public-record"|"work-context";question:string;appliedAnswers?:number}
export interface UiPlanningAnswer {missing:UiPlanningClarification["missing"];answer:string}
export interface UiPendingQuestion extends UiPlanningClarification {reply?:string;answers?:UiPlanningAnswer[]}
export type RunStage = "input"|"candidates"|"graders"|"execute";
export interface UiQuickEditState {runStage?:RunStage;clarification?:UiPendingQuestion;quickStep?:0|1|2;inlineMarks?:UiInlineMark[];sourceOffset?:number;reviewBindings?:string}
export interface UiSimulationMeasure {metric:string;criterion:string;kind:"business"|UiDifficulty;source:"operator"|"expert"|"scenario"|"guidance"}
export interface UiSimulationResult {clarification?:UiPlanningClarification;draft:UiDraft|null;reason:string;measures:UiSimulationMeasure[]}
export interface UiTaskInput {task:string;inputs:Record<string,string>}
export interface UiOccupationalExpert {domain:string;occupation:string;id:string;version:number;path:string;hash:string}
export interface UiOccupationalSelection extends UiOccupationalExpert {modelId?:string|null;allowGdpvalSearch?:boolean;origin?:"bundle"|"local";source:"task"|"source"|"operator";knowledge?:{occupation:string;revision:string;lessonIds:string[];appliedLessonIds?:string[]}}
export interface UiExpertLookup {status:"found"|"no-match"|"unavailable";sources:{taskId:string;revision:string;sourceUrl:string;occupation:string;sector:string;retrievedFrom:"cache"|"remote"}[]}
export interface UiPrompt extends UiTokenCaps, UiReviewEvidence {
  expertOccupation?:string;expertLookup?:UiExpertLookup;occupationalExpert?:UiOccupationalSelection;
  workflowVersion?:2; criteriaStage?:"pending"|"review"; criteriaBasisHash?:string; successCriteria?:UiSimulationMeasure[]; criteriaNotice?:string; sourceRecord?:string;
  omittedDifficulties?:{kind:UiDifficulty;reason:string}[];
  simulationMeasures?:UiSimulationMeasure[];
  authorReceipt?:{prompt:string;simulation:NonNullable<UiPrompt["simulation"]>};
  simulation?:{scene?:{subject:string;workContext:string;deliverable:string;inferred?:true;focus?:"compare"|"review"|"next-step";materials?:string[]};perspective?:UiSimulationPerspective;composition?:{requestLength:number;hash:string};spans?:{kind:UiDifficulty;start:number;end:number}[];difficulties:UiDifficulty[];baseline:string;proposalHash:string;questionSource:"generated"|"composed"|"baseline";backgroundSource?:"generated"|"selected";beliefSource?:"source-choice"|"generated";belief?:string;counterevidence?:string;implementer:{domain:string;version:number;hash:string;origin?:"bundle"|"local";bundleVersion?:number}};
  schemaReview?:{taskEdited:boolean;declaredKeys?:boolean;decisionField?:string|null;fields:{name:string;type:string;nullable:boolean;aligned?:boolean;interval?:"lower"|"upper"|"text";note:{quote:string;explanation:string}|null}[]};
  input?:UiTaskInput;outputSchema?:Record<string,unknown>;
  promptRationale?:{kind?:"rewritten"|"retained"|"edited";original:string;addition:string;reason:string};
  mode:UiMode; objective:string; domain:string; requestedMetrics?:string; title:string; prompt:string; metrics:string[]; requirements:string[];
  datasetId?:string|null; dataset?:UiPack|null; domainSource?:string; agents?:Pick<UiRole,"domain"|"role"|"version"|"sources">[]; designer?:UiModelIdentity|null;
  sourceRunId?:string|null;priorRun?:UiPriorRun|null; guidanceReview?:UiPlanningReview; criteriaReview?:UiPlanningReview;
  planningAttempts?:UiPlanningAttempt[];
}
export interface UiDraft extends UiPrompt {draftId:string}
export interface UiSuggestion extends UiReviewEvidence {id:string;domainSource?:string; planningAttempts?:UiPlanningAttempt[]; domain:string; metrics:string[]; criteria:string[]; criteriaReview?:UiPlanningReview}
export interface UiRepeatReadiness {setupIssues:Record<string,string>;judgeCandidateConflicts:Record<string,string[]>}
export interface UiDesignInput extends UiTokenCaps {
  expertOccupation?:string;
  workflowVersion?:2;difficulties?:UiDifficulty[];reviewedSuccessCriteria?:{metric:string;criterion:string}[];priorDraftId?:string;revisionInstruction?:string;reviewedContract?:{input:Record<string,unknown>;outputSchema:Record<string,unknown>};
  structuredOutput?:boolean;
  mode:UiMode; requestId?:string; objective:string; metrics:string; domain?:string; datasetId?:string; parentId?:string; sourceRunId?:string;
  measures?:{metrics:string[];criteria:string[]}; suggestionId?:string;
}
export interface UiApproval {successCriteria?:UiSimulationMeasure[];metricCriteria?:{metric:string;criterion:string}[];simulationMeasures?:UiSimulationMeasure[];draftId:string; prompt:string; metrics:string[];input?:Record<string,unknown>;outputSchema?:Record<string,unknown>}
export type UiDecisionEvidence = "reference" | "trajectory";
export type UiDecisionProtocol = "systemone" | "mlx-vlm";
export interface UiDecisionConfig {protocol?:UiDecisionProtocol;fallbackModel?:string;provider:"local"|"openrouter";endpoint?:string;model:string;failAt:number}
export interface UiDecisionRequest {protocol?:UiDecisionProtocol;fallbackModel?:string;provider:"local"|"openrouter";requestedModel:string;failAt:number;passAt:number;endpoint?:string}
export type UiDecisionFallbackReason = "primary-unavailable" | "primary-not-decision-capable";
export interface UiDecisionObservation extends UiDecisionRequest {actualModel:string;probabilityYes:number;dispatchedModel?:string;fallbackReason?:UiDecisionFallbackReason}
export interface UiDecisionAttempt {dispatchedModel:string;fallbackReason:UiDecisionFallbackReason}
export type UiOpikMetricKey = "answer-relevance"|"usefulness"|"hallucination"|"moderation";
export interface UiOpikLibraryTemplate {key:UiOpikMetricKey;name:string;criteria:string;category:string;requiresReference:boolean;docsUrl:string}
export type UiDecisionView="task-answer"|"answer-only"|"case";
export interface UiGraderDefinition {checkpoints?:string[];scoreScale?:"binary";taskIntroduction?:string;decisionView?:UiDecisionView;confirmNative?:boolean;evidenceView?:UiDecisionView;metricKey?:UiOpikMetricKey;name:string;category:string;industry:string;type:UiGradeType;criteria:string;threshold:number;judgeId?:string|null;decision?:UiDecisionConfig;requiredEvidence?:UiDecisionEvidence[]}
export type UiGraderScope = "general" | "industry" | "customer";
export interface UiGraderLibrary {scope:UiGraderScope;familyId:string;parentRevisionId?:string;scenario?:string;automatic?:boolean}
export type UiGraderSave = UiGraderDefinition & ({intent:"create"}|{intent:"derive"|"revise";sourceGraderId:string});
export interface UiGraderRun {id:string;title:string;created:string}
export interface UiGraderOptions {recommended?:UiGrader[];missingEvidenceCases?:{reference:string[];literal:string[];guidance:string[];inspection:string[];range:string[];fields:Record<string,string[]>};judgeCandidateConflicts?:Record<string,string[]>;modelCandidateConflicts?:Record<string,string[]>;sourcedInspection?:boolean;inspectionCaseCount?:number;inspectionRangeCount?:number;scoringVersion?:1;diagnosticIds?:string[];setupIssues?:Record<string,string>;fieldCoverage?:Record<string,number>;literalAnswerCount?:number;expectedAnswerCount?:number;casesWithoutGuidance?:number;hasReferences?:boolean;automatic:UiGrader[];available:UiGrader[]}
export interface UiGrader extends UiGraderDefinition {producer?:{expertLookup?:UiExpertLookup;occupationalExpert?:UiOccupationalSelection};occupationalJudge?:UiOccupationalLens;presetId?:string;generalDefaultKey?:string|null;library?:UiGraderLibrary;ruleKey?:string;ruleVersion?:number;id:string;version:number;judge?:UiModel|null;origin?:unknown;reason?:string}
export interface UiQuickMeasure {referenceRequired?:true;canMapRequestedItems?:boolean;defaultGraderId?:string;metric:string;criterion:string|null;generated:UiGraderDefinition|null;reason:string|null}
export type UiMeasureAssignment = {metric:string;kind:"skip"} | {metric:string;kind:"saved";graderId:string} |
  {metric:string;kind:"rubric";judgeId:string;threshold:number;criteria:string;taskIntroduction?:string;checkpoints?:string[];scoreScale?:"binary";evidence:"task-answer"|"reference"};
export interface UiPinnedMeasure {metric:string;criterion:string|null;graderId:string|null;graderVersion:number|null;reason:string|null}
export interface UiQuickOptions extends UiGraderOptions {catalogueOnly?:UiGrader[];panelVocabulary?:{zones:readonly string[];defects:readonly string[]};caseAnswerKeyVersion?:1;expectedAnswerVersion?:1;recommended:UiGrader[];measures:UiQuickMeasure[];generated:UiGraderDefinition|null;judges:UiModel[]}
export interface UiMeasureEditor {checkpointText?:string;restoreCheckpoints?:boolean;taskIntroduction?:string;restoreGeneratedIntroduction?:boolean;restoredChoice?:boolean;restoreGeneratedCriteria?:boolean;binary?:boolean;judgeEdited?:boolean;choice:string;removedChoice?:string;judgeId:string;threshold:string;criteria:string;evidence:"task-answer"|"reference";edited:boolean}
export type UiAnswerKeyProposal = {status:"draft";answer:string;quotes:string[];model:string;agentVersion:number} | {status:"missing";missing:string};
export interface UiDatasetCaseSource {datasetId:string; datasetName:string; datasetVersion:string; caseId:string; scenarioId:string; scenarioVersion:string; contractHash:string}
export interface UiDeliverableReceipt {
  requirement:string;
  pass:boolean|null;
  reason:string;
  decision?:UiDecisionObservation;
}
export interface UiCompletenessReceipt {
  presetId:string;
  items:UiDeliverableReceipt[];
  usage?:{inputTokens:number|null;outputTokens:number|null};
  source:string;
}
export interface UiJudgeRateLimit {operation:"judge_submission";status:429;retryAfterMs?:number}
export interface UiAssessment {rateLimit?:UiJudgeRateLimit;elapsedMs?:number;source?:"saved-output";graderId?:string;threshold?:number;calibrationTarget?:number|null;completeness?:UiCompletenessReceipt;datasetCase?:UiDatasetCaseSource;opikMetric?:{metricKey:UiOpikMetricKey;nativeScore:number;direction:"higher-is-better"|"higher-is-risk"};decisionAttempt?:UiDecisionAttempt;decisionRequest?:UiDecisionRequest;decision?:UiDecisionObservation;engine?:UiGradeType;name:string;version:number;candidate?:string|null;caseId?:string|null;judge?:string|null;value:number|null;pass:boolean|null;reason:string}
export interface UiScore {pass:boolean;ready?:boolean;falseAccept?:boolean;review?:boolean;reasons:string[]}
export interface UiDeviceEnergy {scope?:string;source?:string|null;sampled_seconds?:number;estimated_energy_j?:number|null}
export type UiStartEvidence = "inventory-loaded"|"inventory-unloaded"|"loaded-instance"|"runtime-load";
export interface UiTelemetry {
  tokens_per_second?:number|null;
  reasoning_content_present?:boolean;reasoning_tokens?:number|null;
  input_count_difference_within_budget?:true;
  start_evidence?:UiStartEvidence; guardrail_ms?:number; residency_check_ms?:number; template_check_ms?:number;
  provider_first_token_ms?:number|null; load_ms?:number|null; load_ns?:number|null; prompt_ns?:number|null; generation_ns?:number|null;
  latency_ms?:number|null;first_token_ms?:number|null;input_tokens?:number|null;cached_input_tokens?:number|null;output_tokens?:number|null;device_power?:(UiDeviceEnergy & {average_w?:number|null})|null}
export interface UiRateLimit {operation:"model_submission"|"agent_submission"|"agent_status_read";status:429;count:number;readRetries:number;retryAfterMs?:number}
export interface UiAgentReceipt {rateLimit?:UiRateLimit; servedRevision?:string;
  provider:UiAgentProvider;sessionKey:string;remoteRunId?:string;status:string;traceCoverage:"complete"|"partial"|"unavailable";
  turns?:{turn:number;requestedTools?:{tool:string;callId:string}[];receivedToolResults?:{tool:string;callId:string;error:boolean}[];stopReason?:"stop"|"length"|"toolUse"|"error"|"aborted";publicNote?:{source:"assistant-commentary";text:string};thinking?:{observed?:true;tokens?:number};startedAt?:string;finishedAt?:string;durationMs?:number;runtime?:{provider:string;model:string};usage?:{inputTokens?:number;outputTokens?:number;cacheReadTokens?:number;cacheWriteTokens?:number}}[];
  retries?:{attempt:number;phase:"started"|"completed";at?:string;success?:boolean}[];
  publicRationale?:{source:"final-answer";field:"rationale"|"handoff";text:string};
  actions:{seq:number;turn?:number;tool:string;phase:"started"|"completed"|"failed";at?:string;callId?:string;durationMs?:number;
    durationSource?:"native"|"event-interval";request?:{packet_id:string};evidence?:{kind:"commissioning-packet";status:"not_found"}|
      {kind:"commissioning-packet";status:"found";packetId:string;requiredSignedRevision:string;signedRevisions:string[];
       record?:{cell:string;document:"commissioning checklist";inventoryComplete:boolean;inventory:{revision:string;signed:boolean}[]}}}[];
  runtime?:{provider?:string;model?:string};
}
export interface CaseEvaluationTiming {
  /** Elapsed serialization and SQLite time for earlier successful result writes included by this snapshot. */
  checkpointMs?:number;
  checkpointWrites?:number;
  /** Wall time spent in executed scoring paths. Judge-backed grading is a subset of this total. */
  gradingMs?:number;
  judgeGradingMs?:number;
}
export interface UiResult {dashQueue?:{waitMs:number};dashEvaluation?:CaseEvaluationTiming;rateLimit?:UiRateLimit;agent?:UiAgentReceipt;dispatchedMessages?:{role:string;content:string}[];structuredOutputCheck?:{valid:boolean;message:string};gradingError?:string;candidateId:string;caseId:string;dispatchState?:"pending"|"canceled"|"interrupted";error?:string|null;output?:string|null;score?:UiScore|null;telemetry?:UiTelemetry|null;
  trace?:unknown;guardrail?:UiGuardrail|null;inputBudget?:{tokens:number;cap:number|null;source:string}|null}
export interface UiRunSummary {caseWindow?:boolean;candidateScope?:UiCandidateScope;lineage?:UiRunLineage;id:string;mode:UiMode;status:string;title:string;created:string;fixture:boolean|number;industry?:string|null;datasetId?:string|null}
export interface CaseExecutionPlan {
  basis?:"agent-requests";
  mode:"auto"|"manual";
  workspaceLimit:number;
  limit:number;
  targets:{candidateId:string;limit:number;capacity?:{source:"lmstudio-instance"|"manual-setting"|"automatic-fallback";limit:number}}[];
}
export type ExternalAdapterRole="candidate"|"judge"|"readiness"|"report"|"expertReview";
/** Monotonic wall-clock intervals measured by the packaged evaluation service. */
export interface HarnessRunTiming {
  executionMs?:number;
  /** Union of observed adapter invocations during execution, including overlapping calls. */
  externalAdapterMs?:number;
  outsideExternalAdapterMs?:number;
  /** Per-role intervals can overlap other roles. Missing roles had no recorded adapter call. */
  externalByRoleMs?:Partial<Record<ExternalAdapterRole,number>>;
  preflightMs?:number;
  reportMs?:number;
  expertReviewMs?:number;
}
export interface UiManifest {candidateScope?:UiCandidateScope;
  harnessTiming?:HarnessRunTiming;
  visualEvidence?:(UiVisualEvidence & {caseId:string})[];
  parameters?:(UiSampling & {maxTokens?:number});
  repeatSeriesId?:string; scorecard?:{rows:UiWeights};
  datasetScorer?: "scenario"|"selected-graders"|"exact-reference"|null;
  inspectionOnly?:true;
  executionMode?:"parallel-lanes"|"single-lane"|"parallel-cases";
  caseExecution?:CaseExecutionPlan;
  sharedDevicePower?:(UiDeviceEnergy & {samples:number;average_w:number|null;peak_w:number|null})|null;
  id:string;approvedPromptId?:string|null;created:string;mode:UiMode;fixture:boolean;title:string;measureGraders?:UiPinnedMeasure[];graders:UiGrader[];approvedPrompt?:UiApproved|null;
  prompt?:string|null;promptHash?:string;datasetId:string|null;datasetVersion?:string|null;split?:string|null;industry?:string|null;
  policyHash?:string|null;caseSetHash?:string;caseIds:string[];pack:UiPack|null;candidates:UiModel[];error?:string;
  tokenBudget?:UiTokenCaps;guardrailFailure?:UiGuardrail|null;invocations?:{candidateId:string;adapter:string;template?:string|null}[];
}
export interface CandidateUsage {
  inputTokens?:number;
  cachedInputTokens?:number|null;
  outputTokens?:number;
  approximateOutputTokens?:number|null;
  firstTokenMs?:number;
}
export interface CandidateUsageSample extends CandidateUsage { revision:number }
export type UiRunProgress = {kind:"unchanged";usage?:CandidateUsageSample}|{kind:"refresh"}|{kind:"append";candidateId:string;text:string;usage?:CandidateUsageSample};
export interface UiRunPartial {
  agentProgress?:{contact?:AgentContact;work?:AgentWorkEvent;status:string;remoteRunId?:string;checkpointAt?:string;rateLimit?:UiRateLimit;lastTool?:string;lastPhase?:"started"|"completed"|"failed"};
  stage?:string;candidateId?:string;caseId?:string;text?:string;startedAt?:string;checkedInputTokens?:number;
  usage?:CandidateUsageSample;grading?:{name:string;version:number;startedAt?:string};
}
export interface UiLanePartial extends UiRunPartial {candidateId:string;caseId:string}
export interface UiLaneCursor {candidateId:string;caseId:string;offset:number;usageRevision:number}
export type AgentWorkEvent =
  | {kind:"model";turn:number;phase:"started"|"completed"}
  | {kind:"tool";tool:string;phase:"started"|"completed"|"failed"}
  | {kind:"retry";attempt:number;phase:"started"|"completed"};
export interface AgentContact {state:"confirmed"|"retrying"|"throttled";lastReplyAt?:string}
export interface UiLaneUpdate {contact?:AgentContact;candidateId:string;caseId:string;text?:string;usage?:CandidateUsageSample}
export type UiLaneProgress = {kind:"refresh"}|{kind:"lanes";updates:UiLaneUpdate[]};
export interface UiSavedReview {gdpvalReview?:{originalGraderId:string;grader:{judge:{model:string}|null};taskId:string;sourceRevision:string;rubricHash:string;criteria:number;points:number};finding?:{status:"higher"|"equal"|"inconclusive";candidateId?:string};comparisonIssue?:string;id:string;caseId:string;graderId:string;graderName:string;version:number;created:string;source:string;status:"grading"|"completed"|"interrupted";grades:(UiAssessment & {candidate:string})[]}
export interface UiRunDetail {caseQueueReady?:boolean;receivedAnswerCount?:number;smeFeedbackTargets?:{trace:string;grader:string;target:ExpertTarget}[];lineage?:UiRunLineage;repeatSeriesId?:string;hasPrivateQuickEvidence?:boolean;
 scorecardReviewIssue?:string;scorecardReviews?:{created:string;card:UiScorecard;summary:string;winnerId?:string}[];conflictingReviewGraderIds?:string[];gdpvalReviewJudges?:{id:string;model:string}[];hasSourcedInspectionDecision?:boolean;hasInspectionReference?:boolean;hasInspectionRangeReference?:boolean;decisionReviewTargets?:Record<string,{model:string;caseIds:string[]}>;savedReviews?:UiSavedReview[];reviewedVerdict?:Pick<UiReport,"verdict"|"summary"|"winnerId">;quickFieldGraderIds?:string[];hasQuickExpectedAnswer?:boolean;liveUsageVersion?:1;liveRevision:number|null;manifest:UiManifest;status:string;results:UiResult[];assessments:UiAssessment[];report:UiReport|null;liveLaneProgressVersion?:1;candidatePartials?:UiLanePartial[];partial?:UiRunPartial|null}
export interface UiDiagnostic {status:string;fixture:boolean;candidates:Pick<UiModel,"model"|"id">[];traces:{
  candidateId:string;caseId:string;index:number;telemetry?:UiTelemetry|null;stage:string;note:string;traceId:string;started:string;finished?:string;finishReason?:string|null;adapter?:string|null}[]}
export interface UiPower {at:string;watts:number|null;source:string|null;
 cpu?:{systemPercent:number|null;appPercent:number|null;logicalCores:number|null};
 memory?:{totalBytes:number|null;freeBytes:number|null;appWorkingSetBytes:number|null};
 disk?:{totalBytes:number|null;availableBytes:number|null;usedBytes:number|null};host?:{arch:string;cpu:string;memoryGiB:number;os:string;platform:string}}
export type UiCaseConcurrencyPreference = {mode:"auto"} | {mode:"manual";limit:number};
export interface UiCaseConcurrencySettings {mode:"auto"|"manual";limit:number;automaticLimit:number;rationale:string}
export interface UiPlannerFallback {scopeReviewer?:string;model:string;enabled:boolean;hasKey:boolean}
export interface UiCompletenessPreset {id:"dash/semantic-completeness/v1";name:string;criteria:string;category:string;industry:string}
export interface UiLaneBudget {candidateId?:string;status:"pending"|"verified"|"blocked"|"unverified"|"not-applicable";message?:string;inputTokens?:number|null;contextTokens?:number|null;outputReserve?:number|null}
export interface UiStartRun extends UiTokenCaps {candidateScope?:UiCandidateScope;
 visualEvidence?:UiVisualRef[];
 sampling?:UiSampling;
 lineageParentId?:string;launchRequestId?:string;workbenchDraftId?:string;
 repeatOf?:string; repeatRequestId?:string;
 scorecard?:UiWeights;
 mode:UiMode;datasetId:string|null;candidateIds:string[];graderIds:string[];animation:boolean;approvedPromptId?:string;parentId?:string;caseId?:string;
 inspectionOnly?:true;caseAnswerKey?:{facts?:string;inspection?:string};expectedAnswer?:string;allowHostedDecision?:true;datasetScorer?:string;caseJudgeId?:string;measureGraders?:UiMeasureAssignment[];outcomeRubric?:{criteria:string;taskIntroduction?:string;judgeId:string;threshold:number;type:"opik"|"judge"};
}
export type UiDatasetCaseTest = {calibrationTarget?:number|null;grader:string;datasetId:string;caseId:string;output:string};
export type UiGradeRequest = UiDatasetCaseTest | ({grader:string;allowHostedDecision?:true} & ({run:string;index:number} | {calibrationTarget?:number|null;evidence:{input:string;output:string;reference:unknown;trajectory?:unknown[]}}));
export type UiDesignGraderRequest = {requestId?:string} & ({promptId:string;target?:"response"|"agent"} | {objective:string;metrics:string;domainId?:string;target:"response"|"agent";datasetId?:string});
export interface PlanningUsage {
  inputTokens:number|null; cachedInputTokens?:number; outputTokens:number|null; estimatedCostUsd:number|null;
}
export interface UiPlanningAttempt {
  energy?:UiDeviceEnergy;
  startedAt?:number; elapsedMs?:number; discoveryMs?:number; modelTtftMs?:number; firstVisibleOutputMs?:number; tokensPerSecond?:number;
  /** Older planner receipts did not identify whether the runtime or DASH measured this value. */
  firstTokenMs?:number;
  progress?:{phase:"processing-prompt";percent:number}|{phase:"generating";approximateOutputTokens:number|null};
  stage:string; model:string; provider?:string; revision?:string|null; attempt?:number;
  status:"running"|"succeeded"|"failed"|"canceled"; reason?:string; requestId?:string; queryId?:string; usage?:PlanningUsage;
}
export interface UiPlanningEvent extends UiPlanningAttempt {
  mode:UiMode|"grader"; requestId:string; queryId:string; provider:string; attempt:number;
}
export type UiMonitorSnapshot = import("../lib/application-monitor-types.cjs").MonitorSnapshot;
export interface WorkbenchCommands {
 caseConcurrencySettings():Promise<UiCaseConcurrencySettings>;
 setCaseConcurrency(preference:UiCaseConcurrencyPreference):Promise<UiCaseConcurrencySettings>;
 applicationMonitoring():Promise<UiMonitorSnapshot>;
 openMonitoringFolder():Promise<void>;
 readProviderReasoning(runId:string,traceId:string,turn:number):Promise<{text:string;truncated:boolean}|null>;
 expertRetest(request:ExpertRetestRef):Promise<ExpertRetestView>;
 expertReceipt(ref:ExpertSourceRef):Promise<ExpertCardView>;
 saveExpertFeedback(input:ExpertSmeInput):Promise<ExpertCardView>;
 expertLog(filter:ExpertLogFilter):Promise<ExpertLogPage>;
 reviewExpertObservation(request:ExpertLogDecision):Promise<void>;
 copyExpertObservations(filter:{category?:ExpertCategory;trace?:string;run?:string}):Promise<void>;
 quickRepeatReadiness(id:string):Promise<UiRepeatReadiness>;
 listWorkbenchDrafts():Promise<WorkbenchDraftInfo[]>;
 openWorkbenchDraft(id:string):Promise<WorkbenchDraftRecord>;
 saveWorkbenchDraft(request:{id:string;revision:number;body:WorkbenchDraftBody}):Promise<WorkbenchDraftInfo>;
 loadLocalModel(key:string):Promise<{status:"already-loaded"|"loaded";instanceId:string}|{status:"unconfirmed"}>;
 list():Promise<UiState>;refresh():Promise<UiServer[]>;dataset(id:string):Promise<UiDatasetDetail>;datasetPage(id:string,offset:number,limit:number):Promise<UiDatasetDetail & {offset:number;count:number}>;datasetCase(id:string,caseId:string):Promise<UiCase|null>;detail(id:string):Promise<UiRunDetail>;
 runProgress(id:string,revision:number,offset:number,usageRevision?:number):Promise<UiRunProgress>;
 runLaneProgress(id:string,revision:number,cursors:UiLaneCursor[]):Promise<UiLaneProgress>;
 generatePrompt(request:UiDesignInput & {visualEvidenceId?:string}):Promise<UiDraft|UiPlanningClarification>;
 generateSuccessCriteria(request:{draftId:string;requestId?:string;measures?:{metric:string;criterion:string}[]}):Promise<UiDraft>;
 generateSimulation(request:UiDesignInput & {mode:"quick";difficulties:UiDifficulty[];priorDraftId?:string;revisionInstruction?:string;reviewedContract?:{input:Record<string,unknown>;outputSchema:Record<string,unknown>}}):Promise<UiSimulationResult>;
 simulateDraft(request:{draftId:string;requestId?:string;prompt:string;difficulties:UiDifficulty[];input?:Record<string,unknown>;outputSchema?:Record<string,unknown>}):Promise<{draft:UiDraft|null;reason:string}>;
 optimizeDraft(request:{draftId:string;requestId?:string;prompt:string;input?:Record<string,unknown>;outputSchema?:Record<string,unknown>}):Promise<{draft:UiDraft|null;reason:string}>;
 designPrompt(request:UiDesignInput):Promise<UiDraft>;suggestMetrics(request:UiDesignInput):Promise<UiSuggestion>;
 previewStructuredPrompt(request:{input:Record<string,unknown>;outputSchema:Record<string,unknown>}):Promise<{role:string;content:string}[]>;
 approvePrompt(request:UiApproval):Promise<UiApproved>;cancelDesign(requestId?:string):Promise<void>;
 saveDomainRole(request:{domain:string;role:string;instructions:string;expectedVersion:number}):Promise<UiRole>;
 savePlannerFallback(request:{model:string;enabled:boolean;key:string;scopeReviewer?:string}):Promise<UiPlannerFallback>;
 guidePrompt(draft:string):Promise<UiGuideResult>;cancelGuide():Promise<void>;power(detailed?:boolean):Promise<UiPower>;
 refreshAgentVersions(endpoint:string|{provider:UiAgentProvider;baseUrl:string}):Promise<string|null>;
 connectLocalPiSample():Promise<string>;
 connectAgent(request:{provider?:UiAgentProvider;baseUrl:string;key:string;revision?:string}):Promise<string>;
 saveEndpoint(request:{section:string;model:string;baseUrl:string;key:string;cacheScenarioInstructions?:boolean}):Promise<string>;openCacheGuide():Promise<void>;
 openRepository():Promise<void>;
 openGettingStartedGuide():Promise<void>;
 designGraders(request:UiDesignGraderRequest):Promise<UiGraderDesign>;confirmGraders(request:UiPlanApproval):Promise<string[]>;
 listDecisionModels(baseUrl:string,protocol?:UiDecisionProtocol):Promise<string[]>;
 saveGrader(request:UiGraderSave|{presetId:UiCompletenessPreset["id"];decision:{provider:"local";endpoint:string;protocol:UiDecisionProtocol;model:string;failAt:number};threshold:number}):Promise<string>;graderSamples():Promise<UiAssessment[]>;
 graderDatasetIds(id:string):Promise<string[]>;
 setGeneralGraderDefault(id:string,enabled:boolean):Promise<void>;graderRuns(id:string):Promise<UiGraderRun[]>;datasetGraderOptions(id:string,approvedPromptId?:string):Promise<UiGraderOptions>;
 draftCaseAnswer(id:string,requestId:string):Promise<UiAnswerKeyProposal>;
 quickGraderOptions(id:string,candidateScope?:UiCandidateScope):Promise<UiQuickOptions>;previewQuickBudget(id:string,models:string[]):Promise<UiLaneBudget[]>;
 reweightScorecard(request:{run:string;weights:UiWeights}):Promise<void>;
 reviewSavedCase(request:{run:string;caseId:string;grader:string;gdpvalJudgeId?:string;expectedAnswer?:string;allowHostedDecision?:true}):Promise<string>;
 assess(request:UiGradeRequest):Promise<UiAssessment>;diagnostics(id:string):Promise<UiDiagnostic>;
 setAutomaticOpik(enabled:boolean):Promise<UiAutomaticOpik>;
 analyzeSavedTrace(id:string):Promise<void>;
 runTraceProcessing(id:string):Promise<UiTraceProcessing>;
 opikExperimentStatus(id:string):Promise<UiOpikStatus>;syncOpikExperiment(id:string):Promise<UiOpikReceipt>;openOpikDashboard():Promise<void>;
 runSeriesCandidates(id:string):Promise<{id:string;model:string}[]>;
 historyMemberships(ids:string[]):Promise<UiHistoryMembership[]>;
 listRunSeries(runId?:string):Promise<UiSeriesSummary[]>;openRunSeries(id:string,page?:number):Promise<UiRunSeries>;saveRunSeries(value:UiSeriesAction):Promise<string>;
 performance(id:string):Promise<UiPerformance>;start(request:UiStartRun):Promise<string>;stop(id:string):Promise<void>;
 import(pack:string,source?:{name:string;text:string}):Promise<UiImportDraft|null>;cancelDatasetImport(token:string):Promise<void>;commitImport(token:string,metadata:UiCommitImport):Promise<string>;export(id:string):Promise<boolean>;
}
