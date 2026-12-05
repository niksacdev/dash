type ExpertReviewState="pending"|"approved"|"dismissed";
type ExpertCategory="Decision policy"|"Source grounding"|"Deliverable coverage"|"Output contract"|"Agent actions"|"Grader calibration"|"Runtime performance";
interface ExpertObservation {
  id:string;run:string;created:string;trace:string;caseId:string;candidateId:string;model:string;revision:string|null;
  industry:string;scenario:string;mode:"quick"|"dataset";metric:string;grader:string|null;graderVersion:string|null;
  score:number|null;threshold:number|null;observation:string;category:ExpertCategory;focus:string;
  evidence:{id:string;source:string;fact:string}[];citations:string[];
  source:string;expertRevision:string|null;review:{decision:"approved"|"dismissed";category:ExpertCategory;focus:string;at:string}|null;
}
interface ExpertLogFilter {status:ExpertReviewState;run?:string;category?:ExpertCategory;trace?:string;page?:number;retryUnavailable?:true;retryTraceReviews?:true}
interface ExpertLogPage {entries:ExpertObservation[];page:number;total:number;indexing:boolean;unreadable:number;traceReviews?:ExpertTraceReviewCoverage}
interface ExpertLogDecision {id:string;decision:"approved"|"dismissed";category:ExpertCategory;focus:string}

type ExpertTarget="model"|"agent"|"prompt"|"judge"|"grader";
interface ExpertReceiptRef {run:string;trace:string;grader:string}
interface ExpertImprovement {target:ExpertTarget;identity:string;observation:string;change:string;retest:string}
interface ExpertFindingRef {run:string;trace:string;findingId:string}
type ExpertSourceRef=ExpertReceiptRef|ExpertFindingRef;
interface ExpertSmeInput {ref:ExpertSourceRef;target:ExpertTarget;reviewer:string;reason:string;expectedScore?:number;nextTest?:string}
interface ExpertSmeNote {target:ExpertTarget;identity:string;reviewer:string;reason:string;expectedScore?:number;nextTest?:string;at:string}
interface ExpertReceiptView {
  ref:ExpertReceiptRef;caseId:string;metric:string;graderVersion:string|null;score:number;threshold:number;
  evidence:{label:string;value:string}[];targets:ExpertImprovement[];feedback:ExpertSmeNote[];observation?:ExpertObservation;
}
interface ExpertObservation {improvement?:ExpertImprovement;feedbackCount?:number}

interface ExpertObservation {
  traceReview?:{measuredTurns?:{slow:number;fast:number};reviewer:string;version:number;provider:string|null;model:string|null;revision:string|null;source:"local"|"opik"};
}
interface ExpertFindingView extends Omit<ExpertReceiptView,"ref"|"score"|"threshold"> {
  ref:ExpertFindingRef;score:null;threshold:null;observation:ExpertObservation;
}
type ExpertCardView=ExpertReceiptView|ExpertFindingView;
interface ExpertTraceReviewCounts {pending:number;reviewed:number;noFindings:number;partial:number;unavailable:number;findings:number;modelUnavailable:number;insufficientEvidence:number}
interface ExpertTraceReviewCoverage {local:ExpertTraceReviewCounts;opik:ExpertTraceReviewCounts}

interface ExpertRetestSelection {run:string;candidate:string;measure:string}
interface ExpertRetestRef extends ExpertFindingRef {selection?:ExpertRetestSelection}
type ExpertRetestVerdict="awaiting"|"improved"|"regressed"|"unchanged"|"mixed"|"incomparable"|"repeat";
interface ExpertRetestView {
  verdict:ExpertRetestVerdict;detail:string;options:{run:string;candidate:string;label:string}[];
  measures:{key:string;name:string}[];selection?:ExpertRetestSelection;trace?:string;scoreRef?:ExpertReceiptRef;
  measurement?:{name:string;unit:string;before:number;after:number};quality?:{verified:number;total:number;declines:string[];failed:string[]};
}
