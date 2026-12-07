export type ExpertReviewState="pending"|"approved"|"dismissed";
export type ExpertCategory="Decision policy"|"Source grounding"|"Deliverable coverage"|"Output contract"|"Agent actions"|"Grader calibration"|"Runtime performance";
export interface ExpertObservation {
  id:string;run:string;created:string;trace:string;caseId:string;candidateId:string;model:string;revision:string|null;
  industry:string;scenario:string;mode:"quick"|"dataset";metric:string;grader:string|null;graderVersion:string|null;
  score:number|null;threshold:number|null;observation:string;category:ExpertCategory;focus:string;
  evidence:{id:string;source:string;fact:string}[];citations:string[];
  source:string;expertRevision:string|null;review:{decision:"approved"|"dismissed";category:ExpertCategory;focus:string;at:string}|null;
}
export interface ExpertObservation {improvement?:ExpertImprovement;feedbackCount?:number}
export interface ExpertObservation {
  traceReview?:{measuredTurns?:{slow:number;fast:number};reviewer:string;version:number;provider:string|null;model:string|null;revision:string|null;source:"local"|"opik"};
}
export interface ExpertLogFilter {status:ExpertReviewState;run?:string;category?:ExpertCategory;trace?:string;page?:number;retryUnavailable?:true;retryTraceReviews?:true}
export interface ExpertLogPage {entries:ExpertObservation[];page:number;total:number;indexing:boolean;unreadable:number;traceReviews?:ExpertTraceReviewCoverage}
export interface ExpertLogDecision {id:string;decision:"approved"|"dismissed";category:ExpertCategory;focus:string}
export type ExpertTarget="model"|"agent"|"prompt"|"judge"|"grader";
export interface ExpertReceiptRef {run:string;trace:string;grader:string}
export interface ExpertImprovement {target:ExpertTarget;identity:string;observation:string;change:string;retest:string}
export interface ExpertFindingRef {run:string;trace:string;findingId:string}
export type ExpertSourceRef=ExpertReceiptRef|ExpertFindingRef;
export interface ExpertSmeInput {ref:ExpertSourceRef;target:ExpertTarget;reviewer:string;reason:string;expectedScore?:number;nextTest?:string}
export interface ExpertSmeNote {target:ExpertTarget;identity:string;reviewer:string;reason:string;expectedScore?:number;nextTest?:string;at:string}
export interface ExpertReceiptView {
  ref:ExpertReceiptRef;caseId:string;metric:string;graderVersion:string|null;score:number;threshold:number;
  evidence:{label:string;value:string}[];targets:ExpertImprovement[];feedback:ExpertSmeNote[];observation?:ExpertObservation;
}
export interface ExpertFindingView extends Omit<ExpertReceiptView,"ref"|"score"|"threshold"> {
  ref:ExpertFindingRef;score:null;threshold:null;observation:ExpertObservation;
}
export type ExpertCardView=ExpertReceiptView|ExpertFindingView;
export interface ExpertReportHighlight {
  id:string;candidateId:string;caseId:string;trace:string;category:ExpertCategory;status:"pending"|"approved";
  target:ExpertTarget;observation:string;change:string;retest:string;
}
export interface ExpertTraceReviewCounts {pending:number;reviewed:number;noFindings:number;partial:number;unavailable:number;findings:number;modelUnavailable:number;insufficientEvidence:number}
export interface ExpertTraceReviewCoverage {local:ExpertTraceReviewCounts;opik:ExpertTraceReviewCounts}
export interface ExpertRetestSelection {run:string;candidate:string;measure:string}
export interface ExpertRetestRef extends ExpertFindingRef {selection?:ExpertRetestSelection}
export type ExpertRetestVerdict="awaiting"|"improved"|"regressed"|"unchanged"|"mixed"|"incomparable"|"repeat";
export interface ExpertRetestView {
  verdict:ExpertRetestVerdict;detail:string;options:{run:string;candidate:string;label:string}[];
  measures:{key:string;name:string}[];selection?:ExpertRetestSelection;trace?:string;scoreRef?:ExpertReceiptRef;
  measurement?:{name:string;unit:string;before:number;after:number};quality?:{verified:number;total:number;declines:string[];failed:string[]};
}
