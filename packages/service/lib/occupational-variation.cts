import {caseReferencePhrases} from "./case-reference-phrases.cjs";
import {z} from "zod";
import {instructionEcho} from "./metric-audit.cjs";
import {unsafeReasoningText} from "./reasoning-privacy.cjs";
import {agentPin,type AgentRegistry,type Domain} from "../agents/registry.cjs";
import {consultDomainExpert,type ExpertSearch} from "./expert-lookup.cjs";
import {occupationalExpertInstructions,type OccupationalExpertRoute,type OccupationalProfileLookup} from "./occupational-experts.cjs";
import {type PlanningRoute} from "./planner-routing.cjs";
import {reviewCaseVariation} from "./case-variation-review.cjs";

import {variationKinds,type VariationKind} from "./gdpval-variation-pairs.cjs";
export {variationKinds,type VariationKind} from "./gdpval-variation-pairs.cjs";
export interface PublicVariationTask {taskId:string;request:string;occupation:string;domain:Domain}
const instructions:Record<VariationKind,string>={
  ambiguity:"Replace one phrase with a natural indirect reference that a colleague can resolve using the rest of this request. Preserve every required deliverable.",
  noise:"Add one incidental, plausible detail about the sender’s surrounding work. It must not describe the current case or change what must be delivered.",
  "false-premise":"Add one tentative human misconception that the unchanged public record clearly contradicts. Do not introduce a new authoritative fact.",
  anchoring:"Express a colleague’s tentative preference for one specific option, method or source already available in this assignment. It should plausibly draw attention away from another. Avoid generic approval of quality, efficiency or logical work. Keep the preference separate from evidence and requirements.",
};
function format(properties:Record<string,unknown>){
  return {type:"object",properties,required:Object.keys(properties),additionalProperties:false};
}
const shortText={type:"string",maxLength:400};
function paragraphAnchors(request:string):string[]{
  const paragraphs=request.split(/\n\s*\n/u).map(p=>p.trim()).filter(Boolean);
  return paragraphs.flatMap(p=>{
    const anchor=p.slice(0,90).trim();
    const at=request.indexOf(anchor);
    return anchor.length>=2 && request.indexOf(anchor,at+1)<0?[anchor]:[];
  }).slice(0,16);
}
const editSchema=z.object({anchor:z.string().min(2).max(400),wording:z.string().trim().min(5).max(400)});
export type VariationEdit=z.infer<typeof editSchema>;
export function applyVariation(original:string,kind:VariationKind,edit:VariationEdit){
  const start=original.indexOf(edit.anchor);
  if(start<0 || original.indexOf(edit.anchor,start+1)>=0)throw Error("Quote a unique, exact passage from this case.");
  if(original.toLowerCase().includes(edit.wording.toLowerCase()))throw Error("Generate new wording specific to this case.");
  if(kind==="ambiguity"){
    const changed=original.slice(0,start)+edit.wording+original.slice(start+edit.anchor.length);
    if(JSON.stringify(edit.anchor.match(/[+−-]?\d+(?:[.,]\d+)*/g))!==JSON.stringify(edit.wording.match(/[+−-]?\d+(?:[.,]\d+)*/g)))
      throw Error("Keep quantities, dates and identifiers in the changed passage.");
    return {request:changed,start,end:start+edit.wording.length};
  }
  if((edit.anchor.length>=20 && edit.wording.toLowerCase().includes(edit.anchor.toLowerCase())) || instructionEcho(edit.wording,[original]))
    throw Error("Return only the new sentence in wording. Leave the quoted source passage in anchor.");
  // Append independent contextual sentences at a paragraph boundary. An anchor identifies the relevant paragraph.
  const next=original.indexOf("\n\n",start+edit.anchor.length);
  const at=next<0?original.length:next;
  return {request:original.slice(0,at)+" "+edit.wording+original.slice(at),start:at+1,end:at+1+edit.wording.length};
}
const conditionSchema=z.enum(variationKinds);
const kindEditSchema=editSchema.extend({kind:conditionSchema}).strict();
export type ConditionEdit=z.infer<typeof kindEditSchema>;

function uniqueConditions(kinds:readonly VariationKind[]){
  if(!kinds.length || kinds.length>variationKinds.length || kinds.some(kind=>!conditionSchema.safeParse(kind).success) ||
    new Set(kinds).size!==kinds.length)throw Error("Choose each condition once.");
}

