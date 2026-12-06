import {createHash,randomUUID} from "node:crypto";
import {constants} from "node:fs";
import {lstat,mkdir,open,rename,unlink,writeFile} from "node:fs/promises";
import {dirname,join} from "node:path";
import {z} from "zod";

import {readBootstrapData} from "./bootstrap-catalog.cjs";

import {gdpvalLaunchSchema,type GdpvalTaskPin,type GdpvalCollectionId} from "./bootstrap-seeds.cjs";
export type {GdpvalTaskPin,GdpvalCollectionId} from "./bootstrap-seeds.cjs";

const launch=gdpvalLaunchSchema.parse(readBootstrapData("gdpval-launch"));

// Only published IDs and integrity metadata ship. Selection still verifies the full original row.
export const gdpvalRevision=launch.revision;
export const gdpvalSourceUrl="https://huggingface.co/datasets/openai/gdpval/tree/"+gdpvalRevision;
export const gdpvalTaskPins:readonly GdpvalTaskPin[]=launch.tasks;
export const gdpvalCollections=launch.collections.map(collection=>({
  ...collection,taskIds:gdpvalTaskPins.filter(pin=>pin.collectionId===collection.id).map(pin=>pin.taskId)
}));

const rowSchema=z.object({
  task_id:z.string().uuid(),sector:z.string(),occupation:z.string(),prompt:z.string().min(1).max(12000),
  reference_files:z.array(z.string()).length(0),deliverable_files:z.array(z.string().min(1).max(1024)).max(10),
  rubric_json:z.string().min(1).max(64000)
});
const rubricSchema=z.array(z.object({
  rubric_item_id:z.string().uuid(),score:z.number().int(),criterion:z.string().min(1),author_type:z.string()
})).min(1).max(300);
const rowEnvelope=z.object({rows:z.tuple([z.object({row_idx:z.number().int(),row:z.unknown(),truncated_cells:z.array(z.string())})])});
export interface GdpvalTask {
  taskId:string;collectionId:GdpvalCollectionId;title:string;sector:string;occupation:string;prompt:string;
  referenceFiles:string[];deliverableFiles:string[];rubric:{id:string;criterion:string;weight:number}[];
  publishedRubric?:{id:string;criterion:string;points:number}[];
  originalRubricCount:number;revision:string;sha256:string;sourceUrl:string;
}
const integrityMessage="This GDPval task does not match the published version pinned by DASH. Check for a DASH update before importing it.";
const limit=256*1024;

export function decodeGdpvalTaskRow(pin:GdpvalTaskPin,input:unknown):{row:z.infer<typeof rowSchema>;task:GdpvalTask} {
  const decoded=rowSchema.safeParse(input);
  if(!decoded.success)throw Error(integrityMessage);
  const r=decoded.data;
  // Use explicit field order. Hash the exact published rubric_json string, including omitted items.
  const digest=createHash("sha256").update(JSON.stringify([r.task_id,r.sector,r.occupation,r.prompt,
    r.reference_files,r.deliverable_files,r.rubric_json])).digest("hex");
  if(r.task_id!==pin.taskId||r.sector!==pin.sector||r.occupation!==pin.occupation||digest!==pin.sha256)throw Error(integrityMessage);
  let raw:unknown;
  try{raw=JSON.parse(r.rubric_json);}catch{throw Error(integrityMessage);}
  const items=rubricSchema.safeParse(raw);
  if(!items.success||items.data.length!==pin.originalRubricCount)throw Error(integrityMessage);
  const byId=new Map(items.data.map(item=>[item.rubric_item_id,item]));
  if(byId.size!==items.data.length)throw Error(integrityMessage);
  const rubric=pin.rubricItemIds.map(id=>{
    const item=byId.get(id);
    if(!item||item.score<=0||item.author_type!=="human")throw Error(integrityMessage);
    return {id,criterion:item.criterion,weight:item.score};
  });
  return {row:r,task:{taskId:r.task_id,collectionId:pin.collectionId,title:pin.title,sector:r.sector,occupation:r.occupation,prompt:r.prompt,
    referenceFiles:r.reference_files,deliverableFiles:r.deliverable_files,rubric,originalRubricCount:items.data.length,
    publishedRubric:items.data.map(item=>({id:item.rubric_item_id,criterion:item.criterion,points:item.score})),
    revision:gdpvalRevision,sha256:digest,sourceUrl:gdpvalSourceUrl}};
}

