import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {hash} from "./content-hash.cjs";
import {agentProviderAdapters} from "./agent-provider-registry.cjs";
import {agentProvider,type AgentProvider,type AgentProviderAdapter,type AgentProviderRegistry} from "./agent-providers.cjs";
import {matchesSavedAgentVersion,verifiedReleaseEndpoint,savedAgentFlow,type AgentVersionCatalog} from "./agent-versions.cjs";
import type {AgentCandidate} from "./runtime-types.cjs";

const version = z.string().trim().max(120).refine(text => !/[\u0000-\u001f\u007f]/.test(text));
const connection = z.object({
  provider:agentProvider.default("hermes"),
  baseUrl: z.string().trim().min(1).max(1000),
  revision: version.optional(),
  key: z.string().max(8192).regex(/^[^\r\n]*$/),
}).strict();
const profile = z.string().trim().min(1).max(240).refine(text => !/[\u0000-\u001f\u007f]/.test(text));
const savedAgent = z.object({
  provider:agentProvider.default("hermes"),model: profile, endpoint: z.string().min(1).max(1000), revision: version.nullable(),
  toolEvents: z.boolean(), keyRequired: z.boolean(), flow:savedAgentFlow.optional(),
}).strict();
const agentId = (provider:AgentProvider,endpoint:string,model:string,digest?:string) => provider+"/" + hash(digest ? [endpoint,model,digest] : [endpoint,model]);

function normalizeConnection(adapter:AgentProviderAdapter,address:string):string {
  const endpoint=adapter.endpoint(address),entered=new URL(address),normalized=new URL(endpoint);
  const loopback=["localhost","127.0.0.1","[::1]"].includes(entered.hostname);
  if(entered.origin!==normalized.origin || (entered.protocol!=="https:" && !(loopback && entered.protocol==="http:")) ||
      entered.username || entered.password || entered.search || entered.hash || normalized.username || normalized.password || normalized.search || normalized.hash)
    throw Error("The agent connection must keep its registered origin. Use HTTPS for a remote gateway or HTTP on localhost.");
  return endpoint;
}
/** Registers an externally managed deployment. Credentials live only in this process. */
export class AgentEndpoints {
  readonly keys = new Map<string, string>();
  private readonly flowKeys=new Map<string,string>();
  private readonly connecting = new Set<string>();
  constructor(private readonly db:DatabaseSync, private readonly registry:AgentProviderRegistry=agentProviderAdapters) {
    db.exec("CREATE TABLE IF NOT EXISTS agent_endpoints(id TEXT PRIMARY KEY, definition TEXT NOT NULL)");
  }
  async connect(value:unknown):Promise<string> {
    const current=await this.register(value);
    if(!current)throw Error("This agent flow currently has no published versions. Ask its owner to deploy a revision, then refresh.");
    return current;
  }

  private async register(value:unknown):Promise<string|null> {
    const parsed = connection.safeParse(value);
    if (!parsed.success) throw Error("Enter the agent profile URL, an optional deployment revision and its session key.");
    const {provider,baseUrl,revision,key} = parsed.data;
    const adapter=this.registry[provider],endpoint=normalizeConnection(adapter,baseUrl);
    if (this.connecting.has(endpoint)) throw Error("Discovery is already in progress for this agent profile.");
    this.connecting.add(endpoint);
    try {
      const signal=AbortSignal.timeout(15000);
      const discovered = await adapter.discover(endpoint,key,signal);
      if(discovered.catalog)return await this.registerVersions(provider,endpoint,key,signal,discovered.catalog);
      if(discovered.version)throw Error("Connect the flow’s root gateway URL to discover this revision and its other deployments.");
      if(this.list().some(agent=>agent.provider===provider && agent.flow && (agent.flow.endpoint===endpoint || agent.endpoint===endpoint)))
        throw Error("This flow no longer publishes its version catalogue. Check its deployment and refresh the connection.");
      const identity = profile.safeParse(discovered.model);
      if (!identity.success || (key && revision?.includes(key))) throw Error("The owner returned an invalid profile identity or revision. Check the profile URL.");
      const id = agentId(provider,endpoint,identity.data);
      const definition = savedAgent.parse({
        provider,model:identity.data, endpoint, revision:revision || null, toolEvents:discovered.toolEvents, keyRequired:discovered.keyRequired || !!key,
      });
      this.write(id,definition);
      this.remember(id,key);
      return id;
    } finally {
      this.connecting.delete(endpoint);
    }
  }
  async refresh(value:unknown):Promise<string|null> {
    const input=connection.pick({baseUrl:true,provider:true}).safeParse(typeof value==="string"?{baseUrl:value}:value);
    if(!input.success)throw Error("Choose a registered agent flow to refresh.");
    const provider=input.data.provider,endpoint=normalizeConnection(this.registry[provider],input.data.baseUrl);
    const credentialId=provider+" "+endpoint;
    const previous=this.list().find(agent=>agent.provider===provider && agent.flow?.endpoint===endpoint);
    if(!previous)throw Error("Connect the agent flow before refreshing its versions.");
    if(previous.keyRequired && !this.flowKeys.has(credentialId))throw Error("Reconnect the agent flow with its session key to refresh available versions.");
    return this.register({provider,baseUrl:endpoint,key:this.flowKeys.get(credentialId) ?? ""});
  }

