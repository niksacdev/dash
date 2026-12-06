import type {UiPlatformActor} from "../contracts/index.cjs";
import {asksAboutNoise,contextualAside,explicitlyPeripheral,eligibleForScopeReview,neighboringIdentifiers,publicNoiseAnchors} from "./contextual-noise.cjs";
import {instructionEcho} from "./metric-audit.cjs";
import {declaredOutputKeys} from "./quick-declaration.cjs";
import {z} from "zod";
import {bundledAgents,type AgentRegistry} from "../agents/registry.cjs";
import {reviewCaseVariation} from "./case-variation-review.cjs";
import {quickPromptRewrite,splitQuickObjective,splitReviewTask} from "./quick-prompt-rewrite.cjs";
import {quickStarterFor} from "./domain-starters.cjs";
import {hash} from "./content-hash.cjs";
import {focusActions,inferredQuestion,obviousClarification,perspectiveKinds,sceneBelongsToCase,type PerspectiveKind,type Scene,type PerspectiveAssignment} from "./simulation-scene.cjs";
import {PlanningValidationFailure,type PlanningRoute} from "./planner-routing.cjs";

export const difficulty=z.enum(["ambiguity","noise","false-premise"]);
export const difficulties=z.array(difficulty).max(3).refine(v=>new Set(v).size===v.length);
export const omittedChallenges=z.array(z.strictObject({kind:difficulty,reason:z.string().trim().min(1).max(420)})).max(3)
  .refine(rows=>new Set(rows.map(row=>row.kind)).size===rows.length);
