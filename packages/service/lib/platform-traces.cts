import type {UiPlatformActor, UiPlatformExchange, UiPlatformTraceDetail, UiPlatformTraceStep, UiPlatformTraceSummary} from "../contracts/index.cjs";
import {randomUUID} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {isGdpvalKnowledgeHit,type GdpvalKnowledgeHit} from "./gdpval-knowledge-search.cjs";
import {boundedReasoningPassage} from "./provider-reasoning.cjs";
import {unsafeReasoningText} from "./reasoning-privacy.cjs";
import {expertLookupReceipt,type ExpertLookupReceipt} from "./expert-lookup.cjs";

// Local Developer history. Only bound metadata enters the index. Reasoning is fetched on explicit per-step reads.
const retention=7*24*3600_000;
const label=z.string().trim().min(1).max(240).refine(value=>!unsafeReasoningText(value));
const actorSchema=z.object({id:label,version:label,hash:z.string().regex(/^[a-f0-9]{64}$/i).optional(),occupation:label.optional()});
const statusSchema=z.enum(["running","succeeded","failed","canceled","interrupted"]);
const count=z.number().int().nonnegative().safe();
const stepSchema=z.object({id:z.uuid(),stage:label,kind:z.enum(["model","tool"]),status:statusSchema,startedAt:count,elapsedMs:count.nullable(),
  actor:actorSchema.nullable(),provider:label.nullable(),model:label.nullable(),revision:label.nullable(),inputTokens:count.nullable(),
  outputTokens:count.nullable(),inputSummary:label,outputSummary:label,reasoning:z.enum(["available","not-recorded"]),
  lookup:z.object({status:z.enum(["found","no-match","unavailable"]),sources:expertLookupReceipt.shape.sources}).optional()});
const safeLabel=(value:unknown)=>label.safeParse(value).data??null;
const safeModel=(value:unknown)=>typeof value==="string" && (/^\/|^[a-z]:[\\/]/i.test(value))?safeLabel(value.split(/[\\/]/u).at(-1)):safeLabel(value);
const numberOrNull=(value:unknown)=>count.safeParse(value).data??null;
type ModelTraceInput={requestId:string;id:string;operationId?:string;stage:string;actor?:UiPlatformActor;startedAt:number;provider?:string|null;model?:string|null;
  revision?:string|null;inputSummary:string};
type ModelTraceExit={status:"succeeded"|"failed"|"canceled";elapsedMs:number;inputTokens?:number|null;outputTokens?:number|null;revision?:string|null;model?:string;
  outputSummary:string;publicOutput?:string};
interface LookupTime {startedAt:number;elapsedMs:number}