  private async registerVersions(provider:AgentProvider,endpoint:string,key:string,signal:AbortSignal,catalog:AgentVersionCatalog):Promise<string|null> {
    const definitions:{id:string;value:z.infer<typeof savedAgent>}[]=[];
    for(let start=0;start<catalog.versions.length;start+=4){
      const batch=await Promise.allSettled(catalog.versions.slice(start,start+4).map(async(version,index)=>{
        const pinned=verifiedReleaseEndpoint(endpoint,version.digest,this.registry[provider].releaseEndpoint);
        const live=await this.registry[provider].discover(pinned,key,signal);
        if(live.version?.digest!==version.digest || live.version.flowId!==catalog.flowId || live.model!==version.model || live.catalog)
          throw Error("A published agent version did not verify its deployment or native profile. Check the owner’s catalogue and refresh.");
        const value=savedAgent.parse({
          provider,model:live.model,endpoint:pinned,revision:version.digest,toolEvents:live.toolEvents,keyRequired:live.keyRequired || !!key,
          flow:{id:catalog.flowId,name:catalog.name,description:catalog.description,endpoint,releasePath:new URL(pinned).pathname,
            digest:version.digest,label:version.label,current:start+index===0,available:true,versionDescription:version.description},
        });
        return {id:agentId(provider,pinned,live.model,version.digest),value};
      }));
      for(const result of batch){
        if(result.status==="rejected")throw result.reason;
        definitions.push(result.value);
      }
    }
    const replacedPaths=new Set([endpoint,...definitions.map(d=>d.value.endpoint)]);
    const superseded:string[]=[];
    // One transaction publishes all verified versions together. Archived IDs remain usable in saved reports.
    const retired:AgentCandidate[]=[];
    this.db.exec("BEGIN IMMEDIATE");
    try{
      // Re-read within the write transaction to include registrations committed during network discovery.
      for(const agent of this.list()){
        if(agent.provider!==provider)continue;
        if(!agent.flow){
          if(replacedPaths.has(agent.endpoint)){
            superseded.push(agent.id);
            this.db.prepare("DELETE FROM agent_endpoints WHERE id=?").run(agent.id);
          }
          continue;
        }
        if(agent.flow.endpoint!==endpoint)continue;
        if(agent.flow?.id!==catalog.flowId)
          throw Error("A different agent flow is using this address. Check with its owner before reconnecting.");
        const published=definitions.find(v=>v.value.revision===agent.revision);
        if(published && (published.value.model!==agent.model || published.value.flow?.label!==agent.flow.label))
          throw Error("The owner changed the identity of a published agent revision. Publish the change as a new revision.");
        if(published)published.id=agent.id;
        else retired.push(agent);
      }
      for(const agent of retired){
        const {model,revision,endpoint,toolEvents,keyRequired,flow}=agent;
        this.write(agent.id,savedAgent.parse({provider,model,revision,endpoint,toolEvents,keyRequired,flow:{...flow,current:false,available:false}}));
      }
      for(const {id,value} of definitions)this.write(id,value);
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    for(const id of superseded)this.keys.delete(id);
    for(const {id} of retired)this.keys.delete(id);
    for(const {id} of definitions)this.remember(id,key);
    if(key && (definitions.length || retired.length))this.flowKeys.set(provider+" "+endpoint,key);else this.flowKeys.delete(provider+" "+endpoint);
    return definitions[0]?.id ?? null;
  }

  private write(id:string,definition:z.infer<typeof savedAgent>):void {
    this.db.prepare("INSERT INTO agent_endpoints VALUES(?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition")
      .run(id,JSON.stringify(definition));
  }
  private remember(id:string,key:string):void {
    if(key)this.keys.set(id,key);else this.keys.delete(id);
  }

  list():AgentCandidate[] {
    return this.db.prepare("SELECT id,definition FROM agent_endpoints ORDER BY rowid").all().map(row => {
      let definition:unknown;
      try { definition = typeof row.definition==="string" ? JSON.parse(row.definition) : null; }
      catch { throw Error("A saved agent connection could not be read. Check the workspace database."); }
      const result = savedAgent.safeParse(definition);
      if (!result.success) throw Error("A saved agent connection has an invalid profile definition.");
      const value = result.data;
      const endpoint = normalizeConnection(this.registry[value.provider],value.endpoint);
      const id=row.id;
      const stockId=agentId(value.provider,endpoint,value.model);
      if(typeof id!=="string" || endpoint!==value.endpoint || (id!==stockId && (!value.flow || id!==agentId(value.provider,endpoint,value.model,value.flow.digest)))) throw Error("The saved endpoint no longer matches its agent identity.");
      if(value.flow && (!matchesSavedAgentVersion(value.flow,endpoint,value.revision) ||
          verifiedReleaseEndpoint(value.flow.endpoint,value.flow.digest,this.registry[value.provider].releaseEndpoint)!==endpoint))throw Error("The saved agent revision does not match its pinned deployment.");
      return {id, ...value, kind:"agent", needsKey:value.keyRequired && !this.keys.has(id)};
    });
  }
}
