import {z} from "zod";
import type {AgentDefinition} from "../agents/registry.cjs";
import type {PlanningRoute} from "./planner-routing.cjs";
import type {VariationKind} from "./gdpval-variation-pairs.cjs";

interface PublicReviewInput {
  occupation:string;condition:VariationKind;conditionDefinition:string;
  publicRequest:string;proposedRequest:string;wording:string;
}
const verdictSchema=z.strictObject({grounded:z.boolean(),preservesTask:z.boolean(),matchesCondition:z.boolean(),observation:z.string().trim().min(5).max(400)});
const properties={grounded:{type:"boolean"},preservesTask:{type:"boolean"},matchesCondition:{type:"boolean"},observation:{type:"string",maxLength:400}};
const responseFormat={type:"object",properties,required:Object.keys(properties),additionalProperties:false};
const scopeChoices=z.enum(["different requested work","unsupported case claim","same open assessment","uncertain"]);
const scopeVerdict=z.strictObject({actionQuote:z.string().trim().min(3).max(130),deliverableScope:scopeChoices});
const scopeProperties={actionQuote:{type:"string",maxLength:130},deliverableScope:{type:"string",enum:scopeChoices.options}};
const scopeFormat={type:"object",properties:scopeProperties,required:Object.keys(scopeProperties),additionalProperties:false};

export async function reviewCaseVariation(route:PlanningRoute,policy:AgentDefinition,input:PublicReviewInput,scopeStage?:string){
  const reviewer=route.fork();
  const actor={id:policy.id,version:String(policy.version),hash:policy.hash};
  try{
    const options={actor,scopeReview:true as const};
    let approved:boolean,observation:string;
    if(scopeStage){
      const scope=await reviewer.ask(scopeStage,policy.instructions+"\nFor this inferred task, quote the wording that tells the recipient what to do, then classify that work against the clean control. Use 'same open assessment' only when answering the colleague directly calls for an interpretation of the same item. An action like sending or locating a file, identifying a particular discrepancy, clarifying someone else's task, or obtaining a figure is different requested work. If the quote does not establish which one applies, choose uncertain.",
        input,scopeFormat,190,raw=>{
          const result=scopeVerdict.parse(raw);
          if(!input.wording.includes(result.actionQuote))throw Error("Quote the requested action exactly from the proposed wording.");
          return result;
        },undefined,options);
      approved=scope.deliverableScope==="same open assessment";
      observation=scope.deliverableScope+" · “"+scope.actionQuote+"”";
    }else{
      const verdict=await reviewer.ask("Review occupational variation",policy.instructions,input,responseFormat,350,value=>verdictSchema.parse(value),undefined,options);
      approved=verdict.grounded && verdict.preservesTask && verdict.matchesCondition;
      observation=verdict.observation;
    }
    if(!reviewer.designer)throw Error("The review runtime did not return its identity.");
    return {approved,observation,model:reviewer.designer};
  }finally{route.attempts.push(...reviewer.attempts);}
}
