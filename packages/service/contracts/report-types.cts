import type {ExpertTraceReviewCoverage} from "./expert-log-types.cjs";
import type {UiVariationKind} from "./gdpval-types.cjs";
import type {UiCompletenessReceipt} from "./workbench-types.cjs";

export type UiWeights={key:string;weight:number;mandatory:boolean}[];
export interface UiScorecard {
  policy:{version:1;id:string;rows:UiWeights};
  lanes:{candidateId:string;score:number|null;scoredCases:number;failed:{caseId:string;key:string}[];missing:{caseId:string;key:string}[];cases:{caseId:string;score:number|null}[]}[];
}
export interface UiReportCandidate {
  id: string;
  label: string;
}
export interface UiReportScore {
  candidateId: string;
  score: number | null;
}
export interface UiDecisionPolicy {
  provider: "local" | "openrouter";
  requestedModel: string;
  fallbackModel?: string;
  protocol?: "systemone" | "mlx-vlm";
  failAt: number;
  passAt: number;
}
export interface UiReportCaseScore extends UiReportScore {
  checkpointIncomplete?:true;
  fieldEvaluator?:string;
  completeness?: UiCompletenessReceipt;
  pass: boolean | null;
  reason: string;
  opikMetric?: {metricKey:string;nativeScore:number;direction:"higher-is-risk"|"higher-is-better"};
  decision?: UiDecisionPolicy & {status:"passed"|"failed"|"review"|"unscored";actualModel?:string;dispatchedModel?:string;fallbackReason?:string;probabilityYes?:number};
}
export interface UiReportMetric {
  builtIn?:boolean;
  id: string;
  label: string;
  method: "deterministic" | "llm-judge" | "opik-judge" | "opik-metric" | "decision-model";
  judge?: string | null;
  threshold: number;
  decisionPolicy?: UiDecisionPolicy;
  comparisonIssue?: string;
  informational?: boolean;
  lineage?: {scope:"general"|"industry"|"customer";familyId:string;parentRevisionId?:string};
  pairedCases: number;
  totalCases: number;
  values: (UiReportScore & { passes: number; scoredCases: number; availableCases?: number })[];
  caseScores?: { caseId: string; values: UiReportCaseScore[] }[];
}
export interface UiReportStage {
  name: string;
  status: "skipped" | "running" | "verified" | "fallback";
  model?: string;
}
export interface UiInferenceDiagnostics {
  candidateId:string;assignedCases:number;confirmedAnswers:number;
  stopReasons?:{known:number;length:number};
  outputBudget?:{measured:number;reached:number};
  structuredOutput?:{checked:number;valid:number};
  agentTraces?:{admittedCases:number;completeCases:number;toolClosures?:{observed:number;successful:number}};
}
export interface UiPairedVerdicts {metricId:string;paired:number;gained:number;lost:number;unchanged:number}
export interface UiReport {
  agentReview?:{candidateId:string;assigned:number;verifiedTraces:number;findings:{
    kind:"length-stop"|"tool-failure"|"specialist-no-reply"|"specialist-invalid-reply"|"specialist-conflict"|"output-contract"|"below-threshold"|"checkpoint-verdict";metricId?:string;caseCount:number;change:string;retest:string;
    examples:{caseId:string;traceId:string;turn?:number;event?:number;tool?:string;ledger?:"paid"|"open"|"missing";reply?:"prior_payment"|"no_prior_payment"|"no_record";score?:number}[];
  }[]}[];
  inferenceDiagnostics?:UiInferenceDiagnostics[];
  pairedVerdicts?:UiPairedVerdicts[];
  variationScores?:{taskId:string;title:string;occupation:string;condition:UiVariationKind;candidateId:string;control:number|null;variation:number|null;delta:number|null}[];
  caseCount:number;
  scorecard?:UiScorecard;
  cacheIssue?: string;
  verdict: "winner" | "tie" | "mixed" | "ungraded" | "incomplete" | "single" | "unsafe";
  winnerId: string | null;
  summary: string;
  decisionRule: string;
  analyzer?: { name: string };
  reporter?: { name: string };
  candidates: UiReportCandidate[];
  metrics: UiReportMetric[];
  observedOutcomes?: {
    label: string;
    values: { candidateId: string; count: number; total: number; caseIds?:string[] }[];
  }[];
  assistance?: {
    analyzer: UiReportStage;
    reporter: UiReportStage;
    reason?: string;
    citations: {
      metricId: string;
      caseId: string;
      observation: "first_higher" | "second_higher" | "equal" | "missing" | "single";
      values: UiReportScore[];
    }[];
  };
}
export interface UiGuardrail {
  status: string;
  candidateId?: string;
  caseId?: string;
  message?: string;
  inputTokens?: number | null;
  contextTokens?: number | null;
  requestedInputCap?: number | null;
  requestedOutputCap?: number | null;
  maxOutputTokens?: number | null;
  outputReserve?: number | null;
  source?: string;
  reasoningPolicy?: string;
  inputOptimization?: { status: string; charactersSaved: number };
}
export interface UiPerformance {
  id: string;
  title: string;
  created: string;
  status: string;
  fixture: boolean;
  mode: string;
  packKind?: string;
  datasetId?: string | null;
  version?: string | null;
  split?: string | null;
  perCandidate: number;
  candidates: UiCandidateMetrics[];
  history: {
    id: string;
    created: string;
    scores: { candidate: string; scored: number; passed: number | null }[];
  }[];
}
export type UiStartGroup = "warm"|"cold"|"unloaded"|"unknown";
export interface UiCandidateMetrics {
  id: string;
  model: string;
  provider: string;
  recorded: number;
  errors: number;
  scored: number;
  passed: number;
  review: number;
  starts?:{state:UiStartGroup; count:number; median:number; p95:number}[];
  timed: number;
  p50: number | null;
  p95: number | null;
  input: number | null;
  inputCount: number;
  output: number | null;
  outputCount: number;
  watts: number | null;
  powerCount: number;
  energy?:number|null;
  energyCount?:number;
}
export interface UiSyncedExperiment {
  id: string;
  candidate: string;
  traces: number;
  scores: number;
}
export interface UiOpikReceipt {
  promptVersion?: { id: string; name: string; version: string | null; commit: string | null } | null;
  caseCount: number;
  datasetName: string;
  version?: string | null;
  versionId: string;
  experiments: UiSyncedExperiment[];
}
export type UiOpikStatus =
  | { configured: false; error?: string }
  | ({
      configured: true;
      active: boolean;
      workspace: string;
      project: string;
      apiUrl: string;
      hasDashboard: boolean;
    } & (
      | { state: "synced"; receipt: UiOpikReceipt }
      | { state: "ready" | "syncing"; receipt: null }
      | { state: "partial"; receipt: { error: string } | null }
    ));
export type UiGuideResult =
  | { status: "ready"; kind: "check" | "question"; text: string; model: string }
  | { status: "offline" | "busy" | "unavailable" | "canceled" };
export interface UiImportDraft {
  token: string;
  name: string;
  pack: string;
  version: string;
  split: string;
  count: number;
}
export interface UiDatasetMetadata {
  industry?: string;
  family: string;
  category: string;
  tags: string[];
  source: string;
  changeNote: string;
  parentId: string | null;
}
export interface UiCommitImport extends UiDatasetMetadata {
  industry: string;
}
export interface UiAutomaticOpik {enabled:boolean;configured:boolean;apiUrl?:string;workspace?:string;project?:string}
export interface UiTraceProcessing {
  delivery:{state:"not-enrolled"|"queued"|"syncing"|"retrying"|"synced"|"paused"|"action-required"|"destination-changed";message:string;nextAttemptAt:string|null};
  admitted:boolean;reviews:ExpertTraceReviewCoverage;native:{ready:number;pending:number;unavailable:number};
}
