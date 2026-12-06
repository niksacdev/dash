import {randomUUID} from "node:crypto";
import {z} from "zod";
import {agentPin,loadAgent,type AgentPin} from "../agents/registry.cjs";
import {publicAgentMetadata} from "./agent-public-text.cjs";
import type {GdpvalTask} from "./gdpval-source.cjs";
import {PlanningRoute,PlanningValidationFailure,tokens} from "./planner-routing.cjs";
import {unsafeReasoningText} from "./reasoning-privacy.cjs";
import type {LocalCandidate,RuntimeAdapters} from "./runtime-types.cjs";

export const gdpvalKnowledgeExtractorId="gdpval-knowledge-extractor";
const text=z.string().trim().min(12).max(360);
const prose={principle:text,appliesWhen:text,evidence:text};
const observation=z.strictObject({...prose,itemIds:z.array(z.uuid()).min(1).max(3)});
export type GdpvalObservation=z.infer<typeof observation>;
export interface GdpvalExtraction {
  observations:GdpvalObservation[];
  model:{id:string;model:string;provider:string;revision:string|null};
  extractor:AgentPin;
}
const citation=z.strictObject({item:z.int().min(1).max(6),anchor:z.string().trim().min(5).max(42)});
const proposal=z.strictObject({...prose,citations:z.array(citation).min(1).max(3)});
const proposals=z.strictObject({observations:z.array(proposal).max(3)});
const outputSchema=z.toJSONSchema(proposals);
const focus=z.strictObject({items:z.array(z.int().min(1).max(6)).max(4)});
const replyEnvelope=z.strictObject({observations:z.array(z.unknown()).max(3)});
const generic=new Set(tokens("that with from when this such have into every must including includes include within states specifies explains shows provides process answer response task case supplied documented criterion clearly example should before after output workflow required role other each"));
const normalized=(value:string)=>tokens(value.normalize("NFKC")).join(" ");

function containsSourcePassage(field:string,sources:string[]):boolean {
  const words=tokens(field.normalize("NFKC"));
  const phrase=" "+words.join(" ")+" ";
  // Catch an entire short criterion too. Keep ordinary shared occupational terminology usable.
  if(sources.some(source=>phrase.includes(source)))return true;
  for(let i=0;i+8<=words.length;i++){
    const passage=" "+words.slice(i,i+8).join(" ")+" ";
    if(sources.some(source=>source.includes(passage)))return true;
  }
  return false;
}

/** The same checks apply after an SME edits a proposal. Source IDs never come from free text. */
export function validateGdpvalObservation(candidate:unknown,task:GdpvalTask):GdpvalObservation {
  const parsed=observation.safeParse(candidate);
  if(!parsed.success)throw Error("Provide a practice, its applicable situation, an observable check and one to three source criteria.");
  const result=parsed.data;
  const criteria=result.itemIds.map(id=>task.rubric.find(item=>item.id===id)?.criterion);
  if(new Set(result.itemIds).size!==result.itemIds.length||criteria.some(item=>item===undefined))
    throw Error("Choose distinct criteria from this published task.");
  const fields=[result.principle,result.appliesWhen,result.evidence];
  const sources=[task.prompt,...task.rubric.map(item=>item.criterion)].map(value=>" "+normalized(value)+" ");
  if(fields.some(field=>!publicAgentMetadata(field)||unsafeReasoningText(field)||/https?:\/\/|\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i.test(field)))
    throw Error("Use plain occupational guidance without links, credentials or source identifiers.");
  if(fields.some(field=>containsSourcePassage(field,sources)))
    throw Error("Describe a reusable practice in new wording. The published request and criteria are available separately for review.");
  if(new Set(fields.map(normalized)).size!==fields.length)
    throw Error("Describe the practice, the situation and the observable evidence separately.");
  // A vocabulary link rejects plainly unrelated suggestions; semantic support still needs SME review.
  const body=new Set(tokens(fields.join(" ")));
  for(const criterion of criteria){
    if(!criterion||!tokens(criterion).some(word=>word.length>3&&!generic.has(word)&&body.has(word)))
      throw Error("Use specific occupational vocabulary from each cited criterion to explain how the evidence supports the practice.");
  }
  // An example option in the assignment is not a human requirement to prescribe it on future jobs.
  const singular=(word:string)=>word.length>4?word.replace(/s$/,""):word;
  const occupationalTerms=[task.occupation,...task.rubric.map(item=>item.criterion)].join(" ");
  const supported=new Set(tokens(occupationalTerms).map(singular));
  const suggested=new Set([...body].map(singular));
  for(const list of task.prompt.matchAll(/\((?:e\.g\.\s*,?|for example,?)\s*([^()]{1,400})\)/gi)){
    if(tokens(list[1]).some(word=>word.length>3&&!generic.has(word)&&!supported.has(singular(word))&&suggested.has(singular(word))))
      throw Error("Use the cited evidence to explain how to choose. An example in the assignment does not establish a method for future tasks.");
  }
  return result;
}

