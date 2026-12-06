import type {DatabaseSync} from "node:sqlite";
import {isAgentProvider} from "./agent-providers.cjs";
import {z} from "zod";

export const candidateScope=z.enum(["models","agents","legacy-mixed"]);
export type CandidateScope=z.infer<typeof candidateScope>;

export function scopeForKinds(kinds:readonly string[]):CandidateScope {
  const isAgent=(kind:string)=>kind==="agent" || isAgentProvider(kind);
  const agent=kinds.some(isAgent);
  return agent && kinds.some(k=>!isAgent(k)) ? "legacy-mixed" : agent ? "agents" : "models";
}

export const isAgentLaneId=(id:string)=>id.includes("/") && isAgentProvider(id.slice(0,id.indexOf("/")));

/** Old drafts stored only roster IDs. */
export function scopeForLanes(lanes:readonly (string|null)[]):CandidateScope {
  return scopeForKinds(lanes.flatMap(id=>id ? [isAgentLaneId(id)?"agent":"model"] : []));
}

export interface SavedLineup {mode:string;datasetId?:string|null;lanes:(string|null)[];candidateScope?:CandidateScope}
export function sameLineup(saved:SavedLineup|undefined,mode:string,dataset:string|null|undefined,ids:readonly string[],scope:CandidateScope):boolean {
  if(!saved || saved.mode!==mode || (saved.datasetId || null)!==(dataset || null) ||
      (saved.candidateScope ?? scopeForLanes(saved.lanes))!==scope)return false;
  const selected=saved.lanes.filter(id=>id!==null);
  return selected.length===ids.length && ids.every(id=>selected.includes(id));
}

const savedRun=z.object({mode:z.enum(["quick","dataset"]),datasetId:z.string().nullish(),candidateScope:candidateScope.optional(),
  candidates:z.array(z.object({id:z.string(),kind:z.string().optional(),provider:z.string().optional()})).max(2)});
export function runLineup(db:DatabaseSync,id:string|undefined):SavedLineup|undefined {
  if(!id)return;
  const row=db.prepare("SELECT manifest FROM runs WHERE id=?").get(id);
  if(typeof row?.manifest!=="string")return;
  const run=savedRun.parse(JSON.parse(row.manifest));
  return {mode:run.mode,datasetId:run.datasetId,lanes:run.candidates.map(c=>c.id),
    candidateScope:run.candidateScope ?? scopeForKinds(run.candidates.map(c=>c.kind ?? c.provider ?? "model"))};
}
