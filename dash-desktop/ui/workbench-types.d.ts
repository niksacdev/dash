/** Local renderer DTOs shared by the classic scripts and the isolated preload. */
type UiAgentProvider = "pi" | "hermes";
type UiCandidateScope = "models"|"agents"|"legacy-mixed";
type UiMode = "quick" | "dataset";
type UiGradeType = "contains" | "exact" | "field" | "trajectory" | "judge" | "opik" | "decision" | "catalog" | "opik-metric";
type UiSamplingKey="temperature"|"topP"|"topK";
type UiSampling=Partial<Record<UiSamplingKey,number>>;
type UiSamplingForm=Partial<Record<UiSamplingKey,string>>;
interface UiModelIdentity { model:string; provider:string; revision?:string|null }
interface UiAgentFlowRevision {
  id:string; name:string; description:string; endpoint:string; digest:string;
  label:string; current:boolean; available:boolean; versionDescription?:string;
}
interface UiModel extends UiModelIdentity {
  flow?:UiAgentFlowRevision;
  loadIssue?:string;
  vision?:boolean;
  kind?:"model"|"agent"|"fixture"; toolEvents?:boolean;
  samplingControls?:UiSamplingKey[];
  nativeKey?:string; id: string; revision?: string | null; quantization?: string | null; loaded?: boolean | null;
  contextTokens?: number | null; maxContextTokens?: number | null; maxOutputTokens?: number | null;
  section?: string; endpoint?: string; needsKey?: boolean; cacheScenarioInstructions?:boolean;
}
interface UiServer { defaultChatJudgeIds?:string[];provider:string; online:boolean; checkedAt:string; address:string; title:string; models:UiModel[];
  instances?: {id:string; model:string; context:number|null; quantization:string|null}[]|null }
