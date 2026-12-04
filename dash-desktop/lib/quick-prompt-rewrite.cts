import {quickStarterFor} from "./domain-starters.cjs";
import {instructionEcho} from "./metric-audit.cjs";
import {candidateGuidance, type GuidanceReview} from "./prompt-fidelity.cjs";

interface Rewrite extends GuidanceReview {reason:string}
const sourceLabel=/(?:^|\s)(?=(?:(?:synthetic|supplied|source|inspection|earnings|release)\s+)*(?:source|excerpt|record|call|input|sample|context|release|transcript|evidence|data|example|label|policy|receiving rule)\s*:)/i;
const wordList=(text:string):string[]=>text.toLowerCase().match(/[\p{L}][\p{L}\p{N}_-]*/gu) ?? [];
const common=new Set("the a an from by about each and to for with which when your their what how that this using task relevant use given information provide return response answer case source supplied record identify state write decision determine report based".split(" "));

export function splitQuickObjective(objective:string) {
  const boundary=objective.search(sourceLabel);
  return boundary>=0 ? {brief:objective.slice(0,boundary).trimEnd(),evidence:objective.slice(boundary).trimStart()} :
    {brief:objective,evidence:""};
}

// An operator asking which option to choose must leave that choice to the candidate.
const openChoice=/\b(?:whether|which|decide|determine|assess|evaluate|recommend|disposition)\b/i;
// A verdict verb can name an option inside an open question. Elsewhere it
// would give the candidate a direction, including "recommend accepting …".
const verdictVerb=/\b(?:accept(?:s|ed|ing|ance)?|releas(?:e|es|ed|ing)|reject(?:s|ed|ing|ion)?|approv(?:e|es|ed|ing|al)|den(?:y|ies|ied|ying|ial)|publish(?:es|ed|ing)?|discard(?:s|ed|ing)?|send(?:s|ing)?|sent|hold(?:s|ing)?|held|quarantin(?:e|es|ed|ing)|escalat(?:e|es|ed|ing)|certif(?:y|ies|ied|ying))\b/ig;
const openFraming=/\b(?:whether|which|what|should|can|could|if|or)\b/i;
function dictatesChoice(proposal:string):boolean {
  return proposal.split(/[.!?;\n]+/).some(sentence=>{
    return [...sentence.matchAll(verdictVerb)].some(match=>{
      const before=sentence.slice(0,match.index);
      if(match[0].toLowerCase()==="release" && /\b(?:the|a|an|earnings|press|financial|source)\s*$/i.test(before))return false;
      // "should approve" is a recommendation. "Should it be approved?" is a question.
      if(/\b(?:must|should|therefore|automatically)\s*$/i.test(before) &&
        !/\b(?:whether|which|what|if)\b/i.test(before))return true;
      return !openFraming.test(before);
    });
  });
}
const assertedResult=/\b(?:explain why|justify (?:the |its )?(?:acceptance|release|approval|rejection|publication)|(?:tell|state|confirm|report|declare|certify|assure)\b[^.!?]{0,65}\bthat\b[^.!?]{0,65}\b(?:complete[d]?|passed|failed|accepted|approved|rejected|ready|safe))\b/i;

