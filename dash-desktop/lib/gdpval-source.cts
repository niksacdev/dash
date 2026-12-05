import {createHash,randomUUID} from "node:crypto";
import {constants} from "node:fs";
import {lstat,mkdir,open,rename,unlink,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {z} from "zod";

export const gdpvalRevision="11e7900cdcac61bc4daf59e65feb238acda98fbf";
export const gdpvalSourceUrl="https://huggingface.co/datasets/openai/gdpval/tree/"+gdpvalRevision;
export type GdpvalCollectionId="manufacturing"|"automotive"|"financial-services";
export interface GdpvalTaskPin {
  taskId:string; collectionId:GdpvalCollectionId; title:string; sector:string; occupation:string;
  rowIndex:number; sha256:string; originalRubricCount:number; rubricItemIds:readonly string[];
}

// The seven hashed fields below were verified against the immutable train Parquet file
// (LFS SHA-256 f8422fab9b21d90c0ee5f0659842ab666d418cb8940842918f9f4b0df7ae0202).
// These local titles describe the tasks. Source prompts and rubric prose are fetched on demand.
export const gdpvalTaskPins:readonly GdpvalTaskPin[]=[
  {taskId:"8a7b6fca-60cc-4ae3-b649-971753cbf8b9",collectionId:"manufacturing",title:"Map parcel sorting and exception routing",
    sector:"Manufacturing",occupation:"Industrial Engineers",rowIndex:100,originalRubricCount:31,
    sha256:"f69ba8e15e07a6d6bdf79e670c590e6f8aada1b28743b9469360e32075d30821",
    rubricItemIds:["8968bde9-932e-4499-b33e-ad98aab14b55","c94d9ae8-1cd0-415a-b859-c81c5b57ce23",
      "88f2549d-b769-4075-b39a-e0a04c116316","c8525ad3-60f7-49fe-bad1-e348149ae085",
      "ea269187-baa3-4c52-9c2d-07eb3f3d2745","363f49ef-cff9-4bfb-9e84-b4c21a06a75d"]},
  {taskId:"1b1ade2d-f9f6-4a04-baa5-aa15012b53be",collectionId:"automotive",title:"Revise an automotive electronics sourcing workflow",
    sector:"Manufacturing",occupation:"Buyers and Purchasing Agents",rowIndex:15,originalRubricCount:51,
    sha256:"8a268f3923962d006a2d5854877dfda44ffd27d2a98b366faf799c9e91cc1548",
    rubricItemIds:["169394e2-ecf9-4046-8335-4b9292a6fd8c","11e5164b-2d35-498a-be74-5d895439f12c",
      "0f39e717-913b-49b6-82cd-9cbc0e6aaa1a","a219e78d-97aa-4d8d-9de6-0ed247d5fd70",
      "9a16c32a-b580-4360-bda6-fbd1d6c50870","58b2cf9a-2922-41e0-9d40-5b1507c19e70"]},
  {taskId:"c7d83f01-2874-4876-b7fd-52582ec99e1a",collectionId:"financial-services",title:"Recommend an American option pricing method",
    sector:"Finance and Insurance",occupation:"Financial and Investment Analysts",rowIndex:63,originalRubricCount:43,
    sha256:"28f209f2b7b0b5ac523612c0eee8343fa60171dd24f26a894a46447d9647be32",
    rubricItemIds:["369e20c4-bc0d-4e9a-af19-1d4c34d26536","0a6c3882-dfd3-4922-870e-8f03369f41e8",
      "f13a57c7-8dd0-42ad-a49c-ec45ed73b9cf","515fe212-b678-4403-b98e-3f49481e04d9"]}
];
interface GdpvalCollection {id:GdpvalCollectionId;title:string;industry:"Manufacturing"|"Financial Services";taskIds:readonly string[]}
const personas:ReadonlyArray<Omit<GdpvalCollection,"taskIds">>=[
  {id:"manufacturing",title:"Manufacturing · Industrial engineer",industry:"Manufacturing"},
  {id:"automotive",title:"Automotive · Electronics purchasing manager",industry:"Manufacturing"},
  {id:"financial-services",title:"Financial services · Quantitative researcher",industry:"Financial Services"}
];
export const gdpvalCollections:readonly GdpvalCollection[]=personas.map(persona=>({
  ...persona,taskIds:gdpvalTaskPins.filter(pin=>pin.collectionId===persona.id).map(pin=>pin.taskId)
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
  originalRubricCount:number;revision:string;sha256:string;sourceUrl:string;
}
const integrityMessage="This GDPval task does not match the published version pinned by DASH. Check for a DASH update before importing it.";
const limit=256*1024;

export function verifyGdpvalRow(pin:GdpvalTaskPin,input:unknown):GdpvalTask {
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
  return {taskId:r.task_id,collectionId:pin.collectionId,title:pin.title,sector:r.sector,occupation:r.occupation,prompt:r.prompt,
    referenceFiles:r.reference_files,deliverableFiles:r.deliverable_files,rubric,originalRubricCount:items.data.length,
    revision:gdpvalRevision,sha256:digest,sourceUrl:gdpvalSourceUrl};
}

export function gdpvalRowUrl(rowIndex:number):string {
  const url=new URL("https://datasets-server.huggingface.co/rows");
  url.search=new URLSearchParams({dataset:"openai/gdpval",config:"default",split:"train",
    revision:gdpvalRevision,offset:String(rowIndex),length:"1"}).toString();
  return url.href;
}

export async function readGdpvalRow(rowIndex:number,fetchRows:typeof fetch,signal?:AbortSignal){
  const url=new URL(gdpvalRowUrl(rowIndex));
  const timeout=AbortSignal.timeout(15000);
  const canceled=signal?AbortSignal.any([signal,timeout]):timeout;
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

export async function loadGdpvalTask(taskId:string,cacheDirectory:string,options:{fetch?:typeof fetch}={}):Promise<GdpvalTask>{
  const pin=gdpvalTaskPins.find(task=>task.taskId===taskId);
  if(!pin)throw Error("Choose a task from the GDPval catalogue.");
  const directory=join(cacheDirectory,"gdpval",gdpvalRevision);
  const target=join(directory,pin.taskId+".json");
  const cached=await readGdpvalCache(target,row=>verifyGdpvalRow(pin,row));
  if(cached)return cached;
  const entry=await readGdpvalRow(pin.rowIndex,options.fetch??fetch);
  const parsed=rowSchema.safeParse(entry.row);
  if(entry.truncated_cells.length||!parsed.success)throw Error(integrityMessage);
  const task=verifyGdpvalRow(pin,parsed.data);
  await writeGdpvalCache(directory,target,parsed.data);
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
