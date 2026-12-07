import {isDeepStrictEqual} from "node:util";
import {largeRunCaseThreshold} from "./run-window-limits.cjs";
import type {PinnedVisualCase} from "./visual-cases.cjs";
import type {CaseRow} from "./run-types.cjs";
import {statusCode,type CaseItem,type DatasetVersion,type NativeOpik} from "./opik-types.cjs";


// The digest covers the ordered pixels, cameras and times. Source labels stay on the device.
export function visualReceipt(attachment:PinnedVisualCase) {
  return {storage:"local-only", evidence_id:attachment.evidenceId, kind:attachment.kind, frame_count:attachment.frames.length};
}

export function caseData(row:CaseRow, visual?:ReturnType<typeof visualReceipt>) {
  // Opik edits merge top-level data columns. A fixed set of columns also clears
  // removed reference fields when a newer DASH snapshot changes its schema.
  return {
    case_id:row.case_id, prompt:row.prompt ?? null, messages:row.messages ?? null,
    input:visual ? {case_input:row.input ?? null,visual_evidence:visual} : row.input ?? null, expected_output:row.reference ?? row.gold ?? null,
    rubric:row.rubric ?? null, sme_rationale:row.sme_rationale ?? null, case:row,
  };
}

export async function nativeVersion(api:NativeOpik,datasetId:string,items:CaseItem[],snapshot:string,meta:Record<string,string>,
  options:{maxRetries:number;timeoutInSeconds:number},problem:(message:string,retryable?:boolean)=>Error) {
  const marker="dash-"+snapshot;
  const desired=new Set(items.map(item=>item.data.case_id));
  async function versions() {
    let head:DatasetVersion|undefined;
    for(let page=1;;page++){
      const response=await api.datasets.listDatasetVersions(datasetId,{page,size:100},options);
      const all=response.content || [];
      head ??= all[0];
      const found=all.find(v=>v.tags?.includes(marker) || v.metadata?.dash_snapshot===snapshot);
      if(found || all.length<100 || page*100>=(response.total ?? Infinity)) return {head,found};
    }
  }
  async function contents(v:DatasetVersion|undefined) {
    const rows=new Map<string,{id:string;data:Record<string,unknown>}>();
    if(!v)return rows;
    const checkCount=(count:number)=>{
      if(count>largeRunCaseThreshold)throw problem("The existing Opik dataset version exceeds the publisher’s "+largeRunCaseThreshold+"-case limit. Use a smaller dataset family for publication.");
    };
    checkCount(v.itemsTotal ?? 0);
    let storedBytes=0;
    if(!v.versionHash)throw problem("Opik has not indexed the dataset version hash. Retry after indexing.",true);
    for(let page=1;;page++){
      const result=await api.datasets.getDatasetItems(datasetId,{page,size:100,version:v.versionHash,truncate:false},options);
      const items=result.content || [];
      checkCount(Math.max(result.total ?? 0,rows.size+items.length));
      for(const row of items){
        // Native delta writes allocate IDs for new cases on the server. Read the
        // version's returned IDs before linking experiments or editing cases.
        const key=row.data?.case_id;
        if(!row.id || typeof key!=="string" || rows.has(key))throw problem("The native version contains an unidentified or duplicate case.");
        storedBytes+=Buffer.byteLength(JSON.stringify(row.data),"utf8");
        if(storedBytes>64*1024*1024)throw problem("The existing Opik dataset version exceeds the publisher’s 64 MiB readback limit. Use a smaller dataset family for publication.");
        rows.set(key,{id:row.id,data:row.data});
      }
      if(items.length<100 || page*100>=(result.total ?? Infinity))return rows;
    }
  }
  async function confirmed(v:DatasetVersion) {
    if(!v?.id || !v.versionHash) throw problem("Opik has not confirmed the native dataset version yet. Retry after indexing.",true);
    const actual=await contents(v);
    if(actual.size!==items.length || items.some(item=>!isDeepStrictEqual(actual.get(item.data.case_id)?.data,item.data)))
      throw problem("Opik has not confirmed the exact versioned case content. Retry after indexing.",true);
    return {id:v.id,hash:v.versionHash,name:v.versionName || v.versionHash,caseIds:Object.fromEntries([...actual].map(([key,r])=>[key,r.id]))};
  }
  for(let attempt=0;attempt<3;attempt++){
    const {head,found}=await versions();
    if(found)return confirmed(found);
    if(!head){
      // The server locks the dataset, rejects this null base if any version exists, and
      // requires an empty change set. A concurrent initializer therefore cannot replace a head.
      try {
        await api.datasets.applyDatasetItemChanges(datasetId,{override:true,body:{
          base_version:null,tags:["dash-family-base"],change_description:"Initialize DASH dataset family",
        }},options);
      } catch(e) {
        if(![400,409].includes(statusCode(e) ?? 0) || !(await versions()).head)throw e;
      }
      continue;
    }
    const previous=await contents(head);
    const added:CaseItem[]=[],edited:{id:string;data:CaseItem["data"]}[]=[];
    const body={
      base_version:head?.id ?? null, tags:[marker], metadata:{...meta,dash_snapshot:snapshot},
      change_description:meta.change_note || ("DASH "+(meta.dash_dataset_version || "prompt")+" · "+meta.split),
      added_items:added,edited_items:edited,deleted_ids:[...previous].filter(([key])=>!desired.has(key)).map(([,r])=>r.id),
    };
    for(const item of items){
      const prior=previous.get(item.data.case_id);
      if(!prior)body.added_items.push(item);
      else if(!isDeepStrictEqual(prior.data,item.data))body.edited_items.push({id:prior.id,data:item.data});
    }
    try {
      const created=await api.datasets.applyDatasetItemChanges(datasetId,{body,override:false},options);
      return await confirmed(created);
    } catch(e) {
      if(statusCode(e)!==409)throw e;
    }
  }
  throw problem("The Opik family changed concurrently. Retry to use its latest version.",true);
}