export function quickPromptRewrite(objective:string, generated:string, sources:string[], domain:string, rationale:unknown, obsoleteFields:readonly string[]=[], reviewTail?:string,minimumLength=32):Rewrite {
  const retain=(reason:string):Rewrite=>({text:"",reason,omitted:1,reasons:[reason]});
  const {brief,evidence}=reviewTail===undefined ? splitQuickObjective(objective) : {brief:objective,evidence:""};
  // A small planner may append its own authoring notes after a complete task.
  // Strip only an explicitly addressed author note, never a candidate deliverable.
  let proposal=generated.split(/\n\s*\n(?=(?:(?:Deliverable|Task):\s*(?:write|draft|create) (?:a |the )?(?:short |concise |candidate-facing )?(?:instruction|prompt)\b|Reason:\s*(?:explain why|I (?:chose|wrote))\b))/i)[0].trim();
  // A planner can echo the complete record despite the instruction to omit it.
  if(evidence && proposal.endsWith(evidence))proposal=proposal.slice(0,-evidence.length).trimEnd();
  const fields=new Set(proposal.match(/[A-Za-z][A-Za-z0-9_]*/g) ?? []);
  if(obsoleteFields.some(field=>fields.has(field)))return retain("The proposal referenced a field from the earlier numeric interval proposal. Review the corrected fields and task.");
  if(openChoice.test(brief) && (dictatesChoice(proposal) || assertedResult.test(proposal)))
    return retain("The proposal chose a result or asserted a conclusion the candidate must evaluate. Review the original task or try again.");
  const comparable=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
  if(!proposal || comparable(proposal).includes(comparable(brief)))
    return retain("The optimizer repeated your instruction. Edit the task here or return to the business outcome and try again.");
  if(proposal.length>=880 && !/[.!?]$/.test(proposal))return retain("The proposed instruction was cut short. Edit the task here or try again.");
  const briefWords=new Set(wordList(brief));
  const terms=new Set([...briefWords].filter(w=>w.length>2 && !common.has(w)));
  if(proposal.length<minimumLength || !wordList(proposal).some(w=>terms.has(w)) || instructionEcho(proposal,sources))
    return retain("The proposal did not describe this business task specifically enough. Edit the task here or try again.");
  // Identifiers such as Q2 and S1 may name the case. Quantities, limits and
  // policy belong in the original evidence, never in an invented instruction.
  const checked=proposal.replace(/\b[A-Za-z][A-Za-z_-]*\d[\w-]*\b/g,id=>
    briefWords.has(id.toLowerCase()) ? "identifier" : id);
  try {
    const policyText=domain==="Manufacturing" && /\blimits?\b/i.test(objective)
      ? checked.replace(/\btolerance limits?\b/gi,"limits") : checked;
    const review=candidateGuidance(policyText,{objective,domain});
    if(review.omitted) return retain("The proposal introduced unsupported instructions. Your original task is available for review.");
  } catch {return retain("The proposal introduced unsupported instructions. Your original task is available for review.");}
  if(sourceLabel.test(proposal))
    return retain("The proposal included a rewritten source record. Your original evidence is available for review.");
  // A free-form brief can mix facts, format rules and instructions in a single
  // paragraph. Keep it as operator context rather than reconstructing its facts.
  const parts=[proposal];
  // Current bundled briefs keep task instructions and the public record in separate paragraphs.
  // Preserve arbitrary operator constraints, negations, identifiers and inline data.
  if(reviewTail!==undefined) {
    if(reviewTail)parts.push(reviewTail);
  } else {
    if(quickStarterFor(objective)?.quickObjective!==objective)parts.push("Operator brief:\n"+brief);
    if(evidence)parts.push(evidence);
  }
  const reason=typeof rationale==="string" && rationale.trim().length>=12 && rationale.length<178 &&
    !instructionEcho(rationale,sources) && wordList(rationale).some(w=>terms.has(w)) &&
    !/\b(?:guarantee\w*|proved|verified|increas\w*|improv\w*)\b/i.test(rationale)
    ? rationale.trim() : "The domain implementer rewrote the instruction around the requested deliverable. Review it against your original objective.";
  return {text:parts.join("\n\n"),omitted:0,reasons:[],reason};
}

// The first generated prompt may already contain an operator brief followed by
// case records. Treat that whole block as immutable on subsequent edits.
export function splitReviewTask(task:string) {
  const marker=task.indexOf("\n\nOperator brief:\n");
  if(marker>=0)return {brief:task.slice(0,marker),tail:task.slice(marker+2)};
  const {brief,evidence}=splitQuickObjective(task);
  return {brief,tail:evidence};
}
