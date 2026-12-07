import type {UiPlatformActor} from "../contracts/index.cjs";
import {z} from "zod";
import type {Domain} from "../agents/registry.cjs";
import type {PlanningRoute} from "./planner-routing.cjs";
import {isGdpvalKnowledgeCitation,type GdpvalKnowledgeHit} from "./gdpval-knowledge-search.cjs";

const queryText=z.string().trim().min(3).max(180);
const citedSource=z.strictObject({
  taskId:z.uuid(),revision:z.string().regex(/^[a-f0-9]{40}$/),occupation:z.string().min(1).max(180),
  sector:z.string().min(1).max(180),retrievedFrom:z.enum(["cache","remote"]),
  sourceUrl:z.url(),
}).refine(isGdpvalKnowledgeCitation);
// Strip old raw query fields when reopening a receipt. Only source metadata is portable.
export const expertLookupReceipt=z.object({
  status:z.enum(["found","no-match","unavailable"]),sources:z.array(citedSource).max(2),
}).refine(row=>(row.status==="found")===(row.sources.length>0));
export type ExpertLookupReceipt=z.infer<typeof expertLookupReceipt>;
export type ExpertSearch=(options:{domain:Domain;objective:string;activeObjective?:string;excludeTaskIds:readonly string[];signal:AbortSignal})=>Promise<GdpvalKnowledgeHit[]>;

type FindingsSchema={type:string;properties:Record<string,unknown>;required:string[];additionalProperties:boolean};

interface ExpertRequest<T> {
  stage:string; instructions:string; payload:Record<string,unknown>; schema:FindingsSchema;
  validate:(value:Record<string,unknown>)=>T;
  route:PlanningRoute;signal:AbortSignal;domain:Domain;excludeTaskIds:readonly string[];
  search?:ExpertSearch;maxTokens?:number;toolInstructions:string;modelId?:string|null;actor:UiPlatformActor;activeObjective:string;
}
/** Both planning stages consult the same verified public excerpts and retain identical source receipts. */
export async function readExpertLookup({search,domain,query,activeObjective,excludeTaskIds,signal}:{
  search:ExpertSearch;domain:Domain;query:string;activeObjective:string;excludeTaskIds:readonly string[];signal:AbortSignal;
}):Promise<{hits:GdpvalKnowledgeHit[];receipt:ExpertLookupReceipt}> {
  signal.throwIfAborted();
  let hits:GdpvalKnowledgeHit[]=[];
  let status:ExpertLookupReceipt["status"];
  try {
    hits=await search({domain,objective:query,activeObjective,excludeTaskIds,signal});
    status=hits.length?"found":"no-match";
  }catch{
    signal.throwIfAborted();
    status="unavailable";
  }
  signal.throwIfAborted();
  const sources=hits.map(({taskId,revision,occupation,sector,sourceUrl,retrievedFrom})=>({taskId,revision,occupation,sector,sourceUrl,retrievedFrom}));
  const receipt=expertLookupReceipt.parse({status,sources});
  return {hits,receipt};
}
export async function consultDomainExpert<T>(request:ExpertRequest<T>):Promise<{findings:T;receipt?:ExpertLookupReceipt}> {
  const {route,stage,instructions,payload,schema,validate,signal,search}=request;
  const maxTokens=request.maxTokens ?? 550;
  const output={advisoryMetrics:true,modelId:request.modelId,actor:request.actor} as const;
  if(!search)return {findings:await route.ask(stage,instructions,payload,schema,maxTokens,validate,undefined,output)};
  const querySchema={type:"string",maxLength:180,description:"Short professional search terms when necessary. Use an empty string to answer directly."};
  // The same first turn either answers or requests a lookup. The second turn cannot request another tool.
  const properties={...schema.properties,gdpvalSearch:querySchema};
  // While requesting evidence the expert has no findings yet.
  const optionalFindings={type:"array",items:{type:"string",maxLength:180},maxItems:3};
  const toolSchema={...schema,properties:{...properties,...("metrics" in schema.properties && {metrics:optionalFindings}),...("requirements" in schema.properties && {requirements:optionalFindings})},required:[...schema.required,"gdpvalSearch"]};
  const initial=await route.ask<{query:string}|{findings:T}>(stage,instructions+"\n"+request.toolInstructions,payload,toolSchema,maxTokens,
    result=>typeof result.gdpvalSearch==="string" && result.gdpvalSearch.trim()
      ? {query:queryText.parse(result.gdpvalSearch)}:{findings:validate(result)},undefined,output);
  if("findings" in initial)return initial;
  const startedAt=Date.now();
  const {hits,receipt}=await readExpertLookup({search,domain:request.domain,query:initial.query,activeObjective:request.activeObjective,
    excludeTaskIds:request.excludeTaskIds,signal}).catch((error:unknown)=>{
      if(signal.aborted)route.lookupCanceled(request.actor,startedAt);
      throw error;
    });
  route.recordLookup(receipt,request.actor,hits,{startedAt,elapsedMs:Date.now()-startedAt},initial.query);
  const status=receipt.status;
  const findings=await route.ask(stage+" after GDPval lookup",instructions+"\n"+request.toolInstructions+
    "\nThe lookup has finished. Return final findings grounded in the operator's task. No further tool is available.",
    {...payload,gdpvalLookup:{status,examples:hits.map(({occupation,excerpt})=>({occupation,excerpt}))}},schema,maxTokens,validate,undefined,output);
  return {findings,receipt};
}
