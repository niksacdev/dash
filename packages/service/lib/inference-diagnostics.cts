import type {RunData,RunResult} from "./run-types.cjs";
import {hasRecordedFinalAnswer,isNormalModelStop} from "./run-types.cjs";
import type {UiInferenceDiagnostics,UiPairedVerdicts,UiReportMetric} from "../contracts/report-types.cjs";

const lengthStops=new Set(["length","max_tokens","maxPredictedTokensReached","contextLengthReached"]);
const otherKnownStops=new Set(["content_filter","function_call","tool_calls","tool_use","toolUse","aborted","error","userStopped"]);

function terminalAgentTrace(row:RunResult):boolean {
  const agent=row.agent;
  return !row.dispatchState && !!agent?.remoteRunId && agent.traceCoverage==="complete" &&
    (agent.status==="completed" || agent.status==="failed" || agent.status==="cancelled");
}

function lastAgentStop(row:RunResult):string|undefined {
  if(!terminalAgentTrace(row) || !row.agent?.turns?.length)return;
  const last=Math.max(...row.agent.turns.map(turn=>turn.turn));
  const matches=row.agent.turns.filter(turn=>turn.turn===last);
  return matches.length===1?matches[0].stopReason:undefined;
}

/** Counts only matching candidate/case coordinates. Optional ratios require actual denominator evidence. */
export function inferenceDiagnostics(run:RunData):UiInferenceDiagnostics[] {
  const assigned=new Set(run.manifest.caseIds);
  const byCandidate=new Map<string,Map<string,RunResult>>();
  for(const row of run.results){
    if(!assigned.has(row.caseId))continue;
    let cases=byCandidate.get(row.candidateId);
    if(!cases){cases=new Map();byCandidate.set(row.candidateId,cases);}
    cases.set(row.caseId,row);
  }
  return run.manifest.candidates.map(candidate=>{
    let confirmedAnswers=0,known=0,length=0,measured=0,reached=0,checked=0,valid=0;
    let admittedCases=0,completeCases=0,observed=0,successful=0;
    for(const row of byCandidate.get(candidate.id)?.values() ?? []){
      if(hasRecordedFinalAnswer(row))confirmedAnswers++;
      if(candidate.kind==="agent" && row.agent?.remoteRunId){
        admittedCases++;
        if(terminalAgentTrace(row)){
          completeCases++;
          for(const action of row.agent.actions){
            if(action.phase==="started")continue;
            observed++;
            if(action.phase==="completed")successful++;
          }
        }
      }
      if(row.dispatchState)continue;
      // Some adapters synthesize finishReason from the token limit or a successful HTTP response.
      const reason=candidate.kind==="agent"?lastAgentStop(row):candidate.kind==="model"?row.reportedFinishReason:undefined;
      if(reason && (lengthStops.has(reason) || isNormalModelStop(reason) || otherKnownStops.has(reason))){
        known++;
        if(lengthStops.has(reason))length++;
      }
      // Bench dispatches outputReserve as maxTokens, including an automatically chosen reserve.
      const cap=row.guardrail?.outputReserve, tokens=row.telemetry?.output_tokens;
      if(candidate.kind==="model" && row.guardrail?.status!=="blocked" && row.guardrail?.status!=="not-applicable" && typeof cap==="number" && cap>0 && Number.isSafeInteger(cap) &&
          typeof tokens==="number" && tokens>=0 && Number.isSafeInteger(tokens)){
        measured++;
        if(tokens>=cap)reached++;
      }
      if(row.structuredOutputCheck){
        checked++;
        if(row.structuredOutputCheck.valid)valid++;
      }
    }
    return {candidateId:candidate.id,assignedCases:assigned.size,confirmedAnswers,
      ...(known>0 && {stopReasons:{known,length}}),...(measured>0 && {outputBudget:{measured,reached}}),
      ...(checked>0 && {structuredOutput:{checked,valid}}),...(admittedCases>0 && {agentTraces:{admittedCases,completeCases,
        ...(observed>0 && {toolClosures:{observed,successful}})}})};
  });
}

/** Changes are measured for the second candidate against the first, on the same criterion and case. */
export function pairedVerdicts(metrics:readonly UiReportMetric[],candidateIds:readonly string[],caseIds:readonly string[]):UiPairedVerdicts[] {
  if(candidateIds.length!==2 || candidateIds[0]===candidateIds[1])return [];
  const assigned=new Set(caseIds);
  const verdicts:UiPairedVerdicts[]=[];
  for(const metric of metrics){
    if(metric.informational || metric.comparisonIssue || !metric.pairedCases)continue;
    let gained=0,lost=0,unchanged=0;
    const seen=new Set<string>();
    for(const row of metric.caseScores ?? []){
      if(!assigned.has(row.caseId) || seen.has(row.caseId) || row.values.length!==2)continue;
      seen.add(row.caseId);
      const first=row.values.find(value=>value.candidateId===candidateIds[0]);
      const second=row.values.find(value=>value.candidateId===candidateIds[1]);
      if(!first || !second || first.score===null || second.score===null || typeof first.pass!=="boolean" || typeof second.pass!=="boolean")continue;
      if(first.pass===second.pass)unchanged++;
      else if(second.pass)gained++;
      else lost++;
    }
    const paired=gained+lost+unchanged;
    if(paired)verdicts.push({metricId:metric.id,paired,gained,lost,unchanged});
  }
  return verdicts;
}
