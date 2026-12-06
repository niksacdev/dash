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
  releasePath:z.string().min(1).max(1000).startsWith("/").optional(),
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

// Never let a deployment catalog or an adapter transfer the connection's
// credentials to a different origin. The locator itself is supplied by trusted adapter code.
export function verifiedReleaseEndpoint(root:string,digest:string,locate:(root:string,digest:string)=>string):string {
  if(!agentDigest.safeParse(digest).success)throw Error("The owner published an invalid release digest.");
  const release=locate(root,digest);
  const base=new URL(root),url=new URL(release);
  const local=["localhost","127.0.0.1","[::1]"].includes(base.hostname);
  if(base.origin!==url.origin || (base.protocol!=="https:" && !(local && base.protocol==="http:")) ||
      base.username || base.password || base.search || base.hash || url.username || url.password || url.search || url.hash ||
      url.href!==release || base.href===url.href)
    throw Error("The selected agent release must use a distinct address on its registered origin.");
  return release;
}
export function matchesSavedAgentVersion(flow:AgentFlow,endpoint:string,revision:unknown):boolean {
  if(!flow.releasePath)return matchesAgentVersion(flow,endpoint,revision);
  try {
    return flow.digest===revision && verifiedReleaseEndpoint(flow.endpoint,flow.digest,root=>new URL(root).origin+flow.releasePath)===endpoint;
  }catch{return false;}
}

export function matchesAgentVersion(flow:AgentFlow,endpoint:string,revision:unknown):boolean {
  try{return revision===flow.digest && pinnedAgentEndpoint(flow.endpoint,flow.digest)===endpoint;}
  catch{return false;}
}
