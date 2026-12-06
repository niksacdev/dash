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
interface UiQuickPlan {inspectionDraft?:string;inspectionOnly?:boolean;expectedAnswer:string;options:UiQuickOptions|null;saved:Set<string>;designed:boolean;measures:Map<string,UiMeasureEditor>;error:string;recovery:"retry"|"restart";sequence:number}