export async function extractGdpvalKnowledge(task:GdpvalTask,model:LocalCandidate,adapters:RuntimeAdapters,signal:AbortSignal,traces?:import("./platform-traces.cjs").PlatformTraces):Promise<GdpvalExtraction> {
  signal.throwIfAborted();
  if(!model.loaded||model.loadIssue||(model.provider!=="lmstudio"&&model.provider!=="ollama"))
    throw Error("Load a local chat model in LM Studio or Ollama before extracting professional guidance.");
  if(!task.prompt.trim()||task.prompt.length>12000||!task.rubric.length||task.rubric.length>6||
      task.rubric.some(item=>!item.criterion.trim()||item.criterion.length>4000)||task.referenceFiles.length)
    throw Error("Load the verified text task and its published criteria before extracting professional guidance.");
  const agent=loadAgent(gdpvalKnowledgeExtractorId);
  const payload={occupation:task.occupation,sector:task.sector,professionalRequest:task.prompt,
    criteria:task.rubric.map(({criterion},i)=>({item:i+1,criterion}))};
  const route=new PlanningRoute(adapters,model,{platformTraces:traces},signal,()=>{},randomUUID()).forOccupationalModel(undefined,{id:agent.id,version:String(agent.version),hash:agent.hash,occupation:task.occupation});
  const extract=async()=>{
    // Do not pass a generated summary to the author. Its only cross-stage inputs are verified source selectors.
    const selected=await route.ask("GDPval occupational source selection",agent.instructions,payload,z.toJSONSchema(focus),100,raw=>{
      const {items}=focus.parse(raw);
      if(new Set(items).size!==items.length||items.some(item=>item>task.rubric.length))
        throw Error("Select distinct item numbers from the supplied human criteria.");
      return new Set(items);
    });
    if(!selected.size)return [];
    const selectedCriteria=payload.criteria.filter(row=>selected.has(row.item));
    return route.ask("GDPval occupational guidance",agent.instructions,{occupation:task.occupation,sector:task.sector,selectedCriteria},outputSchema,900,raw=>{
      const suggestions=replyEnvelope.parse(raw).observations;
      const rows:GdpvalObservation[]=[];
      let issue:unknown;
      for(const suggestion of suggestions){
        try{
          const {principle,appliesWhen,evidence,citations}=proposal.parse(suggestion);
          // A model can cite the same criterion twice. Require at least one verified phrase for EACH distinct item.
          const itemIds=[...new Set(citations.map(c=>c.item))].map(item=>{
            const source=task.rubric[item-1];
            if(!selected.has(item)||!source||!citations.some(c=>c.item===item&&tokens(c.anchor).length>=2&&
              (" "+normalized(source.criterion)+" ").includes(" "+normalized(c.anchor)+" ")))
              throw Error("Choose an exact two-to-four-word phrase from the cited selected criterion as its anchor.");
            return source.id;
          });
          const row=validateGdpvalObservation({principle,appliesWhen,evidence,itemIds},task);
          if(!rows.some(other=>normalized(other.principle)===normalized(row.principle)))rows.push(row);
        }catch(error){issue=error;}
      }
      if(suggestions.length&&!rows.length)throw issue ?? Error("Each practice needs verifiable source evidence.");
      return rows;
    });
  };
  const observations=await extract().catch((error:unknown)=>{
    if(signal.aborted)throw signal.reason;
    // The common planner also supports hosted fallback. This operation deliberately offers local recovery only.
    if(error instanceof Error&&error.name==="AbortError")throw error;
    if(error instanceof PlanningValidationFailure)
      throw Error("The local model replied but did not produce verifiable occupational guidance from the selected criteria. Try another loaded local chat model. No proposal was saved.");
    throw Error("The occupational extractor could not finish its local model request. Check the runtime, then retry. No proposal was saved.");
  });
  return {observations,extractor:agentPin(agent),model:{id:model.id,model:model.model,provider:model.provider,revision:route.designer?.revision??model.revision??null}};
}
