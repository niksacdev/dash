import {z} from "zod";
import {instructionEcho} from "./metric-audit.cjs";
import {unsafeReasoningText} from "./reasoning-privacy.cjs";
import {agentPin,type AgentRegistry,type Domain} from "../agents/registry.cjs";
import {consultDomainExpert,type ExpertSearch} from "./expert-lookup.cjs";
import {occupationalExpertInstructions,type OccupationalExpertRoute,type OccupationalProfileLookup} from "./occupational-experts.cjs";
import {type PlanningRoute} from "./planner-routing.cjs";
import {reviewCaseVariation} from "./case-variation-review.cjs";

import type {VariationKind} from "./gdpval-variation-pairs.cjs";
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