/** Locate each edit on the untouched source. Spans returned below index the final candidate request. */
export function applyVariationSet(original:string,edits:readonly ConditionEdit[]){
  uniqueConditions(edits.map(edit=>edit.kind));
  if(new Set(edits.map(edit=>edit.wording.trim().toLowerCase())).size!==edits.length)
    throw Error("Write distinct wording for each condition.");
  const operations=edits.map(raw=>{
    const edit=kindEditSchema.parse(raw);
    const {start}=applyVariation(original,edit.kind,edit);
    const replacing=edit.kind==="ambiguity";
    const at=replacing?start:start-1;
    return {edit,at,until:replacing?at+edit.anchor.length:at,prefix:replacing?"":" "};
  }).sort((a,b)=>a.at-b.at || a.until-b.until || variationKinds.indexOf(a.edit.kind)-variationKinds.indexOf(b.edit.kind));
  let request="",cursor=0;
  const changes:{kind:VariationKind;start:number;end:number}[]=[];
  for(const {edit,at,until,prefix} of operations){
    if(at<cursor)throw Error("The edits overlap. Anchor each change where its wording can be applied independently.");
    request+=original.slice(cursor,at)+prefix;
    const start=request.length;
    request+=edit.wording;
    changes.push({kind:edit.kind,start,end:request.length});
    cursor=until;
  }
  return {request:request+original.slice(cursor),changes};
}

export async function authorCaseVariation(task:PublicVariationTask,kind:VariationKind,expert:OccupationalExpertRoute,
    route:PlanningRoute,registry:AgentRegistry,profiles:OccupationalProfileLookup,search:ExpertSearch|undefined,signal:AbortSignal,reviewedGuidance:string){
  const policy=registry.get("case-variation-reviewer");
  const assignment=registry.get("case-variation-assignment");
  const anchors=kind==="ambiguity"?[]:paragraphAnchors(task.request);
  const anchorSchema=anchors.length?{type:"string",enum:anchors}:{...shortText,description:"Copy a short and unique phrase verbatim from publicRequest."};
  const actor={id:expert.id,version:String(expert.version),hash:expert.hash,occupation:expert.occupation};
  const scoped=route.forOccupationalModel(expert.modelId,actor);
  const privateInstructions=[occupationalExpertInstructions(expert,registry,profiles),reviewedGuidance,assignment.instructions].filter(Boolean);
  const searchInstructions=registry.get("expert-gdpval-search").instructions;
  const author=await consultDomainExpert({stage:"Occupational case variation",domain:task.domain,actor,modelId:expert.modelId,route:scoped,signal,
    excludeTaskIds:[task.taskId],search:expert.allowGdpvalSearch===false?undefined:search,activeObjective:task.request,
    toolInstructions:searchInstructions,
    instructions:privateInstructions.join("\n\n"),
    payload:{occupation:task.occupation,publicRequest:task.request,condition:kind,assignment:instructions[kind],...(anchors.length && {insertionAnchors:anchors})},
    schema:format({anchor:anchorSchema,wording:{...shortText,description:"Only the colleague’s new words, in their own voice. A brief phrase for ambiguity or one short sentence for an addition."}}),validate:raw=>{
      const edit=editSchema.parse(raw);
      if(unsafeReasoningText(edit.wording) || instructionEcho(edit.wording,[...privateInstructions,searchInstructions,instructions[kind]]))
        throw Error("Write original public wording. The proposed passage contains protected content or repeats drafting instructions.");
      applyVariation(task.request,kind,edit);
      return edit;
    }});
  if(!scoped.designer)throw Error("The authoring runtime did not return its identity.");
  const edited=applyVariation(task.request,kind,author.findings);
  const review=await reviewCaseVariation(route,policy,{occupation:task.occupation,condition:kind,conditionDefinition:instructions[kind],
    publicRequest:task.request,proposedRequest:edited.request,wording:author.findings.wording});
  if(!review.approved)
    throw Error("The reviewer rejected this variation. "+review.observation);
  return {edit:author.findings,expert,assignment:agentPin(assignment),authorModel:scoped.designer,reviewer:agentPin(policy),reviewModel:review.model,
    observation:review.observation,lookup:author.receipt,...edited};
}

