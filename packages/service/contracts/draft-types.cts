import type {UiVisualRef} from "./visual-evidence-types.cjs";
import type {UiWeights} from "./report-types.cjs";
import type {UiCandidateScope, UiDifficulty, UiDraft, UiMeasureEditor, UiMode, UiQuickEditState, UiSamplingForm, UiSimulationMeasure} from "./workbench-types.cjs";

export type CheckpointSetting="proposed"|"custom"|"off";
export interface WorkbenchDraftBody extends UiQuickEditState {
  candidateScope?:UiCandidateScope;
  visualEvidence?:UiVisualRef[];
  sampling?:UiSamplingForm;
  launchRequestId?:string; lineageParentId?:string;
  repeat?:{sourceId:string;requestId:string};
  mode:UiMode; datasetId:string; approvedId:string|null; preparedId:string|null; parentId:string|null; sourceRunId:string|null;
  objective:string; metrics:string; domain:string; expertOccupation?:string; chosenMetrics:string|null; criteria:string; inputCap:string; outputCap:string;
  difficulties?:UiDifficulty[]; simulationEdits?:string[]; reviewPairs?:UiSimulationMeasure[]; revisionInstruction?:string; viewedStep?:0|1;
  structuredOutput:boolean; variant:boolean; reviewPrompt:string; reviewMetrics:string; reviewSchema:string; reviewInput:string;
  lanes:(string|null)[]; graderIds:string[]; measures:{metric:string;customRubric:boolean;checkpoints?:CheckpointSetting;customIntroduction?:boolean;editor:Omit<UiMeasureEditor,"taskIntroduction"|"restoreGeneratedIntroduction"|"criteria"|"restoreGeneratedCriteria"|"restoredChoice"|"checkpointText"|"restoreCheckpoints">}[]; designed:boolean; inspectionOnly:boolean;
  scorer:string|null; caseJudgeId:string; weights:{enabled:boolean;rows:UiWeights}|null;
}
export interface WorkbenchDraftInfo {candidateScope?:UiCandidateScope;id:string;revision:number;mode:UiMode;title:string;snapshot:string;stage:string;updated:string}
export interface WorkbenchDraftRecord {info:WorkbenchDraftInfo;body:WorkbenchDraftBody;prepared:UiDraft|null}
