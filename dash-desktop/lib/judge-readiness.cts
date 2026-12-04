import type {GraderSpec} from "./grader-types.cjs";
import {checkLocalDecision} from "./decision-model.cjs";
import {independentJudgeIssue,judgeRegistrationIssue} from "./judge-independence.cjs";
import type {Candidate,LocalCandidate,RuntimeAdapters} from "./runtime-types.cjs";

export const judgeReadinessReasons = {
  unavailable: "Judge model unavailable. Its runtime did not list the pinned judge. Reconnect the runtime or choose another grader version.",
  unloaded: "Judge model on disk. Load the pinned judge in Local runtimes, then try again.",
  unverified: "Judge readiness unverified. DASH could not prepare a chat turn with the pinned judge. Check the runtime and its chat template.",
  native: "Native decision judge unavailable or unverified. Check the decision server, protocol and pinned checkpoint.",
} as const;
export type JudgeIssue = keyof typeof judgeReadinessReasons;
export const skippedJudgeReason = (issue:JudgeIssue) => judgeReadinessReasons[issue]+" The operator continued without this score.";
export const historicalOpenFailure = "LM Studio could not open the judge model. Check Local runtimes.";
export const historicalOpenExplanation = "Judge model unavailable for this assessment. LM Studio could not open the pinned judge. Check Local runtimes, then grade the saved response.";

export function judgeRouteKey(g:GraderSpec):string|undefined {
  if(g.judge) {
    const j=g.judge;
    return JSON.stringify([j.provider,j.id,j.model,j.nativeKey,j.revision,j.nativePublisher,j.quantization]);
  }
  if(g.type==="decision" && g.decision.provider==="local") {
    const d=g.decision;
    return JSON.stringify(["decision",d.endpoint,d.protocol ?? "systemone",d.model,d.fallbackModel]);
  }
  return undefined;
}
export interface JudgeWarning { model:string; graders:string[]; issue:JudgeIssue }
export interface CheckedJudges { signature:string; issues:Map<string,JudgeIssue>; warnings:JudgeWarning[] }
export function judgeSetupSignature(graders:readonly GraderSpec[]):string {
  // Generated rubric versions receive their permanent IDs only when the run is saved.
  return JSON.stringify(graders.flatMap(g=>{
    const route=judgeRouteKey(g);
    return route ? [[route,g.id,g.name,g.type,g.version,g.criteria,g.threshold]] : [];
  }));
}
type ReadinessAdapters=Pick<RuntimeAdapters,"discover"|"probeChatJudge">;
export async function checkRunJudges(graders:readonly GraderSpec[],adapters:ReadinessAdapters,signal:AbortSignal,candidates:readonly Candidate[]):Promise<CheckedJudges> {
  const routes=new Map<string,GraderSpec[]>();
  for(const g of graders){
    const key=judgeRouteKey(g);
    if(!key)continue;
    const group=routes.get(key);
    if(group)group.push(g);else routes.set(key,[g]);
  }
  const hasLocalCandidate=candidates.some(c=>c.provider==="lmstudio" || c.provider==="ollama");
  const verifyIdentities=graders.some(g=>g.judge || g.type==="decision" && hasLocalCandidate);
  let live:LocalCandidate[]=[];
  if(verifyIdentities){
    try{live=(await adapters.discover()).filter(s=>s.online).flatMap(s=>s.models);}
    catch{signal.throwIfAborted();throw Error("DASH could not read local judge inventory. Refresh Local runtimes and try again. No candidate requests were sent.");}
  }
  signal.throwIfAborted();
  if(verifyIdentities){
    const currentCandidates=candidates.map(candidate=>live.find(m=>candidate.id===m.id && candidate.provider===m.provider) ?? candidate);
    const conflict=independentJudgeIssue(graders,live,currentCandidates);
    if(conflict)throw Error(conflict+" No candidate requests were sent.");
  }
  const issues=new Map<string,JudgeIssue>(),warnings:JudgeWarning[]=[];
  for(const [key,group] of routes){
    const g=group[0],pin=g.judge;
    let issue:JudgeIssue|undefined;
    let model:string;
    if(pin){
      model=pin.model;
      const registration=live.find(m=>m.provider===pin.provider && m.id===pin.id);
      if(!registration)issue="unavailable";
      else{
        const changed=judgeRegistrationIssue(g,[registration]);
        if(changed)throw Error(changed+" No candidate requests were sent.");
        if(pin.provider==="lmstudio"){
          if(registration.loaded===false)issue="unloaded";
          else if(adapters.probeChatJudge){
            try{await adapters.probeChatJudge(registration,AbortSignal.any([signal,AbortSignal.timeout(5000)]));}
            catch{signal.throwIfAborted();issue="unverified";}
          }else if(registration.loaded!==true)issue="unverified";
        }
      }
    }else if(g.type==="decision"){
      model=g.decision.model;
      try{await checkLocalDecision(g.decision,AbortSignal.any([signal,AbortSignal.timeout(5000)]));}
      catch{signal.throwIfAborted();issue="native";}
    }else continue;
    signal.throwIfAborted();
    if(issue){issues.set(key,issue);warnings.push({model,graders:group.map(item=>item.name),issue});}
  }
  return {signature:judgeSetupSignature(graders),issues,warnings};
}
