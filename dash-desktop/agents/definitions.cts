import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";

export const domains = ["Financial Services", "Manufacturing", "General"] as const;
export type Domain = typeof domains[number];
export type Role = "expert" | "implementer";
export interface Source { title:string; url:string }
export interface AgentPin { id:string; version:number; path:string; hash:string }
export interface AgentDefinition extends AgentPin {
  instructions:string;
  sources:Source[];
  domain?:Domain;
  role?:Role;
  legacyHash?:string;
}
export interface DomainAgent extends AgentDefinition { domain:Domain; role:Role }
export interface AgentRegistry {
  get(id:string):AgentDefinition;
  domainAgents():DomainAgent[];
}
export function isDomain(value:unknown):value is Domain {
  return domains.some(domain => domain === value);
}
export function isRecord(value:unknown):value is Record<string,unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function readSources(value:unknown):Source[] {
  if (!Array.isArray(value)) throw Error("An agent source list must be an array.");
  return value.map((entry:unknown) => {
    if (!isRecord(entry) || typeof entry.title !== "string" || !entry.title.trim() || typeof entry.url !== "string" ||
        !/^https?:\/\//.test(entry.url)) throw Error("An agent reference requires a title and HTTP source URL.");
    return {title:entry.title,url:entry.url};
  });
}
export function agentPin({id,version,path,hash}:AgentPin):AgentPin { return {id,version,path,hash}; }
export function decodeAgentPin(value:unknown):AgentPin {
  if (!isRecord(value) || typeof value.id!=="string" || typeof value.version!=="number" || !Number.isSafeInteger(value.version) ||
      value.version<1 || typeof value.path!=="string" || typeof value.hash!=="string" || !/^[a-f0-9]{64}$/.test(value.hash))
    throw Error("Invalid saved agent provenance.");
  return {id:value.id,version:value.version,path:value.path,hash:value.hash};
}

type ManifestInstructions = (path:string, guidance:string|undefined, id:string) => string;
export function decodeAgentManifest(raw:unknown, effectiveInstructions:ManifestInstructions) {
  if (!isRecord(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.agents))
    throw Error("Invalid DASH agent manifest. Expected schemaVersion 1 and an agents array.");
  const definitions = new Map<string,AgentDefinition>();
  const roles = new Map<string,DomainAgent>();
  const records:{manifest:Record<string,unknown>; definition:AgentDefinition}[] = [];
  const entries:unknown[] = raw.agents;
  for (const item of entries) {
    if (!isRecord(item)) throw Error("Invalid agent manifest entry.");
    const {id,version,path,domain,role,legacyHash} = item;
    if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,99}$/.test(id) || definitions.has(id) ||
        typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 ||
        typeof path !== "string" || !/^prompts\/[a-z0-9-]+\.md$/.test(path))
      throw Error("Invalid or duplicate agent identity, version or Markdown path: " + String(id));
    const guidance=item.guidance;
    if (guidance !== undefined && (typeof guidance !== "string" || !/^prompts\/[a-z0-9-]+\.md$/.test(guidance)))
      throw Error("Invalid bundled Markdown path.");
    const instructions=effectiveInstructions(path,guidance,id);
    if (!instructions || instructions.length > 12000) throw Error(id + " needs 1–12,000 characters of instructions.");
    const sources = readSources(item.sources ?? []);
    const hash = createHash("sha256").update(JSON.stringify({id,version,path,domain,role,sources,instructions,...(item.guidance!==undefined && {guidance:item.guidance})})).digest("hex");
    const base = {id,version,path,hash,instructions,sources};
    let definition:AgentDefinition=base;
    if (domain !== undefined || role !== undefined) {
      if (!isDomain(domain) || (role !== "expert" && role !== "implementer")) throw Error("Invalid domain role for " + id);
      if (legacyHash !== undefined && (typeof legacyHash !== "string" || !/^[a-f0-9]{64}$/.test(legacyHash))) throw Error("Invalid legacy role hash.");
      const key = domain + "/" + role;
      if (roles.has(key)) throw Error("Duplicate agent role: " + key);
      const entry = {...base,domain,role,...(typeof legacyHash === "string" && {legacyHash})} satisfies DomainAgent;
      roles.set(key,entry);
      definition=entry;
    }
    definitions.set(id,definition);
    const manifest={id,version,path,...(guidance && {guidance}),
      ...(definition.domain && {domain:definition.domain,role:definition.role}),
      ...(item.sources!==undefined && {sources}), ...(definition.legacyHash && {legacyHash:definition.legacyHash})};
    records.push({manifest,definition});
  }
  for (const required of ["workflow-metric-auditor","grader-designer","report-analyzer","report-reporter","workflow-router","quick-prompt-optimizer","quick-draft-editor","quick-real-world-simulator","quick-prompt-assignment","quick-prompt-revision","quick-prompt-revision-assignment","workflow-expert","workflow-implementer","workflow-expert-assignment","workflow-implementer-assignment","prompt-guide","case-answer-drafter","trace-grounding-reviewer","trace-performance-reviewer"])
    if (!definitions.has(required)) throw Error("Missing bundled agent " + required);
  for (const domain of domains) for (const role of ["expert","implementer"])
    if (!roles.has(domain + "/" + role)) throw Error("Missing bundled agent for " + domain + "/" + role);
  const registry:AgentRegistry = {
    get(id) {
      const entry = definitions.get(id);
      if (!entry) throw Error("Unknown DASH agent " + id);
      return structuredClone(entry);
    },
    domainAgents:() => structuredClone([...roles.values()]),
  };
  return {registry,records};
}

export function readAgentSources(directory:string) {
  const root=realpathSync(directory);
  const manifestFile=realpathSync(join(root,"manifest.json"));
  const manifest=statSync(manifestFile);
  if (manifestFile!==join(root,"manifest.json") || !manifest.isFile() || manifest.nlink!==1 || manifest.size>1_000_000)
    throw Error("Invalid bundled agent manifest file.");
  const raw:unknown=JSON.parse(readFileSync(manifestFile,"utf8"));
  function readPrompt(path:string):string {
    const resolved=realpathSync(join(root,path));
    const file=statSync(resolved);
    if (resolved!==join(root,path) || !file.isFile() || file.nlink!==1 || file.size>48_000)
      throw Error("Agent Markdown must be a bounded file inside the bundled prompts directory.");
    const source=readFileSync(resolved,"utf8").replace(/\r\n/g,"\n").trim();
    if(!source || source.length>12000)throw Error("Bundled Markdown must contain 1–12,000 characters.");
    return source;
  }
  return decodeAgentManifest(raw,(path,guidance) => guidance ? readPrompt(path)+"\n\n"+readPrompt(guidance) : readPrompt(path));
}