interface UiDataset { publishedGdpval?:boolean; id:string; name:string; pack:string; metadata:UiDatasetMetadata; version:string; split:string; origin:string; count:number; casesWithoutReference:number;casesWithRubric:number }
interface UiCase { case_id:string; messages?:unknown[]; prompt?:string; reference?:unknown; gold?:unknown; input?:unknown; rubric?:unknown; sme_rationale?:string; source_locator?:unknown }
interface UiDatasetDetail { id:string; name:string; pack:string; metadata:UiDatasetMetadata; rows: UiCase[] }
interface UiObjectiveExample {id:string;title:string;objective:string}
interface UiPack { quickExamples?:UiObjectiveExample[]; accept?:string; review?:string; starter?:{title:string;task:string;quickObjective:string}; id:string; title:string; system:string; outputSchema:unknown; scorer?:string; description:string; metrics:string[]; kind?:string; version?:string }
interface UiRole { domain:string; role:string; version:number; instructions:string; sources?:{title:string;url:string}[] }
interface UiTokenCaps { inputCap?:number|null; outputCap?:number|null }
interface UiMetricAudit {
  metric:string; criterion:string; sourceQuote?:string; evidenceBasis?:"task-answer"|"reference"|"undetermined"; status:"proposed"|"needs-evidence"|"external";
  evidence:string; method:string; reason:string;denominator?:string;candidateFieldToCheck?:string;
}
interface UiReviewEvidence {
  metricAudit?:UiMetricAudit[];
  auditDesigner?:UiModelIdentity|null;
}
interface UiPlanningReview { omitted:number; reasons:string[]; supplementSource?:string }
interface UiPriorRun {id:string; candidates:{candidate:string;responses:number;errors:number;passed:number;scored:number}[]; graders:{grader:string;version:number;candidate:string;passed:number;scored:number}[]}
type UiDifficulty="ambiguity"|"noise"|"false-premise";
interface UiInlineMark {kind:UiDifficulty;start:number;end:number;sourceStart?:number}
type UiSimulationPerspective="previous-job"|"handoff"|"familiarity"|"competing-work"|"technical-history";
interface UiPlanningClarification {kind:"needs-detail";missing:"decision"|"public-record"|"work-context";question:string;appliedAnswers?:number}
interface UiPlanningAnswer {missing:UiPlanningClarification["missing"];answer:string}
interface UiPendingQuestion extends UiPlanningClarification {reply?:string;answers?:UiPlanningAnswer[]}
type RunStage = "input"|"candidates"|"graders"|"execute";
interface UiQuickEditState {runStage?:RunStage;clarification?:UiPendingQuestion;quickStep?:0|1|2;inlineMarks?:UiInlineMark[];sourceOffset?:number;reviewBindings?:string}
interface UiSimulationMeasure {metric:string;criterion:string;kind:"business"|UiDifficulty;source:"operator"|"expert"|"scenario"|"guidance"}
interface UiSimulationResult {clarification?:UiPlanningClarification;draft:UiDraft|null;reason:string;measures:UiSimulationMeasure[]}
interface UiTaskInput {task:string;inputs:Record<string,string>}
interface UiOccupationalExpert {domain:string;occupation:string;id:string;version:number;path:string;hash:string}
interface UiOccupationalSelection extends UiOccupationalExpert {modelId?:string|null;allowGdpvalSearch?:boolean;origin?:"bundle"|"local";source:"task"|"source"|"operator";knowledge?:{occupation:string;revision:string;lessonIds:string[];appliedLessonIds?:string[]}}
interface UiState {occupationalExperts?:UiOccupationalProfile[]}
interface UiExpertLookup {status:"found"|"no-match"|"unavailable";sources:{taskId:string;revision:string;sourceUrl:string;occupation:string;sector:string;retrievedFrom:"cache"|"remote"}[]}
interface UiPrompt extends UiTokenCaps, UiReviewEvidence {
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
interface UiDraft extends UiPrompt {draftId:string}
interface UiApproved extends UiPrompt {id:string; version:number; familyId:string;metricCriteria?:{metric:string;criterion:string}[]}
interface UiSuggestion extends UiReviewEvidence {id:string;domainSource?:string; planningAttempts?:UiPlanningAttempt[]; domain:string; metrics:string[]; criteria:string[]; criteriaReview?:UiPlanningReview}
interface UiRepeatReadiness {setupIssues:Record<string,string>;judgeCandidateConflicts:Record<string,string[]>}
interface UiRepeatSetup {
  readError?:string;
  readiness?:UiRepeatReadiness;
  sourceId:string; requestId:string;
  pins?:{graders:UiGrader[]; measures:UiPinnedMeasure[]; weights:UiWeights; hasKey:boolean; inspection:boolean; seriesId?:string};
}
interface UiWorkflow extends UiQuickEditState {
  expertOccupation?:string;
  visualEvidence?:UiVisualRef[];
  sampling?:UiSamplingForm;
  launchRequestId?:string; lineageParentId?:string;
  repeat?:UiRepeatSetup;
  mode:UiMode; objective:string; metrics:string; domain:string; inputCap:string; outputCap:string;
  datasetId:string; parentId:string|null; sourceRunId:string|null; draft:UiDraft|null; approved:UiApproved|null;
  viewedStep?:0|1; structuredOutput?:boolean;reviewInput?:string;reviewSchema?:string;
  difficulties?:UiDifficulty[];
  optimization?:{draft:UiDraft;sourceId:string;sourceText:string;sourceInput?:string;sourceSchema?:string};
  reviewPrompt:string; reviewMetrics:string; suggestion:UiSuggestion|null; chosenMetrics:string|null; criteria:string;
  busy:string; error:string; activity?:{requestId:string; startedAt?:number; calls:UiPlanningAttempt[]}; variant?:boolean; caseJudgeId?:string;
}
interface UiDesignInput extends UiTokenCaps {
  expertOccupation?:string;
  workflowVersion?:2;difficulties?:UiDifficulty[];reviewedSuccessCriteria?:{metric:string;criterion:string}[];priorDraftId?:string;revisionInstruction?:string;reviewedContract?:{input:Record<string,unknown>;outputSchema:Record<string,unknown>};
  structuredOutput?:boolean;
  mode:UiMode; requestId?:string; objective:string; metrics:string; domain?:string; datasetId?:string; parentId?:string; sourceRunId?:string;
  measures?:{metrics:string[];criteria:string[]}; suggestionId?:string;
}
interface UiApproval {successCriteria?:UiSimulationMeasure[];metricCriteria?:{metric:string;criterion:string}[];simulationMeasures?:UiSimulationMeasure[];draftId:string; prompt:string; metrics:string[];input?:Record<string,unknown>;outputSchema?:Record<string,unknown>}
type UiDecisionEvidence = "reference" | "trajectory";
type UiDecisionProtocol = "systemone" | "mlx-vlm";
interface UiDecisionConfig {protocol?:UiDecisionProtocol;fallbackModel?:string;provider:"local"|"openrouter";endpoint?:string;model:string;failAt:number}
interface UiDecisionRequest {protocol?:UiDecisionProtocol;fallbackModel?:string;provider:"local"|"openrouter";requestedModel:string;failAt:number;passAt:number;endpoint?:string}
type UiDecisionFallbackReason = "primary-unavailable" | "primary-not-decision-capable";
interface UiDecisionObservation extends UiDecisionRequest {actualModel:string;probabilityYes:number;dispatchedModel?:string;fallbackReason?:UiDecisionFallbackReason}
interface UiDecisionAttempt {dispatchedModel:string;fallbackReason:UiDecisionFallbackReason}
type UiOpikMetricKey = "answer-relevance"|"usefulness"|"hallucination"|"moderation";
interface UiOpikLibraryTemplate {key:UiOpikMetricKey;name:string;criteria:string;category:string;requiresReference:boolean;docsUrl:string}
type UiDecisionView="task-answer"|"answer-only"|"case";
interface UiGraderDefinition {checkpoints?:string[];scoreScale?:"binary";taskIntroduction?:string;decisionView?:UiDecisionView;confirmNative?:boolean;evidenceView?:UiDecisionView;metricKey?:UiOpikMetricKey;name:string;category:string;industry:string;type:UiGradeType;criteria:string;threshold:number;judgeId?:string|null;decision?:UiDecisionConfig;requiredEvidence?:UiDecisionEvidence[]}
type UiGraderScope = "general" | "industry" | "customer";
interface UiGraderLibrary {scope:UiGraderScope;familyId:string;parentRevisionId?:string;scenario?:string;automatic?:boolean}
type UiGraderSave = UiGraderDefinition & ({intent:"create"}|{intent:"derive"|"revise";sourceGraderId:string});
interface UiGraderRun {id:string;title:string;created:string}
interface UiGraderOptions {recommended?:UiGrader[];missingEvidenceCases?:{reference:string[];literal:string[];guidance:string[];inspection:string[];range:string[];fields:Record<string,string[]>};judgeCandidateConflicts?:Record<string,string[]>;modelCandidateConflicts?:Record<string,string[]>;sourcedInspection?:boolean;inspectionCaseCount?:number;inspectionRangeCount?:number;scoringVersion?:1;diagnosticIds?:string[];setupIssues?:Record<string,string>;fieldCoverage?:Record<string,number>;literalAnswerCount?:number;expectedAnswerCount?:number;casesWithoutGuidance?:number;hasReferences?:boolean;automatic:UiGrader[];available:UiGrader[]}
interface UiGrader extends UiGraderDefinition {producer?:{expertLookup?:UiExpertLookup;occupationalExpert?:UiOccupationalSelection};occupationalJudge?:UiOccupationalLens;presetId?:string;generalDefaultKey?:string|null;library?:UiGraderLibrary;ruleKey?:string;ruleVersion?:number;id:string;version:number;judge?:UiModel|null;origin?:unknown;reason?:string}
interface UiQuickMeasure {referenceRequired?:true;canMapRequestedItems?:boolean;defaultGraderId?:string;metric:string;criterion:string|null;generated:UiGraderDefinition|null;reason:string|null}
type UiMeasureAssignment = {metric:string;kind:"skip"} | {metric:string;kind:"saved";graderId:string} |
  {metric:string;kind:"rubric";judgeId:string;threshold:number;criteria:string;taskIntroduction?:string;checkpoints?:string[];scoreScale?:"binary";evidence:"task-answer"|"reference"};
interface UiPinnedMeasure {metric:string;criterion:string|null;graderId:string|null;graderVersion:number|null;reason:string|null}
interface UiQuickOptions extends UiGraderOptions {catalogueOnly?:UiGrader[];panelVocabulary?:{zones:readonly string[];defects:readonly string[]};caseAnswerKeyVersion?:1;expectedAnswerVersion?:1;recommended:UiGrader[];measures:UiQuickMeasure[];generated:UiGraderDefinition|null;judges:UiModel[]}
interface UiMeasureEditor {checkpointText?:string;restoreCheckpoints?:boolean;taskIntroduction?:string;restoreGeneratedIntroduction?:boolean;restoredChoice?:boolean;restoreGeneratedCriteria?:boolean;binary?:boolean;judgeEdited?:boolean;choice:string;removedChoice?:string;judgeId:string;threshold:string;criteria:string;evidence:"task-answer"|"reference";edited:boolean}
type UiAnswerKeyProposal = {status:"draft";answer:string;quotes:string[];model:string;agentVersion:number} | {status:"missing";missing:string};
interface UiQuickPlan {inspectionDraft?:string;inspectionOnly?:boolean;expectedAnswer:string;options:UiQuickOptions|null;saved:Set<string>;designed:boolean;measures:Map<string,UiMeasureEditor>;error:string;recovery:"retry"|"restart";sequence:number}
interface UiDatasetCaseSource {datasetId:string; datasetName:string; datasetVersion:string; caseId:string; scenarioId:string; scenarioVersion:string; contractHash:string}
interface UiDeliverableReceipt {
  requirement:string;
  pass:boolean|null;
  reason:string;
  decision?:UiDecisionObservation;
}
interface UiCompletenessReceipt {
  presetId:string;
  items:UiDeliverableReceipt[];
  usage?:{inputTokens:number|null;outputTokens:number|null};
  source:string;
}
interface UiAssessment {source?:"saved-output";graderId?:string;threshold?:number;calibrationTarget?:number|null;completeness?:UiCompletenessReceipt;datasetCase?:UiDatasetCaseSource;opikMetric?:{metricKey:UiOpikMetricKey;nativeScore:number;direction:"higher-is-better"|"higher-is-risk"};decisionAttempt?:UiDecisionAttempt;decisionRequest?:UiDecisionRequest;decision?:UiDecisionObservation;engine?:UiGradeType;name:string;version:number;candidate?:string|null;caseId?:string|null;judge?:string|null;value:number|null;pass:boolean|null;reason:string}
interface UiScore {pass:boolean;ready?:boolean;falseAccept?:boolean;review?:boolean;reasons:string[]}
interface UiDeviceEnergy {scope?:string;source?:string|null;sampled_seconds?:number;estimated_energy_j?:number|null}
type UiStartEvidence = "inventory-loaded"|"inventory-unloaded"|"loaded-instance"|"runtime-load";
interface UiTelemetry {
  reasoning_content_present?:boolean;reasoning_tokens?:number|null;
  input_count_difference_within_budget?:true;
  start_evidence?:UiStartEvidence; guardrail_ms?:number; residency_check_ms?:number; template_check_ms?:number;
  provider_first_token_ms?:number|null; load_ms?:number|null; load_ns?:number|null; prompt_ns?:number|null; generation_ns?:number|null;
  latency_ms?:number|null;first_token_ms?:number|null;input_tokens?:number|null;cached_input_tokens?:number|null;output_tokens?:number|null;device_power?:(UiDeviceEnergy & {average_w?:number|null})|null}
interface UiAgentReceipt { servedRevision?:string;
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
interface UiResult {agent?:UiAgentReceipt;dispatchedMessages?:{role:string;content:string}[];structuredOutputCheck?:{valid:boolean;message:string};gradingError?:string;candidateId:string;caseId:string;dispatchState?:"pending"|"canceled"|"interrupted";error?:string|null;output?:string|null;score?:UiScore|null;telemetry?:UiTelemetry|null;
  trace?:unknown;guardrail?:UiGuardrail|null;inputBudget?:{tokens:number;cap:number|null;source:string}|null}
interface UiRunSummary {candidateScope?:UiCandidateScope;lineage?:UiRunLineage;id:string;mode:UiMode;status:string;title:string;created:string;fixture:boolean|number;industry?:string|null;datasetId?:string|null}
interface UiManifest {candidateScope?:UiCandidateScope;
  visualEvidence?:(UiVisualEvidence & {caseId:string})[];
  parameters?:(UiSampling & {maxTokens?:number});
  repeatSeriesId?:string; scorecard?:{rows:UiWeights};
  datasetScorer?: "scenario"|"selected-graders"|"exact-reference"|null;
  inspectionOnly?:true;
  executionMode?:"parallel-lanes"|"single-lane";
  sharedDevicePower?:(UiDeviceEnergy & {samples:number;average_w:number|null;peak_w:number|null})|null;
  id:string;approvedPromptId?:string|null;created:string;mode:UiMode;fixture:boolean;title:string;measureGraders?:UiPinnedMeasure[];graders:UiGrader[];approvedPrompt?:UiApproved|null;
  prompt?:string|null;promptHash?:string;datasetId:string|null;datasetVersion?:string|null;split?:string|null;industry?:string|null;
  policyHash?:string|null;caseSetHash?:string;caseIds:string[];pack:UiPack|null;candidates:UiModel[];error?:string;
  tokenBudget?:UiTokenCaps;guardrailFailure?:UiGuardrail|null;invocations?:{candidateId:string;adapter:string;template?:string|null}[];
}
interface CandidateUsage {
  inputTokens?:number;
  cachedInputTokens?:number|null;
  outputTokens?:number;
  approximateOutputTokens?:number|null;
  firstTokenMs?:number;
}
interface CandidateUsageSample extends CandidateUsage { revision:number }
type UiRunProgress = {kind:"unchanged";usage?:CandidateUsageSample}|{kind:"refresh"}|{kind:"append";candidateId:string;text:string;usage?:CandidateUsageSample};
interface UiRunPartial {
  agentProgress?:{status:string;remoteRunId?:string;lastTool?:string;lastPhase?:"started"|"completed"|"failed"};
  stage?:string;candidateId?:string;caseId?:string;text?:string;startedAt?:string;checkedInputTokens?:number;
  usage?:CandidateUsageSample;grading?:{name:string;version:number;startedAt?:string};
}
interface UiLanePartial extends UiRunPartial {candidateId:string;caseId:string}
interface UiLaneCursor {candidateId:string;caseId:string;offset:number;usageRevision:number}
interface UiLaneUpdate {candidateId:string;caseId:string;text?:string;usage?:CandidateUsageSample}
type UiLaneProgress = {kind:"refresh"}|{kind:"lanes";updates:UiLaneUpdate[]};
interface UiSavedReview {finding?:{status:"higher"|"equal"|"inconclusive";candidateId?:string};comparisonIssue?:string;id:string;caseId:string;graderId:string;graderName:string;version:number;created:string;source:string;status:"grading"|"completed"|"interrupted";grades:(UiAssessment & {candidate:string})[]}
interface UiRunDetail {receivedAnswerCount?:number;smeFeedbackTargets?:{trace:string;grader:string;target:ExpertTarget}[];lineage?:UiRunLineage;repeatSeriesId?:string;hasPrivateQuickEvidence?:boolean;
 scorecardReviewIssue?:string;scorecardReviews?:{created:string;card:UiScorecard;summary:string;winnerId?:string}[];conflictingReviewGraderIds?:string[];hasSourcedInspectionDecision?:boolean;hasInspectionReference?:boolean;hasInspectionRangeReference?:boolean;decisionReviewTargets?:Record<string,{model:string;caseIds:string[]}>;savedReviews?:UiSavedReview[];reviewedVerdict?:Pick<UiReport,"verdict"|"summary"|"winnerId">;quickFieldGraderIds?:string[];hasQuickExpectedAnswer?:boolean;liveUsageVersion?:1;liveRevision:number|null;manifest:UiManifest;status:string;results:UiResult[];assessments:UiAssessment[];report:UiReport|null;liveLaneProgressVersion?:1;candidatePartials?:UiLanePartial[];partial?:UiRunPartial|null}
interface UiDiagnostic {status:string;fixture:boolean;candidates:Pick<UiModel,"model"|"id">[];traces:{
  candidateId:string;caseId:string;index:number;telemetry?:UiTelemetry|null;stage:string;note:string;traceId:string;started:string;finished?:string;finishReason?:string|null;adapter?:string|null}[]}
interface UiPower {at:string;watts:number|null;source:string|null;
 cpu?:{systemPercent:number|null;appPercent:number|null;logicalCores:number|null};
 memory?:{totalBytes:number|null;freeBytes:number|null;appWorkingSetBytes:number|null};
 disk?:{totalBytes:number|null;availableBytes:number|null;usedBytes:number|null};host?:{arch:string;cpu:string;memoryGiB:number;os:string;platform:string}}
interface UiPlannerFallback {scopeReviewer?:string;model:string;enabled:boolean;hasKey:boolean}
interface UiCompletenessPreset {id:"dash/semantic-completeness/v1";name:string;criteria:string;category:string;industry:string}
interface UiState {unavailableRunIds?:string[];automaticOpik?:UiAutomaticOpik;rubricCheckpointVersion?:1;runLineageVersion?:1;graderInstructionsVersion?:1;quickRepeatVersion?:1;completenessPreset?:UiCompletenessPreset;generalGraderDefaults:string[];opikLibraryTemplates:readonly UiOpikLibraryTemplate[];packs:UiPack[];datasets:UiDataset[];runs:UiRunSummary[];prompts:UiApproved[];domainRoles:UiRole[];plannerFallback:UiPlannerFallback;servers:UiServer[];
  scenarioCacheSupport?:{baseUrl:string;models:readonly string[];guideUrl:string}; agentProviders?:UiAgentProvider[];localPiSampleConnection?:boolean; agentEndpoints?:UiModel[]; endpoints:UiModel[];graders:UiGrader[];scorecardVersion?:1;opikReady:boolean;active:string|null;device:string;fixtureId:string}
interface UiLaneBudget {candidateId?:string;status:"pending"|"verified"|"blocked"|"unverified"|"not-applicable";message?:string;inputTokens?:number|null;contextTokens?:number|null;outputReserve?:number|null}
interface UiStartRun extends UiTokenCaps {candidateScope?:UiCandidateScope;
 visualEvidence?:UiVisualRef[];
 sampling?:UiSampling;
 lineageParentId?:string;launchRequestId?:string;workbenchDraftId?:string;
 repeatOf?:string; repeatRequestId?:string;
 scorecard?:UiWeights;
 mode:UiMode;datasetId:string|null;candidateIds:string[];graderIds:string[];animation:boolean;approvedPromptId?:string;parentId?:string;caseId?:string;
 inspectionOnly?:true;caseAnswerKey?:{facts?:string;inspection?:string};expectedAnswer?:string;allowHostedDecision?:true;datasetScorer?:string;caseJudgeId?:string;measureGraders?:UiMeasureAssignment[];outcomeRubric?:{criteria:string;taskIntroduction?:string;judgeId:string;threshold:number;type:"opik"|"judge"};
}
type UiDatasetCaseTest = {calibrationTarget?:number|null;grader:string;datasetId:string;caseId:string;output:string};
type UiGradeRequest = UiDatasetCaseTest | ({grader:string;allowHostedDecision?:true} & ({run:string;index:number} | {calibrationTarget?:number|null;evidence:{input:string;output:string;reference:unknown;trajectory?:unknown[]}}));
type UiDesignGraderRequest = {requestId?:string} & ({promptId:string;target?:"response"|"agent"} | {objective:string;metrics:string;domainId?:string;target:"response"|"agent";datasetId?:string});
interface PlanningUsage {
  inputTokens:number|null; cachedInputTokens?:number; outputTokens:number|null; estimatedCostUsd:number|null;
}
interface UiPlanningAttempt {
  energy?:UiDeviceEnergy;
  startedAt?:number; elapsedMs?:number; discoveryMs?:number; firstTokenMs?:number; tokensPerSecond?:number;
  progress?:{phase:"processing-prompt";percent:number}|{phase:"generating";approximateOutputTokens:number|null};
  stage:string; model:string; provider?:string; revision?:string|null; attempt?:number;
  status:"running"|"succeeded"|"failed"|"canceled"; reason?:string; requestId?:string; queryId?:string; usage?:PlanningUsage;
}
interface UiPlanningEvent extends UiPlanningAttempt {
  mode:UiMode|"grader"; requestId:string; queryId:string; provider:string; attempt:number;
}
type UiMonitorSnapshot = import("../lib/application-monitor-types.cjs").MonitorSnapshot;
interface DashBridge {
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
 list():Promise<UiState>;refresh():Promise<UiServer[]>;dataset(id:string):Promise<UiDatasetDetail>;detail(id:string):Promise<UiRunDetail>;
 runProgress(id:string,revision:number,offset:number,usageRevision?:number):Promise<UiRunProgress>;
 runLaneProgress(id:string,revision:number,cursors:UiLaneCursor[]):Promise<UiLaneProgress>;
 generatePrompt(request:UiDesignInput & {visualEvidenceId?:string}):Promise<UiDraft|UiPlanningClarification>;
 generateSuccessCriteria(request:{draftId:string;requestId?:string;measures?:{metric:string;criterion:string}[]}):Promise<UiDraft>;
 generateSimulation(request:UiDesignInput & {mode:"quick";difficulties:UiDifficulty[];priorDraftId?:string;revisionInstruction?:string;reviewedContract?:{input:Record<string,unknown>;outputSchema:Record<string,unknown>}}):Promise<UiSimulationResult>;
 simulateDraft(request:{draftId:string;requestId?:string;prompt:string;difficulties:UiDifficulty[];input?:Record<string,unknown>;outputSchema?:Record<string,unknown>}):Promise<{draft:UiDraft|null;reason:string}>;
 optimizeDraft(request:{draftId:string;requestId?:string;prompt:string;input?:Record<string,unknown>;outputSchema?:Record<string,unknown>}):Promise<{draft:UiDraft|null;reason:string}>;
 designPrompt(request:UiDesignInput):Promise<UiDraft>;suggestMetrics(request:UiDesignInput):Promise<UiSuggestion>;
 previewStructuredPrompt(request:{input:Record<string,unknown>;outputSchema:Record<string,unknown>}):Promise<{role:string;content:string}[]>;
 approvePrompt(request:UiApproval):Promise<UiApproved>;cancelDesign(requestId?:string):Promise<void>;onPlanningStage(callback:(event:UiPlanningEvent)=>void):void;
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
 reviewSavedCase(request:{run:string;caseId:string;grader:string;expectedAnswer?:string;allowHostedDecision?:true}):Promise<string>;
 assess(request:UiGradeRequest):Promise<UiAssessment>;diagnostics(id:string):Promise<UiDiagnostic>;
 setAutomaticOpik(enabled:boolean):Promise<UiAutomaticOpik>;
 analyzeSavedTrace(id:string):Promise<void>;
 runTraceProcessing(id:string):Promise<UiTraceProcessing>;
 opikExperimentStatus(id:string):Promise<UiOpikStatus>;syncOpikExperiment(id:string):Promise<UiOpikReceipt>;openOpikDashboard():Promise<void>;
 runSeriesCandidates(id:string):Promise<{id:string;model:string}[]>;
 historyMemberships(ids:string[]):Promise<UiHistoryMembership[]>;
 listRunSeries(runId?:string):Promise<UiSeriesSummary[]>;openRunSeries(id:string,page?:number):Promise<UiRunSeries>;saveRunSeries(value:UiSeriesAction):Promise<string>;
 performance(id:string):Promise<UiPerformance>;start(request:UiStartRun):Promise<string>;stop(id:string):Promise<void>;
 import(pack:string,source?:{name:string;text:string}):Promise<UiImportDraft|null>;commitImport(token:string,metadata:UiCommitImport):Promise<string>;export(id:string):Promise<boolean>;
}
interface Window {dash:DashBridge}
