import {z} from "zod";

export const agentDigest=z.string().regex(/^[0-9a-f]{64}$/);
const text=(size:number)=>z.string().trim().min(1).max(size).regex(/^[^\u0000-\u001f\u007f]+$/);
const flowId=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/);
const versionSchema=z.strictObject({
  digest:agentDigest,label:text(120),model:text(240),description:text(640).optional(),
});
export const agentVersionIdentity=z.strictObject({schema:z.literal(1),flowId,digest:agentDigest});
export const agentVersionCatalog=z.strictObject({
  schema:z.literal(1),flowId,name:text(180),description:text(640),versions:z.array(versionSchema).max(32),
}).refine(c=>new Set(c.versions.map(v=>v.digest)).size===c.versions.length);
export type AgentVersionCatalog=z.infer<typeof agentVersionCatalog>;

export const savedAgentFlow=z.strictObject({
  id:flowId,name:text(180),description:text(640),endpoint:z.string().max(1000),digest:agentDigest,
  label:text(120),current:z.boolean(),available:z.boolean(),versionDescription:text(640).optional(),
}).refine(flow=>!flow.current || flow.available);
export type AgentFlow=z.infer<typeof savedAgentFlow>;

/** Owner-provided data can choose a content digest, never a credential destination. */
export function pinnedAgentEndpoint(root:string,digest:string):string {
  const origin=new URL(root).origin;
  if(root!==origin+"/v1" || !agentDigest.safeParse(digest).success)
    throw Error("Connect the agent flow using its root gateway URL.");
  return origin+"/p/"+digest+"/v1";
}

export function matchesAgentVersion(flow:AgentFlow,endpoint:string,revision:unknown):boolean {
  try{return revision===flow.digest && pinnedAgentEndpoint(flow.endpoint,flow.digest)===endpoint;}
  catch{return false;}
}
