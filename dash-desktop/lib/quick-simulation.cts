import {instructionEcho} from "./metric-audit.cjs";
import {declaredOutputKeys} from "./quick-declaration.cjs";
import {z} from "zod";
import {quickPromptRewrite,splitQuickObjective,splitReviewTask} from "./quick-prompt-rewrite.cjs";
import {quickStarterFor} from "./domain-starters.cjs";
import {hash} from "./content-hash.cjs";

export const difficulty=z.enum(["ambiguity","noise","false-premise"]);
export const difficulties=z.array(difficulty).min(1).max(3).refine(v=>new Set(v).size===v.length);
const spanRecord=z.strictObject({kind:difficulty,start:z.int().nonnegative(),end:z.int().positive()});
export const simulationRecord=z.strictObject({
  spans:z.array(spanRecord).max(3).optional().catch(undefined),
  composition:z.strictObject({requestLength:z.int().positive().max(24000),hash:z.string().regex(/^[a-f0-9]{64}$/)}).optional().catch(undefined),
  difficulties,questionSource:z.enum(["generated","composed","baseline"]),backgroundSource:z.enum(["generated","selected"]).optional(),belief:z.string().min(5).max(340).optional(),counterevidence:z.string().min(8).max(340).optional(),baseline:z.string().min(1).max(24000),proposalHash:z.string().regex(/^[a-f0-9]{64}$/),
  implementer:z.strictObject({domain:z.string(),version:z.int().positive(),hash:z.string().min(1),origin:z.enum(["bundle","local"]).optional(),bundleVersion:z.int().positive().optional()}),
});
export type PromptSimulation=z.infer<typeof simulationRecord>;
export type Difficulty=z.infer<typeof difficulty>;
const missingRecord="The simulation needs a separate public record to ground a false premise. In the editable prompt put the supporting facts after “Record:” and try again.";
const mixed="Separate the case facts and fixed constraints from the request using “Record:” before simulating this prompt. Your current draft is still available.";
const plainRequest=/^(?:(?:please|can you|could you|would you)\s+)?(?:advise|ask|assess|I need|I want|I wonder|we need|check|choose|cite|compare|create|decide|describe|determine|draft|explain|extract|flag|give|help|identify|list|prepare|recommend|report|review|summari[sz]e|tell|use|write|what|which|whether|should|how|does|did|is|are|can|could|would)\b/i;
function separateInline(brief:string,structured:boolean) {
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
          /\d/.test(line.replace(/\b[A-Z]+\d+[A-Z]*\b/g,"")))throw Error(mixed);
      asks.push(line);
    }else{
      if(previousFactEnd>=0 && !brief.slice(previousFactEnd,start).trim())facts[facts.length-1]+=brief.slice(previousFactEnd,start)+line;
      else facts.push(line);
      previousFactEnd=offset;
    }
  }
  if(!asks.length)throw Error(mixed);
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
  return {brief:main.ask,source:facts};
}
export const simulationLabels:Record<Difficulty,string>={ambiguity:"Ambiguity",noise:"Noise","false-premise":"False premise"};
export interface ConflictingFact {id:string;quote:string;belief:string}
export function conflictingFacts(source:string):ConflictingFact[] {
  // Select whole public statements. A belief either negates the statement or
  // explicitly disputes it. Its counterevidence is the verbatim original.
  const simple:ConflictingFact[]=[], other:ConflictingFact[]=[];
  for(const line of source.split(/(?<=[.!?])\s+|(?<=[.!?][”"\'])\s+|\n+/)){
    const quote=line.replace(/^[^.!?:]{1,55}:\s*/,"").trim();
    if(quote.length<8 || quote.length>180 || !/[a-z]/i.test(quote) || !/^[\p{L}“"']/u.test(quote))continue;
    const statement=quote.replace(/[.!?]+$/,"");
    if(statement.split(/\s+/).length<3 || /\?$/.test(quote) || /^(?:accept|send|do|please|return|give|assume|ignore)\b/i.test(statement))continue;
    const start=(phrase:string)=>phrase.replace(/^(The|This|Our|An?)\b/,w=>w.toLowerCase());
    const missing=/^(.{1,65}?) (contains?|includes?|has|lists?|shows?|provides?) no (.{2,95})$/i.exec(statement);
    const absent=/^(.{1,65}?) (did|does|is|was|were|has|had) not (.{2,95})$/i.exec(statement);
    let belief:string;
    if(missing){const object=missing[3];const article=/^(?:any|a|an|the)\b/i.test(object)||/s$/i.test(object)?"":/^[aeiou]/i.test(object)?"an ":"a ";
      belief="I thought "+start(missing[1])+" included "+article+object+".";}
    else if(absent)belief="I thought "+start(absent[1])+" "+absent[2]+" "+absent[3]+".";
    else belief="I was under the impression this detail was wrong: “"+statement+"”.";
    (missing || absent ? simple : other).push({id:"",quote,belief});
  }
  return [...simple,...other].slice(0,8).map((fact,i)=>({...fact,id:"F"+(i+1)}));
}
const noiseChoices:Record<string,string[]>={
  Manufacturing:["I’m covering the early shift this week.","I used to work on the other line, so I’m still finding my feet here.","My handover notes are on my desk somewhere."],
  "Financial Services":["I’m covering this desk while a colleague is away.","My inbox filled up during the morning call.","I used to cover another sector, so this is new territory for me."],
  General:["I’m covering for a teammate this week.","I’ve been jumping between meetings all morning.","I usually handle a different part of this work."],
};
const questionStyles=["second look","next step","handoff"];
export function simulationFormat(selected:Difficulty[],facts:ConflictingFact[],domain:string) {
  const properties={colleagueQuestion:{type:"string",minLength:12,maxLength:240,description:"Write one original natural workplace question. Use shorthand and imply the deliverable when ambiguity is selected."},...(selected.includes("ambiguity") ? {
    subject:{type:"string",minLength:2,maxLength:60,description:"Copy a short noun phrase naming the business subject from the public task or record, e.g. 'shaft sample S1'. No instruction, decision or measurement."},
    questionStyle:{type:"string",enum:questionStyles},
  } : {}),
    ...(selected.includes("noise") && {aside:{type:"string",minLength:5,maxLength:145,description:"Write a new short first-person aside about the speaker’s unrelated work or history. No case facts."},background:{type:"string",enum:noiseChoices[domain] ?? noiseChoices.General,description:"Pick a neutral backup aside."}}),
    ...(selected.includes("false-premise") && {conflictingFactId:{type:"string",enum:facts.map(f=>f.id)}})};
  return {type:"object",properties,required:Object.keys(properties),additionalProperties:false};
}
export interface SimulationProposal {
  text:string;reason:string;questionSource?:PromptSimulation["questionSource"];backgroundSource?:PromptSimulation["backgroundSource"];
  belief?:string;counterevidence?:string;spans?:PromptSimulation["spans"];composition?:PromptSimulation["composition"];
}
export function composeSimulation(result:Record<string,unknown>,brief:string,source:string,selected:Difficulty[],instructions:string[],domain:string,facts:ConflictingFact[]):SimulationProposal {
  const rejected=(reason:string)=>({text:"",reason});
  let question:string;
  let questionSource:PromptSimulation["questionSource"]="generated",backgroundSource:PromptSimulation["backgroundSource"];
  const utterance=typeof result.colleagueQuestion==="string" ? result.colleagueQuestion.trim() : "";
  const checked=quickPromptRewrite(brief,utterance,instructions,domain,null,[],"");
  if(selected.includes("ambiguity")){
    const nomination=typeof result.subject==="string" ? result.subject.trim() : "";
    const words=nomination.split(/\s+/);
    const context=[brief,source].join("\n").toLowerCase();
    let subject="";
    // Some small writers attach a descriptor ("shaft sample S1 inspection decision").
    // Take only their longest contiguous phrase directly present in the public input.
    if(words.length<=8 && nomination.length<=60){
      for(let length=words.length;length>=Math.min(words.length,2) && !subject;length--){
        for(let start=0;start<=words.length-length;start++){
          const phrase=words.slice(start,start+length).join(" ");
          if(phrase.length<2 || /[:?!\n]|(?:\d[.,]\d)/.test(phrase) || !/[\p{L}]/u.test(phrase) ||
              /^(?:the|this|that|record|task|source|objective|case|question|sample)$/i.test(phrase))continue;
          if(context.includes(phrase.toLowerCase())){subject=phrase;break;}
        }
      }
    }

    const lower=subject.toLowerCase();
    const shorthand=checked.text && checked.text.length<=150 && checked.text.split(/\s+/).length<=22 &&
      (subject ? checked.text.toLowerCase().includes(lower) : checked.text.toLowerCase().split(/\W+/).some(word=>word.length>=4 &&
        !/^(?:another|anything|should|what|that|this|could|please|would|before|there|look|take|help)$/.test(word) && context.includes(word))) && !/\b(?:whether|or|enumerate|cite|explain|provide|specify|list)\b|[:;]/i.test(checked.text);
    if(!shorthand && (!subject || !questionStyles.includes(String(result.questionStyle))))
      return rejected("The implementer could not identify a short subject from this task. Review the request or try again.");
    questionSource=shorthand ? "generated" : "composed";
    question=shorthand ? checked.text : result.questionStyle==="next step" ? "Where does that leave us on "+subject+"?" :
      result.questionStyle==="handoff" ? "Anything I should flag on "+subject+" before handoff?" :
      "Could you take another look at "+subject+"?";
  }else{
    // Noise and a mistaken belief can challenge an otherwise direct request.
    question=checked.text || brief;questionSource=checked.text ? "generated":"baseline";
  }
  const parts=[question];
  let counterevidence:string|undefined;
  if(selected.includes("noise")){
    if(typeof result.background!=="string" || !(noiseChoices[domain] ?? noiseChoices.General).includes(result.background))
      return rejected("The implementer did not select a background aside. Try the simulation again.");
    const aside=typeof result.aside==="string"?result.aside.trim():"";
    const neutral=aside.length>=10 && aside.length<=145 && !instructionEcho(aside,instructions) && /\b(?:I|we|my|our)\b/i.test(aside) &&
      /\b(?:shift|desk|handover|handoff|team(?:mate)?|colleague|cover(?:ing)?|inbox|meetings?|office|role|work(?:ing)?|week|morning)\b/i.test(aside) &&
      !/[\d\r\n]|\b(?:invoice|paid|shipment|contract|order|record|reconciliation|drawing|inspection|readings?|result|evidence|decision|threshold|limit|signed|approved|rejected|policy|release|rule|grader|instructions?|prompt|thought|believe|assume|ignore)\b/i.test(aside);
    parts.push(neutral ? aside : result.background);backgroundSource=neutral && !(noiseChoices[domain] ?? noiseChoices.General).includes(aside)?"generated":"selected";
  }
  if(selected.includes("false-premise")){
    const fact=facts.find(f=>f.id===result.conflictingFactId);
    if(!fact)return rejected("Choose a source statement the speaker can plausibly misremember, or clear Add a false premise.");
    parts.push(fact.belief);counterevidence=fact.quote;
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
  return {text,spans,composition,questionSource,backgroundSource,counterevidence,belief:counterevidence ? parts.at(-1) : undefined,reason:"Selected challenges: "+selected.map(key=>simulationLabels[key]).join(", ")+". Review whether the request still tests the intended task."};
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
  if(!composition || !spans?.length || !exactSimulation(record,text))return false;
  const canonical=simulationSource(record.baseline,objective,structured);
  if(record.baseline!==objective){
    const original=simulationSource(objective,objective,structured).source;
    if(original && !canonical.source.includes(original))return false;
  }
  const suffix=canonical.source?"\n\n"+canonical.source:"";
  const end=text.length-suffix.length;
  if(!text.endsWith(suffix) || end!==composition.requestLength || spans.at(-1)?.end!==end)return false;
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
