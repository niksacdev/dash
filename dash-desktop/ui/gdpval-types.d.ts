interface UiGdpvalSource {
  datasetId:string;taskId:string;revision:string;scope:string;sourceUrl:string;occupation:string;
}
interface UiApproved {gdpvalSource?:UiGdpvalSource}
interface UiGdpvalTask {
  id:string;title:string;occupation:string;sector:string;prompt?:string;scope:string;referenceFiles:string[];
  status:"ready"|"blocked";reason?:string;rubricItems?:{id:string;criterion:string;points:number}[];totalRubricItems?:number;
}
interface UiGdpvalCollection {
  id:string;title:string;industry:string;revision:string;sourceUrl:string;tasks:UiGdpvalTask[];
}
type UiGdpvalExample =
  | {mode:"quick";datasetId:string;approved:UiApproved;graderIds:string[]}
  | {mode:"dataset";datasetId:string;graderIds:string[]};
interface DashBridge {
  gdpvalCatalog():Promise<UiGdpvalCollection[]>;
  previewGdpvalTask(request:{collectionId:string;taskId:string}):Promise<UiGdpvalTask>;
  loadGdpvalExample(request:{mode:"quick";collectionId:string;taskId:string}|{mode:"dataset";collectionId:string}):Promise<UiGdpvalExample>;
}
