import type {DatabaseSync} from "node:sqlite";
import {decodeManifest} from "./run-decode.cjs";
import {statusValue,type RunData} from "./run-types.cjs";
import {batchConflictingGraders,readBatchCases} from "./large-run-summary.cjs";

export const claimedTrace="CASE WHEN json_valid(record) THEN json_extract(record,'$.trace.id') END";

export function ensureTraceIdentityIndex(db:DatabaseSync):void {
  db.exec("CREATE INDEX IF NOT EXISTS results_trace_identity ON results(run,"+claimedTrace+")");
}

/** Keep only the manifest and membership keys between reviews. Case bodies and grades are read per job. */
export function openTraceReviewSource(db:DatabaseSync,id:string){
  const row=db.prepare("SELECT manifest,status FROM runs WHERE id=?").get(id);
  if(!row)throw Error("The saved evaluation could not be found.");
  const manifest=decodeManifest(row.manifest),status=statusValue(row.status);
  if(manifest.id!==id)throw Error("The saved evaluation identity could not be verified.");
  const candidates=new Set(manifest.candidates.filter(c=>c.kind!=="fixture").map(c=>c.id));
  const cases=new Set(manifest.caseIds);
  const conflicts=batchConflictingGraders(db,manifest);
  // Include claims from damaged and pending cases. A duplicate cannot identify either result safely.
  ensureTraceIdentityIndex(db);
  const unique=db.prepare("SELECT COUNT(*) AS n FROM (SELECT 1 FROM results WHERE run=? AND "+claimedTrace+"=? LIMIT 2)");
  function read(candidate:string,caseId:string,trace:string):RunData|undefined{
    if(manifest.fixture || !candidates.has(candidate) || !cases.has(caseId) || !trace || unique.get(id,trace)?.n!==1)return;
    const page=readBatchCases(db,manifest,status,[caseId],conflicts);
    const result=page.results.find(r=>r.candidateId===candidate && !r.dispatchState && r.trace.id===trace &&
      r.trace.runId===id && r.trace.candidateId===candidate && r.caseId===caseId && r.trace.caseId===caseId);
    if(!result)return;
    return {...page,results:[result],assessments:page.assessments.filter(a=>a.candidate===candidate)};
  }
  function reviewable():boolean{
    if(manifest.fixture || status==="running" || status==="queued")return false;
    for(const item of db.prepare("SELECT candidate,case_id,"+claimedTrace+" AS trace FROM results WHERE run=?").iterate(id)){
      if(typeof item.candidate==="string" && typeof item.case_id==="string" && typeof item.trace==="string" &&
        read(item.candidate,item.case_id,item.trace))return true;
    }
    return false;
  }
  return {id,read,reviewable};
}
