import {agentEndpoint,discoverAgent,checkAgent,invokeAgent} from "./agent-provider.cjs";
import type {AgentProvider,AgentProviderAdapter,AgentProviderRegistry} from "./agent-providers.cjs";
import {pinnedAgentEndpoint} from "./agent-versions.cjs";
import type {RuntimeAdapters} from "./runtime-types.cjs";

// Pi and Hermes both implement this owner's Runs protocol. Another native
// protocol supplies its own adapter and returns the same public case receipt.
function runsAdapter(provider:AgentProvider):AgentProviderAdapter {
  return {endpoint:agentEndpoint,releaseEndpoint:pinnedAgentEndpoint,discover:(endpoint,key,signal)=>discoverAgent(endpoint,key,signal,provider),check:checkAgent,invoke:invokeAgent};
}
export const agentProviderAdapters:AgentProviderRegistry={pi:runsAdapter("pi"),hermes:runsAdapter("hermes")};

export function agentRuntimeOperations(registry:AgentProviderRegistry):Required<Pick<RuntimeAdapters,"agentProviderAdapters"|"checkAgent"|"invokeAgent">> {
  return {agentProviderAdapters:registry,
    checkAgent:(candidate,key,signal)=>registry[candidate.provider].check(candidate,key,signal),
    invokeAgent:(candidate,input,options)=>registry[candidate.provider].invoke(candidate,input,options)};
}
