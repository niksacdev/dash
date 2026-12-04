import {splitReviewTask} from "./quick-prompt-rewrite.cjs";
import {maxQuickOutputFields, type QuickOutputSchema} from "./quick-structure.cjs";

// Match requests in the public instruction. A routing rule in the accompanying
// record is evidence, even when it uses an imperative such as "send to Quality".
export function asksForDecision(task:string):boolean {
  const {brief}=splitReviewTask(task);
  const requests=brief.split(/[.!?;\n]+|\bbut\b/i);
  return requests.some(clause=>{
    // "Extract X so the reviewer can decide" assigns the downstream choice to
    // the reviewer. "Extract X and decide" assigns both tasks to the candidate.
    const request=clause.split(/\b(?:so (?:that )?[^.!?;]{1,65}? (?:can|could|may)|(?:to help|to enable|to allow) [^.!?;]{1,65}? (?:to )?(?=decide|determine)|for [^.!?;]{1,45}? to (?=decide|determine))\b/i,1)[0];
    if (/\b(?:do not|don't|never|without)\s+(?:(?:make|give|state|recommend|choose|return|suggest)\s+(?:(?:an?|the)\s+)?)?(?:decid\w*|decision|disposition|recommend\w*|action|choos\w*)/i.test(request)) return false;
    return /\bdecide\b|\brecommend\s+(?:a|an|the|which|what|whether|how)\b/i.test(request) ||
      /\b(?:what is|what's|give|state|provide|return|specify|explain|justify|make|identify)\s+(?:(?:a|an|the|your|business|final|recommended|appropriate|next)\s+){0,4}(?:decision|disposition|recommendation|course of action|next action)\b(?![- ](?:date|time|id|identifier|count|code|maker|number|history|record|log)\b)/i.test(request) ||
      /\b(?:should|whether|which)\b[^.!?;]{0,100}\b(?:accept(?:ed)?|reject(?:ed)?|approv(?:e|ed)|releas(?:e|ed)|send|sent|route[d]?|publish(?:ed)?|escalat(?:e|ed)|hold|held|proceed)\b/i.test(request);
  });
}

const decisionNames=["decision","business_decision","disposition","recommendation","recommended_action",
  "routing_decision","publication_decision","final_decision","disposition_decision","recommended_disposition",
  "route","routing","route_code"];

function namedDecision(schema:QuickOutputSchema,allowNullable:boolean):string|null {
  for (const alias of decisionNames) {
    const name=schema.required.find(key=>key.replace(/([a-z])([A-Z])/g,"$1_$2").toLowerCase()===alias);
    if (!name) continue;
    const type=schema.properties[name].type;
    if (type==="string" || allowNullable && Array.isArray(type) && type[0]==="string") return name;
  }
  return null;
}

export function decisionField(schema:QuickOutputSchema):string|null {return namedDecision(schema,false);}

export function proposeDecisionField(schema:QuickOutputSchema,declared:boolean):QuickOutputSchema {
  if (declared || decisionField(schema)) return schema;
  const nullable=namedDecision(schema,true);
  if (nullable) return {...schema,properties:{...schema.properties,[nullable]:{type:"string"}}};
  // Preserve all proposed evidence and the twelve-field limit. A full proposal
  // without room is left editable for review and cannot be approved by accident.
  if (schema.required.length>=maxQuickOutputFields && !Object.hasOwn(schema.properties,"decision")) return schema;
  const {decision:_oldDecision,...evidence}=schema.properties;
  const properties={decision:{type:"string" as const},...evidence};
  return {...schema,properties,required:["decision",...schema.required.filter(key=>key!=="decision")]};
}

// A decision can depend on records the operator asks the candidate to cite, or on
// information the record cannot establish. Only add these fields when requested.
export function withDecisionEvidence(schema:QuickOutputSchema,tasks:readonly string[]):QuickOutputSchema {
  const brief=tasks.map(task=>splitReviewTask(task).brief).join("\n");
  const required=[...schema.required],properties={...schema.properties};
  function addWhenMissing(name:string,request:RegExp,available:RegExp) {
    if (!request.test(brief) || required.length>=maxQuickOutputFields || Object.hasOwn(properties,name)) return;
    if (required.some(key=>{
      const type=properties[key].type;
      return available.test(key) && (type==="string" || Array.isArray(type) && type[0]==="string");
    })) return;
    required.push(name);
    properties[name]={type:"string"};
  }
  addWhenMissing("supporting_evidence",/\bcite\b|\b(?:record|evidence|source)\s+supports?\b|\b(?:justify|give the basis|explain why)\b/i,
    /^(?:supporting_evidence|evidence|citations?|source_citation|decision_basis|decision_rationale|justification)$/i);
  addWhenMissing("remaining_unknowns",/\b(?:remains? (?:unknown|unresolved|unverified)|(?:missing|insufficient|unresolved) (?:information|evidence)|still needs?|cannot (?:establish|verify))\b/i,
    /^(?:remaining_unknowns|unknowns?|uncertaint(?:y|ies)|missing_evidence|unresolved_(?:facts|questions|information))$/i);
  return required.length===schema.required.length ? schema : {...schema,properties,required};
}