export function verifyGdpvalRow(pin:GdpvalTaskPin,input:unknown):GdpvalTask {
  return decodeGdpvalTaskRow(pin,input).task;
}

export function gdpvalTaskCacheFile(pin:GdpvalTaskPin):string {
  return join("gdpval",gdpvalRevision,pin.taskId+".json");
}

export function gdpvalRowUrl(rowIndex:number):string {
  const url=new URL("https://datasets-server.huggingface.co/rows");
  url.search=new URLSearchParams({dataset:"openai/gdpval",config:"default",split:"train",
    revision:gdpvalRevision,offset:String(rowIndex),length:"1"}).toString();
  return url.href;
}

type PublishedRow=z.infer<typeof rowEnvelope>["rows"][number];
interface PendingRead {
  controller:AbortController;
  readers:number;
  promise:Promise<PublishedRow>;
}
// Only identical public GETs on the same transport can share in-flight work. Verified disk entries own reuse after completion.
const pendingByTransport=new WeakMap<typeof fetch,Map<string,PendingRead>>();

export async function readGdpvalRow(rowIndex:number,fetchRows:typeof fetch,signal?:AbortSignal):Promise<PublishedRow>{
  signal?.throwIfAborted();
  const url=gdpvalRowUrl(rowIndex);
  let pending=pendingByTransport.get(fetchRows);
  if(!pending){pending=new Map();pendingByTransport.set(fetchRows,pending);}
  let read=pending.get(url);
  if(!read){
    const controller=new AbortController();
    const promise=Promise.resolve().then(()=>{
      controller.signal.throwIfAborted();
      return downloadGdpvalRow(rowIndex,url,fetchRows,controller.signal);
    });
    read={controller,readers:0,promise};
    pending.set(url,read);
  }
  const shared=read;
  shared.readers++;
  let attached=true;
  function release(){
    if(!attached)return;
    attached=false;
    if(--shared.readers===0){
      pending?.delete(url);
      shared.controller.abort();
    }
  }
  let cancel:(()=>void)|undefined;
  try{
    if(!signal)return await shared.promise;
    const stopped=new Promise<never>((_,reject)=>{
      cancel=()=>{release();reject(signal.reason);};
      signal.addEventListener("abort",cancel,{once:true});
    });
    return await Promise.race([shared.promise,stopped]);
  }finally{
    if(cancel)signal?.removeEventListener("abort",cancel);
    release();
  }
}

async function downloadGdpvalRow(rowIndex:number,url:string,fetchRows:typeof fetch,signal:AbortSignal){
  const timeout=AbortSignal.timeout(15000);
  const canceled=AbortSignal.any([signal,timeout]);
  let response:Response;
  try{response=await fetchRows(url,{signal:canceled,credentials:"omit",redirect:"error"});}
  catch{throw Error("DASH could not reach the public GDPval dataset. Check your connection and retry the import.");}
  const reader=response.body?.getReader();
  try{
    if(!response.ok)throw Error("The public GDPval dataset returned HTTP "+response.status+". Retry the import when the service is available.");
    if(response.headers.get("x-revision")!==gdpvalRevision)throw Error(integrityMessage);
    if(!reader)throw Error(integrityMessage);
    const chunks:Uint8Array[]=[];
    let bytes=0;
    while(true){
      const part=await reader.read().catch(()=>{throw Error("The GDPval download was interrupted. Check your connection and retry the import.");});
      if(part.done)break;
      bytes+=part.value.byteLength;
      if(bytes>limit)throw Error(integrityMessage);
      chunks.push(part.value);
    }
    let input:unknown;
    try{input=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw Error(integrityMessage);}
    const envelope=rowEnvelope.safeParse(input);
    if(!envelope.success)throw Error(integrityMessage);
    const [entry]=envelope.data.rows;
    if(entry.row_idx!==rowIndex)throw Error(integrityMessage);
    return entry;
  }finally{await reader?.cancel().catch(()=>{});reader?.releaseLock();}
}

