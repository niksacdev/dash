import type {UiVisualRef} from "./visual-evidence-types.cjs";
import type {UiOccupationalProfile, UiRole} from "./expert-knowledge-types.cjs";
import type {UiAutomaticOpik, UiDatasetMetadata} from "./report-types.cjs";
import type {UiAgentProvider, UiCompletenessPreset, UiGrader, UiMode, UiModel, UiOpikLibraryTemplate, UiPack, UiPlannerFallback, UiPrompt, UiQuickOptions, UiRunSummary, UiServer} from "./workbench-types.cjs";

export type UiVariationKind="ambiguity"|"noise"|"false-premise"|"anchoring";
export interface UiGdpvalVariation {
  id:string;taskId:string;title:string;occupation:string;kind:UiVariationKind;original:string;request:string;start:number;end:number;
  changes?:{kind:UiVariationKind;start:number;end:number}[];
  observation:string;author:string;authorVersion:number;authorModel:string;reviewer:string;reviewModel:string;
}
export interface UiState {gdpvalSourceReviewVersion?:1;gdpvalConditionSetsVersion?:1}
export interface UiState {panelVocabulary?:UiQuickOptions["panelVocabulary"];visualEvidenceVersion?:1;automotivePanelTask?:string;bundledPanelEvidence?:Record<string,UiVisualRef[]>}
export interface UiState {occupationalExperts?:UiOccupationalProfile[]}
export interface UiState {concurrentAgentDatasets?:boolean;unavailableRunIds?:string[];automaticOpik?:UiAutomaticOpik;rubricCheckpointVersion?:1;runLineageVersion?:1;graderInstructionsVersion?:1;quickRepeatVersion?:1;completenessPreset?:UiCompletenessPreset;generalGraderDefaults:string[];opikLibraryTemplates:readonly UiOpikLibraryTemplate[];packs:UiPack[];datasets:UiDataset[];runs:UiRunSummary[];prompts:UiApproved[];domainRoles:UiRole[];plannerFallback:UiPlannerFallback;servers:UiServer[];
  scenarioCacheSupport?:{baseUrl:string;models:readonly string[];guideUrl:string}; agentProviders?:UiAgentProvider[];localPiSampleConnection?:boolean; agentEndpoints?:UiModel[]; endpoints:UiModel[];graders:UiGrader[];scorecardVersion?:1;opikReady:boolean;active:string|null;device:string;fixtureId:string}
export interface UiDataset {derivedGdpval?:boolean;writtenGdpval?:boolean}
export interface UiDataset { publishedGdpval?:boolean; id:string; name:string; pack:string; metadata:UiDatasetMetadata; version:string; split:string; origin:string; count:number; casesWithoutReference:number;casesWithRubric:number }
export interface UiGdpvalSource {
  datasetId:string;taskId:string;revision:string;scope:string;sourceUrl:string;occupation:string;
}
export interface UiApproved {gdpvalSource?:UiGdpvalSource;gdpvalVariationId?:string}
export interface UiApproved extends UiPrompt {id:string; version:number; familyId:string;metricCriteria?:{metric:string;criterion:string}[]}
export interface UiGdpvalTask {
  writtenTitle?:string;publishedPrompt?:string;writtenQuestion?:boolean;
  id:string;title:string;occupation:string;sector:string;prompt?:string;scope:string;referenceFiles:string[];
  status:"ready"|"blocked";reason?:string;rubricItems?:{id:string;criterion:string;points:number}[];totalRubricItems?:number;
  publishedRubric?:{id:string;criterion:string;points:number}[];sourceRow?:number;revision?:string;reviewDigest?:string;
}
export interface UiGdpvalCollection {
  id:string;title:string;industry:string;revision:string;sourceUrl:string;tasks:UiGdpvalTask[];
}
export type UiGdpvalExample =
  | {mode:"quick";datasetId:string;approved:UiApproved;graderIds:string[]}
  | {mode:"dataset";datasetId:string;graderIds:string[]};
export interface GdpvalCommands {
  prepareGdpvalVariation(request:{collectionId:string;taskId:string;format?:"written";requestId:string} & ({kind:UiVariationKind;kinds?:never}|{kinds:UiVariationKind[];kind?:never})):Promise<UiGdpvalVariation>;
  useGdpvalVariations(request:{mode:UiMode;ids:string[]}):Promise<UiGdpvalExample>;
  gdpvalCatalog():Promise<UiGdpvalCollection[]>;
  previewGdpvalTask(request:{collectionId:string;taskId:string;format?:"written"}|{datasetId:string;taskId:string}):Promise<UiGdpvalTask>;
  loadGdpvalExample(request:{mode:"quick";collectionId:string;taskId:string;format?:"written";reviewDigest:string}|{mode:"dataset";collectionId:string;format?:"written";scope?:"occupation";reviewed?:{taskId:string;reviewDigest:string}[]}):Promise<UiGdpvalExample>;
}
