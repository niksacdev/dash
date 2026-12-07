import {agentNoAnswer,agentLengthStop} from "./agent-length-stop.cjs";
import {AgentCredentialExposure} from "./runtime-types.cjs";
import {historicalOpenFailure,historicalOpenExplanation,judgeReadinessReasons,skippedJudgeReason,type JudgeIssue} from "./judge-readiness.cjs";
import {invalidCheckpointVerdict,missingExpectedAnswer} from "./grading-errors.cjs";
import {graderRequiredEvidence,type RecordedAssessment} from "./grader-types.cjs";
import type {RunDetail} from "./run-types.cjs";
import {httpGuidance,operatorProviderMessage,templateAdvice,visualIdentityChanged,visualIdentityMissing} from "./provider-errors.cjs";

const opaqueProviderError="Model endpoint did not return a confirmed successful response.";
const knownMessages=new Set([
  templateAdvice,visualIdentityChanged,visualIdentityMissing,new AgentCredentialExposure().message,new AgentCredentialExposure("pi").message,
  "Preparation canceled before candidate inference was sent.",
  "Observation canceled after dispatch. The final candidate response is unknown.",
  "Observation interrupted after dispatch. The final candidate response is unknown.",
  "Dispatch was checkpointed without a final response. The final candidate response is unknown.",
  "Agent dispatch was recorded without a final answer. Check the saved host run before starting another attempt.",
  "DASH could not confirm the agent’s final answer. Inspect the host run before starting another attempt.",
  agentNoAnswer,agentLengthStop,
  "The agent completed with an empty response.",
  "Hermes refused this profile key. Check the registered profile address and its key.",
  "Hermes is at its concurrent-run limit. Wait for a lane to finish before starting another evaluation.",
  "Hermes needs a fresh case session and a public task within 1 MiB.",
  "The Hermes profile or its tool-event capability changed. Refresh its registration before running.",
  "The Hermes gateway could not be reached. Check its address and profile key.",
  "Enter this Hermes profile’s bearer key before connecting.",
  "The agent gateway refused this profile key. Check the registered profile address and its key.",
  "The agent gateway is at its concurrent-run limit. Wait for a lane to finish before starting another evaluation.",
  "The Pi gateway did not confirm the selected provider and case session. Inspect the gateway before retrying.",
  "The Pi response contained private reasoning markers. DASH withheld the answer. Check the owner’s output projection before running again.",
  "Enter this agent profile’s bearer key before connecting.",
  "This agent revision is unavailable. Refresh its versions and select an available deployment.",
  "The owner no longer advertises the selected agent revision. Refresh its versions before running.",
  "The agent profile or its tool-event capability changed. Refresh its registration before running.",
  "The agent needs a fresh case session and a public task within 1 MiB.",
  "The agent gateway could not be reached. Check its address and profile key.",
  "Provider completed without visible response content.",
  "The runtime reported input usage above the approved cap.",
  "The local runtime could not verify the input token count. Check its connection and model template.",
  "Provider disconnected before completing the response",
  "Provider returned malformed JSON.",
  "Provider returned an invalid JSON object.",
  "Provider returned an empty response body.",
  "Provider returned an empty streaming response.",
  "Provider response exceeds the permitted size.",
  "Model provider reported an error during generation. Check the server activity before starting another request.",
  "LM Studio prediction failed. Check the model and server activity before starting another request.",
  "LM Studio input measurement timed out. Check the local runtime and retry.",
]);

