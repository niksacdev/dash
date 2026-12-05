type ExpertReviewState="pending"|"approved"|"dismissed";
type ExpertCategory="Decision policy"|"Source grounding"|"Deliverable coverage"|"Output contract"|"Agent actions"|"Grader calibration";
interface ExpertObservation {
  id:string;run:string;created:string;trace:string;caseId:string;candidateId:string;model:string;revision:string|null;
  industry:string;scenario:string;mode:"quick"|"dataset";metric:string;grader:string;graderVersion:string|null;
  score:number;threshold:number;observation:string;category:ExpertCategory;focus:string;
  evidence:{id:string;source:string;fact:string}[];citations:string[];
  source:string;expertRevision:string|null;review:{decision:"approved"|"dismissed";category:ExpertCategory;focus:string;at:string}|null;
}
interface ExpertLogFilter {status:ExpertReviewState;category?:ExpertCategory;trace?:string;page?:number;retryUnavailable?:true}
interface ExpertLogPage {entries:ExpertObservation[];page:number;total:number;indexing:boolean;unreadable:number}
interface ExpertLogDecision {id:string;decision:"approved"|"dismissed";category:ExpertCategory;focus:string}

type ExpertTarget="model"|"agent"|"prompt"|"judge"|"grader";
interface ExpertReceiptRef {run:string;trace:string;grader:string}
interface ExpertImprovement {target:ExpertTarget;identity:string;observation:string;change:string;retest:string}
interface ExpertSmeInput {ref:ExpertReceiptRef;target:ExpertTarget;reviewer:string;reason:string;expectedScore?:number;nextTest?:string}
interface ExpertSmeNote {target:ExpertTarget;identity:string;reviewer:string;reason:string;expectedScore?:number;nextTest?:string;at:string}
interface ExpertReceiptView {
  ref:ExpertReceiptRef;caseId:string;metric:string;graderVersion:string|null;score:number;threshold:number;
  evidence:{label:string;value:string}[];targets:ExpertImprovement[];feedback:ExpertSmeNote[];observation?:ExpertObservation;
}
interface ExpertObservation {improvement?:ExpertImprovement;feedbackCount?:number}
