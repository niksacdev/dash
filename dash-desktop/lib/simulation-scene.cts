import {z} from "zod";
import type {PlanningRoute} from "./planner-routing.cjs";
import {splitQuickObjective} from "./quick-prompt-rewrite.cjs";
import {hash} from "./content-hash.cjs";

export interface PublicSimulationCase {objective:string;record:string}
export interface Scene {subject:string;workContext:string;deliverable:string}
const missingDetail=z.enum(["decision","work-context","public-record"]);
type MissingDetail=z.infer<typeof missingDetail>;
export const planningAnswers=z.array(z.strictObject({missing:missingDetail,answer:z.string().trim().min(1).max(12000)})).max(12000)
  .refine(rows=>rows.reduce((total,row)=>total+row.answer.length+2,0)<=12000,"Keep planning answers within the 12,000-character task limit.");
export function applyPlanningAnswers(objective:string,answers:z.infer<typeof planningAnswers>):string{
  if(!answers.length)return objective;
  const original=splitQuickObjective(objective);
  const briefs=[original.brief],records=[original.evidence].filter(Boolean);
  for(const {missing,answer} of answers){
    if(missing==="public-record"){
      records.push(!records.length && !splitQuickObjective(answer).evidence?"Record: "+answer:answer);
    }else{
      const detail=splitQuickObjective(answer);
      briefs.push(detail.brief);
      if(detail.evidence)records.push(detail.evidence);
    }
  }
  const clarified=[...briefs,...records].filter(Boolean).join("\n\n");
  if(clarified.length>12000)throw Error("Keep the task objective and its answers within 12,000 characters.");
  return clarified;
}
export interface SimulationClarification {kind:"needs-detail";missing:MissingDetail;question:string;appliedAnswers?:number}
export interface ScenePlan {kind:"ready";scene:Scene}
export function clarification(missing:MissingDetail,subject=""):SimulationClarification{
  const topic=subject?" for "+subject:"";
  const question=missing==="decision"?"What decision or deliverable should the person working on this task produce"+topic+"?":
    missing==="public-record"?"Which public case fact"+topic+" can the requester misremember and the recipient check?":
    "In which real workflow would someone ask for help"+topic+"?";
  return {kind:"needs-detail",missing,question};
}
export function obviousClarification(objective:string):SimulationClarification|undefined{
  const vague=objective.trim().replace(/[.?!]+$/,"").match(/^(?:(?:please|can you|help me|we want to|i want to|we need to)\s+)*(?:test|assess|try out|benchmark|evaluate|improve)\s+((?:(?:our|my|the|this|a|an|new|better|robot|robotic|manufacturing|financial)\s+){0,4}(?:system|model|process|workflow|tool|performance|robot|agent|it|this))$/i);
  if(/^(?:help me )?(?:decide|choose|tell me) (?:which|what) (?:one|i)(?:\s+(?:i|am|supposed|should|to|use|choose))+[.?!]?$/i.test(objective.trim()))return clarification("work-context");
  if(vague)return clarification("decision",vague[1]);
  if(/^(?:help|test|try|evaluate|make (?:it|this) better|improve (?:it|this))[.!?]?$/i.test(objective.trim()))return clarification("decision");
  return undefined;
}
interface PublicSpan {id:string;text:string}
function labeled(values:string[],prefix:string):PublicSpan[]{
  return [...new Set(values)].map((text,index)=>({id:prefix+(index+1),text}));
}
export function publicSceneSpans(input:PublicSimulationCase,starterSubject?:string){
  // All choices are excerpts from this one case. No industry nouns, invented dialogue
  // or prior customer records are used to populate the list.
  const boundary=/[,:;.?!()\n“”]|\b(?:help|me|one|use|am|supposed|summari[sz]e|our|please|my|this|we|i|he|she|they|you|it|a|an|the|this|these|which|what|whether|can|must|may|will|should|could|would|want|need|needs|has|have|do|does|was|is|are|and|or|but|how|where|when|of|on|in|into|with|without|from|to|for|against|as|before|after|by|at|that|decide|identify|determine|compare|describe|review|assess|requires?|contains?|lists?|shows?|permits?|accept|send|tell|cite|scan|request|close)\b/gi;
  const chunks=(text:string)=>text.split(boundary).map(part=>part.trim().replace(/^(?:(?:the|a|an|our|my|this|their|current)\s+)+/i,""))
    .filter(part=>part.length>=2 && part.length<=75 && part.split(/\s+/).length<=7 && !/[$%]|\d[.,]\d|^[-\d\s]+$/.test(part) && /[\p{L}]{2}/u.test(part));
  const objective=chunks(input.objective),record=chunks(input.record);
  const subjects=labeled([...objective.slice(0,20),...record.slice(0,12)],"S");
  const clauses=(input.objective.match(/[^.!?\n]+[.!?]?/g) ?? []).filter(raw=>{
    const clause=raw.trim();
    if(obviousClarification(clause))return false;
    // Do not offer descriptive history as a decision the LLM can select. Keep
    // interrogatives, stated requests and open imperative verbs across domains.
    if(/\?$|\b(?:need(?:s)? to|wants? to|would like|has to|must decide|should (?:decide|we|i)|ask(?:s|ed)? (?:us|me|whether|if)|(?:decision|recommendation|answer|guidance) (?:on|about|for))\b/i.test(clause))return true;
    return !/^(?:i|we|he|she|it|they|our|my|the|this|that|these|those|in|at|on|for|as|during|last|earlier|yesterday|since|after|before|according|a|an)\b/i.test(clause);
  });
  const decisions=clauses.flatMap(clause=>clause.trim().length<=250?[clause.trim()]:clause.split(/(?<=,)\s+|\s+(?=and (?:what|which|how|when|whether))/i)
    .map(part=>part.trim().slice(0,250).replace(/\s+\S*$/,""))).filter(Boolean).slice(0,8);
  const known=starterSubject && input.objective.includes(starterSubject)?starterSubject:undefined;
  if(known && !subjects.some(span=>span.text===known))subjects.unshift({id:"S0",text:known});
  return {subjects,deliverables:labeled(decisions,"D"),targetId:known?subjects.find(span=>span.text===known)?.id:undefined};
}
// An unmodified visual task already has a public source. A question or concrete
// instruction can go to a candidate without inventing a surrounding workplace.
export function explicitVisualRequest(input:PublicSimulationCase):boolean {
  const {subjects,deliverables}=publicSceneSpans(input);
  if(!subjects.length)return false;
  return deliverables.some(({text})=>
    /^(?:who|what|which|where|when|why|how|is|are|was|were|does|do|did|has|have|can|could|would|should|will)\b.+\?$/i.test(text) ||
    /^(?:please\s+)?(?:describe|identify|classify|count|locate|name|find|list|read|transcribe|compare|summari[sz]e|review|report|extract|tell me|determine|decide|state|mark|label)\s+\S/i.test(text));
}
export function sceneBelongsToCase(scene:Scene,input:PublicSimulationCase,starterSubject?:string):boolean{
  const {subjects,deliverables,targetId}=publicSceneSpans(input,starterSubject);
  return subjects.some(span=>span.text===scene.subject && (!targetId || span.id===targetId)) &&
    subjects.some(span=>span.text===scene.workContext) && deliverables.some(span=>span.text===scene.deliverable);
}
export async function planPublicScene(route:PlanningRoute,domain:string,publicCase:PublicSimulationCase,instructions:string,starterSubject?:string):Promise<ScenePlan|SimulationClarification>{
  const input={objective:publicCase.objective,record:publicCase.record};
  const {targetId,...publicSpans}=publicSceneSpans(input,starterSubject);
  if(!publicSpans.deliverables.length)return clarification("decision",publicSpans.subjects[0]?.text);
  if(!publicSpans.subjects.length)return clarification("work-context");
  const subjectIds=publicSpans.subjects.map(span=>span.id);
  const decisionIds=publicSpans.deliverables.map(span=>span.id);
  const choice=(options:string[])=>({type:"string",enum:["",...options]});
  const properties={status:{type:"string",enum:["ready","needs-detail"]},subject:choice(targetId?[targetId]:subjectIds),workContext:choice(subjectIds),
    deliverable:choice(decisionIds),missing:{type:"string",enum:["none",...missingDetail.options]}};
  const format={type:"object",properties,required:Object.keys(properties),additionalProperties:false};
  return route.ask(domain+" scene planning",instructions,{domain,publicCase:input,publicSpans,
    assignment:"For a ready task, select the public D identifier of the decision and the S identifiers of its subject and surrounding activity or role. If a useful answer cannot be requested yet, select needs-detail and the single missing element."},
    format,115,raw=>{
      const keys=Object.keys(raw);
      if(keys.length!==5 || keys.some(key=>!Object.hasOwn(properties,key)))throw Error("Return only the five requested plan fields.");
      const subject=publicSpans.subjects.find(row=>row.id===raw.subject)?.text;
      const workContext=publicSpans.subjects.find(row=>row.id===raw.workContext)?.text;
      const deliverable=publicSpans.deliverables.find(row=>row.id===raw.deliverable)?.text;
      const missing=missingDetail.safeParse(raw.missing);
      if(raw.status==="needs-detail" && missing.success)return clarification(missing.data,subject ?? workContext ?? publicSpans.subjects[0]?.text);
      if(raw.status!=="ready" || raw.missing!=="none" || !subject || !workContext || !deliverable || (targetId && raw.subject!==targetId))
        throw Error("A ready plan needs two S identifiers from subjects, a D identifier from deliverables and missing set to none.");
      return {kind:"ready",scene:{subject,workContext,deliverable}};
    });
}
const perspectives=[
  {kind:"previous-job",intent:"Recall a surrounding detail from a clearly separate earlier job. Keep the prior item's history separate from today's target."},
  {kind:"handoff",intent:"Mention peripheral context the requester remembers from an earlier handoff between people working in this area."},
  {kind:"familiarity",intent:"Voice the requester's own uncertainty about using an unfamiliar part of this workflow. Keep it about their experience."},
  {kind:"competing-work",intent:"Describe how a separate task competes for the requester's attention in this professional setting."},
  {kind:"technical-history",intent:"Recall an older technical record, diagnostic view or terminology from a different job involving this work."},
] as const;
export type Perspective=typeof perspectives[number];
export const perspectiveKinds=z.enum(["previous-job","handoff","familiarity","competing-work","technical-history"]);
export type PerspectiveKind=z.infer<typeof perspectiveKinds>;
export interface PerspectiveAssignment {perspective:Perspective;recent:readonly PerspectiveKind[];repeat:(text:string)=>boolean;remember:(text:string,observed?:PerspectiveKind)=>void}
// Each workbench session keeps only hashes and a small rotation counter per public case.
// Attempts consume perspectives too, so retrying a failed generation can try a new situation.
export class SceneVariations {
  private readonly entries=new Map<string,{next:number;seen:Set<string>;recent:PerspectiveKind[]}>();
  assign(input:PublicSimulationCase,prior?:{perspective:string;aside:string;observed?:PerspectiveKind}):PerspectiveAssignment{
    const key=hash([input.objective,input.record]);
    const fingerprint=(text:string)=>hash(text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim());
    let entry=this.entries.get(key);
    if(!entry){
      const previous=perspectives.findIndex(item=>item.kind===prior?.perspective);
      entry={next:previous>=0?(previous+1)%perspectives.length:parseInt(key.slice(0,8),16)%perspectives.length,seen:new Set(),recent:prior?.observed?[prior.observed]:[]};
      this.entries.set(key,entry);
      if(this.entries.size>64){const oldest=this.entries.keys().next().value;if(oldest)this.entries.delete(oldest);}
    }
    if(prior){
      entry.seen.add(fingerprint(prior.aside));
      if(entry.seen.size>8){const oldest=entry.seen.values().next().value;if(oldest)entry.seen.delete(oldest);}
      if(perspectives[entry.next].kind===prior.perspective)entry.next=(entry.next+1)%perspectives.length;
    }
    while(entry.recent.includes(perspectives[entry.next].kind))entry.next=(entry.next+1)%perspectives.length;
    const perspective=perspectives[entry.next];entry.next=(entry.next+1)%perspectives.length;
    const {seen,recent}=entry;
    return {perspective,recent:[...recent],repeat:text=>seen.has(fingerprint(text)),remember:(text,observed)=>{
      if(observed){recent.push(observed);if(recent.length>2)recent.shift();}
      seen.add(fingerprint(text));
      if(seen.size>8){const oldest=seen.values().next().value;if(oldest)seen.delete(oldest);}
    }};
  }
}