// A saved provider string has lost its original error type. Rebuild status messages
// from finite fields; never forward trailing HTTP bodies or arbitrary SDK exceptions.
export function publicProviderError(error:string):string {
  if (knownMessages.has(error)) return error;
  const compatible=/^Model endpoint returned HTTP ([1-5]\d{2})(?=$|[.:\s])/.exec(error);
  if (compatible) return "Model endpoint returned HTTP "+compatible[1];
  const local=/^(LM Studio|Ollama) (\/(?:api\/v1\/chat|v1\/chat\/completions|api\/chat)) returned HTTP ([1-5]\d{2})(?=$|[.:\s])/.exec(error);
  if (local) {
    const prefix=local[1]+" "+local[2]+" returned HTTP "+local[3]+". ";
    return prefix+(error===prefix+templateAdvice ? templateAdvice : httpGuidance(Number(local[3])));
  }
  if (/^(?:LM Studio|Ollama) (?:refused the local connection\. Start the local server and refresh Local runtimes\.|connection failed\. Check Local runtimes and the server activity\.)$/.test(error) ||
    /^LM Studio stopped the prediction \((failed|modelUnloaded|userStopped)\)\.$/.test(error) ||
    /^The runtime reported \d+ output tokens above its \d+-token allocation\.$/.test(error) ||
    /^LM Studio reported (?:unknown|\d+) input tokens after verifying \d+\. The run cannot be scored\. Check the model's runtime and template\.$/.test(error))
    return error.trimEnd();
  if (error.endsWith(" "+templateAdvice) && knownMessages.has(error.slice(0,-templateAdvice.length-1))) return error;
  const limit=/^Output stopped at the generation or context limit(?: after \d+ generated tokens)? \(output allocation \d+\)/.exec(error);
  return limit ? limit[0]+". The partial response was saved without a score." : opaqueProviderError;
}

function exportManifest(manifest:RunDetail["manifest"]) {
  const failure=manifest.guardrailFailure;
  // The tokenizer exception path in historical profiles stored the raw SDK reason in both fields.
  if (!failure || failure.source!=="LM Studio local runtime") return manifest;
  const candidate=manifest.candidates.find(c=>c.id===failure.candidateId);
  if (!candidate) return manifest;
  const base="LM Studio could not count the complete input for "+candidate.model+". Check its connection and chat template, or remove the input cap.";
  const known=[
    base,base+" "+templateAdvice,
    "Load "+candidate.model+" in LM Studio before using an input cap, or remove the cap.",
    "LM Studio returned an invalid input count for "+candidate.model+".",
    candidate.model+" needs "+failure.inputTokens+" input tokens after applying its chat template. The cap is "+failure.requestedInputCap+". Shorten the input or raise the cap.",
  ];
  const message=known.includes(failure.message) ? failure.message :
    failure.message.startsWith(base) ? base : publicProviderError(failure.message);
  return {...manifest,guardrailFailure:{...failure,message},
    ...(manifest.error && {error:candidate.model+" · "+failure.caseId+" — "+message})};
}

const knownGradingFailures=new Set([
  invalidCheckpointVerdict,
  historicalOpenExplanation,...(Object.keys(judgeReadinessReasons) as JudgeIssue[]).map(skippedJudgeReason),
  "No response was recorded.","No output was available for scoring.","The scenario check has no score.",
  "The selected grader has no assessment for this case.","The grader did not return a valid score.",
  "The native Opik metric receipt does not match the pinned grader.","The decision request does not match the pinned grader.",
  "No decision-model response was recorded.","The decision response could not be verified against the pinned grader.",
  "The recorded grade does not agree with the raw probability and pinned cutoffs.",
  "The disposition rule needs an unambiguous JSON answer. Use a reviewed rubric for a prose answer.",
  "This run has no explicit JSON output contract.","The runtime did not report a recognized final stop reason.",
  missingExpectedAnswer,
  "Grading canceled.","Grading timed out. Inspect the judge connection and response budget.",
  "The judge stopped before completing its verdict. Inspect the judge output budget and case size.",
  "The judge returned invalid JSON. Check its prompt template and structured-output support.",
  "The judge verdict requires a numeric score and a written rationale.",
  "Judge returned an invalid score or rationale.","The Opik judge returned no rationale.",
  "This rubric requires a case reference. The case is unscored.",
  "This rubric requires an observed agent trajectory. The case is unscored.",
  "The agent reported the same model as the pinned judge. Choose an independent judge and regrade the saved answer.",
  "The agent host did not supply a complete tool history. The final answer can be graded separately.",
  "Hallucination requires a nonempty case reference for grounding.",
  "Allow this operation to send grading evidence to OpenRouter first.",
  "This decision criterion requires a reference answer. The case has none.",
  "This decision criterion requires an observed agent trajectory. The case has none.",
  "Decision model refused to assess the criterion.",
  "Decision server did not return the named criterion with a valid probability and model identity.",
  "The judge did not return a usable verdict. Check the local judge connection, prompt template and response budget.",
]);

function publicAssessmentReason(a:RecordedAssessment):string {
  if(a.value!==null || a.pass!==null || !["judge","opik","opik-metric","decision"].includes(a.engine) ||
    knownGradingFailures.has(a.reason)) return a.reason;
  const d=a.decision;
  if (a.engine==="decision" && d && d.probabilityYes>d.failAt && d.probabilityYes<d.passAt)
    return "P(criterion met) = "+d.probabilityYes+", between the fail threshold of "+d.failAt+" and the pass threshold of "+d.passAt+". Review this case.";
  const safe=publicProviderError(a.reason);
  return safe===opaqueProviderError ? "No score was recorded. Inspect the pinned grader and its required evidence in the local workspace." : safe;
}

export function exportDiagnostics(run:Pick<RunDetail,"manifest"|"results"|"report"|"assessments"|"hasQuickExpectedAnswer"|"hasPrivateQuickEvidence">) {
  const manifest=exportManifest(run.manifest);
  // A successful judge can quote the private answer verbatim, including in a cached report.
  const pinned=new Map(manifest.graders.map(g=>[g.id,g]));
  const privateGraders=new Set<string>();
  if(manifest.mode==="quick" && (run.hasPrivateQuickEvidence || run.hasQuickExpectedAnswer)){
    const ids=new Set([...pinned.keys(),...run.assessments.map(a=>a.graderId)]);
    for(const id of ids){
      // A grader attached later from the trace can also receive the held-out answer.
      const definition=pinned.get(id);
      if(!definition || graderRequiredEvidence(definition).includes("reference"))privateGraders.add(id);
    }
  }
  const localOnly="Inspect the grading reason locally. This run contains a private expected answer.";
  const fixtures=new Set(manifest.candidates.filter(c=>c.provider==="fixture").map(c=>c.id));
  // Several assessments may exist for one case and grader. Change only a matching diagnostic copy.
  const replacements=new Map<string,string>();
  const key=(candidate:string,caseId:string,grader:string|null,reason:string)=>JSON.stringify([candidate,caseId,grader,reason]);
  const results=run.results.map(source=>{
    // The owner authorizes the typed tool projection for local trace inspection.
    let result=source;
    if(source.agent){
      const {publicRationale:_localExplanation,actions,turns,...receipt}=source.agent;
      result={...source,agent:{...receipt,actions:actions.map(({evidence:_evidence,section:_section,request:_request,handoff:_child,...action})=>action),
        ...(turns && {turns:turns.map(({publicNote:_localNote,offeredTools:_offered,receivedToolResults:_received,requestedTools:_requested,...turn})=>turn)})}};
    }
    if (!result.error || fixtures.has(result.candidateId)) return result;
    const error=publicProviderError(result.error);
    if(error===result.error) return result;
    replacements.set(key(result.candidateId,result.caseId,null,result.error),error);
    return {...result,error};
  });
  const assessments=run.assessments.map(({gdpvalCheckpoints:_localItemReceipts,...a})=>{
    const reason=privateGraders.has(a.graderId) ? localOnly : publicAssessmentReason(a);
    if(reason===a.reason) return a;
    replacements.set(key(a.candidate,a.caseId,a.graderId,a.reason),reason);
    return {...a,reason};
  });
  // Developer findings can cite locally authorized specialist tool results and trace positions.
  const report=run.report ? {...run.report} : null;
  if(report){delete report.agentReview;delete report.agentReviewVersion;}
  if (!report || (!replacements.size && !privateGraders.size)) return {manifest,results,assessments,report};
  const metrics=report.metrics.map(metric=>({...metric,caseScores:metric.caseScores.map(row=>
    ({...row,values:row.values.map(value=>{
      if(privateGraders.has(metric.id)) return {...value,reason:localOnly};
      if(value.score!==null) return value;
      const reason=replacements.get(key(value.candidateId,row.caseId,metric.id,value.reason)) ??
        replacements.get(key(value.candidateId,row.caseId,null,value.reason));
      return reason ? {...value,reason} : value;
    })})
  )}));
  return {manifest,results,assessments,report:{...report,metrics}};
}

function operatorFailure(reason:string,kind:"candidate"|"grader",decision?:{probabilityYes?:number;failAt:number;passAt:number}) {
  if(kind==="grader"){
    if(reason===historicalOpenFailure)return historicalOpenExplanation;
    if(knownGradingFailures.has(reason))return reason;
    const p=decision?.probabilityYes;
    if(p!==undefined && decision && p>decision.failAt && p<decision.passAt)
      return "P(criterion met) = "+p+", between the fail threshold of "+decision.failAt+" and the pass threshold of "+decision.passAt+". Review this case.";
  }
  const safe=publicProviderError(reason);
  if(safe!==opaqueProviderError)return operatorProviderMessage(safe);
  return kind==="candidate" ? safe+" Check the model runtime and inspect the saved case before starting another request." :
    "No score was recorded. Check the pinned grader, its required evidence and the evaluator connection before grading the saved answer.";
}

function operatorAssessment<T extends RecordedAssessment>(a:T):T {
  if(a.value!==null && typeof a.pass==="boolean")return a;
  const reason=operatorFailure(a.reason,"grader",a.decision);
  return reason===a.reason?a:{...a,reason};
}

// Historical snapshots may have copied SDK exceptions into case and report records independently.
export function operatorRunDetail(run:RunDetail):RunDetail {
  const failed=new Map<string,string>();
  const key=(candidate:string,caseId:string)=>JSON.stringify([candidate,caseId]);
  const results=run.results.map(result=>{
    if(!result.error && !result.gradingError)return result;
    const error=result.error && operatorFailure(result.error,"candidate");
    if(error)failed.set(key(result.candidateId,result.caseId),error);
    return {...result,...(error && {error}),...(result.gradingError && {gradingError:operatorFailure(result.gradingError,"grader")})};
  });
  const report=run.report && {...run.report,metrics:run.report.metrics.map(metric=>({...metric,caseScores:metric.caseScores.map(row=>({
    ...row,values:row.values.map(cell=>cell.score!==null && typeof cell.pass==="boolean" ? cell : {...cell,reason:
      (!metric.informational && failed.get(key(cell.candidateId,row.caseId))) || operatorFailure(cell.reason,"grader",cell.decision)})
  }))}))};
  return {...run,manifest:exportManifest(run.manifest),results,report,assessments:run.assessments.map(operatorAssessment),
    ...(run.savedReviews && {savedReviews:run.savedReviews.map(review=>({...review,grades:review.grades.map(operatorAssessment)}))})};
}
