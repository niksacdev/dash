export interface UiPlatformActor {id:string;version:string;hash?:string;occupation?:string}
export type UiPlatformTraceStatus="running"|"succeeded"|"failed"|"canceled"|"interrupted";
export interface UiPlatformTraceSummary {
  requestId:string;startedAt:number;updatedAt:number;firstStage:string;stepCount:number;failedSteps:number;status:UiPlatformTraceStatus|"mixed";
}
export interface UiPlatformToolLookup {
  status:"found"|"no-match"|"unavailable";
  sources:{occupation:string;sector:string;taskId:string;revision:string;sourceUrl:string;retrievedFrom:"cache"|"remote"}[];
}
export interface UiPlatformTraceStep {
  id:string;stage:string;kind:"model"|"tool";status:UiPlatformTraceStatus;startedAt:number;elapsedMs:number|null;
  actor:UiPlatformActor|null;provider:string|null;model:string|null;revision:string|null;
  inputTokens:number|null;outputTokens:number|null;inputSummary:string;outputSummary:string;
  reasoning:"available"|"not-recorded";lookup?:UiPlatformToolLookup;
}
export interface UiPlatformTraceDetail extends UiPlatformTraceSummary {steps:UiPlatformTraceStep[]}
export interface UiPlatformExchange {input:string|null;output:string|null;inputNote:string;outputNote:string}
export interface PlatformTraceCommands {
  listPlatformTraces():Promise<UiPlatformTraceSummary[]>;
  getPlatformTrace(requestId:string):Promise<UiPlatformTraceDetail|null>;
  readPlatformExchange(requestId:string,stepId:string):Promise<UiPlatformExchange|null>;
  readPlatformReasoning(requestId:string,stepId:string):Promise<{text:string;truncated:boolean}|null>;
}
