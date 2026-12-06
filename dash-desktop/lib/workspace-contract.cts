/// <reference path="../ui/draft-types.d.ts" />
/// <reference path="../ui/expert-knowledge-types.d.ts" />
/// <reference path="../ui/expert-log-types.d.ts" />
/// <reference path="../ui/gdpval-types.d.ts" />
/// <reference path="../ui/grader-plan-types.d.ts" />
/// <reference path="../ui/platform-trace-types.d.ts" />
/// <reference path="../ui/report-types.d.ts" />
/// <reference path="../ui/run-series-types.d.ts" />
/// <reference path="../ui/visual-evidence-types.d.ts" />
/// <reference path="../ui/workbench-types.d.ts" />

import type {DeviceStats} from "./device-stats.cjs";
import type {JudgeWarning} from "./judge-readiness.cjs";
import type {RuntimeAdapters} from "./runtime-types.cjs";

/** All callers share the shipped argument tuples and replies. Planning events are host callbacks. */
export type WorkspaceCommands=Omit<DashBridge,"onPlanningStage">;
export type WorkspaceOperation=keyof WorkspaceCommands;
export type WorkspaceArguments<K extends WorkspaceOperation>=Parameters<WorkspaceCommands[K]>;
export type WorkspaceReply<K extends WorkspaceOperation>=Awaited<ReturnType<WorkspaceCommands[K]>>;

// Keep routing explicit. TypeScript checks omissions, unknown names, and argument counts against the bridge.
export const minimumArguments=Object.freeze({
  list:0,
  applicationMonitoring:0,
  openMonitoringFolder:0,
  refresh:0,
  loadLocalModel:1,
  occupationalProfileHistory:1,
  saveOccupationalProfile:1,
  expertKnowledge:1,
  extractExpertKnowledge:1,
  reviewExpertKnowledge:1,
  gdpvalCatalog:0,
  previewGdpvalTask:1,
  prepareGdpvalVariation:1,
  useGdpvalVariations:1,
  loadGdpvalExample:1,
  automotiveExample:1,
  saveVisualEvidence:1,
  readVisualEvidence:1,
  readVisualFrame:2,
  reviseVisualEvidence:2,
  dataset:1,
  detail:1,
  listPlatformTraces:0,
  getPlatformTrace:1,
  readPlatformReasoning:2,
  readPlatformExchange:2,
  readProviderReasoning:3,
  runLaneProgress:3,
  runProgress:3,
  guidePrompt:1,
  cancelGuide:0,
  generatePrompt:1,
  generateSuccessCriteria:1,
  generateSimulation:1,
  simulateDraft:1,
  optimizeDraft:1,
  designPrompt:1,
  suggestMetrics:1,
  previewStructuredPrompt:1,
  expertRetest:1,
  expertLog:1,
  expertReceipt:1,
  saveExpertFeedback:1,
  reviewExpertObservation:1,
  copyExpertObservations:1,
  listWorkbenchDrafts:0,
  openWorkbenchDraft:1,
  saveWorkbenchDraft:1,
  approvePrompt:1,
  cancelDesign:0,
  saveDomainRole:1,
  savePlannerFallback:1,
  connectLocalPiSample:0,
  connectAgent:1,
  refreshAgentVersions:1,
  saveEndpoint:1,
  openGdpvalSource:1,
  openRepository:0,
  openGettingStartedGuide:0,
  openCacheGuide:0,
  designGraders:1,
  confirmGraders:1,
  listDecisionModels:1,
  saveGrader:1,
  graderDatasetIds:1,
  datasetGraderOptions:1,
  graderRuns:1,
  setGeneralGraderDefault:2,
  draftCaseAnswer:2,
  quickGraderOptions:1,
  quickRepeatReadiness:1,
  previewQuickBudget:2,
  graderSamples:0,
  reweightScorecard:1,
  reviewSavedCase:1,
  assess:1,
  power:0,
  diagnostics:1,
  runSeriesCandidates:1,
  historyMemberships:1,
  listRunSeries:0,
  openRunSeries:1,
  saveRunSeries:1,
  performance:1,
  setAutomaticOpik:1,
  analyzeSavedTrace:1,
  runTraceProcessing:1,
  opikExperimentStatus:1,
  syncOpikExperiment:1,
  openOpikDashboard:0,
  start:1,
  stop:1,
  import:1,
  commitImport:2,
  export:1,
} satisfies {[K in WorkspaceOperation]:WorkspaceArguments<K>["length"]});

export function isWorkspaceOperation(name:unknown):name is WorkspaceOperation {
  return typeof name==="string" && Object.hasOwn(minimumArguments,name);
}
export const workspaceOperations:readonly WorkspaceOperation[]=Object.freeze(Object.keys(minimumArguments).filter(isWorkspaceOperation));

/** Native capabilities are supplied by the host. Operation payloads cannot select arbitrary paths or URLs. */
export interface WorkspaceHost {
  openExternal?:(url:string)=>Promise<void>;
  openMonitoringFolder?:()=>Promise<void>;
  writeClipboard?:(text:string)=>void;
  chooseDatasetFile?:()=>Promise<{name:string;text:string}|null>;
  saveRunExport?:(defaultName:string,contents:()=>string)=>Promise<boolean>;
  normalizeVisual?:(bytes:Buffer,width:number,height:number)=>Buffer;
  sampleDevice?:()=>Promise<DeviceStats>;
  stopMonitoring?:()=>Promise<void>;
  decideJudgeReadiness?:(warnings:JudgeWarning[])=>Promise<boolean>;
}

export interface WorkspaceOptions {
  profileDirectory:string;
  adapters?:RuntimeAdapters;
  host?:WorkspaceHost;
  onPlanningStage?:(event:UiPlanningEvent)=>void;
  /** A foreground CI command can leave admitted background work queued for the next interactive session. */
  backgroundProcessing?:boolean;
}

export interface WorkspaceService {
  readonly profileDirectory:string;
  invoke<K extends WorkspaceOperation>(name:K,...args:WorkspaceArguments<K>):Promise<WorkspaceReply<K>>;
  dispatch<K extends WorkspaceOperation>(name:K,args:unknown):Promise<WorkspaceReply<K>>;
  dispatch(name:unknown,args:unknown):Promise<unknown>;
  waitForRun(id:string):Promise<void>;
  cancelPlanning():void;
  close():Promise<void>;
}
