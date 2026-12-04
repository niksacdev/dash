import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {hash} from "./content-hash.cjs";
import {discoverHermes, hermesEndpoint} from "./hermes-provider.cjs";
import type {AgentCandidate} from "./runtime-types.cjs";

const version = z.string().trim().max(120).refine(text => !/[\u0000-\u001f\u007f]/.test(text));
const connection = z.object({
  baseUrl: z.string().trim().min(1).max(1000),
  revision: version.optional(),
  key: z.string().max(8192).regex(/^[^\r\n]*$/),
}).strict();
const profile = z.string().trim().min(1).max(240).refine(text => !/[\u0000-\u001f\u007f]/.test(text));
const savedAgent = z.object({
  model: profile, endpoint: z.string().min(1).max(1000), revision: version.nullable(),
  toolEvents: z.boolean(), keyRequired: z.boolean(),
}).strict();
const agentId = (endpoint:string, model:string) => "hermes/" + hash([endpoint, model]);

/** Registers an externally managed deployment. Credentials live only in this process. */
export class AgentEndpoints {
  readonly keys = new Map<string, string>();
  private readonly connecting = new Set<string>();
  constructor(private readonly db:DatabaseSync, private readonly discover = discoverHermes) {
    db.exec("CREATE TABLE IF NOT EXISTS agent_endpoints(id TEXT PRIMARY KEY, definition TEXT NOT NULL)");
  }
  async connect(value:unknown):Promise<string> {
    const parsed = connection.safeParse(value);
    if (!parsed.success) throw Error("Enter the Hermes profile URL, an optional deployment revision and its session key.");
    const {baseUrl, revision, key} = parsed.data;
    const endpoint = hermesEndpoint(baseUrl);
    if (this.connecting.has(endpoint)) throw Error("Discovery is already in progress for this Hermes profile.");
    this.connecting.add(endpoint);
    try {
      const discovered = await this.discover(endpoint, key, AbortSignal.timeout(12000));
      const identity = profile.safeParse(discovered.model);
      if (!identity.success) throw Error("Hermes returned an invalid profile identity. Check the profile URL.");
      const id = agentId(endpoint, identity.data);
      const definition = savedAgent.parse({
        model:identity.data, endpoint, revision:revision || null, toolEvents:discovered.toolEvents, keyRequired:discovered.keyRequired || !!key,
      });
      this.db.prepare("INSERT INTO agent_endpoints VALUES(?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition")
        .run(id, JSON.stringify(definition));
      if (key) this.keys.set(id,key); else this.keys.delete(id);
      return id;
    } finally {
      this.connecting.delete(endpoint);
    }
  }
  list():AgentCandidate[] {
    return this.db.prepare("SELECT id,definition FROM agent_endpoints ORDER BY rowid").all().map(row => {
      let definition:unknown;
      try { definition = typeof row.definition==="string" ? JSON.parse(row.definition) : null; }
      catch { throw Error("A saved agent connection could not be read. Check the workspace database."); }
      const result = savedAgent.safeParse(definition);
      if (!result.success) throw Error("A saved agent connection has an invalid profile definition.");
      const value = result.data;
      const endpoint = hermesEndpoint(value.endpoint);
      const id = agentId(endpoint, value.model);
      if (id!==row.id || endpoint!==value.endpoint) throw Error("The saved endpoint no longer matches its agent identity.");
      return {id, ...value, provider:"hermes", kind:"agent", needsKey:value.keyRequired && !this.keys.has(id)};
    });
  }
}
