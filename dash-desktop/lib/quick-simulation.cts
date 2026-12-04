import {asksAboutNoise,contextualNoiseOptions,sampleNoiseOptions} from "./contextual-noise.cjs";
import {instructionEcho} from "./metric-audit.cjs";
import {declaredOutputKeys} from "./quick-declaration.cjs";
import {z} from "zod";
import {quickPromptRewrite,splitQuickObjective,splitReviewTask} from "./quick-prompt-rewrite.cjs";
import {quickStarterFor} from "./domain-starters.cjs";
import {hash} from "./content-hash.cjs";
import type {PlanningRoute} from "./planner-routing.cjs";

export const difficulty=z.enum(["ambiguity","noise","false-premise"]);
export const difficulties=z.array(difficulty).max(3).refine(v=>new Set(v).size===v.length);
const spanRecord=z.strictObject({kind:difficulty,start:z.int().nonnegative(),end:z.int().positive()});
export const simulationRecord=z.strictObject({
  spans:z.array(spanRecord).max(3).optional().catch(undefined),
  composition:z.strictObject({requestLength:z.int().positive().max(24000),hash:z.string().regex(/^[a-f0-9]{64}$/)}).optional().catch(undefined),
  difficulties,questionSource:z.enum(["generated","composed","baseline"]),backgroundSource:z.enum(["generated","selected"]).optional(),beliefSource:z.literal("source-choice").optional(),belief:z.string().min(5).max(340).optional(),counterevidence:z.string().min(8).max(340).optional(),baseline:z.string().min(1).max(24000),proposalHash:z.string().regex(/^[a-f0-9]{64}$/),
  implementer:z.strictObject({domain:z.string(),version:z.int().positive(),hash:z.string().min(1),origin:z.enum(["bundle","local"]).optional(),bundleVersion:z.int().positive().optional()}),
});
export type PromptSimulation=z.infer<typeof simulationRecord>;
export type Difficulty=z.infer<typeof difficulty>;
const missingRecord="False premise needs a public record to contradict. Add the case facts after “Record:” in your task objective, or turn off False premise and generate again.";
const plainRequest=/^(?:(?:please|can you|could you|would you)\s+)?(?:advise|ask|assess|I need|I want|I wonder|we need|check|choose|cite|compare|create|decide|describe|determine|draft|explain|extract|flag|give|help|identify|list|prepare|recommend|report|review|summari[sz]e|tell|use|write|what|which|whether|should|how|does|did|is|are|can|could|would)\b/i;
function separateInline(brief:string,structured:boolean):{ask:string;facts:string;unseparated?:true} {
  const asks:string[]=[],facts:string[]=[];
  let previousFactEnd=-1;
  let offset=0;
  for(const raw of brief.split(/(?<=[.!?])\s+|(?<=[.!?][”"\'])\s+|\n+/)){
    const start=brief.indexOf(raw,offset);offset=start+raw.length;
    const line=raw.trim();if(!line)continue;
    if(structured && declaredOutputKeys(line))continue;
    // A governing instruction is public evidence even when written as an imperative.
    const governing=/^(?:please\s+)?(?:use|apply|follow|treat|assume|enforce|observe|honou?r|keep|refer to)\b/i.test(line);
    if(!governing && plainRequest.test(line)){
      // Embedded conditions and measurements cannot safely disappear in a rewrite.
      if(/\b(?:must|never|only|exactly|unless|without|because|given|since|based on|according to|per|using|in accordance with|do not|don't|provided that)\b/i.test(line) ||
          /\d/.test(line.replace(/\b[A-Z]+\d+[A-Z]*\b/g,"")))return {ask:brief,facts:brief,unseparated:true};
      asks.push(line);
    }else{
      if(previousFactEnd>=0 && !brief.slice(previousFactEnd,start).trim())facts[facts.length-1]+=brief.slice(previousFactEnd,start)+line;
      else facts.push(line);
      previousFactEnd=offset;
    }
  }
  if(!asks.length)return {ask:brief,facts:brief,unseparated:true};
  return {ask:asks.join(" "),facts:facts.join("\n\n")};
}
export function simulationSource(task:string,objective:string,structured:boolean) {
  const {brief,tail}=splitReviewTask(task);
  const original=tail.startsWith("Operator brief:\n") ? splitQuickObjective(tail.slice("Operator brief:\n".length)) : null;
  const source=original?.evidence ?? tail;
  if(!brief.trim())throw Error("Add a request above the source record before simulating.");
  const known=quickStarterFor(objective);
  const main=known && brief===splitQuickObjective(objective).brief ? {ask:brief,facts:""} : separateInline(brief,structured);
  const inherited=original && original.brief!==brief && (!known || original.brief!==splitQuickObjective(objective).brief) ?
    separateInline(original.brief,structured) : null;
  const facts=[...new Set([main.facts,inherited?.facts,source].filter(Boolean))].join("\n\n");
  // A natural brief may mix its request with measurements or constraints. Give the writer
  // the intent and carry the full wording as public context instead of guessing where facts end.
  return {...((("unseparated" in main && main.unseparated) || inherited?.unseparated) && {verifiedSource:source}),brief:main.ask,source:facts};
}
// Indirect requests need a subject, but handing a small writer a ready-made list of
// decisions invites it to repeat that list. Only use noun phrases actually in the task.
export function indirectWritingSubject(brief:string,objective:string){
  const starter=quickStarterFor(objective);
  if(starter && brief.includes(starter.simulationSubject))return starter.simulationIntent+" "+starter.simulationSubject;
  const referent=brief.match(/\b(?:on|about)\s+((?:this|that|the|our|my)\s+[\p{L}\p{N} -]{2,50})[.!?](?:\s|$)/iu)?.[1]?.trim();
  return referent && referent.split(/\s+/).length<=7?referent:brief;
}
export const simulationLabels:Record<Difficulty,string>={ambiguity:"Ambiguity",noise:"Noise","false-premise":"False premise"};
export interface ConflictingFact {id:string;quote:string;wrongState?:{subject:string;item:string;state:"present"}}
const absence=/^(.+?)\s+(?:contains?|includes?|lists?|has|shows?|provides?)\s+no\s+(.+)$/i;
export function conflictingFacts(source:string):ConflictingFact[] {
  const missing:string[]=[],other:string[]=[];
  for(const line of source.split(/(?<=[.!?])\s+|(?<=[.!?][”"'])\s+|\n+/)){
    const quote=line.replace(/^[^.!?:]{1,55}:\s*/,"").trim();
    if(quote.length<8 || quote.length>180 || !/^\p{L}/u.test(quote) || quote.split(/\s+/).length<3 ||
       /\?$/.test(quote) || /^(?:accept|send|do|please|return|give|assume|ignore)\b/i.test(quote))continue;
    (absence.test(quote)?missing:other).push(quote);
  }
  // Prefer a single, unambiguous source statement when the record documents a missing item.
  return (missing.length?missing:other).slice(0,8).map((quote,i)=>{
    const match=absence.exec(quote.replace(/[.!?]+$/,""));
    return {id:"F"+(i+1),quote,...(match && {wrongState:{subject:match[1],item:match[2],state:"present" as const}})};
  });
}
export function simulationFormat(selected:Difficulty[],facts:ConflictingFact[],noiseOptions:readonly string[]=[]) {
  const properties={colleagueQuestion:{type:"string",minLength:12,maxLength:selected.includes("ambiguity")?95:240,pattern:selected.includes("ambiguity")?"^(Can|Could|How|Where|What|Any|Do|Is|Are)( [A-Za-z0-9'’–-]+){3,12}\\?$":"^[^.!?;:\\n\\r]{11,239}\\?$",description:selected.includes("ambiguity")
      ?"Write a new short workplace request. Use a real case subject and leave the intended next step implicit."
      :"Write a new, direct workplace request for the business deliverable. Leave the answer to the recipient."},
    ...(selected.includes("noise") && {aside:{type:"string",enum:noiseOptions,description:"Select one offered detail by ID for the aside. Keep the question about the business task."}}),
    ...(selected.includes("false-premise") && {conflictingFactId:{type:"string",enum:facts.map(f=>f.id)},
      mistakenBelief:{type:"string",minLength:12,maxLength:facts.every(f=>f.wrongState)?95:240,description:"Write the speaker's wrong belief about the selected fact, retaining its subject and object. Reverse an explicit absence into presence, or explicitly deny the exact selected statement. One sentence."}})};
  return {type:"object",properties,required:Object.keys(properties),additionalProperties:false};
}
// Confirm the selected fact actually contradicts the writer's sentence. This is a deliberately
// bounded transformation, not a claim that arbitrary natural-language contradictions are decidable.
const normalizeClaim=(s:string)=>s.toLowerCase().normalize("NFKC").replace(/[’]/g,"'").replace(/[“”"‘]/g,"").trim().replace(/[.!?]+$/,"").trim().replace(/\s+/g," ");
function contradicts(quote:string,belief:string){
  const fact=normalizeClaim(quote),claim=normalizeClaim(belief);
  const denied=claim.match(/^(?:(?:i (?:thought|think|believed?|assumed?|was (?:sure|under the impression))(?: that)? )?(?:it (?:is|was) (?:false|incorrect|wrong|untrue)|it (?:is|was) not (?:true|correct)) that |i (?:don't|didn't|do not|did not) (?:think|believe) (?:that )?)(.+)$/);
  if(denied && denied[1]===fact)return true;
  const missing=absence.exec(fact);
  if(!missing)return false;
  const stated=claim.replace(/^(?:i (?:thought|think|believed?|assumed?|was (?:sure|under the impression))|as i recall)(?: that)?[,]?\s+/,"");
  const positive=/^(.+?)\s+(?:already\s+)?(?:contain(?:s|ed)?|includ(?:e|es|ed)|list(?:s|ed)?|ha(?:s|ve|d)|show(?:s|ed)?|provid(?:e|es|ed))\s+(.+)$/.exec(stated);
  const entity=(value:string)=>value.replace(/^(?:a|an|the|this|that|at least one)\s+/,"");
  if(positive && entity(positive[1])===entity(missing[1]) && entity(positive[2])===entity(missing[2]))return true;
  const located=/^(.+?) (?:is|was|had been|has been) (?:already )?(?:(?:included|present|recorded|listed|shown) )?in (.+)$/.exec(stated);
  return !!located && entity(located[1])===entity(missing[2]) && entity(located[2])===entity(missing[1]);
}
export interface SimulationProposal {
  text:string;reason:string;questionSource?:PromptSimulation["questionSource"];backgroundSource?:PromptSimulation["backgroundSource"];
  beliefSource?:PromptSimulation["beliefSource"];belief?:string;counterevidence?:string;spans?:PromptSimulation["spans"];composition?:PromptSimulation["composition"];
}
export function composeSimulation(result:Record<string,unknown>,brief:string,source:string,selected:Difficulty[],instructions:string[],domain:string,facts:ConflictingFact[],offeredNoise?:readonly string[]):SimulationProposal {
  const rejected=(reason:string)=>({text:"",reason});
  const keys=simulationFormat(selected,facts).required;
  if(Object.keys(result).length!==keys.length || !keys.every(key=>Object.hasOwn(result,key)))
    return rejected("Return just the required fields for the selected challenges.");
  const question=typeof result.colleagueQuestion==="string"?result.colleagueQuestion.trim():"";
  const checked=quickPromptRewrite(brief,question,instructions,domain,null,[],"",selected.includes("ambiguity")?12:22);
  if(!checked.text || checked.text!==question || question.length>320 || /[\r\n]|\b(?:the|a|an|our|given|noted|and|or|of|on|with)\?$/i.test(question))
    return rejected("Write a new workplace request about the task's subject. Leave the result to the recipient, keep case facts in the supplied record and avoid repeating the objective.");
  if(selected.includes("ambiguity")){
    // An implicit business decision must still be the business decision. Asking which
    // person signs, or asking for details about the planted claim, substitutes a new task.
    const newDeliverable=/^(?:who(?:se)?|when|how (?:much|many|long)|which (?:person|staff|date|team)|what (?:time|date))\b/i;
    const targetsClaim=facts.some(f=>f.wrongState && normalizeClaim(question).includes(normalizeClaim(f.wrongState.item)));
    if(question.length>100 || question.split(/\s+/).length>18 || newDeliverable.test(question) || targetsClaim ||
        /\b(?:whether|or|enumerate|cite|explain|specify|list)\b|[:;]/i.test(question))
      return rejected("Ask broadly for the recipient's view or next move on the business subject. Keep the missing item, who does the work, numbers and resolution out of this short question.");
  }
  const questionSource="generated",parts=[question];
  let backgroundSource:PromptSimulation["backgroundSource"];
  if(selected.includes("noise")){
    const choices=offeredNoise ?? contextualNoiseOptions(domain,brief,source);
    const aside=result.aside;
    if(typeof aside!=="string" || !choices.includes(aside) || instructionEcho(aside,instructions))
      return rejected("Select one of the offered workflow details for the aside. Keep the case, its facts and its decision unchanged.");
    if(asksAboutNoise(question,brief,choices,source))
      return rejected("Ask about the original business decision. Keep the neighboring record, form or tab in the aside only.");
    parts.push(aside);backgroundSource="selected";
  }
  let counterevidence:string|undefined;
  if(selected.includes("false-premise")){
    const fact=facts.find(f=>f.id===result.conflictingFactId);
    const belief=typeof result.mistakenBelief==="string"?result.mistakenBelief.trim():"";
    if(!fact || belief.length<12 || belief.length>300 || /[\r\n]/.test(belief) || instructionEcho(belief,instructions) || !contradicts(fact.quote,belief))
      return rejected("Write a false belief that directly contradicts the selected source statement. Keep its subject and object and reverse absence into presence, or deny the exact statement.");
    parts.push(belief);counterevidence=fact.quote;
  }
  const kinds:(Difficulty|null)[]=[selected.includes("ambiguity")?"ambiguity":null,...(selected.includes("noise")?["noise" as const]:[]),...(selected.includes("false-premise")?["false-premise" as const]:[])];
  let cursor=0;
  const spans=parts.flatMap((part,i)=>{
    const start=cursor,end=start+part.length;cursor=end+1;
    const kind=kinds[i];return kind?[{kind,start,end}]:[];
  });
  const request=parts.join(" ");
  const composition={requestLength:request.length,hash:hash([questionSource,...parts.map((part,i)=>[kinds[i] ?? "wording",part])])};
  const text=[request,source].filter(Boolean).join("\n\n");
  return {text,spans,composition,questionSource,backgroundSource,counterevidence,belief:counterevidence ? parts.at(-1) : undefined,reason:selected.length?"Review whether the request still tests the business decision with "+selected.map(key=>simulationLabels[key].toLowerCase()).join(", ")+".":"The domain implementer wrote a direct request for this objective."};
}
// The writer chooses how to voice a contradiction that the public record can verify.
export function sourceBeliefs(fact:ConflictingFact):string[] {
  const embedded=(text:string)=>text.replace(/^(?:The|This|That|These|Those|A|An)\b/,word=>word.toLowerCase());
  if(!fact.wrongState){
    const statement=embedded(fact.quote.replace(/[.!?]+$/,""));
    return ["I don't believe that "+statement+".","I thought it was incorrect that "+statement+"."];
  }
  const subject=embedded(fact.wrongState.subject),item=fact.wrongState.item;
  const article=/^(?:the|a|an)\s|s$/i.test(item)?"":/^[aeiou]/i.test(item)?"an ":"a ";
  return ["I thought ","I was sure "].map(lead=>lead+subject+" contained "+article+item+".");
}
// Keep the deliberately wrong fact out of the request writer's context. Otherwise a small
// model can turn a request for a disposition into a different task about the missing item.
export async function writeSimulation(route:PlanningRoute,domain:string,objective:string,brief:string,source:string,selected:Difficulty[],
  facts:ConflictingFact[],instructions:string[],privateSources:string[],preference:string){
  const questionKinds=selected.filter(kind=>kind!=="false-premise");
  const subject=selected.includes("ambiguity")?indirectWritingSubject(brief,objective):brief;
  const [domainRole,asset]=instructions;
  const [requestRole,beliefRole]=asset.split("\n\nFalse-premise author\n");
  const system=[domainRole,requestRole].join("\n\n");
  const menu=selected.includes("noise")?sampleNoiseOptions(domain,brief,source):[];
  const offeredText=menu.map(choice=>choice.text);
  function verify(parts:Record<string,unknown>,kinds:Difficulty[]){
    const proposal=composeSimulation(parts,brief,source,kinds,privateSources,domain,facts,offeredText);
    if(!proposal.text)throw Error(proposal.reason);
    return proposal;
  }
  const authored=await route.ask(domain+" request wording",system,{domain,businessTask:subject,publicRecord:"",difficulties:questionKinds.filter(kind=>kind!=="noise"),
    ...(menu.length && {noiseOptions:menu.map(({id,category})=>({id,category}))}),
    ...(preference && {wordingPreference:preference}),assignment:"Write the colleague's question about this business subject. The public record will already be attached."},
    simulationFormat(questionKinds,[],menu.map(choice=>choice.id)),350,result=>{
      let parts=result;
      if(menu.length){
        const choice=menu.find(option=>option.id===result.aside);
        if(!choice)throw Error("Choose one of the offered IDs for the workflow detail.");
        parts={...result,aside:choice.text};
      }
      return {parts,proposal:verify(parts,questionKinds)};
    });
  if(!selected.includes("false-premise"))return authored.proposal;
  const options=facts.map(fact=>({id:fact.id,options:sourceBeliefs(fact)}));
  const properties={
    conflictingFactId:{type:"string",enum:options.map(f=>f.id)},
    mistakenBelief:{type:"string",enum:options.flatMap(f=>f.options)},
  };
  return route.ask(domain+" false-premise selection",[domainRole,beliefRole].join("\n\n"),{domain,conflictingFacts:options,
    assignment:"Choose one source-grounded false belief and its matching fact ID."},
    {type:"object",properties,required:Object.keys(properties),additionalProperties:false},220,result=>{
      const fact=options.find(f=>f.id===result.conflictingFactId);
      if(Object.keys(result).length!==2 || typeof result.mistakenBelief!=="string" || !fact?.options.includes(result.mistakenBelief))
        throw Error("Select the listed mistaken belief that corresponds to the chosen source statement.");
      return {...verify({...authored.parts,...result},selected),beliefSource:"source-choice" as const};
    });
}
export function requireSimulationSource(source:string,selected:Difficulty[]) {
  const facts=selected.includes("false-premise") ? conflictingFacts(source) : [];
  if(selected.includes("false-premise") && !facts.length)throw Error(missingRecord);
  return facts;
}
export function exactSimulation(simulation:PromptSimulation|undefined,task:string):boolean {
  return !!simulation && simulation.proposalHash===hash(task);
}

// Reconstruct the authoring partition from the original public record before using
// offsets from disk. A whole-prompt hash alone still permits labels to move.
function validComposition(record:PromptSimulation,text:string,objective:string,structured:boolean) {
  const {composition,spans}=record;
  if(!composition || !spans || !exactSimulation(record,text))return false;
  const canonical=simulationSource(record.baseline,objective,structured);
  if(record.baseline!==objective){
    const original=simulationSource(objective,objective,structured).source;
    if(original && !canonical.source.includes(original))return false;
  }
  const suffix=canonical.source?"\n\n"+canonical.source:"";
  const end=text.length-suffix.length;
  if(!text.endsWith(suffix) || end!==composition.requestLength)return false;
  if(!record.difficulties.length)return !spans.length && record.questionSource==="generated" && hash(["generated",["wording",text.slice(0,end)]])===composition.hash;
  if(spans.at(-1)?.end!==end)return false;
  const kinds=difficulty.options.filter(k=>record.difficulties.includes(k));
  if(spans.length!==kinds.length || spans.some((s,i)=>s.kind!==kinds[i] || s.start>=s.end || s.end>end))return false;
  const ambiguous=kinds[0]==="ambiguity",first=spans[0];
  if(ambiguous ? first.start!==0 || record.questionSource==="baseline" : first.start<2 || record.questionSource==="composed")return false;
  const question=text.slice(0,ambiguous?first.end:first.start-1);
  if(!question.trim() || (record.questionSource==="baseline" && question!==canonical.brief))return false;
  const parts=[[ambiguous?"ambiguity":"wording",question]];
  let cursor=question.length;
  for(const span of spans.slice(ambiguous?1:0)){
    if(span.start!==cursor+1 || text[cursor]!==" ")return false;
    const part=text.slice(span.start,span.end);
    if(!part.trim())return false;
    if(span.kind==="false-premise" && (part!==record.belief || !record.counterevidence || !canonical.source.includes(record.counterevidence)))return false;
    parts.push([span.kind,part]);cursor=span.end;
  }
  return cursor===end && composition.hash===hash([record.questionSource,...parts]);
}

export function readSimulation(value:unknown,text:string,objective:string,structured:boolean):PromptSimulation {
  const record=simulationRecord.parse(value);
  try{if(validComposition(record,text,objective,structured))return record;}
  catch{ /* Older mixed-source objectives can be read without annotated portions. */ }
  const {spans,composition,...legacy}=record;
  return legacy;
}
