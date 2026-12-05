import {z} from "zod";
import {agentPin,bundledAgents,domains,type AgentRegistry,type Domain} from "../agents/registry.cjs";
import {occupationalKnowledgePin,selectReviewedLessons,type DomainRole} from "./domain-profiles.cjs";

interface Specialist {
  domain:Domain;
  occupation:string;
  id:string;
  signals:readonly RegExp[];
}
// A task must identify the work in question. An industry name or a single generic noun cannot select a specialist.
const specialists:readonly Specialist[]=[
  {domain:"Manufacturing",occupation:"Industrial Engineers",id:"industrial-engineering-expert",signals:[
    /\bindustrial engineer(?:ing|s)?\b/i,/\b(?:production|manufacturing|assembly|parcel|conveyor) (?:lines?|flow|process|rout(?:e|ing)|sort(?:ing)?|layout|capacit\w+)\b/i,
    /\b(?:cycle|takt|changeover) times?\b/i,/\b(?:bottlenecks?|throughput|line balancing|process mapping|workstations?|sortation)\b/i,
    /\b(?:material handling|parcel routing|exception routing|sort(?:ing)? lanes?)\b/i]},
  {domain:"Manufacturing",occupation:"Buyers and Purchasing Agents",id:"manufacturing-purchasing-expert",signals:[
    /\b(?:buyers?|purchasing agents?|purchasing managers?)\b/i,/\b(?:suppliers?|vendors?)\b/i,
    /\b(?:sourcing|procurement|purchas(?:e|ing) orders?|supplier nomination)\b/i,
    /\b(?:quotations?|rfqs?|bill of materials|landed costs?|unit prices?|bid evaluations?)\b/i]},
  {domain:"Financial Services",occupation:"Financial and Investment Analysts",id:"investment-analysis-expert",signals:[
    /\b(?:investment analys(?:t|ts|is)|financial analysts?|portfolio managers?|quantitative researchers?)\b/i,
    /\b(?:options?|derivatives?|securities|equities|bonds?|portfolios?|valuations?)\b/i,
    /\b(?:volatility|delta hedg\w*|yield curve|discounted cash flow|pricing models?|asset pric\w*|option pric\w*|early exercise)\b/i,
    /\b(?:american|european) (?:style )?options?\b/i]},
  {domain:"Financial Services",occupation:"Accountants and Auditors",id:"accounting-audit-expert",signals:[
    /\b(?:accountants?|audit(?:ors?|ing)?|bookkeep\w*)\b/i,/\b(?:general ledger|trial balances?|journal entr(?:y|ies)|accruals?)\b/i,
    /\b(?:bank reconciliations?|financial statements?|balance sheets?|period close|month.end close)\b/i,
    /\b(?:gaap|ifrs|earnings per share|diluted eps|non.gaap|cut.off assertions?)\b/i]},
];

export const occupationalExpertRoute=z.object({
  id:z.string().min(1),version:z.number().int().positive(),path:z.string().min(1),hash:z.string().regex(/^[\da-f]{64}$/),
  modelId:z.string().min(1).max(400).nullable().optional(),allowGdpvalSearch:z.boolean().optional(),origin:z.enum(["bundle","local"]).optional(),
  domain:z.enum(domains),occupation:z.string().min(1).max(180),source:z.enum(["task","source","operator"]),
  knowledge:z.object({appliedLessonIds:z.array(z.string().regex(/^[\da-f]{64}$/)).max(128).optional(),domainRoleVersion:z.number().int().positive().optional(),domainRoleHash:z.string().regex(/^[\da-f]{64}$/).optional(),occupation:z.string().min(1).max(180),revision:z.string().regex(/^[\da-f]{64}$/),
    lessonIds:z.array(z.string().min(1).max(250)).max(200)}).optional(),
}).refine(route=>specialists.some(item=>item.id===route.id && item.domain===route.domain && item.occupation===route.occupation)
  && (!route.knowledge || route.knowledge.occupation===route.occupation),"Invalid occupational expert identity.");
export const occupationalJudgeLens=z.object({expert:occupationalExpertRoute,instructions:z.string().trim().min(1).max(18500)});
export type OccupationalJudgeLens=z.infer<typeof occupationalJudgeLens>;
export type OccupationalExpertRoute=z.infer<typeof occupationalExpertRoute>;
export function listOccupationalExperts(registry:AgentRegistry=bundledAgents) {
  return specialists.map(({id,domain,occupation})=>({...agentPin(registry.get(id)),domain,occupation}));
}

export interface OccupationalProfileLookup {
  get(id:string):{id:string;version:number;path:string;hash:string;modelId:string|null;allowGdpvalSearch:boolean;origin:"bundle"|"local"};
  pinned(pin:{id:string;version:number;path:string;hash:string}):{instructions:string};
}
export function selectOccupationalExpert(input:{domain:Domain;objective:string;verifiedOccupation?:string;requestedOccupation?:string;role?:DomainRole},
    registry:AgentRegistry=bundledAgents,profiles?:OccupationalProfileLookup):OccupationalExpertRoute|undefined {
  const pool=specialists.filter(item=>item.domain===input.domain);
  let specialist:Specialist|undefined;
  let source:OccupationalExpertRoute["source"];
  if(input.verifiedOccupation || input.requestedOccupation){
    if(input.verifiedOccupation && input.requestedOccupation && input.verifiedOccupation!==input.requestedOccupation)
      throw Error("This published task pins its source occupation. Choose the source specialist or use a custom task.");
    const name=input.verifiedOccupation || input.requestedOccupation;
    specialist=pool.find(item=>item.occupation===name);
    if(!specialist && input.requestedOccupation)throw Error("Choose an occupational expert available in this industry.");
    source=input.verifiedOccupation?"source":"operator";
  }else{
    const ranked=pool.map(item=>({item,strength:item.signals.reduce((score,pattern)=>score+Number(pattern.test(input.objective)),0)}))
      .sort((left,right)=>right.strength-left.strength);
    const first=ranked[0];
    if(first && first.strength>=2 && first.strength>(ranked[1]?.strength ?? 0))specialist=first.item;
    source="task";
  }
  if(!specialist)return;
  const knowledge=input.role?.domain===input.domain ? occupationalKnowledgePin(input.role,specialist.occupation):undefined;
  const profile=profiles?.get(specialist.id);
  const identity=profile ? {id:profile.id,version:profile.version,path:profile.path,hash:profile.hash,
    modelId:profile.modelId,allowGdpvalSearch:profile.allowGdpvalSearch,origin:profile.origin} : agentPin(registry.get(specialist.id));
  return {...identity,domain:input.domain,occupation:specialist.occupation,source,
    ...(knowledge?.lessonIds.length && input.role && {knowledge:{...knowledge,appliedLessonIds:selectReviewedLessons(input.role,specialist.occupation,input.objective),domainRoleVersion:input.role.version,domainRoleHash:input.role.hash}})};
}

export function occupationalExpertInstructions(route:OccupationalExpertRoute,registry:AgentRegistry=bundledAgents,profiles?:OccupationalProfileLookup):string {
  if(profiles)return profiles.pinned(route).instructions;
  const current=registry.get(route.id);
  if(current.hash!==route.hash || current.version!==route.version || current.path!==route.path)
    throw Error("This occupational expert has a newer release. Prepare the task again to use its latest instructions.");
  return current.instructions;
}
