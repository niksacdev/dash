import {z} from "zod";
import {lengthStopExperiment} from "./trace-improvement.cjs";
import {lastLengthLimitedTurn} from "./agent-length-stop.cjs";
import {publicAgentMetadata} from "./agent-public-text.cjs";
import {invalidCheckpointVerdict} from "./grading-errors.cjs";
import type {AgentRunReceipt,SpecialistHandoff} from "./runtime-types.cjs";
import {hasRecordedFinalAnswer,parseCandidateJson,structuredAnswerPolicy,type RunData,type RunResult} from "./run-types.cjs";
import type {UiReportMetric} from "../contracts/report-types.cjs";

const evidence = z.object({caseId:z.string(),traceId:z.string(),turn:z.int().positive().optional(),
  ledger:z.enum(["paid","open","missing"]).optional(),reply:z.enum(["prior_payment","no_prior_payment","no_record"]).optional(),
  event:z.int().nonnegative().optional(),tool:z.string().optional(),score:z.number().min(0).max(1).optional()});
const group = z.object({
  kind:z.enum(["length-stop","tool-failure","specialist-no-reply","specialist-invalid-reply","specialist-conflict","output-contract","below-threshold","checkpoint-verdict"]),
  metricId:z.string().optional(),caseCount:z.int().positive(),change:z.string(),retest:z.string(),
  examples:z.array(evidence).min(1).max(3),
});
export const agentReviewLane = z.object({candidateId:z.string(),assigned:z.int().nonnegative(),
  verifiedTraces:z.int().nonnegative(),findings:z.array(group)});
export type AgentReviewLane = z.infer<typeof agentReviewLane>;
type Group=z.infer<typeof group>;
type Evidence=z.infer<typeof evidence>;

function record(groups:Map<string,Group>,kind:Group["kind"],example:Evidence,change:string,retest:string,metricId?:string) {
  const key=JSON.stringify([kind,metricId]);
  const prior=groups.get(key);
  if(prior){
    prior.caseCount++;
    if(prior.examples.length<3)prior.examples.push(example);
  } else groups.set(key,{kind,...(metricId && {metricId}),caseCount:1,examples:[example],change,retest});
}

/** Prove receipt within the child session. The parent and child can reuse the same call or turn numbers. */
function receivedLedgerResult(child:SpecialistHandoff) {
  const input=child.steps.findIndex(step=>step.kind==="input" && step.invoiceId===child.invoiceId);
  if(input<0 || child.steps.some(step=>step.kind==="input" && step.invoiceId!==child.invoiceId))return;
  const calls=child.steps.filter(step=>step.kind==="lookup");
  if(calls.length!==2)return;
  const [start,end]=calls;
  if(start.status!=="started" || (end.status!=="paid" && end.status!=="open" && end.status!=="missing") ||
      start.invoiceId!==child.invoiceId || end.invoiceId!==child.invoiceId || start.callId!==end.callId || start.turn!==end.turn)return;
  const turns=child.steps.filter(step=>step.kind==="model");
  if(new Set(turns.map(t=>t.turn)).size!==turns.length)return;
  const issuers=turns.filter(t=>t.requestedCallIds?.includes(end.callId));
  const receivers=turns.filter(t=>t.receivedCallIds?.includes(end.callId));
  if(issuers.length!==1 || issuers[0].turn!==start.turn || child.steps.indexOf(issuers[0])<=input ||
      child.steps.indexOf(issuers[0])>=child.steps.indexOf(start) || !receivers.length ||
      receivers.some(t=>t.turn<=end.turn || child.steps.indexOf(t)<=child.steps.indexOf(end)))return;
  return end.status;
}

function specialistFindings(agent:AgentRunReceipt,groups:Map<string,Group>,ref:Evidence) {
  const explained=new Set<number>(),recorded=new Set<Group["kind"]>();
  for(const start of agent.actions){
    const child=start.handoff;
    if(!child || !start.callId || start.phase!=="started" || start.tool!=="delegate_ledger_review")continue;
    const pair=agent.actions.filter(event=>event.callId===start.callId);
    if(pair.length!==2 || pair[0]!==start || pair[1].seq<=start.seq || pair[1].tool!==start.tool)continue;
    const end=pair[1],ledger=receivedLedgerResult(child);
    if(!ledger || agent.actions.filter(a=>a.seq===end.seq).length!==1)continue;
    const expected={paid:"prior_payment",open:"no_prior_payment",missing:"no_record"}[ledger];
    let kind:Group["kind"];
    if(child.status==="failed" && end.phase==="failed")
      kind=child.failureReason==="invalid_reply"?"specialist-invalid-reply":"specialist-no-reply";
    else if(child.status==="completed" && end.phase==="completed" && child.reply && child.reply!==expected)
      kind="specialist-conflict";
    else continue;
    explained.add(end.seq);
    if(recorded.has(kind))continue;
    recorded.add(kind);
    const change=kind==="specialist-conflict"?
      "Inspect how the specialist maps the observed ledger state to its reply. Test that mapping before changing the coordinator.":
      kind==="specialist-invalid-reply"?
      "The owner rejected the specialist’s reply after its model received the ledger result. Check the specialist’s output against the coordinator’s required reply format.":
      "The specialist received the ledger result and ended without a verified reply. Inspect the specialist’s final turn and the owner’s reply validation.";
    record(groups,kind,{...ref,event:end.seq,ledger,...(child.reply && {reply:child.reply})},change,
      "Replay a paid invoice, an open invoice and a missing invoice. Check each lookup against the specialist’s reply, then verify the coordinator’s decision with the original grader.");
  }
  return explained;
}

