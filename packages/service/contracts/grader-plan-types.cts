import type {UiDecisionConfig, UiDecisionView, UiExpertLookup, UiGradeType, UiModelIdentity, UiOccupationalSelection, UiPlanningAttempt} from "./workbench-types.cjs";

export type UiDesignMethod="opik"|"decision"|"contains"|"exact"|"field"|"trajectory";
export type UiPlanAction = "create" | "derive" | "reuse";
export interface UiPlanSource {checkpoints?:string[];taskIntroduction?:string;requiredEvidence?:("reference"|"trajectory")[];id:string;name:string;scope:"general"|"industry"|"customer";version:number;threshold?:number;criteria:string;hosted:boolean;model:string|null}
export interface UiProposedGrader {checkpoints?:string[];scoreScale?:"binary";taskIntroduction?:string;priority?:number;measures?:string[];name:string;category:string;industry:string;type:UiGradeType;criteria:string;threshold:number;
 evidenceView?:UiDecisionView;requiredEvidence?:("reference"|"trajectory")[];action:UiPlanAction;source:UiPlanSource|null;reason:string}
export interface UiGraderGap {measure:string;reason:string}
export interface UiCoveredMeasure {measure:string;reason:string;grader:{id:string;name:string;version:number}}
export interface UiOccupationalLens {expert:UiOccupationalSelection;instructions:string}
export interface UiGraderDesign {expertLookup?:UiExpertLookup;occupationalLens?:UiOccupationalLens;planningAttempts?:UiPlanningAttempt[];covered?:UiCoveredMeasure[];gaps?:UiGraderGap[];editableMethods:UiDesignMethod[];draftId:string;checks:UiProposedGrader[];automatic:string[];summary:string;designer:UiModelIdentity|null}
export interface UiReviewedRubric {useOccupationalJudge?:boolean;checkpoints?:string[];taskIntroduction?:string;decision?:UiDecisionConfig;decisionView?:UiDecisionView;evidenceView?:UiDecisionView;type?:UiDesignMethod;industry?:string;name:string;category:string;criteria:string;threshold:number;judgeId?:string|null}
export type UiReviewChoice={index:number;action:"reuse"}|{index:number;action:"create"|"derive";definition:UiReviewedRubric};
export interface UiPlanApproval {draftId:string;choices:UiReviewChoice[]}
