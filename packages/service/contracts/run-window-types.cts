import type {UiLanePartial,UiRunDetail} from "./workbench-types.cjs";

export type RunWindowStatus="queued"|"running"|"completed"|"failed"|"interrupted"|"canceled";
export type RunWindowObservation="waiting"|"pending"|"interrupted"|"canceled"|"runtime-error"|"grading-error"|"response"|"no-output"|"unreadable";
export interface RunWindowRow {
  candidateId:string;caseId:string;observation:RunWindowObservation;scenarioPass:boolean|null;receipts:number;
}
export interface BatchCiCoverage {
  verdict:"winner"|"tie"|"mixed"|"single"|"ungraded"|"incomplete"|"unsafe";
  fixture:boolean;expectedAnswers:number;receivedAnswers:number;
  businessGrades:{passed:number;failed:number;missing:number};
}
export interface RunWindow {
  id:string;status:RunWindowStatus;title:string;caseCount:number;recordCount:number;assessmentCount:number;
  page:number;pageCount:number;pageSize:number;candidates:{id:string;model:string;provider:string}[];rows:RunWindowRow[];
  active:Pick<UiLanePartial,"candidateId"|"caseId"|"grading"|"agentProgress">[];
  stage?:string;error?:string;
  summary?:{caseCount:number;ci?:BatchCiCoverage;metrics:{id:string;label:string;candidateId:string;scored:number;passed:number;failed:number;unscored:number;mean:number|null}[]};
}
export type CaseWindowSelection={id:string} & ({caseId:string;candidateId:string}|{traceId:string}|{resultIndex:number});
export interface RunWindowCommands {
  runWindow(request:{id:string;page:number}):Promise<RunWindow>;
  runWindowCase(request:CaseWindowSelection):Promise<{caseId:string;candidateId:string;judgeVerificationPending?:boolean;detail:UiRunDetail}>;
}