/** Each finding describes a case once. Trace IDs and case coordinates must independently identify the same saved result. */
export function agentReportFindings(run:RunData,metrics:readonly UiReportMetric[]):AgentReviewLane[]|undefined {
  const agents=run.manifest.candidates.filter(c=>c.kind==="agent");
  if(!agents.length || run.manifest.fixture)return;
  const assigned=new Set(run.manifest.caseIds);
  const traceIds=new Set<string>(),ambiguous=new Set<string>();
  const lanes=new Map(agents.map(candidate=>[candidate.id,{rows:new Map<string,RunResult|null>(),candidate,
    groups:new Map<string,Group>(),verifiedTraces:0}]));
  for(const result of run.results){
    if(traceIds.has(result.trace.id))ambiguous.add(result.trace.id);
    traceIds.add(result.trace.id);
    const rows=lanes.get(result.candidateId)?.rows;
    if(rows && assigned.has(result.caseId))rows.set(result.caseId,rows.has(result.caseId)?null:result);
  }
  for(const lane of lanes.values()){
    for(const [caseId,result] of lane.rows){
      if(!result || !result.trace.id || ambiguous.has(result.trace.id) || result.trace.runId!==run.manifest.id ||
          result.trace.caseId!==caseId || result.trace.candidateId!==lane.candidate.id){
        lane.rows.set(caseId,null);
        continue;
      }
      const agent=result.agent;
      if(agent && (agent.provider!==lane.candidate.provider || (agent.servedRevision && lane.candidate.flow &&
          agent.servedRevision!==lane.candidate.flow.digest))){
        lane.rows.set(caseId,null);
        continue;
      }
      if(!agent || !agent.remoteRunId || !agent.servedRevision ||
          agent.servedRevision!==(lane.candidate.flow?.digest ?? lane.candidate.revision) || result.dispatchState ||
          agent.traceCoverage!=="complete" || !["completed","failed","cancelled"].includes(agent.status))continue;
      lane.verifiedTraces++;
      const ref={caseId,traceId:result.trace.id};
      const limited=lastLengthLimitedTurn(result);
      if(limited){
        const experiment=lengthStopExperiment(result);
        if(experiment)record(lane.groups,"length-stop",{...ref,turn:limited.turn},experiment.change,experiment.retest);
      }
      // A recovered failure can coexist with a correct answer. Count affected cases, including ones that recovered.
      const explained=specialistFindings(agent,lane.groups,ref);
      const failed=agent.actions.find(event=>event.phase==="failed" && !explained.has(event.seq));
      if(failed){
        const identified=agent.actions.filter(event=>event.seq===failed.seq).length===1;
        const tool=publicAgentMetadata(failed.tool) && /^[a-z][a-z0-9_.-]{0,59}$/i.test(failed.tool)?failed.tool:undefined;
        record(lane.groups,"tool-failure",{...ref,...(identified && {event:failed.seq}),...(tool && {tool})},
          "Inspect the failed call and how the agent handled its result. If the failure leaves the answer unsupported, test a fallback that reports the missing evidence.",
          "Replay the case with the tool available and with the same failure. Verify the final decision and its supporting evidence in both runs.");
      }
    }
  }
  const fieldChecks=new Set(run.manifest.graders.filter(g=>g.type==="field").map(g=>g.id));
  for(const metric of metrics){
    if(metric.informational || metric.comparisonIssue)continue;
    for(const row of metric.caseScores ?? [])for(const grade of row.values){
      const lane=lanes.get(grade.candidateId),result=lane?.rows.get(row.caseId);
      if(!lane || !result || !hasRecordedFinalAnswer(result))continue;
      const ref={caseId:row.caseId,traceId:result.trace.id};
      if(metric.method==="opik-judge" && grade.score===null && (grade.checkpointIncomplete || grade.reason.startsWith(invalidCheckpointVerdict))){
        record(lane.groups,"checkpoint-verdict",ref,
          "Check whether the pinned judge returns one permitted checkpoint score and supporting evidence.",
          "Re-grade the saved answer with the repaired grader. Verify that every selected checkpoint has a valid receipt before comparing the business score.",metric.id);
      }else if(grade.pass===false && grade.score!==null && grade.score<metric.threshold){
        if(fieldChecks.has(metric.id) && grade.fieldEvaluator===structuredAnswerPolicy && result.output){
          const parsed=parseCandidateJson(result.output);
          if(!parsed.ok && parsed.reason===grade.reason){
            record(lane.groups,"output-contract",{...ref,score:grade.score},
              "The pinned field grader could not read the final answer as unambiguous JSON. Have the agent emit one JSON object with unique keys and keep Markdown fences and explanatory text outside the response.",
              "Replay the same cases. Verify that the entire final answer parses, then compare its decision field against the original reference with the same grader.",metric.id);
            continue;
          }
        }
        record(lane.groups,"below-threshold",{...ref,score:grade.score},
          "Compare the saved answer with this criterion and its evidence. If the SME confirms the gap, revise how the agent handles that requirement.",
          "Replay the affected case and a case that previously passed with the same grader. Check the criterion score and the final answer on both.",metric.id);
      }
    }
  }
  return [...lanes.values()].map(({candidate,groups,verifiedTraces})=>({candidateId:candidate.id,assigned:assigned.size,
    verifiedTraces,findings:[...groups.values()]}));
}
