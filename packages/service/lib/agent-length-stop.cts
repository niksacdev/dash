import type {RunResult} from "./run-types.cjs";

export const agentNoAnswer="The agent ended without a completed answer. Inspect the host run and its observed tool actions.";
export const agentLengthStop="The last recorded model turn reached a generation or context length limit. The agent returned no final answer. Check the deployment’s token limits before trying a new run.";

type NoAnswerResult=Pick<RunResult,"agent"|"output"|"dispatchState"|"error">;

export function lastFailedTurn(result:NoAnswerResult) {
  const agent=result.agent;
  if(result.error && result.error!==agentNoAnswer && result.error!==agentLengthStop)return;
  if(result.output!==null || result.dispatchState || agent?.status!=="failed" || agent.traceCoverage!=="complete" ||
    !agent.remoteRunId || !agent.servedRevision || !agent.turns?.length)return;
  const lastNumber=Math.max(...agent.turns.map(t=>t.turn));
  const last=agent.turns.filter(t=>t.turn===lastNumber);
  return last.length===1?last[0]:undefined;
}

export function lastLengthLimitedTurn(result:NoAnswerResult) {
  const last=lastFailedTurn(result);
  return last?.stopReason==="length"?last:undefined;
}
