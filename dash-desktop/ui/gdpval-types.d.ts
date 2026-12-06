type UiVariationKind="ambiguity"|"noise"|"false-premise"|"anchoring";
interface UiGdpvalVariation {
  id:string;taskId:string;title:string;occupation:string;kind:UiVariationKind;original:string;request:string;start:number;end:number;
  observation:string;author:string;authorVersion:number;authorModel:string;reviewer:string;reviewModel:string;
}
interface UiState {gdpvalSourceReviewVersion?:1}
interface UiDataset {derivedGdpval?:boolean}
interface UiGdpvalSource {
  datasetId:string;taskId:string;revision:string;scope:string;sourceUrl:string;occupation:string;
}
interface UiApproved {gdpvalSource?:UiGdpvalSource;gdpvalVariationId?:string}
interface UiGdpvalTask {
  id:string;title:string;occupation:string;sector:string;prompt?:string;scope:string;referenceFiles:string[];
  status:"ready"|"blocked";reason?:string;rubricItems?:{id:string;criterion:string;points:number}[];totalRubricItems?:number;
  publishedRubric?:{id:string;criterion:string;points:number}[];sourceRow?:number;revision?:string;reviewDigest?:string;
}
interface UiGdpvalCollection {
  id:string;title:string;industry:string;revision:string;sourceUrl:string;tasks:UiGdpvalTask[];
}
type UiGdpvalExample =
  | {mode:"quick";datasetId:string;approved:UiApproved;graderIds:string[]}
  | {mode:"dataset";datasetId:string;graderIds:string[]};
interface DashBridge {
  prepareGdpvalVariation(request:{collectionId:string;taskId:string;kind:UiVariationKind;requestId:string}):Promise<UiGdpvalVariation>;
  useGdpvalVariations(request:{mode:UiMode;ids:string[]}):Promise<UiGdpvalExample>;
  gdpvalCatalog():Promise<UiGdpvalCollection[]>;
  previewGdpvalTask(request:{collectionId:string;taskId:string}|{datasetId:string;taskId:string}):Promise<UiGdpvalTask>;
  loadGdpvalExample(request:{mode:"quick";collectionId:string;taskId:string;reviewDigest:string}|{mode:"dataset";collectionId:string;scope?:"occupation";reviewed?:{taskId:string;reviewDigest:string}[]}):Promise<UiGdpvalExample>;
}