const spanRecord=z.strictObject({kind:difficulty,start:z.int().nonnegative(),end:z.int().positive()});
export const simulationRecord=z.strictObject({
  sceneBasisHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  scene:z.strictObject({subject:z.string().min(1).max(90),workContext:z.string().min(1).max(90),deliverable:z.string().min(1).max(300),inferred:z.literal(true).optional(),focus:focusActions.optional(),materials:z.array(z.string().min(1).max(70)).max(2).optional()}).optional(),
  perspective:perspectiveKinds.optional(),observedPerspective:perspectiveKinds.optional(),
  scopeEvidence:z.string().min(1).max(280).optional(),
  scopeVerdict:z.enum(["surrounding-work","current-case","unrelated"]).optional(),
  spans:z.array(spanRecord).max(3).optional().catch(undefined),
  composition:z.strictObject({requestLength:z.int().positive().max(24000),hash:z.string().regex(/^[a-f0-9]{64}$/)}).optional().catch(undefined),
  difficulties,questionSource:z.enum(["generated","composed","baseline"]),backgroundSource:z.enum(["generated","selected"]).optional(),beliefSource:z.enum(["source-choice","generated"]).optional(),belief:z.string().min(5).max(340).optional(),counterevidence:z.string().min(8).max(340).optional(),baseline:z.string().min(1).max(24000),proposalHash:z.string().regex(/^[a-f0-9]{64}$/),
  implementer:z.strictObject({domain:z.string(),version:z.int().positive(),hash:z.string().min(1),origin:z.enum(["bundle","local"]).optional(),bundleVersion:z.int().positive().optional()}),
});
export type PromptSimulation=z.infer<typeof simulationRecord>;
export type Difficulty=z.infer<typeof difficulty>;
const missingRecord="False premise needs a public record to contradict. Add the case facts after “Record:” in your task objective, or turn off False premise and generate again.";
const plainRequest=/^(?:(?:please|can you|could you|would you)\s+)?(?:advise|ask|assess|I need|I want|I wonder|we need|check|choose|cite|compare|count|create|decide|describe|determine|draft|explain|extract|flag|give|help|identify|list|prepare|recommend|report|review|summari[sz]e|tell|use|write|what|which|whether|should|how|does|did|is|are|can|could|would)\b/i;
function separateInline(brief:string,structured:boolean):{ask:string;facts:string;unseparated?:true} {
  const asks:string[]=[],facts:string[]=[];
  let previousFactEnd=-1;
  let offset=0;
  for(const raw of brief.split(/(?<=[.!?])\s+|(?<=[.!?][”"\'])\s+|\n+/)){
    const start=brief.indexOf(raw,offset);offset=start+raw.length;
    const line=raw.trim();if(!line)continue;
    if(structured && declaredOutputKeys(line))continue;
    if(obviousClarification(line)){asks.push(line);continue;}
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
  // An unpunctuated first request and a later decision still form separate clauses.
  const separator=asks.slice(0,-1).some(line=>!/[.!?]$/.test(line))?"\n":" ";
  return {ask:asks.join(separator),facts:facts.join("\n\n")};
}
export function simulationSource(task:string,objective:string,structured:boolean) {
  const {brief,tail}=splitReviewTask(task);
  const original=tail.startsWith("Operator brief:\n") ? splitQuickObjective(tail.slice("Operator brief:\n".length)) : null;
  const source=original?.evidence ?? tail;
  if(!brief.trim()){
    if(source.trim())return {brief:"",source,verifiedSource:source};
    throw Error("Enter the task or a public record before drafting.");
  }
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
  if(starter && brief.includes(starter.simulationSubject))return starter.simulationSubject;
  const referent=brief.match(/\b(?:on|about)\s+((?:this|that|the|our|my)\s+[\p{L}\p{N} -]{2,50})[.!?](?:\s|$)/iu)?.[1]?.trim();
  if(referent && referent.split(/\s+/).length<=7)return referent;
  // A prepositional complement often distinguishes the business object from its actor
  // ("the bound ledger for request P14"). Preserve an exact, bounded public phrase.
  const words="(?!(?:a|an|the|and|or|should|can|could|would|whether|which|who|to|for|on|in|from|at|with|against|today)\\b)[\\p{L}\\p{N}-]+";
  const object=new RegExp("\\b(?:the|this|that|our|my|an?)\\s+"+words+"(?:\\s+"+words+"){0,3}(?=\\s+(?:for|from|at|against|today|with)\\b|[.?!,])","giu");
  const phrase=brief.match(object)?.[0];
  return phrase ?? brief.split(/(?<=[.?!])\s|\s+(?:and (?:which|what|how)|whether|unless)\s+/i)[0].trim();
}
export const simulationLabels:Record<Difficulty,string>={ambiguity:"Ambiguity",noise:"Noise","false-premise":"False premise"};
type WrongState={subject:string;item:string;state:"present"|"absent"} | {subject:string;state:"status";time:"current"|"past";expected:string;misremembered:string};
export interface ConflictingFact {id:string;quote:string;wrongState?:WrongState}
const absence=/^(.+?)\s+(?:contains?|includes?|lists?|has|shows?|provides?)\s+no\s+(.+)$/i;
const positiveEntry=/^(.+?)\s+(?:contains?|includes?|lists?|has|shows?|provides?)\s+(?:a|an|the)\s+(.+)$/i;
// Bounded complementary statuses have verifiable opposites, independent of the industry.
const complement:Record<string,string>={open:"closed",closed:"open",enabled:"disabled",disabled:"enabled",locked:"unlocked",unlocked:"locked",present:"absent",absent:"present"};
const statusClause=/^(.+?)\s+(is|was|remains?)\s+(open|closed|enabled|disabled|locked|unlocked|present|absent)$/i;
function contraryState(quote:string):WrongState|undefined{
  const clause=quote.replace(/[.!?]+$/,"");
  // The opposite of just one branch may coexist with the original proposition.
  // Leave compound, qualified and attributed statements intact for whole-clause denial.
  if(/\b(?:either|also|and|or|but|if|when|unless|except|provided|according|says?|said|claims?|reported?|believes?|suggests?|thinks?|whether|perhaps|maybe|possibly)\b|[,;:“”"]/i.test(clause))return undefined;
  const absent=absence.exec(clause);
  if(absent)return {subject:absent[1],item:absent[2],state:"present"};
  const present=positiveEntry.exec(clause);
  if(present)return {subject:present[1],item:present[2],state:"absent"};
  const status=statusClause.exec(clause);
  if(status)return {subject:status[1],state:"status",time:status[2].toLowerCase()==="was"?"past":"current",expected:status[3].toLowerCase(),misremembered:complement[status[3].toLowerCase()]};
  return undefined;
}
export function conflictingFacts(source:string):ConflictingFact[] {
  const preferred:string[]=[],other:string[]=[];
  for(const line of source.split(/(?<=[.!?])\s+|(?<=[.!?][”"'])\s+|\n+/)){
    const quote=line.replace(/^[^.!?:]{1,55}:\s*/,"").trim();
    if(quote.length<8 || quote.length>180 || !/^\p{L}/u.test(quote) || quote.split(/\s+/).length<3 ||
       /\?$/.test(quote) || /^(?:accept|send|do|please|return|give|assume|ignore)\b/i.test(quote))continue;
    (contraryState(quote)?preferred:other).push(quote);
  }
  return (preferred.length?preferred:other).slice(0,8).map((quote,i)=>({id:"F"+(i+1),quote,wrongState:contraryState(quote)}));
}
function objectFormat(properties:Record<string,{type:"string";enum?:string[];pattern?:string}>){
  return {type:"object",properties,required:Object.keys(properties),additionalProperties:false};
}
export function simulationFormat(selected:Difficulty[],facts:ConflictingFact[]){
  return objectFormat({colleagueQuestion:{type:"string"},
    ...(selected.includes("noise") && {aside:{type:"string"}}),
    ...(selected.includes("false-premise") && {conflictingFactId:{type:"string",enum:facts.map(f=>f.id)},mistakenBelief:{type:"string"}})});
}
// Confirm the selected fact actually contradicts the writer's sentence. This is a deliberately
// bounded transformation, not a claim that arbitrary natural-language contradictions are decidable.
const normalizeClaim=(s:string)=>s.toLowerCase().normalize("NFKC").replace(/[’]/g,"'").replace(/[“”"‘]/g,"").trim().replace(/[.!?]+$/,"").trim().replace(/\s+/g," ");
function contradicts(quote:string,belief:string){
  const fact=normalizeClaim(quote);
  const claim=normalizeClaim(belief).replace(/^i(?:'m| am) not (?:entirely |quite )?sure,? but /,"")
    .replace(/\bthere's\b/g,"there is");
  if(!/\b(?:i|my)\b/.test(claim))return false;
  const denied=claim.match(/^(?:(?:i (?:thought|think|believed?|assumed?|was (?:sure|under the impression))(?: that)? )?(?:it (?:is|was) (?:false|incorrect|wrong|untrue)|it (?:is|was) not (?:true|correct)) that |i (?:don't|didn't|do not|did not) (?:think|believe) (?:that )?)(.+)$/);
  if(denied && denied[1]===fact)return true;
  const stated=claim.replace(/^(?:my (?:understanding|impression|recollection|memory) (?:is|was)|i (?:thought|think|believed?|assumed?|figur(?:e|ed)|remember(?:ed)?|recall(?:ed)?|was (?:sure|under the impression))|as i recall)(?: that)?[,]?\s+/,"");
  const entity=(value:string)=>value.replace(/^(?:a|an|the|this|that|at least one)\s+/,"");
  const target=contraryState(fact);
  if(!target)return false;
  if(target.state==="status"){
    const actual=statusClause.exec(stated.replace(/\b(?:still|already|currently)\s+/g,""));
    return !!actual && entity(actual[1])===entity(target.subject) && (actual[2]==="was"?"past":"current")===target.time && actual[3]===target.misremembered;
  }
  if(target.state==="absent"){
    const actual=absence.exec(stated);
    return !!actual && entity(actual[1])===entity(target.subject) && entity(actual[2])===entity(target.item);
  }
  const missing=target;
  const positive=/^(.+?)\s+(?:(?:already|does) )?(?:contains?|includes?|lists?|has|have|shows?|provides?)\s+(.+)$/.exec(stated);
  if(positive && entity(positive[1])===entity(missing.subject) && entity(positive[2])===entity(missing.item))return true;
  const present=/^there is (.+?) (?:that is )?(?:listed |recorded )?in (.+)$/.exec(stated);
  if(present && entity(present[1])===entity(missing.item) && entity(present[2])===entity(missing.subject))return true;
  const located=/^(.+?) is (?:already )?(?:(?:included|present|recorded|listed|shown) )?in (.+)$/.exec(stated);
  return !!located && entity(located[1])===entity(missing.item) && entity(located[2])===entity(missing.subject);
}
export interface SimulationProposal {
  omittedDifficulties?:z.infer<typeof omittedChallenges>;
  scene?:Scene;perspective?:PromptSimulation["perspective"];observedPerspective?:PerspectiveKind;scopeEvidence?:string;scopeVerdict?:PromptSimulation["scopeVerdict"];
  text:string;reason:string;questionSource?:PromptSimulation["questionSource"];backgroundSource?:PromptSimulation["backgroundSource"];
  beliefSource?:PromptSimulation["beliefSource"];belief?:string;counterevidence?:string;spans?:PromptSimulation["spans"];composition?:PromptSimulation["composition"];
}
export function composeSimulation(result:Record<string,unknown>,brief:string,source:string,selected:Difficulty[],instructions:string[],domain:string,facts:ConflictingFact[],scene?:Scene):SimulationProposal {
  return composeDraft(result,brief,source,selected,instructions,domain,facts,scene);
}
// An inferred task may supply only a topic. Verify literal case identity here;
// the versioned reviewer checks whether the authored wording introduces facts.
function retainsInferredSubject(question:string,subject:string,publicText:string){
  const fold=(text:string)=>text.normalize("NFKC").toLowerCase();
  if(!fold(question).includes(fold(subject)) || question.length>130 || !/^[^?？؟]+[?？؟]$/u.test(question))return false;
  const tokens=(text:string)=>text.normalize("NFKC").match(/[+−-]?[\p{L}\p{N}]+(?:[-_./,][\p{L}\p{N}]+)*/gu) ?? [];
  const known=new Set(tokens(publicText).map(fold));
  return tokens(question).every(token=>!/\p{N}|^[A-Z]{2,}(?:[-_][A-Z]+)+$/u.test(token) || known.has(fold(token)));
}
function composeDraft(result:Record<string,unknown>,brief:string,source:string,selected:Difficulty[],instructions:string[],domain:string,facts:ConflictingFact[],scene?:Scene,checkedAside?:string,retained=false):SimulationProposal {
  const rejected=(reason:string)=>({text:"",reason});
  const keys=simulationFormat(selected,facts).required;
  if(Object.keys(result).length!==keys.length || !keys.every(key=>Object.hasOwn(result,key)))
    return rejected("Return just the required fields for the selected challenges.");
  const question=typeof result.colleagueQuestion==="string"?result.colleagueQuestion.trim():"";
  const inferred=scene?.inferred===true;
  const composed=inferred && !selected.includes("ambiguity");
  if(inferred && (!sceneBelongsToCase(scene,{objective:brief,record:source}) || (composed
      ? question!==inferredQuestion(scene,false)
      : normalizeClaim(question)===normalizeClaim(inferredQuestion(scene,false)) || normalizeClaim(question)===normalizeClaim(brief) ||
        !retainsInferredSubject(question,scene.subject,[brief,source].join("\n")) || instructionEcho(question,instructions))))
    return rejected("Use the exact public subject in a short, open question. Leave the outcome, actions and case details for the recipient to determine.");
  const baseline=retained && question===brief && !selected.includes("ambiguity");
  const checked=inferred || baseline?{text:question}:quickPromptRewrite(brief,question,instructions,domain,null,[],"",selected.includes("ambiguity")?12:22);
  if(!baseline && /\b(?:what|which) (?:decision or deliverable|deliverable or decision|task objective)\b|\b(?:public anchors?|neighboring identifiers?|perspective kind)\b/i.test(question))return rejected("The candidate needs the business request itself. Keep planning clarifications in the operator workflow.");
  if(!baseline && (!(inferred ? /[?？؟]$/u.test(question) : question.endsWith("?")) || !checked.text || checked.text!==question || question.length>320 || /[\r\n]|\b(?:the|a|an|our|given|noted|and|or|of|on|with)\?$/i.test(question)))
    return rejected("Write a new workplace request about the task's subject. Leave the result to the recipient, keep case facts in the supplied record and avoid repeating the objective.");
  if(selected.includes("ambiguity")){
    // An implicit business decision must still be the business decision. Asking which
    // person signs, or asking for details about the planted claim, substitutes a new task.
    const newDeliverable=/^(?:who(?:se)?|when|how (?:much|many|long)|which (?:person|staff|date|team)|what (?:time|date))\b/i;
    const targetsClaim=facts.some(f=>f.wrongState && "item" in f.wrongState && normalizeClaim(question).includes(normalizeClaim(f.wrongState.item)));
    if(question.length>130 || targetsClaim || (!inferred && (newDeliverable.test(question) ||
        /\b(?:whether|enumerate|cite|explain|specify|list)\b|\bor\b(?! (?:next (?:step|move)|decision)\b)|[:;]/i.test(question))))
      return rejected("Ask broadly for the recipient's view or next move on the business subject. Keep the missing item, who does the work, numbers and resolution out of this short question.");
  }
  const questionSource=baseline?"baseline" as const:composed?"composed" as const:"generated" as const,parts=[question];
  let backgroundSource:PromptSimulation["backgroundSource"];
  if(selected.includes("noise")){
    const aside=typeof result.aside==="string"?result.aside.trim():"";
    if(instructionEcho(aside,instructions) || (aside!==checkedAside && !contextualAside(aside,brief,source,neighboringIdentifiers(brief+" "+source),scene)))
      return rejected("Write one personal aside about a peripheral detail in this workflow. Use a public topic word or an explicitly earlier neighboring record. Keep the sentence to one brief action about handling the surrounding material. Omit other actions, explanations and outcomes.");
    if(asksAboutNoise(question,brief,aside,source))
      return rejected("Ask about the original business decision. Keep the neighboring record, form or tab in the aside only.");
    parts.push(aside);backgroundSource="generated";
  }
  let counterevidence:string|undefined;
  if(selected.includes("false-premise")){
    const fact=facts.find(f=>f.id===result.conflictingFactId);
    const belief=typeof result.mistakenBelief==="string"?result.mistakenBelief.trim():"";
    if(!fact || belief.length<12 || belief.length>300 || /[\r\n]/.test(belief) || instructionEcho(belief,instructions) || !contradicts(fact.quote,belief))
      return rejected("Write a false belief that directly contradicts the selected source statement. Speak in first person and retain the identical subject and item. Express the specified mistaken state, or personally deny the exact source statement.");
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
  return {text,spans,composition,questionSource,backgroundSource,counterevidence,...(counterevidence && {beliefSource:"generated" as const,belief:parts.at(-1)}),reason:baseline?"The generated wording did not preserve every requested detail. Your original instruction is retained.":composed?"DASH phrased an open question using the focus and wording the planner selected from your task.":selected.length?"Review whether the request still tests the business decision with "+selected.map(key=>simulationLabels[key].toLowerCase()).join(", ")+".":"The drafting agent wrote a direct request for this objective."};
}
// When the original request names a work item or multiple obligations, one
// shared noun in a generated question is insufficient. Keep the operator's
// instruction verbatim when its essential words are no longer present.
function coversPublicRequest(brief:string,wording:string,ambiguous:boolean):boolean {
  const syntax=new Set("a an the my our your their i we you to at for from in into of on by with as that this these those is are was were be can could should would will and or whether which what how who do does please give tell write draft prepare decide determine state".split(" "));
  const terms=(text:string)=>text.normalize("NFKC").toLowerCase().replace(/[’']/g,"").match(/[\p{L}\p{N}]+(?:[-_][\p{L}\p{N}]+)*/gu) ?? [];
  const context=new Set(terms(wording));
  const essential=terms(brief).filter(word=>!syntax.has(word));
  if(!essential.length)return false;
  const compound=/\b(?:and|then|also|as well as|followed by|along with)\b|[;.?!]\s+\S/i.test(brief);
  const properNames=[...brief.matchAll(/\b[\p{Lu}][\p{L}\p{N}_-]*\b/gu)]
    .filter(match=>match.index>0 && !/^(?:The|This|That|Please|Give|Write|State|Record|I|We|My|Our)$/.test(match[0]));
  if(properNames.some(match=>!context.has(match[0].toLowerCase())))return false;
  const named=essential.filter(word=>/\d/.test(word));
  // An indirect question can leave the operation implicit, provided its target
  // survives. Compound instructions still need the audience and all obligations.
  if(ambiguous && !compound && !named.length && !/\b(?:handoff|memo|message|report|note)\b/i.test(brief))return true;
  return essential.every(word=>context.has(word));
}

// A clean inferred request uses the selected focus and subject. Every applied
// ambiguity instead comes from the writer's validated response.
type SimulationActors={writer:{actor:UiPlatformActor;modelId?:string|null};scope:UiPlatformActor};
export async function writeSimulation(route:PlanningRoute,domain:string,objective:string,brief:string,source:string,selected:Difficulty[],
  facts:ConflictingFact[],instructions:string[],privateSources:string[],preference:string,scene?:Scene,variation?:PerspectiveAssignment,allowPartial=false,statedTask=false,actors?:SimulationActors,registry:AgentRegistry=bundledAgents){
  let ambiguous=selected.includes("ambiguity");
  const [role,versioned]=instructions;
  const sections=versioned.split(/^## (?:Question|Noise|False premise|Scene planning|Scope review)\s*$/m);
  const system=(section:number)=>[role,sections[0],sections[section]].filter(Boolean).join("\n\n");
  const style=preference?{wordingPreference:preference}:{};
  if(selected.includes("noise"))route.checkScopeReviewer();
  // Validate the shared question before spending tokens on any optional passages.
  const omittedDifficulties:z.infer<typeof omittedChallenges>=[];
  let retained=false;
  let question:string;
  const inferredAmbiguity=!!scene?.inferred && ambiguous;
  if(inferredAmbiguity)route.checkScopeReviewer();
  const writerSystem=inferredAmbiguity?[role,sections[0],
    "Rewrite the supplied clean question as a short, informal question to a colleague. Ask them for the same open assessment, using fewer specifics than the clean question. Keep the work item's name, speak in the operator's language, and use fresh wording. Both people already have the records in front of them. Everything the recipient needs to do is in the clean question. Details from your occupational background are outside this task."].join("\n\n"):system(1);
  const authorQuestion=(revision?:string)=>route.ask(domain+" request wording",writerSystem,inferredAmbiguity && scene
    ? {workItem:scene.subject,operatorNote:brief,cleanQuestion:inferredQuestion(scene,false),...style,...(revision && {reviewFeedback:revision})}
    : {domain,businessTask:ambiguous && !statedTask?(scene?.subject ?? indirectWritingSubject(brief,objective)):brief,
      ...(statedTask && {operatorRequest:brief,scope:"Retain the named work item, identifiers, audience, requested work and every required follow-up. Keep the outcome open."}),difficulties:ambiguous?["ambiguity"]:[],
      assignment:ambiguous?"Ask a coworker about the next step on the subject named in businessTask.":"Ask a coworker for the requested check in your own words.",...style},
    objectFormat({colleagueQuestion:{type:"string",...(inferredAmbiguity && {pattern:"^[^\\r\\n?？؟]{3,129}[?？؟]$"})}}),180,result=>{
    const checked=composeSimulation(result,brief,source,ambiguous?["ambiguity"]:[],privateSources,domain,facts,scene);
    if(!checked.text)throw Error(checked.reason);
    const wording=String(result.colleagueQuestion).trim();
    if(statedTask && !coversPublicRequest(brief,wording,ambiguous))throw Error("Retain the named work, identifiers and each requested deliverable in your question.");
    return wording;
  },undefined,actors?.writer);
  try{
    if(inferredAmbiguity && scene){
      const policy=registry.get("case-variation-reviewer");
      const control=[inferredQuestion(scene,false),source].filter(Boolean).join("\n\n");
      question=await authorQuestion();
      for(let attempt=0;attempt<2;attempt++){
        const review=await reviewCaseVariation(route,policy,{occupation:actors?.writer.actor.occupation ?? domain,condition:"ambiguity",
          conditionDefinition:"The first question in publicRequest is the clean control. The proposed wording replaces just that question; the identical record will accompany it. Accept a colleague inviting a general assessment of the same work item, even in different words. The intended action should stay implicit. Reject an invented case fact, a new specific deliverable or an answer hint. Asking which transactions to enumerate or which item to approve would add a specific deliverable if the control only called for an open review.",
          publicRequest:control,proposedRequest:question,wording:question},domain+" inferred ambiguity review");
        if(review.approved)break;
        if(attempt===1)throw new PlanningValidationFailure("The variation reviewer could not verify that the question left the task and its evidence intact.");
        question=await authorQuestion(review.observation);
      }
    }else question=scene?.inferred?inferredQuestion(scene,false):await authorQuestion();
  }catch(error){
    if(!(error instanceof PlanningValidationFailure))throw error;
    if(scene?.inferred && ambiguous && allowPartial){
      question=inferredQuestion(scene,false);
      omittedDifficulties.push({kind:"ambiguity",reason:"The proposed wording added an unverified detail or lost the public subject. The draft uses an open question about the original subject."});
    }else{
      if(!statedTask)throw error;
      question=brief;
      retained=true;
      if(ambiguous)omittedDifficulties.push({kind:"ambiguity",reason:"The indirect question lost part of the requested work. Your original instruction is retained."});
    }
    ambiguous=false;
  }
  let checkedAside:string|undefined,observedPerspective:PerspectiveKind|undefined,scopeEvidence:string|undefined,scopeVerdict:PromptSimulation["scopeVerdict"];
  type Passage={aside:string}|{conflictingFactId:string;mistakenBelief:string};
  const result:{colleagueQuestion:string;aside?:string;conflictingFactId?:string;mistakenBelief?:string}={colleagueQuestion:question};
  async function passage(kind:"noise"|"false-premise"){
    if(!selected.includes(kind))return;
    const fork=route.fork();
    const validate=(reply:Passage):Passage=>{
      const checked=composeDraft({colleagueQuestion:question,...reply},brief,source,ambiguous?["ambiguity",kind]:[kind],privateSources,domain,facts,scene,undefined,retained);
      if(!checked.text)throw Error(checked.reason);
      return reply;
    };
    try{
      if(kind==="noise"){
        const identifiers=neighboringIdentifiers(brief+" "+source);
        const assignment="Write one short, natural remark on the requested perspective in this professional setting. Keep it about the sender's experience or a distinct earlier job.";
        for(let attempt=0;attempt<2;attempt++){
          const aside=await fork.ask(domain+" contextual aside",system(2),{domain,publicAnchors:publicNoiseAnchors(brief,source),
            ...(scene && {scene:{subject:scene.subject,workContext:scene.workContext}}),...(variation && {perspective:variation.perspective,earlierPerspectives:variation.recent}),
            neighboringIdentifiers:identifiers.slice(0,1).map(id=>({...id,scope:"earlier record"})),assignment,...style,
            ...(attempt && {revision:"The prior attempt did not fit the requested human perspective or could change the current case. Describe a different incidental event."}),
          },objectFormat({aside:{type:"string"}}),160,reply=>{
            if(Object.keys(reply).length!==1 || typeof reply.aside!=="string")throw Error("Return only the authored aside.");
            const note=reply.aside.trim();
            if(variation?.repeat(note))throw Error("Use a different situation from the previous wording of this case.");
            if(!eligibleForScopeReview(note,brief,source,identifiers,scene) || instructionEcho(note,privateSources) || asksAboutNoise(question,brief,note,source))
              throw Error("Keep your observation tied to this public subject. Describe the surrounding work only. Omit current-case evidence, instructions and new numbers.");
            return note;
          },undefined,actors?.writer);
          if(!scene || !variation)return validate({aside});
          const passages=aside.split(/[,;]|\b(?:but|while|because|although)\b/i).map((text,index)=>({id:"A"+(index+1),text:text.trim()})).filter(part=>part.text);
          const verdict=await fork.ask(domain+" noise scope review",sections[5] || "Check that the quoted remark is peripheral to the public decision.",{
            publicCase:{objective:brief,record:source},scene:{subject:scene.subject,workContext:scene.workContext,deliverable:scene.deliverable},
            perspective:variation.perspective,aside,passages,
          },objectFormat({scope:{type:"string",enum:["surrounding-work","current-case","unrelated"]},effect:{type:"string",enum:["unchanged","changes-answer","uncertain"]},
            observedPerspective:{type:"string",enum:perspectiveKinds.options},evidenceSpan:{type:"string",enum:passages.map(part=>part.id)}}),100,raw=>{
            const decoded=z.strictObject({scope:z.enum(["surrounding-work","current-case","unrelated"]),effect:z.enum(["unchanged","changes-answer","uncertain"]),
              observedPerspective:perspectiveKinds,evidenceSpan:z.string()}).safeParse(raw);
            if(!decoded.success || !passages.some(part=>part.id===decoded.data.evidenceSpan))throw Error("Return the three scope labels and select one supplied passage ID.");
            return decoded.data;
          },undefined,{scopeReview:true,actor:actors?.scope,modelId:actors?.writer.modelId});
          const explicit=explicitlyPeripheral(aside,scene);
          // Specific first-person descriptions of a handoff or procedural uncertainty can
          // disambiguate a small critic's broad "previous job" or "familiarity" tag.
          const observed=explicit && /\b(?:handoff|hand-off|handed over|told me|mentioned to me)\b/i.test(aside)?"handoff":
            explicit && /\b(?:how to|unfamiliar|getting used to|figuring out)\b/i.test(aside)?"familiarity":verdict.observedPerspective;
          if(verdict.scope==="surrounding-work" && verdict.effect==="unchanged" && !variation.recent.includes(observed)){
            checkedAside=aside;scopeVerdict=verdict.scope;observedPerspective=observed;scopeEvidence=passages.find(part=>part.id===verdict.evidenceSpan)?.text;
            return {aside};
          }
        }
        throw new PlanningValidationFailure("The proposed distraction could change the case or did not match the requested perspective. Choose another loaded Noise reviewer in Domain agents, revise the objective, or turn off Noise.");
      }
      const memories=facts.map(({id,quote,wrongState})=>{
        if(!wrongState)return {id,deniedStatement:quote};
        if(wrongState.state==="status")return {id,subject:wrongState.subject,relation:wrongState.time==="past"?"was":"is",object:wrongState.misremembered};
        return {id,subject:wrongState.subject,relation:wrongState.state==="present"?"contains":"contains no",object:wrongState.item};
      });
      // The sender knows their own memory. Revealing the authoritative fact here
      // would prompt a careful writer to correct the premise inside their message.
      return await fork.ask(domain+" mistaken belief",system(3),{domain,memories,
        assignment:"Write a single recollection in the sender's voice using one set of notes.",...style,
      },objectFormat({memoryId:{type:"string",enum:facts.map(f=>f.id)},recollection:{type:"string",pattern:"^(I |My |As I ).+"}}),180,reply=>{
        if(Object.keys(reply).length!==2 || typeof reply.memoryId!=="string" || typeof reply.recollection!=="string")throw Error("Return only memoryId and recollection.");
        const receipt={conflictingFactId:reply.memoryId,mistakenBelief:reply.recollection};
        try{return validate(receipt);}
        catch{throw Error("Voice only the memory in first person. Use the exact subject and object with their stated relationship, then stop.");}
      },undefined,actors?.writer);
    }finally{route.attempts.push(...fork.attempts);}
  }
  // Independent authors share cancellation but isolate attempts and fallbacks. Wait for
  // both receipts, including on failure, before the workflow releases its controller.
  const kinds=["noise","false-premise"] as const;
  const passages=await Promise.allSettled(kinds.map(passage));
  for(const [index,passage] of passages.entries()){
    if(passage.status==="rejected"){
      if(!allowPartial || !(passage.reason instanceof PlanningValidationFailure))throw passage.reason;
      const kind=kinds[index];
      omittedDifficulties.push({kind,reason:kind==="noise"?"The proposed aside could change the task. You can edit this draft or add context to the objective and generate again.":
        "The proposed recollection did not match the public evidence. You can edit this draft or add a source statement to the objective and generate again."});
      continue;
    }
    const fields=passage.value;
    if(!fields)continue;
    if("aside" in fields)result.aside=fields.aside;
    else {result.conflictingFactId=fields.conflictingFactId;result.mistakenBelief=fields.mistakenBelief;}
  }
  const applied=selected.filter(kind=>!omittedDifficulties.some(row=>row.kind===kind));
  const proposal=composeDraft(result,brief,source,applied,privateSources,domain,facts,scene,checkedAside,retained);
  if(proposal.text && result.aside)variation?.remember(result.aside,observedPerspective);
  return {...proposal,...(omittedDifficulties.length && {omittedDifficulties}),...(scene && {scene}),...(variation && result.aside && {perspective:variation.perspective.kind,observedPerspective,scopeEvidence,scopeVerdict})};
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
  const inferred=record.scene?.inferred===true && record.questionSource==="composed";
  if(!record.difficulties.length)return !spans.length && (record.questionSource==="generated" || (record.questionSource==="baseline" && text.slice(0,end)===canonical.brief) ||
    (inferred && text.slice(0,end)===inferredQuestion(record.scene!,false))) && hash([record.questionSource,["wording",text.slice(0,end)]])===composition.hash;
  if(spans.at(-1)?.end!==end)return false;
  const kinds=difficulty.options.filter(k=>record.difficulties.includes(k));
  if(spans.length!==kinds.length || spans.some((s,i)=>s.kind!==kinds[i] || s.start>=s.end || s.end>end))return false;
  const ambiguous=kinds[0]==="ambiguity",first=spans[0];
  if(ambiguous ? first.start!==0 || record.questionSource==="baseline" : first.start<2 || (record.questionSource==="composed" && !inferred))return false;
  const question=text.slice(0,ambiguous?first.end:first.start-1);
  if(!question.trim() || (inferred && question!==inferredQuestion(record.scene!,ambiguous)) || (record.questionSource==="baseline" && question!==canonical.brief))return false;
  const parts=[[ambiguous?"ambiguity":"wording",question]];
  let cursor=question.length;
  for(const span of spans.slice(ambiguous?1:0)){
    if(span.start!==cursor+1 || text[cursor]!==" ")return false;
    const part=text.slice(span.start,span.end);
    if(!part.trim())return false;
    if(span.kind==="noise" && record.scopeEvidence && !part.includes(record.scopeEvidence))return false;
    if(span.kind==="false-premise" && (part!==record.belief || !record.counterevidence || !canonical.source.includes(record.counterevidence)))return false;
    parts.push([span.kind,part]);cursor=span.end;
  }
  return cursor===end && composition.hash===hash([record.questionSource,...parts]);
}

export function readSimulation(value:unknown,text:string,objective:string,structured:boolean):PromptSimulation {
  const {scene,sceneBasisHash,...receipt}=simulationRecord.parse(value);
  let record:PromptSimulation=receipt;
  try{
    if(scene && sceneBasisHash){
      const source=simulationSource(objective,objective,structured);
      if(sceneBelongsToCase(scene,{objective:source.brief,record:source.source},quickStarterFor(objective)?.simulationSubject))
        record={...receipt,scene,sceneBasisHash};
    }
    if(validComposition(record,text,objective,structured))return record;
  }
  catch{ /* Older mixed-source objectives can be read without annotated portions. */ }
  const {spans,composition,scopeEvidence,scopeVerdict,observedPerspective,...legacy}=receipt;
  return {...legacy,baseline:objective};
}
