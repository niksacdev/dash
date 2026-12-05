interface UiOccupationalProfile extends UiOccupationalExpert {
  instructions:string;modelId:string|null;allowGdpvalSearch:boolean;origin:"bundle"|"local";
  bundle:{id:string;version:number;path:string;hash:string};
  knowledge?:{occupation:string;revision:string;lessonIds:string[]};
}
interface UiKnowledgeText {principle:string;appliesWhen:string;evidence:string}
interface UiAdoptedKnowledge extends UiKnowledgeText {id:string;occupation:string}
interface UiRole {knowledge?:UiAdoptedKnowledge[]}
interface UiExpertKnowledge extends UiKnowledgeText {
  id:string;domain:string;occupation:string;collectionId:string;datasetId:string;taskId:string;revision:string;sourceHash:string;
  sourceUrl:string;sourceTitle:string;itemIds:string[];original:UiKnowledgeText;
  model:{id:string;model:string;provider:string;revision:string|null};
  extractor:{id:string;version:number;path:string;hash:string};
  occupationalVersion?:number|null;occupationalHash?:string|null;
  status:"proposed"|"adopted"|"dismissed";createdAt:string;reviewedAt:string|null;roleVersion:number|null;
}
interface DashBridge {
  occupationalProfileHistory(id:string):Promise<UiOccupationalProfile[]>;
  saveOccupationalProfile(request:{id:string;expectedVersion:number;instructions:string;modelId:string|null;allowGdpvalSearch:boolean}):Promise<UiOccupationalProfile>;
  openGdpvalSource(revision:string,row?:number):Promise<void>;
  expertKnowledge(domain:string):Promise<UiExpertKnowledge[]>;
  extractExpertKnowledge(request:{collectionId:string;taskId:string;modelId:string}):Promise<UiExpertKnowledge[]>;
  reviewExpertKnowledge(request:{id:string;decision:"dismiss";expectedVersion:number;expectedOccupationalVersion?:number}|({id:string;decision:"adopt";expectedVersion:number;expectedOccupationalVersion?:number}&UiKnowledgeText)):Promise<UiExpertKnowledge>;
}
