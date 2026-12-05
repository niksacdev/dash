import {readBundledAgentRegistry} from "../lib/bootstrap-catalog.cjs";
import {readAgentSources,type AgentDefinition,type AgentRegistry} from "./definitions.cjs";

export {domains,isDomain,isRecord,readSources,agentPin,decodeAgentPin} from "./definitions.cjs";
export type {Domain,Role,Source,AgentPin,AgentDefinition,DomainAgent,AgentRegistry} from "./definitions.cjs";

export const bundledAgents=readBundledAgentRegistry();
export function readAgentRegistry(directory?:string):AgentRegistry {
  return directory===undefined ? bundledAgents : readAgentSources(directory).registry;
}
export function loadAgent(id:string):AgentDefinition {return bundledAgents.get(id);}