function forEachText(value:unknown,visit:(text:string)=>void):void {
  if(typeof value==="string")visit(value);
  else if(value && typeof value==="object")for(const child of Object.values(value))forEachText(child,visit);
}
function comparisonText(value:string):string {
  // A string-valued field can itself contain JSON, for example an operator's quoted part ID.
  const escaped=/\\(?:u[\da-fA-F]{4}|["\\/bfnrt])/gu;
  const decode=(text:string)=>text.replace(escaped,token=>JSON.parse('"'+token+'"') as string);
  return decode(decode(value)).normalize("NFKC").toLowerCase().replace(/\s+/gu," ").trim();
}

export function occupationalOutput(raw:unknown,stage:string,schema:unknown,payload:unknown):string|undefined {
  if(typeof raw!=="string" || raw.length>24000)return;
  try{
    const value:unknown=JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi,""));
    if(!value || typeof value!=="object")return;
    // Explicit public output fields only. Grading evidence, answer keys, instructions and tool/provider reasoning have no projection here.
    const variationAuthor=stage==="Occupational case variation" || stage==="Occupational case variation after GDPval lookup";
    const variationReview=stage==="Review occupational variation";
    if(!variationAuthor && !variationReview && !/(?:expert|implementer|request wording|contextual aside|mistaken belief|Optimize reviewed prompt|Domain routing|GDPval occupational)/i.test(stage))return;
    const properties=schema && typeof schema==="object" && "properties" in schema ? schema.properties : null;
    if(!properties || typeof properties!=="object")return;
    const fields:Record<string,unknown>={};
    const allowedFields=variationAuthor?["wording"]:variationReview?["observation"]:
      ["title","metrics","requirements","colleagueQuestion","aside","question","instruction","prompt","belief","check"];
    for(const key of allowedFields){
      if(!Object.hasOwn(properties,key))continue;
      const item=Object.getOwnPropertyDescriptor(value,key)?.value as unknown;
      if(typeof item==="string" && item.length>0 && item.length<=1600)fields[key]=item;
      else if(Array.isArray(item) && item.length && item.length<=12 && item.every((v):v is string=>typeof v==="string" && v.length<=600))fields[key]=item;
    }
    if(stage==="GDPval occupational guidance" && Object.hasOwn(properties,"observations") && "observations" in value && Array.isArray(value.observations)){
      const practice=z.object({principle:z.string().max(600),appliesWhen:z.string().max(600),evidence:z.string().max(600)});
      const list=z.array(practice).max(5).safeParse(value.observations);
      if(list.success)fields.observations=list.data;
    }
    if(!Object.keys(fields).length)return;
    const json=JSON.stringify(fields,null,2);
    if(json.length>4096 || unsafeReasoningText(json))return;
    // Compare decoded field values, not serialized objects. A private sentence can occur inside
    // a metric, or across adjacent projected strings, including a quoted JSON fragment.
    const outputText:string[]=[];
    forEachText(fields,text=>outputText.push(comparisonText(text)));
    const projected=outputText.join(" ");
    let echoesInput=false;
    forEachText(payload,input=>{
      const protectedText=comparisonText(input);
      if(protectedText && projected.includes(protectedText))echoesInput=true;
    });
    if(!echoesInput && !outputText.some(unsafeReasoningText))return json;
  }catch{/* An invalid or unreviewable field stays out of the local detail. */}
  return undefined;
}
export class PlatformTraces {
  constructor(private readonly db:DatabaseSync,private readonly now=Date.now) {
    db.exec(`CREATE TABLE IF NOT EXISTS platform_trace_steps(
      seq INTEGER PRIMARY KEY,request_id TEXT NOT NULL,id TEXT UNIQUE NOT NULL,operation_id TEXT,started INTEGER NOT NULL,updated INTEGER NOT NULL,
      status TEXT NOT NULL,record TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS platform_trace_request ON platform_trace_steps(request_id,seq);
      CREATE TABLE IF NOT EXISTS platform_trace_exchanges(step TEXT PRIMARY KEY REFERENCES platform_trace_steps(id) ON DELETE CASCADE,input TEXT,output TEXT);
      CREATE TABLE IF NOT EXISTS platform_trace_passages(step TEXT PRIMARY KEY REFERENCES platform_trace_steps(id) ON DELETE CASCADE,passage TEXT NOT NULL,truncated INTEGER NOT NULL);`);
    if(!db.prepare("PRAGMA table_info(platform_trace_steps)").all().some(column=>column.name==="operation_id"))
      db.exec("ALTER TABLE platform_trace_steps ADD COLUMN operation_id TEXT");
    db.prepare("UPDATE platform_trace_steps SET status='interrupted' WHERE status='running'").run();
    this.prune();
  }
  private prune(){
    this.db.prepare("DELETE FROM platform_trace_steps WHERE request_id IN (SELECT request_id FROM platform_trace_steps GROUP BY request_id HAVING MAX(updated) < ?)").run(this.now()-retention);
    this.db.prepare("DELETE FROM platform_trace_steps WHERE request_id IN (SELECT request_id FROM platform_trace_steps GROUP BY request_id ORDER BY MAX(seq) DESC LIMIT -1 OFFSET 100)").run();
  }
  private insert(requestId:string,step:UiPlatformTraceStep,operationId?:string){
    if(!safeLabel(requestId) || !stepSchema.safeParse(step).success)return;
    this.db.prepare(`INSERT OR IGNORE INTO platform_trace_steps(request_id,id,started,updated,status,record,operation_id)
      SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM platform_trace_steps WHERE request_id=?)<96`)
      .run(requestId,step.id,step.startedAt,this.now(),step.status,JSON.stringify(step),operationId??null,requestId);
    this.prune();
  }
  begin(event:ModelTraceInput){
    try{this.insert(event.requestId,{
      id:event.id,startedAt:event.startedAt,stage:safeLabel(event.stage)??"Platform model request",kind:"model",status:"running",
      actor:actorSchema.safeParse(event.actor).data??null,provider:safeLabel(event.provider),model:safeModel(event.model),revision:safeLabel(event.revision),
      elapsedMs:null,inputTokens:null,outputTokens:null,inputSummary:event.inputSummary,outputSummary:"Awaiting provider response",reasoning:"not-recorded"
    },event.operationId);}catch{/* An unavailable diagnostic store must never change dispatch. */}
  }
  finish(requestId:string,id:string,exit:ModelTraceExit){
    try{
      const row=this.db.prepare("SELECT record FROM platform_trace_steps WHERE request_id=? AND id=? AND status='running'").get(requestId,id);
      if(typeof row?.record!=="string")return;
      const step=stepSchema.parse(JSON.parse(row.record));
      Object.assign(step,{status:exit.status,elapsedMs:numberOrNull(exit.elapsedMs),inputTokens:numberOrNull(exit.inputTokens),outputTokens:numberOrNull(exit.outputTokens),
        model:safeModel(exit.model)??step.model,revision:safeLabel(exit.revision)??step.revision,outputSummary:safeLabel(exit.outputSummary)??"Provider attempt ended"});
      if(exit.publicOutput && exit.publicOutput.length<=4096 && !unsafeReasoningText(exit.publicOutput))
        this.saveExchange(requestId,id,null,exit.publicOutput);
      this.db.prepare("UPDATE platform_trace_steps SET status=?,updated=?,record=? WHERE request_id=? AND id=?").run(exit.status,this.now(),JSON.stringify(step),requestId,id);
    }catch{/* Capturing an outcome cannot override the original result. */}
  }
  reasoning(requestId:string,id:string,turn:number,text:string,truncated=false){
    try{
      const source=turn===1 && boundedReasoningPassage(text,truncated);
      if(!source)return;
      this.db.prepare(`INSERT OR IGNORE INTO platform_trace_passages(step,passage,truncated)
        SELECT id,?,? FROM platform_trace_steps WHERE request_id=? AND id=? AND status='running'`)
        .run(source.text,Number(source.truncated),requestId,id);
    }catch{/* A missing attachment is allowed. */}
  }
  lookup(requestId:string,receipt:ExpertLookupReceipt,actor?:UiPlatformActor,time?:LookupTime,hits?:readonly GdpvalKnowledgeHit[],localQuery?:string){
    try{
      const parsed=expertLookupReceipt.parse(receipt);
      const when=time??{startedAt:this.now(),elapsedMs:0};
      const id=randomUUID();
      this.insert(requestId,{id,kind:"tool",stage:"Search GDPval professional tasks",startedAt:when.startedAt,elapsedMs:time?when.elapsedMs:null,
        status:parsed.status==="unavailable"?"failed":"succeeded",actor:actorSchema.safeParse(actor).data??null,
        provider:null,model:null,revision:null,inputTokens:null,outputTokens:null,inputSummary:"Locally matched occupational search terms",
        outputSummary:parsed.status==="found"?parsed.sources.length+" verified public citation(s)":parsed.status==="no-match"?"No matching public task":"Public evidence unavailable",
        reasoning:"not-recorded",lookup:{status:parsed.status,sources:parsed.sources}});
      const examples=hits?.filter(hit=>isGdpvalKnowledgeHit(hit) && parsed.sources.some(source=>source.taskId===hit.taskId)).slice(0,2)
        .map(({occupation,excerpt})=>({occupation,excerpt}));
      const result=parsed.status==="found" && examples?.length ? JSON.stringify(examples,null,2) :
        parsed.status!=="found" ? JSON.stringify({status:parsed.status,examples:[]}) : null;
      this.saveExchange(requestId,id,localQuery && localQuery.length<=180?safeLabel(localQuery):null,result);
    }catch{/* An invalid citation or unavailable store cannot affect the expert. */}
  }
  lookupCanceled(requestId:string,actor?:UiPlatformActor,startedAt=this.now()){
    try{this.insert(requestId,{id:randomUUID(),stage:"Search GDPval professional tasks",kind:"tool",status:"canceled",startedAt,elapsedMs:this.now()-startedAt,
      actor:actorSchema.safeParse(actor).data??null,provider:null,model:null,revision:null,inputTokens:null,outputTokens:null,
      inputSummary:"Local occupational search",outputSummary:"Search canceled before a verified result was returned",reasoning:"not-recorded"});}catch{/* Optional receipt. */}
  }
  private saveExchange(requestId:string,id:string,input:string|null,output:string|null){
    const safe=(text:string|null)=>text && text.length<=4096 && !unsafeReasoningText(text)?text:null;
    this.db.prepare(`INSERT OR IGNORE INTO platform_trace_exchanges(step,input,output) SELECT id,?,? FROM platform_trace_steps WHERE id=? AND request_id=?`)
      .run(safe(input),safe(output),id,requestId);
  }
  readExchange(requestId:string,id:string):UiPlatformExchange|null{
    this.prune();
    const row=this.db.prepare(`SELECT json_extract(s.record,'$.kind') kind,e.input,e.output
      FROM platform_trace_steps s LEFT JOIN platform_trace_exchanges e ON e.step=s.id WHERE s.request_id=? AND s.id=?`).get(requestId,id);
    if(!row)return null;
    const safe=(value:unknown)=>typeof value==="string" && value.length<=4096 && !unsafeReasoningText(value)?value:null;
    const input=safe(row.input),output=safe(row.output),tool=row.kind==="tool";
    return {input,output,inputNote:input?"Search terms requested by the platform agent":tool?"Search terms unavailable or withheld":"The original model input is not saved as an exchange. A model excerpt may quote details from the task.",
      outputNote:output?(tool?"Verified public search response":"Selected fields from the model response, saved locally"):"No response excerpt was saved for this step."};
  }
  list():UiPlatformTraceSummary[]{
    this.prune();
    // A retry supersedes its own failed attempt. Independent sibling stages retain their individual outcomes.
    return this.db.prepare(`WITH attempts AS (SELECT *,
      ROW_NUMBER() OVER (PARTITION BY request_id,COALESCE(operation_id,id) ORDER BY seq DESC) attempt_rank FROM platform_trace_steps),
      groups AS (SELECT request_id,MIN(seq) first,MAX(seq) last,MIN(started) started,MAX(updated) updated,COUNT(*) n,
        SUM(status='failed') failed_steps,MAX(status='running') active,
        COUNT(DISTINCT CASE WHEN attempt_rank=1 THEN status END) outcomes,
        MIN(CASE WHEN attempt_rank=1 THEN status END) terminal FROM attempts GROUP BY request_id)
      SELECT g.*,json_extract(f.record,'$.stage') first_stage FROM groups g
      JOIN platform_trace_steps f ON f.seq=g.first ORDER BY g.updated DESC,g.last DESC LIMIT 100`).all().flatMap(row=>{
        const firstStage=safeLabel(row.first_stage),requestId=safeLabel(row.request_id);
        const status=row.active===1?"running":Number(row.outcomes)>1?"mixed":statusSchema.safeParse(row.terminal).data;
        return firstStage && requestId && status?[{requestId,firstStage,status,stepCount:Number(row.n),failedSteps:Number(row.failed_steps),
          startedAt:Number(row.started),updatedAt:Number(row.updated)}]:[];
      });
  }
  detail(requestId:string):UiPlatformTraceDetail|null{
    const summary=this.list().find(row=>row.requestId===requestId);
    if(!summary)return null;
    const steps=this.db.prepare(`SELECT s.record,s.status,p.step IS NOT NULL available FROM platform_trace_steps s
      LEFT JOIN platform_trace_passages p ON p.step=s.id WHERE s.request_id=? ORDER BY s.seq LIMIT 96`).all(requestId).flatMap(row=>{
        try{if(typeof row.record!=="string")return [];
          const step=stepSchema.parse(JSON.parse(row.record));
          step.status=statusSchema.parse(row.status);
          if(step.status==="interrupted")step.outputSummary="DASH closed before the attempt finished";
          if(row.available===1)step.reasoning="available";
          return [step];
        }catch{return [];}
      });
    return {...summary,steps};
  }
  readReasoning(requestId:string,id:string){
    this.prune();
    const row=this.db.prepare(`SELECT p.passage,p.truncated FROM platform_trace_passages p JOIN platform_trace_steps s ON s.id=p.step
      WHERE s.request_id=? AND p.step=? AND length(CAST(p.passage AS BLOB))<=32768`).get(requestId,id);
    return typeof row?.passage==="string" && row.passage.length<=8192?boundedReasoningPassage(row.passage,row.truncated===1):null;
  }
}