export async function readGdpvalCache<T>(path:string,decode:(value:unknown)=>T):Promise<T|undefined>{
  const cacheError="DASH could not read the GDPval cache. Check the workspace folder permissions and retry.";
  const missingOrLink=(error:unknown)=>{
    if(error instanceof Error&&"code" in error&&(error.code==="ENOENT"||error.code==="ELOOP"))return undefined;
    throw Error(cacheError);
  };
  const entry=await lstat(path).catch(missingOrLink);
  if(!entry?.isFile()||entry.size>limit)return;
  const flags=constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0);
  const file=await open(path,flags).catch(missingOrLink);
  if(!file)return;
  try{
    const opened=await file.stat();
    if(!opened.isFile()||opened.size>limit||opened.dev!==entry.dev||opened.ino!==entry.ino)return;
    // A regular file may grow after fstat. Read one extra byte to detect overflow.
    const buffer=Buffer.allocUnsafe(limit+1);
    let length=0;
    while(length<buffer.length){
      const {bytesRead}=await file.read(buffer,length,buffer.length-length,null);
      if(bytesRead===0)break;
      length+=bytesRead;
    }
    if(length>limit)return;
    try{return decode(JSON.parse(buffer.toString("utf8",0,length)));}
    catch{return undefined;}
  }finally{await file.close();}
}

// Installed beside the compiled application, independent of any operator profile.
export const gdpvalBootstrapDirectory=join(__dirname,"..","bootstrap","gdpval-source");

export interface GdpvalLoadOptions {
  signal?:AbortSignal;
  fetch?:typeof fetch;
  bootstrapDirectory?:string;
  offline?:boolean;
}

export async function findGdpvalCache<T>(directory:string,relative:string,decode:(value:unknown)=>T,options:GdpvalLoadOptions):Promise<T|undefined>{
  const local=await readGdpvalCache(join(directory,relative),decode);
  if(local!==undefined)return local;
  if(options.bootstrapDirectory){
    // A shared installation may have no readable optional downloads. Ordinary profile loading still works.
    const bundled=await readGdpvalCache(join(options.bootstrapDirectory,relative),decode).catch(()=>undefined);
    if(bundled!==undefined)return bundled;
  }
  if(options.offline)throw Error("Missing or invalid GDPval cache entry "+relative+". Run bootstrap:gdpval while connected to download it.");
  return undefined;
}

export async function loadGdpvalTask(taskId:string,cacheDirectory:string,options:GdpvalLoadOptions={}):Promise<GdpvalTask>{
  options.signal?.throwIfAborted();
  const pin=gdpvalTaskPins.find(task=>task.taskId===taskId);
  if(!pin)throw Error("Choose a task from the GDPval catalogue.");
  const relative=gdpvalTaskCacheFile(pin);
  const target=join(cacheDirectory,relative);
  const cached=await findGdpvalCache(cacheDirectory,relative,row=>verifyGdpvalRow(pin,row),options);
  options.signal?.throwIfAborted();
  if(cached)return cached;
  const entry=await readGdpvalRow(pin.rowIndex,options.fetch??fetch,options.signal);
  options.signal?.throwIfAborted();
  if(entry.truncated_cells.length)throw Error(integrityMessage);
  const {row,task}=decodeGdpvalTaskRow(pin,entry.row);
  await writeGdpvalCache(dirname(target),target,row);
  options.signal?.throwIfAborted();
  return task;
}

export async function writeGdpvalCache(directory:string,target:string,projection:unknown):Promise<void>{
  const temporary=target+"."+randomUUID()+".tmp";
  try{
    await mkdir(directory,{recursive:true,mode:0o700});
    await writeFile(temporary,JSON.stringify(projection),{flag:"wx",mode:0o600});
    await rename(temporary,target);
  }catch{
    throw Error("DASH verified the GDPval task but could not save it. Check available disk space and workspace folder permissions, then retry.");
  }finally{await unlink(temporary).catch(()=>{});}
}