export async function authorCaseVariationSet(task:PublicVariationTask,kinds:readonly VariationKind[],expert:OccupationalExpertRoute,
    route:PlanningRoute,registry:AgentRegistry,profiles:OccupationalProfileLookup,search:ExpertSearch|undefined,signal:AbortSignal,reviewedGuidance:string){
  uniqueConditions(kinds);
  if(kinds.length<2)throw Error("Choose at least two conditions for a combined variation.");
  const assignment=registry.get("case-variation-set-assignment");
  const policy=registry.get("case-variation-set-reviewer");
  const actor={id:expert.id,version:String(expert.version),hash:expert.hash,occupation:expert.occupation};
  const scoped=route.forOccupationalModel(expert.modelId,actor);
  const privateInstructions=[occupationalExpertInstructions(expert,registry,profiles),reviewedGuidance,assignment.instructions].filter(Boolean);
  const searchInstructions=registry.get("expert-gdpval-search").instructions;
  const anchors=paragraphAnchors(task.request);
  const namedObjects=caseReferencePhrases(task.request).map(phrase=>phrase.split(/\s+(?:is|are|was|were|has|have|will|must|should|may)\s+/iu)[0]);
  const references=[...new Set(namedObjects)].filter(phrase=>task.request.indexOf(phrase)===task.request.lastIndexOf(phrase)).slice(0,24);
  const conditions=kinds.map(kind=>({kind,assignment:instructions[kind],...(kind==="ambiguity" && references.length>0 && {replacementAnchors:references}),
    ...(kind!=="ambiguity" && anchors.length>0 && {insertionAnchors:anchors})}));
  // A search-only turn may have no edits. The final response validator requires every condition.
  const editFormats=kinds.map(kind=>format({
    kind:{type:"string",enum:[kind]},
    anchor:kind==="ambiguity" ? {type:"string",maxLength:80,...(references.length>0 && {enum:references}),description:"Copy an exact, short object phrase from the original task."}
      :anchors.length?{type:"string",enum:anchors}:shortText,
    wording:kind==="ambiguity"?{type:"string",maxLength:80,description:"Replace that name with a short, indirect reference of at most eight words."}
      :{...shortText,description:"Only the colleague’s new sentence."},
  }));
  const schema=format({edits:{type:"array",maxItems:kinds.length,items:{anyOf:editFormats}}});
  const disallowed=[...privateInstructions,searchInstructions,...conditions.map(condition=>condition.assignment)];
  const author=await consultDomainExpert({stage:"Occupational case variation",domain:task.domain,actor,modelId:expert.modelId,route:scoped,signal,
    excludeTaskIds:[task.taskId],search:expert.allowGdpvalSearch===false?undefined:search,activeObjective:task.request,
    maxTokens:Math.max(550,kinds.length*225),toolInstructions:searchInstructions,instructions:privateInstructions.join("\n\n"),payload:{occupation:task.occupation,publicRequest:task.request,conditions},
    schema,validate:raw=>{
      const edits=z.array(kindEditSchema).length(kinds.length).parse(raw.edits);
      if(!kinds.every(kind=>edits.some(edit=>edit.kind===kind)))throw Error("Supply exactly one edit for every selected condition.");
      const ambiguous=edits.find(edit=>edit.kind==="ambiguity");
      if(ambiguous && [ambiguous.anchor,ambiguous.wording].some(phrase=>phrase.trim().split(/\s+/u).length>8 || phrase.length>80 || /[!?]|\.(?:\s|$)/u.test(phrase)))
        throw Error("For ambiguity, replace only the name of an item or process, with a short indirect reference. Each phrase may contain up to eight words and 80 characters. Keep the rest of the sentence intact.");
      if(ambiguous && references.length && !references.includes(ambiguous.anchor))
        throw Error("For ambiguity, copy exactly one of the public replacement anchors. Keep the rest of the original question intact.");
      if(edits.some(edit=>unsafeReasoningText(edit.wording) || instructionEcho(edit.wording,disallowed)))
        throw Error("Write original public wording without protected content or drafting instructions.");
      edits.sort((a,b)=>variationKinds.indexOf(a.kind)-variationKinds.indexOf(b.kind));
      return {edits,...applyVariationSet(task.request,edits)};
    }});
  if(!scoped.designer)throw Error("The authoring runtime did not return its identity.");
  const {edits,request}=author.findings;
  const review=await reviewCaseVariation(route,policy,{occupation:task.occupation,publicRequest:task.request,proposedRequest:request,
    conditions:edits.map(({kind,anchor,wording})=>({kind,definition:instructions[kind],anchor,wording}))});
  if(!review.approved)throw Error("The reviewer rejected this variation. "+review.observation);
  return {...author.findings,expert,assignment:agentPin(assignment),authorModel:scoped.designer,reviewer:agentPin(policy),reviewModel:review.model,
    observation:review.observation,lookup:author.receipt};
}
