import type {AgentCandidate,AgentInferenceResult,AgentInvokeOptions} from "./runtime-types.cjs";
import type {AgentVersionCatalog} from "./agent-versions.cjs";
import {z} from "zod";

export const agentProviders=["pi","hermes"] as const;
export const agentProvider=z.enum(agentProviders);
export type AgentProvider=z.infer<typeof agentProvider>;
export const agentProviderNames:Record<AgentProvider,string>={pi:"Pi",hermes:"Hermes"};

export const isAgentProvider=(value:unknown):value is AgentProvider=>agentProvider.safeParse(value).success;
export interface AgentDeploymentLimits {maxInputBytes:number}
export interface AgentDiscovery {
  model:string;
  toolEvidence?:boolean;
  reasoning?:boolean;
  toolEvents:boolean;
  keyRequired:boolean;
  limits?:AgentDeploymentLimits;
  catalog?:AgentVersionCatalog;
  version?:{flowId:string;digest:string};
}
export interface AgentProviderAdapter {
  endpoint(value:string):string;
  releaseEndpoint(root:string,digest:string):string;
  discover(endpoint:string,key:string,signal:AbortSignal):Promise<AgentDiscovery>;
  check(candidate:AgentCandidate,key:string|undefined,signal:AbortSignal):Promise<AgentDeploymentLimits|void>;
  invoke(candidate:AgentCandidate,publicInput:string,options:AgentInvokeOptions):Promise<AgentInferenceResult>;
}
export type AgentProviderRegistry=Readonly<Record<AgentProvider,AgentProviderAdapter>>;
