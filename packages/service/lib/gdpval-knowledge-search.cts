import {createHash} from "node:crypto";
import {dirname,join} from "node:path";
import {z} from "zod";
import {gdpvalKnowledgePins,type GdpvalKnowledgePin} from "./gdpval-knowledge-catalog.cjs";
import {gdpvalRevision,gdpvalTaskPins,gdpvalRowUrl,readGdpvalRow,findGdpvalCache,writeGdpvalCache,type GdpvalLoadOptions} from "./gdpval-source.cjs";

export interface GdpvalKnowledgeHit {
  taskId:string; revision:string; sourceUrl:string; occupation:string; sector:string;
  excerpt:string; retrievedFrom:"cache"|"remote";
}
interface KnowledgeQuery {
  domain:string; objective:string; activeObjective?:string; excludeTaskIds?:readonly string[]; signal?:AbortSignal;
}

const publicRow=z.object({task_id:z.uuid(),sector:z.string(),occupation:z.string(),prompt:z.string().max(24000)});
const projection=z.strictObject({taskId:z.uuid(),sector:z.string(),occupation:z.string(),excerpt:z.string().min(1).max(550)});
type PublicExcerpt=z.infer<typeof projection>;
const reserved=new Set(gdpvalTaskPins.map(pin=>pin.taskId));
const digest=(text:string)=>createHash("sha256").update(text).digest("hex");

function searchText(text:string) {
  return " "+text.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu," ")
    .split(/\s+/u).filter(Boolean).map(word=>word.length>3 && word.endsWith("s") && !word.endsWith("ss")?word.slice(0,-1):word).join(" ")+" ";
}
function relevantSources(query:KnowledgeQuery):GdpvalKnowledgePin[] {
  const domain=searchText(query.domain).trim();
  if(!["manufacturing","automotive","financial service","finance and insurance","general"].includes(domain) ||
      !query.objective.trim() || query.objective.length>24000 || (query.activeObjective?.length??0)>24000)return [];
  const subject=searchText(query.objective),excluded=new Set(query.excludeTaskIds);
  // The expert's search terms can differ from the public case the operator is evaluating.
  const activeTexts=[query.objective,query.activeObjective].filter((value):value is string=>!!value)
    .map(text=>text.trim().replace(/\s+/gu," ").toLowerCase());
  const fingerprints=new Set(activeTexts.map(digest));
  const matches:{pin:GdpvalKnowledgePin;score:number}[]=[];
  for(const pin of gdpvalKnowledgePins){
    if(reserved.has(pin.id)||excluded.has(pin.id)||fingerprints.has(pin.objectiveDigest)||
       activeTexts.some(text=>text.includes(pin.id)))continue;
    const industryMatch=domain==="general" || (domain==="manufacturing"?pin.sector==="Manufacturing":
      domain==="automotive"?pin.domain==="automotive":pin.domain==="financial-services");
    if(!industryMatch)continue;
    // Match both the work item and the purpose. An occupation or industry alone is too broad.
    const topics=pin.topic.filter(term=>subject.includes(searchText(term)));
    const work=pin.work.filter(term=>subject.includes(searchText(term)));
    if(!topics.some(topic=>work.some(term=>term!==topic)))continue;
    const specificity=[...topics,...work].reduce((sum,term)=>sum+searchText(term).trim().split(" ").length,0);
    matches.push({pin,score:specificity});
  }
  return matches.sort((a,b)=>b.score-a.score || a.pin.row-b.pin.row).slice(0,2).map(match=>match.pin);
}

export function checkedExcerpt(pin:GdpvalKnowledgePin,value:unknown):PublicExcerpt {
  const parsed=projection.safeParse(value);
  if(parsed.success){
    const {taskId,sector,occupation,excerpt}=parsed.data;
    if(taskId===pin.id && sector===pin.sector && occupation===pin.occupation &&
       digest(JSON.stringify([taskId,sector,occupation,excerpt]))===pin.digest)return parsed.data;
  }
  throw Error("The GDPval context did not match the public excerpt pinned by DASH.");
}
export function isGdpvalKnowledgeCitation(value:unknown):value is Omit<GdpvalKnowledgeHit,"excerpt"> {
  if(!value || typeof value!=="object" || !("taskId" in value))return false;
  const pin=gdpvalKnowledgePins.find(p=>p.id===value.taskId);
  return !!pin && "revision" in value && value.revision===gdpvalRevision &&
    "sourceUrl" in value && value.sourceUrl===gdpvalRowUrl(pin.row) &&
    "occupation" in value && value.occupation===pin.occupation && "sector" in value && value.sector===pin.sector &&
    "retrievedFrom" in value && (value.retrievedFrom==="cache" || value.retrievedFrom==="remote");
}
export function isGdpvalKnowledgeHit(value:unknown):value is GdpvalKnowledgeHit {
  if(!isGdpvalKnowledgeCitation(value) || !("excerpt" in value) || typeof value.excerpt!=="string")return false;
  const pin=gdpvalKnowledgePins.find(p=>p.id===value.taskId);
  return !!pin && digest(JSON.stringify([value.taskId,value.sector,value.occupation,value.excerpt]))===pin.digest;
}

export function gdpvalExcerptCacheFile(pin:GdpvalKnowledgePin):string {
  return join("gdpval","professional-context",gdpvalRevision,pin.id+".json");
}

export async function loadGdpvalExcerpt(pin:GdpvalKnowledgePin,cacheDirectory:string,options:GdpvalLoadOptions={},signal:AbortSignal|undefined=options.signal):Promise<GdpvalKnowledgeHit>{
  signal?.throwIfAborted();
  const relative=gdpvalExcerptCacheFile(pin);
  const target=join(cacheDirectory,relative);
  let publicText=await findGdpvalCache(cacheDirectory,relative,value=>checkedExcerpt(pin,value),options);
  let retrievedFrom:GdpvalKnowledgeHit["retrievedFrom"]="cache";
  signal?.throwIfAborted();
  if(!publicText){
    const entry=await readGdpvalRow(pin.row,options.fetch??fetch,signal);
    signal?.throwIfAborted();
    const row=publicRow.safeParse(entry.row);
    if(!row.success || entry.truncated_cells.some(name=>Object.hasOwn(publicRow.shape,name)))
      throw Error("The public GDPval request is incomplete.");
    const {task_id,sector,occupation,prompt}=row.data;
    publicText=checkedExcerpt(pin,{taskId:task_id,sector,occupation,excerpt:prompt.slice(pin.start,pin.end)});
    await writeGdpvalCache(dirname(target),target,publicText);
    retrievedFrom="remote";
  }
  signal?.throwIfAborted();
  return {...publicText,revision:gdpvalRevision,sourceUrl:gdpvalRowUrl(pin.row),retrievedFrom};
}

export async function searchGdpvalKnowledge(query:KnowledgeQuery,cacheDirectory:string,options:GdpvalLoadOptions={}):Promise<GdpvalKnowledgeHit[]> {
  query.signal?.throwIfAborted();
  const pins=relevantSources(query);
  if(!pins.length)return [];
  const timeout=AbortSignal.timeout(6000);
  const signal=query.signal?AbortSignal.any([query.signal,timeout]):timeout;
  const results=await Promise.allSettled(pins.map(pin=>loadGdpvalExcerpt(pin,cacheDirectory,options,signal)));
  query.signal?.throwIfAborted();
  const hits=results.flatMap(result=>result.status==="fulfilled"?[result.value]:[]);
  if(!hits.length)throw Error("The matching public GDPval context could not be verified or loaded. The expert can continue using the supplied case.");
  return hits;
}
