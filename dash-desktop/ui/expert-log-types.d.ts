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
